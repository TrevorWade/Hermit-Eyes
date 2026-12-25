use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use reqwest::cookie::Jar;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::redirect::Policy;
use url::{Host, Url};

pub const MAX_HTML_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_JSON_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_CAPTION_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_THUMB_BYTES: usize = 5 * 1024 * 1024;

#[derive(Debug, Default, Clone)]
pub struct SafeDnsResolver;

impl Resolve for SafeDnsResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let trimmed = host.trim_end_matches('.').to_ascii_lowercase();
            if is_disallowed_hostname(&trimmed) {
                return Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    format!("Blocked disallowed host: {trimmed}"),
                )) as Box<dyn std::error::Error + Send + Sync>);
            }

            if let Ok(ip) = trimmed.parse::<IpAddr>() {
                if is_disallowed_ip(ip) {
                    return Err(Box::new(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        format!("Blocked disallowed IP address: {ip}"),
                    )) as Box<dyn std::error::Error + Send + Sync>);
                }
                let addrs = vec![SocketAddr::new(ip, 0)];
                return Ok(Box::new(addrs.into_iter()) as Addrs);
            }

            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((trimmed.as_str(), 0))
                .await?
                .collect();
            if addrs.is_empty() {
                return Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    format!("DNS resolution returned no addresses for {trimmed}"),
                )) as Box<dyn std::error::Error + Send + Sync>);
            }

            for addr in &addrs {
                if is_disallowed_ip(addr.ip()) {
                    return Err(Box::new(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        format!(
                            "Blocked DNS resolution to disallowed IP {} for {trimmed}",
                            addr.ip()
                        ),
                    )) as Box<dyn std::error::Error + Send + Sync>);
                }
            }

            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

fn is_disallowed_hostname(host: &str) -> bool {
    let trimmed = host.trim_end_matches('.').to_ascii_lowercase();
    trimmed.is_empty()
        || trimmed == "localhost"
        || trimmed.ends_with(".localhost")
        || trimmed.ends_with(".local")
        || trimmed.ends_with(".internal")
}

pub fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            let is_this_network = octets[0] == 0;
            let is_cgnat = octets[0] == 100 && (octets[1] & 0b1100_0000) == 64;
            let is_ietf_protocol = octets[0] == 192 && octets[1] == 0 && octets[2] == 0;
            let is_benchmark = octets[0] == 198 && (octets[1] == 18 || octets[1] == 19);
            let is_reserved = octets[0] >= 240;
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.is_multicast()
                || v4.is_documentation()
                || is_this_network
                || is_cgnat
                || is_ietf_protocol
                || is_benchmark
                || is_reserved
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_disallowed_ip(IpAddr::V4(mapped));
            }
            if let Some(compat) = v6.to_ipv4() {
                return is_disallowed_ip(IpAddr::V4(compat));
            }
            let segs = v6.segments();
            let is_unique_local = (segs[0] & 0xfe00) == 0xfc00;
            let is_link_local = (segs[0] & 0xffc0) == 0xfe80;
            let is_site_local = (segs[0] & 0xffc0) == 0xfec0;
            let is_documentation = segs[0] == 0x2001 && segs[1] == 0x0db8;
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || is_unique_local
                || is_link_local
                || is_site_local
                || is_documentation
        }
    }
}

pub fn validate_url_syntax(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw.trim()).map_err(|e| format!("Invalid URL: {e}"))?;

    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(format!("Disallowed URL scheme: {}", parsed.scheme()));
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URLs with embedded credentials are not allowed".to_string());
    }

    let host = parsed
        .host()
        .ok_or_else(|| "URL is missing a host".to_string())?;

    match host {
        Host::Domain(domain) => {
            if is_disallowed_hostname(domain) {
                return Err(format!("Disallowed host: {domain}"));
            }
            if let Ok(ip) = domain.trim_end_matches('.').parse::<IpAddr>() {
                if is_disallowed_ip(ip) {
                    return Err(format!("Disallowed IP address: {ip}"));
                }
            }
        }
        Host::Ipv4(v4) => {
            if is_disallowed_ip(IpAddr::V4(v4)) {
                return Err(format!("Disallowed IP address: {v4}"));
            }
        }
        Host::Ipv6(v6) => {
            if is_disallowed_ip(IpAddr::V6(v6)) {
                return Err(format!("Disallowed IP address: {v6}"));
            }
        }
    }

    Ok(parsed)
}

