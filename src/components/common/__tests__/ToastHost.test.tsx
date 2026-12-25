import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useAppStore } from "../../../stores/useAppStore";
import type { ResolvedMedia } from "../../../types/media";
import { ToastHost } from "../ToastHost";

function makeMedia(id: string): ResolvedMedia {
  return {
    id,
    platform: "tiktok",
    original_url: `https://www.tiktok.com/@c/video/${id}`,
    canonical_url: `https://www.tiktok.com/@c/video/${id}`,
    platform_video_id: id,
    title: "Test Clip",
    author_name: "Creator",
    author_handle: "@c",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 20,
    playback_mode: "direct_proxy",
    stream_proxy_url: `http://127.0.0.1/stream/${id}`,
    embed_url: `https://www.tiktok.com/embed/${id}`,
    is_cached_offline: false,
    cached_file_size_bytes: null,
    watch_count: 1,
    created_at: 1000,
    last_watched_at: null,
    last_position_secs: 0,
    collection_ids: [],
    diagnostics: {
      redirect_chain: [],
      extractor_notes: [],
      http_status: 200,
      direct_stream_found: true,
    },
  };
}

describe("ToastHost", () => {
  beforeEach(() => {
    useAppStore.setState({
      toasts: [],
      activeMedia: null,
      activeView: "library",
    });
  });

  it("mounts sibling polite and assertive aria-live regions even when toasts is empty without nesting", () => {
    const { container } = render(<ToastHost />);
    const outer = container.firstElementChild as HTMLElement | null;
    expect(outer).not.toBeNull();
    expect(outer?.hasAttribute("aria-live")).toBe(false);
    expect(outer?.className).toContain("safe-area-inset-bottom");

    const politeRegion = container.querySelector('[aria-live="polite"]');
    const assertiveRegion = container.querySelector('[aria-live="assertive"]');
    expect(politeRegion).toBeInTheDocument();
    expect(assertiveRegion).toBeInTheDocument();
    expect(politeRegion).toHaveAttribute("aria-relevant", "additions text");
    expect(assertiveRegion).toHaveAttribute("aria-relevant", "additions text");
    expect(politeRegion?.querySelector("[aria-live]")).toBeNull();
    expect(assertiveRegion?.querySelector("[aria-live]")).toBeNull();
    expect(politeRegion?.contains(assertiveRegion)).toBe(false);
    expect(assertiveRegion?.contains(politeRegion)).toBe(false);
  });

  it("uses top safe-area offset on mobile when playing media in feed view", () => {
    useAppStore.setState({
      activeMedia: makeMedia("v1"),
      activeView: "feed",
    });
    const { container } = render(<ToastHost />);
    const outer = container.firstElementChild as HTMLElement | null;
    expect(outer?.className).toContain(
      "top-[calc(4rem+env(safe-area-inset-top,0px))]"
    );
  });

  it("renders error and warning toasts inside the assertive region with role=alert and rose/amber icons (not neon-pink)", () => {
    useAppStore.setState({
      toasts: [
        { id: "t1", message: "Stream failed", tone: "error" },
        { id: "t2", message: "Low cache space", tone: "warning" },
      ],
    });

    const { container } = render(<ToastHost />);
    const politeRegion = container.querySelector('[aria-live="polite"]');
    const assertiveRegion = container.querySelector('[aria-live="assertive"]');
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    for (const alert of alerts) {
      expect(assertiveRegion?.contains(alert)).toBe(true);
      expect(politeRegion?.contains(alert)).toBe(false);
    }

    expect(container.innerHTML).not.toContain("text-neon-pink");
    expect(alerts[0].querySelector("svg")?.getAttribute("class")).toContain(
      "text-rose-300"
    );
    expect(alerts[1].querySelector("svg")?.getAttribute("class")).toContain(
      "text-amber-300"
    );
  });

  it("renders info and success toasts inside the polite region with role=status", () => {
    useAppStore.setState({
      toasts: [
        { id: "t3", message: "Copied link", tone: "info" },
        { id: "t4", message: "Saved notes", tone: "success" },
      ],
    });

    const { container } = render(<ToastHost />);
    const politeRegion = container.querySelector('[aria-live="polite"]');
    const assertiveRegion = container.querySelector('[aria-live="assertive"]');
    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(2);
    for (const status of statuses) {
      expect(politeRegion?.contains(status)).toBe(true);
      expect(assertiveRegion?.contains(status)).toBe(false);
    }
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("gives dismiss button a >=44px mobile touch target and dismisses on click", () => {
    useAppStore.setState({
      toasts: [{ id: "t5", message: "Dismiss me", tone: "info" }],
    });

    render(<ToastHost />);
    const dismissBtn = screen.getByRole("button", {
      name: "Dismiss notification",
    });
    expect(dismissBtn.className).toContain("min-h-[44px]");
    expect(dismissBtn.className).toContain("min-w-[44px]");

    fireEvent.click(dismissBtn);
    expect(useAppStore.getState().toasts).toHaveLength(0);
  });
});
