pub mod bounded_map;
pub mod cache;
pub mod db;
#[cfg(desktop)]
mod desktop;
pub mod models;
pub mod net;
pub mod proxy;
pub mod resolver;

use std::path::Path;

use chrono::Utc;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::cache::{video_record_to_resolved_media, CacheError, CacheManager};
use crate::db::{Database, DbError, UpsertVideoInput};
use crate::models::{
    redact_url_queries, ApiError, AppSettings, AppSettingsPatch, CacheStats, ClearCacheResult,
    Collection, CollectionSummary, Platform, PlaybackMode, ResolveDiagnostics, ResolvedMedia,
    ResolverError, VideoCaptionsResponse, VideoListFilter, VideoRecord, VideoSort,
    WatchHistoryEntry,
};
use crate::proxy::{handle_protocol_request, StreamProxyState, STREAM_SCHEME};
use crate::resolver::url_utils::extract_first_url;
use crate::resolver::LinkResolver;

#[derive(Debug, Serialize)]
pub struct Phase0Health {
    pub app_name: String,
    pub target_os: String,
    pub target_arch: String,
    pub rust_version_note: String,
    pub fts5_enabled: bool,
}

#[tauri::command]
fn phase0_health(db: State<'_, Database>) -> Phase0Health {
    let fts5_enabled = db.verify_fts5_available().unwrap_or(false);
    Phase0Health {
        app_name: "Hermit Eyes".to_string(),
        target_os: std::env::consts::OS.to_string(),
        target_arch: std::env::consts::ARCH.to_string(),
        rust_version_note: "Tauri v2 + rustls + hermitstream + intake + sqlite-fts5".to_string(),
        fts5_enabled,
    }
}

#[tauri::command]
fn get_stream_proxy_url(token: String) -> String {
    StreamProxyState::proxy_url_for_token(&token)
}

fn map_resolver_error(err: ResolverError) -> ApiError {
    tracing::error!(error = %redact_url_queries(&err.to_string()), "Resolver operation failed");
    ApiError::from(err)
}

fn map_db_error(err: DbError) -> ApiError {
    tracing::error!(error = %redact_url_queries(&err.to_string()), "Database operation failed");
    match err {
        DbError::NotFound(_) => ApiError::not_found("Requested record was not found."),
        DbError::Validation(msg) => ApiError::validation(msg),
        other => ApiError::storage(&other.to_string()),
    }
}

fn map_cache_error(err: CacheError) -> ApiError {
    match err {
        CacheError::Db(db_err) => map_db_error(db_err),
        CacheError::Resolver(res_err) => map_resolver_error(res_err),
        CacheError::NotFound(_) => {
            tracing::error!(error = %redact_url_queries(&err.to_string()), "Cache item not found");
            ApiError::not_found("The requested video could not be found.")
        }
        CacheError::Io(io_err) => {
            tracing::error!(error = %redact_url_queries(&io_err.to_string()), "Cache I/O error");
            ApiError::storage(&io_err.to_string())
        }
        CacheError::Network(net_err) => {
            tracing::error!(error = %redact_url_queries(&net_err.to_string()), "Cache network error");
            ApiError {
                code: "network".to_string(),
                message: "A network error occurred while downloading the video.".to_string(),
            }
        }
        CacheError::NoDirectStreamAvailable => {
            ApiError::validation("No direct downloadable stream is available for this video.")
        }
        CacheError::AlreadyDownloading(_) => {
            ApiError::validation("A download is already in progress for this video.")
        }
        CacheError::UpstreamExpired(status) => {
            tracing::warn!(status, "Upstream stream expired during offline download");
            ApiError {
                code: "network".to_string(),
                message: "The video stream link expired. Please re-resolve and try again."
                    .to_string(),
            }
        }
        CacheError::HttpStatus(status) => {
            tracing::warn!(status, "Unexpected upstream HTTP status during offline download");
            ApiError {
                code: "network".to_string(),
                message: "The platform rejected the download request.".to_string(),
            }
        }
    }
}

#[tauri::command]
fn get_thumbnail_proxy_url(filename: String) -> Result<String, ApiError> {
    if !crate::proxy::is_valid_thumb_filename(&filename) {
        return Err(ApiError::validation("Invalid thumbnail filename."));
    }
    Ok(StreamProxyState::proxy_url_for_thumbnail(&filename))
}

