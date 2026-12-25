use std::sync::LazyLock;

use regex::Regex;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

use crate::models::{CaptionCue, CaptionTrackInfo, ResolverError};
use crate::net::{read_text_limited, validate_url_syntax, MAX_CAPTION_BYTES};
use crate::resolver::url_utils::classify_reqwest_error;

static RE_TIMEDTEXT_TEXT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?s)<text\b([^>]*)>(.*?)</text>"#).expect("valid text tag regex"));
static RE_TIMEDTEXT_P: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?s)<p\b([^>]*)>(.*?)</p>"#).expect("valid p tag regex"));
static RE_ATTR_START: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bstart\s*=\s*["']([^"']+)["']"#).expect("valid start attr regex"));
static RE_ATTR_DUR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bdur\s*=\s*["']([^"']+)["']"#).expect("valid dur attr regex"));
static RE_ATTR_T: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bt\s*=\s*["']([^"']+)["']"#).expect("valid t attr regex"));
static RE_ATTR_D: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bd\s*=\s*["']([^"']+)["']"#).expect("valid d attr regex"));
static RE_ENTITY_DEC: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"&#(\d+);").expect("valid dec entity regex"));
static RE_ENTITY_HEX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"&#[xX]([0-9a-fA-F]+);").expect("valid hex entity regex"));

#[derive(Debug, Clone)]
pub struct ExtractedSubtitle {
    pub id: String,
    pub url: String,
    pub language: String,
    pub label: String,
    pub is_auto_generated: bool,
    pub headers: Vec<(String, String)>,
}

impl ExtractedSubtitle {
    pub fn to_info(&self) -> CaptionTrackInfo {
        CaptionTrackInfo {
            id: self.id.clone(),
            language: self.language.clone(),
            label: self.label.clone(),
            is_auto_generated: self.is_auto_generated,
        }
    }
}

fn is_english_language(lang: &str) -> bool {
    let lower = lang.trim().to_ascii_lowercase();
    lower == "en"
        || lower == "eng"
        || lower.starts_with("en-")
        || lower.starts_with("en_")
}

pub fn select_preferred_track<'a>(
    tracks: &'a [ExtractedSubtitle],
    requested_id: Option<&str>,
) -> Option<&'a ExtractedSubtitle> {
    if tracks.is_empty() {
        return None;
    }

    if let Some(id) = requested_id {
        if let Some(found) = tracks.iter().find(|t| t.id == id) {
            return Some(found);
        }
    }

    tracks
        .iter()
        .find(|t| !t.is_auto_generated && is_english_language(&t.language))
        .or_else(|| tracks.iter().find(|t| is_english_language(&t.language)))
        .or_else(|| tracks.iter().find(|t| !t.is_auto_generated))
        .or_else(|| tracks.first())
}

pub async fn fetch_and_parse_captions(
    client: &reqwest::Client,
    track: &ExtractedSubtitle,
) -> Result<Vec<CaptionCue>, ResolverError> {
    validate_url_syntax(&track.url).map_err(ResolverError::InvalidInput)?;

    let mut header_map = HeaderMap::new();
    for (k, v) in &track.headers {
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            header_map.insert(name, val);
        }
    }

    let resp = client
        .get(&track.url)
        .headers(header_map)
        .send()
        .await
        .map_err(|e| classify_reqwest_error("Caption track request failed", &e))?;

    let status = resp.status();
    if !status.is_success() {
        return Err(ResolverError::NetworkError(format!(
            "Caption endpoint returned HTTP {}",
            status.as_u16()
        )));
    }

    let body = read_text_limited(resp, MAX_CAPTION_BYTES)
        .await
        .map_err(|e| ResolverError::NetworkError(format!("Reading caption response failed: {e}")))?;

    Ok(parse_captions_text(&body))
}

