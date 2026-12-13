import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  AppSettingsPatch,
  CacheStats,
  ClearCacheResult,
  Collection,
  CollectionSummary,
  Platform,
  ResolvedMedia,
  VideoCaptionsResponse,
  VideoListFilter,
  VideoRecord,
  VideoSort,
  WatchHistoryEntry,
} from "../types/media";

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
    limit = 200,
    offset = 0
  ) =>
    invoke<VideoRecord[]>("list_videos", {
      filter,
      sort,
      limit,
      offset,
    }),

  getVideo: (videoId: string) =>
    invoke<VideoRecord | null>("get_video", { videoId }),

  searchVideosFts: (
    query: string,
    platformFilter: Platform | null,
    offlineOnly: boolean,
    limit = 200
  ) =>
    invoke<VideoRecord[]>("search_videos_fts", {
      query,
      platformFilter,
      offlineOnly,
      limit,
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

  getVideoCollections: (videoId: string) =>
    invoke<Collection[]>("get_video_collections", { videoId }),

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
