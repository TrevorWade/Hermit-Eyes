import { create } from "zustand";
import { api, formatApiError, isApiError, type AppHealth } from "../lib/api";
import {
  PAGE_SIZE,
  type AppSettings,
  type AppSettingsPatch,
  type CacheProgressEvent,
  type CacheStats,
  type Collection,
  type CollectionSummary,
  type Platform,
  type ResolvedMedia,
  type VideoRecord,
  type VideoSort,
  type WatchHistoryEntry,
} from "../types/media";

export type AppView =
  | "home"
  | "feed"
  | "library"
  | "collections"
  | "history"
  | "settings";

export type ToastTone = "info" | "success" | "warning" | "error";

export interface ToastMessage {
  id: string;
  message: string;
  tone: ToastTone;
}

const DEFAULT_SETTINGS: AppSettings = {
  offline_cache_cap_mb: 1024,
  auto_advance: true,
  default_playback_speed: 1,
  global_shortcut: "Ctrl+Shift+H",
  clipboard_auto_detect: true,
};

const CAPTIONS_PREF_KEY = "hermit-eyes:captions-enabled";

function readCaptionsPreference(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage?.getItem(CAPTIONS_PREF_KEY) === "true"
    );
  } catch {
    return false;
  }
}

function writeCaptionsPreference(enabled: boolean): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage?.setItem(CAPTIONS_PREF_KEY, enabled ? "true" : "false");
    }
  } catch {
    // Ignore storage quota or restricted WebView errors.
  }
}

export type ResolveErrorCategory =
  | "invalid"
  | "offline"
  | "private"
  | "rate_limit"
  | "generic";

export interface ResolveErrorInfo {
  message: string;
  rawInput: string;
  category: ResolveErrorCategory;
}

function classifyResolveError(err: unknown): {
  category: ResolveErrorCategory;
  message: string;
} {
  if (isApiError(err)) {
    const message = err.message.trim();
    switch (err.code) {
      case "invalid_url":
      case "unsupported_platform":
        return {
          category: "invalid",
          message:
            message ||
            "Unsupported or invalid video link. Copy a TikTok, Instagram, YouTube Shorts, or Facebook Reels URL.",
        };
      case "offline":
        return {
          category: "offline",
          message:
            message ||
            "You appear to be offline or the platform could not be reached. Open Library to watch offline-saved videos.",
        };
      case "private":
        return {
          category: "private",
          message:
            message ||
            "This video appears private, removed, or unavailable without login.",
        };
      case "rate_limited":
        return {
          category: "rate_limit",
          message:
            message ||
            "The platform temporarily rate-limited this request. Wait a moment and try again.",
        };
      default:
        return {
          category: "generic",
          message: message || "Could not load this video link.",
        };
    }
  }

  const raw = formatApiError(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes("no valid http/https url") ||
    lower.includes("unsupported link host")
  ) {
    return {
      category: "invalid",
      message:
        "Unsupported or invalid video link. Copy a TikTok, Instagram, YouTube Shorts, or Facebook Reels URL.",
    };
  }
  if (
    lower.includes("offline or unable") ||
    lower.includes("dns") ||
    lower.includes("timed out") ||
    lower.includes("connection") ||
    (typeof navigator !== "undefined" && !navigator.onLine)
  ) {
    return {
      category: "offline",
      message:
        "You appear to be offline or the platform could not be reached. Open Library to watch offline-saved videos.",
    };
  }
  if (
    lower.includes("private, removed") ||
    lower.includes("deleted") ||
    lower.includes("404") ||
    lower.includes("410")
  ) {
    return {
      category: "private",
      message:
        "This video appears private, removed, or unavailable without login.",
    };
  }
  if (lower.includes("rate-limited") || lower.includes("429")) {
    return {
      category: "rate_limit",
      message:
        "The platform temporarily rate-limited this request. Wait a moment and try again.",
    };
  }
  return {
    category: "generic",
    message: raw || "Could not load this video link.",
  };
}

function detectTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function mergeVideosIntoCache(
  cache: Record<string, VideoRecord>,
  records: VideoRecord[]
): Record<string, VideoRecord> {
  if (records.length === 0) return cache;
  const next = { ...cache };
  for (const record of records) {
    next[record.id] = record;
  }
  return next;
}

