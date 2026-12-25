import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, listenMock, onOpenUrlMock, getCurrentMock } = vi.hoisted(
  () => ({
    invokeMock: vi.fn(),
    listenMock: vi.fn(),
    onOpenUrlMock: vi.fn(),
    getCurrentMock: vi.fn(),
  })
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  readText: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  onOpenUrl: onOpenUrlMock,
  getCurrent: getCurrentMock,
}));

import {
  LinkIntakeCoordinator,
  normalizeComparableUrl,
  parseIncomingLink,
  safeExternalUrl,
} from "../intake";

describe("URL safety and normalization", () => {
  it("rejects non-http(s) URLs in parseIncomingLink deep-link params", () => {
    expect(parseIncomingLink("hermiteyes://play?url=javascript:alert(1)")).toBeNull();
    expect(parseIncomingLink("hermiteyes://play?url=data:text/html,<script>")).toBeNull();
    expect(
      parseIncomingLink("hermiteyes://play?url=https://tiktok.com/@a/video/1")
    ).toBe("https://tiktok.com/@a/video/1");
  });

  it("validates external URLs with safeExternalUrl", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/plain,hi")).toBeNull();
    expect(safeExternalUrl("")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
    expect(safeExternalUrl(undefined)).toBeNull();
    expect(safeExternalUrl("https://tiktok.com/@a/video/1")).toBe(
      "https://tiktok.com/@a/video/1"
    );
  });

  it("strips tracking params, trailing slashes, and fragments in normalizeComparableUrl", () => {
    expect(
      normalizeComparableUrl("https://youtu.be/abc?si=123&utm_source=x")
    ).toBe(normalizeComparableUrl("https://youtu.be/abc"));

    expect(
      normalizeComparableUrl(
        "https://www.instagram.com/reel/xyz/?igshid=abc&fbclid=def#section"
      )
    ).toBe(normalizeComparableUrl("https://www.instagram.com/reel/xyz"));
  });
});

describe("LinkIntakeCoordinator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onOpenUrlMock.mockResolvedValue(() => {});
    getCurrentMock.mockResolvedValue([]);
    invokeMock.mockResolvedValue([]);
  });

  it("bails before get_pending_shares and never emits onIntake if disposed before first listen resolves (StrictMode)", async () => {
    let resolveListen!: (unlisten: () => void) => void;
    const unlistenSpy = vi.fn();
    listenMock.mockImplementationOnce(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = resolve;
        })
    );

    const onIntake = vi.fn();
    const onQuickAddOpen = vi.fn();
    const coordinator = new LinkIntakeCoordinator(onIntake, onQuickAddOpen);

    const startPromise = coordinator.start();
    coordinator.dispose();

    resolveListen(unlistenSpy);
    await startPromise;

    expect(unlistenSpy).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();
    expect(getCurrentMock).not.toHaveBeenCalled();
    expect(onIntake).not.toHaveBeenCalled();
  });

  it("bails before markColdLinkConsumed if disposed while getCurrent is pending", async () => {
    sessionStorage.clear();
    listenMock.mockResolvedValue(() => {});
    onOpenUrlMock.mockResolvedValue(() => {});
    invokeMock.mockResolvedValue([]);

    let resolveGetCurrent!: (urls: string[]) => void;
    getCurrentMock.mockImplementationOnce(
      () =>
        new Promise<string[]>((resolve) => {
          resolveGetCurrent = resolve;
        })
    );

    const onIntake = vi.fn();
    const coordinator = new LinkIntakeCoordinator(onIntake, vi.fn());
    const startPromise = coordinator.start();

    // Let listen/onOpenUrl/invoke microtasks settle up to getCurrent().
    await vi.waitFor(() => {
      expect(getCurrentMock).toHaveBeenCalledTimes(1);
    });

    coordinator.dispose();
    resolveGetCurrent(["https://tiktok.com/@a/video/1"]);
    await startPromise;

    expect(sessionStorage.getItem("hermit_eyes_consumed_cold_links")).toBeNull();
    expect(onIntake).not.toHaveBeenCalled();
  });

  it("resolves start() cleanly without unhandled rejection when listen rejects", async () => {
    listenMock.mockRejectedValue(new Error("Tauri event listener unavailable"));
    onOpenUrlMock.mockRejectedValue(new Error("Deep link unavailable"));
    invokeMock.mockRejectedValue(new Error("Share receiver unavailable"));
    getCurrentMock.mockRejectedValue(new Error("getCurrent unavailable"));

    const onIntake = vi.fn();
    const onQuickAddOpen = vi.fn();
    const coordinator = new LinkIntakeCoordinator(onIntake, onQuickAddOpen);

    await expect(coordinator.start()).resolves.toBeUndefined();
    expect(onIntake).not.toHaveBeenCalled();
  });
});
