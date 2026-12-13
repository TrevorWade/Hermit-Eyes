import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  ExternalLink,
  FolderPlus,
  Gauge,
  HardDrive,
  Link2,
  ListVideo,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Save,
  SkipForward,
  StickyNote,
  Tv,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "../../lib/api";
import { formatBytes, formatTime } from "../../lib/format";
import { readClipboardTextSafe } from "../../lib/intake";
import { useAppStore } from "../../stores/useAppStore";
import { PLATFORM_BADGE_CLASSES, PLATFORM_LABELS } from "../../types/media";
import { OfflineProgressButton } from "./OfflineProgressButton";

const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2] as const;

export function VerticalFeedPlayer() {
  const activeView = useAppStore((s) => s.activeView);
  const media = useAppStore((s) => s.activeMedia);
  const setActiveMedia = useAppStore((s) => s.setActiveMedia);
  const sessionLoading = useAppStore((s) => s.sessionLoading);
  const videos = useAppStore((s) => s.videos);
  const queueIds = useAppStore((s) => s.queueIds);
  const queueIndex = useAppStore((s) => s.queueIndex);
  const queueLabel = useAppStore((s) => s.queueLabel);
  const collections = useAppStore((s) => s.collections);
  const downloadProgress = useAppStore((s) => s.downloadProgress);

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
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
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
  const recoveryAttemptedForIdRef = useRef<string | null>(null);
  const lastSavedProgressAtRef = useRef<number>(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const [viewMode, setViewMode] = useState<"direct" | "embed">("direct");
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [isRecovering, setIsRecovering] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);
  const [showMobileDrawer, setShowMobileDrawer] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  const sourceKey = media
    ? `${media.id}::${media.stream_proxy_url ?? media.embed_url}::${media.playback_mode}`
    : null;

  useEffect(() => {
    if (!media || !sourceKey) {
      prevSourceKeyRef.current = null;
      return;
    }
    if (prevSourceKeyRef.current === sourceKey) {
      return;
    }
    prevSourceKeyRef.current = sourceKey;

    const canUseDirect =
      media.playback_mode !== "embed_fallback" && Boolean(media.stream_proxy_url);
    setViewMode(canUseDirect ? "direct" : "embed");
    setCurrentTime(media.last_position_secs || 0);
    setDuration(media.duration_secs ?? 0);
    setBufferedPct(0);
    setIsPlaying(false);
    setIsRecovering(false);

    if (recoveryAttemptedForIdRef.current !== media.id) {
      recoveryAttemptedForIdRef.current = null;
    }
    if (
      pendingSeekRef.current === null &&
      media.last_position_secs > 2 &&
      (!media.duration_secs || media.last_position_secs < media.duration_secs - 2)
    ) {
      pendingSeekRef.current = media.last_position_secs;
    }
  }, [sourceKey, media]);

  useEffect(() => {
    setNotesDraft(media?.notes ?? "");
  }, [media?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed, viewMode, media?.id]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
      videoRef.current.volume = volume;
    }
  }, [muted, volume, viewMode, media?.id]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch((err) => {
        pushToast(`Playback start blocked: ${String(err)}`, "warning");
      });
    } else {
      video.pause();
    }
  }, [pushToast]);

  const handleSeek = useCallback((nextSeconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    const maxTime = Number.isFinite(video.duration) && video.duration > 0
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
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackSpeed(next);
  }, [playbackSpeed, setPlaybackSpeed]);

  const triggerReResolve = useCallback(
    async (isAutomatic: boolean, resumePosition = 0) => {
      if (!media || isRecovering) return;
      setIsRecovering(true);
      pushToast(
        isAutomatic
          ? "Direct stream expired. Re-resolving URL once..."
          : "Refreshing video stream...",
        "info"
      );

      try {
        const updated = await api.reResolveVideo(media.id);
        if (
          updated.playback_mode !== "embed_fallback" &&
          updated.stream_proxy_url
        ) {
          pendingSeekRef.current = resumePosition;
          setActiveMedia(updated);
          setViewMode("direct");
          pushToast("Stream refreshed.", "success");
        } else {
          setActiveMedia(updated);
          setViewMode("embed");
          pushToast("Direct stream unavailable. Switched to Embed mode.", "warning");
        }
      } catch (err) {
        setViewMode("embed");
        pushToast(`Re-resolve failed (${String(err)}). Using Embed mode.`, "warning");
      } finally {
        setIsRecovering(false);
      }
    },
    [media, isRecovering, pushToast, setActiveMedia]
  );

  // Desktop keyboard shortcuts active only on Feed tab outside text inputs.
  useEffect(() => {
    if (activeView !== "feed" || !media) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") {
        e.preventDefault();
        void playNext();
      } else if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") {
        e.preventDefault();
        void playPrev();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMuted(!muted);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleSeek((videoRef.current?.currentTime ?? currentTime) - 5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleSeek((videoRef.current?.currentTime ?? currentTime) + 5);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeView,
    media,
    togglePlayPause,
    playNext,
    playPrev,
    setMuted,
    muted,
    handleSeek,
    currentTime,
  ]);

  const handleWatchFromClipboard = useCallback(async () => {
    if (resolvingUrl) return;
    try {
      const text = await readClipboardTextSafe();
      if (!text.trim()) {
        pushToast(
          "Your clipboard is empty. Copy a video link first, or paste it manually.",
          "warning"
        );
        return;
      }
      await resolveAndPlay(text, "Clipboard");
    } catch {
      pushToast("Could not read clipboard automatically. Paste your link here.", "info");
      setQuickAddOpen(true);
    }
  }, [resolvingUrl, pushToast, resolveAndPlay, setQuickAddOpen]);

  if (!media) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-5 pb-24 text-center md:p-8">
        <div className="w-full max-w-md space-y-5 rounded-3xl border border-white/[0.08] bg-surface-1 p-7 shadow-[0_0_55px_rgba(56,189,248,0.14)]">
          <img
            src="/hermit-eyes-icon.png"
            alt="Hermit Eyes"
            className="mx-auto h-16 w-16 rounded-2xl border border-neon-blue/35 bg-black object-contain shadow-[0_0_24px_rgba(56,189,248,0.28)]"
          />
          <div className="space-y-2">
            <h2 className="text-lg font-semibold tracking-tight text-white">
              Watch from Your Clipboard
            </h2>
            <p className="text-xs leading-relaxed text-slate-400">
              Copy a link from TikTok, Instagram, YouTube Shorts, or Facebook Reels, then tap below to watch it right inside Hermit Eyes.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleWatchFromClipboard()}
            disabled={resolvingUrl}
            className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink px-5 py-3.5 text-sm font-semibold text-white shadow-[0_0_28px_rgba(56,189,248,0.32)] transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
          >
            {resolvingUrl ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <ClipboardPaste className="h-5 w-5" />
            )}
            <span>{resolvingUrl ? "Loading Video..." : "Watch Copied Link"}</span>
          </button>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setQuickAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-neon-blue/40 hover:text-white"
            >
              <Link2 className="h-3.5 w-3.5 text-neon-blue" />
              Paste Link Manually
            </button>
            {videos.length > 0 && (
              <button
                type="button"
                onClick={() => void playFirstAvailable()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-neon-violet/45 hover:text-white"
              >
                <Play className="h-3.5 w-3.5 text-neon-pink" />
                Play Saved Library ({videos.length})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-white/[0.08] pt-4">
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${PLATFORM_BADGE_CLASSES.tiktok}`}>
              TikTok
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${PLATFORM_BADGE_CLASSES.instagram}`}>
              Instagram
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${PLATFORM_BADGE_CLASSES.youtube_shorts}`}>
              YouTube Shorts
            </span>
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${PLATFORM_BADGE_CLASSES.facebook_reels}`}>
              Facebook Reels
            </span>
          </div>
        </div>
      </div>
    );
  }

  const handleVideoError = () => {
    if (viewMode !== "direct") return;
    if (media.playback_mode === "local_cache") {
      setViewMode("embed");
      pushToast("Local cached file playback failed. Switched to Embed mode.", "error");
      return;
    }

    const resumePosition = videoRef.current?.currentTime ?? 0;
    if (recoveryAttemptedForIdRef.current !== media.id) {
      recoveryAttemptedForIdRef.current = media.id;
      void triggerReResolve(true, resumePosition);
    } else {
      setViewMode("embed");
      pushToast("Direct stream failed after retry. Switched to Embed mode.", "warning");
    }
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    if (Number.isFinite(video.duration) && video.duration > 0) {
      setDuration(video.duration);
    }
    video.playbackRate = playbackSpeed;
    video.muted = muted;
    video.volume = volume;

    if (pendingSeekRef.current !== null && pendingSeekRef.current > 0) {
      const target =
        video.duration > 0
          ? Math.min(pendingSeekRef.current, Math.max(0, video.duration - 1))
          : pendingSeekRef.current;
      video.currentTime = target;
      setCurrentTime(target);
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
      setIsPlaying(true);
    }
    const pos = video.currentTime;
    setCurrentTime(pos);

    const now = Date.now();
    if (now - lastSavedProgressAtRef.current >= 5000) {
      lastSavedProgressAtRef.current = now;
      const done =
        Number.isFinite(video.duration) &&
        video.duration > 2 &&
        pos >= video.duration - 1.5;
      void saveVideoProgress(media.id, pos, done);
    }
  };

  const handlePause = () => {
    setIsPlaying(false);
    const pos = videoRef.current?.currentTime ?? currentTime;
    void saveVideoProgress(media.id, pos, false);
  };

  const handleEnded = () => {
    const endPos = videoRef.current?.duration ?? duration;
    void saveVideoProgress(media.id, endPos, true);
    if (autoAdvance && hasNextInQueue) {
      void playNext();
    }
  };

  const handleProgress = () => {
    const video = videoRef.current;
    if (!video || !video.duration || video.buffered.length === 0) return;
    const end = video.buffered.end(video.buffered.length - 1);
    setBufferedPct(Math.min(100, Math.round((end / video.duration) * 100)));
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-swipe="true"]')) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = e.changedTouches[0];
    const deltaY = touch.clientY - touchStartRef.current.y;
    const deltaX = touch.clientX - touchStartRef.current.x;
    touchStartRef.current = null;

    if (Math.abs(deltaY) < 65 || Math.abs(deltaY) < Math.abs(deltaX) * 1.4) {
      return;
    }
    if (deltaY < 0) {
      void playNext();
    } else {
      void playPrev();
    }
  };

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    await saveVideoNotes(media.id, notesDraft);
    setSavingNotes(false);
  };

  const hasQueue = queueIds.length > 0;
  const isSingleVideoQueue = queueIds.length <= 1;
  const hasNextInQueue = queueIds.length > 1 && queueIndex + 1 < queueIds.length;
  const canPrev = hasQueue && queueIndex > 0;
  const canNext = hasNextInQueue;
  const queuedVideos = queueIds
    .map((id) => videos.find((v) => v.id === id))
    .filter((v): v is NonNullable<typeof v> => Boolean(v));

  const assignedCollections = collections.filter((c) =>
    media.collection_ids.includes(c.id)
  );

  const modeBadgeLabel =
    viewMode === "embed"
      ? "EmbedFallback"
      : media.playback_mode === "local_cache" || media.is_cached_offline
      ? "LocalCache"
      : "DirectProxy";

  const modeBadgeClass =
    modeBadgeLabel === "LocalCache"
      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
      : modeBadgeLabel === "DirectProxy"
      ? "border-neon-blue/45 bg-neon-blue/15 text-sky-200"
      : "border-neon-violet/45 bg-neon-violet/15 text-purple-200";

  return (
    <div className="mx-auto grid w-full max-w-6xl min-w-0 grid-cols-1 gap-5 p-3 pb-24 md:p-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* Center Theater Stage */}
      <div className="flex min-w-0 flex-col items-center gap-3">
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className={`relative w-full max-w-[400px] overflow-hidden rounded-3xl border border-white/15 bg-black shadow-[0_0_55px_rgba(56,189,248,0.16)] ${
            viewMode === "embed" || !media.stream_proxy_url
              ? ""
              : "aspect-[9/16]"
          }`}
        >
          {/* Embed Fallback View */}
          {viewMode === "embed" || !media.stream_proxy_url ? (
            <div className="flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-surface-1 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${PLATFORM_BADGE_CLASSES[media.platform]}`}
                  >
                    {PLATFORM_LABELS[media.platform]}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${modeBadgeClass}`}
                  >
                    {modeBadgeLabel}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      recoveryAttemptedForIdRef.current = null;
                      void triggerReResolve(false, 0);
                    }}
                    disabled={isRecovering}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] text-slate-200 hover:border-neon-blue/50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isRecovering ? "animate-spin" : ""}`}
                    />
                    Retry Direct
                  </button>
                  {media.stream_proxy_url && (
                    <button
                      type="button"
                      onClick={() => setViewMode("direct")}
                      className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] text-slate-200 hover:border-neon-violet/50"
                    >
                      <Tv className="h-3 w-3" />
                      Direct
                    </button>
                  )}
                </div>
              </div>

              <div
                className={
                  media.platform === "instagram"
                    ? "h-[620px] w-full bg-white sm:h-[700px]"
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

              <div className="flex items-center justify-between border-t border-white/[0.08] bg-surface-1 px-3 py-2 text-[11px] text-slate-400">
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
                  Open Original <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ) : (
            <>
              {/* Top Overlay Status + Quick Actions */}
              <div
                data-no-swipe="true"
                className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent p-3"
              >
                <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${PLATFORM_BADGE_CLASSES[media.platform]}`}
                  >
                    {PLATFORM_LABELS[media.platform]}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${modeBadgeClass}`}
                  >
                    {modeBadgeLabel === "LocalCache" && (
                      <HardDrive className="h-2.5 w-2.5" />
                    )}
                    {modeBadgeLabel}
                  </span>
                </div>

                <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      recoveryAttemptedForIdRef.current = null;
                      void triggerReResolve(
                        false,
                        videoRef.current?.currentTime ?? 0
                      );
                    }}
                    disabled={isRecovering}
                    title="Re-resolve direct stream"
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] text-slate-200 hover:border-neon-blue/50 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isRecovering ? "animate-spin" : ""}`}
                    />
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("embed")}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/70 px-2.5 py-1 text-[11px] text-slate-200 hover:border-neon-violet/50"
                  >
                    <Tv className="h-3 w-3" />
                    Embed
                  </button>
                </div>
              </div>

              <video
                ref={videoRef}
                key={media.stream_proxy_url}
                src={media.stream_proxy_url}
                poster={
                  media.local_thumbnail_url ?? media.thumbnail_url ?? undefined
                }
                loop={!autoAdvance || !hasNextInQueue}
                playsInline
                preload="auto"
                onClick={togglePlayPause}
                onPlay={() => setIsPlaying(true)}
                onPlaying={() => setIsPlaying(true)}
                onPause={handlePause}
                onEnded={handleEnded}
                onTimeUpdate={handleTimeUpdate}
                onLoadedMetadata={handleLoadedMetadata}
                onProgress={handleProgress}
                onError={handleVideoError}
                className="h-full w-full cursor-pointer bg-black object-contain"
              />

              {!isPlaying && !isRecovering && !sessionLoading && (
                <button
                  type="button"
                  onClick={togglePlayPause}
                  aria-label="Play video"
                  className="absolute inset-0 m-auto flex h-16 w-16 items-center justify-center rounded-full border border-neon-blue/45 bg-black/70 text-white shadow-[0_0_28px_rgba(56,189,248,0.35)] backdrop-blur-md transition hover:scale-105"
                >
                  <Play className="ml-0.5 h-7 w-7 fill-current text-neon-blue" />
                </button>
              )}

              {/* Bottom Neon Controls Bar */}
              <div
                data-no-swipe="true"
                className="absolute inset-x-0 bottom-0 z-20 space-y-2 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3.5 pb-3.5 pt-8"
              >
                {/* Scrub Bar with Buffered Track */}
                <div className="relative flex items-center">
                  <div className="pointer-events-none absolute inset-x-0 h-1 overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full bg-white/30 transition-all"
                      style={{ width: `${bufferedPct}%` }}
                    />
                    <div
                      className="absolute inset-y-0 left-0 bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink"
                      style={{
                        width: `${
                          duration > 0
                            ? Math.min(100, (currentTime / duration) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={duration > 0 ? duration : 100}
                    step={0.1}
                    value={Math.min(currentTime, duration > 0 ? duration : 100)}
                    onChange={(e) => handleSeek(Number(e.target.value))}
                    aria-label="Seek video"
                    className="hermit-range relative z-10 h-5 w-full cursor-pointer"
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
                      onClick={() => setAutoAdvance(!autoAdvance)}
                      title={
                        isSingleVideoQueue
                          ? "Single video mode (open a video from Library for auto-advance queue)"
                          : autoAdvance
                          ? "Auto-advance queue enabled"
                          : "Loop current video"
                      }
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-medium transition ${
                        isSingleVideoQueue || !autoAdvance
                          ? "border-neon-violet/45 bg-neon-violet/15 text-purple-200"
                          : "border-neon-blue/45 bg-neon-blue/15 text-sky-200"
                      }`}
                    >
                      {isSingleVideoQueue || !autoAdvance ? (
                        <>
                          <Repeat className="h-3 w-3" />
                          Loop
                        </>
                      ) : (
                        <>
                          <SkipForward className="h-3 w-3" />
                          Auto
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={cycleSpeed}
                      title="Cycle playback speed"
                      className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 font-mono text-[11px] text-slate-200 transition hover:border-neon-pink/50"
                    >
                      <Gauge className="h-3 w-3 text-neon-pink" />
                      {playbackSpeed}x
                    </button>

                    <button
                      type="button"
                      onClick={() => setMuted(!muted)}
                      aria-label={muted ? "Unmute" : "Mute"}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-slate-200 hover:bg-white/20"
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
                      onChange={(e) => {
                        const nextVol = Number(e.target.value);
                        setVolume(nextVol);
                        if (nextVol > 0 && muted) setMuted(false);
                      }}
                      aria-label="Volume"
                      className="hermit-range hidden w-16 cursor-pointer sm:block"
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {(isRecovering || sessionLoading) && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/80 backdrop-blur-sm">
              <Loader2 className="h-7 w-7 animate-spin text-neon-blue" />
              <p className="text-xs font-medium text-slate-200">
                {sessionLoading ? "Opening video session..." : "Refreshing stream URL..."}
              </p>
            </div>
          )}
        </div>

        {/* Action Toolbar Below Stage */}
        <div className="flex w-full max-w-[400px] flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-surface-1 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <OfflineProgressButton
              isCached={media.is_cached_offline}
              progress={downloadProgress[media.id]}
              onClick={() => void toggleOffline(media.id)}
            />
            <button
              type="button"
              onClick={() => setCollectionPickerVideoId(media.id)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/65 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-neon-violet/50 hover:text-white"
            >
              <FolderPlus className="h-3.5 w-3.5 text-neon-violet" />
              Collections
            </button>
            <a
              href={media.canonical_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/65 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-neon-blue/50 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5 text-neon-blue" />
              Original
            </a>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void playPrev()}
              disabled={!canPrev}
              title="Previous video (K or Up Arrow)"
              className="rounded-lg border border-white/10 bg-surface-2 p-1.5 text-slate-200 hover:border-neon-blue/40 disabled:opacity-35"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void playNext()}
              disabled={!canNext}
              title="Next video (J or Down Arrow)"
              className="rounded-lg border border-white/10 bg-surface-2 p-1.5 text-slate-200 hover:border-neon-blue/40 disabled:opacity-35"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowMobileDrawer((v) => !v)}
          className="flex w-full max-w-[400px] items-center justify-between rounded-2xl border border-white/[0.08] bg-surface-1 px-4 py-2.5 text-xs font-medium text-slate-200 lg:hidden"
        >
          <span className="flex items-center gap-2">
            <ListVideo className="h-4 w-4 text-neon-blue" />
            Details, Notes & Queue ({queueIds.length})
          </span>
          <ChevronDown
            className={`h-4 w-4 transition ${showMobileDrawer ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {/* Right / Mobile Drawer: Metadata, Notes, Diagnostics, Queue */}
      <aside
        className={`min-w-0 space-y-4 ${
          showMobileDrawer ? "block" : "hidden lg:block"
        }`}
      >
        {/* Metadata Card */}
        <section className="space-y-3 rounded-3xl border border-white/[0.08] bg-surface-1 p-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${PLATFORM_BADGE_CLASSES[media.platform]}`}
              >
                {PLATFORM_LABELS[media.platform]}
              </span>
              {media.is_cached_offline && (
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] tabular-nums text-emerald-200">
                  {formatBytes(media.cached_file_size_bytes)}
                </span>
              )}
              <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-400">
                {media.watch_count} plays
              </span>
            </div>
            <h2 className="text-sm font-semibold leading-snug text-white">
              {media.title}
            </h2>
            {(media.author_name || media.author_handle) && (
              <p className="text-xs text-slate-400">
                {media.author_name}
                {media.author_name && media.author_handle ? " | " : ""}
                {media.author_handle}
              </p>
            )}
          </div>

          {assignedCollections.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {assignedCollections.map((col) => (
                <span
                  key={col.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-surface-2 px-2.5 py-0.5 text-[11px] text-slate-200"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: col.accent_color }}
                  />
                  {col.name}
                </span>
              ))}
            </div>
          )}

          {/* Notes Editor */}
          <div className="space-y-2 border-t border-white/[0.08] pt-3">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-slate-300">
                <StickyNote className="h-3.5 w-3.5 text-neon-pink" />
                Notes (FTS5 Searchable)
              </span>
              <button
                type="button"
                disabled={savingNotes || notesDraft.trim() === (media.notes ?? "").trim()}
                onClick={() => void handleSaveNotes()}
                className="inline-flex items-center gap-1 rounded-lg border border-neon-blue/40 bg-neon-blue/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-neon-blue/25 disabled:opacity-40"
              >
                <Save className="h-3 w-3" />
                Save
              </button>
            </div>
            <textarea
              rows={2}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Add keywords, timestamps, or tags for instant FTS5 lookup..."
              className="w-full resize-none rounded-xl border border-white/[0.08] bg-black px-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-neon-blue/60"
            />
          </div>

          <div className="hidden border-t border-white/[0.08] pt-2.5 text-[11px] text-slate-500 md:block">
            Shortcuts: Space Play/Pause, J/K Next/Prev, Left/Right Seek 5s, M Mute
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowDiagnostics((v) => !v)}
              className="text-[11px] font-medium text-slate-400 hover:text-neon-blue"
            >
              {showDiagnostics ? "Hide Diagnostics" : "Show Stream Diagnostics"}
            </button>
            {showDiagnostics && (
              <div className="mt-2 space-y-1 rounded-xl border border-white/[0.08] bg-black p-2.5 font-mono text-[10px] text-slate-400">
                <p className="break-all">
                  <span className="text-slate-500">Canonical:</span> {media.canonical_url}
                </p>
                <p>
                  <span className="text-slate-500">Mode:</span> {media.playback_mode}
                </p>
                {media.diagnostics.extractor_notes.map((note, idx) => (
                  <p key={idx} className="text-slate-300">
                    {note}
                  </p>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Queue Panel */}
        <section className="space-y-2.5 rounded-3xl border border-white/[0.08] bg-surface-1 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <ListVideo className="h-4 w-4 text-neon-blue" />
              <span>{queueLabel}</span>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              {queueIds.length > 0 ? `${queueIndex + 1} / ${queueIds.length}` : "0"}
            </span>
          </div>

          {queuedVideos.length === 0 ? (
            <p className="rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-4 text-center text-xs text-slate-500">
              Add videos or open a collection to build a feed queue.
            </p>
          ) : (
            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {queuedVideos.map((item, idx) => {
                const isCurrent = item.id === media.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void playFromQueue(queueIds, idx, queueLabel)}
                    className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition ${
                      isCurrent
                        ? "border-neon-blue/50 bg-neon-blue/10 text-white"
                        : "border-white/[0.08] bg-surface-2 text-slate-300 hover:border-white/20"
                    }`}
                  >
                    <div className="h-12 w-9 shrink-0 overflow-hidden rounded-lg bg-black">
                      {item.local_thumbnail_url ?? item.thumbnail_url ? (
                        <img
                          src={item.local_thumbnail_url ?? item.thumbnail_url ?? undefined}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[10px] text-slate-600">
                          9:16
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{item.title}</p>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                        <span>{PLATFORM_LABELS[item.platform]}</span>
                        {item.duration_secs && (
                          <span className="font-mono tabular-nums">
                            {formatTime(item.duration_secs)}
                          </span>
                        )}
                        {item.is_cached_offline && (
                          <span className="text-emerald-300">Offline</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
