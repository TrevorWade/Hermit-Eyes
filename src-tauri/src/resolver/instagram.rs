use std::future::Future;
use std::pin::Pin;
use std::sync::LazyLock;

use regex::Regex;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, REFERER};
use scraper::{Html, Selector};
use serde_json::Value;
use url::Url;

use crate::models::{Platform, ResolveDiagnostics, ResolverError};
use crate::net::validate_url_syntax;
use crate::resolver::captions::ExtractedSubtitle;
use crate::resolver::url_utils::{
    default_browser_headers, extract_og_meta_from_doc, follow_redirects_with_body,
    resolve_redirect_location_only, unescape_json_url, DESKTOP_CHROME_UA,
};
use crate::resolver::{ExtractedStream, ExtractedVideo, PlatformExtractor, ResolveContext};

static RE_VIDEO_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r#""video_url"\s*:\s*"((?:[^"\\]|\\.)+)""#,
        r#"\\"video_url\\"\s*:\s*\\"((?:[^"\\]|\\\\|\\[^"])+)\\""#,
        r#""video_versions"\s*:\s*\[\s*\{[^}]*?"url"\s*:\s*"((?:[^"\\]|\\.)+)""#,
        r#"\\"video_versions\\"\s*:\s*\[\s*\{[^}]*?\\"url\\"\s*:\s*\\"((?:[^"\\]|\\\\|\\[^"])+)\\""#,
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid instagram video regex"))
    .collect()
});

static RE_USERNAME_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r#""username"\s*:\s*"([A-Za-z0-9._]+)""#,
        r#"\\"username\\"\s*:\s*\\"([A-Za-z0-9._]+)\\""#,
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid instagram username regex"))
    .collect()
});

static RE_DISPLAY_URL_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r#""display_url"\s*:\s*"((?:[^"\\]|\\.)+)""#,
        r#"\\"display_url\\"\s*:\s*\\"((?:[^"\\]|\\\\|\\[^"])+)\\""#,
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid instagram display_url regex"))
    .collect()
});

static RE_SUBTITLE_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r#""video_subtitles_uri"\s*:\s*"((?:[^"\\]|\\.)+)""#,
        r#"\\"video_subtitles_uri\\"\s*:\s*\\"((?:[^"\\]|\\\\|\\[^"])+)\\""#,
    ]
    .into_iter()
    .map(|pat| Regex::new(pat).expect("valid instagram subtitle regex"))
    .collect()
});

static RE_DASH_SUBTITLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?is)<AdaptationSet\b[^>]*contentType\s*=\s*(?:\\?["'])text(?:\\?["'])[^>]*>.*?<BaseURL>(.*?)</BaseURL>"#,
    )
    .expect("valid instagram DASH subtitle regex")
});

pub struct InstagramExtractor;

#[derive(Debug, Default)]
pub(crate) struct InstagramParsed {
    pub title: Option<String>,
    pub author_handle: Option<String>,
    pub thumbnail_url: Option<String>,
    pub video_url: Option<String>,
    pub subtitle_tracks: Vec<ExtractedSubtitle>,
}

impl PlatformExtractor for InstagramExtractor {
    fn platform(&self) -> Platform {
        Platform::Instagram
    }

