//! Song facts for the back of the album art.
//! - BPM, key, energy and mood from ReccoBeats (needs the Spotify track id).
//!   Song mood (1.6) asks for the same three numbers on their own (`track_mood`):
//!   only the Spotify track id is sent, and only while Song mood is on.
//! - Writing, production and other credits from MusicBrainz, found by the
//!   song's ISRC code or, failing that, by title and artist.
//!
//! Only the track id, ISRC, title, artist and length are sent: once a song has played
//! for 5 seconds (song-details.js), or when the art is flipped. What comes back is kept
//! for a while (kept.rs), and both callers share it, so each service is asked once per song.
//! - A sharper album cover for players other than Spotify, from the Cover Art
//!   Archive (only the album and artist names are sent).

use crate::net::Polite;
use crate::net::{clean_title, http};
use kept::Kept;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::AppHandle;

pub mod kept;

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Features {
    tempo: f64,
    key: i64,
    mode: i64,
    energy: f64,
    danceability: f64,
    valence: f64,
    acousticness: f64,
    instrumentalness: f64,
    loudness: f64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Credit {
    role: String,
    names: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    features: Option<Features>,
    credits: Vec<Credit>,
    first_release: Option<String>,
    /// Link to the song's MusicBrainz page, for "see more".
    musicbrainz: Option<String>,
}

/// The song's place among those kept.
fn song_key(title: &str, artist: &str) -> String {
    format!("{}\u{1f}{}", title.trim(), artist.trim()).to_lowercase()
}

fn is_spotify_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// The song as it is kept, with ReccoBeats' numbers if it can be asked for them.
async fn with_features(app: &AppHandle, key: &str, spotify_id: Option<&str>) -> Kept {
    // One at a time, so the second caller finds the first one's answer.
    static ASKING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = ASKING.lock().await;
    let mut k = kept::get(app, key);
    let Some(id) = spotify_id.filter(|id| is_spotify_id(id) && !k.asked_features) else {
        return k;
    };
    if let Ok((f, isrc)) = features(id).await {
        k.info.features = f;
        k.isrc = isrc;
        k.asked_features = true;
        kept::put(app, k.clone());
    }
    k
}

#[tauri::command]
pub async fn track_info(
    app: AppHandle,
    spotify_id: Option<String>,
    isrc: Option<String>,
    title: String,
    artist: String,
    duration_ms: i64,
) -> Result<Info, String> {
    let key = song_key(&title, &artist);
    let k = with_features(&app, &key, spotify_id.as_deref()).await;
    if k.asked_credits {
        return Ok(k.info);
    }
    let isrc = isrc.filter(|s| !s.is_empty()).or(k.isrc);
    let found = match look_up_credits(isrc.as_deref(), &title, &artist, duration_ms).await {
        Ok(f) => f,
        Err(e) if k.info.features.is_none() => return Err(e),
        Err(_) => return Ok(k.info), // the credits are asked for again next time
    };
    // Song mood may have added its part in the meantime.
    let mut k = kept::get(&app, &key);
    k.info = Info {
        features: k.info.features,
        ..found
    };
    k.asked_credits = true;
    kept::put(&app, k.clone());
    Ok(k.info)
}

/// MusicBrainz' part. Empty when it doesn't know the song.
async fn look_up_credits(
    isrc: Option<&str>,
    title: &str,
    artist: &str,
    duration_ms: i64,
) -> Result<Info, String> {
    let mut info = Info::default();
    // The same song is often entered more than once; the first entry with
    // credits wins.
    let ids = recording_id(isrc, title, artist, duration_ms).await?;
    for id in ids.iter().take(2) {
        let v = mb_get(&format!(
            "recording/{id}?inc=artist-credits+artist-rels+work-rels+work-level-rels&fmt=json"
        ))
        .await?;
        info.musicbrainz = Some(format!("https://musicbrainz.org/recording/{id}"));
        info.first_release = v["first-release-date"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(String::from);
        info.credits = credits(&v);
        if !info.credits.is_empty() {
            break;
        }
    }
    Ok(info)
}

/// How lively and how bright a song is, for Song mood: ReccoBeats' energy and
/// valence (0 to 1) and its tempo in beats a minute.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Mood {
    energy: f64,
    valence: f64,
    tempo: f64,
}

/// Song mood for a Spotify track, or nothing when ReccoBeats doesn't know it.
/// Unlike `track_info` this never asks MusicBrainz, so it stays one small request.
#[tauri::command]
pub async fn track_mood(
    app: AppHandle,
    spotify_id: String,
    title: String,
    artist: String,
) -> Result<Option<Mood>, String> {
    let k = with_features(&app, &song_key(&title, &artist), Some(&spotify_id)).await;
    if !k.asked_features && is_spotify_id(&spotify_id) {
        return Err("Couldn't reach the song details service".into());
    }
    Ok(k.info.features.map(|f| Mood {
        energy: f.energy,
        valence: f.valence,
        tempo: f.tempo,
    }))
}

async fn features(spotify_id: &str) -> Result<(Option<Features>, Option<String>), String> {
    let r = http()
        .get("https://api.reccobeats.com/v1/audio-features")
        .query(&[("ids", spotify_id)])
        .polite()
        .await?;
    // An error isn't "doesn't know the song", which would be kept.
    if !r.status().is_success() {
        return Err(format!("ReccoBeats said {}", r.status().as_u16()));
    }
    let v = crate::net::json(r)
        .await
        .map_err(|_| "The song details service sent something Aster couldn't read".to_string())?;
    let Some(f) = v["content"].get(0) else {
        return Ok((None, None));
    };
    let n = |k: &str| f[k].as_f64().unwrap_or(0.0);
    let isrc = f["isrc"].as_str().map(String::from);
    if f["tempo"].as_f64().is_none() {
        return Ok((None, isrc));
    }
    Ok((
        Some(Features {
            tempo: n("tempo"),
            key: f["key"].as_i64().unwrap_or(-1),
            mode: f["mode"].as_i64().unwrap_or(1),
            energy: n("energy"),
            danceability: n("danceability"),
            valence: n("valence"),
            acousticness: n("acousticness"),
            instrumentalness: n("instrumentalness"),
            loudness: n("loudness"),
        }),
        isrc,
    ))
}

/// MusicBrainz asks for at most one request a second.
async fn mb_get(path: &str) -> Result<Value, String> {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let wait = {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let next = last
            .map(|t| t + Duration::from_millis(1100))
            .unwrap_or(now)
            .max(now);
        *last = Some(next);
        next - now
    };
    tokio::time::sleep(wait).await;
    let r = http()
        .get(format!("https://musicbrainz.org/ws/2/{path}"))
        .header("Accept", "application/json")
        .polite()
        .await
        .map_err(|_| "Couldn't reach MusicBrainz".to_string())?;
    if !r.status().is_success() {
        return Err(format!("MusicBrainz said {}", r.status().as_u16()));
    }
    crate::net::json(r)
        .await
        .map_err(|_| "MusicBrainz sent something Aster couldn't read".to_string())
}

/// Candidate MusicBrainz recordings, best match first.
async fn recording_id(
    isrc: Option<&str>,
    title: &str,
    artist: &str,
    duration_ms: i64,
) -> Result<Vec<String>, String> {
    let closest = |list: &[Value]| {
        let mut v: Vec<&Value> = list.iter().collect();
        if duration_ms > 0 {
            v.sort_by_key(|r| {
                r["length"]
                    .as_i64()
                    .map(|l| (l - duration_ms).abs())
                    .unwrap_or(i64::MAX)
            });
        }
        v.into_iter()
            .filter_map(|r| r["id"].as_str().map(String::from))
            .collect::<Vec<_>>()
    };
    if let Some(isrc) = isrc.filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric())) {
        if let Ok(v) = mb_get(&format!("isrc/{isrc}?fmt=json")).await {
            let ids = closest(v["recordings"].as_array().map(Vec::as_slice).unwrap_or(&[]));
            if !ids.is_empty() {
                return Ok(ids);
            }
        }
    }
    let q = |s: &str| s.replace(['\\', '"'], "");
    let first_artist = artist.split([',', '&']).next().unwrap_or(artist).trim();
    let query = format!(
        "recording:\"{}\" AND artist:\"{}\"",
        q(&clean_title(title)),
        q(first_artist)
    );
    let v = mb_get(&format!(
        "recording?query={}&limit=8&fmt=json",
        urlencode(&query)
    ))
    .await?;
    let list: Vec<Value> = v["recordings"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|r| r["score"].as_i64().unwrap_or(0) >= 90)
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    Ok(closest(&list))
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn cap(s: &str) -> String {
    let mut c = s.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

/// Group MusicBrainz relationships into roles, songwriters first.
fn credits(v: &Value) -> Vec<Credit> {
    let mut out: Vec<Credit> = Vec::new();
    let mut add = |role: String, name: &str| {
        if name.is_empty() {
            return;
        }
        match out.iter_mut().find(|c| c.role == role) {
            Some(c) => {
                if !c.names.iter().any(|n| n == name) {
                    c.names.push(name.to_string());
                }
            }
            None => out.push(Credit {
                role,
                names: vec![name.to_string()],
            }),
        }
    };
    let rels = v["relations"].as_array().cloned().unwrap_or_default();

    // Songwriting lives on the "work" (the composition), not the recording.
    for r in &rels {
        for w in r["work"]["relations"].as_array().into_iter().flatten() {
            let name = w["artist"]["name"].as_str().unwrap_or("");
            let role = match w["type"].as_str().unwrap_or("") {
                "writer" | "composer" | "lyricist" => "Written by",
                "arranger" => "Arrangement",
                "translator" => "Translation",
                _ => continue,
            };
            add(role.into(), name);
        }
    }
    for r in &rels {
        if r["target-type"].as_str() != Some("artist") {
            continue;
        }
        let name = r["artist"]["name"].as_str().unwrap_or("");
        let attrs: Vec<&str> = r["attributes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|a| {
                !matches!(
                    *a,
                    "additional" | "co" | "guest" | "solo" | "executive" | "assistant"
                )
            })
            .collect();
        let role = match r["type"].as_str().unwrap_or("") {
            "producer" => "Producer".to_string(),
            "mix" => "Mixing".to_string(),
            "mastering" => "Mastering".to_string(),
            "recording" | "engineer" | "audio" | "sound" => "Engineering".to_string(),
            "programming" => "Programming".to_string(),
            "remixer" => "Remix".to_string(),
            "arranger" | "instrument arranger" | "vocal arranger" => "Arrangement".to_string(),
            "conductor" => "Conductor".to_string(),
            "vocal" => attrs
                .first()
                .map(|a| cap(a))
                .unwrap_or_else(|| "Vocals".into()),
            "instrument" => attrs
                .first()
                .map(|a| cap(a))
                .unwrap_or_else(|| "Instruments".into()),
            "performer" => "Performer".to_string(),
            _ => continue,
        };
        add(role, name);
    }
    let order = |r: &str| match r {
        "Written by" => 0,
        "Producer" => 1,
        "Mixing" => 2,
        "Mastering" => 3,
        "Engineering" => 4,
        "Programming" | "Arrangement" | "Remix" | "Conductor" => 6,
        _ => 5, // vocals and instruments
    };
    out.sort_by_key(|c| order(&c.role));
    out
}

