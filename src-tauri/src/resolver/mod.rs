pub mod facebook;
pub mod instagram;
pub mod tiktok;
pub mod url_utils;
pub mod youtube;

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, RwLock};

use chrono::Utc;
use reqwest::cookie::Jar;
use url::Url;
use uuid::Uuid;

use crate::models::{
    Platform, PlaybackMode, ResolveDiagnostics, ResolvedMedia, ResolverError,
};
use crate::proxy::StreamProxyState;

use self::facebook::FacebookExtractor;
use self::instagram::InstagramExtractor;
use self::tiktok::TikTokExtractor;
use self::url_utils::{build_http_client, detect_platform, extract_first_url};
use self::youtube::YouTubeExtractor;

#[derive(Debug, Clone)]
pub struct ExtractedStream {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub content_type: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ExtractedVideo {
    pub canonical_url: String,
    pub platform_video_id: String,
    pub title: String,
    pub author_name: Option<String>,
    pub author_handle: Option<String>,
    pub thumbnail_url: Option<String>,
    pub duration_secs: Option<f64>,
    pub direct_stream: Option<ExtractedStream>,
    pub embed_url: String,
    pub diagnostics: ResolveDiagnostics,
}

pub struct ResolveContext<'a> {
    pub original_url: &'a str,
    pub parsed_url: &'a Url,
    pub client: &'a reqwest::Client,
    pub cookie_jar: &'a Arc<Jar>,
    pub redirect_trail: &'a Arc<Mutex<Vec<String>>>,
}

pub trait PlatformExtractor: Send + Sync {
    fn platform(&self) -> Platform;

    fn extract<'a>(
        &'a self,
        ctx: &'a ResolveContext<'a>,
    ) -> Pin<Box<dyn Future<Output = Result<ExtractedVideo, ResolverError>> + Send + 'a>>;
}

pub struct LinkResolver {
    proxy: StreamProxyState,
    records: Arc<RwLock<HashMap<String, ResolvedMedia>>>,
    streams: Arc<RwLock<HashMap<String, ExtractedStream>>>,
    extractors: HashMap<Platform, Box<dyn PlatformExtractor>>,
}

impl LinkResolver {
    pub fn new(proxy: StreamProxyState) -> Self {
        let mut extractors: HashMap<Platform, Box<dyn PlatformExtractor>> = HashMap::new();
        extractors.insert(Platform::TikTok, Box::new(TikTokExtractor));
        extractors.insert(Platform::YouTubeShorts, Box::new(YouTubeExtractor));
        extractors.insert(Platform::Instagram, Box::new(InstagramExtractor));
        extractors.insert(Platform::FacebookReels, Box::new(FacebookExtractor));

        Self {
            proxy,
            records: Arc::new(RwLock::new(HashMap::new())),
            streams: Arc::new(RwLock::new(HashMap::new())),
            extractors,
        }
    }

    pub fn proxy(&self) -> &StreamProxyState {
        &self.proxy
    }

    pub fn get_cached_stream_by_canonical(&self, canonical_url: &str) -> Option<ExtractedStream> {
        self.streams
            .read()
            .ok()
            .and_then(|guard| guard.get(canonical_url).cloned())
    }

    pub fn get_recorded_media(&self, id: &str) -> Option<ResolvedMedia> {
        self.records
            .read()
            .ok()
            .and_then(|guard| guard.get(id).cloned())
    }