    fn extract<'a>(
        &'a self,
        ctx: &'a ResolveContext<'a>,
    ) -> Pin<Box<dyn Future<Output = Result<ExtractedVideo, ResolverError>> + Send + 'a>> {
        Box::pin(async move {
            let mut notes = Vec::new();
            let mut redirect_chain = vec![ctx.original_url.to_string()];
            let mut resolved_url = ctx.parsed_url.clone();

            if extract_instagram_target(&resolved_url).is_none() {
                let (final_url, chain, status) = resolve_redirect_location_only(
                    ctx.client,
                    ctx.original_url,
                    default_browser_headers(),
                    Some(ctx.redirect_trail),
                )
                .await?;
                redirect_chain = chain;
                resolved_url = final_url;
                notes.push(format!("followed share redirect status={status} url={resolved_url}"));
            }

            let (kind, code) = extract_instagram_target(&resolved_url).ok_or_else(|| {
                ResolverError::ParseError(format!(
                    "Could not extract Instagram reel/post shortcode from {resolved_url}"
                ))
            })?;

            let canonical_url = format!("https://www.instagram.com/{kind}/{code}/");
            let captioned_url = format!("https://www.instagram.com/{kind}/{code}/embed/captioned/");
            let embed_url = format!("https://www.instagram.com/{kind}/{code}/embed/");

            let headers = instagram_browser_headers();

            let mut last_status = None;
            let mut parsed = InstagramParsed::default();

            match follow_redirects_with_body(ctx.client, &captioned_url, headers.clone(), None).await
            {
                Ok((_url, _chain, status, html)) => {
                    last_status = Some(status);
                    notes.push(format!("embed/captioned status={status}"));
                    parsed = parse_instagram_embed_html(&html);
                }
                Err(err) => {
                    notes.push(format!("embed/captioned fetch failed: {err}"));
                }
            }

            if parsed.video_url.is_none() || parsed.thumbnail_url.is_none() || parsed.title.is_none()
            {
                if let Ok((_url, _chain, status, html)) =
                    follow_redirects_with_body(ctx.client, &canonical_url, headers, None).await
                {
                    if last_status.is_none() {
                        last_status = Some(status);
                    }
                    notes.push(format!("canonical page fallback status={status}"));
                    let page_parsed = parse_instagram_embed_html(&html);
                    if parsed.video_url.is_none() {
                        parsed.video_url = page_parsed.video_url;
                    }
                    if parsed.thumbnail_url.is_none() {
                        parsed.thumbnail_url = page_parsed.thumbnail_url;
                    }
                    if parsed.title.is_none() {
                        parsed.title = page_parsed.title;
                    }
                    if parsed.author_handle.is_none() {
                        parsed.author_handle = page_parsed.author_handle;
                    }
                    if parsed.subtitle_tracks.is_empty() && !page_parsed.subtitle_tracks.is_empty()
                    {
                        parsed.subtitle_tracks = page_parsed.subtitle_tracks;
                    }
                }
            }

            let title = parsed
                .title
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("Instagram {} {code}", if kind == "reel" { "Reel" } else { "Post" }));

            let author_name = parsed
                .author_handle
                .as_ref()
                .map(|h| format!("@{h}"));

            let mut direct_stream = None;
            if let Some(stream_url) = parsed.video_url.filter(|u| validate_url_syntax(u).is_ok()) {
                let probe_status = probe_instagram_stream(ctx.client, &stream_url).await;
                if matches!(probe_status, Some(200) | Some(206)) {
                    notes.push(format!(
                        "extracted Instagram direct video_url (probe status={})",
                        probe_status.unwrap_or(0)
                    ));
                    direct_stream = Some(ExtractedStream {
                        url: stream_url,
                        headers: vec![
                            ("User-Agent".to_string(), DESKTOP_CHROME_UA.to_string()),
                            ("Referer".to_string(), "https://www.instagram.com/".to_string()),
                        ],
                        content_type: Some("video/mp4".to_string()),
                    });
                } else {
                    notes.push(format!(
                        "extracted video_url blocked on probe (status={:?}); using Instagram /embed/ fallback",
                        probe_status
                    ));
                }
            } else {
                notes.push("no direct video_url in embed payload; using Instagram /embed/ fallback".to_string());
            }

            let subtitle_tracks = parsed
                .subtitle_tracks
                .into_iter()
                .map(|mut t| {
                    t.headers = vec![
                        ("User-Agent".to_string(), DESKTOP_CHROME_UA.to_string()),
                        ("Referer".to_string(), "https://www.instagram.com/".to_string()),
                    ];
                    t
                })
                .collect();

            Ok(ExtractedVideo {
                canonical_url,
                platform_video_id: code,
                title,
                author_name,
                author_handle: parsed.author_handle,
                thumbnail_url: parsed.thumbnail_url,
                duration_secs: None,
                direct_stream,
                embed_url,
                subtitle_tracks,
                diagnostics: ResolveDiagnostics {
                    redirect_chain,
                    extractor_notes: notes,
                    http_status: last_status,
                    direct_stream_found: false,
                },
            })
        })
    }
}

