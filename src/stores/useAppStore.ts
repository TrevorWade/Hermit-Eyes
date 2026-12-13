import { create } from "zustand";
import { api, type AppHealth } from "../lib/api";
import type {
  AppSettings,
  AppSettingsPatch,
  CacheProgressEvent,
  CacheStats,
  CollectionSummary,
  Platform,
  ResolvedMedia,
  VideoRecord,
  VideoSort,
  WatchHistoryEntry,
} from "../types/media";

export type AppView =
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
  const raw = String(err).trim();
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

let sessionRequestCounter = 0;

interface AppState {
  activeView: AppView;
  health: AppHealth | null;
  sidebarCollapsed: boolean;
  quickAddOpen: boolean;
  collectionPickerVideoId: string | null;
  toasts: ToastMessage[];
  lastResolveError: ResolveErrorInfo | null;

  videos: VideoRecord[];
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
  saveVideoNotes: (videoId: string, notes: string) => Promise<void>;
  saveVideoCollections: (
    videoId: string,
    collectionIds: string[]
  ) => Promise<void>;
  removeVideo: (videoId: string) => Promise<void>;

  createCollection: (
    name: string,
    accentColor?: string | null,
    icon?: string | null
  ) => Promise<void>;
  renameCollection: (
    id: string,
    name: string,
    accentColor?: string | null
  ) => Promise<void>;
  deleteCollection: (id: string) => Promise<void>;

  clearWatchHistory: () => Promise<void>;
  clearOfflineCache: () => Promise<void>;
  patchSettings: (patch: AppSettingsPatch) => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeView: "feed",
  health: null,
  sidebarCollapsed: false,
  quickAddOpen: false,
  collectionPickerVideoId: null,
  toasts: [],
  lastResolveError: null,

  videos: [],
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

  setActiveView: (activeView) => set({ activeView }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setQuickAddOpen: (quickAddOpen) => set({ quickAddOpen }),
  setCollectionPickerVideoId: (collectionPickerVideoId) =>
    set({ collectionPickerVideoId }),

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
    set((state) => ({
      toasts: [...state.toasts.slice(-3), { id, message, tone }],
    }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 4200);
  },

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),

  clearResolveError: () => set({ lastResolveError: null }),

  bootstrap: async () => {
    try {
      const [health, settings, collections, cacheStats, watchHistory] =
        await Promise.all([
          api.health().catch(() => null),
          api.getSettings().catch(() => DEFAULT_SETTINGS),
          api.listCollections().catch(() => []),
          api.getCacheStats().catch(() => null),
          api.listWatchHistory(100, 0).catch(() => []),
        ]);

      set({
        health,
        settings,
        autoAdvance: settings.auto_advance,
        playbackSpeed: settings.default_playback_speed,
        collections,
        cacheStats,
        watchHistory,
      });

      await get().refreshLibrary();
    } catch {
      // Running outside Tauri or initial load error is handled gracefully.
    }
  },

  refreshLibrary: async () => {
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
            200
          )
        : await api.listVideos(
            {
              platform: platformFilter,
              collection_id: activeCollectionId,
              offline_only: offlineOnly,
            },
            sort,
            200,
            0
          );

      const filtered =
        trimmed && activeCollectionId
          ? videos.filter((v) =>
              v.collection_ids.includes(activeCollectionId)
            )
          : videos;

