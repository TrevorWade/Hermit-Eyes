use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::str::FromStr;
use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, types::Value, Connection, OptionalExtension, Row};
use thiserror::Error;
use uuid::Uuid;

use crate::models::{
    AppSettings, AppSettingsPatch, Collection, CollectionSummary, Platform, VideoListFilter,
    VideoRecord, VideoSort, WatchHistoryEntry,
};
use crate::proxy::{is_valid_thumb_filename, StreamProxyState};

const MIGRATION_V1: &str = include_str!("schema.sql");

const MIGRATIONS: &[(i64, &str)] = &[(1, MIGRATION_V1)];

const SETTING_OFFLINE_CACHE_CAP_MB: &str = "offline_cache_cap_mb";
const SETTING_AUTO_ADVANCE: &str = "auto_advance";
const SETTING_DEFAULT_PLAYBACK_SPEED: &str = "default_playback_speed";
const SETTING_GLOBAL_SHORTCUT: &str = "global_shortcut";
const SETTING_CLIPBOARD_AUTO_DETECT: &str = "clipboard_auto_detect";

const VIDEO_SELECT_COLUMNS: &str = "\
    v.id, v.platform, v.original_url, v.canonical_url, v.platform_video_id, \
    v.title, v.author_name, v.author_handle, v.notes, v.thumbnail_url, \
    v.local_thumbnail_path, v.duration_secs, v.embed_url, v.local_video_path, \
    v.local_video_bytes, v.last_position_secs, v.watch_count, v.created_at, \
    v.last_watched_at, v.cached_at, v.last_accessed_at";

#[derive(Debug, Error)]
pub enum DbError {
    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),

    #[error("Database I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Database lock poisoned")]
    LockPoisoned,

    #[error("Record not found: {0}")]
    NotFound(String),

    #[error("Validation error: {0}")]
    Validation(String),
}

