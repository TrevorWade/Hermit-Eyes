use std::future::Future;
use std::pin::Pin;
use std::sync::LazyLock;

use regex::Regex;
use reqwest::header::{HeaderValue, USER_AGENT};
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;

use crate::models::{Platform, ResolveDiagnostics, ResolverError};
use crate::net::{read_text_limited, validate_url_syntax, MAX_JSON_BYTES};
use crate::resolver::captions::ExtractedSubtitle;
use crate::resolver::url_utils::{
    classify_reqwest_error, default_browser_headers, encode_url_component,
    resolve_redirect_location_only, DESKTOP_CHROME_UA,
};
use crate::resolver::{ExtractedStream, ExtractedVideo, PlatformExtractor, ResolveContext};

static RE_VALID_YT_ID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_-]{11}$").expect("valid YouTube ID regex"));

pub struct YouTubeExtractor;

#[derive(Debug, Deserialize)]
struct YouTubeOEmbed {
    title: Option<String>,
    author_name: Option<String>,
    thumbnail_url: Option<String>,
}

#[derive(Debug, Default)]
pub(crate) struct YouTubeParsed {
    pub title: Option<String>,
    pub author_name: Option<String>,
    pub thumbnail_url: Option<String>,
    pub duration_secs: Option<f64>,
    pub stream_url: Option<String>,
    pub content_type: Option<String>,
    pub status: Option<String>,
    pub subtitle_tracks: Vec<ExtractedSubtitle>,
}

#[derive(Clone, Copy)]
struct InnerTubeClientProfile {
    name: &'static str,
    version: &'static str,
    device_make: &'static str,
    device_model: &'static str,
    os_name: &'static str,
    os_version: &'static str,
    user_agent: &'static str,
    third_party_embed_url: Option<&'static str>,
}

const ANDROID_VR_PROFILE: InnerTubeClientProfile = InnerTubeClientProfile {
    name: "ANDROID_VR",
    version: "1.65.10",
    device_make: "Oculus",
    device_model: "Quest 3",
    os_name: "Android",
    os_version: "12L",
    user_agent: "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
    third_party_embed_url: None,
};

const IOS_PROFILE: InnerTubeClientProfile = InnerTubeClientProfile {
    name: "IOS",
    version: "19.29.1",
    device_make: "Apple",
    device_model: "iPhone16,2",
    os_name: "iOS",
    os_version: "17.5.1.21F90",
    user_agent: "com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)",
    third_party_embed_url: None,
};

const TV_EMBEDDED_PROFILE: InnerTubeClientProfile = InnerTubeClientProfile {
    name: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
    version: "2.0",
    device_make: "",
    device_model: "",
    os_name: "",
    os_version: "",
    user_agent: DESKTOP_CHROME_UA,
    third_party_embed_url: Some("https://www.youtube.com/"),
};

impl PlatformExtractor for YouTubeExtractor {
    fn platform(&self) -> Platform {
        Platform::YouTubeShorts
    }