fn referer_for_platform(platform: Platform) -> &'static str {
    match platform {
        Platform::TikTok => "https://www.tiktok.com/",
        Platform::Instagram => "https://www.instagram.com/",
        Platform::YouTubeShorts => "https://www.youtube.com/",
        Platform::FacebookReels => "https://www.facebook.com/",
    }
}

fn is_nonempty_local_file(path: Option<&str>) -> bool {
    path.map(Path::new)
        .is_some_and(|p| std::fs::metadata(p).map(|m| m.is_file() && m.len() > 0).unwrap_or(false))
}

async fn run_db_blocking<T, F>(db: &Database, f: F) -> Result<T, ApiError>
where
    T: Send + 'static,
    F: FnOnce(&Database) -> Result<T, DbError> + Send + 'static,
{
    let db = db.clone();
    tokio::task::spawn_blocking(move || f(&db))
        .await
        .map_err(|err| {
            tracing::error!(error = %err, "Blocking database task failed");
            ApiError::storage("Internal database task error.")
        })?
        .map_err(map_db_error)
}

async fn resolve_and_persist(
    raw_input: &str,
    resolver: &LinkResolver,
    db: &Database,
    cache: &CacheManager,
) -> Result<ResolvedMedia, ApiError> {
    let mut resolved = match resolver.resolve_raw_input(raw_input).await {
        Ok(res) => res,
        Err(err) => {
            if let Some(url) = extract_first_url(raw_input) {
                let is_network_err = matches!(
                    err,
                    ResolverError::OfflineOrNetwork(_) | ResolverError::NetworkError(_)
                );
                let fallback = run_db_blocking(db, move |db| {
                    let Some(existing) = db.get_video_by_any_url(&url)? else {
                        return Ok(None);
                    };
                    let local_ready = is_nonempty_local_file(existing.local_video_path.as_deref());
                    if local_ready || is_network_err {
                        let _ = db.touch_video_accessed(&existing.id, Utc::now().timestamp());
                        return Ok(Some(existing));
                    }
                    Ok(None)
                })
                .await
                .ok()
                .flatten();

                if let Some(existing) = fallback {
                    let mut media =
                        video_record_to_resolved_media(existing, resolver.proxy(), None);
                    media.already_in_library = true;
                    cache.set_active_playback_video(Some(media.id.clone()));
                    return Ok(media);
                }
            }
            return Err(map_resolver_error(err));
        }
    };

    let local_thumb_path = if let Some(ref thumb_url) = resolved.thumbnail_url {
        match cache
            .cache_thumbnail(
                &resolved.canonical_url,
                thumb_url,
                Some(referer_for_platform(resolved.platform)),
            )
            .await
        {
            Ok(path) => Some(path.to_string_lossy().to_string()),
            Err(err) => {
                tracing::warn!(
                    error = %redact_url_queries(&err.to_string()),
                    "Thumbnail cache skipped"
                );
                None
            }
        }
    } else {
        None
    };

    let upsert_input = UpsertVideoInput {
        id: resolved.id.clone(),
        platform: resolved.platform,
        original_url: resolved.original_url.clone(),
        canonical_url: resolved.canonical_url.clone(),
        platform_video_id: resolved.platform_video_id.clone(),
        title: resolved.title.clone(),
        author_name: resolved.author_name.clone(),
        author_handle: resolved.author_handle.clone(),
        thumbnail_url: resolved.thumbnail_url.clone(),
        local_thumbnail_path: local_thumb_path,
        duration_secs: resolved.duration_secs,
        embed_url: resolved.embed_url.clone(),
        created_at: resolved.created_at,
    };
    let outcome = run_db_blocking(db, move |db| db.upsert_resolved_video_with_status(&upsert_input))
        .await?;

    let mut final_media =
        merge_saved_record_into_resolved(&mut resolved, outcome.record, resolver.proxy(), db).await;
    final_media.already_in_library = outcome.already_existed;
    cache.set_active_playback_video(Some(final_media.id.clone()));
    Ok(final_media)
}

