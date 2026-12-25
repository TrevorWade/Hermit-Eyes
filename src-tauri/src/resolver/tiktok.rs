use std::future::Future;
use std::pin::Pin;
use std::sync::LazyLock;

use regex::Regex;
use reqwest::header::{HeaderValue, REFERER, USER_AGENT};
use scraper::{Html, Selector};
use serde::Deserialize;
use serde_json::Value;
use url::Url;

use crate::models::{Platform, ResolveDiagnostics, ResolverError};
use crate::net::{read_text_limited, validate_url_syntax, MAX_JSON_BYTES};
use crate::resolver::captions::ExtractedSubtitle;
use crate::resolver::url_utils::{
    collect_cookies_for_url, default_browser_headers, encode_url_component, extract_og_meta,
    follow_redirects_with_body, unescape_json_url, DESKTOP_CHROME_UA,
};
use crate::resolver::{ExtractedStream, ExtractedVideo, PlatformExtractor, ResolveContext};

static RE_VIDEO_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/(?:video|v|photo)/(\d+)").expect("valid tiktok id regex"));
static RE_HANDLE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/@([A-Za-z0-9._-]+)").expect("valid tiktok handle regex"));
static RE_PLAY_ADDR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""playAddr"\s*:\s*"([^"]+)""#).expect("valid playAddr regex"));

pub struct TikTokExtractor;

#[derive(Debug, Default)]
pub(crate) struct TikTokParsed {
    pub title: Option<String>,
    pub author_name: Option<String>,
    pub author_handle: Option<String>,
    pub thumbnail_url: Option<String>,
    pub duration_secs: Option<f64>,
    pub video_url: Option<String>,
    pub video_id: Option<String>,
    pub subtitle_tracks: Vec<ExtractedSubtitle>,
}

#[derive(Debug, Deserialize)]
struct TikTokOEmbed {
    title: Option<String>,
    author_name: Option<String>,
    author_unique_id: Option<String>,
    thumbnail_url: Option<String>,
}

impl PlatformExtractor for TikTokExtractor {
    fn platform(&self) -> Platform {
        Platform::TikTok
    }

    fn extract<'a>(
        &'a self,
        ctx: &'a ResolveContext<'a>,
    ) -> Pin<Box<dyn Future<Output = Result<ExtractedVideo, ResolverError>> + Send + 'a>> {
        Box::pin(async move {
            let mut notes = Vec::new();
            let mut headers = default_browser_headers();
            headers.insert(
                REFERER,
                HeaderValue::from_static("https://www.tiktok.com/"),
            );

            let (final_url, redirect_chain, status, html) = follow_redirects_with_body(
                ctx.client,
                ctx.original_url,
                headers,
                Some(ctx.redirect_trail),
            )
            .await?;

            notes.push(format!("resolved page status={status} url={final_url}"));

            let mut parsed = parse_tiktok_rehydration_html(&html);
            let og = extract_og_meta(&html);

            let video_id = extract_tiktok_video_id(&final_url)
                .or_else(|| parsed.video_id.clone())
                .or_else(|| {
                    og.url
                        .as_deref()
                        .and_then(|u| Url::parse(u).ok())
                        .and_then(|u| extract_tiktok_video_id(&u))
                })
                .ok_or_else(|| {
                    if final_url.path() == "/" {
                        ResolverError::ParseError(format!(
                            "Short link redirected to TikTok home (video may be deleted or expired): {final_url}"
                        ))
                    } else {
                        ResolverError::ParseError(format!(
                            "Could not locate TikTok video ID from {final_url}"
                        ))
                    }
                })?;

            let handle_from_url = extract_tiktok_handle(&final_url)
                .or_else(|| parsed.author_handle.clone());

            let canonical_url = if let Some(ref handle) = handle_from_url {
                format!("https://www.tiktok.com/@{handle}/video/{video_id}")
            } else {
                format!("https://www.tiktok.com/video/{video_id}")
            };

            let oembed = fetch_tiktok_oembed(ctx.client, &canonical_url).await;
            if oembed.is_some() {
                notes.push("oembed metadata fetched".to_string());
            }

            let author_handle = handle_from_url
                .or_else(|| oembed.as_ref().and_then(|o| o.author_unique_id.clone()))
                .map(|h| h.trim_start_matches('@').to_string());

            let author_name = parsed
                .author_name
                .take()
                .or_else(|| oembed.as_ref().and_then(|o| o.author_name.clone()));

            let title = parsed
                .title
                .take()
                .or_else(|| oembed.as_ref().and_then(|o| o.title.clone()))
                .or_else(|| og.description.clone())
                .or_else(|| og.title.clone())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("TikTok Video {video_id}"));

            let thumbnail_url = parsed
                .thumbnail_url
                .take()
                .or_else(|| oembed.as_ref().and_then(|o| o.thumbnail_url.clone()))
                .or(og.image)
                .filter(|u| validate_url_syntax(u).is_ok());

            let embed_url = format!(
                "https://www.tiktok.com/player/v1/{video_id}?autoplay=1&music_info=1&description=1"
            );

            let direct_stream = parsed
                .video_url
                .filter(|u| validate_url_syntax(u).is_ok())
                .map(|stream_url| {
                notes.push("extracted TikTok direct playAddr stream".to_string());
                let mut stream_headers = vec![
                    ("User-Agent".to_string(), DESKTOP_CHROME_UA.to_string()),
                    ("Referer".to_string(), "https://www.tiktok.com/".to_string()),
                    ("Origin".to_string(), "https://www.tiktok.com".to_string()),
                ];
                if let Some(cookies) = collect_cookies_for_url(ctx.cookie_jar, &stream_url) {
                    stream_headers.push(("Cookie".to_string(), cookies));
                }
                ExtractedStream {
                    url: stream_url,
                    headers: stream_headers,
                    content_type: Some("video/mp4".to_string()),
                }
            });

            if direct_stream.is_none() {
                notes.push("no direct playAddr in HTML; using TikTok player/v1 embed fallback".to_string());
            }

            let subtitle_tracks = parsed
                .subtitle_tracks
                .into_iter()
                .map(|mut t| {
                    let mut sub_headers = vec![
                        ("User-Agent".to_string(), DESKTOP_CHROME_UA.to_string()),
                        ("Referer".to_string(), "https://www.tiktok.com/".to_string()),
                        ("Origin".to_string(), "https://www.tiktok.com".to_string()),
                    ];
                    if let Some(cookies) = collect_cookies_for_url(ctx.cookie_jar, &t.url) {
                        sub_headers.push(("Cookie".to_string(), cookies));
                    }
                    t.headers = sub_headers;
                    t
                })
                .collect();

            Ok(ExtractedVideo {
                canonical_url,
                platform_video_id: video_id,
                title,
                author_name,
                author_handle,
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

async fn fetch_tiktok_oembed(client: &reqwest::Client, canonical_url: &str) -> Option<TikTokOEmbed> {
    let endpoint = format!(
        "https://www.tiktok.com/oembed?url={}",
        encode_url_component(canonical_url)
    );
    let resp = client
        .get(&endpoint)
        .header(USER_AGENT, HeaderValue::from_static(DESKTOP_CHROME_UA))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body = read_text_limited(resp, MAX_JSON_BYTES).await.ok()?;
    serde_json::from_str::<TikTokOEmbed>(&body).ok()
}

pub fn extract_tiktok_video_id(url: &Url) -> Option<String> {
    let path = url.path();
    if let Some(cap) = RE_VIDEO_ID.captures(path) {
        return cap.get(1).map(|m| m.as_str().to_string());
    }
    for (k, v) in url.query_pairs() {
        if (k == "item_id" || k == "share_item_id") && v.chars().all(|c| c.is_ascii_digit()) && !v.is_empty() {
            return Some(v.to_string());
        }
    }
    None
}

pub fn extract_tiktok_handle(url: &Url) -> Option<String> {
    RE_HANDLE
        .captures(url.path())
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string())
}

pub(crate) fn parse_tiktok_rehydration_html(html: &str) -> TikTokParsed {
    let mut out = TikTokParsed::default();
    let document = Html::parse_document(html);

    if let Ok(sel) = Selector::parse("script#__UNIVERSAL_DATA_FOR_REHYDRATION__") {
        if let Some(el) = document.select(&sel).next() {
            let raw_json = el.text().collect::<String>();
            if let Ok(val) = serde_json::from_str::<Value>(&raw_json) {
                if let Some(item) = val
                    .get("__DEFAULT_SCOPE__")
                    .and_then(|s| s.get("webapp.video-detail"))
                    .and_then(|d| d.get("itemInfo"))
                    .and_then(|i| i.get("itemStruct"))
                {
                    populate_from_item_struct(item, &mut out);
                }
            }
        }
    }

    if out.video_url.is_none() {
        if let Ok(sel) = Selector::parse("script#SIGI_STATE") {
            if let Some(el) = document.select(&sel).next() {
                let raw_json = el.text().collect::<String>();
                if let Ok(val) = serde_json::from_str::<Value>(&raw_json) {
                    if let Some(item_map) = val.get("ItemModule").and_then(|m| m.as_object()) {
                        if let Some((_k, item)) = item_map.iter().next() {
                            populate_from_item_struct(item, &mut out);
                        }
                    }
                }
            }
        }
    }

    if out.video_url.is_none() {
        if let Some(cap) = RE_PLAY_ADDR.captures(html) {
            if let Some(m) = cap.get(1) {
                let candidate = unescape_json_url(m.as_str());
                if validate_url_syntax(&candidate).is_ok() {
                    out.video_url = Some(candidate);
                }
            }
        }
    }

    out
}

fn populate_from_item_struct(item: &Value, out: &mut TikTokParsed) {
    out.video_id = item
        .get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    out.title = item
        .get("desc")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let Some(author) = item.get("author") {
        out.author_name = author
            .get("nickname")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        out.author_handle = author
            .get("uniqueId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
    }

    if let Some(video) = item.get("video") {
        out.duration_secs = video
            .get("duration")
            .and_then(|v| v.as_f64().or_else(|| v.as_u64().map(|n| n as f64)));

        out.thumbnail_url = video
            .get("originCover")
            .or_else(|| video.get("cover"))
            .and_then(|v| v.as_str())
            .map(unescape_json_url)
            .filter(|u| validate_url_syntax(u).is_ok());

        out.video_url = extract_play_addr_from_video_obj(video);
        extract_tiktok_subtitles(video, &mut out.subtitle_tracks);
    }
}

fn push_tiktok_subtitle_candidate(
    tracks: &mut Vec<ExtractedSubtitle>,
    url_raw: &str,
    language: &str,
    is_auto_generated: bool,
) {
    let url = unescape_json_url(url_raw);
    if validate_url_syntax(&url).is_err() || tracks.iter().any(|t| t.url == url) {
        return;
    }
    let clean_lang = if language.trim().is_empty() {
        "und".to_string()
    } else {
        language.trim().to_string()
    };
    let idx = tracks.len();
    tracks.push(ExtractedSubtitle {
        id: format!("tt-{idx}-{clean_lang}"),
        url,
        language: clean_lang.clone(),
        label: if is_auto_generated {
            format!("{clean_lang} (auto)")
        } else {
            clean_lang
        },
        is_auto_generated,
        headers: Vec::new(),
    });
}

fn extract_tiktok_subtitles(video: &Value, tracks: &mut Vec<ExtractedSubtitle>) {
    if let Some(infos) = video.get("subtitleInfos").and_then(|v| v.as_array()) {
        for item in infos {
            let fmt = item
                .get("Format")
                .or_else(|| item.get("format"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !fmt.is_empty() && !matches!(fmt.as_str(), "webvtt" | "vtt" | "srt") {
                continue;
            }
            let Some(url) = item
                .get("Url")
                .or_else(|| item.get("url"))
                .and_then(|v| v.as_str())
            else {
                continue;
            };
            let lang = item
                .get("LanguageCodeName")
                .or_else(|| item.get("language"))
                .and_then(|v| v.as_str())
                .unwrap_or("und");
            let source = item
                .get("Source")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_uppercase();
            let is_auto = source == "ASR" || source == "MT";
            push_tiktok_subtitle_candidate(tracks, url, lang, is_auto);
        }
    }

    if let Some(captions) = video
        .get("claInfo")
        .and_then(|c| c.get("captionInfos"))
        .and_then(|v| v.as_array())
    {
        for item in captions {
            let fmt = item
                .get("captionFormat")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !fmt.is_empty() && !matches!(fmt.as_str(), "webvtt" | "vtt" | "srt") {
                continue;
            }
            let Some(url) = item.get("url").and_then(|v| v.as_str()) else {
                continue;
            };
            let lang = item
                .get("language")
                .or_else(|| item.get("lang"))
                .and_then(|v| v.as_str())
                .unwrap_or("und");
            let is_auto = item
                .get("isAutoGen")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            push_tiktok_subtitle_candidate(tracks, url, lang, is_auto);
        }
    }
}

fn extract_play_addr_from_video_obj(video: &Value) -> Option<String> {
    if let Some(play_addr) = video.get("playAddr") {
        if let Some(s) = play_addr.as_str() {
            let clean = unescape_json_url(s);
            if validate_url_syntax(&clean).is_ok() {
                return Some(clean);
            }
        }
        if let Some(list) = play_addr.get("UrlList").and_then(|v| v.as_array()) {
            for item in list {
                if let Some(s) = item.as_str() {
                    let clean = unescape_json_url(s);
                    if validate_url_syntax(&clean).is_ok() {
                        return Some(clean);
                    }
                }
            }
        }
    }

    if let Some(bitrates) = video.get("bitrateInfo").and_then(|v| v.as_array()) {
        for entry in bitrates {
            if let Some(list) = entry
                .get("PlayAddr")
                .and_then(|p| p.get("UrlList"))
                .and_then(|v| v.as_array())
            {
                for item in list {
                    if let Some(s) = item.as_str() {
                        let clean = unescape_json_url(s);
                        if validate_url_syntax(&clean).is_ok() {
                            return Some(clean);
                        }
                    }
                }
            }
        }
    }

    if let Some(dl) = video.get("downloadAddr").and_then(|v| v.as_str()) {
        let clean = unescape_json_url(dl);
        if validate_url_syntax(&clean).is_ok() {
            return Some(clean);
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tiktok_url_ids_and_handles() {
        let u1 = Url::parse("https://www.tiktok.com/@hermit_dev/video/7345678901234567890?is_from_webapp=1").unwrap();
        assert_eq!(extract_tiktok_video_id(&u1).as_deref(), Some("7345678901234567890"));
        assert_eq!(extract_tiktok_handle(&u1).as_deref(), Some("hermit_dev"));

        let u2 = Url::parse("https://m.tiktok.com/v/7106594312292453675.html").unwrap();
        assert_eq!(extract_tiktok_video_id(&u2).as_deref(), Some("7106594312292453675"));
    }

    #[test]
    fn parses_tiktok_rehydration_fixture() {
        let fixture = r#"
        <!doctype html>
        <html>
          <head><title>TikTok</title></head>
          <body>
            <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">
              {
                "__DEFAULT_SCOPE__": {
                  "webapp.video-detail": {
                    "itemInfo": {
                      "itemStruct": {
                        "id": "7345678901234567890",
                        "desc": "Cosmic starry eyes edit",
                        "author": {
                          "nickname": "Hermit Creator",
                          "uniqueId": "hermit_creator"
                        },
                        "video": {
                          "duration": 18,
                          "originCover": "https:\/\/p16-sign.tiktokcdn.com\/cover.jpg",
                          "playAddr": "https:\/\/v16-webapp-prime.tiktok.com\/video\/tos\/video.mp4?expire=1735000000",
                          "subtitleInfos": [
                            {
                              "LanguageCodeName": "eng-US",
                              "Format": "webvtt",
                              "Source": "ASR",
                              "Url": "https:\/\/v16-webapp.tiktokcdn.com\/subtitles\/en.vtt"
                            }
                          ]
                        }
                      }
                    }
                  }
                }
              }
            </script>
          </body>
        </html>
        "#;

        let parsed = parse_tiktok_rehydration_html(fixture);
        assert_eq!(parsed.video_id.as_deref(), Some("7345678901234567890"));
        assert_eq!(parsed.title.as_deref(), Some("Cosmic starry eyes edit"));
        assert_eq!(parsed.author_name.as_deref(), Some("Hermit Creator"));
        assert_eq!(parsed.author_handle.as_deref(), Some("hermit_creator"));
        assert_eq!(parsed.duration_secs, Some(18.0));
        assert_eq!(
            parsed.thumbnail_url.as_deref(),
            Some("https://p16-sign.tiktokcdn.com/cover.jpg")
        );
        assert_eq!(
            parsed.video_url.as_deref(),
            Some("https://v16-webapp-prime.tiktok.com/video/tos/video.mp4?expire=1735000000")
        );
        assert_eq!(parsed.subtitle_tracks.len(), 1);
        assert_eq!(parsed.subtitle_tracks[0].language, "eng-US");
        assert!(parsed.subtitle_tracks[0].is_auto_generated);
        assert_eq!(
            parsed.subtitle_tracks[0].url,
            "https://v16-webapp.tiktokcdn.com/subtitles/en.vtt"
        );
    }
}