    fn extract<'a>(
        &'a self,
        ctx: &'a ResolveContext<'a>,
    ) -> Pin<Box<dyn Future<Output = Result<ExtractedVideo, ResolverError>> + Send + 'a>> {
        Box::pin(async move {
            let mut notes = Vec::new();
            let mut redirect_chain = vec![ctx.original_url.to_string()];

            let mut target_url = ctx.parsed_url.clone();
            if let Some((id, is_short)) = extract_youtube_video_id(&target_url) {
                notes.push(format!("parsed video_id={id} is_short={is_short}"));
            } else {
                let (final_url, chain, _status) = resolve_redirect_location_only(
                    ctx.client,
                    ctx.original_url,
                    default_browser_headers(),
                    Some(ctx.redirect_trail),
                )
                .await?;
                redirect_chain = chain;
                target_url = final_url;
            }

            let (video_id, is_short) = extract_youtube_video_id(&target_url).ok_or_else(|| {
                ResolverError::ParseError(format!("Could not extract YouTube video ID from {target_url}"))
            })?;

            let canonical_url = if is_short {
                format!("https://www.youtube.com/shorts/{video_id}")
            } else {
                format!("https://www.youtube.com/watch?v={video_id}")
            };

            let embed_url = format!(
                "https://www.youtube-nocookie.com/embed/{video_id}?autoplay=1&playsinline=1&rel=0"
            );

            let oembed = fetch_youtube_oembed(ctx.client, &video_id).await;
            if oembed.is_some() {
                notes.push("oembed metadata fetched".to_string());
            }

            let mut parsed = YouTubeParsed::default();
            let mut stream_ua = ANDROID_VR_PROFILE.user_agent;
            let mut last_http_status: Option<u16> = None;

            for profile in [ANDROID_VR_PROFILE, IOS_PROFILE, TV_EMBEDDED_PROFILE] {
                match fetch_innertube_player(ctx.client, &video_id, profile).await {
                    Ok((status_code, body)) => {
                        last_http_status = Some(status_code);
                        let candidate = parse_innertube_response(&body);
                        notes.push(format!(
                            "innertube {} http={} playability={:?} stream={}",
                            profile.name,
                            status_code,
                            candidate.status,
                            candidate.stream_url.is_some()
                        ));
                        if parsed.title.is_none() {
                            parsed.title = candidate.title.clone();
                        }
                        if parsed.author_name.is_none() {
                            parsed.author_name = candidate.author_name.clone();
                        }
                        if parsed.thumbnail_url.is_none() {
                            parsed.thumbnail_url = candidate.thumbnail_url.clone();
                        }
                        if parsed.duration_secs.is_none() {
                            parsed.duration_secs = candidate.duration_secs;
                        }
                        if parsed.subtitle_tracks.is_empty() && !candidate.subtitle_tracks.is_empty()
                        {
                            parsed.subtitle_tracks = candidate
                                .subtitle_tracks
                                .iter()
                                .cloned()
                                .map(|mut t| {
                                    t.headers = vec![(
                                        "User-Agent".to_string(),
                                        profile.user_agent.to_string(),
                                    )];
                                    t
                                })
                                .collect();
                        }
                        if let Some(ref candidate_url) = candidate.stream_url {
                            let probe_status = probe_youtube_stream(
                                ctx.client,
                                candidate_url,
                                profile.user_agent,
                            )
                            .await;
                            if matches!(probe_status, Some(200) | Some(206)) {
                                parsed.stream_url = Some(candidate_url.clone());
                                parsed.content_type = candidate.content_type;
                                stream_ua = profile.user_agent;
                                if !candidate.subtitle_tracks.is_empty() {
                                    parsed.subtitle_tracks = candidate
                                        .subtitle_tracks
                                        .into_iter()
                                        .map(|mut t| {
                                            t.headers = vec![(
                                                "User-Agent".to_string(),
                                                profile.user_agent.to_string(),
                                            )];
                                            t
                                        })
                                        .collect();
                                }
                                notes.push(format!(
                                    "innertube {} stream probe ok ({})",
                                    profile.name,
                                    probe_status.unwrap_or(0)
                                ));
                                break;
                            } else {
                                notes.push(format!(
                                    "innertube {} stream probe blocked (status={:?})",
                                    profile.name, probe_status
                                ));
                            }
                        }
                    }
                    Err(err) => {
                        notes.push(format!("innertube {} error: {err}", profile.name));
                    }
                }
            }

            let title = parsed
                .title
                .or_else(|| oembed.as_ref().and_then(|o| o.title.clone()))
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("YouTube Short {video_id}"));

            let author_name = parsed
                .author_name
                .or_else(|| oembed.as_ref().and_then(|o| o.author_name.clone()));

            let thumbnail_url = parsed
                .thumbnail_url
                .or_else(|| oembed.as_ref().and_then(|o| o.thumbnail_url.clone()))
                .filter(|u| validate_url_syntax(u).is_ok())
                .or_else(|| Some(format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg")));

            let direct_stream = parsed
                .stream_url
                .filter(|u| validate_url_syntax(u).is_ok())
                .map(|url| ExtractedStream {
                    url,
                    headers: vec![("User-Agent".to_string(), stream_ua.to_string())],
                    content_type: parsed.content_type.or_else(|| Some("video/mp4".to_string())),
                });

            if direct_stream.is_none() {
                notes.push("no progressive MP4 URL from InnerTube; using youtube-nocookie embed fallback".to_string());
            }

            Ok(ExtractedVideo {
                canonical_url,
                platform_video_id: video_id,
                title,
                author_name,
                author_handle: None,
                thumbnail_url,
                duration_secs: parsed.duration_secs,
                direct_stream,
                embed_url,
                subtitle_tracks: parsed.subtitle_tracks,
                diagnostics: ResolveDiagnostics {
                    redirect_chain,
                    extractor_notes: notes,
                    http_status: last_http_status,
                    direct_stream_found: false,
                },
            })
        })
    }
}

