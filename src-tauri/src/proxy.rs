use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::UriSchemeResponder;
use url::Url;
use uuid::Uuid;

use crate::bounded_map::BoundedTtlMap;
use crate::net;
use crate::resolver::url_utils::DESKTOP_CHROME_UA;

pub const STREAM_SCHEME: &str = "hermitstream";
pub const MAX_OPEN_RANGE_CHUNK: u64 = 2 * 1024 * 1024;
pub const MAX_NON_RANGE_SLICE_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_PROXY_SESSIONS: usize = 512;
pub const PROXY_SESSION_TTL: Duration = Duration::from_secs(6 * 3600);
const MAX_REDIRECT_HOPS: usize = 10;

#[derive(Debug, Clone)]
pub struct StreamSession {
    pub upstream_url: Option<String>,
    pub local_path: Option<PathBuf>,
    pub headers: Vec<(String, String)>,
    pub content_type: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ByteRangeSpec {
    FromTo { start: u64, end: Option<u64> },
    Suffix { len: u64 },
}

#[derive(Clone)]
pub struct StreamProxyState {
    sessions: Arc<RwLock<BoundedTtlMap<String, StreamSession>>>,
    thumbs_dir: Arc<RwLock<Option<PathBuf>>>,
    client: reqwest::Client,
}

impl Default for StreamProxyState {
    fn default() -> Self {
        Self::new()
    }
}

impl StreamProxyState {
    pub fn new() -> Self {
        let client = net::build_safe_client(
            Duration::from_secs(15),
            Duration::from_secs(45),
            None,
            None,
            0,
        )
        .expect("failed to build SSRF-safe proxy HTTP client");

        Self {
            sessions: Arc::new(RwLock::new(BoundedTtlMap::new(
                MAX_PROXY_SESSIONS,
                PROXY_SESSION_TTL,
            ))),
            thumbs_dir: Arc::new(RwLock::new(None)),
            client,
        }
    }

    pub fn set_thumbs_dir(&self, dir: PathBuf) {
        if let Ok(mut guard) = self.thumbs_dir.write() {
            *guard = Some(dir);
        }
    }

    pub fn thumbs_dir(&self) -> Option<PathBuf> {
        self.thumbs_dir
            .read()
            .ok()
            .and_then(|guard| guard.clone())
    }

    pub fn remove_sessions_for_path(&self, path: &Path) {
        if let Ok(mut guard) = self.sessions.write() {
            guard.retain(|_, session| session.local_path.as_deref() != Some(path));
        }
    }

    pub fn proxy_url_for_thumbnail(filename: &str) -> String {
        format!(
            "{}thumb/{}",
            Self::proxy_base_url(),
            filename.trim_start_matches('/')
        )
    }

    pub fn register_remote(
        &self,
        upstream_url: String,
        headers: Vec<(String, String)>,
        content_type: Option<String>,
    ) -> Result<String, String> {
        let validated = net::validate_url_syntax(&upstream_url)?;
        let token = Uuid::new_v4().to_string();
        let session = StreamSession {
            upstream_url: Some(validated.to_string()),
            local_path: None,
            headers,
            content_type: content_type.unwrap_or_else(|| "video/mp4".to_string()),
        };
        if let Ok(mut guard) = self.sessions.write() {
            guard.insert(token.clone(), session);
        }
        Ok(token)
    }

    pub fn register_local(&self, local_path: PathBuf, content_type: Option<String>) -> String {
        let token = Uuid::new_v4().to_string();
        let session = StreamSession {
            upstream_url: None,
            local_path: Some(local_path),
            headers: Vec::new(),
            content_type: content_type.unwrap_or_else(|| "video/mp4".to_string()),
        };
        if let Ok(mut guard) = self.sessions.write() {
            guard.insert(token.clone(), session);
        }
        token
    }

    pub fn get_session(&self, token: &str) -> Option<StreamSession> {
        self.sessions
            .write()
            .ok()
            .and_then(|mut guard| guard.get_cloned(&token.to_string()))
    }

    pub fn proxy_url_for_token(token: &str) -> String {
        format!("{}{}", Self::proxy_base_url(), token.trim_start_matches('/'))
    }

