import { useEffect, useRef } from "react";
import {
  Captions,
  Check,
  HardDrive,
  Loader2,
  MoreHorizontal,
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
import type { CaptionTrackInfo, Platform } from "../../types/media";
import { PlatformTag } from "../ui/primitives";

interface PlayerControlsProps {
  platform: Platform;
  modeLabel: "LocalCache" | "DirectProxy";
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
  playbackSpeed: number;
  muted: boolean;
  volume: number;
  captionsEnabled: boolean;
  captionsLoading: boolean;
  captionsUnavailable: boolean;
  captionTracks: CaptionTrackInfo[];
  selectedCaptionTrackId: string | null;
  activeCaptionText: string | null;
  onTogglePlayPause: () => void;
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
  onToggleCaptions: () => void;
  onSelectCaptionTrack: (trackId: string) => void;
  onRetryDirect: () => void;
  onSwitchToEmbed: () => void;
}

export function PlayerControls({
  platform,
  modeLabel,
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
  playbackSpeed,
  muted,
  volume,
  captionsEnabled,
  captionsLoading,
  captionsUnavailable,
  captionTracks,
  selectedCaptionTrackId,
  activeCaptionText,
  onTogglePlayPause,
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
  onToggleCaptions,
  onSelectCaptionTrack,
  onRetryDirect,
  onSwitchToEmbed,
}: PlayerControlsProps) {
  const safeMax = duration > 0 ? duration : 100;
  const progressPct =
    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const isLoopMode = isSingleVideoQueue || !autoAdvance;
  const showOverlay = controlsVisible && !isRecovering && !sessionLoading;

  const captionsActive = captionsEnabled && !captionsUnavailable;
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (menuOpen) {
      menuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
        ?.focus();
    }
  }, [menuOpen]);

  return (
    <>
      {captionsEnabled && activeCaptionText && (
        <div
          className={`pointer-events-none absolute inset-x-3 z-10 flex justify-center transition-all duration-200 ${
            showOverlay
              ? captionsUnavailable
                ? "bottom-36 md:bottom-32"
                : "bottom-32 md:bottom-28"
              : "bottom-4"
          }`}
        >
          <p className="max-w-[92%] whitespace-pre-line rounded-lg bg-black/80 px-3 py-1.5 text-center text-sm font-medium leading-snug text-white shadow-lg backdrop-blur-sm">
            {activeCaptionText}
          </p>
        </div>
      )}

      <div
        data-no-swipe="true"
        className={`absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 via-black/30 to-transparent p-3 transition-opacity duration-200 ease-out ${
          showOverlay
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0"
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <PlatformTag platform={platform} />
          {modeLabel === "LocalCache" && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/35 bg-black/75 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300 backdrop-blur-md">
              <HardDrive className="h-2.5 w-2.5" />
              <span>Offline</span>
            </span>
          )}
        </div>

        <div
          className="relative shrink-0"
          onKeyDown={(e) => {
            if (!menuOpen) return;
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onCloseMenu();
              menuTriggerRef.current?.focus();
              return;
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              const items = Array.from(
                menuRef.current?.querySelectorAll<HTMLButtonElement>(
                  '[role="menuitem"]:not(:disabled)'
                ) ?? []
              );
              if (items.length === 0) return;
              e.preventDefault();
              e.stopPropagation();
              const currentIndex = items.indexOf(
                document.activeElement as HTMLButtonElement
              );
              const nextIndex =
                e.key === "ArrowDown"
                  ? currentIndex === -1
                    ? 0
                    : (currentIndex + 1) % items.length
                  : currentIndex <= 0
                  ? items.length - 1
                  : currentIndex - 1;
              items[nextIndex].focus();
            }
          }}
        >
          <button
            ref={menuTriggerRef}
            type="button"
            onClick={() => {
              onUserActivity();
              onToggleMenu();
            }}
            aria-label="Player options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/65 text-slate-200 backdrop-blur-md transition hover:border-white/30 hover:text-white md:h-8 md:w-8"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-12 z-30 w-56 overflow-hidden rounded-xl border border-white/[0.12] bg-surface-1/95 p-1.5 text-xs shadow-2xl backdrop-blur-md md:top-10">
              <div
                ref={menuRef}
                role="menu"
                aria-label="Player options menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMenu();
                    onRetryDirect();
                  }}
                  disabled={isRecovering}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-slate-200 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-45"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-neon-blue ${
                      isRecovering ? "animate-spin" : ""
                    }`}
                  />
                  <span>Refresh stream</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseMenu();
                    onSwitchToEmbed();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-slate-200 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <Tv className="h-3.5 w-3.5 text-slate-300" />
                  <span>Switch to embed player</span>
                </button>

                {captionTracks.length > 1 && (
                  <div
                    role="group"
                    aria-label="Captions"
                    className="mt-1 border-t border-white/[0.08] pt-1"
                  >
                    <p
                      role="none"
                      className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400"
                    >
                      Captions
                    </p>
                    <div role="none" className="max-h-36 overflow-y-auto">
                      {captionTracks.map((track) => {
                        const active = selectedCaptionTrackId === track.id;
                        return (
                          <button
                            key={track.id}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              onSelectCaptionTrack(track.id);
                              onCloseMenu();
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition ${
                              active
                                ? "bg-neon-blue/15 text-neon-blue"
                                : "text-slate-300 hover:bg-white/[0.06] hover:text-white"
                            }`}
                          >
                            <span className="truncate">{track.label}</span>
                            {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {captionsUnavailable && (
                <div className="mt-1 border-t border-white/[0.08] px-2.5 py-1.5 text-[11px] text-slate-400">
                  Captions unavailable for this clip
                </div>
              )}

              <div className="mt-1 border-t border-white/[0.08] px-2.5 py-1.5 text-[10px] text-slate-400">
                {modeLabel === "LocalCache"
                  ? "Playing from offline cache"
                  : "Streaming directly"}
              </div>
            </div>
          )}
        </div>
      </div>

      <div
        className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition-opacity duration-200 ease-out ${
          showOverlay ? "opacity-100" : "opacity-0"
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onUserActivity();
            onTogglePlayPause();
          }}
          aria-label={isPlaying ? "Pause video" : "Play video"}
          className={`flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-black/70 text-neon-blue backdrop-blur-md transition hover:scale-105 hover:border-neon-blue/60 ${
            showOverlay ? "pointer-events-auto" : "pointer-events-none"
          }`}
        >
          {isPlaying ? (
            <Pause className="h-6 w-6 fill-current" />
          ) : (
            <Play className="ml-0.5 h-6 w-6 fill-current" />
          )}
        </button>
      </div>

      <div
        data-no-swipe="true"
        className={`absolute inset-x-0 bottom-0 z-20 space-y-2 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-2 pb-3.5 pt-8 transition-opacity duration-200 ease-out sm:px-3.5 ${
          showOverlay
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0"
        }`}
      >
        <div className="relative flex items-center">
          <div className="pointer-events-none absolute inset-x-0 h-[3px] overflow-hidden rounded-full bg-white/15">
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
            onPointerDown={onScrubStart}
            onPointerUp={onScrubEnd}
            onPointerCancel={onScrubEnd}
            onChange={(e) => {
              onUserActivity();
              onSeek(Number(e.target.value));
            }}
            aria-label="Seek video"
            className="hermit-range relative z-10 h-11 w-full cursor-pointer"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-xs sm:gap-2">
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                onUserActivity();
                onTogglePlayPause();
              }}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="flex h-11 w-11 items-center justify-center rounded-lg bg-white/10 text-white transition hover:bg-white/20 md:h-8 md:w-8"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="ml-0.5 h-4 w-4" />
              )}
            </button>
            <span className="font-mono text-[11px] tabular-nums text-slate-300">
              {formatTime(currentTime)}
              <span className="hidden sm:inline"> / {formatTime(duration)}</span>
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => {
                onUserActivity();
                onToggleCaptions();
              }}
              aria-label="Toggle closed captions"
              aria-pressed={captionsActive}
              title={
                captionsUnavailable
                  ? "Closed captions unavailable for this clip"
                  : captionsActive
                  ? "Turn off closed captions (C)"
                  : "Turn on closed captions (C)"
              }
              className={`flex h-11 w-11 items-center justify-center rounded-lg border transition md:h-8 md:w-8 ${
                captionsActive
                  ? "border-neon-blue/50 bg-neon-blue/20 text-neon-blue"
                  : captionsUnavailable
                  ? "border-white/[0.08] bg-black/55 text-slate-400 hover:border-white/20 hover:text-slate-200"
                  : "border-white/[0.12] bg-black/70 text-slate-200 hover:border-white/25 hover:text-white"
              }`}
            >
              {captionsLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-neon-blue" />
              ) : (
                <Captions className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onUserActivity();
                onToggleAutoAdvance();
              }}
              aria-label={isLoopMode ? "Loop mode" : "Auto-advance mode"}
              title={
                isSingleVideoQueue
                  ? "Single video loop (open a video from Library for auto-advance queue)"
                  : autoAdvance
                  ? "Auto-advance queue enabled"
                  : "Single video loop enabled"
              }
              className={`inline-flex h-11 w-11 items-center justify-center gap-1 rounded-lg border text-[10px] font-medium transition md:h-8 md:w-auto md:px-2 ${
                isLoopMode
                  ? "border-white/[0.12] bg-black/70 text-slate-200 hover:border-white/25"
                  : "border-neon-blue/40 bg-neon-blue/15 text-neon-blue"
              }`}
            >
              {isLoopMode ? (
                <>
                  <Repeat className="h-3.5 w-3.5 md:h-3 md:w-3" />
                  <span className="hidden md:inline">Loop</span>
                </>
              ) : (
                <>
                  <SkipForward className="h-3.5 w-3.5 md:h-3 md:w-3" />
                  <span className="hidden md:inline">Auto</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                onUserActivity();
                onCycleSpeed();
              }}
              title="Cycle playback speed"
              className="inline-flex h-11 min-w-[44px] items-center justify-center rounded-lg border border-white/[0.12] bg-black/70 px-2 font-mono text-[11px] tabular-nums text-slate-200 transition hover:border-white/25 hover:text-white md:h-8 md:min-w-0"
            >
              {playbackSpeed}x
            </button>

            <button
              type="button"
              onClick={() => {
                onUserActivity();
                onToggleMute();
              }}
              aria-label={muted ? "Unmute" : "Mute"}
              className="flex h-11 w-11 items-center justify-center rounded-lg bg-white/10 text-slate-200 transition hover:bg-white/20 md:h-8 md:w-8"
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
              onPointerDown={onScrubStart}
              onPointerUp={onScrubEnd}
              onPointerCancel={onScrubEnd}
              onChange={(e) => {
                onUserActivity();
                onVolumeChange(Number(e.target.value));
              }}
              aria-label="Volume"
              className="hermit-range hidden w-16 cursor-pointer sm:block"
            />
          </div>
        </div>

        {captionsUnavailable && (
          <p className="text-[11px] text-slate-400">
            Captions unavailable for this clip
          </p>
        )}
      </div>
    </>
  );
}