async fn fetch_youtube_oembed(client: &reqwest::Client, video_id: &str) -> Option<YouTubeOEmbed> {
    let target = format!("https://www.youtube.com/watch?v={video_id}");
    let endpoint = format!(
        "https://www.youtube.com/oembed?url={}&format=json",
        encode_url_component(&target)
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
    serde_json::from_str::<YouTubeOEmbed>(&body).ok()
}

async fn fetch_innertube_player(
    client: &reqwest::Client,
    video_id: &str,
    profile: InnerTubeClientProfile,
) -> Result<(u16, String), ResolverError> {
    let mut context = json!({
        "client": {
            "clientName": profile.name,
            "clientVersion": profile.version,
            "hl": "en",
            "gl": "US"
        }
    });
    if !profile.device_make.is_empty() {
        context["client"]["deviceMake"] = json!(profile.device_make);
        context["client"]["deviceModel"] = json!(profile.device_model);
        context["client"]["osName"] = json!(profile.os_name);
        context["client"]["osVersion"] = json!(profile.os_version);
    }
    if let Some(embed_ref) = profile.third_party_embed_url {
        context["thirdParty"] = json!({ "embedUrl": embed_ref });
    }

    let payload = json!({
        "context": context,
        "videoId": video_id,
        "playbackContext": {
            "contentPlaybackContext": {
                "html5Preference": "HTML5_PREF_WANTS"
            }
        },
        "contentCheckOk": true,
        "racyCheckOk": true
    });

    let resp = client
        .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
        .header("User-Agent", profile.user_agent)
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| classify_reqwest_error("YouTube player request failed", &e))?;

    let status = resp.status().as_u16();
    let body = read_text_limited(resp, MAX_JSON_BYTES)
        .await
        .map_err(|e| ResolverError::NetworkError(format!("reading YouTube player response failed: {e}")))?;

    Ok((status, body))
}

async fn probe_youtube_stream(
    client: &reqwest::Client,
    stream_url: &str,
    user_agent: &str,
) -> Option<u16> {
    let resp = client
        .get(stream_url)
        .header("User-Agent", user_agent)
        .header("Range", "bytes=0-1")
        .send()
        .await
        .ok()?;
    Some(resp.status().as_u16())
}

pub fn extract_youtube_video_id(url: &Url) -> Option<(String, bool)> {
    let host = url.host_str()?.to_ascii_lowercase();

    if host == "youtu.be" {
        let seg = url.path_segments()?.next()?.trim();
        if RE_VALID_YT_ID.is_match(seg) {
            return Some((seg.to_string(), true));
        }
    }

    let segments: Vec<&str> = url
        .path_segments()
        .map(|s| s.filter(|x| !x.is_empty()).collect())
        .unwrap_or_default();

    if segments.len() >= 2 {
        match segments[0] {
            "shorts" => {
                if RE_VALID_YT_ID.is_match(segments[1]) {
                    return Some((segments[1].to_string(), true));
                }
            }
            "embed" | "live" | "v" if RE_VALID_YT_ID.is_match(segments[1]) => {
                return Some((segments[1].to_string(), false));
            }
            _ => {}
        }
    }

    for (k, v) in url.query_pairs() {
        if k == "v" && RE_VALID_YT_ID.is_match(v.as_ref()) {
            return Some((v.to_string(), false));
        }
    }

    None
}