    pub fn proxy_base_url() -> String {
        #[cfg(any(target_os = "windows", target_os = "android"))]
        {
            format!("http://{STREAM_SCHEME}.localhost/")
        }
        #[cfg(not(any(target_os = "windows", target_os = "android")))]
        {
            format!("{STREAM_SCHEME}://localhost/")
        }
    }

    pub fn client(&self) -> &reqwest::Client {
        &self.client
    }

    pub async fn probe_remote_range(
        &self,
        token: &str,
        start: u64,
        end: u64,
    ) -> Option<Response<Vec<u8>>> {
        let session = self.get_session(token)?;
        let upstream_url = session.upstream_url?;
        Some(
            serve_remote_stream(
                &self.client,
                &upstream_url,
                &session.headers,
                &session.content_type,
                Some(ByteRangeSpec::FromTo {
                    start,
                    end: Some(end),
                }),
                false,
            )
            .await,
        )
    }
}

pub fn parse_range_header(raw: &str) -> Option<ByteRangeSpec> {
    let trimmed = raw.trim();
    let rest = trimmed.strip_prefix("bytes=")?;
    let first_range = rest.split(',').next()?.trim();
    let (start_str, end_str) = first_range.split_once('-')?;
    let start_str = start_str.trim();
    let end_str = end_str.trim();

    if start_str.is_empty() {
        let suffix_len = end_str.parse::<u64>().ok()?;
        if suffix_len == 0 {
            return None;
        }
        return Some(ByteRangeSpec::Suffix { len: suffix_len });
    }

    let start = start_str.parse::<u64>().ok()?;
    let end = if end_str.is_empty() {
        None
    } else {
        let parsed_end = end_str.parse::<u64>().ok()?;
        if parsed_end < start {
            return None;
        }
        Some(parsed_end)
    };

    Some(ByteRangeSpec::FromTo { start, end })
}

pub fn compute_bounded_range(
    start: u64,
    requested_end: Option<u64>,
    max_chunk: u64,
) -> (u64, u64) {
    let cap = max_chunk.max(1);
    let max_end = start.saturating_add(cap - 1);
    let end = match requested_end {
        Some(req_end) => req_end.max(start).min(max_end),
        None => max_end,
    };
    (start, end)
}

pub fn clamp_suffix_range(suffix_len: u64, max_chunk: u64) -> u64 {
    let cap = max_chunk.max(1);
    suffix_len.min(cap)
}

pub fn allowed_cors_origin(origin: Option<&str>) -> Option<&'static str> {
    match origin.map(str::trim) {
        Some("tauri://localhost") => Some("tauri://localhost"),
        Some("http://tauri.localhost") => Some("http://tauri.localhost"),
        Some("https://tauri.localhost") => Some("https://tauri.localhost"),
        Some("http://localhost:1420") => Some("http://localhost:1420"),
        _ => None,
    }
}

pub fn resolve_local_range(
    file_size: u64,
    spec: Option<ByteRangeSpec>,
    max_chunk: u64,
) -> Option<(StatusCode, u64, u64)> {
    if file_size == 0 {
        return match spec {
            None => Some((StatusCode::OK, 0, 0)),
            Some(_) => None,
        };
    }

    let last_byte = file_size - 1;
    match spec {
        None => {
            let (_, end) = compute_bounded_range(0, Some(last_byte), max_chunk);
            let status = if end < last_byte {
                StatusCode::PARTIAL_CONTENT
            } else {
                StatusCode::OK
            };
            Some((status, 0, end))
        }
        Some(ByteRangeSpec::FromTo { start, end }) => {
            if start >= file_size {
                return None;
            }
            let (s, e) = compute_bounded_range(start, end, max_chunk);
            Some((StatusCode::PARTIAL_CONTENT, s, e.min(last_byte)))
        }
        Some(ByteRangeSpec::Suffix { len }) => {
            let clamped = clamp_suffix_range(len, max_chunk);
            let start = file_size.saturating_sub(clamped);
            let (s, e) = compute_bounded_range(start, Some(last_byte), max_chunk);
            Some((StatusCode::PARTIAL_CONTENT, s, e.min(last_byte)))
        }
    }
}

pub fn is_expired_upstream_status(status: u16) -> bool {
    matches!(status, 401 | 403 | 404 | 410)
}

fn sanitize_url_for_log(url: &Url) -> String {
    format!(
        "{}://{}{}",
        url.scheme(),
        url.host_str().unwrap_or(""),
        url.path()
    )
}

