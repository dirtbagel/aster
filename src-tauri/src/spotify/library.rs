//! What Aster asks Spotify once you're signed in: the song, its album, your likes, playlists and queue.

use super::sign_in::enc;
use super::{api, api_error, api_first, Spotify};
use serde::Serialize;
use serde_json::Value;
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};

/// How long a song's place in Liked Songs is believed before asking again. Aster looks at the
/// current song every minute, and each look would otherwise spend some of Spotify's quota.
const LIKED_FOR: Duration = Duration::from_secs(600);

/// Between two pages of playlists, so a large library isn't asked for in one burst.
const PAGE_GAP: Duration = Duration::from_millis(500);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Current {
    id: String,
    uri: String,
    title: String,
    artist: Option<String>,
    liked: Option<bool>,
    artist_uri: Option<String>,
    album_uri: Option<String>,
    album_id: Option<String>,
    isrc: Option<String>,
    release_date: Option<String>,
    track_number: Option<i64>,
    disc_number: Option<i64>,
    total_tracks: Option<i64>,
    explicit: bool,
    popularity: Option<i64>,
    /// The album cover at its largest (usually 640px), sharper than Windows' thumbnail.
    image: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumInfo {
    label: Option<String>,
    copyright: Option<String>,
    release_date: Option<String>,
    album_type: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    id: String,
    name: String,
    image: Option<String>,
    count: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueItem {
    title: String,
    artist: String,
    duration_ms: i64,
    image: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Queue {
    /// What Spotify thinks is playing, to match against Windows' view.
    current: Option<String>,
    current_artist: Option<String>,
    /// The same song in full, when it was asked for and is one that can be liked.
    song: Option<Current>,
    items: Vec<QueueItem>,
}

/// The song in an answer from Spotify, and whether it's in Liked Songs.
async fn song(app: &AppHandle, state: &Spotify, item: &Value) -> Option<Current> {
    // No id: ads, local files, DJ voice-overs.
    let (id, uri) = (item["id"].as_str()?, item["uri"].as_str()?);
    if item["type"].as_str() != Some("track") {
        return None; // a podcast
    }
    let liked = liked_state(app, state, id, uri).await;
    Some(Current {
        id: id.to_string(),
        uri: uri.to_string(),
        title: item["name"].as_str().unwrap_or_default().to_string(),
        artist: artists(item),
        liked,
        artist_uri: item["artists"][0]["uri"].as_str().map(String::from),
        album_uri: item["album"]["uri"].as_str().map(String::from),
        album_id: item["album"]["id"].as_str().map(String::from),
        isrc: item["external_ids"]["isrc"].as_str().map(String::from),
        release_date: item["album"]["release_date"].as_str().map(String::from),
        track_number: item["track_number"].as_i64(),
        disc_number: item["disc_number"].as_i64(),
        total_tracks: item["album"]["total_tracks"].as_i64(),
        explicit: item["explicit"].as_bool().unwrap_or(false),
        popularity: item["popularity"].as_i64(),
        image: item["album"]["images"].as_array().and_then(|list| {
            list.iter()
                .max_by_key(|i| i["width"].as_i64().unwrap_or(0))
                .and_then(|i| i["url"].as_str())
                .filter(|u| u.starts_with("https://"))
                .map(String::from)
        }),
    })
}

/// Label and copyright line for the song info card.
#[tauri::command]
pub async fn spotify_album(
    id: String,
    app: AppHandle,
    state: State<'_, Spotify>,
) -> Result<AlbumInfo, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Bad album id".into());
    }
    let (s, v) = api(
        &app,
        &state,
        reqwest::Method::GET,
        &format!("/albums/{id}"),
        None,
    )
    .await?;
    if !s.is_success() {
        return Err(api_error(s, &v));
    }
    let text = |x: &Value| {
        x.as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(String::from)
    };
    let copyright = v["copyrights"]
        .as_array()
        .and_then(|a| a.iter().find(|c| c["type"] == "P").or_else(|| a.first()))
        .and_then(|c| text(&c["text"]));
    Ok(AlbumInfo {
        label: text(&v["label"]),
        copyright,
        release_date: text(&v["release_date"]),
        album_type: text(&v["album_type"]),
    })
}

async fn liked_state(app: &AppHandle, state: &Spotify, id: &str, uri: &str) -> Option<bool> {
    let known = |since: Option<Instant>| {
        let kept = state.liked.lock().unwrap();
        let (song, liked, at) = kept.as_ref()?;
        let good = since.map_or(at.elapsed() < LIKED_FOR, |s| *at > s);
        (song == uri && good).then_some(*liked)
    };
    if let Some(liked) = known(None) {
        return Some(liked);
    }
    let asked = Instant::now();
    // /me/library is current; /me/tracks is the older endpoint, now refused
    // (403) for development-mode apps.
    let paths = [
        format!("/me/library/contains?uris={}", enc(uri)),
        format!("/me/tracks/contains?ids={}", enc(id)),
    ];
    let (s, v) = api_first(app, state, reqwest::Method::GET, &paths, None)
        .await
        .ok()?;
    if !s.is_success() {
        return None;
    }
    // The heart was clicked while this was on its way: that is the newer answer.
    if let Some(liked) = known(Some(asked)) {
        return Some(liked);
    }
    let liked = v.as_array()?.first()?.as_bool()?;
    *state.liked.lock().unwrap() = Some((uri.to_string(), liked, Instant::now()));
    Some(liked)
}

#[tauri::command]
pub async fn spotify_set_liked(
    app: AppHandle,
    state: State<'_, Spotify>,
    id: String,
    uri: String,
    liked: bool,
) -> Result<(), String> {
    let method = if liked {
        reqwest::Method::PUT
    } else {
        reqwest::Method::DELETE
    };
    let paths = [
        format!("/me/library?uris={}", enc(&uri)),
        format!("/me/tracks?ids={}", enc(&id)),
    ];
    let (s, v) = api_first(&app, &state, method, &paths, None).await?;
    if s.is_success() {
        *state.liked.lock().unwrap() = Some((uri, liked, Instant::now()));
        Ok(())
    } else {
        Err(api_error(s, &v))
    }
}

/// Playlists the user can add to: their own, plus collaborative ones.
#[tauri::command]
pub async fn spotify_playlists(
    app: AppHandle,
    state: State<'_, Spotify>,
) -> Result<Vec<Playlist>, String> {
    let known = state.me.lock().unwrap().clone();
    let my_id = match known {
        Some(id) => id,
        None => {
            let (s, me) = api(&app, &state, reqwest::Method::GET, "/me", None).await?;
            if !s.is_success() {
                return Err(api_error(s, &me));
            }
            let id = me["id"].as_str().unwrap_or_default().to_string();
            if !id.is_empty() {
                *state.me.lock().unwrap() = Some(id.clone());
            }
            id
        }
    };

    let mut out = Vec::new();
    let mut next = Some("/me/playlists?limit=50".to_string());
    while let Some(path) = next.take() {
        let (s, page) = api(&app, &state, reqwest::Method::GET, &path, None).await?;
        if !s.is_success() {
            return Err(api_error(s, &page));
        }
        for p in page["items"].as_array().into_iter().flatten() {
            let mine = p["owner"]["id"].as_str() == Some(my_id.as_str());
            if !(mine || p["collaborative"].as_bool().unwrap_or(false)) {
                continue;
            }
            let image = p["images"].as_array().and_then(|imgs| {
                imgs.iter()
                    .rfind(|i| i["width"].as_u64().unwrap_or(640) >= 60)
                    .or(imgs.last())
                    .and_then(|i| i["url"].as_str())
                    .map(String::from)
            });
            let count = p["items"]["total"]
                .as_u64()
                .or(p["tracks"]["total"].as_u64())
                .unwrap_or(0);
            out.push(Playlist {
                id: p["id"].as_str().unwrap_or_default().to_string(),
                name: p["name"].as_str().unwrap_or_default().to_string(),
                image,
                count,
            });
        }
        // Spotify hands back an absolute URL for the next page.
        next = page["next"]
            .as_str()
            .map(String::from)
            .filter(|_| out.len() < 300);
        if next.is_some() {
            tokio::time::sleep(PAGE_GAP).await;
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn spotify_add_to_playlist(
    app: AppHandle,
    state: State<'_, Spotify>,
    playlist_id: String,
    uri: String,
) -> Result<(), String> {
    let id = enc(&playlist_id);
    let paths = [
        format!("/playlists/{id}/items"),
        format!("/playlists/{id}/tracks"),
    ];
    let body = serde_json::json!({ "uris": [uri] });
    let (s, v) = api_first(&app, &state, reqwest::Method::POST, &paths, Some(body)).await?;
    if s.is_success() {
        Ok(())
    } else {
        Err(api_error(s, &v))
    }
}

/// Up next and the current song, which Spotify gives in one answer. `with_song`: the song too, which
/// can take a second request to see if it's liked.
#[tauri::command]
pub async fn spotify_queue(
    app: AppHandle,
    state: State<'_, Spotify>,
    with_song: bool,
) -> Result<Queue, String> {
    let (s, body) = api(&app, &state, reqwest::Method::GET, "/me/player/queue", None).await?;
    if s == reqwest::StatusCode::NO_CONTENT {
        return Ok(Queue {
            current: None,
            current_artist: None,
            song: None,
            items: vec![],
        });
    }
    if !s.is_success() {
        return Err(api_error(s, &body));
    }
    let items = body["queue"]
        .as_array()
        .map(|q| q.iter().map(to_item).collect())
        .unwrap_or_default();
    let playing = &body["currently_playing"];
    let song = if with_song {
        song(&app, &state, playing).await
    } else {
        None
    };
    Ok(Queue {
        song,
        current: playing["name"].as_str().map(String::from),
        current_artist: artists(playing),
        items,
    })
}

/// Every artist of a song, as one line.
fn artists(v: &Value) -> Option<String> {
    let names: Vec<_> = v["artists"]
        .as_array()?
        .iter()
        .filter_map(|x| x["name"].as_str())
        .collect();
    Some(names.join(", "))
}

fn to_item(v: &Value) -> QueueItem {
    let artist =
        artists(v).unwrap_or_else(|| v["show"]["name"].as_str().unwrap_or_default().to_string());
    let images = v["album"]["images"].as_array().or(v["images"].as_array());
    // Spotify lists images largest first: take the smallest that's still ≥ 64 px.
    let image = images.and_then(|imgs| {
        imgs.iter()
            .rfind(|i| i["width"].as_u64().unwrap_or(640) >= 64)
            .or(imgs.last())
            .and_then(|i| i["url"].as_str())
            .map(String::from)
    });
    QueueItem {
        title: v["name"].as_str().unwrap_or_default().to_string(),
        artist,
        duration_ms: v["duration_ms"].as_i64().unwrap_or(0),
        image,
    }
}
