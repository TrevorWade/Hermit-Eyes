import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type TouchEvent,
} from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderPlus,
  ListVideo,
  Loader2,
  RefreshCw,
  Tv,
} from "lucide-react";
import { api } from "../../lib/api";
import { readClipboardTextSafe } from "../../lib/intake";
import { setPlaybackWakeLock } from "../../lib/wakeLock";
import { useAppStore } from "../../stores/useAppStore";
import type { CaptionCue, CaptionTrackInfo } from "../../types/media";
import { PlatformTag } from "../ui/primitives";
import { ClipboardHomeHero } from "./ClipboardHomeHero";
import { OfflineProgressButton } from "./OfflineProgressButton";
import { PlayerControls } from "./PlayerControls";
import { PlayerDrawer } from "./PlayerDrawer";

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
  const captionsEnabled = useAppStore((s) => s.captionsEnabled);
  const setCaptionsEnabled = useAppStore((s) => s.setCaptionsEnabled);

  const playNext = useAppStore((s) => s.playNext);
  const playPrev = useAppStore((s) => s.playPrev);
  const playFromQueue = useAppStore((s) => s.playFromQueue);
  const playFirstAvailable = useAppStore((s) => s.playFirstAvailable);
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const lastResolveError = useAppStore((s) => s.lastResolveError);
  const clearResolveError = useAppStore((s) => s.clearResolveError);
  const setOfflineOnly = useAppStore((s) => s.setOfflineOnly);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);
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
  const prevMediaIdRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const recoveryAttemptedForIdRef = useRef<string | null>(null);
  const lastSavedProgressAtRef = useRef<number>(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const isScrubbingRef = useRef(false);
  const captionReqRef = useRef(0);

  const [viewMode, setViewMode] = useState<"direct" | "embed">("direct");
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [isRecovering, setIsRecovering] = useState(false);
  const [showMobileDrawer, setShowMobileDrawer] = useState(false);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const [captionTracks, setCaptionTracks] = useState<CaptionTrackInfo[]>([]);
  const [selectedCaptionTrackId, setSelectedCaptionTrackId] = useState<
    string | null
  >(null);
  const [captionCues, setCaptionCues] = useState<CaptionCue[]>([]);
  const [captionsLoading, setCaptionsLoading] = useState(false);
  const [captionsCheckedForId, setCaptionsCheckedForId] = useState<
    string | null
  >(null);

  const sourceKey = media
    ? `${media.id}::${media.stream_proxy_url ?? media.embed_url}::${media.playback_mode}`
    : null;

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(
    (delayMs = 2200) => {
      clearHideTimer();
      const video = videoRef.current;
      if (
        !video ||
        video.paused ||
        video.ended ||
        menuOpen ||
        isScrubbingRef.current
      ) {
        return;
      }
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
        setMenuOpen(false);
        hideTimerRef.current = null;
      }, delayMs);
    },
    [clearHideTimer, menuOpen]
  );

  const revealControls = useCallback(
    (delayMs = 2600) => {
      setControlsVisible(true);
      scheduleHide(delayMs);
    },
    [scheduleHide]
  );

  useEffect(() => {
    return () => clearHideTimer();
  }, [clearHideTimer]);

  // Reset caption state cleanly when switching to a different video.
  useEffect(() => {
    const nextId = media?.id ?? null;
    if (prevMediaIdRef.current === nextId) {
      if (media?.caption_tracks?.length && captionTracks.length === 0) {
        setCaptionTracks(media.caption_tracks);
      }
      return;
    }
    prevMediaIdRef.current = nextId;
    captionReqRef.current += 1;
    setCaptionTracks(media?.caption_tracks ?? []);
    setSelectedCaptionTrackId(null);
    setCaptionCues([]);
    setCaptionsLoading(false);
    setCaptionsCheckedForId(null);
  }, [media?.id, media?.caption_tracks, captionTracks.length]);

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

    const canUseDirect =
      media.playback_mode !== "embed_fallback" && Boolean(media.stream_proxy_url);
    setViewMode(canUseDirect ? "direct" : "embed");
    setCurrentTime(media.last_position_secs || 0);
    setDuration(media.duration_secs ?? 0);
    setBufferedPct(0);
    setIsPlaying(false);
    setIsRecovering(false);
    setControlsVisible(true);
    setMenuOpen(false);
    clearHideTimer();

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
  }, [sourceKey, media, clearHideTimer]);

  // Manage overlay auto-hide whenever playback, recovery, or menu states change.
  useEffect(() => {
    if (
      viewMode === "embed" ||
      !isPlaying ||
      isRecovering ||
      sessionLoading ||
      menuOpen ||
      isScrubbingRef.current
    ) {
      clearHideTimer();
      setControlsVisible(true);
      return;
    }
    scheduleHide(1800);
  }, [
    viewMode,
    isPlaying,
    isRecovering,
    sessionLoading,
    menuOpen,
    clearHideTimer,
    scheduleHide,
  ]);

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

  // Keep screen awake during active direct playback and pause when app goes to background.
  useEffect(() => {
    const active = Boolean(
      media && viewMode === "direct" && isPlaying && !document.hidden
    );
    void setPlaybackWakeLock(active);
  }, [media, viewMode, isPlaying]);

  useEffect(() => {
    const pauseAndRelease = () => {
      const video = videoRef.current;
      if (video && !video.paused) {
        video.pause();
        setIsPlaying(false);
        if (media) {
          void saveVideoProgress(media.id, video.currentTime, false);
        }
      }
      void setPlaybackWakeLock(false);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        pauseAndRelease();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", pauseAndRelease);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", pauseAndRelease);
      void setPlaybackWakeLock(false);
    };
  }, [media, saveVideoProgress]);

  const loadCaptions = useCallback(
    async (
      videoId: string,
      trackId: string | null,
      notifyIfEmpty: boolean
    ) => {
      const reqId = ++captionReqRef.current;
      setCaptionsLoading(true);
      try {
        const res = await api.getVideoCaptions(videoId, trackId);
        if (reqId !== captionReqRef.current) return;
        setCaptionTracks(res.available_tracks);
        setSelectedCaptionTrackId(res.track?.id ?? null);
        setCaptionCues(res.cues);
        setCaptionsCheckedForId(videoId);
        if (res.cues.length === 0 && notifyIfEmpty) {
          pushToast("No closed captions available for this video.", "info");
          setCaptionsEnabled(false);
        }
      } catch {
        if (reqId !== captionReqRef.current) return;
        setCaptionsCheckedForId(videoId);
        if (notifyIfEmpty) {
          pushToast("Could not load closed captions for this clip.", "warning");
          setCaptionsEnabled(false);
        }
      } finally {
        if (reqId === captionReqRef.current) {
          setCaptionsLoading(false);
        }
      }
    },
    [pushToast, setCaptionsEnabled]
  );

  useEffect(() => {
    if (
      !media ||
      !captionsEnabled ||
      viewMode !== "direct" ||
      captionsLoading ||
      captionsCheckedForId === media.id
    ) {
      return;
    }
    void loadCaptions(media.id, selectedCaptionTrackId, false);
  }, [
    media,
    captionsEnabled,
    viewMode,
    captionsLoading,
    captionsCheckedForId,
    selectedCaptionTrackId,
    loadCaptions,
  ]);

  const handleToggleCaptions = useCallback(() => {
    if (!media) return;
    if (captionsCheckedForId === media.id && captionCues.length === 0) {
      setCaptionsEnabled(false);
      pushToast("No closed captions available for this video.", "info");
      return;
    }
    const next = !captionsEnabled;
    setCaptionsEnabled(next);
    if (next && captionsCheckedForId !== media.id && !captionsLoading) {
      void loadCaptions(media.id, selectedCaptionTrackId, true);
    }
  }, [
    media,
    captionsCheckedForId,
    captionCues.length,
    captionsEnabled,
    captionsLoading,
    selectedCaptionTrackId,
    setCaptionsEnabled,
    pushToast,
    loadCaptions,
  ]);

  const handleSelectCaptionTrack = useCallback(
    (trackId: string) => {
      if (!media) return;
      setSelectedCaptionTrackId(trackId);
      if (!captionsEnabled) {
        setCaptionsEnabled(true);
      }
      void loadCaptions(media.id, trackId, true);
    },
    [media, captionsEnabled, setCaptionsEnabled, loadCaptions]
  );

  const activeCaptionText = useMemo(() => {
    if (!captionsEnabled || captionCues.length === 0) return null;
    const active = captionCues.filter(
      (cue) => currentTime >= cue.start_secs && currentTime <= cue.end_secs
    );
    if (active.length === 0) return null;
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const cue of active) {
      const txt = cue.text.trim();
      if (txt && !seen.has(txt)) {
        seen.add(txt);
        lines.push(txt);
      }
      if (lines.length >= 2) break;
    }
    return lines.length > 0 ? lines.join("\n") : null;
  }, [captionsEnabled, captionCues, currentTime]);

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
    [menuOpen, controlsVisible, togglePlayPause, revealControls, scheduleHide, clearHideTimer]
  );

  const handleDirectMouseMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== "mouse") return;
      if (!isPlaying || isRecovering || sessionLoading) return;
      revealControls(2500);
    },
    [isPlaying, isRecovering, sessionLoading, revealControls]
  );

  const handleDirectMouseLeave = useCallback(() => {
    if (isPlaying && !menuOpen && !isScrubbingRef.current) {
      scheduleHide(300);
    }
  }, [isPlaying, menuOpen, scheduleHide]);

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
          pushToast(
            "Direct stream unavailable. Switched to Embed mode.",
            "warning"
          );
        }
      } catch (err) {
        setViewMode("embed");
        pushToast(
          `Re-resolve failed (${String(err)}). Using Embed mode.`,
          "warning"
        );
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

      if (e.key === "Escape" && menuOpen) {
        e.preventDefault();
        setMenuOpen(false);
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        revealControls(2200);
        togglePlayPause();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        revealControls(2400);
        handleToggleCaptions();
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") {
        e.preventDefault();
        void playNext();
      } else if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") {
        e.preventDefault();
        void playPrev();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        revealControls(2000);
        setMuted(!muted);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        revealControls(2200);
        handleSeek((videoRef.current?.currentTime ?? currentTime) - 5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        revealControls(2200);
        handleSeek((videoRef.current?.currentTime ?? currentTime) + 5);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeView,
    media,
    menuOpen,
    revealControls,
    togglePlayPause,
    handleToggleCaptions,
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
      pushToast(
        "Could not read clipboard automatically. Paste your link here.",
        "info"
      );
      setQuickAddOpen(true);
    }
  }, [resolvingUrl, pushToast, resolveAndPlay, setQuickAddOpen]);

  if (!media) {
    if (sessionLoading) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 pb-24">
          <Loader2 className="h-6 w-6 animate-spin text-neon-blue" />
          <p className="text-xs font-medium text-slate-400">
            Opening video session...
          </p>
        </div>
      );
    }

    return (
      <ClipboardHomeHero
        resolvingUrl={resolvingUrl}
        savedVideoCount={videos.length}
        lastError={lastResolveError}
        onWatchFromClipboard={() => void handleWatchFromClipboard()}
        onOpenQuickAdd={() => setQuickAddOpen(true)}
        onPlaySavedLibrary={() => void playFirstAvailable()}
        onDismissError={clearResolveError}
        onRetryLastError={(raw) => void resolveAndPlay(raw, "Retry")}
        onOpenOfflineLibrary={() => {
          clearResolveError();
          setOfflineOnly(true);
          setActiveView("library");
          void refreshLibrary();
        }}
      />
    );
  }

  const hasQueue = queueIds.length > 0;
  const isSingleVideoQueue = queueIds.length <= 1;
  const hasNextInQueue = queueIds.length > 1 && queueIndex + 1 < queueIds.length;
  const canPrev = hasQueue && queueIndex > 0;
  const canNext = hasNextInQueue;

  const isEmbedMode = viewMode === "embed" || !media.stream_proxy_url;
  const directModeLabel =
    media.playback_mode === "local_cache" || media.is_cached_offline
      ? "LocalCache"
      : "DirectProxy";
  const captionsUnavailable =
    captionsCheckedForId === media.id && captionCues.length === 0;

  const embedSrc =
    media.platform === "youtube_shorts" &&
    captionsEnabled &&
    !media.embed_url.includes("cc_load_policy=")
      ? `${media.embed_url}${media.embed_url.includes("?") ? "&" : "?"}cc_load_policy=1`
      : media.embed_url;

  const handleVideoError = () => {
    if (viewMode !== "direct") return;
    if (media.playback_mode === "local_cache") {
      setViewMode("embed");
      pushToast(
        "Local cached file playback failed. Switched to Embed mode.",
        "error"
      );
      return;
    }

    const resumePosition = videoRef.current?.currentTime ?? 0;
    if (recoveryAttemptedForIdRef.current !== media.id) {
      recoveryAttemptedForIdRef.current = media.id;
      void triggerReResolve(true, resumePosition);
    } else {
      setViewMode("embed");
      pushToast(
        "Direct stream failed after retry. Switched to Embed mode.",
        "warning"
      );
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
    setControlsVisible(true);
    clearHideTimer();
    const pos = videoRef.current?.currentTime ?? currentTime;
    void saveVideoProgress(media.id, pos, false);
  };

  const handleEnded = () => {
    setIsPlaying(false);
    setControlsVisible(true);
    clearHideTimer();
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

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-swipe="true"]')) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current) return;
    const touch = e.changedTouches[0];
    if (!touch) {
      touchStartRef.current = null;
      return;
    }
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

  return (
    <div className="mx-auto grid w-full max-w-6xl min-w-0 grid-cols-1 gap-5 p-3 pb-24 md:p-6 lg:grid-cols-[minmax(0,1fr)_350px]">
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
            <div className="flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-surface-1 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <PlatformTag platform={media.platform} />
                  <span className="rounded-md border border-white/[0.1] bg-black px-2 py-0.5 font-mono text-[10px] font-medium text-slate-300">
                    Embed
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
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${isRecovering ? "animate-spin" : ""}`}
                    />
                    <span>Retry Direct</span>
                  </button>
                  {media.stream_proxy_url && (
                    <button
                      type="button"
                      onClick={() => setViewMode("direct")}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-white/25 hover:text-white"
                    >
                      <Tv className="h-3 w-3" />
                      <span>Direct</span>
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
                  key={embedSrc}
                  src={embedSrc}
                  title={media.title}
                  allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="h-full w-full border-0"
                />
              </div>

              <div className="flex items-center justify-between border-t border-white/[0.08] bg-surface-1 px-3 py-2 text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-slate-400" />
                  Official Embed Fallback
                </span>
                <a
                  href={media.canonical_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-neon-blue hover:underline"
                >
                  <span>Open Original</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                key={media.stream_proxy_url}
                src={media.stream_proxy_url ?? undefined}
                poster={
                  media.local_thumbnail_url ?? media.thumbnail_url ?? undefined
                }
                loop={!autoAdvance || !hasNextInQueue}
                playsInline
                preload="auto"
                onClick={handleVideoSurfaceClick}
                onPlay={() => {
                  setIsPlaying(true);
                  scheduleHide(1800);
                }}
                onPlaying={() => {
                  setIsPlaying(true);
                  scheduleHide(1800);
                }}
                onPause={handlePause}
                onEnded={handleEnded}
                onTimeUpdate={handleTimeUpdate}
                onLoadedMetadata={handleLoadedMetadata}
                onProgress={handleProgress}
                onError={handleVideoError}
                className="h-full w-full cursor-pointer bg-black object-contain"
              />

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
                onTogglePlayPause={togglePlayPause}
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
                onScrubStart={() => {
                  isScrubbingRef.current = true;
                  clearHideTimer();
                  setControlsVisible(true);
                }}
                onScrubEnd={() => {
                  isScrubbingRef.current = false;
                  if (isPlaying) {
                    scheduleHide(2200);
                  }
                }}
                onToggleCaptions={handleToggleCaptions}
                onSelectCaptionTrack={handleSelectCaptionTrack}
                onRetryDirect={() => {
                  recoveryAttemptedForIdRef.current = null;
                  void triggerReResolve(
                    false,
                    videoRef.current?.currentTime ?? 0
                  );
                }}
                onSwitchToEmbed={() => setViewMode("embed")}
              />
            </>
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/25 hover:text-white"
            >
              <FolderPlus className="h-3.5 w-3.5 text-slate-400" />
              <span>Collections</span>
            </button>
            <a
              href={media.canonical_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/25 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5 text-neon-blue" />
              <span>Original</span>
            </a>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void playPrev()}
              disabled={!canPrev}
              title="Previous video (K or Up Arrow)"
              aria-label="Previous video"
              className="rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-35"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void playNext()}
              disabled={!canNext}
              title="Next video (J or Down Arrow)"
              aria-label="Next video"
              className="rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-35"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowMobileDrawer((open) => !open)}
          className="flex w-full max-w-[400px] items-center justify-between rounded-2xl border border-white/[0.08] bg-surface-1 px-4 py-2.5 text-xs font-medium text-slate-200 transition hover:border-white/20 lg:hidden"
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
        videos={videos}
        openOnMobile={showMobileDrawer}
        onSaveNotes={saveVideoNotes}
        onSelectQueueIndex={(idx) =>
          void playFromQueue(queueIds, idx, queueLabel)
        }
      />
    </div>
  );
}