      set({ videos: filtered, libraryLoading: false });
    } catch (err) {
      set({ libraryLoading: false });
      get().pushToast(`Library load failed: ${String(err)}`, "error");
    }
  },

  refreshCollections: async () => {
    try {
      const collections = await api.listCollections();
      set({ collections });
    } catch (err) {
      get().pushToast(`Collections error: ${String(err)}`, "error");
    }
  },

  refreshHistory: async () => {
    try {
      const watchHistory = await api.listWatchHistory(100, 0);
      set({ watchHistory });
    } catch (err) {
      get().pushToast(`History error: ${String(err)}`, "error");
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

    set({ resolvingUrl: true, lastResolveError: null });
    try {
      const media = await api.resolveAndSaveUrl(trimmed);
      set({
        resolvingUrl: false,
        quickAddOpen: false,
        lastResolveError: null,
        activeMedia: media,
        activeView: "feed",
        queueIds: [media.id],
        queueIndex: 0,
        queueLabel: sourceLabel ? `${sourceLabel} Video` : "Single Video",
      });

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
    const reqId = ++sessionRequestCounter;
    set({ sessionLoading: true });
    try {
      const media = await api.getPlaybackSession(videoId);
      if (reqId !== sessionRequestCounter) return;
      set({ activeMedia: media, sessionLoading: false });
    } catch (err) {
      if (reqId !== sessionRequestCounter) return;
      set({ sessionLoading: false });
      get().pushToast(`Failed to open video: ${String(err)}`, "error");
    }
  },

  playFromQueue: async (videoIds, startIndex, label = "Feed") => {
    if (videoIds.length === 0) return;
    const boundedIndex = Math.max(0, Math.min(startIndex, videoIds.length - 1));
    const targetId = videoIds[boundedIndex];
    set({
      queueIds: videoIds,
      queueIndex: boundedIndex,
      queueLabel: label,
      activeView: "feed",
    });
    await get().loadSessionForVideo(targetId);
  },

  playNext: async () => {
    const { queueIds, queueIndex } = get();
    if (queueIds.length === 0) return;
    if (queueIndex + 1 >= queueIds.length) {
      get().pushToast("Reached the end of the queue.", "info");
      return;
    }
    const nextIdx = queueIndex + 1;
    set({ queueIndex: nextIdx });
    await get().loadSessionForVideo(queueIds[nextIdx]);
  },

  playPrev: async () => {
    const { queueIds, queueIndex } = get();
    if (queueIds.length === 0 || queueIndex <= 0) return;
    const prevIdx = queueIndex - 1;
    set({ queueIndex: prevIdx });
    await get().loadSessionForVideo(queueIds[prevIdx]);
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
    set((state) => ({
      downloadProgress: {
        ...state.downloadProgress,
        [evt.video_id]: evt,
      },
    }));

    if (evt.status === "completed") {
      void Promise.all([get().refreshLibrary(), get().refreshCacheStats()]);
      get().pushToast("Saved video for offline playback.", "success");
    } else if (evt.status === "failed" && evt.error) {
      get().pushToast(`Offline download failed: ${evt.error}`, "error");
    }
  },

  toggleOffline: async (videoId) => {
    const inVideos = get().videos.find((v) => v.id === videoId);
    const active = get().activeMedia;
    const isCached =
      inVideos?.is_cached_offline ??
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
          };
        });
        if (get().activeMedia?.id === videoId) {
          await get().loadSessionForVideo(videoId);
        }
        await get().refreshCacheStats();
        get().pushToast("Removed offline file.", "info");
      } catch (err) {
        get().pushToast(`Failed to remove offline copy: ${String(err)}`, "error");
      }
      return;
    }

    try {
      const updatedMedia = await api.downloadVideoOffline(videoId);
      set((state) => ({
        activeMedia:
          state.activeMedia?.id === videoId ? updatedMedia : state.activeMedia,
      }));
      await Promise.all([get().refreshLibrary(), get().refreshCacheStats()]);
    } catch (err) {
      get().pushToast(String(err), "error");
    }
  },

  saveVideoProgress: async (videoId, positionSecs, completed) => {
    try {
      const updated = await api.updateVideoProgress(
        videoId,
        positionSecs,
        completed
      );
      set((state) => ({
        videos: state.videos.map((v) => (v.id === videoId ? updated : v)),
        activeMedia:
          state.activeMedia?.id === videoId
            ? {
                ...state.activeMedia,
                last_position_secs: updated.last_position_secs,
                last_watched_at: updated.last_watched_at,
                watch_count: updated.watch_count,
              }
            : state.activeMedia,
      }));
      void get().refreshHistory();
    } catch {
      // Non-fatal during background progress ticks.
    }
  },

  saveVideoNotes: async (videoId, notes) => {
    try {
      const updated = await api.updateVideoNotes(videoId, notes);
      set((state) => ({
        videos: state.videos.map((v) => (v.id === videoId ? updated : v)),
        activeMedia:
          state.activeMedia?.id === videoId
            ? { ...state.activeMedia, notes: updated.notes }
            : state.activeMedia,
      }));
      get().pushToast("Notes saved.", "success");
    } catch (err) {
      get().pushToast(`Failed to save notes: ${String(err)}`, "error");
    }
  },

  saveVideoCollections: async (videoId, collectionIds) => {
    try {
      const saved = await api.setVideoCollections(videoId, collectionIds);
      set((state) => ({
        videos: state.videos.map((v) =>
          v.id === videoId ? { ...v, collection_ids: saved } : v
        ),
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
    } catch (err) {
      get().pushToast(`Collection update failed: ${String(err)}`, "error");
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
        return {
          videos: state.videos.filter((v) => v.id !== videoId),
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
      get().pushToast(`Delete failed: ${String(err)}`, "error");
    }
  },

  createCollection: async (name, accentColor, icon) => {
    try {
      await api.createCollection(name, accentColor, icon);
      await get().refreshCollections();
      get().pushToast(`Created collection "${name.trim()}".`, "success");
    } catch (err) {
      get().pushToast(`Create collection failed: ${String(err)}`, "error");
    }
  },

  renameCollection: async (id, name, accentColor) => {
    try {
      await api.renameCollection(id, name, accentColor, null);
      await get().refreshCollections();
      get().pushToast("Collection updated.", "success");
    } catch (err) {
      get().pushToast(`Rename failed: ${String(err)}`, "error");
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
      get().pushToast(`Delete collection failed: ${String(err)}`, "error");
    }
  },

  clearWatchHistory: async () => {
    try {
      await api.clearWatchHistory();
      set({ watchHistory: [] });
      get().pushToast("Watch history cleared.", "info");
    } catch (err) {
      get().pushToast(`Clear history failed: ${String(err)}`, "error");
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
      get().pushToast(`Cache clear failed: ${String(err)}`, "error");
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
      await Promise.all([get().refreshCacheStats(), get().refreshLibrary()]);
      get().pushToast("Settings saved.", "success");
    } catch (err) {
      get().pushToast(`Failed to update settings: ${String(err)}`, "error");
    }
  },
}));
