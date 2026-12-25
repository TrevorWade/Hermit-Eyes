use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use regex::Regex;
use reqwest::cookie::{CookieStore, Jar};
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, ACCEPT_LANGUAGE, USER_AGENT};
use scraper::{Html, Selector};
use url::Url;

use crate::models::{Platform, ResolverError};
use crate::net::{build_safe_client, read_text_limited, validate_url_syntax, MAX_HTML_BYTES};

pub const DESKTOP_CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

static RE_FIRST_URL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"https?://[^\s<>"'`]+"#).expect("valid URL regex"));

#[derive(Debug, Clone, Default)]
pub struct OgMetadata {
    pub title: Option<String>,
    pub description: Option<String>,
    pub image: Option<String>,
    pub video: Option<String>,
    pub url: Option<String>,
    pub html_title: Option<String>,
}

pub fn extract_first_url(raw: &str) -> Option<String> {
    for mat in RE_FIRST_URL.find_iter(raw) {
        let trimmed = mat.as_str().trim_end_matches([
            '.', ',', ')', ']', '}', ';', ':', '!', '?', '\'', '"',
        ]);
        if let Ok(parsed) = Url::parse(trimmed) {
            if matches!(parsed.scheme(), "http" | "https") && parsed.host_str().is_some() {
                return Some(parsed.to_string());
            }
        }
    }
    None
}

fn host_matches(host: &str, domain: &str) -> bool {
    host == domain || host.ends_with(&format!(".{domain}"))
}

pub fn detect_platform(url: &Url) -> Option<Platform> {
    let host = url.host_str()?.to_ascii_lowercase();

    if host_matches(&host, "tiktok.com") {
        return Some(Platform::TikTok);
    }
    if host_matches(&host, "instagram.com")
        || host_matches(&host, "instagr.am")
        || host_matches(&host, "ddinstagram.com")
    {
        return Some(Platform::Instagram);
    }
    if host_matches(&host, "youtube.com")
        || host_matches(&host, "youtu.be")
        || host_matches(&host, "youtube-nocookie.com")
    {
        return Some(Platform::YouTubeShorts);
    }
    if host_matches(&host, "facebook.com")
        || host_matches(&host, "fb.watch")
        || host_matches(&host, "fb.com")
    {
        return Some(Platform::FacebookReels);
    }

    None
}

pub fn is_short_redirect_url(url: &Url) -> bool {
    let host = match url.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return false,
    };
    let path = url.path().to_ascii_lowercase();

    if host == "vm.tiktok.com"
        || host == "vt.tiktok.com"
        || host == "t.tiktok.com"
        || (host_matches(&host, "tiktok.com") && path.starts_with("/t/"))
    {
        return true;
    }
    if host_matches(&host, "fb.watch")
        || (host_matches(&host, "facebook.com") && path.starts_with("/share/"))
    {
        return true;
    }
    if host_matches(&host, "instagr.am")
        || (host_matches(&host, "instagram.com") && path.starts_with("/share/"))
    {
        return true;
    }
    if host == "youtu.be" {
        return true;
    }
    false
}