fn with_cors_headers(
    mut builder: tauri::http::response::Builder,
    origin: Option<&str>,
) -> tauri::http::response::Builder {
    if let Some(allowed) = allowed_cors_origin(origin) {
        builder = builder.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, allowed);
    }
    builder
        .header(header::VARY, "Origin")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            "Range, Content-Type, Accept",
        )
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Content-Range, Content-Length, Accept-Ranges, X-Hermit-Stream-Expired",
        )
}

fn apply_cors_headers(response: &mut Response<Vec<u8>>, origin: Option<&str>) {
    let headers = response.headers_mut();
    if let Some(allowed) = allowed_cors_origin(origin) {
        if let Ok(val) = tauri::http::HeaderValue::from_str(allowed) {
            headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, val);
        }
    } else {
        headers.remove(header::ACCESS_CONTROL_ALLOW_ORIGIN);
    }
    headers.insert(header::VARY, tauri::http::HeaderValue::from_static("Origin"));
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        tauri::http::HeaderValue::from_static("GET, HEAD, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        tauri::http::HeaderValue::from_static("Range, Content-Type, Accept"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        tauri::http::HeaderValue::from_static(
            "Content-Range, Content-Length, Accept-Ranges, X-Hermit-Stream-Expired",
        ),
    );
}

fn simple_response(status: StatusCode, body: impl Into<Vec<u8>>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(body.into())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn expired_response(upstream_status: u16) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::GONE)
        .header("X-Hermit-Stream-Expired", "1")
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(format!("upstream stream expired or rejected ({upstream_status})").into_bytes())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_protocol_request(
    state: StreamProxyState,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    if request.method() == Method::OPTIONS {
        let resp = with_cors_headers(
            Response::builder().status(StatusCode::NO_CONTENT),
            origin.as_deref(),
        )
        .header(header::CACHE_CONTROL, "no-store")
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()));
        responder.respond(resp);
        return;
    }

    let trimmed_path = request.uri().path().trim_start_matches('/');
    let is_head = request.method() == Method::HEAD;

    if let Some(thumb_name) = trimmed_path.strip_prefix("thumb/") {
        if !is_valid_thumb_filename(thumb_name) {
            let mut resp = simple_response(
                StatusCode::BAD_REQUEST,
                b"invalid thumbnail filename".to_vec(),
            );
            apply_cors_headers(&mut resp, origin.as_deref());
            responder.respond(resp);
            return;
        }
        let Some(thumbs_dir) = state.thumbs_dir() else {
            let mut resp = simple_response(
                StatusCode::NOT_FOUND,
                b"thumbnail directory not initialized".to_vec(),
            );
            apply_cors_headers(&mut resp, origin.as_deref());
            responder.respond(resp);
            return;
        };
        let thumb_path = thumbs_dir.join(thumb_name);
        tauri::async_runtime::spawn(async move {
            let mut response = serve_thumbnail_file(thumb_path, is_head).await;
            apply_cors_headers(&mut response, origin.as_deref());
            responder.respond(response);
        });
        return;
    }

    let token = trimmed_path
        .split('/')
        .next()
        .unwrap_or_default()
        .to_string();

    if token.is_empty() {
        let mut resp = simple_response(StatusCode::BAD_REQUEST, b"missing stream token".to_vec());
        apply_cors_headers(&mut resp, origin.as_deref());
        responder.respond(resp);
        return;
    }

    let Some(session) = state.get_session(&token) else {
        let mut resp = simple_response(StatusCode::NOT_FOUND, b"unknown stream token".to_vec());
        apply_cors_headers(&mut resp, origin.as_deref());
        responder.respond(resp);
        return;
    };

    let range_spec = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_range_header);

    tauri::async_runtime::spawn(async move {
        let mut response = if let Some(local_path) = session.local_path {
            serve_local_file(local_path, session.content_type, range_spec, is_head).await
        } else if let Some(upstream_url) = session.upstream_url {
            serve_remote_stream(
                state.client(),
                &upstream_url,
                &session.headers,
                &session.content_type,
                range_spec,
                is_head,
            )
            .await
        } else {
            simple_response(StatusCode::NOT_FOUND, b"empty stream session".to_vec())
        };

        apply_cors_headers(&mut response, origin.as_deref());
        responder.respond(response);
    });
}