function resolvedMediaToRecord(
  media: ResolvedMedia,
  existing?: VideoRecord
): VideoRecord {
  return {
    id: media.id,
    platform: media.platform,
    original_url: media.original_url,
    canonical_url: media.canonical_url,
    platform_video_id: media.platform_video_id,
    title: media.title,
    author_name: media.author_name,
    author_handle: media.author_handle,
    notes: media.notes,
    thumbnail_url: media.thumbnail_url,
    local_thumbnail_path: media.local_thumbnail_path,
    local_thumbnail_url: media.local_thumbnail_url,
    duration_secs: media.duration_secs,
    embed_url: media.embed_url,
    local_video_path: existing?.local_video_path ?? null,
    is_cached_offline: media.is_cached_offline,
    cached_file_size_bytes: media.cached_file_size_bytes,
    last_position_secs: media.last_position_secs,
    watch_count: media.watch_count,
    created_at: media.created_at,
    last_watched_at: media.last_watched_at,
    cached_at: existing?.cached_at ?? null,
    last_accessed_at: existing?.last_accessed_at ?? null,
    collection_ids: media.collection_ids,
  };
}

let sessionRequestCounter = 0;
let resolveRequestCounter = 0;
let libraryRequestCounter = 0;
let confirmedQueueIndex = 0;
let queueNavInFlight = 0;
const toastTimers = new Map<string, number>();

interface AppState {
  activeView: AppView;
  health: AppHealth | null;
  sidebarCollapsed: boolean;
  quickAddOpen: boolean;
  collectionPickerVideoId: string | null;
  librarySearchFocusToken: number;
  toasts: ToastMessage[];
  lastResolveError: ResolveErrorInfo | null;

  videos: VideoRecord[];
  videosById: Record<string, VideoRecord>;
  hasMoreVideos: boolean;
  historyDirty: boolean;
  isTauriRuntime: boolean;
  bootstrapError: string | null;
  libraryLoading: boolean;
  searchQuery: string;
  platformFilter: Platform | null;
  offlineOnly: boolean;
  activeCollectionId: string | null;
  sort: VideoSort;

  collections: CollectionSummary[];
  watchHistory: WatchHistoryEntry[];
  settings: AppSettings;
  cacheStats: CacheStats | null;
  downloadProgress: Record<string, CacheProgressEvent>;

  queueIds: string[];
  queueIndex: number;
  queueLabel: string;
  activeMedia: ResolvedMedia | null;
  sessionLoading: boolean;
  resolvingUrl: boolean;

  autoAdvance: boolean;
  playbackSpeed: number;
  volume: number;
  muted: boolean;
  captionsEnabled: boolean;

  setActiveView: (view: AppView) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setQuickAddOpen: (open: boolean) => void;
  setCollectionPickerVideoId: (videoId: string | null) => void;
  requestLibrarySearchFocus: () => void;
  clearLibrarySearchFocus: () => void;

  setSearchQuery: (query: string) => void;
  setPlatformFilter: (platform: Platform | null) => void;
  setOfflineOnly: (offlineOnly: boolean) => void;
  setActiveCollectionId: (collectionId: string | null) => void;
  setSort: (sort: VideoSort) => void;

