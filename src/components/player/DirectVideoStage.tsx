import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type MutableRefObject,
  type RefObject,
} from "react";
import { Loader2 } from "lucide-react";
import type { CaptionTrackInfo, ResolvedMedia } from "../../types/media";
import { PlayerControls } from "./PlayerControls";

export function shouldMarkCompleted(pos: number, dur: number): boolean {
  if (!Number.isFinite(dur) || dur <= 0) return false;
  return dur > 3 ? pos >= dur - 1.5 : pos >= dur * 0.85;
}

export interface DirectVideoStageProps {
  media: ResolvedMedia;
  videoRef: RefObject<HTMLVideoElement | null>;
  pendingSeekRef: MutableRefObject<number | null>;
  reloadNonce: number;
  isPlaying: boolean;
  isRecovering: boolean;
  sessionLoading: boolean;
  controlsVisible: boolean;
  menuOpen: boolean;
  currentTime: number;
  duration: number;
  bufferedPct: number;
  autoAdvance: boolean;
  isSingleVideoQueue: boolean;
  hasNextInQueue: boolean;
  canSwipeVertically?: boolean;
  playbackSpeed: number;
  muted: boolean;
  volume: number;
  captionsEnabled: boolean;
  captionsLoading: boolean;
  captionsUnavailable: boolean;
  captionTracks: CaptionTrackInfo[];
  selectedCaptionTrackId: string | null;
  activeCaptionText: string | null;
  onSetIsPlaying: (playing: boolean) => void;
  onSetCurrentTime: (secs: number) => void;
  onSetDuration: (secs: number) => void;
  onSetBufferedPct: (pct: number) => void;
  onSetControlsVisible: (visible: boolean) => void;
  onTogglePlayPause: () => void;
  onVideoSurfaceClick: (e: MouseEvent<HTMLVideoElement>) => void;
  onSeek: (nextSeconds: number) => void;
  onToggleAutoAdvance: () => void;
  onCycleSpeed: () => void;
  onToggleMute: () => void;
  onVolumeChange: (nextVolume: number) => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onUserActivity: () => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onScheduleHide: (delayMs?: number) => void;
  onClearHideTimer: () => void;
  onToggleCaptions: () => void;
  onSelectCaptionTrack: (trackId: string) => void;
  onRetryDirect: () => void;
  onSwitchToEmbed: () => void;
  onVideoError: () => void;
  onSaveProgress: (
    videoId: string,
    positionSecs: number,
    completed: boolean
  ) => Promise<unknown> | void;
  onNext: () => void;
}