async fn re_resolve_and_persist(
    video_id: &str,
    resolver: &LinkResolver,
    db: &Database,
    cache: &CacheManager,
) -> Result<ResolvedMedia, ApiError> {
    let vid = video_id.to_string();
    let existing = run_db_blocking(db, move |db| db.get_video(&vid)).await?;
    if let Some(record) = existing {
        let mut resolved = resolver
            .resolve_canonical(
                record.platform,
                &record.original_url,
                &record.canonical_url,
                Some(record.id.clone()),
            )
            .await
            .map_err(map_resolver_error)?;

        let local_thumb_path = if record.local_thumbnail_path.is_some() {
            record.local_thumbnail_path.clone()
        } else if let Some(ref thumb_url) = resolved.thumbnail_url {
            cache
                .cache_thumbnail(
                    &resolved.canonical_url,
                    thumb_url,
                    Some(referer_for_platform(resolved.platform)),
                )
                .await
                .ok()
                .map(|p| p.to_string_lossy().to_string())
        } else {
            None
        };

        let upsert_input = UpsertVideoInput {
            id: record.id.clone(),
            platform: resolved.platform,
            original_url: record.original_url,
            canonical_url: resolved.canonical_url.clone(),
            platform_video_id: resolved.platform_video_id.clone(),
            title: resolved.title.clone(),
            author_name: resolved.author_name.clone(),
            author_handle: resolved.author_handle.clone(),
            thumbnail_url: resolved.thumbnail_url.clone(),
            local_thumbnail_path: local_thumb_path,
            duration_secs: resolved.duration_secs,
            embed_url: resolved.embed_url.clone(),
            created_at: record.created_at,
        };
        let saved = run_db_blocking(db, move |db| db.upsert_resolved_video(&upsert_input)).await?;

        return Ok(
            merge_saved_record_into_resolved(&mut resolved, saved, resolver.proxy(), db).await,
        );
    }

    resolver
        .re_resolve_by_id(video_id)
        .await
        .map_err(map_resolver_error)
}

async fn merge_saved_record_into_resolved(
    resolved: &mut ResolvedMedia,
    saved: VideoRecord,
    proxy: &StreamProxyState,
    db: &Database,
) -> ResolvedMedia {
    let saved_id = saved.id.clone();
    let local_path = saved.local_video_path.clone();
    let local_ready = run_db_blocking(db, move |db| {
        let ready = is_nonempty_local_file(local_path.as_deref());
        if ready {
            let _ = db.touch_video_accessed(&saved_id, Utc::now().timestamp());
        }
        Ok(ready)
    })
    .await
    .unwrap_or(false);

    if local_ready {
        let mut media =
            video_record_to_resolved_media(saved, proxy, Some(resolved.diagnostics.clone()));
        media.caption_tracks = resolved.caption_tracks.clone();
        return media;
    }

    resolved.id = saved.id;
    resolved.notes = saved.notes;
    resolved.local_thumbnail_path = saved.local_thumbnail_path;
    resolved.local_thumbnail_url = saved.local_thumbnail_url;
    resolved.is_cached_offline = false;
    resolved.cached_file_size_bytes = None;
    resolved.watch_count = saved.watch_count;
    resolved.created_at = saved.created_at;
    resolved.last_watched_at = saved.last_watched_at;
    resolved.last_position_secs = saved.last_position_secs;
    resolved.collection_ids = saved.collection_ids;
    resolved.clone()
}

#[tauri::command]
async fn resolve_url(
    raw_input: String,
    resolver: State<'_, LinkResolver>,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<ResolvedMedia, ApiError> {
    resolve_and_persist(&raw_input, &resolver, &db, &cache).await
}

#[tauri::command]
async fn resolve_and_save_url(
    raw_text: String,
    resolver: State<'_, LinkResolver>,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<ResolvedMedia, ApiError> {
    resolve_and_persist(&raw_text, &resolver, &db, &cache).await
}

#[tauri::command]
async fn re_resolve_media(
    id: String,
    resolver: State<'_, LinkResolver>,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<ResolvedMedia, ApiError> {
    re_resolve_and_persist(&id, &resolver, &db, &cache).await
}

#[tauri::command]
async fn re_resolve_video(
    video_id: String,
    resolver: State<'_, LinkResolver>,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<ResolvedMedia, ApiError> {
    re_resolve_and_persist(&video_id, &resolver, &db, &cache).await
}

