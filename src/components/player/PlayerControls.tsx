import {
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  SkipForward,
  Tv,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatTime } from "../../lib/format";
import type { Platform } from "../../types/media";
import { PlatformTag } from "../ui/primitives";

interface PlayerControlsProps {
  platform: Platform;
  modeLabel: "LocalCache" | "DirectProxy";
  isPlaying: boolean;
  isRecovering: boolean;
  sessionLoading: boolean;
  currentTime: number;
  duration: number;
  bufferedPct: number;
  autoAdvance: boolean;
  isSingleVideoQueue: boolean;
  playbackSpeed: number;
  muted: boolean;
  volume: number;
  onTogglePlayPause: () => void;
  onSeek: (nextSeconds: number) => void;
  onToggleAutoAdvance: () => void;
  onCycleSpeed: () => void;
  onToggleMute: () => void;
  onVolumeChange: (nextVolume: number) => void;
  onRetryDirect: () => void;
  onSwitchToEmbed: () => void;
}

export function PlayerControls({
  platform,
  modeLabel,
  isPlaying,
  isRecovering,
  sessionLoading,
  currentTime,
  duration,
  bufferedPct,
  autoAdvance,
  isSingleVideoQueue,
  playbackSpeed,
  muted,
  volume,
  onTogglePlayPause,
  onSeek,
  onToggleAutoAdvance,
  onCycleSpeed,
  onToggleMute,
  onVolumeChange,
  onRetryDirect,
  onSwitchToEmbed,
}: PlayerControlsProps) {
  const safeMax = duration > 0 ? duration : 100;
  const progressPct =
    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const isLoopMode = isSingleVideoQueue || !autoAdvance;

  return (
    <>
      <div
        data-no-swipe="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/35 to-transparent p-3"
      >
        <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
          <PlatformTag platform={platform} />
          <span
            className={`inline-flex items-center gap-1 rounded-md border bg-black/80 px-2 py-0.5 font-mono text-[10px] font-medium backdrop-blur-md ${
              modeLabel === "LocalCache"
                ? "border-emerald-500/35 text-emerald-300"
                : "border-neon-blue/35 text-neon-blue"
            }`}
          >
            {modeLabel === "LocalCache" && <HardDrive className="h-2.5 w-2.5" />}
            {modeLabel}
          </span>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onRetryDirect}
            disabled={isRecovering}
            title="Re-resolve direct stream"
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-black/75 px-2.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-md transition hover:border-white/25 hover:text-white disabled:opacity-45"
          >
            <RefreshCw
              className={`h-3 w-3 ${isRecovering ? "animate-spin" : ""}`}
            />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={onSwitchToEmbed}
            title="Switch to official embed"
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-black/75 px-2.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-md transition hover:border-white/25 hover:text-white"
          >
            <Tv className="h-3 w-3" />
            <span>Embed</span>
          </button>
        </div>
      </div>

      {!isPlaying && !isRecovering && !sessionLoading && (
        <button
          type="button"
          onClick={onTogglePlayPause}
          aria-label="Play video"
          className="absolute inset-0 m-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-black/75 text-neon-blue backdrop-blur-md transition hover:scale-105 hover:border-neon-blue/60"
        >
          <Play className="ml-0.5 h-6 w-6 fill-current" />
        </button>
      )}

      <div
        data-no-swipe="true"
        className="absolute inset-x-0 bottom-0 z-20 space-y-2 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3.5 pb-3.5 pt-8"
      >
        <div className="relative flex items-center">
          <div className="pointer-events-none absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full bg-white/30 transition-all"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-neon-blue"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={safeMax}
            step={0.1}
            value={Math.min(currentTime, safeMax)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Seek video"
            className="hermit-range relative z-10 h-5 w-full cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlayPause}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white transition hover:bg-white/20"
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
              onClick={onToggleAutoAdvance}
              title={
                isSingleVideoQueue
                  ? "Single video loop (open a video from Library for auto-advance queue)"
                  : autoAdvance
                  ? "Auto-advance queue enabled"
                  : "Single video loop enabled"
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium transition ${
                isLoopMode
                  ? "border-white/[0.12] bg-black/70 text-slate-200 hover:border-white/25"
                  : "border-neon-blue/40 bg-neon-blue/15 text-neon-blue"
              }`}
            >
              {isLoopMode ? (
                <>
                  <Repeat className="h-3 w-3" />
                  <span>Loop</span>
                </>
              ) : (
                <>
                  <SkipForward className="h-3 w-3" />
                  <span>Auto</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onCycleSpeed}
              title="Cycle playback speed"
              className="inline-flex items-center rounded-lg border border-white/[0.12] bg-black/70 px-2 py-1 font-mono text-[11px] tabular-nums text-slate-200 transition hover:border-white/25 hover:text-white"
            >
              {playbackSpeed}x
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? "Unmute" : "Mute"}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-slate-200 transition hover:bg-white/20"
            >
              {muted ? (
                <VolumeX className="h-4 w-4 text-rose-300" />
              ) : (
                <Volume2 className="h-4 w-4 text-neon-blue" />
              )}
            </button>

            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Volume"
              className="hermit-range hidden w-16 cursor-pointer sm:block"
            />
          </div>
        </div>
      </div>
    </>
  );
}