pub fn parse_captions_text(raw: &str) -> Vec<CaptionCue> {
    let trimmed = raw.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let raw_cues = if trimmed.starts_with('<')
        || trimmed.contains("<transcript")
        || trimmed.contains("<timedtext")
    {
        parse_youtube_timedtext_xml(trimmed)
    } else {
        parse_vtt_or_srt(trimmed)
    };

    collapse_duplicate_cues(raw_cues)
}

fn collapse_duplicate_cues(cues: Vec<CaptionCue>) -> Vec<CaptionCue> {
    let mut out: Vec<CaptionCue> = Vec::with_capacity(cues.len());
    for mut cue in cues {
        if cue.text.trim().is_empty() || cue.end_secs <= cue.start_secs {
            continue;
        }
        if let Some(prev) = out.last_mut() {
            if prev.text == cue.text && cue.start_secs <= prev.end_secs + 0.08 {
                prev.end_secs = prev.end_secs.max(cue.end_secs);
                continue;
            }
            if (prev.start_secs - cue.start_secs).abs() < 0.01
                && (prev.end_secs - cue.end_secs).abs() < 0.01
                && prev.text == cue.text
            {
                continue;
            }
        }
        cue.start_secs = (cue.start_secs * 1000.0).round() / 1000.0;
        cue.end_secs = (cue.end_secs * 1000.0).round() / 1000.0;
        out.push(cue);
    }
    out
}

fn parse_vtt_or_srt(input: &str) -> Vec<CaptionCue> {
    let normalized = input.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.lines().collect();
    let mut cues = Vec::new();
    let mut i = 0usize;

    while i < lines.len() {
        let line = lines[i].trim();
        if line.is_empty() {
            i += 1;
            continue;
        }

        if line.starts_with("WEBVTT")
            || line.starts_with("Kind:")
            || line.starts_with("Language:")
        {
            i += 1;
            continue;
        }

        if line.starts_with("NOTE")
            || line.starts_with("STYLE")
            || line.starts_with("REGION")
        {
            i += 1;
            while i < lines.len() && !lines[i].trim().is_empty() {
                i += 1;
            }
            continue;
        }

        if let Some((start_secs, end_secs)) = parse_timing_line(line) {
            i += 1;
            let mut text_lines = Vec::new();
            while i < lines.len() && !lines[i].trim().is_empty() {
                text_lines.push(lines[i]);
                i += 1;
            }
            let text = clean_caption_fragment(&text_lines.join("\n"));
            if !text.is_empty() && end_secs > start_secs {
                cues.push(CaptionCue {
                    start_secs,
                    end_secs,
                    text,
                });
            }
            continue;
        }

        i += 1;
    }

    cues
}

fn parse_timing_line(line: &str) -> Option<(f64, f64)> {
    let (left, right_and_settings) = line.split_once("-->")?;
    let start = parse_timestamp(left.trim())?;
    let end_token = right_and_settings.split_whitespace().next()?;
    let end = parse_timestamp(end_token)?;
    Some((start, end))
}

fn parse_timestamp(raw: &str) -> Option<f64> {
    let clean = raw.trim().replace(',', ".");
    let parts: Vec<&str> = clean.split(':').collect();
    match parts.len() {
        2 => {
            let mins = parts[0].parse::<f64>().ok()?;
            let secs = parts[1].parse::<f64>().ok()?;
            Some(mins * 60.0 + secs)
        }
        3 => {
            let hours = parts[0].parse::<f64>().ok()?;
            let mins = parts[1].parse::<f64>().ok()?;
            let secs = parts[2].parse::<f64>().ok()?;
            Some(hours * 3600.0 + mins * 60.0 + secs)
        }
        _ => None,
    }
}

