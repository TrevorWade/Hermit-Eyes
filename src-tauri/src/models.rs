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
    pub fn display_name(self) -> &'static str {
        match self {
            Platform::TikTok => "TikTok",
            Platform::Instagram => "Instagram",
            Platform::YouTubeShorts => "YouTube Shorts",
            Platform::FacebookReels => "Facebook Reels",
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
    pub thumbnail_url: Option<String>,
    pub local_thumbnail_path: Option<String>,
    pub duration_secs: Option<f64>,
    pub playback_mode: PlaybackMode,
    pub stream_proxy_url: Option<String>,
    pub embed_url: String,
    pub is_cached_offline: bool,
    pub cached_file_size_bytes: Option<u64>,
    pub created_at: i64,
    pub last_watched_at: Option<i64>,
    pub last_position_secs: f64,
    pub diagnostics: ResolveDiagnostics,
}

#[derive(Debug, Error)]
pub enum ResolverError {
    #[error("No valid http/https URL found in input: {0}")]
    InvalidInput(String),

    #[error("Unsupported link host or platform: {0}")]
    UnsupportedPlatform(String),

    #[error("Network request failed: {0}")]
    NetworkError(String),

    #[error("Failed to parse platform response: {0}")]
    ParseError(String),

    #[error("Media item not found: {0}")]
    NotFound(String),
}
