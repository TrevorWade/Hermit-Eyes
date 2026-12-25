pub mod captions;
pub mod facebook;
pub mod instagram;
pub mod tiktok;
pub mod url_utils;
pub mod youtube;

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use chrono::Utc;
use reqwest::cookie::Jar;
use url::Url;
use uuid::Uuid;

use crate::bounded_map::BoundedTtlMap;
use crate::models::{
    CaptionCue, CaptionTrackInfo, Platform, PlaybackMode, ResolveDiagnostics, ResolvedMedia,
    ResolverError, VideoCaptionsResponse,
};
use crate::net::validate_url_syntax;
use crate::proxy::StreamProxyState;

pub const RESOLVE_TIMEOUT: Duration = Duration::from_secs(30);
const RESOLVER_CACHE_TTL: Duration = Duration::from_secs(6 * 3600);
const RECORDS_CACHE_CAP: usize = 256;
const STREAMS_CACHE_CAP: usize = 256;
const SUBTITLES_CACHE_CAP: usize = 256;
const CAPTION_CACHE_CAP: usize = 64;

use self::captions::{fetch_and_parse_captions, select_preferred_track, ExtractedSubtitle};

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
    pub subtitle_tracks: Vec<ExtractedSubtitle>,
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

async fn run_extractor(
    extractor: &dyn PlatformExtractor,
    ctx: &ResolveContext<'_>,
) -> Result<ExtractedVideo, ResolverError> {
    tokio::time::timeout(RESOLVE_TIMEOUT, extractor.extract(ctx))
        .await
        .map_err(|_| {
            ResolverError::NetworkError(format!(
                "timed out after {}s while resolving {}",
                RESOLVE_TIMEOUT.as_secs(),
                extractor.platform().display_name()
            ))
        })?
}

