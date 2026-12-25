import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ResolvedMedia } from "../../../types/media";
import { DirectVideoStage } from "../DirectVideoStage";

function makeMedia(): ResolvedMedia {
  return {
    id: "vid-1",
    platform: "tiktok",
    original_url: "https://www.tiktok.com/@creator/video/123",
    canonical_url: "https://www.tiktok.com/@creator/video/123",
    platform_video_id: "123",
    title: "Test Clip",
    author_name: "Creator",
    author_handle: "@creator",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 30,
    embed_url: "https://www.tiktok.com/embed/123",
    is_cached_offline: false,
    cached_file_size_bytes: null,
    last_position_secs: 0,
    watch_count: 1,
    created_at: 1000,
    last_watched_at: null,
    collection_ids: [],
    playback_mode: "direct_proxy",
    stream_proxy_url: "http://127.0.0.1:4567/stream/123",
    diagnostics: {
      redirect_chain: [],
      http_status: 200,
      extractor_notes: [],
      direct_stream_found: true,
    },
  };
}

function renderStage(
  overrides: Partial<React.ComponentProps<typeof DirectVideoStage>> = {}
) {
  const videoRef = createRef<HTMLVideoElement>();
  const pendingSeekRef = { current: null as number | null };

  const utils = render(
    <DirectVideoStage
      media={makeMedia()}
      videoRef={videoRef}
      pendingSeekRef={pendingSeekRef}
      reloadNonce={0}
      isPlaying={true}
      isRecovering={false}
      sessionLoading={false}
      controlsVisible={true}
      menuOpen={false}
      currentTime={0}
      duration={30}
      bufferedPct={40}
      autoAdvance={false}
      isSingleVideoQueue={true}
      hasNextInQueue={false}
      playbackSpeed={1}
      muted={false}
      volume={1}
      captionsEnabled={false}
      captionsLoading={false}
      captionsUnavailable={false}
      captionTracks={[]}
      selectedCaptionTrackId={null}
      activeCaptionText={null}
      onSetIsPlaying={vi.fn()}
      onSetCurrentTime={vi.fn()}
      onSetDuration={vi.fn()}
      onSetBufferedPct={vi.fn()}
      onSetControlsVisible={vi.fn()}
      onTogglePlayPause={vi.fn()}
      onVideoSurfaceClick={vi.fn()}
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
      onScheduleHide={vi.fn()}
      onClearHideTimer={vi.fn()}
      onToggleCaptions={vi.fn()}
      onSelectCaptionTrack={vi.fn()}
      onRetryDirect={vi.fn()}
      onSwitchToEmbed={vi.fn()}
      onVideoError={vi.fn()}
      onSaveProgress={vi.fn()}
      onNext={vi.fn()}
      {...overrides}
    />
  );

  const video = utils.container.querySelector("video")!;
  return { video, ...utils };
}

function setVideoProp(video: HTMLVideoElement, key: string, value: number) {
  Object.defineProperty(video, key, {
    configurable: true,
    get: () => value,
  });
}

describe("DirectVideoStage buffering", () => {
  it("ignores stalled events when readyState >= HAVE_FUTURE_DATA", () => {
    const { video } = renderStage();
    setVideoProp(video, "readyState", HTMLMediaElement.HAVE_FUTURE_DATA);

    fireEvent.stalled(video);

    expect(screen.queryByRole("status", { name: /buffering video/i })).toBeNull();
  });

  it("shows buffering spinner on stalled when readyState < HAVE_FUTURE_DATA and clears when playback advances", () => {
    const { video } = renderStage();
    setVideoProp(video, "readyState", HTMLMediaElement.HAVE_CURRENT_DATA);

    fireEvent.stalled(video);
    expect(screen.getByRole("status", { name: /buffering video/i })).toBeTruthy();

    setVideoProp(video, "currentTime", 2.5);
    setVideoProp(video, "duration", 30);
    fireEvent.timeUpdate(video);

    expect(screen.queryByRole("status", { name: /buffering video/i })).toBeNull();
  });

  it("shows buffering spinner on waiting and clears on advancing timeUpdate", () => {
    const { video } = renderStage();

    fireEvent.waiting(video);
    expect(screen.getByRole("status", { name: /buffering video/i })).toBeTruthy();

    setVideoProp(video, "currentTime", 1.2);
    setVideoProp(video, "duration", 30);
    fireEvent.timeUpdate(video);

    expect(screen.queryByRole("status", { name: /buffering video/i })).toBeNull();
  });

  it("gates touch-pan-x on canSwipeVertically", () => {
    const defaultRender = renderStage();
    expect(defaultRender.video.parentElement?.className).toContain("touch-pan-x");
    defaultRender.unmount();

    const singleRender = renderStage({ canSwipeVertically: false });
    expect(singleRender.video.parentElement?.className).not.toContain(
      "touch-pan-x"
    );
  });
});