  setAutoAdvance: (autoAdvance: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setCaptionsEnabled: (enabled: boolean) => void;
  setActiveMedia: (media: ResolvedMedia | null) => void;

  pushToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  clearResolveError: () => void;

  bootstrap: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  loadMoreVideos: () => Promise<void>;
  upsertVideosInCache: (records: VideoRecord[]) => void;
  refreshCollections: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  refreshCacheStats: () => Promise<void>;

  resolveAndPlay: (
    rawText: string,
    sourceLabel?: string
  ) => Promise<ResolvedMedia | null>;
  loadSessionForVideo: (videoId: string) => Promise<void>;
  playFromQueue: (
    videoIds: string[],
    startIndex: number,
    label?: string
  ) => Promise<void>;
  playNext: () => Promise<void>;
  playPrev: () => Promise<void>;
  playFirstAvailable: () => Promise<void>;

  handleCacheProgressEvent: (evt: CacheProgressEvent) => void;
  toggleOffline: (videoId: string) => Promise<void>;

  saveVideoProgress: (
    videoId: string,
    positionSecs: number,
    completed: boolean
  ) => Promise<void>;
  saveVideoNotes: (videoId: string, notes: string) => Promise<boolean>;
  saveVideoCollections: (
    videoId: string,
    collectionIds: string[]
  ) => Promise<boolean>;
  removeVideo: (videoId: string) => Promise<void>;

  createCollection: (
    name: string,
    accentColor?: string | null,
    icon?: string | null
  ) => Promise<Collection | null>;
  renameCollection: (
    id: string,
    name: string,
    accentColor?: string | null
  ) => Promise<boolean>;
  deleteCollection: (id: string) => Promise<void>;

  clearWatchHistory: () => Promise<void>;
  clearOfflineCache: () => Promise<void>;
  patchSettings: (patch: AppSettingsPatch) => Promise<boolean>;
}

export const useAppStore = create<AppState>((set, get) => {
  const fetchPlaybackSession = async (
    videoId: string
  ): Promise<"ok" | "error" | "stale"> => {
    const reqId = ++sessionRequestCounter;
    set({ sessionLoading: true });
    try {
      const media = await api.getPlaybackSession(videoId);
      if (reqId !== sessionRequestCounter) return "stale";
      set((state) => ({
        activeMedia: media,
        sessionLoading: false,
        videosById: {
          ...state.videosById,
          [media.id]: resolvedMediaToRecord(media, state.videosById[media.id]),
        },
      }));
      return "ok";
    } catch (err) {
      if (reqId !== sessionRequestCounter) return "stale";
      set({ sessionLoading: false });
      get().pushToast(`Failed to open video: ${formatApiError(err)}`, "error");
      return "error";
    }
  };

  return {
  activeView: "home",
  health: null,
  sidebarCollapsed: false,
  quickAddOpen: false,
  collectionPickerVideoId: null,
  librarySearchFocusToken: 0,
  toasts: [],
  lastResolveError: null,

  videos: [],
  videosById: {},
  hasMoreVideos: false,
  historyDirty: false,
  isTauriRuntime: detectTauriRuntime(),
  bootstrapError: null,
  libraryLoading: false,
  searchQuery: "",
  platformFilter: null,
  offlineOnly: false,
  activeCollectionId: null,
  sort: "recent",

  collections: [],
  watchHistory: [],
  settings: DEFAULT_SETTINGS,
  cacheStats: null,
  downloadProgress: {},

  queueIds: [],
  queueIndex: 0,
  queueLabel: "Queue",
  activeMedia: null,
  sessionLoading: false,
  resolvingUrl: false,

  autoAdvance: true,
  playbackSpeed: 1,
  volume: 1,
  muted: false,
  captionsEnabled: readCaptionsPreference(),

  setActiveView: (activeView) => {
    set({ activeView });
    if (activeView === "history" && get().historyDirty) {
      void get().refreshHistory();
    }
  },
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setQuickAddOpen: (quickAddOpen) => set({ quickAddOpen }),
  setCollectionPickerVideoId: (collectionPickerVideoId) =>
    set({ collectionPickerVideoId }),
  requestLibrarySearchFocus: () =>
    set((state) => ({
      librarySearchFocusToken: state.librarySearchFocusToken + 1,
    })),
  clearLibrarySearchFocus: () => set({ librarySearchFocusToken: 0 }),

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setPlatformFilter: (platformFilter) => set({ platformFilter }),
  setOfflineOnly: (offlineOnly) => set({ offlineOnly }),
  setActiveCollectionId: (activeCollectionId) => set({ activeCollectionId }),
  setSort: (sort) => set({ sort }),

  setAutoAdvance: (autoAdvance) => set({ autoAdvance }),
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
  setVolume: (volume) => set({ volume }),
  setMuted: (muted) => set({ muted }),
  setCaptionsEnabled: (captionsEnabled) => {
    writeCaptionsPreference(captionsEnabled);
    set({ captionsEnabled });
  },
  setActiveMedia: (activeMedia) => set({ activeMedia }),

  pushToast: (message, tone = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => {
      const kept = state.toasts.slice(-3);
      const keptIds = new Set(kept.map((t) => t.id));
      for (const old of state.toasts) {
        if (!keptIds.has(old.id)) {
          const oldTimer = toastTimers.get(old.id);
          if (oldTimer !== undefined) {
            window.clearTimeout(oldTimer);
            toastTimers.delete(old.id);
          }
        }
      }
      return {
        toasts: [...kept, { id, message, tone }],
      };
    });
    const timerId = window.setTimeout(() => {
      toastTimers.delete(id);
      get().dismissToast(id);
    }, 4200);
    toastTimers.set(id, timerId);
  },

  dismissToast: (id) => {
    const timerId = toastTimers.get(id);
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
      toastTimers.delete(id);
    }
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },

  clearResolveError: () => set({ lastResolveError: null }),

  bootstrap: async () => {
    const isTauriRuntime = detectTauriRuntime();
    set({ isTauriRuntime, bootstrapError: null });
    try {
      const [healthRes, settingsRes, collectionsRes, cacheStatsRes, historyRes] =
        await Promise.allSettled([
          api.health(),
          api.getSettings(),
          api.listCollections(),
          api.getCacheStats(),
          api.listWatchHistory(100, 0),
        ]);

      const firstRejected = [
        healthRes,
        settingsRes,
        collectionsRes,
        cacheStatsRes,
        historyRes,
      ].find((res): res is PromiseRejectedResult => res.status === "rejected");

      const health = healthRes.status === "fulfilled" ? healthRes.value : null;
      const settings =
        settingsRes.status === "fulfilled"
          ? settingsRes.value
          : DEFAULT_SETTINGS;
      const collections =
        collectionsRes.status === "fulfilled" ? collectionsRes.value : [];
      const cacheStats =
        cacheStatsRes.status === "fulfilled" ? cacheStatsRes.value : null;
      const watchHistory =
        historyRes.status === "fulfilled" ? historyRes.value : [];

      set((state) => ({
        health,
        settings,
        autoAdvance: settings.auto_advance,
        playbackSpeed: settings.default_playback_speed,
        collections,
        cacheStats,
        watchHistory,
        historyDirty: false,
        videosById: mergeVideosIntoCache(
          state.videosById,
          watchHistory.map((h) => h.video)
        ),
        bootstrapError:
          isTauriRuntime && firstRejected
            ? formatApiError(firstRejected.reason)
            : null,
      }));

      await get().refreshLibrary();
    } catch (err) {
      if (isTauriRuntime) {
        set({ bootstrapError: formatApiError(err) });
      }
    }
  },

  upsertVideosInCache: (records) => {
    if (records.length === 0) return;
    set((state) => ({
      videosById: mergeVideosIntoCache(state.videosById, records),
    }));
  },

  refreshLibrary: async () => {
    const reqId = ++libraryRequestCounter;
    const { searchQuery, platformFilter, offlineOnly, activeCollectionId, sort } =
      get();
    set({ libraryLoading: true });
    try {
      const trimmed = searchQuery.trim();
      const videos = trimmed
        ? await api.searchVideosFts(
            trimmed,
            platformFilter,
            offlineOnly,
            activeCollectionId,
            PAGE_SIZE,
            0
          )
        : await api.listVideos(
            {
              platform: platformFilter,
              collection_id: activeCollectionId,
              offline_only: offlineOnly,
            },
            sort,
            PAGE_SIZE,
            0
          );

      if (reqId !== libraryRequestCounter) return;
      set((state) => ({
        videos,
        videosById: mergeVideosIntoCache(state.videosById, videos),
        hasMoreVideos: videos.length === PAGE_SIZE,
        libraryLoading: false,
      }));
    } catch (err) {
      if (reqId !== libraryRequestCounter) return;
      set({ libraryLoading: false });
      get().pushToast(`Library load failed: ${formatApiError(err)}`, "error");
    }
  },

  loadMoreVideos: async () => {
    const {
      libraryLoading,
      hasMoreVideos,
      videos,
      searchQuery,
      platformFilter,
      offlineOnly,
      activeCollectionId,
      sort,
    } = get();
    if (libraryLoading || !hasMoreVideos) return;
    const reqId = ++libraryRequestCounter;
    const offset = videos.length;
    set({ libraryLoading: true });
    try {
      const trimmed = searchQuery.trim();
      const page = trimmed
        ? await api.searchVideosFts(
            trimmed,
            platformFilter,
            offlineOnly,
            activeCollectionId,
            PAGE_SIZE,
            offset
          )
        : await api.listVideos(
            {
              platform: platformFilter,
              collection_id: activeCollectionId,
              offline_only: offlineOnly,
            },
            sort,
            PAGE_SIZE,
            offset
          );

      if (reqId !== libraryRequestCounter) return;
      set((state) => {
        const seen = new Set(state.videos.map((v) => v.id));
        const mergedVideos = [...state.videos];
        for (const item of page) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            mergedVideos.push(item);
          }
        }
        return {
          videos: mergedVideos,
          videosById: mergeVideosIntoCache(state.videosById, page),
          hasMoreVideos: page.length === PAGE_SIZE,
          libraryLoading: false,
        };
      });
    } catch (err) {
      if (reqId !== libraryRequestCounter) return;
      set({ libraryLoading: false });
      get().pushToast(`Library load failed: ${formatApiError(err)}`, "error");
    }
  },

  refreshCollections: async () => {
    try {
      const collections = await api.listCollections();
      set({ collections });
    } catch (err) {
      get().pushToast(`Collections error: ${formatApiError(err)}`, "error");
    }
  },

  refreshHistory: async () => {
    try {
      const watchHistory = await api.listWatchHistory(100, 0);
      set((state) => ({
        watchHistory,
        historyDirty: false,
        videosById: mergeVideosIntoCache(
          state.videosById,
          watchHistory.map((h) => h.video)
        ),
      }));
    } catch (err) {
      get().pushToast(`History error: ${formatApiError(err)}`, "error");
    }
  },

  refreshCacheStats: async () => {
    try {
      const cacheStats = await api.getCacheStats();
      set({ cacheStats });
    } catch {
      // Ignore cache stat errors outside desktop/mobile runtime.
    }
  },

  resolveAndPlay: async (rawText, sourceLabel) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      get().pushToast("Paste a supported video link first.", "warning");
      return null;
    }

    const reqId = ++sessionRequestCounter;
    const resolveReqId = ++resolveRequestCounter;
    set({ resolvingUrl: true, lastResolveError: null });
    try {
      const media = await api.resolveAndSaveUrl(trimmed);
      if (reqId !== sessionRequestCounter) {
        set((state) => ({
          resolvingUrl:
            resolveReqId === resolveRequestCounter ? false : state.resolvingUrl,
          videosById: {
            ...state.videosById,
            [media.id]: resolvedMediaToRecord(media, state.videosById[media.id]),
          },
        }));
        return null;
      }

      confirmedQueueIndex = 0;
      set((state) => ({
        resolvingUrl: false,
        quickAddOpen: false,
        lastResolveError: null,
        activeMedia: media,
        activeView: "feed",
        queueIds: [media.id],
        queueIndex: 0,
        queueLabel: sourceLabel ? `${sourceLabel} Video` : "Single Video",
        videosById: {
          ...state.videosById,
          [media.id]: resolvedMediaToRecord(media, state.videosById[media.id]),
        },
      }));

      await Promise.all([
        get().refreshLibrary(),
        get().refreshCacheStats(),
        get().refreshHistory(),
      ]);

      get().pushToast(
        media.already_in_library
          ? `Already in library: opened "${media.title}"`
          : sourceLabel
          ? `Loaded via ${sourceLabel}`
          : `Playing ${media.title}`,
        media.already_in_library ? "info" : "success"
      );
      return media;
    } catch (err) {
      if (reqId !== sessionRequestCounter) {
        if (resolveReqId === resolveRequestCounter) {
          set({ resolvingUrl: false });
        }
        return null;
      }
      const classified = classifyResolveError(err);
      set({
        resolvingUrl: false,
        lastResolveError: {
          category: classified.category,
          message: classified.message,
          rawInput: trimmed,
        },
      });
      get().pushToast(classified.message, "error");
      return null;
    }
  },

  loadSessionForVideo: async (videoId) => {
    await fetchPlaybackSession(videoId);
  },

  playFromQueue: async (videoIds, startIndex, label = "Feed") => {
    if (videoIds.length === 0) return;
    const prev = {
      queueIds: get().queueIds,
      queueIndex: get().queueIndex,
      queueLabel: get().queueLabel,
      activeView: get().activeView,
    };
    const boundedIndex = Math.max(0, Math.min(startIndex, videoIds.length - 1));
    const targetId = videoIds[boundedIndex];
    set({
      queueIds: videoIds,
      queueIndex: boundedIndex,
      queueLabel: label,
      activeView: "feed",
    });
    const outcome = await fetchPlaybackSession(targetId);
    if (outcome === "ok") {
      confirmedQueueIndex = boundedIndex;
    } else if (outcome === "error") {
      set(prev);
    }
  },

  playNext: async () => {
    const { queueIds, queueIndex } = get();
    if (queueIds.length === 0) return;
    if (queueIndex + 1 >= queueIds.length) {
      get().pushToast("Reached the end of the queue.", "info");
      return;
    }
    if (queueNavInFlight === 0) {
      confirmedQueueIndex = queueIndex;
    }
    queueNavInFlight += 1;
    const nextIdx = queueIndex + 1;
    set({ queueIndex: nextIdx });
    try {
      const outcome = await fetchPlaybackSession(queueIds[nextIdx]);
      if (outcome === "ok") {
        confirmedQueueIndex = nextIdx;
      } else if (outcome === "error") {
        const len = get().queueIds.length;
        if (len > 0) {
          set({
            queueIndex: Math.max(0, Math.min(confirmedQueueIndex, len - 1)),
          });
        }
      }
    } finally {
      queueNavInFlight = Math.max(0, queueNavInFlight - 1);
    }
  },

  playPrev: async () => {
    const { queueIds, queueIndex } = get();
    if (queueIds.length === 0 || queueIndex <= 0) return;
    if (queueNavInFlight === 0) {
      confirmedQueueIndex = queueIndex;
    }
    queueNavInFlight += 1;
    const prevIdx = queueIndex - 1;
    set({ queueIndex: prevIdx });
    try {
      const outcome = await fetchPlaybackSession(queueIds[prevIdx]);
      if (outcome === "ok") {
        confirmedQueueIndex = prevIdx;
      } else if (outcome === "error") {
        const len = get().queueIds.length;
        if (len > 0) {
          set({
            queueIndex: Math.max(0, Math.min(confirmedQueueIndex, len - 1)),
          });
        }
      }
    } finally {
      queueNavInFlight = Math.max(0, queueNavInFlight - 1);
    }
  },

  playFirstAvailable: async () => {
    const { videos } = get();
    if (videos.length === 0) {
      set({ quickAddOpen: true });
      return;
    }
    await get().playFromQueue(
      videos.map((v) => v.id),
      0,
      "Library Feed"
    );
  },

  handleCacheProgressEvent: (evt) => {
    if (evt.status === "completed") {
      set((state) => {
        const nextProgress = { ...state.downloadProgress };
        delete nextProgress[evt.video_id];
        return { downloadProgress: nextProgress };
      });
      void Promise.all([get().refreshLibrary(), get().refreshCacheStats()]);
      get().pushToast("Saved video for offline playback.", "success");
    } else if (evt.status === "failed") {
      set((state) => {
        const nextProgress = { ...state.downloadProgress };
        delete nextProgress[evt.video_id];
        return { downloadProgress: nextProgress };
      });
      if (evt.error) {
        get().pushToast(`Offline download failed: ${evt.error}`, "error");
      }
    } else {
      set((state) => ({
        downloadProgress: {
          ...state.downloadProgress,
          [evt.video_id]: evt,
        },
      }));
    }
  },

  toggleOffline: async (videoId) => {
    const knownVideo =
      get().videosById[videoId] ?? get().videos.find((v) => v.id === videoId);
    const active = get().activeMedia;
    const isCached =
      knownVideo?.is_cached_offline ??
      (active?.id === videoId ? active.is_cached_offline : false);

    if (isCached) {
      try {
        const updated = await api.removeOfflineVideo(videoId);
        set((state) => {
          const nextProgress = { ...state.downloadProgress };
          delete nextProgress[videoId];
          return {
            downloadProgress: nextProgress,
            videos: state.videos.map((v) => (v.id === videoId ? updated : v)),
            videosById: {
              ...state.videosById,
              [videoId]: updated,
            },
          };
        });
        if (get().activeMedia?.id === videoId) {
          await get().loadSessionForVideo(videoId);
        }
        await get().refreshCacheStats();
        get().pushToast("Removed offline file.", "info");
      } catch (err) {
        get().pushToast(
          `Failed to remove offline copy: ${formatApiError(err)}`,
          "error"
        );
      }
      return;
    }

    try {
      const updatedMedia = await api.downloadVideoOffline(videoId);
      set((state) => ({
        activeMedia:
          state.activeMedia?.id === videoId ? updatedMedia : state.activeMedia,
        videosById: {
          ...state.videosById,
          [videoId]: resolvedMediaToRecord(
            updatedMedia,
            state.videosById[videoId]
          ),
        },
      }));
      await Promise.all([get().refreshLibrary(), get().refreshCacheStats()]);
    } catch (err) {
      get().pushToast(formatApiError(err), "error");
    }
  },

  saveVideoProgress: async (videoId, positionSecs, completed) => {
    try {
      const updated = await api.updateVideoProgress(
        videoId,
        positionSecs,
        completed
      );
      const isViewingHistory = get().activeView === "history";
      set((state) => ({
        videos: state.videos.map((v) => (v.id === videoId ? updated : v)),
        videosById: {
          ...state.videosById,
          [videoId]: updated,
        },
        activeMedia:
          state.activeMedia?.id === videoId
            ? {
                ...state.activeMedia,
                last_position_secs: updated.last_position_secs,
                last_watched_at: updated.last_watched_at,
                watch_count: updated.watch_count,
              }
            : state.activeMedia,
        historyDirty: isViewingHistory ? state.historyDirty : true,
      }));
      if (isViewingHistory) {
        void get().refreshHistory();
      }
    } catch {
      // Non-fatal during background progress ticks.
    }
  },

  saveVideoNotes: async (videoId, notes) => {
    try {
      const updated = await api.updateVideoNotes(videoId, notes);
      set((state) => ({
        videos: state.videos.map((v) => (v.id === videoId ? updated : v)),
        videosById: {
          ...state.videosById,
          [videoId]: updated,
        },
        activeMedia:
          state.activeMedia?.id === videoId
            ? { ...state.activeMedia, notes: updated.notes }
            : state.activeMedia,
      }));
      get().pushToast("Notes saved.", "success");
      return true;
    } catch (err) {
      get().pushToast(`Failed to save notes: ${formatApiError(err)}`, "error");
      return false;
    }
  },

  saveVideoCollections: async (videoId, collectionIds) => {
    try {
      const saved = await api.setVideoCollections(videoId, collectionIds);
      set((state) => ({
        videos: state.videos.map((v) =>
          v.id === videoId ? { ...v, collection_ids: saved } : v
        ),
        videosById: state.videosById[videoId]
          ? {
              ...state.videosById,
              [videoId]: {
                ...state.videosById[videoId],
                collection_ids: saved,
              },
            }
          : state.videosById,
        activeMedia:
          state.activeMedia?.id === videoId
            ? { ...state.activeMedia, collection_ids: saved }
            : state.activeMedia,
      }));
      await get().refreshCollections();
      if (get().activeCollectionId) {
        await get().refreshLibrary();
      }
      get().pushToast("Updated collections.", "success");
      return true;
    } catch (err) {
      get().pushToast(
        `Collection update failed: ${formatApiError(err)}`,
        "error"
      );
      return false;
    }
  },

  removeVideo: async (videoId) => {
    try {
      const deleted = await api.deleteVideo(videoId);
      if (!deleted) return;
      set((state) => {
        const nextQueue = state.queueIds.filter((id) => id !== videoId);
        const wasActive = state.activeMedia?.id === videoId;
        const nextIdx = Math.min(
          state.queueIndex,
          Math.max(0, nextQueue.length - 1)
        );
        confirmedQueueIndex = Math.min(
          confirmedQueueIndex,
          Math.max(0, nextQueue.length - 1)
        );
        const nextVideosById = { ...state.videosById };
        delete nextVideosById[videoId];
        return {
          videos: state.videos.filter((v) => v.id !== videoId),
          videosById: nextVideosById,
          queueIds: nextQueue,
          queueIndex: nextIdx,
          activeMedia: wasActive ? null : state.activeMedia,
        };
      });
      await Promise.all([
        get().refreshCollections(),
        get().refreshHistory(),
        get().refreshCacheStats(),
      ]);
      get().pushToast("Video removed from library.", "info");
    } catch (err) {
      get().pushToast(`Delete failed: ${formatApiError(err)}`, "error");
    }
  },

  createCollection: async (name, accentColor, icon) => {
    try {
      const created = await api.createCollection(name, accentColor, icon);
      await get().refreshCollections();
      get().pushToast(`Created collection "${name.trim()}".`, "success");
      return created;
    } catch (err) {
      get().pushToast(
        `Create collection failed: ${formatApiError(err)}`,
        "error"
      );
      return null;
    }
  },

  renameCollection: async (id, name, accentColor) => {
    try {
      await api.renameCollection(id, name, accentColor, null);
      await get().refreshCollections();
      get().pushToast("Collection updated.", "success");
      return true;
    } catch (err) {
      get().pushToast(`Rename failed: ${formatApiError(err)}`, "error");
      return false;
    }
  },

  deleteCollection: async (id) => {
    try {
      await api.deleteCollection(id);
      set((state) => ({
        activeCollectionId:
          state.activeCollectionId === id ? null : state.activeCollectionId,
      }));
      await Promise.all([get().refreshCollections(), get().refreshLibrary()]);
      get().pushToast("Collection deleted.", "info");
    } catch (err) {
      get().pushToast(
        `Delete collection failed: ${formatApiError(err)}`,
        "error"
      );
    }
  },

  clearWatchHistory: async () => {
    try {
      await api.clearWatchHistory();
      set({ watchHistory: [], historyDirty: false });
      get().pushToast("Watch history cleared.", "info");
    } catch (err) {
      get().pushToast(`Clear history failed: ${formatApiError(err)}`, "error");
    }
  },

  clearOfflineCache: async () => {
    try {
      const res = await api.clearOfflineCache();
      set({ downloadProgress: {} });
      await Promise.all([get().refreshLibrary(), get().refreshCacheStats()]);
      if (get().activeMedia) {
        await get().loadSessionForVideo(get().activeMedia!.id);
      }
      get().pushToast(
        `Cleared ${res.removed_video_count} cached video(s).`,
        "success"
      );
    } catch (err) {
      get().pushToast(`Cache clear failed: ${formatApiError(err)}`, "error");
    }
  },

  patchSettings: async (patch) => {
    try {
      const updated = await api.updateSettings(patch);
      set((state) => ({
        settings: updated,
        autoAdvance:
          typeof patch.auto_advance === "boolean"
            ? patch.auto_advance
            : state.autoAdvance,
        playbackSpeed:
          typeof patch.default_playback_speed === "number"
            ? patch.default_playback_speed
            : state.playbackSpeed,
      }));
      if (
        "offline_cache_cap_mb" in patch &&
        patch.offline_cache_cap_mb !== undefined
      ) {
        await Promise.all([get().refreshCacheStats(), get().refreshLibrary()]);
      }
      get().pushToast("Settings saved.", "success");
      return true;
    } catch (err) {
      get().pushToast(
        `Failed to update settings: ${formatApiError(err)}`,
        "error"
      );
      return false;
    }
  },
};
});