pub fn is_valid_thumb_filename(name: &str) -> bool {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    let valid_ext = matches!(ext, "jpg" | "jpeg" | "png" | "webp");
    valid_ext
        && stem.len() == 64
        && stem
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub(crate) async fn serve_thumbnail_file(path: PathBuf, is_head: bool) -> Response<Vec<u8>> {
    let content_type = match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        _ => "image/jpeg",
    };

    let result = tokio::task::spawn_blocking(move || -> Response<Vec<u8>> {
        let metadata = match std::fs::metadata(&path) {
            Ok(m) if m.is_file() => m,
            _ => {
                return simple_response(StatusCode::NOT_FOUND, b"thumbnail not found".to_vec());
            }
        };
        let len = metadata.len();
        let body = if is_head {
            Vec::new()
        } else {
            match std::fs::read(&path) {
                Ok(bytes) => bytes,
                Err(_) => {
                    return simple_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        b"failed to read thumbnail".to_vec(),
                    );
                }
            }
        };

        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CONTENT_LENGTH, len.to_string())
            .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .body(body)
            .unwrap_or_else(|_| Response::new(Vec::new()))
    })
    .await;

    result.unwrap_or_else(|_| {
        simple_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            b"thumbnail task failed".to_vec(),
        )
    })
}

pub(crate) async fn serve_local_file(
    path: PathBuf,
    content_type: String,
    range_spec: Option<ByteRangeSpec>,
    is_head: bool,
) -> Response<Vec<u8>> {
    let result = tokio::task::spawn_blocking(move || -> Response<Vec<u8>> {
        let mut file = match std::fs::File::open(&path) {
            Ok(f) => f,
            Err(_) => {
                return simple_response(StatusCode::NOT_FOUND, b"cached file not found".to_vec());
            }
        };

        let file_size = match file.metadata() {
            Ok(m) => m.len(),
            Err(_) => {
                return simple_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    b"failed to read file metadata".to_vec(),
                );
            }
        };

        let (status, start, end) =
            match resolve_local_range(file_size, range_spec, MAX_OPEN_RANGE_CHUNK) {
                Some(v) => v,
                None => {
                    return Response::builder()
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .header(header::CONTENT_RANGE, format!("bytes */{file_size}"))
                        .header(header::CACHE_CONTROL, "no-store")
                        .body(Vec::new())
                        .unwrap_or_else(|_| Response::new(Vec::new()));
                }
            };

        if file_size == 0 {
            return Response::builder()
                .status(status)
                .header(header::CONTENT_TYPE, content_type)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, "0")
                .header(header::CACHE_CONTROL, "no-store")
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
        }

        let target_len = match end
            .checked_sub(start)
            .and_then(|d| d.checked_add(1))
            .and_then(|n| usize::try_from(n).ok())
        {
            Some(len) => len,
            None => {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{file_size}"))
                    .header(header::CACHE_CONTROL, "no-store")
                    .body(Vec::new())
                    .unwrap_or_else(|_| Response::new(Vec::new()));
            }
        };

        let body = if is_head {
            Vec::new()
        } else {
            if file.seek(SeekFrom::Start(start)).is_err() {
                return simple_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    b"seek failed".to_vec(),
                );
            }
            let mut buffer = vec![0u8; target_len];
            let mut total_read = 0usize;
            while total_read < target_len {
                match file.read(&mut buffer[total_read..]) {
                    Ok(0) => break,
                    Ok(n) => total_read += n,
                    Err(_) => {
                        return simple_response(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            b"file read failed".to_vec(),
                        );
                    }
                }
            }
            buffer.truncate(total_read);
            buffer
        };

        let actual_len = if is_head { target_len } else { body.len() };
        if actual_len == 0 {
            if status == StatusCode::PARTIAL_CONTENT {
                return Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{file_size}"))
                    .header(header::CACHE_CONTROL, "no-store")
                    .body(Vec::new())
                    .unwrap_or_else(|_| Response::new(Vec::new()));
            }
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, content_type)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, "0")
                .header(header::CACHE_CONTROL, "no-store")
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
        }

        let actual_end = start.saturating_add((actual_len - 1) as u64);

        let mut builder = Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, actual_len.to_string())
            .header(header::CACHE_CONTROL, "no-store");

        if status == StatusCode::PARTIAL_CONTENT {
            builder = builder.header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{actual_end}/{file_size}"),
            );
        }

        builder
            .body(body)
            .unwrap_or_else(|_| Response::new(Vec::new()))
    })
    .await;

    result.unwrap_or_else(|_| {
        simple_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            b"local stream task failed".to_vec(),
        )
    })
}

