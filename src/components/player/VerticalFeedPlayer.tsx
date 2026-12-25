import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { ChevronDown, Clapperboard, Home, ListVideo, Loader2, Play } from "lucide-react";
import { formatApiError } from "../../lib/api";
import { SPEED_OPTIONS } from "../../lib/constants";
import { useAppStore } from "../../stores/useAppStore";
import { ActionButton, EmptyState } from "../ui/primitives";
import { DirectVideoStage } from "./DirectVideoStage";
import { EmbedFallbackPlayer } from "./EmbedFallbackPlayer";
import { useCaptions } from "./hooks/useCaptions";
import { usePlaybackWakeLock } from "./hooks/usePlaybackWakeLock";
import { usePlayerControlsVisibility } from "./hooks/usePlayerControlsVisibility";
import { usePlayerShortcuts } from "./hooks/usePlayerShortcuts";
import { useStreamRecovery } from "./hooks/useStreamRecovery";
import { useVerticalSwipe } from "./hooks/useVerticalSwipe";
import { PlayerActionBar } from "./PlayerActionBar";
import { PlayerDrawer } from "./PlayerDrawer";

export function VerticalFeedPlayer() {
  const activeView = useAppStore((s) => s.activeView);
  const media = useAppStore((s) => s.activeMedia);
  const sessionLoading = useAppStore((s) => s.sessionLoading);
  const savedVideoCount = useAppStore((s) => s.videos.length);
  const queueIds = useAppStore((s) => s.queueIds);
  const queueIndex = useAppStore((s) => s.queueIndex);
  const queueLabel = useAppStore((s) => s.queueLabel);
  const collections = useAppStore((s) => s.collections);

  const autoAdvance = useAppStore((s) => s.autoAdvance);
  const setAutoAdvance = useAppStore((s) => s.setAutoAdvance);
  const playbackSpeed = useAppStore((s) => s.playbackSpeed);
  const setPlaybackSpeed = useAppStore((s) => s.setPlaybackSpeed);
  const volume = useAppStore((s) => s.volume);
  const setVolume = useAppStore((s) => s.setVolume);
  const muted = useAppStore((s) => s.muted);
  const setMuted = useAppStore((s) => s.setMuted);

  const playNext = useAppStore((s) => s.playNext);
  const playPrev = useAppStore((s) => s.playPrev);
  const playFromQueue = useAppStore((s) => s.playFromQueue);
  const playFirstAvailable = useAppStore((s) => s.playFirstAvailable);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const setCollectionPickerVideoId = useAppStore(
    (s) => s.setCollectionPickerVideoId
  );
  const toggleOffline = useAppStore((s) => s.toggleOffline);
  const saveVideoProgress = useAppStore((s) => s.saveVideoProgress);
  const saveVideoNotes = useAppStore((s) => s.saveVideoNotes);
  const pushToast = useAppStore((s) => s.pushToast);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const prevSourceKeyRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [showMobileDrawer, setShowMobileDrawer] = useState(false);

  const {
    viewMode,
    setViewMode,
    isRecovering,
    reloadNonce,
    triggerReResolve,
    resetRecoveryAttempt,
    hasAttemptedRecovery,
    markRecoveryAttempted,
  } = useStreamRecovery({
    media,
    pendingSeekRef,
  });

  const {
    controlsVisible,
    setControlsVisible,
    menuOpen,
    setMenuOpen,
    clearHideTimer,
    scheduleHide,
    revealControls,
    handleDirectMouseMove,
    handleDirectMouseLeave,
    handleScrubStart,
    handleScrubEnd,
  } = usePlayerControlsVisibility({
    videoRef,
    viewMode,
    isPlaying,
    isRecovering,
    sessionLoading,
  });

  const {
    captionsEnabled,
    captionTracks,
    selectedCaptionTrackId,
    captionsLoading,
    captionsUnavailable,
    activeCaptionText,
    handleToggleCaptions,
    handleSelectCaptionTrack,
  } = useCaptions({
    media,
    viewMode,
    currentTime,
  });

  const sourceKey = media
    ? `${media.id}::${media.stream_proxy_url ?? media.embed_url}::${media.playback_mode}`
    : null;

  // Keep playback UI state intact across periodic progress saves for the same media source.
  useEffect(() => {
    if (!media || !sourceKey) {
      prevSourceKeyRef.current = null;
      return;
    }
    if (prevSourceKeyRef.current === sourceKey) {
      return;
    }
    prevSourceKeyRef.current = sourceKey;

    setCurrentTime(media.last_position_secs || 0);
    setDuration(media.duration_secs ?? 0);
    setBufferedPct(0);
    setIsPlaying(false);
    setControlsVisible(true);
    setMenuOpen(false);
    clearHideTimer();

    if (
      pendingSeekRef.current === null &&
      media.last_position_secs > 2 &&
      (!media.duration_secs || media.last_position_secs < media.duration_secs - 2)
    ) {
      pendingSeekRef.current = media.last_position_secs;
    }
  }, [sourceKey, media, clearHideTimer, setControlsVisible, setMenuOpen]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed, viewMode, media?.id, reloadNonce]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
      videoRef.current.volume = volume;
    }
  }, [muted, volume, viewMode, media?.id, reloadNonce]);

  const handleWakeLockPause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  usePlaybackWakeLock({
    active: Boolean(media && viewMode === "direct" && isPlaying),
    mediaId: media?.id ?? null,
    videoRef,
    onPause: handleWakeLockPause,
    saveProgress: saveVideoProgress,
  });

  // Register overlay closer so Android/back navigation closes menus/drawers before leaving playback.
  useEffect(() => {
    window.__hermitClosePlayerOverlay = () => {
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (showMobileDrawer) {
        setShowMobileDrawer(false);
        return true;
      }
      return false;
    };
    return () => {
      delete window.__hermitClosePlayerOverlay;
    };
  }, [menuOpen, showMobileDrawer, setMenuOpen]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch((err) => {
        pushToast(`Playback start blocked: ${formatApiError(err)}`, "warning");
      });
    } else {
      video.pause();
    }
  }, [pushToast]);

  const handleVideoSurfaceClick = useCallback(
    (_e: MouseEvent<HTMLVideoElement>) => {
      if (menuOpen) {
        setMenuOpen(false);
        scheduleHide(2200);
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) {
        togglePlayPause();
        scheduleHide(1500);
        return;
      }
      if (!controlsVisible) {
        revealControls(3000);
      } else {
        clearHideTimer();
        setControlsVisible(false);
        setMenuOpen(false);
      }
    },
    [
      menuOpen,
      controlsVisible,
      togglePlayPause,
      revealControls,
      scheduleHide,
      clearHideTimer,
      setControlsVisible,
      setMenuOpen,
    ]
  );

  const handleSeek = useCallback((nextSeconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    const maxTime =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : nextSeconds;
    const clamped = Math.max(0, Math.min(nextSeconds, maxTime));
    video.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const cycleSpeed = useCallback(() => {
    const idx = SPEED_OPTIONS.indexOf(
      playbackSpeed as (typeof SPEED_OPTIONS)[number]
    );
    const next =
      idx === -1 ? 1 : SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackSpeed(next);
  }, [playbackSpeed, setPlaybackSpeed]);

  const handleNext = useCallback(() => {
    void playNext();
  }, [playNext]);

  const handlePrev = useCallback(() => {
    void playPrev();
  }, [playPrev]);

  const { handleTouchStart, handleTouchEnd } = useVerticalSwipe({
    onNext: handleNext,
    onPrev: handlePrev,
  });

  usePlayerShortcuts({
    enabled: activeView === "feed" && Boolean(media),
    menuOpen,
    onCloseMenu: () => setMenuOpen(false),
    onTogglePlay: () => {
      revealControls(2200);
      togglePlayPause();
    },
    onNext: handleNext,
    onPrev: handlePrev,
    onSeek: (deltaSeconds) => {
      revealControls(2200);
      handleSeek((videoRef.current?.currentTime ?? currentTime) + deltaSeconds);
    },
    onToggleMute: () => {
      revealControls(2000);
      setMuted(!muted);
    },
    onToggleCaptions: () => {
      revealControls(2400);
      handleToggleCaptions();
    },
  });

  const handleVideoError = useCallback(() => {
    if (!media || viewMode !== "direct") return;
    if (media.playback_mode === "local_cache") {
      setViewMode("embed");
      pushToast(
        "Local cached file playback failed. Switched to Embed mode.",
        "error"
      );
      return;
    }

    const resumePosition = videoRef.current?.currentTime ?? 0;
    if (!hasAttemptedRecovery(media.id)) {
      markRecoveryAttempted(media.id);
      void triggerReResolve(true, resumePosition);
    } else {
      setViewMode("embed");
      pushToast(
        "Direct stream failed after retry. Switched to Embed mode.",
        "warning"
      );
    }
  }, [
    media,
    viewMode,
    setViewMode,
    pushToast,
    hasAttemptedRecovery,
    markRecoveryAttempted,
    triggerReResolve,
  ]);

  if (!media) {
    if (sessionLoading) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:pb-8">
          <Loader2 className="h-6 w-6 animate-spin text-neon-blue" />
          <p className="text-xs font-medium text-slate-400">
            Opening video session...
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-1 flex-col items-center justify-center p-5 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:p-8">
        <div className="w-full max-w-md">
          <EmptyState
            icon={<Clapperboard className="h-6 w-6 text-slate-400" />}
            title="No active video in Feed"
            description="Pick a clip from your saved library or return to Watch Home to paste a new link."
            action={
              <>
                <ActionButton
                  variant="primary"
                  size="sm"
                  onClick={() => void playFirstAvailable()}
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>
                    Play Saved Library
                    {savedVideoCount > 0 ? ` (${savedVideoCount})` : ""}
                  </span>
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => setActiveView("home")}
                >
                  <Home className="h-3.5 w-3.5" />
                  <span>Go to Watch Home</span>
                </ActionButton>
              </>
            }
          />
        </div>
      </div>
    );
  }

  const hasQueue = queueIds.length > 0;
  const isSingleVideoQueue = queueIds.length <= 1;
  const hasNextInQueue = queueIds.length > 1 && queueIndex + 1 < queueIds.length;
  const canPrev = hasQueue && queueIndex > 0;
  const canNext = hasNextInQueue;
  const isEmbedMode = viewMode === "embed" || !media.stream_proxy_url;

  return (
    <div className="mx-auto grid w-full max-w-6xl min-w-0 grid-cols-1 gap-5 p-3 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:p-6 md:pb-8 lg:grid-cols-[minmax(0,1fr)_350px]">
      <h1 className="sr-only">{media.title}</h1>
      <div className="flex min-w-0 flex-col items-center gap-3">
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onPointerMove={isEmbedMode ? undefined : handleDirectMouseMove}
          onMouseLeave={isEmbedMode ? undefined : handleDirectMouseLeave}
          className={`relative w-full max-w-[400px] overflow-hidden rounded-2xl border border-white/[0.1] bg-black ${
            isEmbedMode ? "" : "aspect-[9/16]"
          }`}
        >
          {isEmbedMode ? (
            <EmbedFallbackPlayer
              media={media}
              captionsEnabled={captionsEnabled}
              isRecovering={isRecovering}
              onRetryDirect={() => {
                resetRecoveryAttempt();
                void triggerReResolve(false, 0);
              }}
              onSwitchToDirect={() => setViewMode("direct")}
            />
          ) : (
            <DirectVideoStage
              media={media}
              videoRef={videoRef}
              pendingSeekRef={pendingSeekRef}
              reloadNonce={reloadNonce}
              isPlaying={isPlaying}
              isRecovering={isRecovering}
              sessionLoading={sessionLoading}
              controlsVisible={controlsVisible}
              menuOpen={menuOpen}
              currentTime={currentTime}
              duration={duration}
              bufferedPct={bufferedPct}
              autoAdvance={autoAdvance}
              isSingleVideoQueue={isSingleVideoQueue}
              hasNextInQueue={hasNextInQueue}
              canSwipeVertically={queueIds.length > 1}
              playbackSpeed={playbackSpeed}
              muted={muted}
              volume={volume}
              captionsEnabled={captionsEnabled}
              captionsLoading={captionsLoading}
              captionsUnavailable={captionsUnavailable}
              captionTracks={captionTracks}
              selectedCaptionTrackId={selectedCaptionTrackId}
              activeCaptionText={activeCaptionText}
              onSetIsPlaying={setIsPlaying}
              onSetCurrentTime={setCurrentTime}
              onSetDuration={setDuration}
              onSetBufferedPct={setBufferedPct}
              onSetControlsVisible={setControlsVisible}
              onTogglePlayPause={togglePlayPause}
              onVideoSurfaceClick={handleVideoSurfaceClick}
              onSeek={handleSeek}
              onToggleAutoAdvance={() => setAutoAdvance(!autoAdvance)}
              onCycleSpeed={cycleSpeed}
              onToggleMute={() => setMuted(!muted)}
              onVolumeChange={(nextVol) => {
                setVolume(nextVol);
                if (nextVol > 0 && muted) setMuted(false);
              }}
              onToggleMenu={() => setMenuOpen((open) => !open)}
              onCloseMenu={() => setMenuOpen(false)}
              onUserActivity={() => revealControls(2600)}
              onScrubStart={handleScrubStart}
              onScrubEnd={handleScrubEnd}
              onScheduleHide={scheduleHide}
              onClearHideTimer={clearHideTimer}
              onToggleCaptions={handleToggleCaptions}
              onSelectCaptionTrack={handleSelectCaptionTrack}
              onRetryDirect={() => {
                resetRecoveryAttempt();
                void triggerReResolve(
                  false,
                  videoRef.current?.currentTime ?? 0
                );
              }}
              onSwitchToEmbed={() => setViewMode("embed")}
              onVideoError={handleVideoError}
              onSaveProgress={saveVideoProgress}
              onNext={handleNext}
            />
          )}

          {(isRecovering || sessionLoading) && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/80 backdrop-blur-sm">
              <Loader2 className="h-6 w-6 animate-spin text-neon-blue" />
              <p className="text-xs font-medium text-slate-200">
                {sessionLoading
                  ? "Opening video session..."
                  : "Refreshing stream URL..."}
              </p>
            </div>
          )}
        </div>

        <PlayerActionBar
          videoId={media.id}
          isCachedOffline={media.is_cached_offline}
          canonicalUrl={media.canonical_url}
          canPrev={canPrev}
          canNext={canNext}
          onToggleOffline={() => void toggleOffline(media.id)}
          onOpenCollections={() => setCollectionPickerVideoId(media.id)}
          onPrev={handlePrev}
          onNext={handleNext}
        />

        <button
          type="button"
          aria-expanded={showMobileDrawer}
          aria-controls="player-drawer"
          onClick={() => setShowMobileDrawer((open) => !open)}
          className="flex min-h-[44px] w-full max-w-[400px] items-center justify-between rounded-2xl border border-white/[0.08] bg-surface-1 px-4 py-2.5 text-xs font-medium text-slate-200 transition hover:border-white/20 md:min-h-0 lg:hidden"
        >
          <span className="flex items-center gap-2">
            <ListVideo className="h-4 w-4 text-neon-blue" />
            <span>
              Details, Notes & Queue{" "}
              <span className="font-mono tabular-nums text-slate-400">
                ({queueIds.length})
              </span>
            </span>
          </span>
          <ChevronDown
            className={`h-4 w-4 transition ${
              showMobileDrawer ? "rotate-180" : ""
            }`}
          />
        </button>
      </div>

      <PlayerDrawer
        media={media}
        collections={collections}
        queueIds={queueIds}
        queueIndex={queueIndex}
        queueLabel={queueLabel}
        openOnMobile={showMobileDrawer}
        onSaveNotes={saveVideoNotes}
        onSelectQueueIndex={(idx) =>
          void playFromQueue(queueIds, idx, queueLabel)
        }
      />
    </div>
  );
}