export function DirectVideoStage({
  media,
  videoRef,
  pendingSeekRef,
  reloadNonce,
  isPlaying,
  isRecovering,
  sessionLoading,
  controlsVisible,
  menuOpen,
  currentTime,
  duration,
  bufferedPct,
  autoAdvance,
  isSingleVideoQueue,
  hasNextInQueue,
  canSwipeVertically = true,
  playbackSpeed,
  muted,
  volume,
  captionsEnabled,
  captionsLoading,
  captionsUnavailable,
  captionTracks,
  selectedCaptionTrackId,
  activeCaptionText,
  onSetIsPlaying,
  onSetCurrentTime,
  onSetDuration,
  onSetBufferedPct,
  onSetControlsVisible,
  onTogglePlayPause,
  onVideoSurfaceClick,
  onSeek,
  onToggleAutoAdvance,
  onCycleSpeed,
  onToggleMute,
  onVolumeChange,
  onToggleMenu,
  onCloseMenu,
  onUserActivity,
  onScrubStart,
  onScrubEnd,
  onScheduleHide,
  onClearHideTimer,
  onToggleCaptions,
  onSelectCaptionTrack,
  onRetryDirect,
  onSwitchToEmbed,
  onVideoError,
  onSaveProgress,
  onNext,
}: DirectVideoStageProps) {
  const lastSavedProgressAtRef = useRef(0);
  const cycleCompletedRef = useRef(false);
  const prevTimeRef = useRef(0);
  const isBufferingRef = useRef(false);
  const [isBuffering, setIsBuffering] = useState(false);

  const setBuffering = (next: boolean) => {
    if (isBufferingRef.current === next) return;
    isBufferingRef.current = next;
    setIsBuffering(next);
  };

  useEffect(() => {
    cycleCompletedRef.current = false;
    prevTimeRef.current = 0;
    lastSavedProgressAtRef.current = 0;
    setBuffering(false);
  }, [media.id, reloadNonce]);

  const directModeLabel =
    media.playback_mode === "local_cache" || media.is_cached_offline
      ? "LocalCache"
      : "DirectProxy";

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    if (Number.isFinite(video.duration) && video.duration > 0) {
      onSetDuration(video.duration);
    }
    video.playbackRate = playbackSpeed;
    video.muted = muted;
    video.volume = volume;

    if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
      const target =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(pendingSeekRef.current, Math.max(0, video.duration - 1))
          : pendingSeekRef.current;
      video.currentTime = target;
      prevTimeRef.current = target;
      onSetCurrentTime(target);
      pendingSeekRef.current = null;
    }

    void video.play().catch(() => {
      // Mobile WebViews may pause autoplay unless triggered by gesture.
    });
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    if (!video.paused && !video.ended && !isPlaying) {
      onSetIsPlaying(true);
    }
    const pos = video.currentTime;
    const prevPos = prevTimeRef.current;
    const dur = video.duration;
    const hasValidDur = Number.isFinite(dur) && dur > 0;
    prevTimeRef.current = pos;
    if (isBufferingRef.current && pos > prevPos) {
      setBuffering(false);
    }
    onSetCurrentTime(pos);

    if (hasValidDur) {
      // Detect loop wrap-around when playback jumps back from near the end.
      if (pos < prevPos) {
        const wrappedFromNearEnd = prevPos >= Math.max(0.5, dur - 2.5);
        if (wrappedFromNearEnd && !cycleCompletedRef.current) {
          cycleCompletedRef.current = true;
          lastSavedProgressAtRef.current = Date.now();
          void onSaveProgress(media.id, dur, true);
        }
        if (pos < 1.5 && prevPos > Math.min(dur * 0.5, 3)) {
          cycleCompletedRef.current = false;
        }
      }

      const nearEnd = shouldMarkCompleted(pos, dur);
      if (nearEnd && !cycleCompletedRef.current) {
        cycleCompletedRef.current = true;
        lastSavedProgressAtRef.current = Date.now();
        void onSaveProgress(media.id, pos, true);
        return;
      }

      // If user scrubs back well before the end, allow completion again.
      if (cycleCompletedRef.current && pos < dur - 3) {
        cycleCompletedRef.current = false;
      }
    }

    const now = Date.now();
    if (now - lastSavedProgressAtRef.current >= 5000) {
      lastSavedProgressAtRef.current = now;
      void onSaveProgress(media.id, pos, false);
    }
  };

  const handlePause = () => {
    onSetIsPlaying(false);
    onSetControlsVisible(true);
    onClearHideTimer();
    const video = videoRef.current;
    if (video?.ended) return;
    const pos = video?.currentTime ?? currentTime;
    void onSaveProgress(media.id, pos, false);
  };

  const handleEnded = () => {
    onSetIsPlaying(false);
    onSetControlsVisible(true);
    onClearHideTimer();
    const videoDur = videoRef.current?.duration;
    const endPos =
      typeof videoDur === "number" && Number.isFinite(videoDur) && videoDur > 0
        ? videoDur
        : Number.isFinite(duration) && duration > 0
        ? duration
        : 0;
    if (!cycleCompletedRef.current) {
      cycleCompletedRef.current = true;
      void onSaveProgress(media.id, endPos, true);
    }
    if (autoAdvance && hasNextInQueue) {
      onNext();
    }
  };

  const handleProgress = () => {
    const video = videoRef.current;
    if (
      !video ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0 ||
      video.buffered.length === 0
    ) {
      return;
    }
    const end = video.buffered.end(video.buffered.length - 1);
    onSetBufferedPct(Math.min(100, Math.round((end / video.duration) * 100)));
  };

  return (
    <div
      className={`relative h-full w-full${
        canSwipeVertically ? " touch-pan-x" : ""
      }`}
    >
      <video
        ref={videoRef}
        key={`${media.id}::${media.stream_proxy_url ?? ""}::${reloadNonce}`}
        src={media.stream_proxy_url ?? undefined}
        poster={media.local_thumbnail_url ?? media.thumbnail_url ?? undefined}
        loop={!autoAdvance || !hasNextInQueue}
        playsInline
        preload="auto"
        onClick={onVideoSurfaceClick}
        onPlay={() => {
          onSetIsPlaying(true);
          onScheduleHide(1800);
        }}
        onPlaying={() => {
          setBuffering(false);
          onSetIsPlaying(true);
          onScheduleHide(1800);
        }}
        onWaiting={() => setBuffering(true)}
        onStalled={(e) => {
          if (e.currentTarget.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
            setBuffering(true);
          }
        }}
        onCanPlay={() => setBuffering(false)}
        onPause={() => {
          setBuffering(false);
          handlePause();
        }}
        onEnded={() => {
          setBuffering(false);
          handleEnded();
        }}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onProgress={handleProgress}
        onError={() => {
          setBuffering(false);
          onVideoError();
        }}
        className="h-full w-full cursor-pointer bg-black object-contain"
      />

      {isBuffering && !isRecovering && !sessionLoading && (
        <div
          role="status"
          aria-label="Buffering video"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/35 backdrop-blur-[1px]"
        >
          <Loader2 className="h-8 w-8 animate-spin text-neon-blue" />
        </div>
      )}

      <PlayerControls
        platform={media.platform}
        modeLabel={directModeLabel}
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
        playbackSpeed={playbackSpeed}
        muted={muted}
        volume={volume}
        captionsEnabled={captionsEnabled}
        captionsLoading={captionsLoading}
        captionsUnavailable={captionsUnavailable}
        captionTracks={captionTracks}
        selectedCaptionTrackId={selectedCaptionTrackId}
        activeCaptionText={activeCaptionText}
        onTogglePlayPause={onTogglePlayPause}
        onSeek={onSeek}
        onToggleAutoAdvance={onToggleAutoAdvance}
        onCycleSpeed={onCycleSpeed}
        onToggleMute={onToggleMute}
        onVolumeChange={onVolumeChange}
        onToggleMenu={onToggleMenu}
        onCloseMenu={onCloseMenu}
        onUserActivity={onUserActivity}
        onScrubStart={onScrubStart}
        onScrubEnd={onScrubEnd}
        onToggleCaptions={onToggleCaptions}
        onSelectCaptionTrack={onSelectCaptionTrack}
        onRetryDirect={onRetryDirect}
        onSwitchToEmbed={onSwitchToEmbed}
      />
    </div>
  );
}