fn parse_youtube_timedtext_xml(input: &str) -> Vec<CaptionCue> {
    let mut cues = Vec::new();

    for cap in RE_TIMEDTEXT_TEXT.captures_iter(input) {
        let attrs = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let inner = cap.get(2).map(|m| m.as_str()).unwrap_or("");
        let Some(start) = extract_xml_attr_f64(attrs, &RE_ATTR_START) else {
            continue;
        };
        let dur = extract_xml_attr_f64(attrs, &RE_ATTR_DUR)
            .unwrap_or(2.0)
            .max(0.2);
        let text = clean_caption_fragment(inner);
        if !text.is_empty() {
            cues.push(CaptionCue {
                start_secs: start,
                end_secs: start + dur,
                text,
            });
        }
    }

    if !cues.is_empty() {
        return cues;
    }

    for cap in RE_TIMEDTEXT_P.captures_iter(input) {
        let attrs = cap.get(1).map(|m| m.as_str()).unwrap_or("");
        let inner = cap.get(2).map(|m| m.as_str()).unwrap_or("");
        let Some(start_ms) = extract_xml_attr_f64(attrs, &RE_ATTR_T) else {
            continue;
        };
        let dur_ms = extract_xml_attr_f64(attrs, &RE_ATTR_D)
            .unwrap_or(2000.0)
            .max(200.0);
        let text = clean_caption_fragment(inner);
        if !text.is_empty() {
            cues.push(CaptionCue {
                start_secs: start_ms / 1000.0,
                end_secs: (start_ms + dur_ms) / 1000.0,
                text,
            });
        }
    }

    cues
}

fn extract_xml_attr_f64(attrs: &str, re: &Regex) -> Option<f64> {
    let val = re.captures(attrs)?.get(1)?.as_str();
    val.parse::<f64>().ok()
}

fn clean_caption_fragment(raw: &str) -> String {
    let no_tags = strip_markup_tags(raw);
    let decoded = decode_entities(&no_tags);
    decoded
        .lines()
        .map(|line| {
            line.split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
        })
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn strip_markup_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(lt_idx) = rest.find('<') {
        out.push_str(&rest[..lt_idx]);
        let after_lt = &rest[lt_idx + 1..];
        if let Some(delim_idx) = after_lt.find(['<', '>']) {
            if after_lt.as_bytes()[delim_idx] == b'<' {
                out.push('<');
                out.push_str(&after_lt[..delim_idx]);
                rest = &after_lt[delim_idx..];
            } else {
                let inner = &after_lt[..delim_idx];
                let starts_like_tag = inner.starts_with('/')
                    || inner.starts_with('!')
                    || inner.starts_with(|c: char| c.is_ascii_alphabetic() || c.is_ascii_digit());
                if starts_like_tag {
                    rest = &after_lt[delim_idx + 1..];
                } else {
                    out.push('<');
                    out.push_str(&after_lt[..delim_idx + 1]);
                    rest = &after_lt[delim_idx + 1..];
                }
            }
        } else {
            out.push('<');
            out.push_str(after_lt);
            return out;
        }
    }
    out.push_str(rest);
    out
}

