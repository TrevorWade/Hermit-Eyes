import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { PlayerControls } from "../PlayerControls";

function renderControls(
  overrides: Partial<React.ComponentProps<typeof PlayerControls>> = {}
) {
  const defaultProps: React.ComponentProps<typeof PlayerControls> = {
    platform: "tiktok",
    modeLabel: "DirectProxy",
    isPlaying: false,
    isRecovering: false,
    sessionLoading: false,
    controlsVisible: true,
    menuOpen: false,
    currentTime: 12,
    duration: 60,
    bufferedPct: 50,
    autoAdvance: false,
    isSingleVideoQueue: false,
    playbackSpeed: 1,
    muted: false,
    volume: 1,
    captionsEnabled: false,
    captionsLoading: false,
    captionsUnavailable: false,
    captionTracks: [],
    selectedCaptionTrackId: null,
    activeCaptionText: null,
    onTogglePlayPause: vi.fn(),
    onSeek: vi.fn(),
    onToggleAutoAdvance: vi.fn(),
    onCycleSpeed: vi.fn(),
    onToggleMute: vi.fn(),
    onVolumeChange: vi.fn(),
    onToggleMenu: vi.fn(),
    onCloseMenu: vi.fn(),
    onUserActivity: vi.fn(),
    onScrubStart: vi.fn(),
    onScrubEnd: vi.fn(),
    onToggleCaptions: vi.fn(),
    onSelectCaptionTrack: vi.fn(),
    onRetryDirect: vi.fn(),
    onSwitchToEmbed: vi.fn(),
  };

  return render(<PlayerControls {...defaultProps} {...overrides} />);
}