#[tauri::command]
async fn get_playback_session(
    video_id: String,
    resolver: State<'_, LinkResolver>,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
    proxy: State<'_, StreamProxyState>,
) -> Result<ResolvedMedia, ApiError> {
    let vid = video_id.clone();
    let (record, local_ready) = run_db_blocking(&db, move |db| {
        let Some(rec) = db.get_video(&vid)? else {
            return Err(DbError::NotFound(vid));
        };
        let ready = is_nonempty_local_file(rec.local_video_path.as_deref());
        if ready {
            let _ = db.touch_video_accessed(&rec.id, Utc::now().timestamp());
        }
        Ok((rec, ready))
    })
    .await?;

    if local_ready {
        let mut media =
            video_record_to_resolved_media(record, &proxy, resolver.get_diagnostics(&video_id));
        if media.playback_mode == PlaybackMode::LocalCache {
            media.caption_tracks =
                resolver.get_caption_tracks_for_canonical(&media.canonical_url);
            cache.set_active_playback_video(Some(media.id.clone()));
            return Ok(media);
        }
    }

    let media = re_resolve_and_persist(&video_id, &resolver, &db, &cache).await?;
    cache.set_active_playback_video(Some(media.id.clone()));
    Ok(media)
}

#[tauri::command]
fn get_resolver_diagnostics(
    id: String,
    resolver: State<'_, LinkResolver>,
) -> Option<ResolveDiagnostics> {
    resolver.get_diagnostics(&id)
}

#[tauri::command]
async fn get_video_captions(
    video_id: String,
    track_id: Option<String>,
    resolver: State<'_, LinkResolver>,
    db: State<'_, Database>,
) -> Result<VideoCaptionsResponse, ApiError> {
    let vid = video_id.clone();
    let record = run_db_blocking(&db, move |db| db.get_video(&vid)).await?;
    let (platform, canonical_url) = if let Some(rec) = record {
        (Some(rec.platform), rec.canonical_url)
    } else if let Some(mem) = resolver.get_recorded_media(&video_id) {
        (Some(mem.platform), mem.canonical_url)
    } else {
        return Err(ApiError::not_found("Video not found."));
    };

    resolver
        .get_video_captions(platform, &canonical_url, track_id.as_deref())
        .await
        .map_err(map_resolver_error)
}

#[tauri::command]
fn list_videos(
    filter: Option<VideoListFilter>,
    sort: Option<VideoSort>,
    limit: Option<u32>,
    offset: Option<u32>,
    db: State<'_, Database>,
) -> Result<Vec<VideoRecord>, ApiError> {
    db.list_videos(filter, sort, limit.unwrap_or(100), offset.unwrap_or(0))
        .map_err(map_db_error)
}

#[tauri::command]
fn get_video(video_id: String, db: State<'_, Database>) -> Result<Option<VideoRecord>, ApiError> {
    db.get_video(&video_id).map_err(map_db_error)
}

#[tauri::command]
fn search_videos_fts(
    query: String,
    platform_filter: Option<Platform>,
    collection_id: Option<String>,
    offline_only: Option<bool>,
    limit: Option<u32>,
    offset: Option<u32>,
    db: State<'_, Database>,
) -> Result<Vec<VideoRecord>, ApiError> {
    db.search_videos_fts(
        &query,
        platform_filter,
        collection_id.as_deref(),
        offline_only.unwrap_or(false),
        limit.unwrap_or(100),
        offset.unwrap_or(0),
    )
    .map_err(map_db_error)
}

#[tauri::command]
fn update_video_progress(
    video_id: String,
    position_secs: f64,
    completed: bool,
    db: State<'_, Database>,
) -> Result<VideoRecord, ApiError> {
    db.update_video_progress(&video_id, position_secs, completed)
        .map_err(map_db_error)
}

#[tauri::command]
fn update_video_notes(
    video_id: String,
    notes: String,
    db: State<'_, Database>,
) -> Result<VideoRecord, ApiError> {
    db.update_video_notes(&video_id, &notes)
        .map_err(map_db_error)
}

#[tauri::command]
fn delete_video(
    video_id: String,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
    resolver: State<'_, LinkResolver>,
) -> Result<bool, ApiError> {
    let deleted = db.delete_video(&video_id).map_err(map_db_error)?;
    if let Some(ref record) = deleted {
        cache.clear_active_playback_if(&record.id);
        cache.delete_video_files(record);
        resolver.evict_video(&record.id, &record.canonical_url);
        Ok(true)
    } else {
        Ok(false)
    }
}

#[tauri::command]
fn list_collections(db: State<'_, Database>) -> Result<Vec<CollectionSummary>, ApiError> {
    db.list_collections().map_err(map_db_error)
}

#[tauri::command]
fn create_collection(
    name: String,
    accent_color: Option<String>,
    icon: Option<String>,
    db: State<'_, Database>,
) -> Result<Collection, ApiError> {
    db.create_collection(&name, accent_color.as_deref(), icon.as_deref())
        .map_err(map_db_error)
}

