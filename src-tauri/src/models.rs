use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Platform {
    #[serde(rename = "tiktok")]
    TikTok,
    #[serde(rename = "instagram")]
    Instagram,
    #[serde(rename = "youtube_shorts")]
    YouTubeShorts,
    #[serde(rename = "facebook_reels")]
    FacebookReels,
}

impl Platform {
    pub fn as_str(self) -> &'static str {
        match self {
            Platform::TikTok => "tiktok",
            Platform::Instagram => "instagram",
            Platform::YouTubeShorts => "youtube_shorts",
            Platform::FacebookReels => "facebook_reels",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Platform::TikTok => "TikTok",
            Platform::Instagram => "Instagram",
            Platform::YouTubeShorts => "YouTube Shorts",
            Platform::FacebookReels => "Facebook Reels",
        }
    }
}

impl std::str::FromStr for Platform {
    type Err = ();

    fn from_str(raw: &str) -> Result<Self, Self::Err> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "tiktok" => Ok(Platform::TikTok),
            "instagram" => Ok(Platform::Instagram),
            "youtube_shorts" => Ok(Platform::YouTubeShorts),
            "facebook_reels" => Ok(Platform::FacebookReels),
            _ => Err(()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackMode {
    DirectProxy,
    LocalCache,
    EmbedFallback,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ResolveDiagnostics {
    pub redirect_chain: Vec<String>,
    pub extractor_notes: Vec<String>,
    pub http_status: Option<u16>,
    pub direct_stream_found: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CaptionTrackInfo {
    pub id: String,
    pub language: String,
    pub label: String,
    pub is_auto_generated: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CaptionCue {
    pub start_secs: f64,
    pub end_secs: f64,
    pub text: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VideoCaptionsResponse {
    pub track: Option<CaptionTrackInfo>,
    pub cues: Vec<CaptionCue>,
    pub available_tracks: Vec<CaptionTrackInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResolvedMedia {
    pub id: String,
    pub platform: Platform,
    pub original_url: String,
    pub canonical_url: String,
    pub platform_video_id: String,
    pub title: String,
    pub author_name: Option<String>,
    pub author_handle: Option<String>,
    pub notes: String,
    pub thumbnail_url: Option<String>,
    pub local_thumbnail_path: Option<String>,
    pub local_thumbnail_url: Option<String>,
    pub duration_secs: Option<f64>,
    pub playback_mode: PlaybackMode,
    pub stream_proxy_url: Option<String>,
    pub embed_url: String,
    pub is_cached_offline: bool,
    pub cached_file_size_bytes: Option<u64>,
    pub watch_count: i64,
    pub created_at: i64,
    pub last_watched_at: Option<i64>,
    pub last_position_secs: f64,
    pub collection_ids: Vec<String>,
    #[serde(default)]
    pub already_in_library: bool,
    #[serde(default)]
    pub caption_tracks: Vec<CaptionTrackInfo>,
    pub diagnostics: ResolveDiagnostics,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoRecord {
    pub id: String,
    pub platform: Platform,
    pub original_url: String,
    pub canonical_url: String,
    pub platform_video_id: String,
    pub title: String,
    pub author_name: Option<String>,
    pub author_handle: Option<String>,
    pub notes: String,
    pub thumbnail_url: Option<String>,
    pub local_thumbnail_path: Option<String>,
    pub local_thumbnail_url: Option<String>,
    pub duration_secs: Option<f64>,
    pub embed_url: String,
    pub local_video_path: Option<String>,
    pub is_cached_offline: bool,
    pub cached_file_size_bytes: Option<u64>,
    pub last_position_secs: f64,
    pub watch_count: i64,
    pub created_at: i64,
    pub last_watched_at: Option<i64>,
    pub cached_at: Option<i64>,
    pub last_accessed_at: Option<i64>,
    pub collection_ids: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VideoListFilter {
    pub platform: Option<Platform>,
    pub collection_id: Option<String>,
    pub offline_only: Option<bool>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VideoSort {
    #[default]
    Recent,
    MostWatched,
    Duration,
    LastWatched,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub accent_color: String,
    pub icon: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectionSummary {
    pub id: String,
    pub name: String,
    pub accent_color: String,
    pub icon: Option<String>,
    pub created_at: i64,
    pub video_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WatchHistoryEntry {
    pub id: i64,
    pub video_id: String,
    pub watched_at: i64,
    pub completed: bool,
    pub video: VideoRecord,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheProgressEvent {
    pub video_id: String,
    pub bytes_downloaded: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheStats {
    pub cached_video_count: u64,
    pub cached_video_bytes: u64,
    pub cached_thumbnail_count: u64,
    pub cached_thumbnail_bytes: u64,
    pub cache_cap_mb: u64,
    pub cache_cap_bytes: u64,
    pub videos_dir: String,
    pub thumbs_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClearCacheResult {
    pub removed_video_count: u64,
    pub freed_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvictionReport {
    pub evicted_video_ids: Vec<String>,
    pub freed_bytes: u64,
    pub remaining_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub offline_cache_cap_mb: u64,
    pub auto_advance: bool,
    pub default_playback_speed: f64,
    pub global_shortcut: String,
    pub clipboard_auto_detect: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            offline_cache_cap_mb: 1024,
            auto_advance: true,
            default_playback_speed: 1.0,
            global_shortcut: "Ctrl+Shift+H".to_string(),
            clipboard_auto_detect: true,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AppSettingsPatch {
    pub offline_cache_cap_mb: Option<u64>,
    pub auto_advance: Option<bool>,
    pub default_playback_speed: Option<f64>,
    pub global_shortcut: Option<String>,
    pub clipboard_auto_detect: Option<bool>,
}

#[derive(Debug, Error)]
pub enum ResolverError {
    #[error("No valid http/https URL found in input: {0}")]
    InvalidInput(String),

    #[error("Unsupported link host or platform: {0}")]
    UnsupportedPlatform(String),

    #[error("Offline or unable to reach platform: {0}")]
    OfflineOrNetwork(String),

    #[error("This video appears private, removed, or unavailable: {0}")]
    PrivateOrRemoved(String),

    #[error("Platform rate-limited the request. Try again shortly: {0}")]
    RateLimited(String),

    #[error("Network request failed: {0}")]
    NetworkError(String),

    #[error("Failed to parse platform response: {0}")]
    ParseError(String),

    #[error("Media item not found: {0}")]
    NotFound(String),
}
