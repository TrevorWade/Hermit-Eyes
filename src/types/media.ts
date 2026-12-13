export type Platform =
  | "tiktok"
  | "instagram"
  | "youtube_shorts"
  | "facebook_reels";

export type PlaybackMode =
  | "direct_proxy"
  | "local_cache"
  | "embed_fallback";

export interface ResolveDiagnostics {
  redirect_chain: string[];
  extractor_notes: string[];
  http_status: number | null;
  direct_stream_found: boolean;
}

export interface CaptionTrackInfo {
  id: string;
  language: string;
  label: string;
  is_auto_generated: boolean;
}

export interface CaptionCue {
  start_secs: number;
  end_secs: number;
  text: string;
}

export interface VideoCaptionsResponse {
  track: CaptionTrackInfo | null;
  cues: CaptionCue[];
  available_tracks: CaptionTrackInfo[];
}

export interface ResolvedMedia {
  id: string;
  platform: Platform;
  original_url: string;
  canonical_url: string;
  platform_video_id: string;
  title: string;
  author_name: string | null;
  author_handle: string | null;
  notes: string;
  thumbnail_url: string | null;
  local_thumbnail_path: string | null;
  local_thumbnail_url: string | null;
  duration_secs: number | null;
  playback_mode: PlaybackMode;
  stream_proxy_url: string | null;
  embed_url: string;
  is_cached_offline: boolean;
  cached_file_size_bytes: number | null;
  watch_count: number;
  created_at: number;
  last_watched_at: number | null;
  last_position_secs: number;
  collection_ids: string[];
  already_in_library?: boolean;
  caption_tracks?: CaptionTrackInfo[];
  diagnostics: ResolveDiagnostics;
}

export interface VideoRecord {
  id: string;
  platform: Platform;
  original_url: string;
  canonical_url: string;
  platform_video_id: string;
  title: string;
  author_name: string | null;
  author_handle: string | null;
  notes: string;
  thumbnail_url: string | null;
  local_thumbnail_path: string | null;
  local_thumbnail_url: string | null;
  duration_secs: number | null;
  embed_url: string;
  local_video_path: string | null;
  is_cached_offline: boolean;
  cached_file_size_bytes: number | null;
  last_position_secs: number;
  watch_count: number;
  created_at: number;
  last_watched_at: number | null;
  cached_at: number | null;
  last_accessed_at: number | null;
  collection_ids: string[];
}

export interface VideoListFilter {
  platform?: Platform | null;
  collection_id?: string | null;
  offline_only?: boolean | null;
}

export type VideoSort =
  | "recent"
  | "most_watched"
  | "duration"
  | "last_watched";

export interface Collection {
  id: string;
  name: string;
  accent_color: string;
  icon: string | null;
  created_at: number;
}

export interface CollectionSummary {
  id: string;
  name: string;
  accent_color: string;
  icon: string | null;
  created_at: number;
  video_count: number;
}

export interface WatchHistoryEntry {
  id: number;
  video_id: string;
  watched_at: number;
  completed: boolean;
  video: VideoRecord;
}

export interface CacheProgressEvent {
  video_id: string;
  bytes_downloaded: number;
  total_bytes: number | null;
  percent: number | null;
  status: "starting" | "downloading" | "completed" | "failed";
  error: string | null;
}

export interface CacheStats {
  cached_video_count: number;
  cached_video_bytes: number;
  cached_thumbnail_count: number;
  cached_thumbnail_bytes: number;
  cache_cap_mb: number;
  cache_cap_bytes: number;
  videos_dir: string;
  thumbs_dir: string;
}

export interface ClearCacheResult {
  removed_video_count: number;
  freed_bytes: number;
}

export interface EvictionReport {
  evicted_video_ids: string[];
  freed_bytes: number;
  remaining_bytes: number;
}

export interface AppSettings {
  offline_cache_cap_mb: number;
  auto_advance: boolean;
  default_playback_speed: number;
  global_shortcut: string;
  clipboard_auto_detect: boolean;
}

export interface AppSettingsPatch {
  offline_cache_cap_mb?: number;
  auto_advance?: boolean;
  default_playback_speed?: number;
  global_shortcut?: string;
  clipboard_auto_detect?: boolean;
}

export const PLATFORM_LABELS: Record<Platform, string> = {
  tiktok: "TikTok",
  instagram: "Instagram",
  youtube_shorts: "YouTube Shorts",
  facebook_reels: "Facebook Reels",
};

export const PLATFORM_BADGE_CLASSES: Record<Platform, string> = {
  tiktok: "border-neon-pink/40 bg-neon-pink/15 text-pink-200",
  instagram: "border-neon-violet/40 bg-neon-violet/15 text-purple-200",
  youtube_shorts: "border-rose-500/40 bg-rose-500/15 text-rose-200",
  facebook_reels: "border-neon-blue/40 bg-neon-blue/15 text-sky-200",
};
