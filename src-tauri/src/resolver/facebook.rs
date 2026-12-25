use std::future::Future;
use std::pin::Pin;
use std::sync::LazyLock;

use regex::Regex;
use reqwest::header::{HeaderName, HeaderValue, REFERER};
use url::Url;

use crate::models::{Platform, ResolveDiagnostics, ResolverError};
use crate::net::validate_url_syntax;
use crate::resolver::captions::ExtractedSubtitle;
use crate::resolver::url_utils::{
    default_browser_headers, encode_url_component, extract_og_meta, follow_redirects_with_body,
    unescape_json_url, DESKTOP_CHROME_UA,
};
use crate::resolver::{ExtractedStream, ExtractedVideo, PlatformExtractor, ResolveContext};

static RE_FB_REEL_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/(?:reel|reels|videos)/(\d+)").expect("valid fb reel id regex"));

static RE_FB_STREAM_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r#""browser_native_hd_url"\s*:\s*"([^"]+)""#,
        r#""playable_url_quality_hd"\s*:\s*"([^"]+)""#,
        r#""browser_native_sd_url"\s*:\s*"([^"]+)""#,
        r#""playable_url"\s*:\s*"([^"]+)""#,
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid fb stream regex"))
    .collect()
});

static RE_FB_VIDEO_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""video_id"\s*:\s*"(\d+)""#).expect("valid fb video_id regex"));

static RE_FB_DURATION_MS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#""playable_duration_in_ms"\s*:\s*(\d+)"#).expect("valid fb duration regex")
});

static RE_FB_OWNER_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#""owner"\s*:\s*\{[^}]*?"name"\s*:\s*"([^"]+)""#).expect("valid fb owner regex")
});

static RE_FB_CAPTION_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r#""captions_url"\s*:\s*"([^"]+)""#,
        r#""subtitle_url"\s*:\s*"([^"]+)""#,
        r#""subtitles_url"\s*:\s*"([^"]+)""#,
        r#""caption_url"\s*:\s*"([^"]+)""#,
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid fb caption regex"))
    .collect()
});

pub struct FacebookExtractor;

#[derive(Debug, Default)]
pub(crate) struct FacebookParsed {
    pub title: Option<String>,
    pub author_name: Option<String>,
    pub thumbnail_url: Option<String>,
    pub duration_secs: Option<f64>,
    pub video_url: Option<String>,
    pub video_id: Option<String>,
    pub subtitle_tracks: Vec<ExtractedSubtitle>,
}

impl PlatformExtractor for FacebookExtractor {
    fn platform(&self) -> Platform {
        Platform::FacebookReels
    }

