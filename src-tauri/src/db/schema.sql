-- Hermit Eyes SQLite + FTS5 Schema (Migration v1)

CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL,
    original_url TEXT NOT NULL,
    canonical_url TEXT UNIQUE NOT NULL,
    platform_video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    author_name TEXT,
    author_handle TEXT,
    notes TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT,
    local_thumbnail_path TEXT,
    duration_secs REAL,
    embed_url TEXT NOT NULL,
    local_video_path TEXT,
    local_video_bytes INTEGER,
    cached_at INTEGER,
    last_accessed_at INTEGER,
    last_position_secs REAL NOT NULL DEFAULT 0,
    watch_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_watched_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_videos_platform ON videos(platform);
CREATE INDEX IF NOT EXISTS idx_videos_created_at ON videos(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_last_watched_at ON videos(last_watched_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_cached_path ON videos(local_video_path)
    WHERE local_video_path IS NOT NULL;

CREATE VIRTUAL TABLE IF NOT EXISTS videos_fts USING fts5(
    title,
    author_name,
    author_handle,
    notes,
    platform,
    content='videos',
    content_rowid='rowid',
    tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS videos_ai AFTER INSERT ON videos BEGIN
    INSERT INTO videos_fts(rowid, title, author_name, author_handle, notes, platform)
    VALUES (
        new.rowid,
        new.title,
        COALESCE(new.author_name, ''),
        COALESCE(new.author_handle, ''),
        COALESCE(new.notes, ''),
        new.platform
    );
END;

CREATE TRIGGER IF NOT EXISTS videos_ad AFTER DELETE ON videos BEGIN
    INSERT INTO videos_fts(videos_fts, rowid, title, author_name, author_handle, notes, platform)
    VALUES (
        'delete',
        old.rowid,
        old.title,
        COALESCE(old.author_name, ''),
        COALESCE(old.author_handle, ''),
        COALESCE(old.notes, ''),
        old.platform
    );
END;

CREATE TRIGGER IF NOT EXISTS videos_au AFTER UPDATE OF title, author_name, author_handle, notes, platform ON videos BEGIN
    INSERT INTO videos_fts(videos_fts, rowid, title, author_name, author_handle, notes, platform)
    VALUES (
        'delete',
        old.rowid,
        old.title,
        COALESCE(old.author_name, ''),
        COALESCE(old.author_handle, ''),
        COALESCE(old.notes, ''),
        old.platform
    );
    INSERT INTO videos_fts(rowid, title, author_name, author_handle, notes, platform)
    VALUES (
        new.rowid,
        new.title,
        COALESCE(new.author_name, ''),
        COALESCE(new.author_handle, ''),
        COALESCE(new.notes, ''),
        new.platform
    );
END;

CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    accent_color TEXT NOT NULL DEFAULT '#2F91EB',
    icon TEXT,
    created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_name_nocase ON collections(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS collection_videos (
    collection_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (collection_id, video_id),
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_collection_videos_video ON collection_videos(video_id);

CREATE TABLE IF NOT EXISTS watch_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL,
    watched_at INTEGER NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_watch_history_watched_at ON watch_history(watched_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_watch_history_video ON watch_history(video_id);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