    pub async fn extract_direct_stream(
        &self,
        platform: Platform,
        canonical_url: &str,
    ) -> Result<Option<ExtractedStream>, ResolverError> {
        let parsed = Url::parse(canonical_url)
            .map_err(|e| ResolverError::InvalidInput(format!("{canonical_url}: {e}")))?;

        let extractor = self
            .extractors
            .get(&platform)
            .ok_or_else(|| ResolverError::UnsupportedPlatform(platform.display_name().to_string()))?;

        let cookie_jar = Arc::new(Jar::default());
        let redirect_trail = Arc::new(Mutex::new(Vec::new()));
        let client = build_http_client(Some(cookie_jar.clone()), Some(redirect_trail.clone()))?;

        let ctx = ResolveContext {
            original_url: canonical_url,
            parsed_url: &parsed,
            client: &client,
            cookie_jar: &cookie_jar,
            redirect_trail: &redirect_trail,
        };

        let extracted = extractor.extract(&ctx).await?;
        if let Some(ref stream) = extracted.direct_stream {
            if let Ok(mut guard) = self.streams.write() {
                guard.insert(extracted.canonical_url.clone(), stream.clone());
                if extracted.canonical_url != canonical_url {
                    guard.insert(canonical_url.to_string(), stream.clone());
                }
            }
        }
        Ok(extracted.direct_stream)
    }

    pub async fn resolve_canonical(
        &self,
        platform: Platform,
        original_url: &str,
        canonical_url: &str,
        existing_id: Option<String>,
    ) -> Result<ResolvedMedia, ResolverError> {
        let parsed = Url::parse(canonical_url)
            .map_err(|e| ResolverError::InvalidInput(format!("{canonical_url}: {e}")))?;
        self.resolve_for_platform(platform, original_url, &parsed, existing_id)
            .await
    }

    pub async fn resolve_raw_input(&self, raw_input: &str) -> Result<ResolvedMedia, ResolverError> {
        let extracted_url = extract_first_url(raw_input)
            .ok_or_else(|| ResolverError::InvalidInput(raw_input.trim().to_string()))?;

        let parsed = Url::parse(&extracted_url)
            .map_err(|e| ResolverError::InvalidInput(format!("{extracted_url}: {e}")))?;

        let platform = detect_platform(&parsed)
            .ok_or_else(|| ResolverError::UnsupportedPlatform(extracted_url.clone()))?;

        self.resolve_for_platform(platform, &extracted_url, &parsed, None)
            .await
    }

    pub async fn re_resolve_by_id(&self, id: &str) -> Result<ResolvedMedia, ResolverError> {
        let existing = self
            .records
            .read()
            .ok()
            .and_then(|guard| guard.get(id).cloned())
            .ok_or_else(|| ResolverError::NotFound(id.to_string()))?;

        let target_url = if !existing.canonical_url.is_empty() {
            existing.canonical_url.clone()
        } else {
            existing.original_url.clone()
        };

        let parsed = Url::parse(&target_url)
            .map_err(|e| ResolverError::InvalidInput(format!("{target_url}: {e}")))?;

        let mut updated = self
            .resolve_for_platform(existing.platform, &existing.original_url, &parsed, Some(existing.id.clone()))
            .await?;
        updated.created_at = existing.created_at;
        updated.last_position_secs = existing.last_position_secs;
        updated.last_watched_at = existing.last_watched_at;

        if let Ok(mut guard) = self.records.write() {
            guard.insert(updated.id.clone(), updated.clone());
        }

        Ok(updated)
    }

    pub fn get_diagnostics(&self, id: &str) -> Option<ResolveDiagnostics> {
        self.records
            .read()
            .ok()
            .and_then(|guard| guard.get(id).map(|m| m.diagnostics.clone()))
    }