    fn extract<'a>(
        &'a self,
        ctx: &'a ResolveContext<'a>,
    ) -> Pin<Box<dyn Future<Output = Result<ExtractedVideo, ResolverError>> + Send + 'a>> {
        Box::pin(async move {
            let mut notes = Vec::new();
            let mut headers = default_browser_headers();
            headers.insert(REFERER, HeaderValue::from_static("https://www.facebook.com/"));
            for (k, v) in [
                ("sec-fetch-mode", "navigate"),
                ("sec-fetch-site", "none"),
                ("sec-fetch-dest", "document"),
                ("sec-fetch-user", "?1"),
            ] {
                if let (Ok(name), Ok(val)) = (HeaderName::from_bytes(k.as_bytes()), HeaderValue::from_str(v)) {
                    headers.insert(name, val);
                }
            }

            let (final_url, redirect_chain, status, html) = follow_redirects_with_body(
                ctx.client,
                ctx.original_url,
                headers,
                Some(ctx.redirect_trail),
            )
            .await?;

            notes.push(format!("resolved Facebook page status={status} url={final_url}"));

            let parsed = parse_facebook_html(&html);
            let og = extract_og_meta(&html);

            let video_id = extract_facebook_reel_id(&final_url)
                .or_else(|| parsed.video_id.clone())
                .or_else(|| {
                    og.url
                        .as_deref()
                        .and_then(|u| Url::parse(u).ok())
                        .and_then(|u| extract_facebook_reel_id(&u))
                })
                .unwrap_or_else(|| fallback_fb_id(&final_url));

            let canonical_url = if video_id.chars().all(|c| c.is_ascii_digit()) && !video_id.is_empty() {
                format!("https://www.facebook.com/reel/{video_id}")
            } else {
                strip_tracking_query(&final_url)
            };

            let embed_url = format!(
                "https://www.facebook.com/plugins/video.php?href={}&show_text=false&autoplay=true",
                encode_url_component(&canonical_url)
            );

            let title = parsed
                .title
                .or(og.title)
                .or(og.description)
                .or(og.html_title)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("Facebook Reel {video_id}"));

            let thumbnail_url = parsed
                .thumbnail_url
                .or(og.image)
                .filter(|u| validate_url_syntax(u).is_ok());

            let direct_stream = parsed
                .video_url
                .filter(|u| validate_url_syntax(u).is_ok())
                .map(|stream_url| {
                    notes.push("extracted Facebook native HD/SD stream URL".to_string());
                    ExtractedStream {
                        url: stream_url,
                        headers: vec![
                            ("User-Agent".to_string(), DESKTOP_CHROME_UA.to_string()),
                            ("Referer".to_string(), "https://www.facebook.com/".to_string()),
                        ],
                        content_type: Some("video/mp4".to_string()),
                    }
                });

            if direct_stream.is_none() {
                notes.push("no browser_native_*_url in HTML; using Facebook plugins/video.php embed fallback".to_string());
            }

            let subtitle_tracks = parsed
                .subtitle_tracks
                .into_iter()
                .map(|mut t| {
                    t.headers = vec![
                        ("User-Agent".to_string(), DESKTOP_CHROME_UA.to_string()),
                        ("Referer".to_string(), "https://www.facebook.com/".to_string()),
                    ];
                    t
                })
                .collect();

            Ok(ExtractedVideo {
                canonical_url,
                platform_video_id: video_id,
                title,
                author_name: parsed.author_name,
                author_handle: None,
                thumbnail_url,
                duration_secs: parsed.duration_secs,
                direct_stream,
                embed_url,
                subtitle_tracks,
                diagnostics: ResolveDiagnostics {
                    redirect_chain,
                    extractor_notes: notes,
                    http_status: Some(status),
                    direct_stream_found: false,
                },
            })
        })
    }
}

pub fn extract_facebook_reel_id(url: &Url) -> Option<String> {
    if let Some(cap) = RE_FB_REEL_ID.captures(url.path()) {
        return cap.get(1).map(|m| m.as_str().to_string());
    }
    for (k, v) in url.query_pairs() {
        if k == "v" && v.chars().all(|c| c.is_ascii_digit()) && !v.is_empty() {
            return Some(v.to_string());
        }
    }
    None
}

fn fallback_fb_id(url: &Url) -> String {
    url.path()
        .trim_matches('/')
        .replace('/', "_")
        .chars()
        .take(40)
        .collect()
}

fn strip_tracking_query(url: &Url) -> String {
    let mut cleaned = url.clone();
    cleaned.set_query(None);
    cleaned.set_fragment(None);
    cleaned.to_string()
}