pub async fn validate_external_url(raw: &str) -> Result<Url, String> {
    let url = validate_url_syntax(raw)?;

    if let Some(Host::Domain(domain)) = url.host() {
        let port = url.port_or_known_default().unwrap_or(80);
        let addrs: Vec<SocketAddr> = tokio::net::lookup_host((domain, port))
            .await
            .map_err(|e| format!("DNS resolution failed for host '{domain}': {e}"))?
            .collect();

        if addrs.is_empty() {
            return Err(format!("DNS resolution returned no addresses for '{domain}'"));
        }

        for addr in addrs {
            if is_disallowed_ip(addr.ip()) {
                return Err(format!(
                    "Host '{domain}' resolved to disallowed IP address {}",
                    addr.ip()
                ));
            }
        }
    }

    Ok(url)
}

pub fn build_safe_client(
    connect_timeout: Duration,
    timeout: Duration,
    cookie_jar: Option<Arc<Jar>>,
    redirect_trail: Option<Arc<Mutex<Vec<String>>>>,
    max_redirects: usize,
) -> Result<reqwest::Client, reqwest::Error> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(connect_timeout)
        .timeout(timeout)
        .dns_resolver(Arc::new(SafeDnsResolver));

    if let Some(jar) = cookie_jar {
        builder = builder.cookie_provider(jar);
    }

    builder = builder.redirect(Policy::custom(move |attempt| {
        if attempt.previous().len() >= max_redirects {
            return attempt.stop();
        }
        if let Err(reason) = validate_url_syntax(attempt.url().as_str()) {
            return attempt.error(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                reason,
            ));
        }
        if let Some(ref trail) = redirect_trail {
            if let Ok(mut guard) = trail.lock() {
                guard.push(attempt.url().to_string());
            }
        }
        attempt.follow()
    }));

    builder.build()
}

pub async fn read_body_limited(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    if let Some(content_length) = response.content_length() {
        if content_length > max_bytes as u64 {
            return Err(format!(
                "Response body exceeded maximum allowed size of {max_bytes} bytes (Content-Length: {content_length})"
            ));
        }
    }

    let initial_cap = response
        .content_length()
        .map(|len| (len as usize).min(max_bytes).min(64 * 1024))
        .unwrap_or(0);
    let mut buf = Vec::with_capacity(initial_cap);

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Failed reading response body: {}", e.without_url()))?
    {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(format!(
                "Response body exceeded maximum allowed size of {max_bytes} bytes"
            ));
        }
        buf.extend_from_slice(&chunk);
    }

    Ok(buf)
}