pub fn extract_instagram_target(url: &Url) -> Option<(&'static str, String)> {
    let segments: Vec<&str> = url
        .path_segments()
        .map(|s| s.filter(|x| !x.is_empty()).collect())
        .unwrap_or_default();

    if segments.len() >= 2 {
        let kind = match segments[0] {
            "reel" | "reels" => Some("reel"),
            "p" => Some("p"),
            "tv" => Some("tv"),
            _ => None,
        };
        if let Some(k) = kind {
            let code = segments[1].trim();
            if !code.is_empty() && code != "share" {
                return Some((k, code.to_string()));
            }
        }
    }

    if segments.len() >= 3 && segments[0] == "share" {
        let kind = match segments[1] {
            "reel" | "reels" => Some("reel"),
            "p" => Some("p"),
            _ => None,
        };
        if let Some(k) = kind {
            let candidate = segments[2].trim();
            if candidate.len() >= 8 && !candidate.starts_with("BA") {
                return Some((k, candidate.to_string()));
            }
        }
    }

    None
}

fn instagram_browser_headers() -> HeaderMap {
    let mut headers = default_browser_headers();
    headers.insert(REFERER, HeaderValue::from_static("https://www.instagram.com/"));
    for (k, v) in [
        ("sec-fetch-mode", "navigate"),
        ("sec-fetch-site", "none"),
        ("sec-fetch-dest", "document"),
        ("sec-fetch-user", "?1"),
    ] {
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            headers.insert(name, val);
        }
    }
    headers
}

async fn probe_instagram_stream(client: &reqwest::Client, stream_url: &str) -> Option<u16> {
    let resp = client
        .get(stream_url)
        .header("User-Agent", DESKTOP_CHROME_UA)
        .header("Referer", "https://www.instagram.com/")
        .header("Range", "bytes=0-1")
        .send()
        .await
        .ok()?;
    Some(resp.status().as_u16())
}

