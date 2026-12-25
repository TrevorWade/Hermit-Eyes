use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime};

use chrono::Utc;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use sha2::{Digest, Sha256};
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use url::Url;

use crate::db::{Database, DbError};
use crate::models::{
    redact_url_queries, CacheProgressEvent, CacheStats, ClearCacheResult, EvictionReport,
    PlaybackMode, ResolveDiagnostics, ResolvedMedia, ResolverError, VideoRecord,
};
use crate::net;
use crate::proxy::{is_expired_upstream_status, is_valid_thumb_filename, StreamProxyState};
use crate::resolver::url_utils::DESKTOP_CHROME_UA;
use crate::resolver::{ExtractedStream, LinkResolver};

pub const MAX_SINGLE_VIDEO_BYTES: u64 = 512 * 1024 * 1024;
pub const MAX_THUMB_CACHE_BYTES: u64 = 100 * 1024 * 1024;
const MAX_REDIRECT_HOPS: usize = 10;
const PROGRESS_BYTE_STEP: u64 = 64 * 1024;
const PROGRESS_PERCENT_STEP: f64 = 5.0;

#[derive(Debug, Error)]
pub enum CacheError {
    #[error("Database error: {0}")]
    Db(#[from] DbError),

    #[error("Resolver error: {0}")]
    Resolver(#[from] ResolverError),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Network error: {0}")]
    Network(reqwest::Error),

    #[error("Video not found: {0}")]
    NotFound(String),

    #[error("No direct downloadable stream is available for this video")]
    NoDirectStreamAvailable,

    #[error("Download already in progress for video {0}")]
    AlreadyDownloading(String),

    #[error("Upstream stream expired or rejected request (HTTP {0})")]
    UpstreamExpired(u16),

    #[error("Upstream returned unexpected HTTP status {0}")]
    HttpStatus(u16),
}

struct InFlightGuard {
    map: Arc<Mutex<HashMap<String, String>>>,
    key: String,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.map.lock() {
            guard.remove(&self.key);
        }
    }
}

#[derive(Clone)]
pub struct CacheManager {
    thumbs_dir: PathBuf,
    videos_dir: PathBuf,
    proxy: StreamProxyState,
    client: reqwest::Client,
    in_flight: Arc<Mutex<HashMap<String, String>>>,
    cache_op_lock: Arc<Mutex<()>>,
    active_playback_id: Arc<RwLock<Option<String>>>,
}

impl CacheManager {
    pub fn new(
        thumbs_dir: PathBuf,
        videos_dir: PathBuf,
        proxy: StreamProxyState,
    ) -> Result<Self, CacheError> {
        let client = net::build_safe_client(
            Duration::from_secs(15),
            Duration::from_secs(120),
            None,
            None,
            0,
        )
        .map_err(|e| CacheError::Network(e.without_url()))?;

        Self::with_client(thumbs_dir, videos_dir, proxy, client)
    }

    pub fn with_client(
        thumbs_dir: PathBuf,
        videos_dir: PathBuf,
        proxy: StreamProxyState,
        client: reqwest::Client,
    ) -> Result<Self, CacheError> {
        std::fs::create_dir_all(&thumbs_dir)?;
        std::fs::create_dir_all(&videos_dir)?;
        sweep_part_files(&thumbs_dir);
        sweep_part_files(&videos_dir);

        Ok(Self {
            thumbs_dir,
            videos_dir,
            proxy,
            client,
            in_flight: Arc::new(Mutex::new(HashMap::new())),
            cache_op_lock: Arc::new(Mutex::new(())),
            active_playback_id: Arc::new(RwLock::new(None)),
        })
    }

    pub fn thumbs_dir(&self) -> &Path {
        &self.thumbs_dir
    }

    pub fn videos_dir(&self) -> &Path {
        &self.videos_dir
    }

    pub fn set_active_playback_video(&self, video_id: Option<String>) {
        if let Ok(mut guard) = self.active_playback_id.write() {
            *guard = video_id;
        }
    }

    pub fn clear_active_playback_if(&self, video_id: &str) {
        if let Ok(mut guard) = self.active_playback_id.write() {
            if guard.as_deref() == Some(video_id) {
                *guard = None;
            }
        }
    }

    pub fn thumbnail_path_for_canonical(&self, canonical_url: &str) -> PathBuf {
        self.thumbnail_path_for_canonical_with_ext(canonical_url, "jpg")
    }

    fn thumbnail_path_for_canonical_with_ext(&self, canonical_url: &str, ext: &str) -> PathBuf {
        let hash = sha256_hex(canonical_url);
        self.thumbs_dir.join(format!("{hash}.{ext}"))
    }

    async fn find_existing_thumbnail(&self, canonical_url: &str) -> Option<PathBuf> {
        for ext in ["jpg", "png", "webp"] {
            let candidate = self.thumbnail_path_for_canonical_with_ext(canonical_url, ext);
            if is_nonempty_file_async(&candidate).await {
                return Some(candidate);
            }
        }
        None
    }

    pub fn video_path_for_canonical(&self, canonical_url: &str) -> PathBuf {
        let hash = sha256_hex(canonical_url);
        self.videos_dir.join(format!("{hash}.mp4"))
    }

    pub fn thumbnail_proxy_url_for_path(path: &str) -> Option<String> {
        let file_name = Path::new(path).file_name()?.to_str()?;
        if is_valid_thumb_filename(file_name) {
            Some(StreamProxyState::proxy_url_for_thumbnail(file_name))
        } else {
            None
        }
    }

    async fn send_with_safe_redirects(
        &self,
        initial_url: &str,
        mut headers: HeaderMap,
    ) -> Result<reqwest::Response, CacheError> {
        let mut current_url = net::validate_url_syntax(initial_url).map_err(|reason| {
            tracing::warn!(
                url = %redact_url_queries(initial_url),
                error = %redact_url_queries(&reason),
                "Blocked unsafe cache request URL"
            );
            CacheError::Io(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                redact_url_queries(&reason),
            ))
        })?;

        if !headers.contains_key(reqwest::header::USER_AGENT) {
            headers.insert(
                reqwest::header::USER_AGENT,
                HeaderValue::from_static(DESKTOP_CHROME_UA),
            );
        }

        let mut hops = 0usize;
        loop {
            let resp = self
                .client
                .get(current_url.as_str())
                .headers(headers.clone())
                .send()
                .await
                .map_err(|e| {
                    let stripped = e.without_url();
                    tracing::warn!(
                        url = %sanitize_url_for_log(&current_url),
                        error = %stripped,
                        "Cache upstream request failed"
                    );
                    CacheError::Network(stripped)
                })?;

            let status_code = resp.status().as_u16();
            if !matches!(status_code, 301 | 302 | 303 | 307 | 308) {
                return Ok(resp);
            }

            let Some(location) = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
            else {
                return Ok(resp);
            };

            if hops >= MAX_REDIRECT_HOPS {
                return Err(CacheError::Io(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Upstream request exceeded maximum redirect hops",
                )));
            }