#[tauri::command]
fn rename_collection(
    id: String,
    name: String,
    accent_color: Option<String>,
    icon: Option<String>,
    db: State<'_, Database>,
) -> Result<Collection, ApiError> {
    db.rename_collection(&id, &name, accent_color.as_deref(), icon.as_deref())
        .map_err(map_db_error)
}

#[tauri::command]
fn delete_collection(id: String, db: State<'_, Database>) -> Result<bool, ApiError> {
    db.delete_collection(&id).map_err(map_db_error)
}

#[tauri::command]
fn set_video_collections(
    video_id: String,
    collection_ids: Vec<String>,
    db: State<'_, Database>,
) -> Result<Vec<String>, ApiError> {
    db.set_video_collections(&video_id, &collection_ids)
        .map_err(map_db_error)
}

#[tauri::command]
fn get_video_collections(
    video_id: String,
    db: State<'_, Database>,
) -> Result<Vec<Collection>, ApiError> {
    db.get_video_collections(&video_id).map_err(map_db_error)
}

#[tauri::command]
fn list_watch_history(
    limit: Option<u32>,
    offset: Option<u32>,
    db: State<'_, Database>,
) -> Result<Vec<WatchHistoryEntry>, ApiError> {
    db.list_watch_history(limit.unwrap_or(100), offset.unwrap_or(0))
        .map_err(map_db_error)
}

#[tauri::command]
fn clear_watch_history(db: State<'_, Database>) -> Result<u64, ApiError> {
    db.clear_watch_history().map_err(map_db_error)
}

#[tauri::command]
async fn download_video_offline(
    app: AppHandle,
    video_id: String,
    resolver: State<'_, LinkResolver>,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<ResolvedMedia, ApiError> {
    let app_handle = app.clone();
    cache
        .download_video_offline(&db, &resolver, &video_id, move |event| {
            let _ = app_handle.emit("cache://progress", event);
        })
        .await
        .map_err(map_cache_error)
}