pub async fn read_text_limited(
    response: reqwest::Response,
    max_bytes: usize,
) -> Result<String, String> {
    let bytes = read_body_limited(response, max_bytes).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

pub fn should_strip_sensitive_headers(from: &Url, to: &Url) -> bool {
    !from.scheme().eq_ignore_ascii_case(to.scheme())
        || from.host_str().map(|h| h.to_ascii_lowercase())
            != to.host_str().map(|h| h.to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn is_disallowed_ip_blocks_private_special_and_mapped_ranges() {
        let disallowed = [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "224.0.0.1",
            "::1",
            "fe80::1",
            "fc00::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
        ];
        for raw in disallowed {
            let ip: IpAddr = raw.parse().unwrap();
            assert!(is_disallowed_ip(ip), "expected disallowed for {raw}");
        }

        let allowed = ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"];
        for raw in allowed {
            let ip: IpAddr = raw.parse().unwrap();
            assert!(!is_disallowed_ip(ip), "expected allowed for {raw}");
        }
    }

    #[test]
    fn validate_url_syntax_rejects_unsafe_urls_and_accepts_public_https() {
        let rejected = [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "http://localhost:8080/",
            "http://127.0.0.1/a",
            "http://[::ffff:127.0.0.1]/a",
            "https://user:pass@example.com/",
        ];
        for raw in rejected {
            assert!(
                validate_url_syntax(raw).is_err(),
                "expected rejection for {raw}"
            );
        }

        let ok = validate_url_syntax("https://www.youtube.com/shorts/abc").unwrap();
        assert_eq!(ok.as_str(), "https://www.youtube.com/shorts/abc");
    }

    #[test]
    fn should_strip_sensitive_headers_detects_scheme_or_host_change() {
        let base = Url::parse("https://www.tiktok.com/video/123").unwrap();
        let same_origin = Url::parse("https://www.tiktok.com/video/456").unwrap();
        let diff_host = Url::parse("https://cdn.tiktokcdn.com/video.mp4").unwrap();
        let diff_scheme = Url::parse("http://www.tiktok.com/video/456").unwrap();

        assert!(!should_strip_sensitive_headers(&base, &same_origin));
        assert!(should_strip_sensitive_headers(&base, &diff_host));
        assert!(should_strip_sensitive_headers(&base, &diff_scheme));
    }

    #[tokio::test]
    async fn read_body_limited_enforces_limit_with_and_without_content_length() {
        // Case 1: within limit
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut req_buf = [0u8; 512];
            let _ = socket.read(&mut req_buf).await;
            let body = "hello world";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = socket.write_all(resp.as_bytes()).await;
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let resp = client
            .get(format!("http://{addr}/ok"))
            .send()
            .await
            .unwrap();
        let bytes = read_body_limited(resp, 32).await.unwrap();
        assert_eq!(bytes, b"hello world");

        // Case 2: chunked response exceeding max_bytes without Content-Length
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut req_buf = [0u8; 512];
            let _ = socket.read(&mut req_buf).await;
            let header = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
            let _ = socket.write_all(header.as_bytes()).await;
            let chunk = b"0123456789abcdef"; // 16 bytes
            for _ in 0..4 {
                let frame = format!("{:x}\r\n", chunk.len());
                let _ = socket.write_all(frame.as_bytes()).await;
                let _ = socket.write_all(chunk).await;
                let _ = socket.write_all(b"\r\n").await;
            }
            let _ = socket.write_all(b"0\r\n\r\n").await;
        });

        let resp = client
            .get(format!("http://{addr}/chunked"))
            .send()
            .await
            .unwrap();
        let err = read_body_limited(resp, 32).await.unwrap_err();
        assert!(
            err.contains("exceeded maximum"),
            "unexpected error message: {err}"
        );

        // Case 3: Content-Length exceeding max_bytes
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut req_buf = [0u8; 512];
            let _ = socket.read(&mut req_buf).await;
            let body = vec![b'x'; 64];
            let header = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = socket.write_all(header.as_bytes()).await;
            let _ = socket.write_all(&body).await;
        });

        let resp = client
            .get(format!("http://{addr}/large"))
            .send()
            .await
            .unwrap();
        let err = read_body_limited(resp, 32).await.unwrap_err();
        assert!(
            err.contains("exceeded maximum"),
            "unexpected error message: {err}"
        );
    }

    #[tokio::test]
    async fn read_body_limited_error_strips_url_query_string() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut req_buf = [0u8; 512];
            let _ = socket.read(&mut req_buf).await;
            let header = "HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\nshort";
            let _ = socket.write_all(header.as_bytes()).await;
            let _ = socket.shutdown().await;
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let resp = client
            .get(format!("http://{addr}/stream?sig=TOP_SECRET_TOKEN&exp=999"))
            .send()
            .await
            .unwrap();
        let err = read_body_limited(resp, 256).await.unwrap_err();
        assert!(
            err.contains("Failed reading response body"),
            "unexpected error message: {err}"
        );
        assert!(
            !err.contains("TOP_SECRET_TOKEN") && !err.contains("sig="),
            "error leaked query string: {err}"
        );
    }
}
