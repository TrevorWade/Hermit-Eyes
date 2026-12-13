import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  ExternalLink,
  Gauge,
  Pause,
  Play,
  RefreshCw,
  Tv,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { ResolvedMedia } from "../types/media";
import { PLATFORM_BADGE_CLASSES, PLATFORM_LABELS } from "../types/media";

interface Phase1PlayerProps {
  media: ResolvedMedia;
  onMediaUpdated: (updated: ResolvedMedia) => void;
  onStatusMessage: (msg: string | null) => void;
}

const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2] as const;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function Phase1Player({
  media,
  onMediaUpdated,
  onStatusMessage,
}: Phase1PlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const recoveryAttemptedForIdRef = useRef<string | null>(null);

  const [viewMode, setViewMode] = useState<"direct" | "embed">(
    media.playback_mode === "embed_fallback" || !media.stream_proxy_url
      ? "embed"
      : "direct"
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(media.duration_secs ?? 0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [isRecovering, setIsRecovering] = useState(false);

  useEffect(() => {
    const canUseDirect =
      media.playback_mode !== "embed_fallback" && Boolean(media.stream_proxy_url);
    setViewMode(canUseDirect ? "direct" : "embed");
    setCurrentTime(0);
    setDuration(media.duration_secs ?? 0);
    setBufferedPct(0);
    setIsPlaying(false);
    setIsRecovering(false);

    if (recoveryAttemptedForIdRef.current !== media.id) {
      recoveryAttemptedForIdRef.current = null;
    }
  }, [media.id, media.playback_mode, media.stream_proxy_url, media.duration_secs]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, viewMode]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
    }
  }, [isMuted, viewMode]);

  const togglePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch((err) => {
        onStatusMessage(`Playback start blocked: ${String(err)}`);
      });
    } else {
      video.pause();
    }
  };

  const handleScrub = (nextSeconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = nextSeconds;
    setCurrentTime(nextSeconds);
  };

  const handleCycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(
      playbackRate as (typeof SPEED_OPTIONS)[number]
    );
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
  };

  const triggerReResolve = async (isAutomatic: boolean, resumePosition = 0) => {
    if (isRecovering) return;
    setIsRecovering(true);
    onStatusMessage(
      isAutomatic
        ? "Direct stream returned an error. Re-resolving URL once..."
        : "Re-resolving media stream..."
    );

    try {
      const updated = await invoke<ResolvedMedia>("re_resolve_media", {
        id: media.id,
      });
      if (
        updated.playback_mode === "direct_proxy" &&
        updated.stream_proxy_url
      ) {
        pendingSeekRef.current = resumePosition;
        onMediaUpdated(updated);
        setViewMode("direct");
        onStatusMessage("Stream refreshed via hermitstream proxy.");
      } else {
        onMediaUpdated(updated);
        setViewMode("embed");
        onStatusMessage(
          "Direct stream unavailable after re-resolve. Switched to EmbedFallback."
        );
      }
    } catch (err) {
      setViewMode("embed");
      onStatusMessage(
        `Re-resolve failed (${String(err)}). Switched to EmbedFallback.`
      );
    } finally {
      setIsRecovering(false);
    }
  };

  const handleVideoError = () => {
    if (viewMode !== "direct") return;
    const resumePosition = videoRef.current?.currentTime ?? 0;

    if (recoveryAttemptedForIdRef.current !== media.id) {
      recoveryAttemptedForIdRef.current = media.id;
      void triggerReResolve(true, resumePosition);
    } else {
      setViewMode("embed");
      onStatusMessage(
        "Direct stream failed after 1 automatic retry. Switched to EmbedFallback."
      );
    }
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    if (Number.isFinite(video.duration) && video.duration > 0) {
      setDuration(video.duration);
    }
    video.playbackRate = playbackRate;
    video.muted = isMuted;

    if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
      video.currentTime = Math.min(pendingSeekRef.current, video.duration || 0);
      pendingSeekRef.current = null;
    }
    void video.play().catch(() => {
      // Autoplay may require a manual tap on mobile browsers.
    });
  };

  const handleProgress = () => {
    const video = videoRef.current;
    if (!video || !video.duration || video.buffered.length === 0) return;
    const end = video.buffered.end(video.buffered.length - 1);
    setBufferedPct(Math.min(100, Math.round((end / video.duration) * 100)));
  };

  const effectiveModeLabel =
    viewMode === "direct" ? "DirectProxy" : "EmbedFallback";

  const statusPills = (
    <div className="flex min-w-0 items-center gap-1.5">
      <span
        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${PLATFORM_BADGE_CLASSES[media.platform]}`}
      >
        {PLATFORM_LABELS[media.platform]}
      </span>
      <span
        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
          viewMode === "direct"
            ? "border-neon-blue/40 bg-neon-blue/15 text-sky-200"
            : "border-neon-violet/40 bg-neon-violet/15 text-purple-200"
        }`}
      >
        {effectiveModeLabel}
      </span>
    </div>
  );

  const modeActions = (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        onClick={() => {
          recoveryAttemptedForIdRef.current = null;
          void triggerReResolve(false, videoRef.current?.currentTime ?? 0);
        }}
        disabled={isRecovering}
        title="Re-resolve stream"
        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] text-slate-200 transition hover:border-neon-blue/50 hover:text-white disabled:opacity-50"
      >
        <RefreshCw
          className={`h-3 w-3 ${isRecovering ? "animate-spin" : ""}`}
        />
        Retry
      </button>

      {media.stream_proxy_url && (
        <button
          type="button"
          onClick={() =>
            setViewMode((prev) => (prev === "direct" ? "embed" : "direct"))
          }
          className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] text-slate-200 transition hover:border-neon-violet/50 hover:text-white"
        >
          <Tv className="h-3 w-3" />
          {viewMode === "direct" ? "Embed" : "Direct"}
        </button>
      )}
    </div>
  );

  if (viewMode === "embed" || !media.stream_proxy_url) {
    const isInstagram = media.platform === "instagram";
    return (
      <div className="flex w-full min-w-0 flex-col items-center">
        <div className="relative flex w-full max-w-[400px] flex-col overflow-hidden rounded-3xl border border-white/15 bg-black shadow-[0_0_50px_rgba(56,189,248,0.16)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-surface-1 px-3 py-2.5">
            {statusPills}
            {modeActions}
          </div>

          <div
            className={
              isInstagram
                ? "h-[680px] w-full bg-white sm:h-[740px]"
                : "aspect-[9/16] w-full bg-black"
            }
          >
            <iframe
              key={media.embed_url}
              src={media.embed_url}
              title={media.title}
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="h-full w-full border-0"
            />
          </div>

          <div className="flex items-center justify-between border-t border-white/10 bg-surface-1 px-3 py-2 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-neon-violet" />
              Official Embed Fallback Active
            </span>
            <a
              href={media.canonical_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-neon-blue hover:underline"
            >
              Source <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          {isRecovering && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/80 backdrop-blur-sm">
              <RefreshCw className="h-7 w-7 animate-spin text-neon-blue" />
              <p className="text-xs font-medium text-slate-200">
                Refreshing stream URL...
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col items-center">
      <div className="relative aspect-[9/16] w-full max-w-[380px] overflow-hidden rounded-3xl border border-white/15 bg-black shadow-[0_0_50px_rgba(56,189,248,0.16)]">
        {/* Top Overlay Status and Mode Controls */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/40 to-transparent p-3">
          <div className="pointer-events-auto">{statusPills}</div>
          <div className="pointer-events-auto">{modeActions}</div>
        </div>

        {/* Direct Video Stage */}
        <video
          ref={videoRef}
          key={media.stream_proxy_url}
          src={media.stream_proxy_url}
          poster={media.thumbnail_url ?? undefined}
          playsInline
          preload="auto"
          onClick={togglePlayPause}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={() =>
            setCurrentTime(videoRef.current?.currentTime ?? 0)
          }
          onLoadedMetadata={handleLoadedMetadata}
          onProgress={handleProgress}
          onError={handleVideoError}
          className="h-full w-full cursor-pointer bg-black object-contain"
        />

        {!isPlaying && !isRecovering && (
          <button
            type="button"
            onClick={togglePlayPause}
            aria-label="Play video"
            className="absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full border border-neon-blue/40 bg-black/70 text-white shadow-[0_0_24px_rgba(56,189,248,0.35)] backdrop-blur-md transition hover:scale-105"
          >
            <Play className="ml-0.5 h-7 w-7 fill-current text-neon-blue" />
          </button>
        )}

        {/* Bottom Controls Bar */}
        <div className="absolute inset-x-0 bottom-0 z-20 space-y-2 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3.5 pb-3.5 pt-8">
          <div className="relative flex items-center">
            <div className="pointer-events-none absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full bg-white/30 transition-all"
                style={{ width: `${bufferedPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={Math.min(currentTime, duration > 0 ? duration : 100)}
              onChange={(e) => handleScrub(Number(e.target.value))}
              aria-label="Seek video"
              className="relative z-10 h-4 w-full cursor-pointer appearance-none bg-transparent accent-neon-blue"
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlayPause}
                aria-label={isPlaying ? "Pause" : "Play"}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-neon-blue/25"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4" />
                )}
              </button>
              <span className="font-mono text-[11px] tabular-nums text-slate-300">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCycleSpeed}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 font-mono text-[11px] text-slate-200 transition hover:border-neon-pink/50"
              >
                <Gauge className="h-3 w-3 text-neon-pink" />
                {playbackRate}x
              </button>

              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-200 transition hover:bg-white/20"
              >
                {isMuted ? (
                  <VolumeX className="h-4 w-4 text-rose-300" />
                ) : (
                  <Volume2 className="h-4 w-4 text-neon-blue" />
                )}
              </button>
            </div>
          </div>
        </div>

        {isRecovering && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/80 backdrop-blur-sm">
            <RefreshCw className="h-7 w-7 animate-spin text-neon-blue" />
            <p className="text-xs font-medium text-slate-200">
              Refreshing stream URL...
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
