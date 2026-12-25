import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useAppStore } from "../../../stores/useAppStore";
import { SettingsView } from "../SettingsView";

describe("SettingsView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      settings: {
        offline_cache_cap_mb: 1024,
        auto_advance: true,
        default_playback_speed: 1,
        global_shortcut: "Ctrl+Shift+H",
        clipboard_auto_detect: true,
      },
      cacheStats: null,
      health: null,
      clearOfflineCache: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("reverts cache cap to latest store value (not stale closure) when patchSettings fails", async () => {
    let resolvePatch!: (ok: boolean) => void;
    const patchSettings = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolvePatch = resolve;
        })
    );
    useAppStore.setState({ patchSettings });

    render(<SettingsView />);

    const btn1Gb = screen.getByRole("button", { name: "1 GB" });
    const btn2Gb = screen.getByRole("button", { name: "2 GB" });
    expect(btn1Gb).toHaveClass("bg-surface-2");

    fireEvent.click(btn2Gb);
    expect(btn2Gb).toHaveClass("bg-surface-2");

    // Simulate store settings updating externally while patchSettings is in flight
    await act(async () => {
      useAppStore.setState((s) => ({
        settings: { ...s.settings, offline_cache_cap_mb: 512 },
      }));
    });

    await act(async () => {
      resolvePatch(false);
    });

    const btn512 = screen.getByRole("button", { name: "512 MB" });
    expect(btn512).toHaveClass("bg-surface-2");
    expect(btn1Gb).not.toHaveClass("bg-surface-2");
  });
});
