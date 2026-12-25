# Hermit Eyes Under-the-Hood Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate every security, OOM/DoS, memory-leak, concurrency, data-loss, lifecycle-bug, async-race, and test-coverage gap identified in the Hermit Eyes production-readiness audit before starting the UI/UX polish pass.

**Architecture:** Harden the Rust backend first (`net.rs` SSRF/bounded HTTP layer, `bounded_map.rs` LRU/TTL caches, `proxy.rs` CSP/CORS/range safety, `models.rs` structured `ApiError`, `cache/mod.rs` atomic & coordinated LRU cache, `db/mod.rs` transactional/scoped SQLite + `spawn_blocking`, Android `share-receiver` warm-start buffering), then establish the frontend test/lint harness (Vitest + RTL + ESLint) and fix all frontend lifecycle, intake, store, and `VerticalFeedPlayer` architecture bugs.

**Tech Stack:** Tauri v2, Rust 2021 (`reqwest` 0.12 rustls, `rusqlite` 0.32 bundled + FTS5, `tokio`), Kotlin (Android plugin), React 19, TypeScript 5.8, Zustand 5, Vitest, Testing Library, ESLint 9 (`eslint-plugin-react-hooks`).

**Spec:** [production_audit_report.md](file:///C:/Users/trevo/.gemini/antigravity/brain/fc624d9e-77e4-4de9-b3cb-8cb0ee6d4b9e/production_audit_report.md) (baseline HEAD `b142b9b50e26b18301357a7465d8d7f5d206cbf3`). Follow-on plan: `docs/superpowers/plans/2026-12-24-ui-ux-production-polish.md`.

## Global Constraints

- **No new Rust crates** unless strictly required (`SafeDnsResolver`, `BoundedTtlMap`, `read_body_limited`, and `ApiError` use std/existing dependencies only; Windows `MoveFileExW` can be avoided by calling `tokio::fs::rename` directly without pre-deleting `dest` on Unix, or via existing `windows-sys` if already present—check `Cargo.lock` before adding anything).
- **Windows shell rule:** On Windows PowerShell, invoke `npx.cmd` (not `npx.ps1`), and chain steps with `;` checking `$LASTEXITCODE`.
- **Keep existing IPC command names** compatible while upgrading error returns to structured `ApiError { code, message }` and adding optional `collection_id` / `offset` args to `search_videos_fts`.
- **Preserve all 38 passing Rust unit tests** (`1 ignored` live internet test) and clean `cargo clippy --all-targets -- -D warnings`.
- **No secrets or keystores** may ever be logged or returned in IPC/HTTP error bodies.
- **Keep `AppView` unchanged** in this plan (`"feed" | "library" | "collections" | "history" | "settings"`); separating `"home"` from `"feed"` belongs to Plan 2.
- **Every task ends green** (`cargo test` / `cargo clippy` or `npm run lint` / `npm run test` / `npx.cmd tsc --noEmit`) with its own commit.

## Review Focus

- **IPv4-mapped IPv6 and CGNAT/link-local SSRF bypasses** (`http://[::ffff:127.0.0.1]/`, `http://100.64.0.1/`, `http://169.254.169.254/`): `net::is_disallowed_ip` and `validate_url_syntax` must reject all of them—pinned in Task 1 tests.
- **Chunked/HTTP-2 responses without `Content-Length` or `Suffix` range headers hitting `hermitstream`:** must never allocate unbounded RAM—pinned in Task 1 (`read_body_limited`) and Task 2 (`serve_remote_stream` / `clamp_suffix_range`).
- **Windows/Unix failed offline replacement when a cached `.mp4` already exists:** must preserve the previous valid file rather than deleting it before rename—pinned in Task 4 (`atomic_replace_preserves_existing_file_on_missing_part`).
- **React 19 `StrictMode` double-mount draining cold-start Android share intents / deep links and dropping them:** first disposed coordinator must bail before `get_pending_shares` or `markColdLinkConsumed`—pinned in Task 8 (`intake.test.ts`).
- **Playing video's 5-second progress save tearing down the wake lock or resetting `CollectionPickerModal` checkboxes:** progress tick clones `activeMedia`/`videos` and must neither call `setPlaybackWakeLock(false)` nor wipe unsaved toggles—pinned in Task 9 (`useAppStore.test.ts` + modal test) and Task 10 (`usePlaybackWakeLock.test.ts`).

---

### Task 1: SSRF-Safe HTTP Client, Bounded Body Reader & Resolver Hardening

**Files:**
- Create: `src-tauri/src/net.rs`
- Modify: `src-tauri/src/lib.rs` (add `pub mod net;`)
- Modify: `src-tauri/src/resolver/url_utils.rs`
- Modify: `src-tauri/src/resolver/tiktok.rs`
- Modify: `src-tauri/src/resolver/instagram.rs`
- Modify: `src-tauri/src/resolver/youtube.rs`
- Modify: `src-tauri/src/resolver/facebook.rs`
- Modify: `src-tauri/src/resolver/captions.rs`

**Interfaces:**
- Produces (`crate::net`):
  - `pub const MAX_HTML_BYTES: usize = 5 * 1024 * 1024;`
  - `pub const MAX_JSON_BYTES: usize = 2 * 1024 * 1024;`
  - `pub const MAX_CAPTION_BYTES: usize = 2 * 1024 * 1024;`
  - `pub const MAX_THUMB_BYTES: usize = 5 * 1024 * 1024;`
  - `pub fn is_disallowed_ip(ip: std::net::IpAddr) -> bool`
  - `pub fn validate_url_syntax(raw: &str) -> Result<url::Url, String>`
  - `pub async fn validate_external_url(raw: &str) -> Result<url::Url, String>`
  - `pub fn build_safe_client(connect_timeout: Duration, timeout: Duration, cookie_jar: Option<Arc<Jar>>, redirect_trail: Option<Arc<Mutex<Vec<String>>>>, max_redirects: usize) -> Result<reqwest::Client, reqwest::Error>`
  - `pub async fn read_body_limited(response: reqwest::Response, max_bytes: usize) -> Result<Vec<u8>, String>`
  - `pub async fn read_text_limited(response: reqwest::Response, max_bytes: usize) -> Result<String, String>`
  - `pub fn should_strip_sensitive_headers(from: &url::Url, to: &url::Url) -> bool`

- [ ] **Step 1: Write failing unit tests in `src-tauri/src/net.rs` and `src-tauri/src/resolver/captions.rs`**

Add tests covering:
- `is_disallowed_ip` returns `true` for `127.0.0.1`, `10.0.0.1`, `172.16.0.1`, `192.168.1.1`, `169.254.169.254`, `100.64.0.1`, `0.0.0.0`, `224.0.0.1`, `::1`, `fe80::1`, `fc00::1`, `::ffff:127.0.0.1`, `::ffff:169.254.169.254`, and `false` for `93.184.216.34` and `2606:2800:220:1:248:1893:25c8:1946`.
- `validate_url_syntax` rejects `file:///etc/passwd`, `javascript:alert(1)`, `http://localhost:8080/`, `http://127.0.0.1/a`, `http://[::ffff:127.0.0.1]/a`, `https://user:pass@example.com/`, and accepts `https://www.youtube.com/shorts/abc`.
- `should_strip_sensitive_headers` returns `true` when host or scheme changes, `false` for same scheme+host.
- `read_body_limited` fails with `"exceeded maximum"` when a local `tokio::net::TcpListener` returns more bytes than `max_bytes` (including chunked response without `Content-Length`), and succeeds when within limit.
- `strip_markup_tags` in `captions.rs` preserves literal text after an unclosed `<` (e.g., `"ratio < 2x speed"` stays `"ratio < 2x speed"`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `Push-Location src-tauri; cargo test net::tests; cargo test captions::tests; Pop-Location`
Expected: FAIL (`net` module not found; `strip_markup_tags` drops text after `<`).

- [ ] **Step 3: Implement `src-tauri/src/net.rs` and wire into `lib.rs` and `resolver/*`**

- In `net.rs`: implement `SafeDnsResolver` (`reqwest::dns::Resolve`) resolving via `tokio::net::lookup_host` and filtering/failing if any resolved IP satisfies `is_disallowed_ip`; build clients with `Policy::custom` rejecting non-`http`/`https` schemes, literal disallowed IPs, and `attempt.previous().len() >= max_redirects`, recording `redirect_trail` when provided. Implement `read_body_limited` by consuming `response.chunk().await` until exhausted or `buf.len() > max_bytes`.
- In `resolver/url_utils.rs`: route `build_http_client` through `crate::net::build_safe_client`; add `resolve_redirect_location_only` (uses `HEAD` with fallback `GET` dropping body without reading it) for short-link expansion in `youtube.rs:106-114` and `instagram.rs:45-53`; replace `follow_redirects_with_body`'s `response.text().await` with `read_text_limited(..., MAX_HTML_BYTES)`; convert static `Regex::new` to `std::sync::LazyLock<Regex>`; decode JSON strings in `unescape_json_url` via `serde_json::from_str::<String>` when valid before fallback replacements.
- In `resolver/{tiktok,instagram,youtube,facebook}.rs`: replace all `.text().await` / `.json().await` with `read_text_limited` (`MAX_HTML_BYTES` / `MAX_JSON_BYTES`) + `serde_json::from_str`; validate all extracted `direct_stream.url`, `og.video`, `thumbnail_url`, and subtitle URLs with `net::validate_url_syntax` (replacing `starts_with("http")` checks); convert static `Regex::new` calls to `LazyLock<Regex>`; remove duplicate `video_subtitles_uri` branch in `instagram.rs:453-466`; parse `Html::parse_document` once per HTML response in `instagram.rs`.
- In `resolver/captions.rs`: use `read_text_limited(..., MAX_CAPTION_BYTES)`, convert regexes (including `extract_xml_attr_f64`) to `LazyLock<Regex>`, and fix `strip_markup_tags` so an unclosed `<` is emitted literally instead of truncating the rest of the cue.

- [ ] **Step 4: Run tests and clippy**

Run: `Push-Location src-tauri; cargo test; cargo clippy --all-targets -- -D warnings; Pop-Location`
Expected: PASS (all existing + new tests green, 0 clippy warnings).

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/net.rs src-tauri/src/lib.rs src-tauri/src/resolver/
git commit -m "fix(security): add SSRF-safe HTTP client, bounded readers, and resolver LazyLock regexes"
```

---

### Task 2: Bounded TTL Map, `hermitstream` Proxy Hardening & Tauri CSP

**Files:**
- Create: `src-tauri/src/bounded_map.rs`
- Modify: `src-tauri/src/lib.rs` (add `pub mod bounded_map;`)
- Modify: `src-tauri/src/proxy.rs`
- Modify: `src-tauri/tauri.conf.json`

**Interfaces:**
- Produces (`crate::bounded_map`):
  - `pub struct BoundedTtlMap<K, V>` with:
    - `pub fn new(max_entries: usize, ttl: Duration) -> Self`
    - `pub fn insert(&mut self, key: K, value: V)`
    - `pub fn get(&mut self, key: &K) -> Option<&V>` (returns `None` and removes if expired; refreshes LRU order)
    - `pub fn get_cloned(&mut self, key: &K) -> Option<V> where V: Clone`
    - `pub fn remove(&mut self, key: &K) -> Option<V>`
    - `pub fn retain<F: FnMut(&K, &mut V) -> bool>(&mut self, f: F)`
    - `pub fn purge_expired(&mut self)`
    - `pub fn len(&self) -> usize`
    - `pub fn is_empty(&self) -> bool`
- Produces (`crate::proxy`):
  - `pub fn register_remote(&self, upstream_url: String, headers: Vec<(String, String)>, content_type: Option<String>) -> Result<String, String>` (validates URL syntax via `crate::net::validate_url_syntax`; updates callers in `resolver/mod.rs`)
  - `pub fn allowed_cors_origin(origin: Option<&str>) -> Option<&'static str>`
  - `pub fn clamp_suffix_range(suffix_len: u64, max_chunk: u64) -> u64`

- [ ] **Step 1: Write failing tests for `BoundedTtlMap` and proxy hardening**

Add tests covering:
- `BoundedTtlMap`: evicts least-recently-used entry when exceeding `max_entries`; accessing a key refreshes recency; expired entries return `None` and are purged.
- `proxy::tests::cors_allowlist_accepts_app_origins_and_rejects_others` (accepts `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`, `http://localhost:1420`; rejects `https://evil.example`, `null`, missing origin).
- `proxy::tests::thumbnail_response_has_single_immutable_cache_control` (asserts exactly 1 `cache-control` header with `immutable`, not duplicate `no-store`).
- `proxy::tests::suffix_range_clamped_to_open_range_chunk`.
- `proxy::tests::local_non_range_request_is_bounded_and_handles_zero_byte_file`.
- `proxy::tests::register_remote_rejects_loopback_and_non_http_urls`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `Push-Location src-tauri; cargo test bounded_map::tests; cargo test proxy::tests; Pop-Location`
Expected: FAIL (missing `bounded_map` module and proxy helpers).

- [ ] **Step 3: Implement `bounded_map.rs`, harden `proxy.rs`, and set CSP in `tauri.conf.json`**

- `bounded_map.rs`: store `HashMap<K, (V, Instant, u64)>` (value, inserted_at, access_seq) and purge expired + lowest `access_seq` when `len() > max_entries` (simple, O(1) lookup, zero dependencies).
- `proxy.rs`:
  - Replace `sessions: Arc<RwLock<HashMap<...>>>` with `Arc<RwLock<BoundedTtlMap<String, StreamSession>>>` capped at `512` entries and `Duration::from_secs(6 * 3600)`.
  - Build `client` via `net::build_safe_client(...)` with `max_redirects = 10`, and manually follow cross-host redirects stripping `Cookie` / `Authorization` headers when `net::should_strip_sensitive_headers` is true.
  - Validate `upstream_url` in `register_remote` with `net::validate_url_syntax`.
  - Replace `Access-Control-Allow-Origin: *` with `allowed_cors_origin(req.headers().get("origin")...)` (append `Vary: Origin`). Remove default `Cache-Control: no-store` from `with_cors_headers` so `serve_thumbnail_file` emits exactly one `Cache-Control: public, max-age=31536000, immutable` header while stream handlers set `no-store` explicitly.
  - In `serve_remote_stream`: use `net::read_body_limited(upstream, MAX_NON_RANGE_SLICE_BYTES)` on **every** buffered read (regardless of `Content-Length` or `requested_range`). Clamp `ByteRangeSpec::Suffix { len }` to `MAX_OPEN_RANGE_CHUNK`. When upstream returns `200 OK` for a `Suffix` request, slice the trailing bytes and return `206`. When upstream returns `206` without `Content-Range`, use `*` as total length instead of `upstream_content_length`.
  - In `serve_local_file` / `resolve_local_range`: clamp non-range reads to `MAX_OPEN_RANGE_CHUNK`, convert lengths with `usize::try_from`, return `416`/`200` empty cleanly if `file_size == 0` or `actual_len == 0`.
  - Log upstream errors via `tracing::warn!` (without query strings) and return sanitized static error bodies (`"Upstream stream failed"`, `"Upstream response exceeded limit"`).
- `tauri.conf.json`: replace `"csp": null` with:
  ```json
  "csp": "default-src 'self'; img-src 'self' data: blob: https: http://hermitstream.localhost hermitstream:; media-src 'self' blob: https: http://hermitstream.localhost hermitstream:; connect-src 'self' ipc: http://ipc.localhost http://hermitstream.localhost hermitstream:; frame-src https://www.youtube-nocookie.com https://www.tiktok.com https://www.instagram.com https://www.facebook.com; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'"
  ```
- Update `get_thumbnail_proxy_url` in `lib.rs` to validate `is_valid_thumb_filename` (returning `Err(ApiError)` or empty string handled in Task 3).

- [ ] **Step 4: Run tests and clippy**

Run: `Push-Location src-tauri; cargo test; cargo clippy --all-targets -- -D warnings; Pop-Location`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/bounded_map.rs src-tauri/src/proxy.rs src-tauri/src/lib.rs src-tauri/src/resolver/mod.rs src-tauri/tauri.conf.json
git commit -m "fix(security): bound proxy sessions, enforce CORS/CSP, and cap stream memory"
```

---

### Task 3: Bounded `LinkResolver` Caches, Structured `ApiError` & Dynamic Desktop Shortcut

**Files:**
- Modify: `src-tauri/src/models.rs`
- Modify: `src-tauri/src/resolver/mod.rs`
- Modify: `src-tauri/src/desktop.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Produces (`crate::models`):
  - `#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)] pub struct ApiError { pub code: String, pub message: String }`
  - `pub fn redact_url_queries(input: &str) -> String`
  - Standard codes: `"invalid_url"`, `"unsupported_platform"`, `"offline"`, `"private"`, `"rate_limited"`, `"network"`, `"parse"`, `"not_found"`, `"storage"`, `"validation"`, `"internal"`.
  - `From<ResolverError> for ApiError`, `ApiError::storage(detail: &str)`, `ApiError::validation(msg: impl Into<String>)`, `ApiError::not_found(msg: impl Into<String>)`.
- Produces (`crate::resolver::LinkResolver`):
  - `pub fn evict_video(&self, video_id: &str, canonical_url: &str)`
  - `pub const RESOLVE_TIMEOUT: Duration = Duration::from_secs(30);`
- Produces (`crate::desktop`):
  - `pub fn validate_shortcut(raw: &str) -> Result<String, String>`
  - `pub fn apply_shortcut(app: &AppHandle, old: Option<&str>, new_shortcut: &str) -> Result<(), String>`

- [ ] **Step 1: Write failing tests**

- In `models.rs`: `api_error_maps_resolver_variants_without_leaking_tokens_or_paths` (checks `code` values and confirms `?sig=secret123` and `C:\Users\secret\file.db` are absent from `ApiError.message`).
- In `resolver/mod.rs`: `evict_video_removes_records_streams_subtitles_and_captions`.
- In `desktop.rs`: `validate_shortcut_accepts_valid_chords_and_rejects_empty_or_invalid`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `Push-Location src-tauri; cargo test models::tests; cargo test resolver::tests::evict_video; Pop-Location`
Expected: FAIL.

- [ ] **Step 3: Implement `ApiError`, bounded `LinkResolver`, `desktop.rs` dynamic shortcut, and wire `lib.rs`**

- `models.rs`: add `ApiError` + `redact_url_queries` (strip `?query` / `#fragment` from embedded URLs before logging) + `From<ResolverError> for ApiError` returning safe user-facing messages with exact codes above.
- `resolver/mod.rs`: replace all 4 `HashMap`s with `BoundedTtlMap` (`records`, `streams`, `subtitles`: cap `256`, TTL `6h`; `caption_cache`: cap `64`, TTL `6h`). Wrap `extractor.extract(&ctx)` in `tokio::time::timeout(RESOLVE_TIMEOUT, ...)`. Add `evict_video(video_id, canonical_url)` (also drops `caption_cache` keys with prefix `"{canonical_url}::"`).
- `desktop.rs`: parse shortcut via `shortcut.parse::<tauri_plugin_global_shortcut::Shortcut>()` in `validate_shortcut`; load saved shortcut from `Database` during `setup_desktop` (falling back to `Ctrl+Shift+H`); implement `apply_shortcut` to register new shortcut and unregister old one only after registration succeeds.
- `lib.rs`: change command error types to `Result<T, ApiError>`, log detailed errors with `tracing::error!` / `redact_url_queries`, call `resolver.evict_video(&record.id, &record.canonical_url)` in `delete_video`, call `desktop::apply_shortcut` in `update_settings` (on `#[cfg(desktop)]`) before persisting `global_shortcut`, validate `is_valid_thumb_filename` in `get_thumbnail_proxy_url`, and replace `single_instance` raw `args` `eprintln!` with redacted `tracing::info!`. Log `EvictionReport` when `cache_cap_mb` changes.

- [ ] **Step 4: Run tests and clippy**

Run: `Push-Location src-tauri; cargo test; cargo clippy --all-targets -- -D warnings; Pop-Location`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/models.rs src-tauri/src/resolver/mod.rs src-tauri/src/desktop.rs src-tauri/src/lib.rs
git commit -m "fix(backend): bound resolver caches, add structured ApiError, and apply global_shortcut"
```

---

### Task 4: Offline Cache Atomicity, Concurrency Protection & Thumbnail Validation

**Files:**
- Modify: `src-tauri/src/cache/mod.rs`
- Modify: `src-tauri/src/lib.rs` (pin active playback ID in `get_playback_session` / `resolve_and_persist` and clear on `delete_video` / `clear_active_playback`)

**Interfaces:**
- Produces (`crate::cache::CacheManager`):
  - `pub fn set_active_playback_video(&self, video_id: Option<String>)`
  - `pub const MAX_SINGLE_VIDEO_BYTES: u64 = 512 * 1024 * 1024;`
  - `pub const MAX_THUMB_CACHE_BYTES: u64 = 100 * 1024 * 1024;`
  - `pub fn sniff_image_extension(content_type: Option<&str>, bytes: &[u8]) -> Option<&'static str>`

- [ ] **Step 1: Write failing tests in `src-tauri/src/cache/mod.rs`**

- `atomic_replace_preserves_existing_file_on_missing_part`: write `dest` with `"old"`, call `atomic_replace(nonexistent_part, dest)`, assert error AND `dest` still contains `"old"`.
- `sniff_image_extension_rejects_html_and_detects_jpeg_png_webp`.
- `download_aborts_and_removes_part_when_exceeding_cap`: local server serves bytes > cap, assert download returns error and no `.part` or final file remains.
- `clear_offline_cache_skips_active_in_flight_part_files`.
- `enforce_cache_cap_skips_pinned_active_playback_video`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `Push-Location src-tauri; cargo test cache::tests; Pop-Location`
Expected: FAIL.

- [ ] **Step 3: Implement cache hardening in `src-tauri/src/cache/mod.rs`**

- Replace `reqwest::Client::builder()` with `crate::net::build_safe_client(...)` and validate URLs with `net::validate_url_syntax`.
- Fix `atomic_replace`: remove `tokio::fs::remove_file(dest)` before rename. Call `tokio::fs::rename(part, dest).await` (POSIX atomic replace; on Windows, use `windows_sys::Win32::Storage::FileSystem::MoveFileExW` if available in deps, otherwise write-temp + fallback rename-old -> rename-new -> restore-old-on-error so existing `dest` is never destroyed if `rename` fails).
- Acquire `InFlightGuard` at the start of `download_video_offline` (before `extract_direct_stream`).
- Add `cache_op_lock: Arc<tokio::sync::Mutex<()>>` (or sync guard) and `active_playback_id: Arc<RwLock<Option<String>>>`. Protect `enforce_cache_cap_bytes`, `remove_offline_video`, and `clear_offline_cache` from deleting `active_playback_id` (during cap eviction) or any `.part` belonging to a currently in-flight `video_id`.
- Enforce `let max_video_bytes = cap_bytes.min(MAX_SINGLE_VIDEO_BYTES);` upfront when `Content-Length` is known and on every streamed chunk, removing `.part` on overflow.
- In `cache_thumbnail`: read with `net::read_body_limited(resp, MAX_THUMB_BYTES)`, validate with `sniff_image_extension(content_type, &bytes)` (reject `text/html`, non-image payloads), save using the matched extension (`.jpg`, `.png`, `.webp`), and add `enforce_thumb_cache_cap(MAX_THUMB_CACHE_BYTES)` deleting oldest-modified thumbnails.
- On `CacheManager::new`, reconcile orphan video/thumbnail files not referenced in DB when called with `db` (or expose `reconcile_orphans(&self, db: &Database)` called from `lib.rs` setup) and use `tokio::fs::metadata` in async helpers instead of sync `std::fs::metadata`.

- [ ] **Step 4: Run tests and clippy**

Run: `Push-Location src-tauri; cargo test; cargo clippy --all-targets -- -D warnings; Pop-Location`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/cache/mod.rs src-tauri/src/lib.rs
git commit -m "fix(cache): atomic replace, download size cap, eviction pinning, and thumb validation"
```

---

### Task 5: SQLite Transactions, Scoped Queries, Backend FTS Collection Filter & `spawn_blocking`

**Files:**
- Modify: `src-tauri/src/db/schema.sql`
- Modify: `src-tauri/src/db/mod.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Produces (`crate::db::Database`):
  - `#[derive(Clone)] pub struct Database` (confirm/add `Clone`)
  - `pub fn search_videos_fts(&self, query: &str, platform_filter: Option<Platform>, collection_id: Option<&str>, offline_only: bool, limit: u32, offset: u32) -> Result<Vec<VideoRecord>, DbError>`
  - `pub fn list_referenced_paths(&self) -> Result<(HashSet<String>, HashSet<String>), DbError>` (for `cache.reconcile_orphans`)
- Updates Tauri command `search_videos_fts` to accept optional `collection_id: Option<String>` and `offset: Option<u32>`.

- [ ] **Step 1: Write failing tests in `src-tauri/src/db/mod.rs`**

- `fts_search_filters_by_collection_and_paginates_with_offset`.
- `collections_reject_case_insensitive_duplicate_names` (`"Favorites"` then `"favorites"` fails).
- `watch_count_does_not_inflate_when_alternating_videos_within_dedup_window` (only increments when a new history row is inserted or explicit completion occurs, not on repeat pings of the same play session).
- `delete_video_is_transactional_and_returns_deleted_record`.
- `attach_collection_ids_only_returns_ids_for_requested_page`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `Push-Location src-tauri; cargo test db::tests; Pop-Location`
Expected: FAIL.

- [ ] **Step 3: Implement DB fixes and `spawn_blocking` in `lib.rs`**

- `schema.sql` + migration v2 in `db/mod.rs`: enforce `CREATE UNIQUE INDEX IF NOT EXISTS idx_collections_name_nocase ON collections(name COLLATE NOCASE);` inside migration transaction (if existing DB has case duplicates, suffix-dedupe before creating index).
- `attach_collection_ids`: query `SELECT video_id, collection_id FROM collection_videos WHERE video_id IN (?, ?, ...)` bound to the page's video IDs.
- `delete_video`: run `SELECT` + `DELETE` inside a single SQLite `transaction()`.
- `search_videos_fts`: add `collection_id` `EXISTS` filter and `LIMIT ? OFFSET ?` in SQL; apply same `collection_id` filter when query is punctuation-only and falls back (returning filtered `list_videos`).
- Wrap synchronous `db.*` calls inside async Tauri commands (`resolve_and_persist`, `re_resolve_and_persist`, `get_playback_session`, `get_video_captions`, `download_video_offline`) with `tokio::task::spawn_blocking`.
- Recover gracefully from `Mutex` poisoning? Return `DbError::LockPoisoned` instead of unwrapping/panicking (keep existing safe pattern).
- Call `cache_manager.reconcile_orphans(&db)` once during app setup in `lib.rs`.

- [ ] **Step 4: Run tests and clippy**

Run: `Push-Location src-tauri; cargo test; cargo clippy --all-targets -- -D warnings; Pop-Location`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/db/schema.sql src-tauri/src/db/mod.rs src-tauri/src/lib.rs
git commit -m "fix(db): transactional delete, backend FTS collection filter, scoped joins, and spawn_blocking"
```

---

### Task 6: Harden Android `tauri-plugin-share-receiver` & Manifest

**Files:**
- Modify: `src-tauri/plugins/tauri-plugin-share-receiver/src/mobile.rs`
- Modify: `src-tauri/plugins/tauri-plugin-share-receiver/src/lib.rs`
- Modify: `src-tauri/plugins/tauri-plugin-share-receiver/permissions/default.toml` (only if adding a new command permission)
- Modify: `src-tauri/plugins/tauri-plugin-share-receiver/android/src/main/java/com/hermiteyes/sharereceiver/ShareReceiverPlugin.kt`
- Modify: `src-tauri/gen/android/app/src/main/AndroidManifest.xml`

**Interfaces:**
- Produces:
  - Kotlin `ShareReceiverPlugin` caps `MAX_EXTRA_TEXT_LEN = 16_384`, `MAX_PENDING_QUEUE = 32`, uses `getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()` inside `try/catch (Throwable)`, validates URLs with `android.net.Uri.parse` checking `scheme` (`http`/`https`) and non-empty `host`.
  - Rust `mobile.rs` buffers warm-start shares in an internal bounded `VecDeque<SharedItem>` (cap `32`) until JS invokes `get_pending_shares` (setting `js_ready = true` so subsequent shares emit directly via `share-receiver://received`), eliminating the startup race without adding a breaking command.

- [ ] **Step 1: Write failing unit tests in `tauri-plugin-share-receiver/src/lib.rs`**

Add pure Rust tests for a small `ShareBuffer` helper:
- Buffers items before `mark_ready_and_drain()` returns them in FIFO order.
- Caps buffer at `32` items (dropping oldest).
- After `mark_ready_and_drain()`, `should_emit_live()` returns `true`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `Push-Location src-tauri\plugins\tauri-plugin-share-receiver; cargo test; Pop-Location`
Expected: FAIL.

- [ ] **Step 3: Implement `ShareBuffer`, update `mobile.rs`, harden `ShareReceiverPlugin.kt`, clean `AndroidManifest.xml`**

- Remove no-op `let handle =` on iOS branch in `mobile.rs:21`.
- Route listener callback in `mobile.rs` through `ShareBuffer`: if `!js_ready`, push to bounded buffer; when `get_pending_shares` runs, drain Kotlin pending shares + Rust buffer and flip `js_ready = true`. Log registration errors with `tracing::warn!`.
- In `ShareReceiverPlugin.kt`: add `MAX_EXTRA_TEXT_LEN = 16_384`, `MAX_PENDING_QUEUE = 32`, safe `try/catch (Throwable)` around `getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString()`, truncate/reject oversized payloads, and validate extracted URLs with `android.net.Uri.parse`.
- In `src-tauri/gen/android/app/src/main/AndroidManifest.xml`: remove the duplicate `hermiteyes://` `<intent-filter>` block (keep one).

- [ ] **Step 4: Run tests and clippy**

Run: `Push-Location src-tauri; cargo test; cargo clippy --all-targets -- -D warnings; Pop-Location; Push-Location src-tauri\plugins\tauri-plugin-share-receiver; cargo test; Pop-Location`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/plugins/tauri-plugin-share-receiver/ src-tauri/gen/android/app/src/main/AndroidManifest.xml
git commit -m "fix(android): fix share-receiver warm-start race, harden intents, dedupe manifest filter"
```

---

### Task 7: Frontend Test Harness (Vitest + RTL), ESLint (`react-hooks`) & CI Upgrade

**Files:**
- Modify: `package.json`
- Create: `vitest.config.ts`
- Create: `src/test/setup.ts`
- Create: `eslint.config.js`
- Create: `src/lib/__tests__/format.test.ts`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Produces scripts in `package.json`: `"test": "vitest run"`, `"test:watch": "vitest"`, `"lint": "eslint src"`.

- [ ] **Step 1: Install devDependencies**

Run: `npm install -D vitest @testing-library/react @testing-library/jest-dom jsdom eslint @eslint/js typescript-eslint eslint-plugin-react-hooks globals`
Expected: exit `0`.

- [ ] **Step 2: Create `vitest.config.ts`, `src/test/setup.ts`, `eslint.config.js`, and smoke test `src/lib/__tests__/format.test.ts`**

- `vitest.config.ts`: `environment: "jsdom"`, `globals: true`, `setupFiles: "./src/test/setup.ts"`.
- `src/test/setup.ts`: imports `@testing-library/jest-dom/vitest`.
- `eslint.config.js`: flat config with `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks` (`recommended`), ignoring `dist/` and `src-tauri/`.
- `src/lib/__tests__/format.test.ts`: tests `formatBytes`, `formatDuration`, and timestamp helpers in `src/lib/format.ts`.
- Add `"test"`, `"test:watch"`, and `"lint"` scripts to `package.json`.
- Update `.github/workflows/ci.yml` `frontend` job to run `npm run lint`, `npx tsc --noEmit`, `npm run test`, and `npm run build`.

- [ ] **Step 3: Run lint, typecheck, and tests**

Run: `npm run lint; $l=$LASTEXITCODE; npx.cmd tsc --noEmit; $t=$LASTEXITCODE; npm run test; $v=$LASTEXITCODE; Write-Output "lint=$l tsc=$t test=$v"`
Expected: `test=0`, `tsc=0`. (Fix any pre-existing ESLint rule violations ONLY if trivial unused imports; defer `react-hooks` warnings addressed in Tasks 8–10 by keeping `react-hooks/exhaustive-deps` as `"warn"` until Task 10 turns it to `"error"`.)

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json vitest.config.ts eslint.config.js src/test/setup.ts src/lib/__tests__/format.test.ts .github/workflows/ci.yml
git commit -m "chore(ci): add Vitest, Testing Library, and ESLint react-hooks checks"
```

---

### Task 8: Fix Wake Lock Race, `StrictMode` Intake Drops, URL Safety & Error Boundaries

**Files:**
- Modify: `src/lib/wakeLock.ts`
- Modify: `src/lib/intake.ts`
- Create: `src/components/common/ErrorBoundary.tsx`
- Modify: `src/main.tsx`
- Modify: `src/App.tsx`
- Test: `src/lib/__tests__/wakeLock.test.ts`
- Test: `src/lib/__tests__/intake.test.ts`
- Test: `src/components/common/__tests__/ErrorBoundary.test.tsx`

**Interfaces:**
- Produces (`src/lib/intake.ts`):
  - `export function safeExternalUrl(raw: string | null | undefined): string | null` (returns URL only if `http:` or `https:`)
  - `export function normalizeComparableUrl(raw: string): string` (strips `utm_*`, `si`, `fbclid`, `igshid`, trailing slash, and fragment for dedup comparison)
- Produces (`src/components/common/ErrorBoundary.tsx`):
  - `export class ErrorBoundary extends Component<{ fallbackTitle?: string; onReset?: () => void; children: ReactNode }>`

- [ ] **Step 1: Write failing tests**

- `wakeLock.test.ts`: mock `navigator.wakeLock.request` returning a deferred promise; call `setPlaybackWakeLock(true)`, then `setPlaybackWakeLock(false)` *before* promise resolves, then resolve promise -> assert `sentinel.release()` is called immediately.
- `intake.test.ts`:
  - `parseIncomingLink("hermiteyes://play?url=javascript:alert(1)")` returns `null`.
  - `safeExternalUrl("javascript:alert(1)")` returns `null`, `safeExternalUrl("https://tiktok.com/@a/video/1")` returns URL.
  - `normalizeComparableUrl("https://youtu.be/abc?si=123&utm_source=x")` equals `normalizeComparableUrl("https://youtu.be/abc")`.
  - `LinkIntakeCoordinator`: when `dispose()` is called before the first `listen` resolves (simulating React 19 `StrictMode` double-mount), `get_pending_shares` is **not** invoked and `onIntake` is never called; when `listen` throws, `start()` resolves cleanly without unhandled rejection.
- `ErrorBoundary.test.tsx`: renders fallback title + Reload/Return Home button when a child throws, and recovers when reset is clicked.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx.cmd vitest run src/lib/__tests__/wakeLock.test.ts src/lib/__tests__/intake.test.ts src/components/common/__tests__/ErrorBoundary.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement fixes in `wakeLock.ts`, `intake.ts`, `ErrorBoundary.tsx`, `main.tsx`, `App.tsx`**

- `wakeLock.ts`: track `let requestGen = 0;`; after `await navigator.wakeLock.request("screen")`, if `!lastRequestedState || gen !== requestGen`, call `sentinel.release()` immediately and return.
- `intake.ts`: wrap every `listen` in `try/catch`; check `if (this.disposed) return;` before every `await` (including `get_pending_shares` and `markColdLinkConsumed`); attach `.catch(() => {})` on `coordinator.start()` in `useLinkIntake`; change `parseIncomingLink` to return `null` when `extractFirstHttpUrl(param)` fails; export `safeExternalUrl` and `normalizeComparableUrl`.
- `ErrorBoundary.tsx`: OLED error card with error summary, `Try Again` (resets state + calls `onReset`), and `Reload App`. Wrap `<App />` in `main.tsx` and `<main>` view slot in `App.tsx`.
- `App.tsx`: compare clipboard offer URLs using `normalizeComparableUrl` (also guard against `activeMedia.original_url` / `canonical_url` with tracking params); read clipboard once on mount on desktop when `clipboard_auto_detect` is enabled.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx.cmd vitest run; npx.cmd tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/wakeLock.ts src/lib/intake.ts src/components/common/ErrorBoundary.tsx src/main.tsx src/App.tsx src/lib/__tests__/ src/components/common/__tests__/
git commit -m "fix(frontend): wake-lock race, StrictMode intake guards, URL safety, and ErrorBoundary"
```

---

### Task 9: Store Races, Structured Errors, Rollback, Pagination & Queue Normalization

**Files:**
- Modify: `src/types/media.ts`
- Modify: `src/lib/api.ts`
- Modify: `src/stores/useAppStore.ts`
- Modify: `src/components/common/CollectionPickerModal.tsx`
- Modify: `src/components/collections/CollectionsView.tsx`
- Modify: `src/components/settings/SettingsView.tsx`
- Modify: `src/components/player/PlayerDrawer.tsx`
- Test: `src/stores/__tests__/useAppStore.test.ts`
- Test: `src/components/common/__tests__/CollectionPickerModal.test.tsx`

**Interfaces:**
- Produces (`src/types/media.ts`):
  - `export interface ApiError { code: string; message: string }`
  - `export const PAGE_SIZE = 200;`
- Produces (`src/lib/api.ts`):
  - `searchVideosFts: (query: string, platformFilter: Platform | null, offlineOnly: boolean, collectionId?: string | null, limit?: number, offset?: number) => Promise<VideoRecord[]>`
  - Removes unused exports `getVideo`, `getVideoCollections` (and unused `EvictionReport`, `PLATFORM_BADGE_CLASSES` from `src/types/media.ts`).
- Produces (`src/stores/useAppStore.ts`):
  - `videosById: Record<string, VideoRecord>` (populated by `refreshLibrary`, `refreshHistory`, `resolveAndPlay`, `playFromQueue`, `saveVideoProgress`, `saveVideoNotes`, `saveVideoCollections`)
  - `hasMoreVideos: boolean`, `loadMoreVideos: () => Promise<void>`
  - `historyDirty: boolean`
  - `isTauriRuntime: boolean`, `bootstrapError: string | null`
  - `toastTimers` map cleared on `dismissToast`
  - Mutating actions return `Promise<boolean>`: `saveVideoCollections`, `saveVideoNotes`, `renameCollection`, `createCollection`, `patchSettings`.
  - `resolveAndPlay` shares `sessionRequestCounter` with `loadSessionForVideo`.

- [ ] **Step 1: Write failing tests**

- `useAppStore.test.ts`:
  - Slow `refreshLibrary` resolving after a newer `refreshLibrary` does not overwrite `videos`.
  - Slow `resolveAndPlay` resolving after `loadSessionForVideo` does not hijack `activeMedia`.
  - `classifyResolveError` handles structured `{ code: "offline", message: "..." }`, `"rate_limited"`, `"private"`, `"invalid_url"`, and unknown strings.
  - `playNext` / `playPrev` / `playFromQueue` roll back `queueIndex` when `getPlaybackSession` rejects.
  - `videosById` preserves queue items played from Collections even when not in `state.videos`.
  - `saveVideoProgress` does NOT call `api.listWatchHistory` when `activeView !== "history"`.
  - `patchSettings({ auto_advance: false })` does NOT call `api.getCacheStats` or `api.listVideos`.
  - `handleCacheProgressEvent` prunes terminal entries cleanly after completion/error handling.
- `CollectionPickerModal.test.tsx`:
  - Toggling a collection checkbox, then updating `activeMedia` via `saveVideoProgress` (new object identity, same `videoId`), preserves the unsaved toggle state.
  - When `saveVideoCollections` returns `false`, modal stays open.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx.cmd vitest run src/stores/__tests__/useAppStore.test.ts src/components/common/__tests__/CollectionPickerModal.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement store, API, and modal/view fixes**

- `useAppStore.ts`: add `libraryRequestCounter`, unify `resolveAndPlay` with `sessionRequestCounter`, maintain `videosById`, add `hasMoreVideos`/`loadMoreVideos` using `collectionId` + `offset` passed to backend `searchVideosFts`, detect Tauri runtime (`"__TAURI_INTERNALS__" in window`) and surface `bootstrapError` when inside Tauri, track toast timeout IDs in a module `Map` and clear on `dismissToast`, return `Promise<boolean>` from mutating actions, update `queueIndex` only after `loadSessionForVideo` succeeds (or roll back on error), set `historyDirty: true` on `saveVideoProgress` instead of calling `refreshHistory()` off-tab, only refresh cache stats/library in `patchSettings` when `offline_cache_cap_mb` is in `patch`.
- `CollectionPickerModal.tsx`: depend `useEffect` only on `[videoId]` (reading initial `collection_ids` via `useAppStore.getState()`); only close modal when `saveVideoCollections` returns `true`.
- `CollectionsView.tsx`: only exit rename mode when `renameCollection` returns `true`; store fetched collection videos in `videosById` when calling `playFromQueue`.
- `SettingsView.tsx`: roll back `capMb` state if `patchSettings` returns `false`.
- `PlayerDrawer.tsx`: resolve `queuedVideos` from `videosById` instead of `videos`; add `media.notes` to the notes-sync `useEffect` deps.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx.cmd vitest run; npx.cmd tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/types/media.ts src/lib/api.ts src/stores/useAppStore.ts src/components/common/CollectionPickerModal.tsx src/components/collections/CollectionsView.tsx src/components/settings/SettingsView.tsx src/components/player/PlayerDrawer.tsx src/stores/__tests__/ src/components/common/__tests__/CollectionPickerModal.test.tsx
git commit -m "fix(store): prevent async races, add ApiError/rollback/pagination, and normalize videosById"
```

---

### Task 10: Fix Player Lifecycle, Shortcuts, Loop/Re-Resolve Bugs & Decompose `VerticalFeedPlayer.tsx`

**Files:**
- Create: `src/lib/constants.ts` (shared `SPEED_OPTIONS`)
- Create: `src/components/player/hooks/usePlaybackWakeLock.ts`
- Create: `src/components/player/hooks/usePlayerShortcuts.ts`
- Create: `src/components/player/hooks/useCaptions.ts`
- Create: `src/components/player/hooks/useStreamRecovery.ts`
- Create: `src/components/player/hooks/usePlayerControlsVisibility.ts`
- Create: `src/components/player/hooks/useVerticalSwipe.ts`
- Create: `src/components/player/DirectVideoStage.tsx`
- Create: `src/components/player/EmbedFallbackPlayer.tsx`
- Create: `src/components/player/PlayerActionBar.tsx`
- Modify: `src/components/player/VerticalFeedPlayer.tsx`
- Modify: `src/components/settings/SettingsView.tsx` (import `SPEED_OPTIONS` from `constants.ts`)
- Modify: `src/components/library/LibraryView.tsx` (fix debounce double-fetch)
- Modify: `src/components/layout/AppBannerHeader.tsx` (reuse shared clipboard watch helper from `lib/intake.ts` or `lib/clipboard.ts`)
- Modify: `src/App.tsx` (let `__hermitHandleBack` close player menu/drawer before clearing `activeMedia`)
- Modify: `eslint.config.js` (promote `react-hooks/exhaustive-deps` to `"error"`)
- Test: `src/components/player/hooks/__tests__/usePlaybackWakeLock.test.ts`
- Test: `src/components/player/hooks/__tests__/usePlayerShortcuts.test.ts`
- Test: `src/components/player/hooks/__tests__/useStreamRecovery.test.ts`

**Interfaces:**
- Produces:
  - `SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2] as const` in `src/lib/constants.ts`.
  - `usePlaybackWakeLock({ active, mediaId, videoRef, onPause, saveProgress })`: attaches `visibilitychange`/`pagehide` once using refs; releases wake lock only when playback stops or component unmounts.
  - `usePlayerShortcuts({ enabled, onTogglePlay, onNext, onPrev, onSeek, onToggleMute, onToggleCaptions })`: ignores `ctrlKey`/`metaKey`/`altKey`, skips when `quickAddOpen` or `collectionPickerVideoId` is set, skips `Space` on interactive elements (`button`, `a`, `[role="button"]`).
  - `useStreamRecovery({ media, ... })`: exposes `{ viewMode, setViewMode, isRecovering, reloadNonce, triggerReResolve }`; guards stale responses by checking `useAppStore.getState().activeMedia?.id === requestedId`; increments `reloadNonce` even when `stream_proxy_url` is unchanged.
  - `window.__hermitClosePlayerOverlay?: () => boolean` registered by `VerticalFeedPlayer` and invoked by `App.tsx` `__hermitHandleBack` before clearing `activeMedia`.

- [ ] **Step 1: Write failing hook tests**

- `usePlaybackWakeLock.test.ts`: rerendering with a new `media` object (same `mediaId`, updated `last_position_secs`) calls `setPlaybackWakeLock(false)` **zero** times; unmounting calls it once.
- `usePlayerShortcuts.test.ts`: `Ctrl+C` does NOT call `onToggleCaptions` or `preventDefault`; pressing `Space` when `quickAddOpen=true` or target is `<button>` does NOT call `onTogglePlay`; pressing `C`/`J`/`K`/`M`/`ArrowLeft`/`ArrowRight` works normally when enabled.
- `useStreamRecovery.test.ts`: `reResolveVideo` returning the same `stream_proxy_url` increments `reloadNonce`; slow `reResolveVideo` resolving after switching to another `media.id` does NOT overwrite `activeMedia`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx.cmd vitest run src/components/player/hooks/__tests__/`
Expected: FAIL.

- [ ] **Step 3: Decompose `VerticalFeedPlayer.tsx` and implement all fixes**

- Extract the 6 hooks and 3 subcomponents with narrow Zustand selectors (select `downloadProgress[media.id]` inside `OfflineProgressButton` wrapper rather than the whole map inside `VerticalFeedPlayer`).
- In `DirectVideoStage.tsx`: include `reloadNonce` in `<video key={...}>`; detect single-video/loop completion when `Number.isFinite(dur) && pos >= dur - 1.5` (or wrap-around `pos < prevPos` near duration) and fire `completed = true` once per play cycle regardless of the 5s throttle; guard `handleEnded` with `Number.isFinite`.
- In `EmbedFallbackPlayer.tsx`: validate `href` with `safeExternalUrl` (also in `PlayerActionBar.tsx`).
- In `LibraryView.tsx`: cancel pending search debounce timer whenever a chip/filter triggers an immediate `refreshLibrary()`.
- Register `window.__hermitClosePlayerOverlay` to close `menuOpen` or `showMobileDrawer` before `App.tsx`'s back handler clears `activeMedia`.
- Promote `react-hooks/exhaustive-deps` to `"error"` in `eslint.config.js`.

- [ ] **Step 4: Run full Under-the-Hood verification suite**

Run:
```powershell
npm run lint; $l=$LASTEXITCODE
npx.cmd tsc --noEmit; $t=$LASTEXITCODE
npm run test; $v=$LASTEXITCODE
npm run build; $b=$LASTEXITCODE
Push-Location src-tauri; cargo test; $ct=$LASTEXITCODE; cargo clippy --all-targets -- -D warnings; $cc=$LASTEXITCODE; Pop-Location
Write-Output "lint=$l tsc=$t test=$v build=$b cargo_test=$ct clippy=$cc"
```
Expected: all `0`.

- [ ] **Step 5: Commit**

```bash
git add src/ eslint.config.js
git commit -m "refactor(player): decompose VerticalFeedPlayer and fix wake-lock churn, shortcuts, and loop bugs"
```