pub(crate) fn parse_instagram_embed_html(html: &str) -> InstagramParsed {
    let mut out = InstagramParsed::default();
    let doc = Html::parse_document(html);
    let og = extract_og_meta_from_doc(&doc);

    if let Ok(sel) = Selector::parse(r#"script[type="application/json"]"#) {
        for el in doc.select(&sel) {
            let raw_json = el.text().collect::<String>();
            if let Ok(val) = serde_json::from_str::<Value>(&raw_json) {
                extract_from_json_value(&val, &mut out, 0);
            }
        }
    }

    if out.video_url.is_none() {
        for re in RE_VIDEO_PATTERNS.iter() {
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
    }

    if out.video_url.is_none() {
        out.video_url = og
            .video
            .map(|v| unescape_json_url(&v))
            .filter(|v| validate_url_syntax(v).is_ok());
    }

    if out.author_handle.is_none() {
        for re in RE_USERNAME_PATTERNS.iter() {
            if let Some(cap) = re.captures(html) {
                out.author_handle = cap.get(1).map(|m| m.as_str().to_string());
                break;
            }
        }
    }

    if out.thumbnail_url.is_none() {
        for re in RE_DISPLAY_URL_PATTERNS.iter() {
            if let Some(cap) = re.captures(html) {
                if let Some(m) = cap.get(1) {
                    let candidate = unescape_json_url(m.as_str());
                    if validate_url_syntax(&candidate).is_ok() {
                        out.thumbnail_url = Some(candidate);
                        break;
                    }
                }
            }
        }
    }

    if out.author_handle.is_none() {
        if let Ok(sel) = Selector::parse(".UsernameText") {
            if let Some(el) = doc.select(&sel).next() {
                let handle = el.text().collect::<String>().trim().to_string();
                if !handle.is_empty() {
                    out.author_handle = Some(handle.trim_start_matches('@').to_string());
                }
            }
        }
    }

    if out.title.is_none() {
        if let Ok(sel) = Selector::parse(".Caption") {
            if let Some(el) = doc.select(&sel).next() {
                let caption_username = Selector::parse(".CaptionUsername")
                    .ok()
                    .and_then(|u_sel| el.select(&u_sel).next())
                    .map(|u| {
                        u.text()
                            .collect::<Vec<_>>()
                            .join(" ")
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                    })
                    .filter(|s| !s.is_empty());

                let raw_joined = el
                    .text()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");

                let clean_title = if let Some(ref uname) = caption_username {
                    let trimmed = raw_joined
                        .strip_prefix(uname.as_str())
                        .map(str::trim)
                        .unwrap_or(raw_joined.as_str());
                    if trimmed.is_empty() {
                        uname.clone()
                    } else {
                        format!("{uname}: {trimmed}")
                    }
                } else {
                    raw_joined
                };

                if !clean_title.is_empty() {
                    out.title = Some(clean_title);
                }
            }
        }
    }

    if out.thumbnail_url.is_none() {
        if let Ok(sel) = Selector::parse("img.EmbeddedMediaImage") {
            if let Some(el) = doc.select(&sel).next() {
                if let Some(src) = el.value().attr("src") {
                    let candidate = unescape_json_url(src);
                    if validate_url_syntax(&candidate).is_ok() {
                        out.thumbnail_url = Some(candidate);
                    }
                }
            }
        }
    }

    if out.thumbnail_url.is_none() {
        out.thumbnail_url = og
            .image
            .map(|u| unescape_json_url(&u))
            .filter(|u| validate_url_syntax(u).is_ok());
    }

    if out.title.is_none() {
        out.title = og.description.or(og.title);
    }

    if out.subtitle_tracks.is_empty() {
        for re in RE_SUBTITLE_PATTERNS.iter() {
            for cap in re.captures_iter(html) {
                if let Some(m) = cap.get(1) {
                    push_instagram_subtitle(&mut out.subtitle_tracks, m.as_str());
                }
            }
        }
    }

    if out.subtitle_tracks.is_empty() {
        for cap in RE_DASH_SUBTITLE.captures_iter(html) {
            if let Some(m) = cap.get(1) {
                push_instagram_subtitle(&mut out.subtitle_tracks, m.as_str());
            }
        }
    }

    out
}

fn push_instagram_subtitle(tracks: &mut Vec<ExtractedSubtitle>, raw_url: &str) {
    let clean = unescape_json_url(raw_url).replace("&amp;", "&");
    if validate_url_syntax(&clean).is_err() || tracks.iter().any(|t| t.url == clean) {
        return;
    }
    let idx = tracks.len();
    tracks.push(ExtractedSubtitle {
        id: format!("ig-{idx}-captions"),
        url: clean,
        language: "und".to_string(),
        label: "Captions".to_string(),
        is_auto_generated: false,
        headers: Vec::new(),
    });
}

fn extract_from_json_value(val: &Value, out: &mut InstagramParsed, depth: usize) {
    if depth > 18 {
        return;
    }
    match val {
        Value::Object(map) => {
            if let Some(sub_uri) = map.get("video_subtitles_uri").and_then(|s| s.as_str()) {
                push_instagram_subtitle(&mut out.subtitle_tracks, sub_uri);
            }
            if out.video_url.is_none() {
                if let Some(v) = map.get("video_url").and_then(|s| s.as_str()) {
                    let clean = unescape_json_url(v);
                    if validate_url_syntax(&clean).is_ok() {
                        out.video_url = Some(clean);
                    }
                }
            }
            if out.video_url.is_none() {
                if let Some(arr) = map.get("video_versions").and_then(|v| v.as_array()) {
                    if let Some(first_url) = arr
                        .first()
                        .and_then(|item| item.get("url"))
                        .and_then(|s| s.as_str())
                    {
                        let clean = unescape_json_url(first_url);
                        if validate_url_syntax(&clean).is_ok() {
                            out.video_url = Some(clean);
                        }
                    }
                }
            }
            if out.thumbnail_url.is_none() {
                if let Some(d) = map.get("display_url").and_then(|s| s.as_str()) {
                    let clean = unescape_json_url(d);
                    if validate_url_syntax(&clean).is_ok() {
                        out.thumbnail_url = Some(clean);
                    }
                }
            }
            if out.author_handle.is_none() {
                if let Some(u) = map.get("username").and_then(|s| s.as_str()) {
                    if !u.trim().is_empty() {
                        out.author_handle = Some(u.trim().to_string());
                    }
                }
            }
            if out.title.is_none() {
                let caption_from_edges = map
                    .get("edge_media_to_caption")
                    .and_then(|c| c.get("edges"))
                    .and_then(|e| e.as_array())
                    .and_then(|arr| arr.first())
                    .and_then(|edge| edge.get("node"))
                    .and_then(|node| node.get("text"))
                    .and_then(|t| t.as_str());
                let caption_from_obj = map
                    .get("caption")
                    .and_then(|c| c.get("text").and_then(|t| t.as_str()).or_else(|| c.as_str()));
                if let Some(cap) = caption_from_edges.or(caption_from_obj) {
                    let trimmed = cap.trim();
                    if !trimmed.is_empty() {
                        out.title = Some(trimmed.to_string());
                    }
                }
            }

            for child in map.values() {
                extract_from_json_value(child, out, depth + 1);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                extract_from_json_value(child, out, depth + 1);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_instagram_shortcodes() {
        let u1 = Url::parse("https://www.instagram.com/reel/C8xK9w2vQ1y/?igsh=abc").unwrap();
        assert_eq!(
            extract_instagram_target(&u1),
            Some(("reel", "C8xK9w2vQ1y".to_string()))
        );

        let u2 = Url::parse("https://www.instagram.com/reels/C8xK9w2vQ1y/").unwrap();
        assert_eq!(
            extract_instagram_target(&u2),
            Some(("reel", "C8xK9w2vQ1y".to_string()))
        );

        let u3 = Url::parse("https://www.instagram.com/p/C7abcXYZ123/").unwrap();
        assert_eq!(
            extract_instagram_target(&u3),
            Some(("p", "C7abcXYZ123".to_string()))
        );
    }

    #[test]
    fn parses_instagram_captioned_embed_fixture() {
        let fixture = r#"
        <!doctype html>
        <html>
          <body>
            <div class="Header">
              <span class="UsernameText">cosmic.creator</span>
            </div>
            <img class="EmbeddedMediaImage" src="https://scontent.cdninstagram.com/v/thumb.jpg?a=1&amp;b=2" />
            <div class="Caption">Night sky animation test #shorts</div>
            <script>
              window.__additionalDataLoaded('extra', {"shortcode_media":{"video_url":"https:\/\/scontent.cdninstagram.com\/v\/reel.mp4?oe=abc\u0026oh=xyz","display_url":"https:\/\/scontent.cdninstagram.com\/v\/disp.jpg"}});
            </script>
          </body>
        </html>
        "#;

        let parsed = parse_instagram_embed_html(fixture);
        assert_eq!(parsed.author_handle.as_deref(), Some("cosmic.creator"));
        assert_eq!(parsed.title.as_deref(), Some("Night sky animation test #shorts"));
        assert_eq!(
            parsed.thumbnail_url.as_deref(),
            Some("https://scontent.cdninstagram.com/v/disp.jpg")
        );
        assert_eq!(
            parsed.video_url.as_deref(),
            Some("https://scontent.cdninstagram.com/v/reel.mp4?oe=abc&oh=xyz")
        );
    }

    #[test]
    fn parses_instagram_double_escaped_embed_fixture() {
        let fixture = r#"
        <!doctype html>
        <html>
          <body>
            <script>
              window.__additionalDataLoaded('extra', "{\"shortcode_media\":{\"video_url\":\"https:\\\/\\\/scontent.cdninstagram.com\\\/v\\\/reel2.mp4?oe=111\\u0026oh=222\",\"display_url\":\"https:\\\/\\\/scontent.cdninstagram.com\\\/v\\\/thumb2.jpg\",\"owner\":{\"username\":\"forwardtilt\"}}}");
            </script>
          </body>
        </html>
        "#;

        let parsed = parse_instagram_embed_html(fixture);
        assert_eq!(parsed.author_handle.as_deref(), Some("forwardtilt"));
        assert_eq!(
            parsed.thumbnail_url.as_deref(),
            Some("https://scontent.cdninstagram.com/v/thumb2.jpg")
        );
        assert_eq!(
            parsed.video_url.as_deref(),
            Some("https://scontent.cdninstagram.com/v/reel2.mp4?oe=111&oh=222")
        );
    }

    #[test]
    fn parses_instagram_data_sjs_script_fixture() {
        let fixture = r#"
        <!doctype html>
        <html>
          <body>
            <script type="application/json" data-sjs>
              {
                "require": [
                  [
                    "ScheduledServerJS",
                    "handle",
                    null,
                    [
                      {
                        "__bbox": {
                          "result": {
                            "data": {
                              "xdt_shortcode_media": {
                                "video_url": "https:\/\/scontent.cdninstagram.com\/v\/sjs.mp4?oe=aaa\u0026oh=bbb",
                                "video_subtitles_uri": "https:\/\/scontent.cdninstagram.com\/v\/sub.srt?oe=ccc\u0026oh=ddd",
                                "display_url": "https:\/\/scontent.cdninstagram.com\/v\/sjs.jpg",
                                "owner": { "username": "forwardtilt" },
                                "edge_media_to_caption": {
                                  "edges": [
                                    { "node": { "text": "Melee combo clip" } }
                                  ]
                                }
                              }
                            }
                          }
                        }
                      }
                    ]
                  ]
                ]
              }
            </script>
          </body>
        </html>
        "#;

        let parsed = parse_instagram_embed_html(fixture);
        assert_eq!(parsed.author_handle.as_deref(), Some("forwardtilt"));
        assert_eq!(parsed.title.as_deref(), Some("Melee combo clip"));
        assert_eq!(
            parsed.thumbnail_url.as_deref(),
            Some("https://scontent.cdninstagram.com/v/sjs.jpg")
        );
        assert_eq!(
            parsed.video_url.as_deref(),
            Some("https://scontent.cdninstagram.com/v/sjs.mp4?oe=aaa&oh=bbb")
        );
        assert_eq!(parsed.subtitle_tracks.len(), 1);
        assert_eq!(
            parsed.subtitle_tracks[0].url,
            "https://scontent.cdninstagram.com/v/sub.srt?oe=ccc&oh=ddd"
        );
    }

    #[test]
    fn separates_instagram_caption_username_from_body() {
        let html = r#"
        <html><body>
          <div class="Caption">
            <a class="CaptionUsername">forwardtilt</a>
            No reaction on this clip
          </div>
        </body></html>
        "#;
        let parsed = parse_instagram_embed_html(html);
        assert_eq!(
            parsed.title.as_deref(),
            Some("forwardtilt: No reaction on this clip")
        );
    }
}