    async fn resolve_for_platform(
        &self,
        platform: Platform,
        original_url: &str,
        parsed_url: &Url,
        existing_id: Option<String>,
    ) -> Result<ResolvedMedia, ResolverError> {
        let extractor = self
            .extractors
            .get(&platform)
            .ok_or_else(|| ResolverError::UnsupportedPlatform(platform.display_name().to_string()))?;

        let cookie_jar = Arc::new(Jar::default());
        let redirect_trail = Arc::new(Mutex::new(Vec::new()));
        let client = build_http_client(Some(cookie_jar.clone()), Some(redirect_trail.clone()))?;

        let ctx = ResolveContext {
            original_url,
            parsed_url,
            client: &client,
            cookie_jar: &cookie_jar,
            redirect_trail: &redirect_trail,
        };

        let extracted = extractor.extract(&ctx).await?;
        let mut diagnostics = extracted.diagnostics;
        diagnostics.direct_stream_found = extracted.direct_stream.is_some();

        let (playback_mode, stream_proxy_url) = if let Some(stream) = extracted.direct_stream {
            if let Ok(mut guard) = self.streams.write() {
                guard.insert(extracted.canonical_url.clone(), stream.clone());
            }
            let token =
                self.proxy
                    .register_remote(stream.url, stream.headers, stream.content_type);
            (
                PlaybackMode::DirectProxy,
                Some(StreamProxyState::proxy_url_for_token(&token)),
            )
        } else {
            (PlaybackMode::EmbedFallback, None)
        };

        let media = ResolvedMedia {
            id: existing_id.unwrap_or_else(|| Uuid::new_v4().to_string()),
            platform,
            original_url: original_url.to_string(),
            canonical_url: extracted.canonical_url,
            platform_video_id: extracted.platform_video_id,
            title: extracted.title,
            author_name: extracted.author_name,
            author_handle: extracted.author_handle,
            notes: String::new(),
            thumbnail_url: extracted.thumbnail_url,
            local_thumbnail_path: None,
            local_thumbnail_url: None,
            duration_secs: extracted.duration_secs,
            playback_mode,
            stream_proxy_url,
            embed_url: extracted.embed_url,
            is_cached_offline: false,
            cached_file_size_bytes: None,
            watch_count: 0,
            created_at: Utc::now().timestamp(),
            last_watched_at: None,
            last_position_secs: 0.0,
            collection_ids: Vec::new(),
            already_in_library: false,
            diagnostics,
        };

        if let Ok(mut guard) = self.records.write() {
            guard.insert(media.id.clone(), media.clone());
        }

        Ok(media)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "Requires live internet access to test all four upstream platforms"]
    async fn live_resolve_all_four_platforms() {
        let proxy = StreamProxyState::new();
        let resolver = LinkResolver::new(proxy.clone());

        let samples = [
            ("YouTube Shorts", "https://www.youtube.com/shorts/dQw4w9WgXcQ"),
            ("YouTube youtu.be", "https://youtu.be/dQw4w9WgXcQ"),
            ("TikTok Canonical", "https://www.tiktok.com/@tiktok/video/7106594312292453675"),
            ("Instagram Reel", "https://www.instagram.com/reel/C8xK9w2vQ1y/"),
            ("Facebook Reel", "https://www.facebook.com/reel/10160000000000000"),
        ];

        for (label, url) in samples {
            let result = resolver.resolve_raw_input(url).await;
            println!("=== {label} ({url}) ===");
            match result {
                Ok(media) => {
                    println!(
                        "OK platform={:?} mode={:?} id={} canonical={} embed={}",
                        media.platform,
                        media.playback_mode,
                        media.platform_video_id,
                        media.canonical_url,
                        media.embed_url
                    );
                    println!(
                        "   title={} author={:?} notes={:?}",
                        media.title, media.author_name, media.diagnostics.extractor_notes
                    );
                    assert!(!media.embed_url.is_empty());

                    if let Some(ref proxy_url) = media.stream_proxy_url {
                        let token = proxy_url.rsplit('/').next().unwrap_or_default();
                        let chunk = proxy.probe_remote_range(token, 0, 65535).await.unwrap();
                        println!(
                            "   proxy probe status={} content_type={:?} content_range={:?} bytes={} body={}",
                            chunk.status(),
                            chunk.headers().get(tauri::http::header::CONTENT_TYPE),
                            chunk.headers().get(tauri::http::header::CONTENT_RANGE),
                            chunk.body().len(),
                            if chunk.status().is_success() {
                                "<binary>".to_string()
                            } else {
                                String::from_utf8_lossy(chunk.body()).to_string()
                            }
                        );
                    }
                }
                Err(err) => {
                    panic!("Unexpected error resolving {label}: {err}");
                }
            }
        }
    }
}