pub(crate) fn parse_innertube_response(raw_json: &str) -> YouTubeParsed {
    let mut out = YouTubeParsed::default();
    let Ok(val) = serde_json::from_str::<Value>(raw_json) else {
        return out;
    };

    out.status = val
        .get("playabilityStatus")
        .and_then(|p| p.get("status"))
        .and_then(|s| s.as_str())
        .map(|s| s.to_string());

    if let Some(details) = val.get("videoDetails") {
        out.title = details
            .get("title")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        out.author_name = details
            .get("author")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        out.duration_secs = details
            .get("lengthSeconds")
            .and_then(|v| v.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| v.as_f64()));

        if let Some(thumbs) = details
            .get("thumbnail")
            .and_then(|t| t.get("thumbnails"))
            .and_then(|arr| arr.as_array())
        {
            out.thumbnail_url = thumbs
                .last()
                .and_then(|t| t.get("url"))
                .and_then(|u| u.as_str())
                .filter(|u| validate_url_syntax(u).is_ok())
                .map(|s| s.to_string());
        }
    }

    if let Some(formats) = val
        .get("streamingData")
        .and_then(|s| s.get("formats"))
        .and_then(|f| f.as_array())
    {
        let mut best_score: u64 = 0;
        for fmt in formats {
            let Some(url_str) = fmt.get("url").and_then(|u| u.as_str()) else {
                continue;
            };
            if validate_url_syntax(url_str).is_err() {
                continue;
            }
            let mime = fmt
                .get("mimeType")
                .and_then(|m| m.as_str())
                .unwrap_or("video/mp4");
            if !mime.starts_with("video/mp4") {
                continue;
            }
            let height = fmt.get("height").and_then(|h| h.as_u64()).unwrap_or(0);
            let bitrate = fmt.get("bitrate").and_then(|b| b.as_u64()).unwrap_or(0);
            let score = (height.min(1080) * 1_000_000) + bitrate;
            if score >= best_score {
                best_score = score;
                out.stream_url = Some(url_str.to_string());
                let clean_mime = mime.split(';').next().unwrap_or("video/mp4").trim().to_string();
                out.content_type = Some(clean_mime);
            }
        }
    }

    if let Some(tracks) = val
        .get("captions")
        .and_then(|c| c.get("playerCaptionsTracklistRenderer"))
        .and_then(|r| r.get("captionTracks"))
        .and_then(|t| t.as_array())
    {
        for (idx, tr) in tracks.iter().enumerate() {
            let Some(base_url) = tr.get("baseUrl").and_then(|u| u.as_str()) else {
                continue;
            };
            if validate_url_syntax(base_url).is_err() {
                continue;
            }
            let url = if base_url.contains("fmt=") {
                base_url.to_string()
            } else if base_url.contains('?') {
                format!("{base_url}&fmt=vtt")
            } else {
                format!("{base_url}?fmt=vtt")
            };
            let language = tr
                .get("languageCode")
                .and_then(|l| l.as_str())
                .unwrap_or("und")
                .to_string();
            let label = tr
                .get("name")
                .and_then(|n| {
                    n.get("simpleText").and_then(|s| s.as_str()).or_else(|| {
                        n.get("runs")
                            .and_then(|r| r.as_array())
                            .and_then(|arr| arr.first())
                            .and_then(|item| item.get("text"))
                            .and_then(|t| t.as_str())
                    })
                })
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(language.as_str())
                .to_string();
            let is_auto_generated = tr.get("kind").and_then(|k| k.as_str()) == Some("asr");
            out.subtitle_tracks.push(ExtractedSubtitle {
                id: format!("yt-{idx}-{language}"),
                url,
                language,
                label,
                is_auto_generated,
                headers: Vec::new(),
            });
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_youtube_shorts_and_watch_ids() {
        let shorts = Url::parse("https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share").unwrap();
        assert_eq!(
            extract_youtube_video_id(&shorts),
            Some(("dQw4w9WgXcQ".to_string(), true))
        );

        let mobile_shorts = Url::parse("https://m.youtube.com/shorts/abcDEF_1234").unwrap();
        assert_eq!(
            extract_youtube_video_id(&mobile_shorts),
            Some(("abcDEF_1234".to_string(), true))
        );

        let short_link = Url::parse("https://youtu.be/dQw4w9WgXcQ?si=xyz").unwrap();
        assert_eq!(
            extract_youtube_video_id(&short_link),
            Some(("dQw4w9WgXcQ".to_string(), true))
        );

        let watch = Url::parse("https://www.youtube.com/watch?v=dQw4w9WgXcQ").unwrap();
        assert_eq!(
            extract_youtube_video_id(&watch),
            Some(("dQw4w9WgXcQ".to_string(), false))
        );
    }

    #[test]
    fn parses_innertube_progressive_mp4_fixture() {
        let fixture = r#"{
            "playabilityStatus": { "status": "OK" },
            "videoDetails": {
                "title": "Sample Short Video",
                "author": "HermitChannel",
                "lengthSeconds": "24",
                "thumbnail": {
                    "thumbnails": [
                        { "url": "https://i.ytimg.com/vi/abc/default.jpg" },
                        { "url": "https://i.ytimg.com/vi/abc/maxresdefault.jpg" }
                    ]
                }
            },
            "streamingData": {
                "formats": [
                    {
                        "itag": 18,
                        "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=18",
                        "mimeType": "video/mp4; codecs=\"avc1.42001E, mp4a.40.2\"",
                        "height": 360,
                        "bitrate": 450000
                    },
                    {
                        "itag": 22,
                        "url": "https://rr1---sn.googlevideo.com/videoplayback?itag=22",
                        "mimeType": "video/mp4; codecs=\"avc1.64001F, mp4a.40.2\"",
                        "height": 720,
                        "bitrate": 1200000
                    }
                ]
            }
        }"#;

        let parsed = parse_innertube_response(fixture);
        assert_eq!(parsed.status.as_deref(), Some("OK"));
        assert_eq!(parsed.title.as_deref(), Some("Sample Short Video"));
        assert_eq!(parsed.author_name.as_deref(), Some("HermitChannel"));
        assert_eq!(parsed.duration_secs, Some(24.0));
        assert_eq!(
            parsed.thumbnail_url.as_deref(),
            Some("https://i.ytimg.com/vi/abc/maxresdefault.jpg")
        );
        assert_eq!(
            parsed.stream_url.as_deref(),
            Some("https://rr1---sn.googlevideo.com/videoplayback?itag=22")
        );
        assert_eq!(parsed.content_type.as_deref(), Some("video/mp4"));
    }

    #[test]
    fn parses_innertube_caption_tracks() {
        let fixture = r#"{
            "captions": {
                "playerCaptionsTracklistRenderer": {
                    "captionTracks": [
                        {
                            "baseUrl": "https://www.youtube.com/api/timedtext?v=abc123&lang=en",
                            "name": { "simpleText": "English" },
                            "languageCode": "en"
                        },
                        {
                            "baseUrl": "https://www.youtube.com/api/timedtext?v=abc123&lang=es&fmt=srv3",
                            "name": { "runs": [{ "text": "Spanish (auto-generated)" }] },
                            "languageCode": "es",
                            "kind": "asr"
                        }
                    ]
                }
            }
        }"#;
        let parsed = parse_innertube_response(fixture);
        assert_eq!(parsed.subtitle_tracks.len(), 2);
        assert_eq!(
            parsed.subtitle_tracks[0].url,
            "https://www.youtube.com/api/timedtext?v=abc123&lang=en&fmt=vtt"
        );
        assert!(!parsed.subtitle_tracks[0].is_auto_generated);
        assert_eq!(parsed.subtitle_tracks[0].label, "English");
        assert_eq!(
            parsed.subtitle_tracks[1].url,
            "https://www.youtube.com/api/timedtext?v=abc123&lang=es&fmt=srv3"
        );
        assert!(parsed.subtitle_tracks[1].is_auto_generated);
    }
}