pub struct LinkResolver {
    proxy: StreamProxyState,
    records: Arc<RwLock<BoundedTtlMap<String, ResolvedMedia>>>,
    streams: Arc<RwLock<BoundedTtlMap<String, ExtractedStream>>>,
    subtitles: Arc<RwLock<BoundedTtlMap<String, Vec<ExtractedSubtitle>>>>,
    caption_cache: Arc<RwLock<BoundedTtlMap<String, Vec<CaptionCue>>>>,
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
            records: Arc::new(RwLock::new(BoundedTtlMap::new(
                RECORDS_CACHE_CAP,
                RESOLVER_CACHE_TTL,
            ))),
            streams: Arc::new(RwLock::new(BoundedTtlMap::new(
                STREAMS_CACHE_CAP,
                RESOLVER_CACHE_TTL,
            ))),
            subtitles: Arc::new(RwLock::new(BoundedTtlMap::new(
                SUBTITLES_CACHE_CAP,
                RESOLVER_CACHE_TTL,
            ))),
            caption_cache: Arc::new(RwLock::new(BoundedTtlMap::new(
                CAPTION_CACHE_CAP,
                RESOLVER_CACHE_TTL,
            ))),
            extractors,
        }
    }

    pub fn proxy(&self) -> &StreamProxyState {
        &self.proxy
    }

    pub fn evict_video(&self, video_id: &str, canonical_url: &str) {
        if let Ok(mut guard) = self.records.write() {
            guard.retain(|k, rec| {
                k != video_id
                    && rec.id != video_id
                    && (canonical_url.is_empty() || rec.canonical_url != canonical_url)
            });
        }
        if !canonical_url.is_empty() {
            if let Ok(mut guard) = self.streams.write() {
                guard.retain(|k, _| k != canonical_url);
            }
            if let Ok(mut guard) = self.subtitles.write() {
                guard.retain(|k, _| k != canonical_url);
            }
            let caption_prefix = format!("{canonical_url}::");
            if let Ok(mut guard) = self.caption_cache.write() {
                guard.retain(|k, _| !k.starts_with(&caption_prefix));
            }
        }
    }

    pub fn get_cached_stream_by_canonical(&self, canonical_url: &str) -> Option<ExtractedStream> {
        let key = canonical_url.to_string();
        self.streams
            .write()
            .ok()
            .and_then(|mut guard| guard.get_cloned(&key))
    }

    pub fn get_caption_tracks_for_canonical(&self, canonical_url: &str) -> Vec<CaptionTrackInfo> {
        let key = canonical_url.to_string();
        self.subtitles
            .write()
            .ok()
            .and_then(|mut guard| {
                guard
                    .get(&key)
                    .map(|tracks| tracks.iter().map(ExtractedSubtitle::to_info).collect())
            })
            .unwrap_or_default()
    }

    pub async fn get_video_captions(
        &self,
        platform: Option<Platform>,
        canonical_url: &str,
        track_id: Option<&str>,
    ) -> Result<VideoCaptionsResponse, ResolverError> {
        let canonical_key = canonical_url.to_string();
        let mut tracks = self
            .subtitles
            .write()
            .ok()
            .and_then(|mut guard| guard.get_cloned(&canonical_key))
            .unwrap_or_default();

        if tracks.is_empty() {
            let parsed = validate_url_syntax(canonical_url)
                .map_err(|e| ResolverError::InvalidInput(format!("{canonical_url}: {e}")))?;
            let resolved_platform = platform
                .or_else(|| detect_platform(&parsed))
                .ok_or_else(|| ResolverError::UnsupportedPlatform(canonical_url.to_string()))?;

            if let Some(extractor) = self.extractors.get(&resolved_platform) {
                let cookie_jar = Arc::new(Jar::default());
                let redirect_trail = Arc::new(Mutex::new(Vec::new()));
                let client =
                    build_http_client(Some(cookie_jar.clone()), Some(redirect_trail.clone()))?;
                let ctx = ResolveContext {
                    original_url: canonical_url,
                    parsed_url: &parsed,
                    client: &client,
                    cookie_jar: &cookie_jar,
                    redirect_trail: &redirect_trail,
                };
                let extracted = run_extractor(extractor.as_ref(), &ctx).await?;
                tracks = extracted.subtitle_tracks.clone();
                if let Ok(mut guard) = self.subtitles.write() {
                    guard.insert(canonical_url.to_string(), tracks.clone());
                    if extracted.canonical_url != canonical_url {
                        guard.insert(extracted.canonical_url.clone(), tracks.clone());
                    }
                }
            }
        }

        let available_tracks: Vec<CaptionTrackInfo> =
            tracks.iter().map(ExtractedSubtitle::to_info).collect();

        let Some(selected) = select_preferred_track(&tracks, track_id) else {
            return Ok(VideoCaptionsResponse {
                track: None,
                cues: Vec::new(),
                available_tracks,
            });
        };

        let cache_key = format!("{canonical_url}::{}", selected.id);
        if let Some(cached) = self
            .caption_cache
            .write()
            .ok()
            .and_then(|mut guard| guard.get_cloned(&cache_key))
        {
            return Ok(VideoCaptionsResponse {
                track: Some(selected.to_info()),
                cues: cached,
                available_tracks,
            });
        }

        let client = build_http_client(None, None)?;
        let cues = fetch_and_parse_captions(&client, selected).await?;
        if let Ok(mut guard) = self.caption_cache.write() {
            guard.insert(cache_key, cues.clone());
        }

        Ok(VideoCaptionsResponse {
            track: Some(selected.to_info()),
            cues,
            available_tracks,
        })
    }

    pub fn get_recorded_media(&self, id: &str) -> Option<ResolvedMedia> {
        let key = id.to_string();
        self.records
            .write()
            .ok()
            .and_then(|mut guard| guard.get_cloned(&key))
    }

    pub async fn extract_direct_stream(
        &self,
        platform: Platform,
        canonical_url: &str,
    ) -> Result<Option<ExtractedStream>, ResolverError> {
        let parsed = validate_url_syntax(canonical_url)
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

        let extracted = run_extractor(extractor.as_ref(), &ctx).await?;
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
        let parsed = validate_url_syntax(canonical_url)
            .map_err(|e| ResolverError::InvalidInput(format!("{canonical_url}: {e}")))?;
        self.resolve_for_platform(platform, original_url, &parsed, existing_id)
            .await
    }

    pub async fn resolve_raw_input(&self, raw_input: &str) -> Result<ResolvedMedia, ResolverError> {
        let extracted_url = extract_first_url(raw_input)
            .ok_or_else(|| ResolverError::InvalidInput(raw_input.trim().to_string()))?;

        let parsed = validate_url_syntax(&extracted_url)
            .map_err(|e| ResolverError::InvalidInput(format!("{extracted_url}: {e}")))?;

        let platform = detect_platform(&parsed)
            .ok_or_else(|| ResolverError::UnsupportedPlatform(extracted_url.clone()))?;

        self.resolve_for_platform(platform, &extracted_url, &parsed, None)
            .await
    }

    pub async fn re_resolve_by_id(&self, id: &str) -> Result<ResolvedMedia, ResolverError> {
        let existing = self
            .get_recorded_media(id)
            .ok_or_else(|| ResolverError::NotFound(id.to_string()))?;

        let target_url = if !existing.canonical_url.is_empty() {
            existing.canonical_url.clone()
        } else {
            existing.original_url.clone()
        };

        let parsed = validate_url_syntax(&target_url)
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
        let key = id.to_string();
        self.records
            .write()
            .ok()
            .and_then(|mut guard| guard.get(&key).map(|m| m.diagnostics.clone()))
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

        let extracted = run_extractor(extractor.as_ref(), &ctx).await?;
        let subtitle_tracks = extracted.subtitle_tracks.clone();
        if let Ok(mut guard) = self.subtitles.write() {
            guard.insert(extracted.canonical_url.clone(), subtitle_tracks.clone());
            if extracted.canonical_url != original_url {
                guard.insert(original_url.to_string(), subtitle_tracks.clone());
            }
        }
        let caption_tracks: Vec<CaptionTrackInfo> = subtitle_tracks
            .iter()
            .map(ExtractedSubtitle::to_info)
            .collect();

        let mut diagnostics = extracted.diagnostics;
        diagnostics.direct_stream_found = extracted.direct_stream.is_some();

        let (playback_mode, stream_proxy_url) = if let Some(stream) = extracted.direct_stream {
            match self
                .proxy
                .register_remote(stream.url.clone(), stream.headers.clone(), stream.content_type.clone())
            {
                Ok(token) => {
                    if let Ok(mut guard) = self.streams.write() {
                        guard.insert(extracted.canonical_url.clone(), stream);
                    }
                    (
                        PlaybackMode::DirectProxy,
                        Some(StreamProxyState::proxy_url_for_token(&token)),
                    )
                }
                Err(err) => {
                    diagnostics.direct_stream_found = false;
                    diagnostics
                        .extractor_notes
                        .push(format!("Blocked unsafe direct stream URL: {err}"));
                    (PlaybackMode::EmbedFallback, None)
                }
            }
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
            caption_tracks,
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

    struct StubExtractor {
        stream_url: &'static str,
    }

    impl PlatformExtractor for StubExtractor {
        fn platform(&self) -> Platform {
            Platform::TikTok
        }

        fn extract<'a>(
            &'a self,
            _ctx: &'a ResolveContext<'a>,
        ) -> Pin<Box<dyn Future<Output = Result<ExtractedVideo, ResolverError>> + Send + 'a>> {
            let stream_url = self.stream_url.to_string();
            Box::pin(async move {
                Ok(ExtractedVideo {
                    canonical_url: "https://www.tiktok.com/@test/video/123".to_string(),
                    platform_video_id: "123".to_string(),
                    title: "Test".to_string(),
                    author_name: None,
                    author_handle: None,
                    thumbnail_url: None,
                    duration_secs: None,
                    direct_stream: Some(ExtractedStream {
                        url: stream_url,
                        headers: vec![],
                        content_type: Some("video/mp4".to_string()),
                    }),
                    embed_url: "https://www.tiktok.com/embed/v2/123".to_string(),
                    subtitle_tracks: vec![],
                    diagnostics: ResolveDiagnostics::default(),
                })
            })
        }
    }

    #[tokio::test]
    async fn rejected_stream_url_is_not_cached_in_streams() {
        let proxy = StreamProxyState::new();
        let mut resolver = LinkResolver::new(proxy);
        resolver.extractors.insert(
            Platform::TikTok,
            Box::new(StubExtractor {
                stream_url: "http://127.0.0.1:8080/internal.mp4",
            }),
        );

        let media = resolver
            .resolve_raw_input("https://www.tiktok.com/@test/video/123")
            .await
            .unwrap();

        assert_eq!(media.playback_mode, PlaybackMode::EmbedFallback);
        assert!(media.stream_proxy_url.is_none());
        assert!(!media.diagnostics.direct_stream_found);
        assert!(resolver
            .get_cached_stream_by_canonical(&media.canonical_url)
            .is_none());
    }

    #[test]
    fn evict_video_removes_records_streams_subtitles_and_captions() {
        let proxy = StreamProxyState::new();
        let resolver = LinkResolver::new(proxy);
        let canonical = "https://www.tiktok.com/@test/video/777";
        let other_canonical = "https://www.tiktok.com/@test/video/888";

        let make_media = |id: &str, url: &str| ResolvedMedia {
            id: id.to_string(),
            platform: Platform::TikTok,
            original_url: url.to_string(),
            canonical_url: url.to_string(),
            platform_video_id: id.to_string(),
            title: "t".to_string(),
            author_name: None,
            author_handle: None,
            notes: String::new(),
            thumbnail_url: None,
            local_thumbnail_path: None,
            local_thumbnail_url: None,
            duration_secs: None,
            playback_mode: PlaybackMode::EmbedFallback,
            stream_proxy_url: None,
            embed_url: "https://example.com/embed".to_string(),
            is_cached_offline: false,
            cached_file_size_bytes: None,
            watch_count: 0,
            created_at: 0,
            last_watched_at: None,
            last_position_secs: 0.0,
            collection_ids: vec![],
            already_in_library: false,
            caption_tracks: vec![],
            diagnostics: ResolveDiagnostics::default(),
        };

        resolver
            .records
            .write()
            .unwrap()
            .insert("vid-1".to_string(), make_media("vid-1", canonical));
        resolver
            .records
            .write()
            .unwrap()
            .insert("vid-2".to_string(), make_media("vid-2", other_canonical));
        resolver.streams.write().unwrap().insert(
            canonical.to_string(),
            ExtractedStream {
                url: "https://cdn.example.com/1.mp4".to_string(),
                headers: vec![],
                content_type: Some("video/mp4".to_string()),
            },
        );
        resolver.streams.write().unwrap().insert(
            other_canonical.to_string(),
            ExtractedStream {
                url: "https://cdn.example.com/2.mp4".to_string(),
                headers: vec![],
                content_type: Some("video/mp4".to_string()),
            },
        );
        resolver.subtitles.write().unwrap().insert(
            canonical.to_string(),
            vec![ExtractedSubtitle {
                id: "en".to_string(),
                language: "en".to_string(),
                label: "English".to_string(),
                url: "https://cdn.example.com/en.vtt".to_string(),
                is_auto_generated: false,
                headers: vec![],
            }],
        );
        resolver.caption_cache.write().unwrap().insert(
            format!("{canonical}::en"),
            vec![CaptionCue {
                start_secs: 0.0,
                end_secs: 1.0,
                text: "hi".to_string(),
            }],
        );
        resolver.caption_cache.write().unwrap().insert(
            format!("{other_canonical}::en"),
            vec![CaptionCue {
                start_secs: 0.0,
                end_secs: 1.0,
                text: "keep".to_string(),
            }],
        );

        resolver.evict_video("vid-1", canonical);

        assert!(resolver.get_recorded_media("vid-1").is_none());
        assert!(resolver.get_recorded_media("vid-2").is_some());
        assert!(resolver.get_cached_stream_by_canonical(canonical).is_none());
        assert!(resolver
            .get_cached_stream_by_canonical(other_canonical)
            .is_some());
        assert!(resolver.get_caption_tracks_for_canonical(canonical).is_empty());
        assert!(resolver
            .caption_cache
            .write()
            .unwrap()
            .get(&format!("{canonical}::en"))
            .is_none());
        assert!(resolver
            .caption_cache
            .write()
            .unwrap()
            .get(&format!("{other_canonical}::en"))
            .is_some());
    }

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
