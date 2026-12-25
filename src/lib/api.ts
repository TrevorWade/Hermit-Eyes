import { invoke } from "@tauri-apps/api/core";
import {
  PAGE_SIZE,
  type ApiError,
  type AppSettings,
  type AppSettingsPatch,
  type CacheStats,
  type ClearCacheResult,
  type Collection,
  type CollectionSummary,
  type Platform,
  type ResolvedMedia,
  type VideoCaptionsResponse,
  type VideoListFilter,
  type VideoRecord,
  type VideoSort,
  type WatchHistoryEntry,
} from "../types/media";

export function isApiError(err: unknown): err is ApiError {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    "message" in err &&
    typeof (err as { code: unknown }).code === "string" &&
    typeof (err as { message: unknown }).message === "string"
  );
}

export function formatApiError(err: unknown): string {
  if (isApiError(err)) {
    return err.message.trim() || err.code;
  }
  return String(err).trim();
}

export interface AppHealth {
  app_name: string;
  target_os: string;
  target_arch: string;
  rust_version_note: string;
  fts5_enabled: boolean;
}

export const api = {
  health: () => invoke<AppHealth>("phase0_health"),

  resolveAndSaveUrl: (rawText: string) =>
    invoke<ResolvedMedia>("resolve_and_save_url", { rawText }),

  reResolveVideo: (videoId: string) =>
    invoke<ResolvedMedia>("re_resolve_video", { videoId }),

  getPlaybackSession: (videoId: string) =>
    invoke<ResolvedMedia>("get_playback_session", { videoId }),

  getVideoCaptions: (videoId: string, trackId?: string | null) =>
    invoke<VideoCaptionsResponse>("get_video_captions", {
      videoId,
      trackId: trackId ?? null,
    }),

  listVideos: (
    filter: VideoListFilter | null,
    sort: VideoSort | null,
    limit = PAGE_SIZE,
    offset = 0
  ) =>
    invoke<VideoRecord[]>("list_videos", {
      filter,
      sort,
      limit,
      offset,
    }),

  searchVideosFts: (
    query: string,
    platformFilter: Platform | null,
    offlineOnly: boolean,
    collectionId?: string | null,
    limit = PAGE_SIZE,
    offset = 0
  ) =>
    invoke<VideoRecord[]>("search_videos_fts", {
      query,
      platformFilter,
      collectionId: collectionId ?? null,
      offlineOnly,
      limit,
      offset,
    }),

  updateVideoProgress: (
    videoId: string,
    positionSecs: number,
    completed: boolean
  ) =>
    invoke<VideoRecord>("update_video_progress", {
      videoId,
      positionSecs,
      completed,
    }),

  updateVideoNotes: (videoId: string, notes: string) =>
    invoke<VideoRecord>("update_video_notes", { videoId, notes }),

  deleteVideo: (videoId: string) =>
    invoke<boolean>("delete_video", { videoId }),

  listCollections: () => invoke<CollectionSummary[]>("list_collections"),

  createCollection: (
    name: string,
    accentColor?: string | null,
    icon?: string | null
  ) =>
    invoke<Collection>("create_collection", {
      name,
      accentColor: accentColor ?? null,
      icon: icon ?? null,
    }),

  renameCollection: (
    id: string,
    name: string,
    accentColor?: string | null,
    icon?: string | null
  ) =>
    invoke<Collection>("rename_collection", {
      id,
      name,
      accentColor: accentColor ?? null,
      icon: icon ?? null,
    }),

  deleteCollection: (id: string) =>
    invoke<boolean>("delete_collection", { id }),

  setVideoCollections: (videoId: string, collectionIds: string[]) =>
    invoke<string[]>("set_video_collections", { videoId, collectionIds }),

  listWatchHistory: (limit = 100, offset = 0) =>
    invoke<WatchHistoryEntry[]>("list_watch_history", { limit, offset }),

  clearWatchHistory: () => invoke<number>("clear_watch_history"),

  downloadVideoOffline: (videoId: string) =>
    invoke<ResolvedMedia>("download_video_offline", { videoId }),

  removeOfflineVideo: (videoId: string) =>
    invoke<VideoRecord>("remove_offline_video", { videoId }),

  getCacheStats: () => invoke<CacheStats>("get_cache_stats"),

  clearOfflineCache: () => invoke<ClearCacheResult>("clear_offline_cache"),

  getSettings: () => invoke<AppSettings>("get_settings"),

  updateSettings: (patch: AppSettingsPatch) =>
    invoke<AppSettings>("update_settings", { patch }),
};