enum RequestedRange {
    FromTo(u64, u64),
    Suffix(u64),
}

async fn serve_remote_stream(
    client: &reqwest::Client,
    upstream_url: &str,
    session_headers: &[(String, String)],
    default_content_type: &str,
    range_spec: Option<ByteRangeSpec>,
    is_head: bool,
) -> Response<Vec<u8>> {
    let mut current_url = match net::validate_url_syntax(upstream_url) {
        Ok(url) => url,
        Err(err) => {
            tracing::warn!(error = %err, "Blocked invalid upstream proxy URL");
            return simple_response(StatusCode::BAD_GATEWAY, b"Upstream stream failed".to_vec());
        }
    };

    let mut headers = HeaderMap::new();
    for (k, v) in session_headers {
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            headers.insert(name, val);
        }
    }
    if !headers.contains_key(reqwest::header::USER_AGENT) {
        headers.insert(
            reqwest::header::USER_AGENT,
            HeaderValue::from_static(DESKTOP_CHROME_UA),
        );
    }

    let requested_range = match range_spec {
        Some(ByteRangeSpec::FromTo { start, end }) => {
            let (s, e) = compute_bounded_range(start, end, MAX_OPEN_RANGE_CHUNK);
            if let Ok(val) = HeaderValue::from_str(&format!("bytes={s}-{e}")) {
                headers.insert(reqwest::header::RANGE, val);
            }
            Some(RequestedRange::FromTo(s, e))
        }
        Some(ByteRangeSpec::Suffix { len }) => {
            let clamped = clamp_suffix_range(len, MAX_OPEN_RANGE_CHUNK);
            if let Ok(val) = HeaderValue::from_str(&format!("bytes=-{clamped}")) {
                headers.insert(reqwest::header::RANGE, val);
            }
            Some(RequestedRange::Suffix(clamped))
        }
        None => None,
    };

    let upstream = {
        let mut hops = 0usize;
        loop {
            let req = if is_head {
                client.head(current_url.as_str())
            } else {
                client.get(current_url.as_str())
            };

            let resp = match req.headers(headers.clone()).send().await {
                Ok(res) => res,
                Err(err) => {
                    tracing::warn!(
                        url = %sanitize_url_for_log(&current_url),
                        error = %err.without_url(),
                        "Upstream stream request failed"
                    );
                    return simple_response(
                        StatusCode::BAD_GATEWAY,
                        b"Upstream stream failed".to_vec(),
                    );
                }
            };

            let status_code = resp.status().as_u16();
            if matches!(status_code, 301 | 302 | 303 | 307 | 308) {
                let Some(location) = resp
                    .headers()
                    .get(reqwest::header::LOCATION)
                    .and_then(|v| v.to_str().ok())
                else {
                    break resp;
                };

                if hops >= MAX_REDIRECT_HOPS {
                    tracing::warn!(
                        url = %sanitize_url_for_log(&current_url),
                        "Upstream stream exceeded maximum redirect hops"
                    );
                    return simple_response(
                        StatusCode::BAD_GATEWAY,
                        b"Upstream stream failed".to_vec(),
                    );
                }

                let next_url = match current_url.join(location) {
                    Ok(u) => u,
                    Err(err) => {
                        tracing::warn!(
                            url = %sanitize_url_for_log(&current_url),
                            error = %err,
                            "Upstream stream returned invalid redirect Location"
                        );
                        return simple_response(
                            StatusCode::BAD_GATEWAY,
                            b"Upstream stream failed".to_vec(),
                        );
                    }
                };

                if let Err(err) = net::validate_url_syntax(next_url.as_str()) {
                    tracing::warn!(
                        url = %sanitize_url_for_log(&next_url),
                        error = %err,
                        "Blocked unsafe upstream redirect target"
                    );
                    return simple_response(
                        StatusCode::BAD_GATEWAY,
                        b"Upstream stream failed".to_vec(),
                    );
                }

                if net::should_strip_sensitive_headers(&current_url, &next_url) {
                    headers.remove(reqwest::header::COOKIE);
                    headers.remove(reqwest::header::AUTHORIZATION);
                    headers.remove(reqwest::header::PROXY_AUTHORIZATION);
                }

                current_url = next_url;
                hops += 1;
                continue;
            }

            break resp;
        }
    };

    let upstream_status = upstream.status().as_u16();
    if is_expired_upstream_status(upstream_status) {
        return expired_response(upstream_status);
    }

    let content_type = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .unwrap_or_else(|| default_content_type.to_string());

    let upstream_content_range = upstream
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let upstream_content_length = upstream
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok());

    if is_head {
        let status = StatusCode::from_u16(upstream_status).unwrap_or(StatusCode::OK);
        let mut builder = Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CACHE_CONTROL, "no-store");
        if let Some(len) = upstream_content_length {
            builder = builder.header(header::CONTENT_LENGTH, len.to_string());
        }
        if let Some(cr) = upstream_content_range {
            builder = builder.header(header::CONTENT_RANGE, cr);
        }
        return builder
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    let body_bytes = match net::read_body_limited(upstream, MAX_NON_RANGE_SLICE_BYTES).await {
        Ok(bytes) => bytes,
        Err(err) => {
            tracing::warn!(
                url = %sanitize_url_for_log(&current_url),
                error = %err,
                "Reading upstream stream failed"
            );
            let msg = if err.contains("exceeded maximum") {
                b"Upstream response exceeded limit".as_slice()
            } else {
                b"Upstream stream failed".as_slice()
            };
            return simple_response(StatusCode::BAD_GATEWAY, msg.to_vec());
        }
    };

    if upstream_status == StatusCode::PARTIAL_CONTENT.as_u16() {
        let mut builder = Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, body_bytes.len().to_string())
            .header(header::CACHE_CONTROL, "no-store");
        if let Some(cr) = upstream_content_range {
            builder = builder.header(header::CONTENT_RANGE, cr);
        } else if let Some(RequestedRange::FromTo(s, _)) = requested_range {
            let e = s.saturating_add(body_bytes.len().saturating_sub(1) as u64);
            builder = builder.header(header::CONTENT_RANGE, format!("bytes {s}-{e}/*"));
        }
        return builder
            .body(body_bytes)
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    // If upstream ignored Range and returned 200 OK, slice in memory so Android WebView receives 206.
    if upstream_status == StatusCode::OK.as_u16() {
        if let Some(req_range) = requested_range {
            let total = body_bytes.len() as u64;
            match req_range {
                RequestedRange::FromTo(start, end) => {
                    if start >= total {
                        return Response::builder()
                            .status(StatusCode::RANGE_NOT_SATISFIABLE)
                            .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                            .header(header::CACHE_CONTROL, "no-store")
                            .body(Vec::new())
                            .unwrap_or_else(|_| Response::new(Vec::new()));
                    }
                    let clamped_end = end.min(total - 1);
                    let slice = body_bytes[start as usize..=clamped_end as usize].to_vec();
                    return Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::CONTENT_TYPE, content_type)
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::CONTENT_LENGTH, slice.len().to_string())
                        .header(
                            header::CONTENT_RANGE,
                            format!("bytes {start}-{clamped_end}/{total}"),
                        )
                        .header(header::CACHE_CONTROL, "no-store")
                        .body(slice)
                        .unwrap_or_else(|_| Response::new(Vec::new()));
                }
                RequestedRange::Suffix(clamped_len) => {
                    if total == 0 {
                        return Response::builder()
                            .status(StatusCode::RANGE_NOT_SATISFIABLE)
                            .header(header::CONTENT_RANGE, "bytes */0")
                            .header(header::CACHE_CONTROL, "no-store")
                            .body(Vec::new())
                            .unwrap_or_else(|_| Response::new(Vec::new()));
                    }
                    let start = total.saturating_sub(clamped_len);
                    let clamped_end = total - 1;
                    let slice = body_bytes[start as usize..].to_vec();
                    return Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::CONTENT_TYPE, content_type)
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::CONTENT_LENGTH, slice.len().to_string())
                        .header(
                            header::CONTENT_RANGE,
                            format!("bytes {start}-{clamped_end}/{total}"),
                        )
                        .header(header::CACHE_CONTROL, "no-store")
                        .body(slice)
                        .unwrap_or_else(|_| Response::new(Vec::new()));
                }
            }
        }
    }

    let status = StatusCode::from_u16(upstream_status).unwrap_or(StatusCode::OK);
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, body_bytes.len().to_string())
        .header(header::CACHE_CONTROL, "no-store")
        .body(body_bytes)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_range_headers() {
        assert_eq!(
            parse_range_header("bytes=0-"),
            Some(ByteRangeSpec::FromTo { start: 0, end: None })
        );
        assert_eq!(
            parse_range_header("bytes=1024-2047"),
            Some(ByteRangeSpec::FromTo {
                start: 1024,
                end: Some(2047)
            })
        );
        assert_eq!(
            parse_range_header("bytes=-512"),
            Some(ByteRangeSpec::Suffix { len: 512 })
        );
        assert_eq!(parse_range_header("bytes=200-100"), None);
        assert_eq!(parse_range_header("items=0-5"), None);
    }

    #[test]
    fn bounds_open_ended_ranges_to_chunk_limit() {
        assert_eq!(compute_bounded_range(0, None, 2048), (0, 2047));
        assert_eq!(compute_bounded_range(100, Some(500), 2048), (100, 500));
        assert_eq!(compute_bounded_range(100, Some(9999), 2048), (100, 2147));
    }

    #[test]
    fn resolves_local_file_ranges_accurately() {
        assert_eq!(
            resolve_local_range(5000, Some(ByteRangeSpec::FromTo { start: 0, end: None }), 2048),
            Some((StatusCode::PARTIAL_CONTENT, 0, 2047))
        );
        assert_eq!(
            resolve_local_range(
                5000,
                Some(ByteRangeSpec::FromTo {
                    start: 4000,
                    end: None
                }),
                2048
            ),
            Some((StatusCode::PARTIAL_CONTENT, 4000, 4999))
        );
        assert_eq!(
            resolve_local_range(5000, Some(ByteRangeSpec::Suffix { len: 500 }), 2048),
            Some((StatusCode::PARTIAL_CONTENT, 4500, 4999))
        );
        assert_eq!(
            resolve_local_range(
                5000,
                Some(ByteRangeSpec::FromTo {
                    start: 5000,
                    end: None
                }),
                2048
            ),
            None
        );
    }

    #[test]
    fn detects_expired_upstream_statuses() {
        assert!(is_expired_upstream_status(403));
        assert!(is_expired_upstream_status(410));
        assert!(is_expired_upstream_status(401));
        assert!(!is_expired_upstream_status(200));
        assert!(!is_expired_upstream_status(206));
    }

    #[tokio::test]
    async fn serves_local_file_with_206_partial_content() {
        let temp_path = std::env::temp_dir().join(format!("hermit_proxy_test_{}.mp4", Uuid::new_v4()));
        let payload: Vec<u8> = (0u8..100u8).collect();
        std::fs::write(&temp_path, &payload).unwrap();

        let resp = serve_local_file(
            temp_path.clone(),
            "video/mp4".to_string(),
            Some(ByteRangeSpec::FromTo {
                start: 10,
                end: Some(24),
            }),
            false,
        )
        .await;

        let _ = std::fs::remove_file(&temp_path);

        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            resp.headers().get(header::CONTENT_RANGE).and_then(|v| v.to_str().ok()),
            Some("bytes 10-24/100")
        );
        assert_eq!(
            resp.headers().get(header::ACCEPT_RANGES).and_then(|v| v.to_str().ok()),
            Some("bytes")
        );
        assert_eq!(resp.body().as_slice(), &payload[10..=24]);
    }

    #[test]
    fn cors_allowlist_accepts_app_origins_and_rejects_others() {
        assert_eq!(
            allowed_cors_origin(Some("tauri://localhost")),
            Some("tauri://localhost")
        );
        assert_eq!(
            allowed_cors_origin(Some("http://tauri.localhost")),
            Some("http://tauri.localhost")
        );
        assert_eq!(
            allowed_cors_origin(Some("https://tauri.localhost")),
            Some("https://tauri.localhost")
        );
        assert_eq!(
            allowed_cors_origin(Some("http://localhost:1420")),
            Some("http://localhost:1420")
        );
        assert_eq!(allowed_cors_origin(Some("https://evil.example")), None);
        assert_eq!(allowed_cors_origin(Some("null")), None);
        assert_eq!(allowed_cors_origin(None), None);
    }

    #[tokio::test]
    async fn thumbnail_response_has_single_immutable_cache_control() {
        let temp_path =
            std::env::temp_dir().join(format!("{}.jpg", "a".repeat(64)));
        std::fs::write(&temp_path, b"fake-jpeg").unwrap();

        let resp = serve_thumbnail_file(temp_path.clone(), false).await;
        let _ = std::fs::remove_file(&temp_path);

        assert_eq!(resp.status(), StatusCode::OK);
        let cache_headers: Vec<&str> = resp
            .headers()
            .get_all(header::CACHE_CONTROL)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .collect();
        assert_eq!(cache_headers.len(), 1);
        assert!(cache_headers[0].contains("immutable"));
        assert!(!cache_headers[0].contains("no-store"));
    }

    #[test]
    fn suffix_range_clamped_to_open_range_chunk() {
        assert_eq!(clamp_suffix_range(512, MAX_OPEN_RANGE_CHUNK), 512);
        assert_eq!(
            clamp_suffix_range(MAX_OPEN_RANGE_CHUNK * 10, MAX_OPEN_RANGE_CHUNK),
            MAX_OPEN_RANGE_CHUNK
        );
        assert_eq!(
            resolve_local_range(5000, Some(ByteRangeSpec::Suffix { len: 4000 }), 2048),
            Some((StatusCode::PARTIAL_CONTENT, 2952, 4999))
        );
    }

    #[tokio::test]
    async fn local_non_range_request_is_bounded_and_handles_zero_byte_file() {
        let empty_path =
            std::env::temp_dir().join(format!("hermit_proxy_empty_{}.mp4", Uuid::new_v4()));
        std::fs::write(&empty_path, b"").unwrap();
        let empty_resp = serve_local_file(
            empty_path.clone(),
            "video/mp4".to_string(),
            None,
            false,
        )
        .await;
        let empty_range_resp = serve_local_file(
            empty_path.clone(),
            "video/mp4".to_string(),
            Some(ByteRangeSpec::FromTo { start: 0, end: None }),
            false,
        )
        .await;
        let _ = std::fs::remove_file(&empty_path);

        assert_eq!(empty_resp.status(), StatusCode::OK);
        assert!(empty_resp.body().is_empty());
        assert_eq!(
            empty_resp
                .headers()
                .get(header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok()),
            Some("0")
        );
        assert_eq!(empty_range_resp.status(), StatusCode::RANGE_NOT_SATISFIABLE);

        let large_size = MAX_OPEN_RANGE_CHUNK + 128;
        let large_path =
            std::env::temp_dir().join(format!("hermit_proxy_large_{}.mp4", Uuid::new_v4()));
        std::fs::write(&large_path, vec![7u8; large_size as usize]).unwrap();
        let large_resp = serve_local_file(
            large_path.clone(),
            "video/mp4".to_string(),
            None,
            false,
        )
        .await;
        let _ = std::fs::remove_file(&large_path);

        assert_eq!(large_resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(large_resp.body().len() as u64, MAX_OPEN_RANGE_CHUNK);
        assert_eq!(
            large_resp
                .headers()
                .get(header::CONTENT_RANGE)
                .and_then(|v| v.to_str().ok()),
            Some(format!("bytes 0-{}/{}", MAX_OPEN_RANGE_CHUNK - 1, large_size).as_str())
        );
    }

    #[test]
    fn register_remote_rejects_loopback_and_non_http_urls() {
        let proxy = StreamProxyState::new();
        assert!(proxy
            .register_remote("http://127.0.0.1:8080/video.mp4".to_string(), vec![], None)
            .is_err());
        assert!(proxy
            .register_remote("http://localhost/video.mp4".to_string(), vec![], None)
            .is_err());
        assert!(proxy
            .register_remote("file:///etc/passwd".to_string(), vec![], None)
            .is_err());
        assert!(proxy
            .register_remote("https://cdn.example.com/video.mp4".to_string(), vec![], None)
            .is_ok());
    }
}