            let next_url = current_url.join(location).map_err(|err| {
                tracing::warn!(
                    url = %sanitize_url_for_log(&current_url),
                    error = %redact_url_queries(&err.to_string()),
                    "Invalid redirect Location header"
                );
                CacheError::Io(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Upstream returned invalid redirect URL",
                ))
            })?;

            if let Err(reason) = net::validate_url_syntax(next_url.as_str()) {
                tracing::warn!(
                    url = %sanitize_url_for_log(&next_url),
                    error = %redact_url_queries(&reason),
                    "Blocked unsafe cache redirect target"
                );
                return Err(CacheError::Io(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    redact_url_queries(&reason),
                )));
            }

            if net::should_strip_sensitive_headers(&current_url, &next_url) {
                headers.remove(reqwest::header::COOKIE);
                headers.remove(reqwest::header::AUTHORIZATION);
                headers.remove(reqwest::header::PROXY_AUTHORIZATION);
            }

            current_url = next_url;
            hops += 1;
        }
    }

    pub async fn cache_thumbnail(
        &self,
        canonical_url: &str,
        thumbnail_url: &str,
        referer: Option<&str>,
    ) -> Result<PathBuf, CacheError> {
        if let Some(existing) = self.find_existing_thumbnail(canonical_url).await {
            return Ok(existing);
        }

        let mut headers = HeaderMap::new();
        if let Some(ref_url) = referer.filter(|s| !s.trim().is_empty()) {
            if let Ok(val) = HeaderValue::from_str(ref_url) {
                headers.insert(reqwest::header::REFERER, val);
            }
        }

        let resp = self.send_with_safe_redirects(thumbnail_url, headers).await?;
        self.save_thumbnail_from_response(canonical_url, resp).await
    }

    async fn save_thumbnail_from_response(
        &self,
        canonical_url: &str,
        resp: reqwest::Response,
    ) -> Result<PathBuf, CacheError> {
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            return Err(CacheError::HttpStatus(status));
        }

        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());

        let bytes = net::read_body_limited(resp, net::MAX_THUMB_BYTES)
            .await
            .map_err(|msg| {
                CacheError::Io(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    redact_url_queries(&msg),
                ))
            })?;

        if bytes.is_empty() {
            return Err(CacheError::Io(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "thumbnail response body was empty",
            )));
        }

        let ext = sniff_image_extension(content_type.as_deref(), &bytes).ok_or_else(|| {
            CacheError::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "thumbnail response is not a supported image format",
            ))
        })?;

        let dest = self.thumbnail_path_for_canonical_with_ext(canonical_url, ext);
        let part = part_path_for(&dest);
        if let Err(err) = async {
            let mut file = tokio::fs::File::create(&part).await?;
            file.write_all(&bytes).await?;
            file.flush().await?;
            file.sync_all().await?;
            drop(file);
            atomic_replace(&part, &dest).await?;
            Ok::<(), std::io::Error>(())
        }
        .await
        {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(CacheError::Io(err));
        }

        self.enforce_thumb_cache_cap(MAX_THUMB_CACHE_BYTES);

        Ok(dest)
    }

    pub fn enforce_thumb_cache_cap(&self, cap_bytes: u64) -> usize {
        let _op_guard = match self.cache_op_lock.lock() {
            Ok(g) => g,
            Err(_) => return 0,
        };

        let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
        let mut total_bytes: u64 = 0;

        if let Ok(read_dir) = std::fs::read_dir(&self.thumbs_dir) {
            for item in read_dir.flatten() {
                let path = item.path();
                if !path.is_file() {
                    continue;
                }
                if path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|ext| ext == "part" || ext == "bak")
                {
                    continue;
                }
                if let Ok(meta) = item.metadata() {
                    let size = meta.len();
                    let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
                    total_bytes = total_bytes.saturating_add(size);
                    entries.push((path, size, modified));
                }
            }
        }

        if total_bytes <= cap_bytes {
            return 0;
        }

        entries.sort_by_key(|(_, _, modified)| *modified);
        let mut removed = 0usize;
        for (path, size, _) in entries {
            if total_bytes <= cap_bytes {
                break;
            }
            if std::fs::remove_file(&path).is_ok() {
                total_bytes = total_bytes.saturating_sub(size);
                removed += 1;
            }
        }
        removed
    }

    pub async fn download_video_from_stream<F>(
        &self,
        db: &Database,
        video_id: &str,
        stream: &ExtractedStream,
        on_progress: F,
    ) -> Result<VideoRecord, CacheError>
    where
        F: Fn(CacheProgressEvent) + Send + Sync,
    {
        let video = db
            .get_video(video_id)?
            .ok_or_else(|| CacheError::NotFound(video_id.to_string()))?;
        let dest = self.video_path_for_canonical(&video.canonical_url);
        let part = part_path_for(&dest);
        let _guard = self.acquire_in_flight(video_id, &part)?;

        self.download_video_from_stream_locked(db, &video, stream, &on_progress, true)
            .await
    }

    async fn download_video_from_stream_locked<F>(
        &self,
        db: &Database,
        video: &VideoRecord,
        stream: &ExtractedStream,
        on_progress: &F,
        emit_failure_event: bool,
    ) -> Result<VideoRecord, CacheError>
    where
        F: Fn(CacheProgressEvent) + Send + Sync,
    {
        on_progress(CacheProgressEvent {
            video_id: video.id.clone(),
            bytes_downloaded: 0,
            total_bytes: None,
            percent: Some(0.0),
            status: "starting".to_string(),
            error: None,
        });

        let result = self
            .stream_to_disk_and_record(db, video, stream, on_progress)
            .await;

        if let Err(ref err) = result {
            let should_emit = emit_failure_event || !matches!(err, CacheError::UpstreamExpired(_));
            if should_emit {
                on_progress(CacheProgressEvent {
                    video_id: video.id.clone(),
                    bytes_downloaded: 0,
                    total_bytes: None,
                    percent: None,
                    status: "failed".to_string(),
                    error: Some(redact_url_queries(&err.to_string())),
                });
            }
        }

        result
    }

    async fn stream_to_disk_and_record<F>(
        &self,
        db: &Database,
        video: &VideoRecord,
        stream: &ExtractedStream,
        on_progress: &F,
    ) -> Result<VideoRecord, CacheError>
    where
        F: Fn(CacheProgressEvent) + Send + Sync,
    {
        let mut headers = HeaderMap::new();
        for (k, v) in &stream.headers {
            if k.eq_ignore_ascii_case("range") {
                continue;
            }
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(v),
            ) {
                headers.insert(name, val);
            }
        }

        let response = self.send_with_safe_redirects(&stream.url, headers).await?;
        let db_clone = db.clone();
        let settings = run_cache_blocking(move || Ok(db_clone.get_settings()?)).await?;
        let cap_bytes = settings.offline_cache_cap_mb.saturating_mul(1024 * 1024);
        let max_video_bytes = cap_bytes.min(MAX_SINGLE_VIDEO_BYTES);

        self.write_response_to_disk_and_record(db, video, response, max_video_bytes, on_progress)
            .await
    }

    async fn write_response_to_disk_and_record<F>(
        &self,
        db: &Database,
        video: &VideoRecord,
        mut response: reqwest::Response,
        max_video_bytes: u64,
        on_progress: &F,
    ) -> Result<VideoRecord, CacheError>
    where
        F: Fn(CacheProgressEvent) + Send + Sync,
    {
        let status = response.status().as_u16();
        if is_expired_upstream_status(status) {
            return Err(CacheError::UpstreamExpired(status));
        }
        if !response.status().is_success() {
            return Err(CacheError::HttpStatus(status));
        }

        let total_bytes = response.content_length();
        if let Some(len) = total_bytes {
            if len > max_video_bytes {
                return Err(CacheError::Io(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    format!(
                        "video size ({len} bytes) exceeds maximum allowed offline size ({max_video_bytes} bytes)"
                    ),
                )));
            }
        }

        let dest = self.video_path_for_canonical(&video.canonical_url);
        let part = part_path_for(&dest);

        let mut file = tokio::fs::File::create(&part).await?;
        let mut bytes_downloaded: u64 = 0;
        let mut last_reported_bytes: u64 = 0;
        let mut last_reported_percent: f64 = 0.0;

        let write_result: Result<(), CacheError> = async {
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(|e| CacheError::Network(e.without_url()))?
            {
                if chunk.is_empty() {
                    continue;
                }
                let next_total = bytes_downloaded.saturating_add(chunk.len() as u64);
                if next_total > max_video_bytes {
                    return Err(CacheError::Io(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        format!(
                            "video download exceeded maximum allowed offline size ({max_video_bytes} bytes)"
                        ),
                    )));
                }
                file.write_all(&chunk).await?;
                bytes_downloaded = next_total;

                let percent = total_bytes.and_then(|tot| {
                    if tot > 0 {
                        Some(((bytes_downloaded as f64 / tot as f64) * 100.0).min(100.0))
                    } else {
                        None
                    }
                });

                let percent_delta = percent
                    .map(|p| (p - last_reported_percent).abs() >= PROGRESS_PERCENT_STEP)
                    .unwrap_or(false);
                let byte_delta =
                    bytes_downloaded.saturating_sub(last_reported_bytes) >= PROGRESS_BYTE_STEP;

                if last_reported_bytes == 0 || byte_delta || percent_delta {
                    last_reported_bytes = bytes_downloaded;
                    if let Some(p) = percent {
                        last_reported_percent = p;
                    }
                    on_progress(CacheProgressEvent {
                        video_id: video.id.clone(),
                        bytes_downloaded,
                        total_bytes,
                        percent,
                        status: "downloading".to_string(),
                        error: None,
                    });
                }
            }

            file.flush().await?;
            file.sync_all().await?;
            Ok(())
        }
        .await;

        drop(file);

        if let Err(err) = write_result {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(err);
        }

        if bytes_downloaded == 0 {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(CacheError::Io(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "downloaded video file is empty",
            )));
        }

        if let Err(err) = atomic_replace(&part, &dest).await {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(CacheError::Io(err));
        }

        let dest_str = dest.to_string_lossy().to_string();
        let now = Utc::now().timestamp();
        let db_clone = db.clone();
        let cache_clone = self.clone();
        let vid = video.id.clone();
        let updated = run_cache_blocking(move || {
            let updated =
                db_clone.set_video_offline_cache(&vid, &dest_str, bytes_downloaded, now)?;
            let _ = cache_clone.enforce_cache_cap(&db_clone, Some(&vid))?;
            Ok(updated)
        })
        .await?;

        on_progress(CacheProgressEvent {
            video_id: video.id.clone(),
            bytes_downloaded,
            total_bytes: Some(total_bytes.unwrap_or(bytes_downloaded)),
            percent: Some(100.0),
            status: "completed".to_string(),
            error: None,
        });

        Ok(updated)
    }

    pub async fn download_video_offline<F>(
        &self,
        db: &Database,
        resolver: &LinkResolver,
        video_id: &str,
        on_progress: F,
    ) -> Result<ResolvedMedia, CacheError>
    where
        F: Fn(CacheProgressEvent) + Send + Sync,
    {
        let db_clone = db.clone();
        let vid = video_id.to_string();
        let video = run_cache_blocking(move || {
            db_clone
                .get_video(&vid)?
                .ok_or_else(|| CacheError::NotFound(vid))
        })
        .await?;

        let dest = self.video_path_for_canonical(&video.canonical_url);
        let part = part_path_for(&dest);
        let _guard = self.acquire_in_flight(video_id, &part)?;

        if let Some(ref existing_path) = video.local_video_path {
            if is_nonempty_file_async(Path::new(existing_path)).await {
                let size = tokio::fs::metadata(existing_path)
                    .await
                    .ok()
                    .map(|m| m.len());
                let now = Utc::now().timestamp();
                let db_clone = db.clone();
                let vid = video_id.to_string();
                let refreshed = run_cache_blocking(move || {
                    let _ = db_clone.touch_video_accessed(&vid, now);
                    Ok(db_clone.get_video(&vid)?)
                })
                .await?
                .unwrap_or(video);
                on_progress(CacheProgressEvent {
                    video_id: refreshed.id.clone(),
                    bytes_downloaded: size.unwrap_or(0),
                    total_bytes: size,
                    percent: Some(100.0),
                    status: "completed".to_string(),
                    error: None,
                });
                return Ok(video_record_to_resolved_media(
                    refreshed,
                    &self.proxy,
                    resolver.get_diagnostics(video_id),
                ));
            }
        }

        let cached_stream = resolver.get_cached_stream_by_canonical(&video.canonical_url);
        let stream = match cached_stream {
            Some(s) => s,
            None => match resolver
                .extract_direct_stream(video.platform, &video.canonical_url)
                .await
            {
                Ok(Some(s)) => s,
                Ok(None) => {
                    on_progress(CacheProgressEvent {
                        video_id: video.id.clone(),
                        bytes_downloaded: 0,
                        total_bytes: None,
                        percent: None,
                        status: "failed".to_string(),
                        error: Some(CacheError::NoDirectStreamAvailable.to_string()),
                    });
                    return Err(CacheError::NoDirectStreamAvailable);
                }
                Err(err) => {
                    let cache_err = CacheError::Resolver(err);
                    on_progress(CacheProgressEvent {
                        video_id: video.id.clone(),
                        bytes_downloaded: 0,
                        total_bytes: None,
                        percent: None,
                        status: "failed".to_string(),
                        error: Some(redact_url_queries(&cache_err.to_string())),
                    });
                    return Err(cache_err);
                }
            },
        };

        let updated_record = match self
            .download_video_from_stream_locked(db, &video, &stream, &on_progress, false)
            .await
        {
            Ok(rec) => rec,
            Err(CacheError::UpstreamExpired(_)) => {
                // Direct CDN URL expired; re-extract once and retry the download cleanly.
                let fresh_stream = match resolver
                    .extract_direct_stream(video.platform, &video.canonical_url)
                    .await
                {
                    Ok(Some(s)) => s,
                    Ok(None) => {
                        on_progress(CacheProgressEvent {
                            video_id: video.id.clone(),
                            bytes_downloaded: 0,
                            total_bytes: None,
                            percent: None,
                            status: "failed".to_string(),
                            error: Some(CacheError::NoDirectStreamAvailable.to_string()),
                        });
                        return Err(CacheError::NoDirectStreamAvailable);
                    }
                    Err(err) => {
                        let cache_err = CacheError::Resolver(err);
                        on_progress(CacheProgressEvent {
                            video_id: video.id.clone(),
                            bytes_downloaded: 0,
                            total_bytes: None,
                            percent: None,
                            status: "failed".to_string(),
                            error: Some(redact_url_queries(&cache_err.to_string())),
                        });
                        return Err(cache_err);
                    }
                };
                self.download_video_from_stream_locked(
                    db,
                    &video,
                    &fresh_stream,
                    &on_progress,
                    true,
                )
                .await?
            }
            Err(err) => return Err(err),
        };

        Ok(video_record_to_resolved_media(
            updated_record,
            &self.proxy,
            resolver.get_diagnostics(video_id),
        ))
    }

    pub fn enforce_cache_cap(
        &self,
        db: &Database,
        protected_video_id: Option<&str>,
    ) -> Result<EvictionReport, CacheError> {
        let settings = db.get_settings()?;
        let cap_bytes = settings.offline_cache_cap_mb.saturating_mul(1024 * 1024);
        self.enforce_cache_cap_bytes(db, cap_bytes, protected_video_id)
    }

    pub fn enforce_cache_cap_bytes(
        &self,
        db: &Database,
        cap_bytes: u64,
        protected_video_id: Option<&str>,
    ) -> Result<EvictionReport, CacheError> {
        let _op_guard = self
            .cache_op_lock
            .lock()
            .map_err(|_| DbError::LockPoisoned)?;

        let active_id = self
            .active_playback_id
            .read()
            .ok()
            .and_then(|g| g.clone());
        let in_flight_ids: HashSet<String> = self
            .in_flight
            .lock()
            .map_err(|_| DbError::LockPoisoned)?
            .keys()
            .cloned()
            .collect();

        let entries = db.list_cached_videos_lru()?;
        let mut sizes: Vec<(String, PathBuf, u64)> = Vec::with_capacity(entries.len());
        let mut total_bytes: u64 = 0;

        for entry in entries {
            let path = PathBuf::from(&entry.local_video_path);
            let actual_size = std::fs::metadata(&path)
                .map(|m| m.len())
                .unwrap_or(entry.local_video_bytes);
            if !path.exists() {
                let _ = db.clear_video_offline_cache(&entry.id);
                continue;
            }
            total_bytes = total_bytes.saturating_add(actual_size);
            sizes.push((entry.id, path, actual_size));
        }

        let mut evicted_video_ids = Vec::new();
        let mut freed_bytes: u64 = 0;

        for (id, path, size) in sizes {
            if total_bytes <= cap_bytes {
                break;
            }
            if protected_video_id == Some(id.as_str())
                || active_id.as_deref() == Some(id.as_str())
                || in_flight_ids.contains(&id)
            {
                continue;
            }

            self.proxy.remove_sessions_for_path(&path);
            if path.exists() {
                let _ = std::fs::remove_file(&path);
            }
            let _ = db.clear_video_offline_cache(&id)?;
            total_bytes = total_bytes.saturating_sub(size);
            freed_bytes = freed_bytes.saturating_add(size);
            evicted_video_ids.push(id);
        }

        Ok(EvictionReport {
            evicted_video_ids,
            freed_bytes,
            remaining_bytes: total_bytes,
        })
    }

    pub fn remove_offline_video(
        &self,
        db: &Database,
        video_id: &str,
    ) -> Result<VideoRecord, CacheError> {
        let _op_guard = self
            .cache_op_lock
            .lock()
            .map_err(|_| DbError::LockPoisoned)?;

        {
            let in_flight = self.in_flight.lock().map_err(|_| DbError::LockPoisoned)?;
            if in_flight.contains_key(video_id) {
                return Err(CacheError::AlreadyDownloading(video_id.to_string()));
            }
        }

        let existing = db
            .get_video(video_id)?
            .ok_or_else(|| CacheError::NotFound(video_id.to_string()))?;

        if let Some(ref path_str) = existing.local_video_path {
            let path = PathBuf::from(path_str);
            self.proxy.remove_sessions_for_path(&path);
            if path.exists() {
                let _ = std::fs::remove_file(&path);
            }
        }

        db.clear_video_offline_cache(video_id)?
            .ok_or_else(|| CacheError::NotFound(video_id.to_string()))
    }

    pub fn clear_offline_cache(&self, db: &Database) -> Result<ClearCacheResult, CacheError> {
        let _op_guard = self
            .cache_op_lock
            .lock()
            .map_err(|_| DbError::LockPoisoned)?;

        let (in_flight_ids, in_flight_parts): (HashSet<String>, HashSet<String>) = {
            let guard = self.in_flight.lock().map_err(|_| DbError::LockPoisoned)?;
            (
                guard.keys().cloned().collect(),
                guard.values().cloned().collect(),
            )
        };
        let in_flight_finals: HashSet<String> = in_flight_parts
            .iter()
            .filter_map(|p| p.strip_suffix(".part").map(ToString::to_string))
            .collect();

        let entries = db.list_cached_videos_lru()?;
        let mut removed_video_count: u64 = 0;
        let mut freed_bytes: u64 = 0;

        for entry in entries {
            if in_flight_ids.contains(&entry.id) {
                continue;
            }
            let path = PathBuf::from(&entry.local_video_path);
            let file_size = std::fs::metadata(&path)
                .map(|m| m.len())
                .unwrap_or(entry.local_video_bytes);
            self.proxy.remove_sessions_for_path(&path);
            if path.exists() {
                let _ = std::fs::remove_file(&path);
            }
            let _ = db.clear_video_offline_cache(&entry.id)?;
            removed_video_count += 1;
            freed_bytes = freed_bytes.saturating_add(file_size);
        }

        // Sweep any orphan files in videos_dir that are not actively downloading.
        if let Ok(read_dir) = std::fs::read_dir(&self.videos_dir) {
            for item in read_dir.flatten() {
                let path = item.path();
                if path.is_file() {
                    if let Some(file_name) = path.file_name().and_then(|n| n.to_str()) {
                        if in_flight_parts.contains(file_name)
                            || in_flight_finals.contains(file_name)
                        {
                            continue;
                        }
                    }
                    let size = item.metadata().map(|m| m.len()).unwrap_or(0);
                    self.proxy.remove_sessions_for_path(&path);
                    if std::fs::remove_file(&path).is_ok() {
                        freed_bytes = freed_bytes.saturating_add(size);
                    }
                }
            }
        }

        Ok(ClearCacheResult {
            removed_video_count,
            freed_bytes,
        })
    }

    pub fn reconcile_orphans(
        &self,
        referenced_videos: &HashSet<String>,
        referenced_thumbs: &HashSet<String>,
    ) -> usize {
        let _op_guard = match self.cache_op_lock.lock() {
            Ok(g) => g,
            Err(_) => return 0,
        };

        let in_flight_parts: HashSet<String> = self
            .in_flight
            .lock()
            .map(|g| g.values().cloned().collect())
            .unwrap_or_default();

        let mut removed = 0usize;

        if let Ok(read_dir) = std::fs::read_dir(&self.videos_dir) {
            for item in read_dir.flatten() {
                let path = item.path();
                if !path.is_file() {
                    continue;
                }
                let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if in_flight_parts.contains(file_name) {
                    continue;
                }
                let full_path = path.to_string_lossy().to_string();
                if referenced_videos.contains(&full_path) || referenced_videos.contains(file_name) {
                    continue;
                }
                self.proxy.remove_sessions_for_path(&path);
                if std::fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }

        if let Ok(read_dir) = std::fs::read_dir(&self.thumbs_dir) {
            for item in read_dir.flatten() {
                let path = item.path();
                if !path.is_file() {
                    continue;
                }
                let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                let full_path = path.to_string_lossy().to_string();
                if referenced_thumbs.contains(&full_path) || referenced_thumbs.contains(file_name) {
                    continue;
                }
                if std::fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }

        removed
    }

    pub fn get_cache_stats(&self, db: &Database) -> Result<CacheStats, CacheError> {
        let settings = db.get_settings()?;
        let cap_bytes = settings.offline_cache_cap_mb.saturating_mul(1024 * 1024);
        let (cached_video_count, cached_video_bytes) = scan_dir_files(&self.videos_dir);
        let (cached_thumbnail_count, cached_thumbnail_bytes) = scan_dir_files(&self.thumbs_dir);

        Ok(CacheStats {
            cached_video_count,
            cached_video_bytes,
            cached_thumbnail_count,
            cached_thumbnail_bytes,
            cache_cap_mb: settings.offline_cache_cap_mb,
            cache_cap_bytes: cap_bytes,
            videos_dir: self.videos_dir.to_string_lossy().to_string(),
            thumbs_dir: self.thumbs_dir.to_string_lossy().to_string(),
        })
    }

    pub fn delete_video_files(&self, record: &VideoRecord) {
        let _op_guard = self.cache_op_lock.lock().ok();
        if let Some(ref video_path) = record.local_video_path {
            let path = PathBuf::from(video_path);
            self.proxy.remove_sessions_for_path(&path);
            let _ = std::fs::remove_file(path);
        }
        if let Some(ref thumb_path) = record.local_thumbnail_path {
            let _ = std::fs::remove_file(Path::new(thumb_path));
        }
    }

    fn acquire_in_flight(&self, video_id: &str, part_path: &Path) -> Result<InFlightGuard, CacheError> {
        let part_name = part_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_string();
        let mut guard = self
            .in_flight
            .lock()
            .map_err(|_| DbError::LockPoisoned)?;
        if guard.contains_key(video_id) {
            return Err(CacheError::AlreadyDownloading(video_id.to_string()));
        }
        guard.insert(video_id.to_string(), part_name);
        Ok(InFlightGuard {
            map: self.in_flight.clone(),
            key: video_id.to_string(),
        })
    }
}

pub fn sniff_image_extension(content_type: Option<&str>, bytes: &[u8]) -> Option<&'static str> {
    if let Some(ct) = content_type {
        let base_mime = ct
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if !base_mime.is_empty()
            && !matches!(
                base_mime.as_str(),
                "image/jpeg"
                    | "image/jpg"
                    | "image/png"
                    | "image/webp"
                    | "application/octet-stream"
                    | "binary/octet-stream"
            )
        {
            return None;
        }
    }

    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some("jpg");
    }
    if bytes.len() >= 4 && bytes[..4] == [0x89, 0x50, 0x4E, 0x47] {
        return Some("png");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("webp");
    }

    None
}