describe("PlayerControls", () => {
  it("gives the seek range input a 44px (h-11) hit area", () => {
    renderControls();

    const seekInput = screen.getByRole("slider", { name: /seek video/i });
    expect(seekInput.className).toContain("h-11");
  });

  it("enlarges mobile player icon buttons to h-11 w-11 with compact desktop md:h-8 md:w-8", () => {
    renderControls();

    const iconButtons = [
      screen.getByRole("button", { name: /player options/i }),
      screen.getByRole("button", { name: /^play$/i }),
      screen.getByRole("button", { name: /toggle closed captions/i }),
      screen.getByRole("button", { name: /mute/i }),
    ];

    for (const button of iconButtons) {
      expect(button.className).toContain("h-11");
      expect(button.className).toContain("w-11");
      expect(button.className).toContain("md:h-8");
      expect(button.className).toContain("md:w-8");
    }
  });

  it("renders overflow menu with role=menu / role=menuitem, supports ArrowUp/ArrowDown roving focus, and restores focus on Escape", () => {
    const onCloseMenu = vi.fn();
    renderControls({
      menuOpen: true,
      onCloseMenu,
      captionsUnavailable: true,
      captionTracks: [
        { id: "en", label: "English", language: "en", is_auto_generated: false },
        { id: "es", label: "Spanish", language: "es", is_auto_generated: false },
      ],
      selectedCaptionTrackId: "en",
    });

    const trigger = screen.getByRole("button", { name: /player options/i });
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.length).toBeGreaterThanOrEqual(4);

    // Every direct child of role="menu" must be menuitem, group, or none
    for (const child of Array.from(menu.children)) {
      const role = child.getAttribute("role");
      expect(["menuitem", "group", "none"]).toContain(role);
    }

    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);

    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[0]);

    // Wrap backwards from first to last
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(items[items.length - 1]);

    // Wrap forwards from last to first
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[0]);

    // Static status notes should not sit inside role="menu"
    expect(within(menu).queryByText(/streaming directly/i)).toBeNull();
    expect(screen.getByText(/streaming directly/i)).toBeInTheDocument();

    fireEvent.keyDown(menu, { key: "Escape" });

    expect(onCloseMenu).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("renders caption overlay text at text-sm", () => {
    renderControls({
      captionsEnabled: true,
      activeCaptionText: "Hello world captions",
    });

    const caption = screen.getByText("Hello world captions");
    expect(caption.className).toContain("text-sm");
    expect(caption.className).not.toContain("text-[13px]");
  });

  it("renders an inline touch-visible message when captionsUnavailable is true", () => {
    renderControls({
      captionsUnavailable: true,
      menuOpen: true,
    });

    const messages = screen.getAllByText(/captions unavailable/i);
    expect(messages.length).toBeGreaterThanOrEqual(1);
    expect(messages.some((el) => el.tagName.toLowerCase() !== "button")).toBe(
      true
    );
  });

  it("tightens bottom control bar for narrow mobile viewports and hides total duration", () => {
    renderControls({ currentTime: 12, duration: 60 });

    const playButton = screen.getByRole("button", { name: /^play$/i });
    const row = playButton.parentElement?.parentElement;
    const bar = row?.parentElement;

    expect(bar?.className).toContain("px-2");
    expect(bar?.className).toContain("sm:px-3.5");
    expect(row?.className).toContain("flex-wrap");
    expect(row?.className).toContain("gap-1");
    expect(row?.className).toContain("sm:gap-2");

    const totalDuration = screen.getByText(/\/ 1:00/);
    expect(totalDuration.className).toContain("hidden");
    expect(totalDuration.className).toContain("sm:inline");
  });

  it("offsets caption overlay above the enlarged seek bar when controls are visible", () => {
    const { rerender } = render(
      <PlayerControls
        platform="tiktok"
        modeLabel="DirectProxy"
        isPlaying={false}
        isRecovering={false}
        sessionLoading={false}
        controlsVisible={true}
        menuOpen={false}
        currentTime={12}
        duration={60}
        bufferedPct={50}
        autoAdvance={false}
        isSingleVideoQueue={false}
        playbackSpeed={1}
        muted={false}
        volume={1}
        captionsEnabled={true}
        captionsLoading={false}
        captionsUnavailable={false}
        captionTracks={[]}
        selectedCaptionTrackId={null}
        activeCaptionText="Clear of controls"
        onTogglePlayPause={vi.fn()}
        onSeek={vi.fn()}
        onToggleAutoAdvance={vi.fn()}
        onCycleSpeed={vi.fn()}
        onToggleMute={vi.fn()}
        onVolumeChange={vi.fn()}
        onToggleMenu={vi.fn()}
        onCloseMenu={vi.fn()}
        onUserActivity={vi.fn()}
        onScrubStart={vi.fn()}
        onScrubEnd={vi.fn()}
        onToggleCaptions={vi.fn()}
        onSelectCaptionTrack={vi.fn()}
        onRetryDirect={vi.fn()}
        onSwitchToEmbed={vi.fn()}
      />
    );

    const getWrapper = () =>
      screen.getByText("Clear of controls").parentElement;

    expect(getWrapper()?.className).toContain("bottom-32");
    expect(getWrapper()?.className).toContain("md:bottom-28");

    rerender(
      <PlayerControls
        platform="tiktok"
        modeLabel="DirectProxy"
        isPlaying={false}
        isRecovering={false}
        sessionLoading={false}
        controlsVisible={true}
        menuOpen={false}
        currentTime={12}
        duration={60}
        bufferedPct={50}
        autoAdvance={false}
        isSingleVideoQueue={false}
        playbackSpeed={1}
        muted={false}
        volume={1}
        captionsEnabled={true}
        captionsLoading={false}
        captionsUnavailable={true}
        captionTracks={[]}
        selectedCaptionTrackId={null}
        activeCaptionText="Clear of controls"
        onTogglePlayPause={vi.fn()}
        onSeek={vi.fn()}
        onToggleAutoAdvance={vi.fn()}
        onCycleSpeed={vi.fn()}
        onToggleMute={vi.fn()}
        onVolumeChange={vi.fn()}
        onToggleMenu={vi.fn()}
        onCloseMenu={vi.fn()}
        onUserActivity={vi.fn()}
        onScrubStart={vi.fn()}
        onScrubEnd={vi.fn()}
        onToggleCaptions={vi.fn()}
        onSelectCaptionTrack={vi.fn()}
        onRetryDirect={vi.fn()}
        onSwitchToEmbed={vi.fn()}
      />
    );

    expect(getWrapper()?.className).toContain("bottom-36");
    expect(getWrapper()?.className).toContain("md:bottom-32");
  });
});
