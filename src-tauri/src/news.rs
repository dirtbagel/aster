//! News: reads the RSS and Atom feeds you chose (feed-rs does the parsing).
//!
//! - `news_fetch` downloads one feed and returns its newest stories.
//! - `news_image` downloads a story's picture and hands it to the page as a
//!   data URL, so the page itself never loads anything from news sites.
//! - `news_open` opens a story in your web browser, but only a link that a
//!   feed fetched here actually listed.

use crate::net::Polite;
use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Story {
    title: String,
    link: String,
    summary: String,
    /// Unix ms, 0 if the feed gave no date.
    published_ms: i64,
    /// The story's picture, if the feed names one.
    image: Option<String>,
}

#[derive(Serialize)]
pub struct Feed {
    title: String,
    stories: Vec<Story>,
}

/// Story links the feeds have shown, and when each was last seen. Feeds are read
/// again every few minutes, so links not seen for a day are forgotten; this keeps
/// the list from growing for as long as Aster stays open.
fn links() -> &'static Mutex<HashMap<String, Instant>> {
    static L: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(HashMap::new()))
}
const LINK_KEEP: Duration = Duration::from_secs(86_400);
/// The biggest feed Aster reads.
const MAX_FEED: usize = 5 * 1024 * 1024;
fn web(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

/// Feed text without HTML tags or runs of spaces, cut to about `max` characters.
pub(crate) fn plain(s: &str, max: usize) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let out = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    let words: Vec<&str> = out.split_whitespace().collect();
    let mut s = words.join(" ");
    if s.chars().count() > max {
        s = s
            .chars()
            .take(max)
            .collect::<String>()
            .trim_end()
            .to_string()
            + "…";
    }
    s
}

/// The address of the first `<img src="…">` in some HTML.
fn first_img(html: &str) -> Option<String> {
    let at = html.find("<img")?;
    let tag = &html[at..];
    let tag = &tag[..tag.find('>').unwrap_or(tag.len())];
    let attr = |name: &str| {
        let mut from = 0;
        while let Some(i) = tag[from..].find(name) {
            let i = from + i;
            from = i + name.len();
            // A whole attribute name: "src=" must not match inside "data-src=" or "srcset=".
            if !tag[..i].ends_with(char::is_whitespace) {
                continue;
            }
            let rest = &tag[from..];
            let quote = rest.chars().next().filter(|c| *c == '"' || *c == '\'')?;
            return rest[1..]
                .split(quote)
                .next()
                .map(|v| v.replace("&amp;", "&"));
        }
        None
    };
    // Feeds like NASA's point src at the full-size photo, often several megabytes. When
    // the tag offers smaller copies, take the one nearest 600 pixels wide (a little bigger beats a little smaller).
    let smaller = attr("srcset=").and_then(|set| {
        set.split(',')
            .filter_map(|c| {
                let mut parts = c.split_whitespace();
                let url = parts.next()?;
                let w: u32 = parts.next()?.strip_suffix('w')?.parse().ok()?;
                Some((url.to_string(), w))
            })
            .min_by_key(|(_, w)| if *w >= 600 { *w - 600 } else { (600 - *w) * 4 })
            .map(|(u, _)| u)
    });
    smaller.or_else(|| attr("src="))
}

/// news.js tries a starting source once more when it hears this.
const SLOW: &str = "That news source took too long to answer";

#[tauri::command]
pub async fn news_fetch(url: String) -> Result<Feed, String> {
    if !web(&url) {
        return Err("A feed address starts with https://".into());
    }
    let r = crate::net::http().get(&url).polite().await.map_err(|e| {
        if e == crate::net::TOO_LONG {
            SLOW.to_string()
        } else {
            "Couldn't reach that news source".to_string()
        }
    })?;
    if !r.status().is_success() {
        return Err(format!("The news source answered {}", r.status()));
    }
    let mut r = r;
    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = r.chunk().await.map_err(|e| {
        if e.is_timeout() {
            SLOW.to_string()
        } else {
            "The news source stopped part way through".to_string()
        }
    })? {
        if bytes.len() + chunk.len() > MAX_FEED {
            return Err("That news feed is too big (over 5 MB)".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let feed = feed_rs::parser::parse(&bytes[..])
        .map_err(|_| "That address isn't a news feed (RSS or Atom)".to_string())?;
    {
        let mut l = links().lock().unwrap_or_else(|e| e.into_inner());
        l.retain(|_, seen| seen.elapsed() < LINK_KEEP);
    }
    let mut stories = Vec::new();
    for e in feed.entries.into_iter().take(30) {
        let Some(link) = e.links.first().map(|l| l.href.clone()).filter(|l| web(l)) else {
            continue;
        };
        let title = e.title.map(|t| plain(&t.content, 200)).unwrap_or_default();
        if title.is_empty() {
            continue;
        }
        let short = e.summary.map(|t| t.content);
        let body = e.content.and_then(|c| c.body);
        let summary = plain(
            short.as_deref().or(body.as_deref()).unwrap_or_default(),
            240,
        );
        let image = e.media.iter().find_map(|m| {
            m.thumbnails
                .first()
                .map(|t| t.image.uri.clone())
                .or_else(|| {
                    m.content
                        .iter()
                        .filter(|c| {
                            c.content_type
                                .as_ref()
                                .is_none_or(|t| t.to_string().starts_with("image/"))
                        })
                        .find_map(|c| c.url.as_ref().map(|u| u.to_string()))
                })
        });
        // Many feeds only put the picture inside the story's HTML: the short summary
        // first, then the full story (where NASA keeps it).
        let image = image
            .or_else(|| short.as_deref().and_then(first_img))
            .or_else(|| body.as_deref().and_then(first_img));
        let published_ms = e
            .published
            .or(e.updated)
            .map(|d| d.timestamp().as_millisecond())
            .unwrap_or(0);
        links()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(link.clone(), Instant::now());
        stories.push(Story {
            title,
            link,
            summary,
            published_ms,
            image: image.filter(|u| web(u)),
        });
    }
    Ok(Feed {
        title: feed
            .title
            .map(|t| plain(&t.content, 60))
            .unwrap_or_default(),
        stories,
    })
}

/// A story's picture as a data URL (pictures only, up to 3 MB).
#[tauri::command]
pub async fn news_image(url: String) -> Option<String> {
    if !web(&url) {
        return None;
    }
    let r = crate::net::http().get(&url).polite().await.ok()?;
    let kind = r
        .headers()
        .get(reqwest::header::CONTENT_TYPE)?
        .to_str()
        .ok()?
        .split(';')
        .next()?
        .trim()
        .to_string();
    if !kind.starts_with("image/") || kind.contains("svg") || !r.status().is_success() {
        return None;
    }
    // Skip big pictures before downloading them, when the server says their size.
    if r.content_length().is_some_and(|n| n > 3 * 1024 * 1024) {
        return None;
    }
    let bytes = r.bytes().await.ok()?;
    if bytes.len() > 3 * 1024 * 1024 {
        return None;
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{kind};base64,{b64}"))
}

#[tauri::command]
pub fn news_open(url: String) -> Result<(), String> {
    if !web(&url)
        || !links()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains_key(&url)
    {
        return Err("Aster only opens stories from your news feeds".into());
    }
    unsafe {
        let r = ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &HSTRING::from(url.as_str()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        if r.0 as isize <= 32 {
            return Err("Windows couldn't open your browser".into());
        }
    }
    Ok(())
}
