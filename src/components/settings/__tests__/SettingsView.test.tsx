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

  it("hides desktop-only controls and shows Android Share Sheet card on android", () => {
    useAppStore.setState({
      health: {
        app_name: "Hermit Eyes",
        target_os: "android",
        target_arch: "aarch64",
        rust_version_note: "1.80",
        fts5_enabled: true,
      },
    });

    render(<SettingsView />);

    expect(
      screen.queryByRole("switch", { name: /Clipboard Auto-Detect/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Global Hotkey")).not.toBeInTheDocument();
    expect(screen.getByText("Android Share Sheet Intake")).toBeInTheDocument();
  });

  it("shows iOS Share Sheet wording on ios", () => {
    useAppStore.setState({
      health: {
        app_name: "Hermit Eyes",
        target_os: "ios",
        target_arch: "aarch64",
        rust_version_note: "1.80",
        fts5_enabled: true,
      },
    });

    render(<SettingsView />);

    expect(screen.getByText("iOS Share Sheet Intake")).toBeInTheDocument();
    expect(
      screen.queryByText("Android Share Sheet Intake")
    ).not.toBeInTheDocument();
  });

  it("renders Clipboard Auto-Detect and Global Hotkey controls on windows", () => {
    useAppStore.setState({
      health: {
        app_name: "Hermit Eyes",
        target_os: "windows",
        target_arch: "x86_64",
        rust_version_note: "1.80",
        fts5_enabled: true,
      },
    });

    render(<SettingsView />);

    expect(
      screen.getByRole("switch", { name: /Clipboard Auto-Detect/i })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Global Hotkey")).toBeInTheDocument();
  });

  it("provides accessible labels for SegmentedControl groups", () => {
    render(<SettingsView />);

    expect(screen.getByRole("group", { name: "Cache Cap" })).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Default Playback Speed" })
    ).toBeInTheDocument();
  });
});