fn sanitize_url_for_log(url: &Url) -> String {
    format!(
        "{}://{}{}",
        url.scheme(),
        url.host_str().unwrap_or(""),
        url.path()
    )
}

pub fn video_record_to_resolved_media(
    record: VideoRecord,
    proxy: &StreamProxyState,
    diagnostics: Option<ResolveDiagnostics>,
) -> ResolvedMedia {
    let local_file_ready = record
        .local_video_path
        .as_deref()
        .map(Path::new)
        .is_some_and(is_nonempty_file);

    let (playback_mode, stream_proxy_url, is_cached_offline, cached_file_size_bytes) =
        if local_file_ready {
            let path = PathBuf::from(record.local_video_path.as_deref().unwrap_or_default());
            let token = proxy.register_local(path, Some("video/mp4".to_string()));
            (
                PlaybackMode::LocalCache,
                Some(StreamProxyState::proxy_url_for_token(&token)),
                true,
                record.cached_file_size_bytes,
            )
        } else {
            (PlaybackMode::EmbedFallback, None, false, None)
        };

    let mut diag = diagnostics.unwrap_or_default();
    if local_file_ready && !diag.extractor_notes.iter().any(|n| n.contains("LocalCache")) {
        diag.extractor_notes
            .push("Serving offline file via LocalCache Range proxy".to_string());
    }

    ResolvedMedia {
        id: record.id,
        platform: record.platform,
        original_url: record.original_url,
        canonical_url: record.canonical_url,
        platform_video_id: record.platform_video_id,
        title: record.title,
        author_name: record.author_name,
        author_handle: record.author_handle,
        notes: record.notes,
        thumbnail_url: record.thumbnail_url,
        local_thumbnail_path: record.local_thumbnail_path,
        local_thumbnail_url: record.local_thumbnail_url,
        duration_secs: record.duration_secs,
        playback_mode,
        stream_proxy_url,
        embed_url: record.embed_url,
        is_cached_offline,
        cached_file_size_bytes,
        watch_count: record.watch_count,
        created_at: record.created_at,
        last_watched_at: record.last_watched_at,
        last_position_secs: record.last_position_secs,
        collection_ids: record.collection_ids,
        already_in_library: false,
        caption_tracks: Vec::new(),
        diagnostics: diag,
    }
}

pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(out, "{byte:02x}");
    }
    out
}

async fn run_cache_blocking<T, F>(f: F) -> Result<T, CacheError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, CacheError> + Send + 'static,
{
    tokio::task::spawn_blocking(f).await.map_err(|err| {
        tracing::error!(error = %err, "Blocking cache task failed");
        CacheError::Io(std::io::Error::other(format!(
            "blocking cache task failed: {err}"
        )))
    })?
}

fn part_path_for(dest: &Path) -> PathBuf {
    let mut os = dest.as_os_str().to_os_string();
    os.push(".part");
    PathBuf::from(os)
}

async fn atomic_replace(part: &Path, dest: &Path) -> Result<(), std::io::Error> {
    if !tokio::fs::try_exists(part).await? {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "temporary download file missing before replace",
        ));
    }

    #[cfg(unix)]
    {
        tokio::fs::rename(part, dest).await
    }

    #[cfg(not(unix))]
    {
        let dest_exists = tokio::fs::try_exists(dest).await.unwrap_or(false);
        if !dest_exists {
            return tokio::fs::rename(part, dest).await;
        }

        let mut bak_os = dest.as_os_str().to_os_string();
        bak_os.push(format!(".{}.bak", uuid::Uuid::new_v4()));
        let bak = PathBuf::from(bak_os);

        tokio::fs::rename(dest, &bak).await?;
        match tokio::fs::rename(part, dest).await {
            Ok(()) => {
                let _ = tokio::fs::remove_file(&bak).await;
                Ok(())
            }
            Err(err) => {
                let _ = tokio::fs::rename(&bak, dest).await;
                Err(err)
            }
        }
    }
}