pub fn unescape_json_url(raw: &str) -> String {
    let wrapped = format!("\"{raw}\"");
    let decoded = serde_json::from_str::<String>(&wrapped).unwrap_or_else(|_| raw.to_string());
    let mut out = if decoded.contains(r"\/") || decoded.contains(r"\u00") || decoded.contains(r"\\") {
        let wrapped_again = format!("\"{decoded}\"");
        serde_json::from_str::<String>(&wrapped_again).unwrap_or(decoded)
    } else {
        decoded
    };
    out = out
        .replace(r"\\\/", "/")
        .replace(r"\\/", "/")
        .replace(r"\/", "/")
        .replace(r"\\u002F", "/")
        .replace(r"\\u002f", "/")
        .replace(r"\\u0026", "&")
        .replace(r"\\u003D", "=")
        .replace(r"\\u003d", "=")
        .replace(r"\\u003F", "?")
        .replace(r"\\u003f", "?")
        .replace(r"\\u0025", "%")
        .replace(r"\u002F", "/")
        .replace(r"\u002f", "/")
        .replace(r"\u0026", "&")
        .replace(r"\u003D", "=")
        .replace(r"\u003d", "=")
        .replace(r"\u003F", "?")
        .replace(r"\u003f", "?")
        .replace(r"\u0025", "%")
        .replace(r#"\""#, "\"")
        .replace("&amp;", "&");
    if out.starts_with("//") {
        out = format!("https:{out}");
    }
    out
}

pub fn encode_url_component(input: &str) -> String {
    url::form_urlencoded::byte_serialize(input.as_bytes()).collect()
}

pub fn extract_og_meta(html: &str) -> OgMetadata {
    let document = Html::parse_document(html);
    extract_og_meta_from_doc(&document)
}

pub fn extract_og_meta_from_doc(document: &Html) -> OgMetadata {
    let mut meta = OgMetadata::default();

    if let Ok(meta_sel) = Selector::parse("meta") {
        for el in document.select(&meta_sel) {
            let prop = el
                .value()
                .attr("property")
                .or_else(|| el.value().attr("name"))
                .unwrap_or_default()
                .to_ascii_lowercase();
            let content = match el.value().attr("content") {
                Some(c) if !c.trim().is_empty() => c.trim().to_string(),
                _ => continue,
            };

            match prop.as_str() {
                "og:title" => meta.title = Some(content),
                "twitter:title" if meta.title.is_none() => meta.title = Some(content),
                "og:description" | "description" if meta.description.is_none() => {
                    meta.description = Some(content);
                }
                "og:image" | "twitter:image" if meta.image.is_none() => {
                    meta.image = Some(content);
                }
                "og:video:secure_url" => meta.video = Some(content),
                "og:video" if meta.video.is_none() => meta.video = Some(content),
                "og:url" => meta.url = Some(content),
                _ => {}
            }
        }
    }

    if let Ok(title_sel) = Selector::parse("title") {
        if let Some(el) = document.select(&title_sel).next() {
            let text = el.text().collect::<String>().trim().to_string();
            if !text.is_empty() {
                meta.html_title = Some(text);
            }
        }
    }

    meta
}

pub fn default_browser_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(USER_AGENT, HeaderValue::from_static(DESKTOP_CHROME_UA));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static(
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        ),
    );
    headers.insert(
        ACCEPT_LANGUAGE,
        HeaderValue::from_static("en-US,en;q=0.9"),
    );
    headers
}

pub fn classify_reqwest_error(context: &str, err: &reqwest::Error) -> ResolverError {
    if err.is_connect() || err.is_timeout() {
        ResolverError::OfflineOrNetwork(format!("{context}: {err}"))
    } else {
        ResolverError::NetworkError(format!("{context}: {err}"))
    }
}

pub fn classify_http_status(status: u16, detail: &str) -> Option<ResolverError> {
    match status {
        429 => Some(ResolverError::RateLimited(detail.to_string())),
        401 | 403 | 404 | 410 => Some(ResolverError::PrivateOrRemoved(detail.to_string())),
        _ => None,
    }
}

pub fn build_http_client(
    cookie_jar: Option<Arc<Jar>>,
    redirect_trail: Option<Arc<Mutex<Vec<String>>>>,
) -> Result<reqwest::Client, ResolverError> {
    build_safe_client(
        Duration::from_secs(12),
        Duration::from_secs(20),
        cookie_jar,
        redirect_trail,
        10,
    )
    .map_err(|e| ResolverError::NetworkError(format!("failed to build http client: {e}")))
}