pub(crate) fn parse_facebook_html(html: &str) -> FacebookParsed {
    let mut out = FacebookParsed::default();
    let og = extract_og_meta(html);

    for re in RE_FB_STREAM_PATTERNS.iter() {
        if let Some(cap) = re.captures(html) {
            if let Some(m) = cap.get(1) {
                let candidate = unescape_json_url(m.as_str());
                if validate_url_syntax(&candidate).is_ok() {
                    out.video_url = Some(candidate);
                    break;
                }
            }
        }
    }

    if out.video_url.is_none() {
        out.video_url = og
            .video
            .map(|v| unescape_json_url(&v))
            .filter(|v| validate_url_syntax(v).is_ok());
    }

    if let Some(cap) = RE_FB_VIDEO_ID.captures(html) {
        out.video_id = cap.get(1).map(|m| m.as_str().to_string());
    }

    if let Some(cap) = RE_FB_DURATION_MS.captures(html) {
        if let Some(ms) = cap.get(1).and_then(|m| m.as_str().parse::<f64>().ok()) {
            out.duration_secs = Some((ms / 1000.0 * 10.0).round() / 10.0);
        }
    }

    if let Some(cap) = RE_FB_OWNER_NAME.captures(html) {
        out.author_name = cap.get(1).map(|m| m.as_str().to_string());
    }

    for re in RE_FB_CAPTION_PATTERNS.iter() {
        for cap in re.captures_iter(html) {
            if let Some(m) = cap.get(1) {
                let clean = unescape_json_url(m.as_str()).replace("&amp;", "&");
                if validate_url_syntax(&clean).is_ok()
                    && !out.subtitle_tracks.iter().any(|t| t.url == clean)
                {
                    let idx = out.subtitle_tracks.len();
                    out.subtitle_tracks.push(ExtractedSubtitle {
                        id: format!("fb-{idx}-captions"),
                        url: clean,
                        language: "und".to_string(),
                        label: "Captions".to_string(),
                        is_auto_generated: false,
                        headers: Vec::new(),
                    });
                }
            }
        }
    }

    out.thumbnail_url = og
        .image
        .map(|u| unescape_json_url(&u))
        .filter(|u| validate_url_syntax(u).is_ok());
    out.title = og.title.or(og.description);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_facebook_reel_ids() {
        let u1 = Url::parse("https://www.facebook.com/reel/123456789012345/?mibextid=rS40aB7S9Ucbxw6v").unwrap();
        assert_eq!(extract_facebook_reel_id(&u1).as_deref(), Some("123456789012345"));

        let u2 = Url::parse("https://m.facebook.com/watch/?v=998877665544").unwrap();
        assert_eq!(extract_facebook_reel_id(&u2).as_deref(), Some("998877665544"));
    }

    #[test]
    fn parses_facebook_native_hd_fixture() {
        let fixture = r#"
        <!doctype html>
        <html>
          <head>
            <meta property="og:title" content="Neon City Timelapse Reel" />
            <meta property="og:image" content="https://scontent.xx.fbcdn.net/thumb.jpg" />
          </head>
          <body>
            <script>
              {"video_id":"123456789012345","playable_duration_in_ms":15400,"owner":{"name":"Hermit Visuals"},"captions_url":"https:\/\/video.xx.fbcdn.net\/sub.srt?oe=123\u0026efg=456","browser_native_sd_url":"https:\/\/video.xx.fbcdn.net\/sd.mp4","browser_native_hd_url":"https:\/\/video.xx.fbcdn.net\/hd.mp4?oe=123\u0026efg=456"}
            </script>
          </body>
        </html>
        "#;

        let parsed = parse_facebook_html(fixture);
        assert_eq!(parsed.video_id.as_deref(), Some("123456789012345"));
        assert_eq!(parsed.duration_secs, Some(15.4));
        assert_eq!(parsed.author_name.as_deref(), Some("Hermit Visuals"));
        assert_eq!(parsed.title.as_deref(), Some("Neon City Timelapse Reel"));
        assert_eq!(
            parsed.thumbnail_url.as_deref(),
            Some("https://scontent.xx.fbcdn.net/thumb.jpg")
        );
        assert_eq!(
            parsed.video_url.as_deref(),
            Some("https://video.xx.fbcdn.net/hd.mp4?oe=123&efg=456")
        );
        assert_eq!(parsed.subtitle_tracks.len(), 1);
        assert_eq!(
            parsed.subtitle_tracks[0].url,
            "https://video.xx.fbcdn.net/sub.srt?oe=123&efg=456"
        );
    }
}