async fn is_nonempty_file_async(path: &Path) -> bool {
    tokio::fs::metadata(path)
        .await
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false)
}

fn is_nonempty_file(path: &Path) -> bool {
    std::fs::metadata(path)
        .map(|m| m.is_file() && m.len() > 0)
        .unwrap_or(false)
}

fn sweep_part_files(dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|ext| ext == "part")
            {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

fn scan_dir_files(dir: &Path) -> (u64, u64) {
    let mut count: u64 = 0;
    let mut total_bytes: u64 = 0;
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|ext| ext == "part" || ext == "bak")
                {
                    continue;
                }
                count += 1;
                if let Ok(meta) = entry.metadata() {
                    total_bytes = total_bytes.saturating_add(meta.len());
                }
            }
        }
    }
    (count, total_bytes)
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex as StdMutex;

    use tauri::http::{header, StatusCode};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use uuid::Uuid;

    use super::*;
    use crate::db::UpsertVideoInput;
    use crate::models::Platform;
    use crate::proxy::{serve_local_file, serve_thumbnail_file, ByteRangeSpec};

    fn make_test_env() -> (PathBuf, Database, StreamProxyState, CacheManager) {
        let root = std::env::temp_dir().join(format!("hermit_cache_test_{}", Uuid::new_v4()));
        let thumbs = root.join("thumbs");
        let videos = root.join("videos");
        let db = Database::open(&root.join("hermit_eyes.db")).unwrap();
        let proxy = StreamProxyState::new();
        proxy.set_thumbs_dir(thumbs.clone());
        let client = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap();
        let cache = CacheManager::with_client(thumbs, videos, proxy.clone(), client).unwrap();
        (root, db, proxy, cache)
    }

    async fn spawn_http_payload_server(
        body: Vec<u8>,
        content_type: &'static str,
        chunk_size: usize,
    ) -> (String, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}/media");

        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let data = body.clone();
                tokio::spawn(async move {
                    let mut req_buf = [0u8; 2048];
                    let _ = socket.read(&mut req_buf).await;
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        data.len()
                    );
                    let _ = socket.write_all(header.as_bytes()).await;
                    for chunk in data.chunks(chunk_size.max(1)) {
                        if socket.write_all(chunk).await.is_err() {
                            return;
                        }
                        let _ = socket.flush().await;
                        tokio::time::sleep(Duration::from_millis(5)).await;
                    }
                });
            }
        });

        (url, handle)
    }

    fn insert_sample_video(db: &Database, id: &str, canonical: &str) -> VideoRecord {
        db.upsert_resolved_video(&UpsertVideoInput {
            id: id.to_string(),
            platform: Platform::TikTok,
            original_url: canonical.to_string(),
            canonical_url: canonical.to_string(),
            platform_video_id: id.to_string(),
            title: format!("Video {id}"),
            author_name: Some("Tester".to_string()),
            author_handle: Some("@tester".to_string()),
            thumbnail_url: None,
            local_thumbnail_path: None,
            duration_secs: Some(15.0),
            embed_url: format!("https://embed.example.com/{id}"),
            created_at: 1_700_000_000,
        })
        .unwrap()
    }

    #[tokio::test]
    async fn thumbnail_cache_atomic_download_and_proxy_serve() {
        let (root, _db, _proxy, cache) = make_test_env();
        let thumb_bytes: Vec<u8> = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x11, 0x22, 0x33, 0x44, 0xFF, 0xD9];
        let (thumb_url, server) =
            spawn_http_payload_server(thumb_bytes.clone(), "image/jpeg", 4).await;

        let canonical = "https://www.instagram.com/reel/ThumbTest01/";
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let resp = client.get(&thumb_url).send().await.unwrap();
        let saved_path = cache
            .save_thumbnail_from_response(canonical, resp)
            .await
            .unwrap();
        server.abort();

        // Production cache_thumbnail rejects loopback URLs via SSRF validation.
        assert!(cache
            .cache_thumbnail(
                "https://www.instagram.com/reel/SsrfBlocked01/",
                "http://127.0.0.1:9/thumb.jpg",
                None
            )
            .await
            .is_err());

        assert!(saved_path.exists());
        assert!(!part_path_for(&saved_path).exists());
        assert_eq!(std::fs::read(&saved_path).unwrap(), thumb_bytes);

        let filename = saved_path.file_name().unwrap().to_str().unwrap();
        assert!(is_valid_thumb_filename(filename));
        assert!(!is_valid_thumb_filename("../evil.jpg"));
        assert!(!is_valid_thumb_filename("not_a_sha.jpg"));

        let resp = serve_thumbnail_file(saved_path.clone(), false).await;
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(
            resp.headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/jpeg")
        );
        assert_eq!(resp.body().as_slice(), thumb_bytes.as_slice());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn offline_download_progress_atomic_write_and_range_playback() {
        let (root, db, _proxy, cache) = make_test_env();
        let video = insert_sample_video(&db, "v_dl", "https://www.tiktok.com/@user/video/9001");

        // 220 KB synthetic MP4 payload streamed in 64 KB chunks so progress events fire cleanly.
        let payload: Vec<u8> = (0..220 * 1024).map(|i| (i % 251) as u8).collect();
        let (media_url, server) =
            spawn_http_payload_server(payload.clone(), "video/mp4", 64 * 1024).await;

        let events = Arc::new(StdMutex::new(Vec::<CacheProgressEvent>::new()));
        let events_cb = events.clone();
        let on_progress = move |evt| {
            events_cb.lock().unwrap().push(evt);
        };
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let resp = client.get(&media_url).send().await.unwrap();
        on_progress(CacheProgressEvent {
            video_id: video.id.clone(),
            bytes_downloaded: 0,
            total_bytes: None,
            percent: Some(0.0),
            status: "starting".to_string(),
            error: None,
        });
        let updated = cache
            .write_response_to_disk_and_record(
                &db,
                &video,
                resp,
                MAX_SINGLE_VIDEO_BYTES,
                &on_progress,
            )
            .await
            .unwrap();

        // Shut down local HTTP server to prove playback works completely offline.
        server.abort();

        let captured = events.lock().unwrap().clone();
        assert_eq!(captured.first().unwrap().status, "starting");
        assert!(captured.iter().any(|e| e.status == "downloading"));
        assert_eq!(captured.last().unwrap().status, "completed");
        assert_eq!(
            captured.last().unwrap().bytes_downloaded,
            payload.len() as u64
        );

        let local_path = PathBuf::from(updated.local_video_path.as_ref().unwrap());
        assert!(local_path.exists());
        assert!(!part_path_for(&local_path).exists());
        assert!(updated.is_cached_offline);
        assert_eq!(updated.cached_file_size_bytes, Some(payload.len() as u64));

        // Verify Range 206 Partial Content serving directly from the offline file.
        let resp = serve_local_file(
            local_path,
            "video/mp4".to_string(),
            Some(ByteRangeSpec::FromTo {
                start: 1024,
                end: Some(4095),
            }),
            false,
        )
        .await;
        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers()
                .get(header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok()),
            Some(format!("bytes 1024-4095/{}", payload.len()).as_str())
        );
        assert_eq!(resp.body().as_slice(), &payload[1024..=4095]);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn offline_cache_cap_lru_eviction_and_management() {
        let (root, db, _proxy, cache) = make_test_env();
        let v1 = insert_sample_video(&db, "v1", "https://www.tiktok.com/@a/video/1");
        let v2 = insert_sample_video(&db, "v2", "https://www.tiktok.com/@a/video/2");
        let v3 = insert_sample_video(&db, "v3", "https://www.tiktok.com/@a/video/3");

        let chunk_100kb = vec![0xABu8; 100 * 1024];
        for (video, accessed_at) in [(&v1, 100i64), (&v2, 200i64), (&v3, 300i64)] {
            let p = cache.video_path_for_canonical(&video.canonical_url);
            std::fs::write(&p, &chunk_100kb).unwrap();
            db.set_video_offline_cache(
                &video.id,
                &p.to_string_lossy(),
                chunk_100kb.len() as u64,
                accessed_at,
            )
            .unwrap();
        }

        // Cap of 210 KB allows 2 files and must evict v1 (oldest last_accessed_at = 100).
        let report = cache
            .enforce_cache_cap_bytes(&db, 210 * 1024, Some("v3"))
            .unwrap();
        assert_eq!(report.evicted_video_ids, vec!["v1".to_string()]);
        assert_eq!(report.freed_bytes, 100 * 1024);
        assert_eq!(report.remaining_bytes, 200 * 1024);

        assert!(!db.get_video("v1").unwrap().unwrap().is_cached_offline);
        assert!(!cache.video_path_for_canonical(&v1.canonical_url).exists());
        assert!(db.get_video("v2").unwrap().unwrap().is_cached_offline);
        assert!(db.get_video("v3").unwrap().unwrap().is_cached_offline);

        // Remove single offline video v2.
        let after_remove = cache.remove_offline_video(&db, "v2").unwrap();
        assert!(!after_remove.is_cached_offline);
        assert!(!cache.video_path_for_canonical(&v2.canonical_url).exists());

        // Stats should report 1 video (v3 = 100 KB).
        let stats = cache.get_cache_stats(&db).unwrap();
        assert_eq!(stats.cached_video_count, 1);
        assert_eq!(stats.cached_video_bytes, 100 * 1024);

        // Clear remaining offline cache while preserving video library row.
        let cleared = cache.clear_offline_cache(&db).unwrap();
        assert_eq!(cleared.removed_video_count, 1);
        assert_eq!(cleared.freed_bytes, 100 * 1024);
        assert!(db.get_video("v3").unwrap().is_some());
        assert!(!db.get_video("v3").unwrap().unwrap().is_cached_offline);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn atomic_replace_preserves_existing_file_on_missing_part() {
        let (root, _db, _proxy, _cache) = make_test_env();
        let dest = root.join("videos").join("existing.mp4");
        let missing_part = root.join("videos").join("does_not_exist.mp4.part");
        std::fs::write(&dest, b"old").unwrap();

        let err = atomic_replace(&missing_part, &dest).await.unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::NotFound);
        assert_eq!(std::fs::read(&dest).unwrap(), b"old");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn sniff_image_extension_rejects_html_and_detects_jpeg_png_webp() {
        assert_eq!(
            sniff_image_extension(Some("text/html"), b"<html><body>nope</body></html>"),
            None
        );
        assert_eq!(
            sniff_image_extension(Some("text/html; charset=utf-8"), &[0xFF, 0xD8, 0xFF, 0xE0]),
            None
        );
        assert_eq!(
            sniff_image_extension(Some("image/jpeg"), b"<html>not jpeg</html>"),
            None
        );
        assert_eq!(
            sniff_image_extension(Some("image/svg+xml"), b"<svg></svg>"),
            None
        );
        assert_eq!(sniff_image_extension(None, &[]), None);

        assert_eq!(
            sniff_image_extension(Some("image/jpeg"), &[0xFF, 0xD8, 0xFF, 0xE0, 0x00]),
            Some("jpg")
        );
        assert_eq!(
            sniff_image_extension(
                Some("image/png"),
                &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
            ),
            Some("png")
        );
        assert_eq!(
            sniff_image_extension(None, &[0x89, 0x50, 0x4E, 0x47, 0x00]),
            Some("png")
        );
        assert_eq!(
            sniff_image_extension(Some("image/webp"), b"RIFF\x24\x00\x00\x00WEBP"),
            Some("webp")
        );
        assert_eq!(
            sniff_image_extension(
                Some("application/octet-stream"),
                b"RIFF\x24\x00\x00\x00WEBP"
            ),
            Some("webp")
        );
    }

    #[tokio::test]
    async fn download_aborts_and_removes_part_when_exceeding_cap() {
        let (root, db, _proxy, cache) = make_test_env();
        let video = insert_sample_video(&db, "v_cap", "https://www.tiktok.com/@user/video/cap1");
        let dest = cache.video_path_for_canonical(&video.canonical_url);
        let part = part_path_for(&dest);

        // Case 1: Content-Length larger than cap.
        let payload = vec![0x42u8; 64 * 1024];
        let (media_url, server) =
            spawn_http_payload_server(payload, "video/mp4", 16 * 1024).await;
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let resp = client.get(&media_url).send().await.unwrap();
        let err = cache
            .write_response_to_disk_and_record(&db, &video, resp, 32 * 1024, &|_| {})
            .await
            .unwrap_err();
        server.abort();
        assert!(err.to_string().contains("exceeds"));
        assert!(!part.exists());
        assert!(!dest.exists());

        // Case 2: Chunked response (no Content-Length) exceeding cap mid-stream.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server2 = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut req_buf = [0u8; 512];
            let _ = socket.read(&mut req_buf).await;
            let header = "HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
            let _ = socket.write_all(header.as_bytes()).await;
            let chunk = vec![0x77u8; 16 * 1024];
            for _ in 0..4 {
                let frame = format!("{:x}\r\n", chunk.len());
                if socket.write_all(frame.as_bytes()).await.is_err() {
                    return;
                }
                if socket.write_all(&chunk).await.is_err() {
                    return;
                }
                if socket.write_all(b"\r\n").await.is_err() {
                    return;
                }
            }
            let _ = socket.write_all(b"0\r\n\r\n").await;
        });

        let resp2 = client
            .get(format!("http://{addr}/chunked.mp4"))
            .send()
            .await
            .unwrap();
        let err2 = cache
            .write_response_to_disk_and_record(&db, &video, resp2, 32 * 1024, &|_| {})
            .await
            .unwrap_err();
        server2.abort();
        assert!(err2.to_string().contains("exceeded"));
        assert!(!part.exists());
        assert!(!dest.exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn clear_offline_cache_skips_active_in_flight_part_files() {
        let (root, db, _proxy, cache) = make_test_env();
        let v_active = insert_sample_video(&db, "v_active", "https://www.tiktok.com/@a/video/10");
        let v_stale = insert_sample_video(&db, "v_stale", "https://www.tiktok.com/@a/video/11");

        let active_dest = cache.video_path_for_canonical(&v_active.canonical_url);
        let active_part = part_path_for(&active_dest);
        let stale_dest = cache.video_path_for_canonical(&v_stale.canonical_url);
        let stale_part = part_path_for(&stale_dest);

        std::fs::write(&active_part, b"in-flight-bytes").unwrap();
        std::fs::write(&stale_part, b"stale-part-bytes").unwrap();
        std::fs::write(&stale_dest, b"stale-final-bytes").unwrap();
        db.set_video_offline_cache(
            &v_stale.id,
            &stale_dest.to_string_lossy(),
            17,
            100,
        )
        .unwrap();

        let _guard = cache.acquire_in_flight(&v_active.id, &active_part).unwrap();

        let cleared = cache.clear_offline_cache(&db).unwrap();
        assert_eq!(cleared.removed_video_count, 1);
        assert!(active_part.exists(), "in-flight .part file must be preserved");
        assert!(!stale_part.exists(), "stale .part file must be removed");
        assert!(!stale_dest.exists(), "stale final file must be removed");

        drop(_guard);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn enforce_cache_cap_skips_pinned_active_playback_video() {
        let (root, db, _proxy, cache) = make_test_env();
        let v1 = insert_sample_video(&db, "v1", "https://www.tiktok.com/@a/video/101");
        let v2 = insert_sample_video(&db, "v2", "https://www.tiktok.com/@a/video/102");
        let v3 = insert_sample_video(&db, "v3", "https://www.tiktok.com/@a/video/103");

        let chunk = vec![0x55u8; 100 * 1024];
        for (video, accessed_at) in [(&v1, 100i64), (&v2, 200i64), (&v3, 300i64)] {
            let p = cache.video_path_for_canonical(&video.canonical_url);
            std::fs::write(&p, &chunk).unwrap();
            db.set_video_offline_cache(&video.id, &p.to_string_lossy(), chunk.len() as u64, accessed_at)
                .unwrap();
        }

        // Pin oldest video v1 as actively playing; cap allows only 2 files, so v2 must be evicted instead.
        cache.set_active_playback_video(Some("v1".to_string()));
        let report = cache.enforce_cache_cap_bytes(&db, 210 * 1024, None).unwrap();
        assert_eq!(report.evicted_video_ids, vec!["v2".to_string()]);
        assert!(cache.video_path_for_canonical(&v1.canonical_url).exists());
        assert!(!cache.video_path_for_canonical(&v2.canonical_url).exists());
        assert!(cache.video_path_for_canonical(&v3.canonical_url).exists());

        // Clearing active playback allows v1 to be evicted on subsequent cap pass.
        cache.clear_active_playback_if("v1");
        let report2 = cache.enforce_cache_cap_bytes(&db, 110 * 1024, None).unwrap();
        assert_eq!(report2.evicted_video_ids, vec!["v1".to_string()]);
        assert!(!cache.video_path_for_canonical(&v1.canonical_url).exists());
        assert!(cache.video_path_for_canonical(&v3.canonical_url).exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn reconcile_orphans_removes_unreferenced_files_and_skips_in_flight_parts() {
        let (root, _db, _proxy, cache) = make_test_env();

        let ref_video = cache.videos_dir().join(format!("{}.mp4", sha256_hex("ref_v")));
        let orphan_video = cache.videos_dir().join(format!("{}.mp4", sha256_hex("orphan_v")));
        let active_part = part_path_for(&cache.videos_dir().join(format!("{}.mp4", sha256_hex("active_v"))));
        let stale_part = part_path_for(&cache.videos_dir().join(format!("{}.mp4", sha256_hex("stale_v"))));

        let ref_thumb = cache.thumbs_dir().join(format!("{}.png", sha256_hex("ref_t")));
        let orphan_thumb = cache.thumbs_dir().join(format!("{}.jpg", sha256_hex("orphan_t")));

        for p in [
            &ref_video,
            &orphan_video,
            &active_part,
            &stale_part,
            &ref_thumb,
            &orphan_thumb,
        ] {
            std::fs::write(p, b"data").unwrap();
        }

        let _guard = cache.acquire_in_flight("active_v", &active_part).unwrap();

        let mut referenced_videos = HashSet::new();
        referenced_videos.insert(ref_video.to_string_lossy().to_string());
        let mut referenced_thumbs = HashSet::new();
        referenced_thumbs.insert(ref_thumb.to_string_lossy().to_string());

        let removed = cache.reconcile_orphans(&referenced_videos, &referenced_thumbs);
        assert_eq!(removed, 3); // orphan_video, stale_part, orphan_thumb
        assert!(ref_video.exists());
        assert!(active_part.exists());
        assert!(ref_thumb.exists());
        assert!(!orphan_video.exists());
        assert!(!stale_part.exists());
        assert!(!orphan_thumb.exists());

        drop(_guard);
        let _ = std::fs::remove_dir_all(&root);
    }
}