fn decode_entities(raw: &str) -> String {
    let mut s = raw
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("\\n", "\n");

    if s.contains("&#") {
        s = RE_ENTITY_DEC
            .replace_all(&s, |caps: &regex::Captures| {
                caps.get(1)
                    .and_then(|m| m.as_str().parse::<u32>().ok())
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| caps[0].to_string())
            })
            .into_owned();
        s = RE_ENTITY_HEX
            .replace_all(&s, |caps: &regex::Captures| {
                caps.get(1)
                    .and_then(|m| u32::from_str_radix(m.as_str(), 16).ok())
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| caps[0].to_string())
            })
            .into_owned();
    }

    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_webvtt_with_inline_tags_and_entities() {
        let vtt = "\u{feff}WEBVTT
Kind: captions
Language: en

NOTE Ignore this block

00:00.500 --> 00:02.750 align:start position:0%
<c>Hello &amp; welcome</c>

12
00:03.000 --> 00:05.250
Line one &quot;quoted&quot;
Line &#39;two&#39;
";
        let cues = parse_captions_text(vtt);
        assert_eq!(cues.len(), 2);
        assert!((cues[0].start_secs - 0.5).abs() < 0.001);
        assert!((cues[0].end_secs - 2.75).abs() < 0.001);
        assert_eq!(cues[0].text, "Hello & welcome");
        assert_eq!(cues[1].text, "Line one \"quoted\"\nLine 'two'");
    }

    #[test]
    fn parses_srt_timestamps_and_deduplicates_adjacent_cues() {
        let srt = "1
00:01:02,250 --> 00:01:04,500
Check the trunk space

2
00:01:04,520 --> 00:01:06,000
Check the trunk space

3
00:01:06,100 --> 00:01:08,000
<i>Everything fits cleanly</i>
";
        let cues = parse_captions_text(srt);
        assert_eq!(cues.len(), 2);
        assert!((cues[0].start_secs - 62.25).abs() < 0.001);
        assert!((cues[0].end_secs - 66.0).abs() < 0.001);
        assert_eq!(cues[0].text, "Check the trunk space");
        assert_eq!(cues[1].text, "Everything fits cleanly");
    }

    #[test]
    fn parses_youtube_timedtext_xml_and_srv3_formats() {
        let legacy_xml = r#"<?xml version="1.0" encoding="utf-8" ?>
        <transcript>
          <text start="1.25" dur="2.5">First line &amp; test</text>
          <text start="4.0" dur="1.5">Second line&#x27;s ok</text>
        </transcript>"#;
        let cues = parse_captions_text(legacy_xml);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].text, "First line & test");
        assert!((cues[0].end_secs - 3.75).abs() < 0.001);
        assert_eq!(cues[1].text, "Second line's ok");

        let srv3_xml = r#"<?xml version="1.0" encoding="utf-8" ?>
        <timedtext format="3"><body>
          <p t="1500" d="2200"><s>Hello </s><s>world</s></p>
        </body></timedtext>"#;
        let cues_srv3 = parse_captions_text(srv3_xml);
        assert_eq!(cues_srv3.len(), 1);
        assert!((cues_srv3[0].start_secs - 1.5).abs() < 0.001);
        assert!((cues_srv3[0].end_secs - 3.7).abs() < 0.001);
        assert_eq!(cues_srv3[0].text, "Hello world");
    }

    #[test]
    fn selects_preferred_caption_track() {
        let tracks = vec![
            ExtractedSubtitle {
                id: "es-auto".to_string(),
                url: "https://example.com/es.vtt".to_string(),
                language: "es".to_string(),
                label: "Spanish (auto)".to_string(),
                is_auto_generated: true,
                headers: vec![],
            },
            ExtractedSubtitle {
                id: "en-auto".to_string(),
                url: "https://example.com/en-auto.vtt".to_string(),
                language: "en-US".to_string(),
                label: "English (auto)".to_string(),
                is_auto_generated: true,
                headers: vec![],
            },
            ExtractedSubtitle {
                id: "en-manual".to_string(),
                url: "https://example.com/en.vtt".to_string(),
                language: "en".to_string(),
                label: "English".to_string(),
                is_auto_generated: false,
                headers: vec![],
            },
        ];

        assert_eq!(
            select_preferred_track(&tracks, None).map(|t| t.id.as_str()),
            Some("en-manual")
        );
        assert_eq!(
            select_preferred_track(&tracks, Some("es-auto")).map(|t| t.id.as_str()),
            Some("es-auto")
        );
    }

    #[test]
    fn strip_markup_tags_preserves_unclosed_angle_bracket() {
        assert_eq!(
            strip_markup_tags("ratio < 2x speed"),
            "ratio < 2x speed"
        );
        assert_eq!(
            strip_markup_tags("<i>hello</i> and ratio < 2x"),
            "hello and ratio < 2x"
        );
    }
}