#[tauri::command]
fn remove_offline_video(
    video_id: String,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<VideoRecord, ApiError> {
    cache
        .remove_offline_video(&db, &video_id)
        .map_err(map_cache_error)
}

#[tauri::command]
fn get_cache_stats(
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<CacheStats, ApiError> {
    cache.get_cache_stats(&db).map_err(map_cache_error)
}

#[tauri::command]
fn clear_offline_cache(
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<ClearCacheResult, ApiError> {
    cache.clear_offline_cache(&db).map_err(map_cache_error)
}

#[tauri::command]
fn get_settings(db: State<'_, Database>) -> Result<AppSettings, ApiError> {
    db.get_settings().map_err(map_db_error)
}

#[tauri::command]
fn update_settings(
    #[cfg_attr(not(desktop), allow(unused_variables))] app: AppHandle,
    mut patch: AppSettingsPatch,
    db: State<'_, Database>,
    cache: State<'_, CacheManager>,
) -> Result<AppSettings, ApiError> {
    let cap_changed = patch.offline_cache_cap_mb.is_some();
    #[cfg(desktop)]
    let mut shortcut_rollback: Option<(String, String)> = None;

    if let Some(ref raw_shortcut) = patch.global_shortcut {
        #[cfg(desktop)]
        {
            let current = db.get_settings().map_err(map_db_error)?;
            let validated = desktop::validate_shortcut(raw_shortcut).map_err(ApiError::validation)?;
            desktop::apply_shortcut(&app, Some(&current.global_shortcut), &validated).map_err(
                |err| {
                    tracing::error!(
                        error = %redact_url_queries(&err),
                        "Failed to apply global shortcut"
                    );
                    ApiError::validation(err)
                },
            )?;
            if current.global_shortcut != validated {
                shortcut_rollback = Some((validated.clone(), current.global_shortcut));
            }
            patch.global_shortcut = Some(validated);
        }
        #[cfg(not(desktop))]
        {
            let trimmed = raw_shortcut.trim();
            if trimmed.is_empty() {
                return Err(ApiError::validation("Global shortcut cannot be empty."));
            }
            patch.global_shortcut = Some(trimmed.to_string());
        }
    }

    let updated = match db.update_settings(patch) {
        Ok(settings) => settings,
        Err(err) => {
            #[cfg(desktop)]
            if let Some((applied, previous)) = shortcut_rollback {
                if let Err(rollback_err) =
                    desktop::apply_shortcut(&app, Some(&applied), &previous)
                {
                    tracing::warn!(
                        error = %redact_url_queries(&rollback_err),
                        "Failed to roll back global shortcut after settings write error"
                    );
                }
            }
            return Err(map_db_error(err));
        }
    };

    if cap_changed {
        let report = cache.enforce_cache_cap(&db, None).map_err(map_cache_error)?;
        tracing::info!(
            evicted_count = report.evicted_video_ids.len(),
            freed_bytes = report.freed_bytes,
            remaining_bytes = report.remaining_bytes,
            "Enforced offline cache cap after settings update"
        );
    }
    Ok(updated)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let proxy_state = StreamProxyState::new();
    let resolver_state = LinkResolver::new(proxy_state.clone());
    let protocol_proxy = proxy_state.clone();
    let setup_proxy = proxy_state.clone();

    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let redacted_args: Vec<String> = args.iter().map(|a| redact_url_queries(a)).collect();
            tracing::info!(args = ?redacted_args, "single-instance invoked");
            desktop::focus_main_window(app);
        }));
    }

    builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_share_receiver::init());

    #[cfg(desktop)]
    {
        builder = builder.plugin(desktop::init_global_shortcut());
    }

    builder
        .setup(move |app| {
            let app_data_dir = app.path().app_data_dir()?;
            let thumbs_dir = app_data_dir.join("thumbs");
            let videos_dir = app_data_dir.join("videos");

            setup_proxy.set_thumbs_dir(thumbs_dir.clone());

            let db_path = app_data_dir.join("hermit_eyes.db");
            let db = Database::open(&db_path).map_err(|e| std::io::Error::other(e.to_string()))?;
            let fts5_ok = db
                .verify_fts5_available()
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            if !fts5_ok {
                return Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::Unsupported,
                    "SQLite FTS5 extension is not enabled",
                )));
            }

            let cache_manager = CacheManager::new(thumbs_dir, videos_dir, setup_proxy.clone())
                .map_err(|e| std::io::Error::other(e.to_string()))?;

            match db.list_referenced_paths() {
                Ok((ref_videos, ref_thumbs)) => {
                    let removed = cache_manager.reconcile_orphans(&ref_videos, &ref_thumbs);
                    tracing::info!(
                        removed_count = removed,
                        "Reconciled orphaned cache files"
                    );
                }
                Err(err) => {
                    tracing::warn!(
                        error = %redact_url_queries(&err.to_string()),
                        "Failed to list referenced cache paths for orphan reconciliation"
                    );
                }
            }

            app.manage(db);
            app.manage(cache_manager);

            #[cfg(desktop)]
            desktop::setup_desktop(app);
            Ok(())
        })
        .manage(proxy_state)
        .manage(resolver_state)
        .register_asynchronous_uri_scheme_protocol(STREAM_SCHEME, move |_ctx, request, responder| {
            handle_protocol_request(protocol_proxy.clone(), request, responder);
        })
        .invoke_handler(tauri::generate_handler![
            phase0_health,
            get_stream_proxy_url,
            get_thumbnail_proxy_url,
            resolve_url,
            resolve_and_save_url,
            re_resolve_media,
            re_resolve_video,
            get_playback_session,
            get_resolver_diagnostics,
            get_video_captions,
            list_videos,
            get_video,
            search_videos_fts,
            update_video_progress,
            update_video_notes,
            delete_video,
            list_collections,
            create_collection,
            rename_collection,
            delete_collection,
            set_video_collections,
            get_video_collections,
            list_watch_history,
            clear_watch_history,
            download_video_offline,
            remove_offline_video,
            get_cache_stats,
            clear_offline_cache,
            get_settings,
            update_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    #[test]
    fn share_receiver_plugin_types_roundtrip() {
        let item = tauri_plugin_share_receiver::SharedItem {
            id: "share-1".to_string(),
            raw_text: "Check out https://www.tiktok.com/t/ZP812345/".to_string(),
            extracted_url: Some("https://www.tiktok.com/t/ZP812345/".to_string()),
            mime_type: "text/plain".to_string(),
            source: "cold_start".to_string(),
            received_at_ms: 1734050000000,
        };
        let json = serde_json::to_string(&item).unwrap();
        let decoded: tauri_plugin_share_receiver::SharedItem =
            serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, item);
    }
}