/// A sharper cover than Windows' thumbnail (usually 300px or less), for when
/// Spotify can't supply one: the album's front cover from the Cover Art Archive
/// at 500px (1200px when `big`, for a large window). The album is found through
/// a MusicBrainz search by album and artist, or, when the player doesn't name
/// the album, by song title and artist. Returned as a data: URL, since the page
/// only loads pictures from Spotify's servers. None when there is no confident
/// match or no cover; both are remembered for the session.
#[tauri::command]
pub async fn cover_art(
    artist: String,
    album: String,
    title: Option<String>,
    big: Option<bool>,
) -> Result<Option<String>, String> {
    let size = if big.unwrap_or(false) { 1200 } else { 500 };
    let q = |s: &str| s.replace(['\\', '"'], "");
    let album = clean_title(album.trim());
    let title = clean_title(title.as_deref().unwrap_or("").trim());
    let first_artist = artist
        .split([',', '&'])
        .next()
        .unwrap_or(&artist)
        .trim()
        .to_string();
    if first_artist.is_empty() || (album.is_empty() && title.is_empty()) {
        return Ok(None);
    }
    let key = format!(
        "{size}\u{1f}{}\u{1f}{}\u{1f}{}",
        first_artist.to_lowercase(),
        album.to_lowercase(),
        if album.is_empty() {
            title.to_lowercase()
        } else {
            String::new()
        }
    );
    static CACHE: Mutex<Vec<(String, Option<String>)>> = Mutex::new(Vec::new());
    if let Some(hit) = CACHE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v.clone())
    {
        return Ok(hit);
    }
    let mut ids: Vec<String> = Vec::new();
    if !album.is_empty() {
        let query = format!(
            "releasegroup:\"{}\" AND artist:\"{}\"",
            q(&album),
            q(&first_artist)
        );
        let v = mb_get(&format!(
            "release-group?query={}&limit=5&fmt=json",
            urlencode(&query)
        ))
        .await?;
        for g in v["release-groups"].as_array().into_iter().flatten() {
            if g["score"].as_i64().unwrap_or(0) >= 90 {
                if let Some(id) = g["id"].as_str() {
                    ids.push(id.to_string());
                }
            }
        }
    }
    if ids.is_empty() && !title.is_empty() {
        // No album named, or none matched: the albums this song is on, albums first.
        let query = format!(
            "recording:\"{}\" AND artist:\"{}\"",
            q(&title),
            q(&first_artist)
        );
        let v = mb_get(&format!(
            "recording?query={}&limit=5&fmt=json",
            urlencode(&query)
        ))
        .await?;
        let mut albums = Vec::new();
        let mut others = Vec::new();
        for r in v["recordings"].as_array().into_iter().flatten() {
            if r["score"].as_i64().unwrap_or(0) < 90 {
                continue;
            }
            for rel in r["releases"].as_array().into_iter().flatten() {
                let g = &rel["release-group"];
                let Some(id) = g["id"].as_str() else { continue };
                let list = if g["primary-type"].as_str() == Some("Album") {
                    &mut albums
                } else {
                    &mut others
                };
                if !list.iter().any(|x: &String| x == id) {
                    list.push(id.to_string());
                }
            }
        }
        ids = albums.into_iter().chain(others).collect();
    }
    // archive.org can be slow to hand over the file: allow it longer than other lookups.
    static SLOW: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    let client = SLOW.get_or_init(|| crate::net::client(Duration::from_secs(30)));
    let mut found = None;
    'groups: for id in ids.iter().take(3) {
        // Not every cover has a 1200px copy: fall back to 500px.
        for s in if size == 1200 {
            &[1200, 500][..]
        } else {
            &[500][..]
        } {
            // The archive answers with a redirect to the file on archive.org.
            let r = client
                .get(format!(
                    "https://coverartarchive.org/release-group/{id}/front-{s}"
                ))
                .polite()
                .await
                .map_err(|_| "Couldn't reach the Cover Art Archive".to_string())?;
            if r.status() == reqwest::StatusCode::NOT_FOUND {
                if *s == 500 {
                    continue 'groups; // this album has no front cover
                }
                continue;
            }
            if !r.status().is_success() {
                return Err(format!(
                    "The Cover Art Archive said {}",
                    r.status().as_u16()
                ));
            }
            let said = r
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_ascii_lowercase();
            if r.content_length().is_some_and(|n| n > MAX_COVER as u64) {
                continue 'groups;
            }
            let bytes = crate::net::body(r, MAX_COVER)
                .await
                .map_err(|_| "The cover download was cut off".to_string())?;
            let Some(url) = crate::net::picture_url(&bytes, &said) else {
                continue 'groups;
            };
            found = Some(url);
            break 'groups;
        }
    }
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if cache.len() >= 24 {
        cache.remove(0);
    }
    cache.push((key, found.clone()));
    Ok(found)
}

/// The biggest cover Aster takes.
const MAX_COVER: usize = 6_000_000;
