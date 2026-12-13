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

export interface ResolvedMedia {
  id: string;
  platform: Platform;
  original_url: string;
  canonical_url: string;
  platform_video_id: string;
  title: string;
  author_name: string | null;
  author_handle: string | null;
  thumbnail_url: string | null;
  local_thumbnail_path: string | null;
  duration_secs: number | null;
  playback_mode: PlaybackMode;
  stream_proxy_url: string | null;
  embed_url: string;
  is_cached_offline: boolean;
  cached_file_size_bytes: number | null;
  created_at: number;
  last_watched_at: number | null;
  last_position_secs: number;
  diagnostics: ResolveDiagnostics;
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