#[derive(Debug, Clone)]
pub struct UpsertVideoInput {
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
    pub embed_url: String,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct UpsertVideoOutcome {
    pub record: VideoRecord,
    pub already_existed: bool,
}

#[derive(Debug, Clone)]
pub struct CachedVideoEntry {
    pub id: String,
    pub local_video_path: String,
    pub local_video_bytes: u64,
    pub last_accessed_at: Option<i64>,
    pub last_watched_at: Option<i64>,
    pub cached_at: Option<i64>,
    pub created_at: i64,
}

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, DbError> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA synchronous = NORMAL;
             PRAGMA busy_timeout = 5000;",
        )?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.run_migrations()?;
        Ok(db)
    }

    pub fn open_in_memory() -> Result<Self, DbError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.run_migrations()?;
        Ok(db)
    }

    fn run_migrations(&self) -> Result<(), DbError> {
        let mut conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at INTEGER NOT NULL
            )",
            [],
        )?;

        for &(version, sql) in MIGRATIONS {
            let applied: Option<i64> = conn
                .query_row(
                    "SELECT version FROM schema_migrations WHERE version = ?1",
                    params![version],
                    |row| row.get(0),
                )
                .optional()?;

            if applied.is_none() {
                let tx = conn.transaction()?;
                tx.execute_batch(sql)?;
                tx.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
                    params![version, Utc::now().timestamp()],
                )?;
                tx.commit()?;
            }
        }

        // Migration v2: ensure collections.name is unique case-insensitively.
        let v2_applied: Option<i64> = conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 2",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if v2_applied.is_none() {
            let tx = conn.transaction()?;
            dedupe_case_insensitive_collections(&tx)?;
            tx.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_name_nocase ON collections(name COLLATE NOCASE)",
                [],
            )?;
            tx.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?1)",
                params![Utc::now().timestamp()],
            )?;
            tx.commit()?;
        }

        Ok(())
    }

    pub fn verify_fts5_available(&self) -> Result<bool, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let compiled: i64 = conn.query_row(
            "SELECT sqlite_compileoption_used('ENABLE_FTS5')",
            [],
            |row| row.get(0),
        )?;
        if compiled == 0 {
            return Ok(false);
        }

        let probe_count: i64 = conn.query_row(
            "SELECT count(*) FROM videos_fts WHERE videos_fts MATCH 'hermit_sanity_probe*'",
            [],
            |row| row.get(0),
        )?;
        Ok(probe_count >= 0)
    }

    pub fn upsert_resolved_video(&self, input: &UpsertVideoInput) -> Result<VideoRecord, DbError> {
        Ok(self.upsert_resolved_video_with_status(input)?.record)
    }

    pub fn upsert_resolved_video_with_status(
        &self,
        input: &UpsertVideoInput,
    ) -> Result<UpsertVideoOutcome, DbError> {
        let mut conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.transaction()?;

        let existing_id: Option<String> = tx
            .query_row(
                "SELECT id FROM videos WHERE canonical_url = ?1",
                params![&input.canonical_url],
                |row| row.get(0),
            )
            .optional()?;

        let already_existed = existing_id.is_some();
        let target_id = if let Some(id) = existing_id {
            tx.execute(
                "UPDATE videos SET
                    platform = ?1,
                    original_url = ?2,
                    platform_video_id = ?3,
                    title = ?4,
                    author_name = COALESCE(?5, author_name),
                    author_handle = COALESCE(?6, author_handle),
                    thumbnail_url = COALESCE(?7, thumbnail_url),
                    local_thumbnail_path = COALESCE(?8, local_thumbnail_path),
                    duration_secs = COALESCE(?9, duration_secs),
                    embed_url = ?10,
                    last_accessed_at = ?11
                WHERE id = ?12",
                params![
                    input.platform.as_str(),
                    &input.original_url,
                    &input.platform_video_id,
                    &input.title,
                    &input.author_name,
                    &input.author_handle,
                    &input.thumbnail_url,
                    &input.local_thumbnail_path,
                    input.duration_secs,
                    &input.embed_url,
                    Utc::now().timestamp(),
                    &id,
                ],
            )?;
            id
        } else {
            tx.execute(
                "INSERT INTO videos (
                    id, platform, original_url, canonical_url, platform_video_id,
                    title, author_name, author_handle, notes, thumbnail_url,
                    local_thumbnail_path, duration_secs, embed_url,
                    last_position_secs, watch_count, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, '', ?9, ?10, ?11, ?12, 0.0, 0, ?13)",
                params![
                    &input.id,
                    input.platform.as_str(),
                    &input.original_url,
                    &input.canonical_url,
                    &input.platform_video_id,
                    &input.title,
                    &input.author_name,
                    &input.author_handle,
                    &input.thumbnail_url,
                    &input.local_thumbnail_path,
                    input.duration_secs,
                    &input.embed_url,
                    input.created_at,
                ],
            )?;
            input.id.clone()
        };

        tx.commit()?;
        let record = fetch_video_by_id_conn(&conn, &target_id)?
            .ok_or_else(|| DbError::NotFound(target_id))?;
        Ok(UpsertVideoOutcome {
            record,
            already_existed,
        })
    }

    pub fn get_video_by_any_url(&self, raw_url: &str) -> Result<Option<VideoRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let sql = format!(
            "SELECT {VIDEO_SELECT_COLUMNS} FROM videos v
             WHERE v.canonical_url = ?1 OR v.original_url = ?1
             LIMIT 1"
        );
        let record = conn.query_row(&sql, params![raw_url], map_video_row).optional()?;
        if let Some(mut rec) = record {
            rec.collection_ids = load_collection_ids_for_video(&conn, &rec.id)?;
            Ok(Some(rec))
        } else {
            Ok(None)
        }
    }

    pub fn get_video(&self, video_id: &str) -> Result<Option<VideoRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        fetch_video_by_id_conn(&conn, video_id)
    }

    pub fn get_video_by_canonical_url(
        &self,
        canonical_url: &str,
    ) -> Result<Option<VideoRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let sql = format!("SELECT {VIDEO_SELECT_COLUMNS} FROM videos v WHERE v.canonical_url = ?1");
        let record = conn
            .query_row(&sql, params![canonical_url], map_video_row)
            .optional()?;
        if let Some(mut rec) = record {
            rec.collection_ids = load_collection_ids_for_video(&conn, &rec.id)?;
            Ok(Some(rec))
        } else {
            Ok(None)
        }
    }

    pub fn list_videos(
        &self,
        filter: Option<VideoListFilter>,
        sort: Option<VideoSort>,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<VideoRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let filter = filter.unwrap_or_default();
        let sort = sort.unwrap_or_default();

        let mut joins = String::new();
        let mut clauses: Vec<String> = Vec::new();
        let mut args: Vec<Value> = Vec::new();

        if let Some(collection_id) = filter
            .collection_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            joins.push_str(" INNER JOIN collection_videos cv ON cv.video_id = v.id");
            clauses.push("cv.collection_id = ?".to_string());
            args.push(Value::Text(collection_id.to_string()));
        }

        if let Some(platform) = filter.platform {
            clauses.push("v.platform = ?".to_string());
            args.push(Value::Text(platform.as_str().to_string()));
        }

        if filter.offline_only.unwrap_or(false) {
            clauses.push("v.local_video_path IS NOT NULL".to_string());
        }

        let where_sql = if clauses.is_empty() {
            String::new()
        } else {
            format!(" WHERE {}", clauses.join(" AND "))
        };

        let order_sql = if filter
            .collection_id
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
            && sort == VideoSort::Recent
        {
            "cv.position ASC, cv.added_at DESC, v.created_at DESC"
        } else {
            match sort {
                VideoSort::Recent => "v.created_at DESC, v.rowid DESC",
                VideoSort::MostWatched => "v.watch_count DESC, v.last_watched_at DESC, v.created_at DESC",
                VideoSort::Duration => "COALESCE(v.duration_secs, 0) DESC, v.created_at DESC",
                VideoSort::LastWatched => "COALESCE(v.last_watched_at, 0) DESC, v.created_at DESC",
            }
        };

        let bounded_limit = i64::from(limit.clamp(1, 500));
        let bounded_offset = i64::from(offset);
        args.push(Value::Integer(bounded_limit));
        args.push(Value::Integer(bounded_offset));

        let sql = format!(
            "SELECT {VIDEO_SELECT_COLUMNS} FROM videos v{joins}{where_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?"
        );

        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(args.iter()), map_video_row)?
            .collect::<Result<Vec<_>, _>>()?;

        attach_collection_ids(&conn, rows)
    }

    pub fn search_videos_fts(
        &self,
        query: &str,
        platform_filter: Option<Platform>,
        collection_id: Option<&str>,
        offline_only: bool,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<VideoRecord>, DbError> {
        let trimmed_collection = collection_id.map(str::trim).filter(|s| !s.is_empty());

        let Some(match_expr) = build_fts5_prefix_query(query) else {
            return self.list_videos(
                Some(VideoListFilter {
                    platform: platform_filter,
                    collection_id: trimmed_collection.map(str::to_string),
                    offline_only: Some(offline_only),
                }),
                Some(VideoSort::Recent),
                limit,
                offset,
            );
        };

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut clauses = vec!["videos_fts MATCH ?".to_string()];
        let mut args: Vec<Value> = vec![Value::Text(match_expr)];

        if let Some(platform) = platform_filter {
            clauses.push("v.platform = ?".to_string());
            args.push(Value::Text(platform.as_str().to_string()));
        }

        if let Some(cid) = trimmed_collection {
            clauses.push(
                "EXISTS (SELECT 1 FROM collection_videos cv WHERE cv.video_id = v.id AND cv.collection_id = ?)"
                    .to_string(),
            );
            args.push(Value::Text(cid.to_string()));
        }

        if offline_only {
            clauses.push("v.local_video_path IS NOT NULL".to_string());
        }

        args.push(Value::Integer(i64::from(limit.clamp(1, 250))));
        args.push(Value::Integer(i64::from(offset)));

        let sql = format!(
            "SELECT {VIDEO_SELECT_COLUMNS}
             FROM videos_fts
             INNER JOIN videos v ON v.rowid = videos_fts.rowid
             WHERE {}
             ORDER BY bm25(videos_fts), v.created_at DESC, v.rowid DESC
             LIMIT ? OFFSET ?",
            clauses.join(" AND ")
        );

        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(args.iter()), map_video_row)?
            .collect::<Result<Vec<_>, _>>()?;

        attach_collection_ids(&conn, rows)
    }

    pub fn update_video_progress(
        &self,
        video_id: &str,
        position_secs: f64,
        completed: bool,
    ) -> Result<VideoRecord, DbError> {
        self.update_video_progress_at(video_id, position_secs, completed, Utc::now().timestamp())
    }

    pub fn update_video_progress_at(
        &self,
        video_id: &str,
        position_secs: f64,
        completed: bool,
        now: i64,
    ) -> Result<VideoRecord, DbError> {
        let mut conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.transaction()?;

        let exists: Option<String> = tx
            .query_row(
                "SELECT id FROM videos WHERE id = ?1",
                params![video_id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(DbError::NotFound(video_id.to_string()));
        }

        let safe_pos = if position_secs.is_finite() && position_secs >= 0.0 {
            position_secs
        } else {
            0.0
        };

        let latest_history: Option<(i64, String, i64, i64)> = tx
            .query_row(
                "SELECT id, video_id, watched_at, completed FROM watch_history ORDER BY watched_at DESC, id DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?;

        let is_subminute_tick = matches!(
            latest_history,
            Some((_, ref last_vid, last_ts, _))
                if last_vid == video_id && now.saturating_sub(last_ts) < 60
        );

        let recent_same_video: Option<(i64, i64, i64)> = tx
            .query_row(
                "SELECT id, watched_at, completed FROM watch_history
                 WHERE video_id = ?1
                 ORDER BY watched_at DESC, id DESC
                 LIMIT 1",
                params![video_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;

        let dedup_window_secs = 1800;
        if let Some((hist_id, _, _, prev_completed)) = latest_history.filter(|(_, last_vid, last_ts, _)| {
            last_vid == video_id && now.saturating_sub(*last_ts) < dedup_window_secs
        }) {
            let transitioned_to_completed = completed && prev_completed == 0;
            let next_completed = if completed || prev_completed != 0 { 1 } else { 0 };
            let count_delta = if !is_subminute_tick && transitioned_to_completed {
                1
            } else {
                0
            };
            tx.execute(
                "UPDATE watch_history SET watched_at = ?1, completed = ?2 WHERE id = ?3",
                params![now, next_completed, hist_id],
            )?;
            tx.execute(
                "UPDATE videos
                 SET last_position_secs = ?1,
                     last_watched_at = ?2,
                     last_accessed_at = ?2,
                     watch_count = watch_count + ?3
                 WHERE id = ?4",
                params![safe_pos, now, count_delta, video_id],
            )?;
        } else if let Some((hist_id, _, prev_completed)) = recent_same_video
            .filter(|(_, last_ts, _)| now.saturating_sub(*last_ts) < dedup_window_secs)
        {
            let transitioned_to_completed = completed && prev_completed == 0;
            let next_completed = if completed || prev_completed != 0 { 1 } else { 0 };
            let count_delta = if transitioned_to_completed { 1 } else { 0 };
            tx.execute(
                "UPDATE watch_history SET watched_at = ?1, completed = ?2 WHERE id = ?3",
                params![now, next_completed, hist_id],
            )?;
            tx.execute(
                "UPDATE videos
                 SET last_position_secs = ?1,
                     last_watched_at = ?2,
                     last_accessed_at = ?2,
                     watch_count = watch_count + ?3
                 WHERE id = ?4",
                params![safe_pos, now, count_delta, video_id],
            )?;
        } else {
            tx.execute(
                "INSERT INTO watch_history (video_id, watched_at, completed) VALUES (?1, ?2, ?3)",
                params![video_id, now, if completed { 1 } else { 0 }],
            )?;
            tx.execute(
                "UPDATE videos
                 SET last_position_secs = ?1,
                     last_watched_at = ?2,
                     last_accessed_at = ?2,
                     watch_count = watch_count + 1
                 WHERE id = ?3",
                params![safe_pos, now, video_id],
            )?;
        }

        tx.commit()?;
        fetch_video_by_id_conn(&conn, video_id)?
            .ok_or_else(|| DbError::NotFound(video_id.to_string()))
    }

    pub fn touch_video_accessed(&self, video_id: &str, now: i64) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(
            "UPDATE videos SET last_accessed_at = ?1 WHERE id = ?2",
            params![now, video_id],
        )?;
        if changed == 0 {
            return Err(DbError::NotFound(video_id.to_string()));
        }
        Ok(())
    }

    pub fn update_video_notes(&self, video_id: &str, notes: &str) -> Result<VideoRecord, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(
            "UPDATE videos SET notes = ?1 WHERE id = ?2",
            params![notes.trim(), video_id],
        )?;
        if changed == 0 {
            return Err(DbError::NotFound(video_id.to_string()));
        }
        fetch_video_by_id_conn(&conn, video_id)?
            .ok_or_else(|| DbError::NotFound(video_id.to_string()))
    }

    pub fn update_video_thumbnail(
        &self,
        video_id: &str,
        local_thumbnail_path: &str,
    ) -> Result<(), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(
            "UPDATE videos SET local_thumbnail_path = ?1 WHERE id = ?2",
            params![local_thumbnail_path, video_id],
        )?;
        if changed == 0 {
            return Err(DbError::NotFound(video_id.to_string()));
        }
        Ok(())
    }

    pub fn set_video_offline_cache(
        &self,
        video_id: &str,
        local_video_path: &str,
        bytes: u64,
        now: i64,
    ) -> Result<VideoRecord, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(
            "UPDATE videos
             SET local_video_path = ?1,
                 local_video_bytes = ?2,
                 cached_at = ?3,
                 last_accessed_at = ?3
             WHERE id = ?4",
            params![local_video_path, bytes as i64, now, video_id],
        )?;
        if changed == 0 {
            return Err(DbError::NotFound(video_id.to_string()));
        }
        fetch_video_by_id_conn(&conn, video_id)?
            .ok_or_else(|| DbError::NotFound(video_id.to_string()))
    }

    pub fn clear_video_offline_cache(&self, video_id: &str) -> Result<Option<VideoRecord>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(
            "UPDATE videos
             SET local_video_path = NULL,
                 local_video_bytes = NULL,
                 cached_at = NULL
             WHERE id = ?1",
            params![video_id],
        )?;
        if changed == 0 {
            return Ok(None);
        }
        fetch_video_by_id_conn(&conn, video_id)
    }

    pub fn list_cached_videos_lru(&self) -> Result<Vec<CachedVideoEntry>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT id, local_video_path, COALESCE(local_video_bytes, 0),
                    last_accessed_at, last_watched_at, cached_at, created_at
             FROM videos
             WHERE local_video_path IS NOT NULL
             ORDER BY COALESCE(last_accessed_at, last_watched_at, cached_at, created_at) ASC,
                      created_at ASC",
        )?;

        let entries = stmt
            .query_map([], |row| {
                let bytes_raw: i64 = row.get(2)?;
                Ok(CachedVideoEntry {
                    id: row.get(0)?,
                    local_video_path: row.get(1)?,
                    local_video_bytes: bytes_raw.max(0) as u64,
                    last_accessed_at: row.get(3)?,
                    last_watched_at: row.get(4)?,
                    cached_at: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(entries)
    }

    pub fn list_referenced_paths(&self) -> Result<(HashSet<String>, HashSet<String>), DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT local_video_path, local_thumbnail_path FROM videos \
             WHERE local_video_path IS NOT NULL OR local_thumbnail_path IS NOT NULL",
        )?;
        let mut video_paths = HashSet::new();
        let mut thumb_paths = HashSet::new();
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })?;
        for row in rows {
            let (vp, tp) = row?;
            if let Some(p) = vp.filter(|s| !s.trim().is_empty()) {
                video_paths.insert(p);
            }
            if let Some(p) = tp.filter(|s| !s.trim().is_empty()) {
                thumb_paths.insert(p);
            }
        }
        Ok((video_paths, thumb_paths))
    }

    pub fn delete_video(&self, video_id: &str) -> Result<Option<VideoRecord>, DbError> {
        let mut conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.transaction()?;
        let existing = fetch_video_by_id_conn(&tx, video_id)?;
        if existing.is_none() {
            return Ok(None);
        }
        tx.execute("DELETE FROM videos WHERE id = ?1", params![video_id])?;
        tx.commit()?;
        Ok(existing)
    }

    pub fn list_collections(&self) -> Result<Vec<CollectionSummary>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT c.id, c.name, c.accent_color, c.icon, c.created_at,
                    COUNT(cv.video_id) AS video_count
             FROM collections c
             LEFT JOIN collection_videos cv ON cv.collection_id = c.id
             GROUP BY c.id
             ORDER BY c.created_at ASC, c.name COLLATE NOCASE ASC",
        )?;
        let items = stmt
            .query_map([], |row| {
                Ok(CollectionSummary {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    accent_color: row.get(2)?,
                    icon: row.get(3)?,
                    created_at: row.get(4)?,
                    video_count: row.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(items)
    }

    pub fn create_collection(
        &self,
        name: &str,
        accent_color: Option<&str>,
        icon: Option<&str>,
    ) -> Result<Collection, DbError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbError::Validation("Collection name cannot be empty".to_string()));
        }

        let color = accent_color
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("#2F91EB")
            .to_string();
        let normalized_icon = icon
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());

        let collection = Collection {
            id: Uuid::new_v4().to_string(),
            name: trimmed.to_string(),
            accent_color: color,
            icon: normalized_icon,
            created_at: Utc::now().timestamp(),
        };

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO collections (id, name, accent_color, icon, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                &collection.id,
                &collection.name,
                &collection.accent_color,
                &collection.icon,
                collection.created_at,
            ],
        )?;
        Ok(collection)
    }

    pub fn rename_collection(
        &self,
        collection_id: &str,
        name: &str,
        accent_color: Option<&str>,
        icon: Option<&str>,
    ) -> Result<Collection, DbError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(DbError::Validation("Collection name cannot be empty".to_string()));
        }

        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(
            "UPDATE collections
             SET name = ?1,
                 accent_color = COALESCE(?2, accent_color),
                 icon = COALESCE(?3, icon)
             WHERE id = ?4",
            params![
                trimmed,
                accent_color.map(str::trim).filter(|s| !s.is_empty()),
                icon.map(str::trim).filter(|s| !s.is_empty()),
                collection_id,
            ],
        )?;
        if changed == 0 {
            return Err(DbError::NotFound(collection_id.to_string()));
        }

        conn.query_row(
            "SELECT id, name, accent_color, icon, created_at FROM collections WHERE id = ?1",
            params![collection_id],
            |row| {
                Ok(Collection {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    accent_color: row.get(2)?,
                    icon: row.get(3)?,
                    created_at: row.get(4)?,
                })
            },
        )
        .map_err(DbError::from)
    }

    pub fn delete_collection(&self, collection_id: &str) -> Result<bool, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let changed = conn.execute(
            "DELETE FROM collections WHERE id = ?1",
            params![collection_id],
        )?;
        Ok(changed > 0)
    }

    pub fn set_video_collections(
        &self,
        video_id: &str,
        collection_ids: &[String],
    ) -> Result<Vec<String>, DbError> {
        let mut conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.transaction()?;

        let exists: Option<String> = tx
            .query_row(
                "SELECT id FROM videos WHERE id = ?1",
                params![video_id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(DbError::NotFound(video_id.to_string()));
        }

        tx.execute(
            "DELETE FROM collection_videos WHERE video_id = ?1",
            params![video_id],
        )?;

        let now = Utc::now().timestamp();
        let mut deduped: Vec<String> = Vec::new();
        for (idx, cid) in collection_ids.iter().enumerate() {
            let trimmed = cid.trim();
            if trimmed.is_empty() || deduped.iter().any(|existing| existing == trimmed) {
                continue;
            }
            tx.execute(
                "INSERT INTO collection_videos (collection_id, video_id, position, added_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![trimmed, video_id, idx as i64, now],
            )?;
            deduped.push(trimmed.to_string());
        }

        tx.commit()?;
        Ok(deduped)
    }

    pub fn get_video_collections(&self, video_id: &str) -> Result<Vec<Collection>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let mut stmt = conn.prepare(
            "SELECT c.id, c.name, c.accent_color, c.icon, c.created_at
             FROM collections c
             INNER JOIN collection_videos cv ON cv.collection_id = c.id
             WHERE cv.video_id = ?1
             ORDER BY cv.position ASC, c.name COLLATE NOCASE ASC",
        )?;
        let items = stmt
            .query_map(params![video_id], |row| {
                Ok(Collection {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    accent_color: row.get(2)?,
                    icon: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(items)
    }

    pub fn list_watch_history(
        &self,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<WatchHistoryEntry>, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let bounded_limit = i64::from(limit.clamp(1, 250));
        let bounded_offset = i64::from(offset);

        let sql = format!(
            "SELECT wh.id, wh.video_id, wh.watched_at, wh.completed, {VIDEO_SELECT_COLUMNS}
             FROM watch_history wh
             INNER JOIN videos v ON v.id = wh.video_id
             ORDER BY wh.watched_at DESC, wh.id DESC
             LIMIT ?1 OFFSET ?2"
        );
        let mut stmt = conn.prepare(&sql)?;
        let raw_entries = stmt
            .query_map(params![bounded_limit, bounded_offset], |row| {
                let hist_id: i64 = row.get(0)?;
                let video_id: String = row.get(1)?;
                let watched_at: i64 = row.get(2)?;
                let completed_int: i64 = row.get(3)?;
                let video = map_video_row_offset(row, 4)?;
                Ok((hist_id, video_id, watched_at, completed_int != 0, video))
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let videos: Vec<VideoRecord> = raw_entries.iter().map(|e| e.4.clone()).collect();
        let enriched = attach_collection_ids(&conn, videos)?;

        Ok(raw_entries
            .into_iter()
            .zip(enriched)
            .map(|((id, video_id, watched_at, completed, _), video)| WatchHistoryEntry {
                id,
                video_id,
                watched_at,
                completed,
                video,
            })
            .collect())
    }

    pub fn clear_watch_history(&self) -> Result<u64, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let deleted = conn.execute("DELETE FROM watch_history", [])?;
        Ok(deleted as u64)
    }

    pub fn get_settings(&self) -> Result<AppSettings, DbError> {
        let conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        read_settings_conn(&conn)
    }

    pub fn update_settings(&self, patch: AppSettingsPatch) -> Result<AppSettings, DbError> {
        let mut conn = self.conn.lock().map_err(|_| DbError::LockPoisoned)?;
        let tx = conn.transaction()?;

        if let Some(cap_mb) = patch.offline_cache_cap_mb {
            let safe_cap = cap_mb.clamp(64, 512 * 1024);
            tx.execute(
                "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![SETTING_OFFLINE_CACHE_CAP_MB, safe_cap.to_string()],
            )?;
        }
        if let Some(auto_advance) = patch.auto_advance {
            tx.execute(
                "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![
                    SETTING_AUTO_ADVANCE,
                    if auto_advance { "true" } else { "false" }
                ],
            )?;
        }
        if let Some(speed) = patch.default_playback_speed {
            let safe_speed = if speed.is_finite() {
                speed.clamp(0.25, 4.0)
            } else {
                1.0
            };
            tx.execute(
                "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![SETTING_DEFAULT_PLAYBACK_SPEED, safe_speed.to_string()],
            )?;
        }
        if let Some(shortcut) = patch.global_shortcut {
            let trimmed = shortcut.trim();
            if !trimmed.is_empty() {
                tx.execute(
                    "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![SETTING_GLOBAL_SHORTCUT, trimmed],
                )?;
            }
        }
        if let Some(auto_detect) = patch.clipboard_auto_detect {
            tx.execute(
                "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![
                    SETTING_CLIPBOARD_AUTO_DETECT,
                    if auto_detect { "true" } else { "false" }
                ],
            )?;
        }

        tx.commit()?;
        read_settings_conn(&conn)
    }
}

pub fn build_fts5_prefix_query(raw: &str) -> Option<String> {
    let mut terms: Vec<String> = Vec::new();
    let mut current = String::new();

    for ch in raw.chars() {
        if ch.is_alphanumeric() || ch == '_' {
            current.push(ch);
        } else if !current.is_empty() {
            terms.push(format!("\"{}\"*", current));
            current.clear();
        }
    }
    if !current.is_empty() {
        terms.push(format!("\"{}\"*", current));
    }

    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

pub fn thumbnail_proxy_url_from_path(path: Option<&str>) -> Option<String> {
    let raw = path?.trim();
    if raw.is_empty() {
        return None;
    }
    let file_name = Path::new(raw).file_name()?.to_str()?;
    if is_valid_thumb_filename(file_name) {
        Some(StreamProxyState::proxy_url_for_thumbnail(file_name))
    } else {
        None
    }
}

fn read_settings_conn(conn: &Connection) -> Result<AppSettings, DbError> {
    let mut settings = AppSettings::default();
    let mut stmt = conn.prepare("SELECT key, value FROM app_settings")?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    for (key, value) in rows {
        match key.as_str() {
            SETTING_OFFLINE_CACHE_CAP_MB => {
                if let Ok(parsed) = value.parse::<u64>() {
                    settings.offline_cache_cap_mb = parsed;
                }
            }
            SETTING_AUTO_ADVANCE => {
                if let Ok(parsed) = value.parse::<bool>() {
                    settings.auto_advance = parsed;
                }
            }
            SETTING_DEFAULT_PLAYBACK_SPEED => {
                if let Ok(parsed) = value.parse::<f64>() {
                    if parsed.is_finite() {
                        settings.default_playback_speed = parsed;
                    }
                }
            }
            SETTING_GLOBAL_SHORTCUT => {
                if !value.trim().is_empty() {
                    settings.global_shortcut = value;
                }
            }
            SETTING_CLIPBOARD_AUTO_DETECT => {
                if let Ok(parsed) = value.parse::<bool>() {
                    settings.clipboard_auto_detect = parsed;
                }
            }
            _ => {}
        }
    }

    Ok(settings)
}

fn fetch_video_by_id_conn(conn: &Connection, video_id: &str) -> Result<Option<VideoRecord>, DbError> {
    let sql = format!("SELECT {VIDEO_SELECT_COLUMNS} FROM videos v WHERE v.id = ?1");
    let record = conn
        .query_row(&sql, params![video_id], map_video_row)
        .optional()?;
    if let Some(mut rec) = record {
        rec.collection_ids = load_collection_ids_for_video(conn, &rec.id)?;
        Ok(Some(rec))
    } else {
        Ok(None)
    }
}

fn load_collection_ids_for_video(conn: &Connection, video_id: &str) -> Result<Vec<String>, DbError> {
    let mut stmt = conn.prepare(
        "SELECT collection_id FROM collection_videos WHERE video_id = ?1 ORDER BY position ASC, added_at ASC",
    )?;
    let ids = stmt
        .query_map(params![video_id], |row| row.get(0))?
        .collect::<Result<Vec<String>, _>>()?;
    Ok(ids)
}

fn dedupe_case_insensitive_collections(conn: &Connection) -> Result<(), DbError> {
    let rows = {
        let mut stmt = conn.prepare(
            "SELECT id, name FROM collections ORDER BY created_at ASC, id ASC",
        )?;
        let items = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        items
    };

    let mut reserved_lower: HashSet<String> =
        rows.iter().map(|(_, name)| name.to_lowercase()).collect();
    let mut kept_lower: HashSet<String> = HashSet::new();

    for (id, name) in rows {
        let lower = name.to_lowercase();
        if kept_lower.insert(lower) {
            continue;
        }
        let mut suffix = 2u32;
        let new_name = loop {
            let candidate = format!("{name} ({suffix})");
            let candidate_lower = candidate.to_lowercase();
            if reserved_lower.insert(candidate_lower.clone()) {
                kept_lower.insert(candidate_lower);
                break candidate;
            }
            suffix += 1;
        };
        conn.execute(
            "UPDATE collections SET name = ?1 WHERE id = ?2",
            params![new_name, id],
        )?;
    }

    Ok(())
}

fn attach_collection_ids(
    conn: &Connection,
    mut videos: Vec<VideoRecord>,
) -> Result<Vec<VideoRecord>, DbError> {
    if videos.is_empty() {
        return Ok(videos);
    }

    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    for chunk in videos.chunks(500) {
        let placeholders = vec!["?"; chunk.len()].join(", ");
        let sql = format!(
            "SELECT video_id, collection_id FROM collection_videos \
             WHERE video_id IN ({placeholders}) \
             ORDER BY position ASC, added_at ASC"
        );
        let args: Vec<Value> = chunk
            .iter()
            .map(|v| Value::Text(v.id.clone()))
            .collect();
        let mut stmt = conn.prepare(&sql)?;
        let pairs = stmt.query_map(rusqlite::params_from_iter(args.iter()), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for pair in pairs {
            let (vid, cid) = pair?;
            map.entry(vid).or_default().push(cid);
        }
    }

    for video in &mut videos {
        if let Some(cids) = map.get(&video.id) {
            video.collection_ids = cids.clone();
        }
    }
    Ok(videos)
}

fn map_video_row(row: &Row<'_>) -> rusqlite::Result<VideoRecord> {
    map_video_row_offset(row, 0)
}

fn map_video_row_offset(row: &Row<'_>, offset: usize) -> rusqlite::Result<VideoRecord> {
    let platform_str: String = row.get(offset + 1)?;
    let platform = Platform::from_str(&platform_str).map_err(|()| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 1,
            rusqlite::types::Type::Text,
            format!("invalid platform value: {platform_str}").into(),
        )
    })?;

    let local_thumbnail_path: Option<String> = row.get(offset + 10)?;
    let local_thumbnail_url = thumbnail_proxy_url_from_path(local_thumbnail_path.as_deref());
    let local_video_path: Option<String> = row.get(offset + 13)?;
    let local_video_bytes_raw: Option<i64> = row.get(offset + 14)?;
    let cached_file_size_bytes = local_video_bytes_raw.and_then(|v| u64::try_from(v).ok());
    let is_cached_offline = local_video_path.is_some();

    Ok(VideoRecord {
        id: row.get(offset)?,
        platform,
        original_url: row.get(offset + 2)?,
        canonical_url: row.get(offset + 3)?,
        platform_video_id: row.get(offset + 4)?,
        title: row.get(offset + 5)?,
        author_name: row.get(offset + 6)?,
        author_handle: row.get(offset + 7)?,
        notes: row.get(offset + 8)?,
        thumbnail_url: row.get(offset + 9)?,
        local_thumbnail_path,
        local_thumbnail_url,
        duration_secs: row.get(offset + 11)?,
        embed_url: row.get(offset + 12)?,
        local_video_path,
        is_cached_offline,
        cached_file_size_bytes,
        last_position_secs: row.get(offset + 15)?,
        watch_count: row.get(offset + 16)?,
        created_at: row.get(offset + 17)?,
        last_watched_at: row.get(offset + 18)?,
        cached_at: row.get(offset + 19)?,
        last_accessed_at: row.get(offset + 20)?,
        collection_ids: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_input(
        id: &str,
        platform: Platform,
        canonical_url: &str,
        title: &str,
        author_name: Option<&str>,
        author_handle: Option<&str>,
    ) -> UpsertVideoInput {
        UpsertVideoInput {
            id: id.to_string(),
            platform,
            original_url: canonical_url.to_string(),
            canonical_url: canonical_url.to_string(),
            platform_video_id: format!("vid_{id}"),
            title: title.to_string(),
            author_name: author_name.map(|s| s.to_string()),
            author_handle: author_handle.map(|s| s.to_string()),
            thumbnail_url: Some("https://cdn.example.com/thumb.jpg".to_string()),
            local_thumbnail_path: None,
            duration_secs: Some(32.5),
            embed_url: format!("https://embed.example.com/{id}"),
            created_at: 1_700_000_000,
        }
    }

    #[test]
    fn db_initializes_wal_foreign_keys_and_migrations() {
        let temp_dir = std::env::temp_dir().join(format!("hermit_db_test_{}", Uuid::new_v4()));
        let db_path = temp_dir.join("hermit_eyes.db");

        {
            let db = Database::open(&db_path).expect("open file-backed sqlite db");
            let conn = db.conn.lock().unwrap();
            let journal_mode: String = conn
                .query_row("PRAGMA journal_mode", [], |row| row.get(0))
                .unwrap();
            let foreign_keys: i64 = conn
                .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
                .unwrap();
            let migration_version: i64 = conn
                .query_row(
                    "SELECT MAX(version) FROM schema_migrations",
                    [],
                    |row| row.get(0),
                )
                .unwrap();

            assert_eq!(journal_mode.to_ascii_lowercase(), "wal");
            assert_eq!(foreign_keys, 1);
            assert_eq!(migration_version, 2);
        }

        // Reopen to verify idempotent migrations.
        let db_reopened = Database::open(&db_path).expect("reopen file-backed sqlite db");
        assert!(db_reopened.verify_fts5_available().unwrap());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn fts5_module_is_compiled_and_operational() {
        let db = Database::open_in_memory().unwrap();
        assert!(db.verify_fts5_available().unwrap());

        db.upsert_resolved_video(&sample_input(
            "v1",
            Platform::TikTok,
            "https://www.tiktok.com/@starlight/video/12345",
            "Midnight Synthwave Drive",
            Some("Starlight Audio"),
            Some("@starlight"),
        ))
        .unwrap();

        let results = db
            .search_videos_fts("synth*", None, None, false, 20, 0)
            .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, "v1");
    }

    #[test]
    fn videos_crud_and_canonical_upsert() {
        let db = Database::open_in_memory().unwrap();
        let created = db
            .upsert_resolved_video(&sample_input(
                "v1",
                Platform::Instagram,
                "https://www.instagram.com/reel/AbCd123/",
                "First Title",
                Some("Creator One"),
                Some("@creator_one"),
            ))
            .unwrap();
        assert_eq!(created.id, "v1");
        assert_eq!(created.title, "First Title");

        db.update_video_notes("v1", "save for later edit").unwrap();
        db.update_video_progress_at("v1", 14.5, false, 1_700_000_100)
            .unwrap();

        // Upserting the same canonical URL with a different candidate ID preserves id, notes, and progress.
        let mut second = sample_input(
            "v2_ignored",
            Platform::Instagram,
            "https://www.instagram.com/reel/AbCd123/",
            "Updated Title",
            Some("Creator One Renamed"),
            Some("@creator_one"),
        );
        second.original_url = "https://www.instagram.com/share/reel/xyz/".to_string();
        let upserted = db.upsert_resolved_video(&second).unwrap();

        assert_eq!(upserted.id, "v1");
        assert_eq!(upserted.title, "Updated Title");
        assert_eq!(upserted.notes, "save for later edit");
        assert!((upserted.last_position_secs - 14.5).abs() < 0.001);
        assert_eq!(upserted.watch_count, 1);

        let all = db.list_videos(None, None, 50, 0).unwrap();
        assert_eq!(all.len(), 1);

        let deleted = db.delete_video("v1").unwrap();
        assert!(deleted.is_some());
        assert!(db.get_video("v1").unwrap().is_none());
    }

    #[test]
    fn fts5_prefix_search_and_trigger_sync() {
        let db = Database::open_in_memory().unwrap();
        db.upsert_resolved_video(&sample_input(
            "v1",
            Platform::TikTok,
            "https://www.tiktok.com/@cosmic/video/111",
            "Neon Arcade Drift",
            Some("Elena Vance"),
            Some("@elena_neon"),
        ))
        .unwrap();
        db.upsert_resolved_video(&sample_input(
            "v2",
            Platform::YouTubeShorts,
            "https://www.youtube.com/shorts/abc12345678",
            "Espresso Extraction Guide",
            Some("Roast Lab"),
            Some("@roastlab"),
        ))
        .unwrap();
        db.update_video_notes("v2", "dialed in cybergrind soundtrack")
            .unwrap();

        // Match title prefix, author handle prefix, and notes prefix.
        assert_eq!(
            db.search_videos_fts("arc*", None, None, false, 20, 0)
                .unwrap()[0]
                .id,
            "v1"
        );
        assert_eq!(
            db.search_videos_fts("@elena", None, None, false, 20, 0)
                .unwrap()[0]
                .id,
            "v1"
        );
        assert_eq!(
            db.search_videos_fts("cyber", None, None, false, 20, 0)
                .unwrap()[0]
                .id,
            "v2"
        );
        assert_eq!(
            db.search_videos_fts("youtube", Some(Platform::YouTubeShorts), None, false, 20, 0)
                .unwrap()
                .len(),
            1
        );

        // Ensure reserved keywords/punctuation do not fail FTS5 MATCH parsing.
        assert!(build_fts5_prefix_query("AND OR NOT : - \"test\"").is_some());
        let keyword_res = db
            .search_videos_fts("AND neon", None, None, false, 20, 0)
            .unwrap();
        assert!(keyword_res.is_empty());

        // Update notes and verify old term is removed and new term is indexed via UPDATE trigger.
        db.update_video_notes("v2", "clean pour over recipe")
            .unwrap();
        assert!(db
            .search_videos_fts("cyber*", None, None, false, 20, 0)
            .unwrap()
            .is_empty());
        assert_eq!(
            db.search_videos_fts("pour", None, None, false, 20, 0)
                .unwrap()[0]
                .id,
            "v2"
        );

        // Delete video and verify DELETE trigger clears FTS index cleanly.
        db.delete_video("v1").unwrap();
        assert!(db
            .search_videos_fts("arcade*", None, None, false, 20, 0)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn collections_crud_membership_and_cascade() {
        let db = Database::open_in_memory().unwrap();
        db.upsert_resolved_video(&sample_input(
            "v1",
            Platform::TikTok,
            "https://www.tiktok.com/@a/video/1",
            "Clip One",
            None,
            None,
        ))
        .unwrap();
        db.upsert_resolved_video(&sample_input(
            "v2",
            Platform::Instagram,
            "https://www.instagram.com/reel/2/",
            "Clip Two",
            None,
            None,
        ))
        .unwrap();

        let favs = db
            .create_collection("Favorites", Some("#EC4899"), Some("star"))
            .unwrap();
        let edits = db.create_collection("Edits", None, None).unwrap();

        db.set_video_collections("v1", &[favs.id.clone(), edits.id.clone()])
            .unwrap();
        db.set_video_collections("v2", std::slice::from_ref(&favs.id))
            .unwrap();

        let summaries = db.list_collections().unwrap();
        assert_eq!(summaries.len(), 2);
        let fav_summary = summaries.iter().find(|c| c.id == favs.id).unwrap();
        assert_eq!(fav_summary.video_count, 2);

        let filtered = db
            .list_videos(
                Some(VideoListFilter {
                    collection_id: Some(edits.id.clone()),
                    ..Default::default()
                }),
                None,
                50,
                0,
            )
            .unwrap();
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, "v1");

        let renamed = db
            .rename_collection(&edits.id, "Motion Edits", Some("#A855F7"), None)
            .unwrap();
        assert_eq!(renamed.name, "Motion Edits");
        assert_eq!(renamed.accent_color, "#A855F7");

        // Deleting a collection cascades to collection_videos while keeping videos intact.
        assert!(db.delete_collection(&edits.id).unwrap());
        assert_eq!(db.get_video("v1").unwrap().unwrap().collection_ids, vec![favs.id.clone()]);

        // Deleting a video cascades to collection_videos as well.
        db.delete_video("v1").unwrap();
        let after_video_del = db.list_collections().unwrap();
        assert_eq!(after_video_del[0].video_count, 1);
    }

    #[test]
    fn watch_history_and_progress_tracking() {
        let db = Database::open_in_memory().unwrap();
        db.upsert_resolved_video(&sample_input(
            "v1",
            Platform::TikTok,
            "https://www.tiktok.com/@a/video/10",
            "First Clip",
            None,
            None,
        ))
        .unwrap();
        db.upsert_resolved_video(&sample_input(
            "v2",
            Platform::FacebookReels,
            "https://www.facebook.com/reel/20",
            "Second Clip",
            None,
            None,
        ))
        .unwrap();

        // Coalesced updates within 60 seconds should increment watch_count once.
        db.update_video_progress_at("v1", 5.0, false, 1_700_000_000)
            .unwrap();
        let v1_after = db
            .update_video_progress_at("v1", 12.0, true, 1_700_000_020)
            .unwrap();
        assert_eq!(v1_after.watch_count, 1);
        assert!((v1_after.last_position_secs - 12.0).abs() < 0.001);

        // Watching a different video and coming back within 30 minutes deduplicates the history row.
        db.update_video_progress_at("v2", 8.0, false, 1_700_000_030)
            .unwrap();
        let v1_within_window = db
            .update_video_progress_at("v1", 2.0, false, 1_700_000_120)
            .unwrap();
        assert_eq!(v1_within_window.watch_count, 1);
        let history_deduped = db.list_watch_history(20, 0).unwrap();
        assert_eq!(history_deduped.len(), 2);
        assert_eq!(history_deduped[0].video_id, "v1");
        assert!(history_deduped[0].completed);
        assert_eq!(history_deduped[1].video_id, "v2");

        // Watching a third video and returning after 30 minutes creates a new history entry.
        db.update_video_progress_at("v2", 10.0, true, 1_700_002_000)
            .unwrap();
        let v1_after_window = db
            .update_video_progress_at("v1", 4.0, false, 1_700_002_100)
            .unwrap();
        assert_eq!(v1_after_window.watch_count, 2);

        let history = db.list_watch_history(20, 0).unwrap();
        assert_eq!(history.len(), 4);
        assert_eq!(history[0].video_id, "v1");
        assert_eq!(history[1].video_id, "v2");
        assert_eq!(history[2].video_id, "v1");
        assert_eq!(history[3].video_id, "v2");

        assert_eq!(db.clear_watch_history().unwrap(), 4);
        assert!(db.list_watch_history(20, 0).unwrap().is_empty());
    }

    #[test]
    fn videos_duplicate_upsert_reports_already_existed() {
        let db = Database::open_in_memory().unwrap();
        let first = db
            .upsert_resolved_video_with_status(&sample_input(
                "v1",
                Platform::Instagram,
                "https://www.instagram.com/reel/Dup123/",
                "Original Clip",
                None,
                None,
            ))
            .unwrap();
        assert!(!first.already_existed);

        let second = db
            .upsert_resolved_video_with_status(&sample_input(
                "v2",
                Platform::Instagram,
                "https://www.instagram.com/reel/Dup123/",
                "Original Clip",
                None,
                None,
            ))
            .unwrap();
        assert!(second.already_existed);
        assert_eq!(second.record.id, "v1");
        assert_eq!(db.list_videos(None, None, 20, 0).unwrap().len(), 1);
    }

    #[test]
    fn app_settings_defaults_and_patch_updates() {
        let db = Database::open_in_memory().unwrap();
        let defaults = db.get_settings().unwrap();
        assert_eq!(defaults.offline_cache_cap_mb, 1024);
        assert!(defaults.auto_advance);
        assert!((defaults.default_playback_speed - 1.0).abs() < 0.001);
        assert_eq!(defaults.global_shortcut, "Ctrl+Shift+H");
        assert!(defaults.clipboard_auto_detect);

        let updated = db
            .update_settings(AppSettingsPatch {
                offline_cache_cap_mb: Some(2048),
                auto_advance: Some(false),
                default_playback_speed: Some(1.5),
                global_shortcut: Some("Ctrl+Alt+H".to_string()),
                clipboard_auto_detect: Some(false),
            })
            .unwrap();

        assert_eq!(updated.offline_cache_cap_mb, 2048);
        assert!(!updated.auto_advance);
        assert!((updated.default_playback_speed - 1.5).abs() < 0.001);
        assert_eq!(updated.global_shortcut, "Ctrl+Alt+H");
        assert!(!updated.clipboard_auto_detect);
    }

    #[test]
    fn fts_search_filters_by_collection_and_paginates_with_offset() {
        let db = Database::open_in_memory().unwrap();
        let col_a = db.create_collection("Alpha", None, None).unwrap();
        let col_b = db.create_collection("Beta", None, None).unwrap();

        for idx in 1..=4 {
            let id = format!("v{idx}");
            let mut input = sample_input(
                &id,
                Platform::TikTok,
                &format!("https://www.tiktok.com/@c/video/{idx}"),
                &format!("Synthwave Mix {idx}"),
                Some("Artist"),
                Some("@artist"),
            );
            input.created_at = 1_700_000_000 + idx;
            db.upsert_resolved_video(&input).unwrap();
        }

        db.set_video_collections("v1", std::slice::from_ref(&col_a.id))
            .unwrap();
        db.set_video_collections("v2", std::slice::from_ref(&col_a.id))
            .unwrap();
        db.set_video_collections("v3", std::slice::from_ref(&col_a.id))
            .unwrap();
        db.set_video_collections("v4", std::slice::from_ref(&col_b.id))
            .unwrap();

        let page1 = db
            .search_videos_fts("synthwave", None, Some(&col_a.id), false, 2, 0)
            .unwrap();
        let page2 = db
            .search_videos_fts("synthwave", None, Some(&col_a.id), false, 2, 2)
            .unwrap();
        assert_eq!(page1.len(), 2);
        assert_eq!(page2.len(), 1);
        assert!(page1.iter().all(|v| v.collection_ids.contains(&col_a.id)));
        assert!(page2.iter().all(|v| v.collection_ids.contains(&col_a.id)));
        assert!(!page1.iter().chain(page2.iter()).any(|v| v.id == "v4"));

        let mut seen: std::collections::HashSet<String> = page1.into_iter().map(|v| v.id).collect();
        seen.extend(page2.into_iter().map(|v| v.id));
        assert_eq!(seen.len(), 3);

        // Punctuation-only query falls back to list_videos while honoring collection_id + offset.
        let fallback_page1 = db
            .search_videos_fts("!!!", None, Some(&col_a.id), false, 2, 0)
            .unwrap();
        let fallback_page2 = db
            .search_videos_fts("!!!", None, Some(&col_a.id), false, 2, 2)
            .unwrap();
        assert_eq!(fallback_page1.len(), 2);
        assert_eq!(fallback_page2.len(), 1);
        assert!(fallback_page1
            .iter()
            .chain(fallback_page2.iter())
            .all(|v| v.id != "v4"));
    }

    #[test]
    fn collections_reject_case_insensitive_duplicate_names() {
        let db = Database::open_in_memory().unwrap();
        db.create_collection("Favorites", None, None).unwrap();

        let dup = db.create_collection("favorites", None, None);
        assert!(dup.is_err(), "expected case-insensitive duplicate to fail");

        let other = db.create_collection("Saved", None, None).unwrap();
        let rename_dup = db.rename_collection(&other.id, "FAVORITES", None, None);
        assert!(
            rename_dup.is_err(),
            "expected case-insensitive rename duplicate to fail"
        );
    }

    #[test]
    fn migration_v2_dedupes_existing_case_insensitive_collection_names() {
        let temp_dir = std::env::temp_dir().join(format!("hermit_mig_v2_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let db_path = temp_dir.join("hermit_eyes.db");

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(MIGRATION_V1).unwrap();
            conn.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations (
                    version INTEGER PRIMARY KEY,
                    applied_at INTEGER NOT NULL
                )",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (1, 1700000000)",
                [],
            )
            .unwrap();
            // Drop index if schema v1 already created it so we can simulate a legacy v1 DB.
            conn.execute("DROP INDEX IF EXISTS idx_collections_name_nocase", [])
                .unwrap();
            conn.execute(
                "INSERT INTO collections (id, name, accent_color, icon, created_at) VALUES
                 ('c1', 'Favorites', '#2F91EB', NULL, 100),
                 ('c2', 'favorites', '#2F91EB', NULL, 200),
                 ('c3', 'Favorites (2)', '#2F91EB', NULL, 300)",
                [],
            )
            .unwrap();
        }

        let db = Database::open(&db_path).expect("migration v2 should succeed on case duplicates");
        let cols = db.list_collections().unwrap();
        assert_eq!(cols.len(), 3);
        let names: Vec<String> = cols.iter().map(|c| c.name.clone()).collect();
        assert_eq!(names, vec!["Favorites", "favorites (3)", "Favorites (2)"]);
        assert!(db.create_collection("FAVORITES", None, None).is_err());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn watch_count_does_not_inflate_when_alternating_videos_within_dedup_window() {
        let db = Database::open_in_memory().unwrap();
        db.upsert_resolved_video(&sample_input(
            "v1",
            Platform::TikTok,
            "https://www.tiktok.com/@a/video/101",
            "Clip One",
            None,
            None,
        ))
        .unwrap();
        db.upsert_resolved_video(&sample_input(
            "v2",
            Platform::TikTok,
            "https://www.tiktok.com/@a/video/102",
            "Clip Two",
            None,
            None,
        ))
        .unwrap();

        // Start watching v1 and v2.
        let v1 = db
            .update_video_progress_at("v1", 2.0, false, 1_700_000_000)
            .unwrap();
        assert_eq!(v1.watch_count, 1);
        let v2 = db
            .update_video_progress_at("v2", 2.0, false, 1_700_000_010)
            .unwrap();
        assert_eq!(v2.watch_count, 1);

        // Rapidly alternate back and forth inside the 30-min dedup window.
        let v1 = db
            .update_video_progress_at("v1", 4.0, false, 1_700_000_020)
            .unwrap();
        assert_eq!(v1.watch_count, 1);
        let v2 = db
            .update_video_progress_at("v2", 5.0, false, 1_700_000_030)
            .unwrap();
        assert_eq!(v2.watch_count, 1);
        let v1 = db
            .update_video_progress_at("v1", 6.0, false, 1_700_000_120)
            .unwrap();
        assert_eq!(v1.watch_count, 1);

        // Transitioning v1's existing row to completed increments once, and repeat completed pings do not.
        let v1_done = db
            .update_video_progress_at("v1", 32.0, true, 1_700_000_200)
            .unwrap();
        assert_eq!(v1_done.watch_count, 2);
        db.update_video_progress_at("v2", 6.0, false, 1_700_000_210)
            .unwrap();
        let v1_done_again = db
            .update_video_progress_at("v1", 32.0, true, 1_700_000_220)
            .unwrap();
        assert_eq!(v1_done_again.watch_count, 2);

        // After the 30-min window, a new history row is inserted and watch_count increments.
        let v1_new_session = db
            .update_video_progress_at("v1", 1.0, false, 1_700_002_200)
            .unwrap();
        assert_eq!(v1_new_session.watch_count, 3);
    }

    #[test]
    fn delete_video_is_transactional_and_returns_deleted_record() {
        let db = Database::open_in_memory().unwrap();
        let col = db.create_collection("Archive", None, None).unwrap();
        db.upsert_resolved_video(&sample_input(
            "v1",
            Platform::Instagram,
            "https://www.instagram.com/reel/DelTx1/",
            "To Delete",
            Some("Author"),
            Some("@author"),
        ))
        .unwrap();
        db.set_video_collections("v1", std::slice::from_ref(&col.id))
            .unwrap();
        db.update_video_progress_at("v1", 10.0, true, 1_700_000_000)
            .unwrap();

        let deleted = db.delete_video("v1").unwrap().expect("should return record");
        assert_eq!(deleted.id, "v1");
        assert_eq!(deleted.title, "To Delete");
        assert_eq!(deleted.collection_ids, vec![col.id]);
        assert!(db.get_video("v1").unwrap().is_none());
        assert!(db.list_watch_history(10, 0).unwrap().is_empty());
        assert_eq!(db.list_collections().unwrap()[0].video_count, 0);

        // Deleting a non-existent ID returns None cleanly.
        assert!(db.delete_video("v1").unwrap().is_none());
    }

    #[test]
    fn attach_collection_ids_only_returns_ids_for_requested_page() {
        let db = Database::open_in_memory().unwrap();
        let c1 = db.create_collection("C1", None, None).unwrap();
        let c2 = db.create_collection("C2", None, None).unwrap();
        let c3 = db.create_collection("C3", None, None).unwrap();

        let v1 = db
            .upsert_resolved_video(&sample_input(
                "v1",
                Platform::TikTok,
                "https://www.tiktok.com/@p/video/1",
                "One",
                None,
                None,
            ))
            .unwrap();
        let v2 = db
            .upsert_resolved_video(&sample_input(
                "v2",
                Platform::TikTok,
                "https://www.tiktok.com/@p/video/2",
                "Two",
                None,
                None,
            ))
            .unwrap();
        let v3 = db
            .upsert_resolved_video(&sample_input(
                "v3",
                Platform::TikTok,
                "https://www.tiktok.com/@p/video/3",
                "Three",
                None,
                None,
            ))
            .unwrap();

        db.set_video_collections("v1", &[c1.id.clone(), c2.id.clone()])
            .unwrap();
        db.set_video_collections("v2", std::slice::from_ref(&c3.id))
            .unwrap();

        let conn = db.conn.lock().unwrap();
        let empty = attach_collection_ids(&conn, Vec::new()).unwrap();
        assert!(empty.is_empty());

        let page = attach_collection_ids(&conn, vec![v1, v3]).unwrap();
        assert_eq!(page.len(), 2);
        assert_eq!(page[0].collection_ids, vec![c1.id, c2.id]);
        assert!(page[1].collection_ids.is_empty());

        let other_page = attach_collection_ids(&conn, vec![v2]).unwrap();
        assert_eq!(other_page[0].collection_ids, vec![c3.id]);
    }

    #[test]
    fn list_referenced_paths_returns_video_and_thumbnail_paths() {
        let db = Database::open_in_memory().unwrap();
        let mut v1 = sample_input(
            "v1",
            Platform::TikTok,
            "https://www.tiktok.com/@r/video/1",
            "Cached Both",
            None,
            None,
        );
        v1.local_thumbnail_path = Some("/app/thumbs/t1.jpg".to_string());
        db.upsert_resolved_video(&v1).unwrap();
        db.set_video_offline_cache("v1", "/app/videos/v1.mp4", 1024, 1_700_000_010)
            .unwrap();

        let mut v2 = sample_input(
            "v2",
            Platform::Instagram,
            "https://www.instagram.com/reel/r2/",
            "Thumb Only",
            None,
            None,
        );
        v2.local_thumbnail_path = Some("/app/thumbs/t2.png".to_string());
        db.upsert_resolved_video(&v2).unwrap();

        db.upsert_resolved_video(&sample_input(
            "v3",
            Platform::YouTubeShorts,
            "https://www.youtube.com/shorts/r3",
            "No Local Files",
            None,
            None,
        ))
        .unwrap();

        let (videos, thumbs) = db.list_referenced_paths().unwrap();
        assert_eq!(videos.len(), 1);
        assert!(videos.contains("/app/videos/v1.mp4"));
        assert_eq!(thumbs.len(), 2);
        assert!(thumbs.contains("/app/thumbs/t1.jpg"));
        assert!(thumbs.contains("/app/thumbs/t2.png"));
    }
}