fn is_security_or_redirect_error(err: &reqwest::Error) -> bool {
    if err.is_redirect() {
        return true;
    }
    let mut current: Option<&(dyn std::error::Error + 'static)> = Some(err);
    while let Some(source) = current {
        if let Some(io_err) = source.downcast_ref::<std::io::Error>() {
            if io_err.kind() == std::io::ErrorKind::PermissionDenied {
                return true;
            }
        }
        current = source.source();
    }
    let msg = err.to_string();
    msg.contains("Blocked disallowed")
        || msg.contains("Blocked DNS resolution")
        || msg.contains("Disallowed URL scheme")
        || msg.contains("Disallowed host")
        || msg.contains("Disallowed IP address")
        || msg.contains("embedded credentials")
}

fn reset_redirect_trail_for_retry(redirect_trail: Option<&Arc<Mutex<Vec<String>>>>, url: &str) {
    if let Some(trail) = redirect_trail {
        if let Ok(mut guard) = trail.lock() {
            guard.clear();
            guard.push(url.to_string());
        }
    }
}

pub async fn resolve_redirect_location_only(
    client: &reqwest::Client,
    url: &str,
    headers: HeaderMap,
    redirect_trail: Option<&Arc<Mutex<Vec<String>>>>,
) -> Result<(Url, Vec<String>, u16), ResolverError> {
    let validated = validate_url_syntax(url).map_err(ResolverError::InvalidInput)?;
    resolve_redirect_location_inner(client, validated.as_str(), headers, redirect_trail).await
}

async fn resolve_redirect_location_inner(
    client: &reqwest::Client,
    url: &str,
    headers: HeaderMap,
    redirect_trail: Option<&Arc<Mutex<Vec<String>>>>,
) -> Result<(Url, Vec<String>, u16), ResolverError> {
    if let Some(trail) = redirect_trail {
        if let Ok(mut guard) = trail.lock() {
            if guard.is_empty() {
                guard.push(url.to_string());
            }
        }
    }

    let head_result = client.head(url).headers(headers.clone()).send().await;
    let response = match head_result {
        Ok(resp) if resp.url().as_str() != url || resp.status().is_success() => resp,
        Ok(resp) => {
            drop(resp);
            reset_redirect_trail_for_retry(redirect_trail, url);
            client
                .get(url)
                .headers(headers)
                .send()
                .await
                .map_err(|e| classify_reqwest_error(&format!("GET {url} failed"), &e))?
        }
        Err(err) if is_security_or_redirect_error(&err) => {
            return Err(classify_reqwest_error(&format!("HEAD {url} blocked"), &err));
        }
        Err(_) => {
            reset_redirect_trail_for_retry(redirect_trail, url);
            client
                .get(url)
                .headers(headers)
                .send()
                .await
                .map_err(|e| classify_reqwest_error(&format!("GET {url} failed"), &e))?
        }
    };

    let status = response.status().as_u16();
    let final_url = response.url().clone();
    drop(response);

    let mut chain = if let Some(trail) = redirect_trail {
        trail.lock().map(|g| g.clone()).unwrap_or_default()
    } else {
        vec![url.to_string()]
    };

    if chain.last().map(|s| s.as_str()) != Some(final_url.as_str()) {
        chain.push(final_url.to_string());
    }

    Ok((final_url, chain, status))
}

pub async fn follow_redirects_with_body(
    client: &reqwest::Client,
    url: &str,
    headers: HeaderMap,
    redirect_trail: Option<&Arc<Mutex<Vec<String>>>>,
) -> Result<(Url, Vec<String>, u16, String), ResolverError> {
    let validated = validate_url_syntax(url).map_err(ResolverError::InvalidInput)?;
    let url = validated.as_str();

    if let Some(trail) = redirect_trail {
        if let Ok(mut guard) = trail.lock() {
            if guard.is_empty() {
                guard.push(url.to_string());
            }
        }
    }

    let response = client
        .get(url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| classify_reqwest_error(&format!("GET {url} failed"), &e))?;

    let status = response.status().as_u16();
    let final_url = response.url().clone();
    let body = read_text_limited(response, MAX_HTML_BYTES)
        .await
        .map_err(|e| ResolverError::NetworkError(format!("reading body from {final_url} failed: {e}")))?;

    let mut chain = if let Some(trail) = redirect_trail {
        trail.lock().map(|g| g.clone()).unwrap_or_default()
    } else {
        vec![url.to_string()]
    };

    if chain.last().map(|s| s.as_str()) != Some(final_url.as_str()) {
        chain.push(final_url.to_string());
    }

    Ok((final_url, chain, status, body))
}

pub fn collect_cookies_for_url(jar: &Jar, url_str: &str) -> Option<String> {
    let parsed = Url::parse(url_str).ok()?;
    let header_val = jar.cookies(&parsed)?;
    let s = header_val.to_str().ok()?.trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_first_url_from_share_copy() {
        let raw = "Check out this crazy clip! https://www.tiktok.com/t/ZP8AbCdEf/ #fyp";
        assert_eq!(
            extract_first_url(raw).as_deref(),
            Some("https://www.tiktok.com/t/ZP8AbCdEf/")
        );

        let raw2 = "Watch (https://youtu.be/dQw4w9WgXcQ?si=test).";
        assert_eq!(
            extract_first_url(raw2).as_deref(),
            Some("https://youtu.be/dQw4w9WgXcQ?si=test")
        );
    }

    #[test]
    fn detects_all_four_platforms() {
        let cases = [
            ("https://www.tiktok.com/t/ZP812345/", Some(Platform::TikTok)),
            ("https://vm.tiktok.com/ZM8abc/", Some(Platform::TikTok)),
            ("https://www.instagram.com/reel/C123456/", Some(Platform::Instagram)),
            ("https://instagr.am/p/C123456/", Some(Platform::Instagram)),
            ("https://www.youtube.com/shorts/abc123DEF45", Some(Platform::YouTubeShorts)),
            ("https://youtu.be/abc123DEF45", Some(Platform::YouTubeShorts)),
            ("https://fb.watch/xyz123/", Some(Platform::FacebookReels)),
            ("https://www.facebook.com/reel/987654321/", Some(Platform::FacebookReels)),
            ("https://notinstagram.com/reel/123", None),
            ("https://example.com/video", None),
        ];

        for (raw, expected) in cases {
            let parsed = Url::parse(raw).unwrap();
            assert_eq!(detect_platform(&parsed), expected, "failed for {raw}");
        }
    }

    #[test]
    fn unescapes_embedded_json_urls() {
        let escaped = r"https:\/\/video.xx.fbcdn.net\/v\/t42.1790-2\/clip.mp4?_nc_cat=1\u0026ccb=1-7\u0026_nc_sid=5a057b";
        assert_eq!(
            unescape_json_url(escaped),
            "https://video.xx.fbcdn.net/v/t42.1790-2/clip.mp4?_nc_cat=1&ccb=1-7&_nc_sid=5a057b"
        );

        let double_escaped = r"https:\\\/\\\/scontent.cdninstagram.com\\\/v\\\/reel.mp4?oe=abc\\u0026oh=xyz";
        assert_eq!(
            unescape_json_url(double_escaped),
            "https://scontent.cdninstagram.com/v/reel.mp4?oe=abc&oh=xyz"
        );
    }

    #[test]
    fn extracts_og_metadata_from_html() {
        let html = r#"
        <!doctype html>
        <html>
          <head>
            <title>Fallback Page Title</title>
            <meta property="og:title" content="Test Reel Title" />
            <meta property="og:description" content="Cool reel description" />
            <meta property="og:image" content="https://cdn.example.com/thumb.jpg" />
            <meta property="og:video:secure_url" content="https://cdn.example.com/video.mp4" />
          </head>
        </html>
        "#;
        let meta = extract_og_meta(html);
        assert_eq!(meta.title.as_deref(), Some("Test Reel Title"));
        assert_eq!(meta.description.as_deref(), Some("Cool reel description"));
        assert_eq!(meta.image.as_deref(), Some("https://cdn.example.com/thumb.jpg"));
        assert_eq!(meta.video.as_deref(), Some("https://cdn.example.com/video.mp4"));
        assert_eq!(meta.html_title.as_deref(), Some("Fallback Page Title"));
    }

    #[test]
    fn classifies_http_error_statuses() {
        assert!(matches!(
            classify_http_status(404, "missing"),
            Some(ResolverError::PrivateOrRemoved(_))
        ));
        assert!(matches!(
            classify_http_status(410, "gone"),
            Some(ResolverError::PrivateOrRemoved(_))
        ));
        assert!(matches!(
            classify_http_status(429, "throttled"),
            Some(ResolverError::RateLimited(_))
        ));
        assert!(classify_http_status(200, "ok").is_none());
    }

    #[tokio::test]
    async fn redirect_helpers_reject_loopback_literal_ip_immediately() {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let trail = Arc::new(Mutex::new(Vec::new()));

        for bad_url in [
            "http://127.0.0.1/",
            "http://[::ffff:127.0.0.1]/",
            "file:///etc/passwd",
        ] {
            let err1 = resolve_redirect_location_only(&client, bad_url, HeaderMap::new(), Some(&trail))
                .await
                .unwrap_err();
            assert!(
                matches!(err1, ResolverError::InvalidInput(_)),
                "expected InvalidInput from resolve_redirect_location_only for {bad_url}, got {err1:?}"
            );

            let err2 = follow_redirects_with_body(&client, bad_url, HeaderMap::new(), Some(&trail))
                .await
                .unwrap_err();
            assert!(
                matches!(err2, ResolverError::InvalidInput(_)),
                "expected InvalidInput from follow_redirects_with_body for {bad_url}, got {err2:?}"
            );
        }
        assert!(trail.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn head_redirect_ssrf_error_does_not_retry_with_get() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let methods = Arc::new(Mutex::new(Vec::<String>::new()));
        let methods_srv = methods.clone();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_srv = hits.clone();

        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                hits_srv.fetch_add(1, Ordering::SeqCst);
                let mut buf = [0u8; 512];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let first_line = String::from_utf8_lossy(&buf[..n])
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                let method = first_line.split_whitespace().next().unwrap_or("").to_string();
                methods_srv.lock().unwrap().push(method);
                let resp = "HTTP/1.1 302 Found\r\nLocation: http://169.254.169.254/latest/meta-data/\r\nConnection: close\r\n\r\n";
                let _ = socket.write_all(resp.as_bytes()).await;
            }
        });

        let trail = Arc::new(Mutex::new(Vec::new()));
        let trail_cb = trail.clone();
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::custom(move |attempt| {
                if let Err(reason) = validate_url_syntax(attempt.url().as_str()) {
                    return attempt.error(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        reason,
                    ));
                }
                trail_cb.lock().unwrap().push(attempt.url().to_string());
                attempt.follow()
            }))
            .build()
            .unwrap();

        let url = format!("http://{addr}/start");
        let err = resolve_redirect_location_inner(&client, &url, HeaderMap::new(), Some(&trail))
            .await
            .unwrap_err();
        assert!(matches!(err, ResolverError::NetworkError(_)), "got {err:?}");
        assert_eq!(hits.load(Ordering::SeqCst), 1, "HEAD error must not retry with GET");
        assert_eq!(*methods.lock().unwrap(), vec!["HEAD".to_string()]);
    }

    #[tokio::test]
    async fn head_405_falls_back_to_get_without_duplicate_trail_entries() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let methods = Arc::new(Mutex::new(Vec::<String>::new()));
        let methods_srv = methods.clone();

        tokio::spawn(async move {
            for _ in 0..2 {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let mut buf = [0u8; 512];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let first_line = String::from_utf8_lossy(&buf[..n])
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                let method = first_line.split_whitespace().next().unwrap_or("").to_string();
                methods_srv.lock().unwrap().push(method.clone());
                let resp = if method == "HEAD" {
                    "HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n"
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"
                };
                let _ = socket.write_all(resp.as_bytes()).await;
            }
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let trail = Arc::new(Mutex::new(Vec::new()));
        let url = format!("http://{addr}/short");
        let (final_url, chain, status) =
            resolve_redirect_location_inner(&client, &url, HeaderMap::new(), Some(&trail))
                .await
                .unwrap();

        assert_eq!(status, 200);
        assert_eq!(final_url.as_str(), url);
        assert_eq!(chain, vec![url.clone()]);
        assert_eq!(
            *methods.lock().unwrap(),
            vec!["HEAD".to_string(), "GET".to_string()]
        );
    }
}
