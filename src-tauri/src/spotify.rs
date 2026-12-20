//! Optional Spotify account connection: the play queue (Windows' media controls
//! don't expose it), liking the current song and adding it to a playlist.
//! Authorization Code + PKCE, so no client secret: the user supplies their own
//! app's Client ID.

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

pub const REDIRECT_URI: &str = "http://127.0.0.1:43821/callback";
const LISTEN_ADDR: &str = "127.0.0.1:43821";
const SCOPES: &str = "user-read-playback-state user-read-currently-playing user-library-read user-library-modify playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public";
const DASHBOARD: &str = "https://developer.spotify.com/dashboard";
const API: &str = "https://api.spotify.com/v1";
/// Shown when Spotify can't be reached at all (offline, or a request timed out).
const OFFLINE: &str = "Couldn't reach Spotify. Check your connection.";

#[derive(Serialize, Deserialize, Clone, Default)]
struct Tokens {
    client_id: String,
    access_token: String,
    refresh_token: String,
    expires_at: u64,
    /// Scopes Spotify actually granted (space-separated). Missing in files
    /// saved before like/playlist support, which then need a reconnect.
    #[serde(default)]
    scope: String,
}

impl Tokens {
    fn has_all_scopes(&self) -> bool {
        let granted: Vec<&str> = self.scope.split_whitespace().collect();
        SCOPES.split_whitespace().all(|s| granted.contains(&s))
    }
}

#[derive(Default)]
pub struct Spotify {
    tokens: Mutex<Option<Tokens>>,
    /// Held while tokens are refreshed, so calls made at the same moment (the
    /// queue, the current song and the album all load on a track change)
    /// share one refresh instead of racing to spend the same refresh token.
    refreshing: tokio::sync::Mutex<()>,
    http: reqwest::Client,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    connected: bool,
    /// Connected, but without the newer like/playlist permissions.
    needs_reconnect: bool,
    client_id: Option<String>,
    redirect_uri: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Current {
    id: String,
    uri: String,
    title: String,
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
    items: Vec<QueueItem>,
}

fn store_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("spotify.json"))
}

fn save(app: &AppHandle, t: &Tokens) {
    if let Some(p) = store_path(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        // Write beside, then swap in, so a crash can't leave a half-written file.
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec(t).unwrap_or_default()).is_ok() {
            let _ = std::fs::rename(&tmp, &p);
        }
    }
}

pub fn load(app: &AppHandle) -> Spotify {
    let tokens = store_path(app)
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice::<Tokens>(&b).ok());
    Spotify {
        tokens: Mutex::new(tokens),
        refreshing: tokio::sync::Mutex::new(()),
        // A hung request would freeze the queue and leave Like / Add waiting forever.
        // It names Aster like every other request (net.rs).
        http: crate::net::client(std::time::Duration::from_secs(10)),
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn random_string(len: usize) -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let mut buf = vec![0u8; len];
    getrandom::getrandom(&mut buf).expect("system random source");
    buf.iter()
        .map(|b| CHARS[(*b as usize) % CHARS.len()] as char)
        .collect()
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{:02X}", b),
        })
        .collect()
}

fn dec(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
                if let Some(v) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    out.push(v);
                    i += 3;
                    continue;
                }
                out.push(b'%');
            }
            b'+' => out.push(b' '),
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn open_in_browser(url: &str) {
    let _ = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
}

#[tauri::command]
pub fn spotify_status(state: State<Spotify>) -> Status {
    let t = state.tokens.lock().unwrap();
    let connected = t.as_ref().is_some_and(|t| !t.refresh_token.is_empty());
    Status {
        connected,
        needs_reconnect: connected && !t.as_ref().is_some_and(|t| t.has_all_scopes()),
        client_id: t.as_ref().map(|t| t.client_id.clone()),
        redirect_uri: REDIRECT_URI,
    }
}

#[tauri::command]
pub fn open_spotify_dashboard() {
    open_in_browser(DASHBOARD);
}

/// Open a spotify: link (track, artist, album or search) in the Spotify app.
#[tauri::command]
pub fn open_spotify_uri(uri: String) -> Result<(), String> {
    let ok = uri.starts_with("spotify:")
        && uri.len() < 400
        && !uri.chars().any(|c| c.is_control() || c == '"');
    if !ok {
        return Err("Not a Spotify link".into());
    }
    open_in_browser(&uri);
    Ok(())
}

#[tauri::command]
pub fn spotify_disconnect(app: AppHandle, state: State<'_, Spotify>) {
    *state.tokens.lock().unwrap() = None;
    if let Some(p) = store_path(&app) {
        let _ = std::fs::remove_file(p);
    }
}

/// Each sign-in attempt takes a number; a newer attempt or Cancel makes an
/// older one stop waiting and free the port.
static ATTEMPT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Stop waiting for Spotify's reply (the setup card was closed).
#[tauri::command]
pub fn spotify_cancel() {
    ATTEMPT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
pub async fn spotify_connect(
    app: AppHandle,
    state: State<'_, Spotify>,
    client_id: String,
) -> Result<(), String> {
    let client_id = client_id.trim().to_string();
    if client_id.len() < 16 || !client_id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(
            "That doesn't look like a Client ID. It's a 32-character code on your app's page."
                .into(),
        );
    }

    let verifier = random_string(64);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(Sha256::digest(verifier.as_bytes()));
    let csrf = random_string(16);

    let me = ATTEMPT.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    // An earlier attempt may still hold the port for up to half a second.
    let mut tries = 0;
    let listener = loop {
        match TcpListener::bind(LISTEN_ADDR).await {
            Ok(l) => break l,
            Err(_) if tries < 8 => {
                tries += 1;
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            Err(_) => {
                return Err(format!(
                    "Couldn't listen for Spotify's reply. Another program may be using {LISTEN_ADDR}; close it and try again."
                ))
            }
        }
    };

    let url = format!(
        "https://accounts.spotify.com/authorize?response_type=code&client_id={}&scope={}&redirect_uri={}&code_challenge_method=S256&code_challenge={}&state={}",
        enc(&client_id), enc(SCOPES), enc(REDIRECT_URI), challenge, csrf
    );
    open_in_browser(&url);

    // Wait up to 5 minutes, checking twice a second whether this attempt was
    // cancelled (accepting a connection is safe to stop and restart).
    let deadline = std::time::Instant::now() + Duration::from_secs(300);
    let code = loop {
        if ATTEMPT.load(std::sync::atomic::Ordering::SeqCst) != me {
            return Err("Cancelled".into());
        }
        if std::time::Instant::now() >= deadline {
            return Err("Timed out waiting for Spotify. Try again.".into());
        }
        if let Ok(r) =
            tokio::time::timeout(Duration::from_millis(500), wait_for_code(&listener, &csrf)).await
        {
            break r?;
        }
    };

    let res = state
        .http
        .post("https://accounts.spotify.com/api/token")
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code.as_str()),
            ("redirect_uri", REDIRECT_URI),
            ("client_id", client_id.as_str()),
            ("code_verifier", verifier.as_str()),
        ])
        .send()
        .await
        .map_err(|_| OFFLINE.to_string())?;
    let tokens = read_tokens(res, &client_id, None).await?;
    save(&app, &tokens);
    *state.tokens.lock().unwrap() = Some(tokens);
    Ok(())
}

/// Serve the redirect on localhost until Spotify sends the code (or an error).
async fn wait_for_code(listener: &TcpListener, csrf: &str) -> Result<String, String> {
    loop {
        let (mut sock, _) = listener
            .accept()
            .await
            .map_err(|_| "Couldn't hear back from Spotify. Try again.".to_string())?;
        let mut buf = vec![0u8; 8192];
        let n = sock.read(&mut buf).await.unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let target = req.split_whitespace().nth(1).unwrap_or("");
        let Some(query) = target.strip_prefix("/callback?") else {
            let _ = sock
                .write_all(
                    b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await;
            continue;
        };
        let get = |key: &str| {
            query
                .split('&')
                .filter_map(|kv| kv.split_once('='))
                .find(|(k, _)| *k == key)
                .map(|(_, v)| dec(v))
        };
        let result = if get("state").as_deref() != Some(csrf) {
            Err("Spotify's reply didn't match this request. Try again.".to_string())
        } else if let Some(err) = get("error") {
            Err(if err == "access_denied" {
                "Spotify access was declined.".to_string()
            } else {
                format!("Spotify said: {err}")
            })
        } else {
            get("code").ok_or_else(|| "Spotify sent no code.".to_string())
        };
        let msg = if result.is_ok() {
            "Spotify is connected. You can close this tab."
        } else {
            "Spotify wasn't connected. You can close this tab and try again from the player."
        };
        let body = format!(
            "<!doctype html><meta charset=utf-8><title>Aster</title><body style=\"font:16px system-ui;background:#141420;color:#fff;display:grid;place-items:center;height:90vh\"><p>{msg}</p>"
        );
        let _ = sock
            .write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
                .as_bytes(),
            )
            .await;
        return result;
    }
}

async fn read_tokens(
    res: reqwest::Response,
    client_id: &str,
    old: Option<&Tokens>,
) -> Result<Tokens, String> {
    let status = res.status();
    let body: Value = res
        .json()
        .await
        .map_err(|_| "Spotify sent a reply Aster couldn't read. Try again.".to_string())?;
    if !status.is_success() {
        let why = body["error_description"]
            .as_str()
            .or(body["error"].as_str())
            .unwrap_or("unknown error");
        return Err(format!("Spotify refused the sign-in: {why}"));
    }
    Ok(Tokens {
        client_id: client_id.to_string(),
        access_token: body["access_token"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        refresh_token: body["refresh_token"]
            .as_str()
            .or(old.map(|t| t.refresh_token.as_str()))
            .unwrap_or_default()
            .to_string(),
        expires_at: now() + body["expires_in"].as_u64().unwrap_or(3600),
        scope: body["scope"]
            .as_str()
            .or(old.map(|t| t.scope.as_str()))
            .unwrap_or_default()
            .to_string(),
    })
}

async fn refresh(app: &AppHandle, state: &Spotify, t: &Tokens) -> Result<Tokens, String> {
    let _one_at_a_time = state.refreshing.lock().await;
    // Another call may have refreshed while this one waited: use its tokens.
    if let Some(cur) = state.tokens.lock().unwrap().clone() {
        if cur.access_token != t.access_token && now() + 30 < cur.expires_at {
            return Ok(cur);
        }
    }
    let res = state
        .http
        .post("https://accounts.spotify.com/api/token")
        .form(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", t.refresh_token.as_str()),
            ("client_id", t.client_id.as_str()),
        ])
        .send()
        .await
        .map_err(|_| OFFLINE.to_string())?;
    // The account was disconnected on Spotify's side (access removed, the app
    // deleted, or the password changed): forget the tokens so the player
    // offers to connect again instead of failing on every call.
    if res.status() == reqwest::StatusCode::BAD_REQUEST {
        let body: Value = res.json().await.unwrap_or(Value::Null);
        if body["error"].as_str() == Some("invalid_grant") {
            *state.tokens.lock().unwrap() = None;
            if let Some(p) = store_path(app) {
                let _ = std::fs::remove_file(p);
            }
            return Err("not_connected".into());
        }
        let why = body["error_description"]
            .as_str()
            .or(body["error"].as_str())
            .unwrap_or("unknown error");
        return Err(format!("Spotify refused the sign-in: {why}"));
    }
    let fresh = read_tokens(res, &t.client_id, Some(t)).await?;
    save(app, &fresh);
    *state.tokens.lock().unwrap() = Some(fresh.clone());
    Ok(fresh)
}

/// One Web API call with a fresh token; retries once after a 401.
/// Returns the status and the JSON body (Null when there is none).
async fn api(
    app: &AppHandle,
    state: &Spotify,
    method: reqwest::Method,
    path: &str,
    body: Option<Value>,
) -> Result<(reqwest::StatusCode, Value), String> {
    let Some(mut t) = state.tokens.lock().unwrap().clone() else {
        return Err("not_connected".into());
    };
    if now() + 30 >= t.expires_at {
        t = refresh(app, state, &t).await?;
    }
    let url = if path.starts_with("https://api.spotify.com/") {
        path.to_string()
    } else {
        format!("{API}{path}")
    };
    let send = |token: String| {
        let mut req = state.http.request(method.clone(), &url).bearer_auth(token);
        req = match &body {
            Some(b) => req.json(b),
            // Spotify wants a length on body-less PUT/POST/DELETE.
            None if method != reqwest::Method::GET => req.header("Content-Length", "0"),
            None => req,
        };
        req.send()
    };
    let mut res = send(t.access_token.clone())
        .await
        .map_err(|_| OFFLINE.to_string())?;
    if res.status() == reqwest::StatusCode::UNAUTHORIZED {
        t = refresh(app, state, &t).await?;
        res = send(t.access_token.clone())
            .await
            .map_err(|_| OFFLINE.to_string())?;
    }
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    let json = serde_json::from_str(&text).unwrap_or(Value::Null);
    Ok((status, json))
}

/// Turn a failed call into a short message for the UI.
fn api_error(status: reqwest::StatusCode, body: &Value) -> String {
    let why = body["error"]["message"].as_str().unwrap_or("");
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return "Spotify is busy right now. Try again in a minute.".into();
    }
    if status == reqwest::StatusCode::FORBIDDEN {
        return if why.is_empty() || why == "Forbidden" {
            "Spotify refused that request (403).".into()
        } else {
            format!("Spotify refused that: {why}")
        };
    }
    if why.is_empty() {
        format!("Spotify returned {status}")
    } else {
        format!("Spotify: {why}")
    }
}

/// Some endpoints moved between API revisions: try each path until one
/// isn't a 404/405/410, or a 403 (Spotify refuses retired endpoints to
/// development-mode apps that way). Returns the first real answer, else the
/// first path's error, which is the most relevant one.
async fn api_first(
    app: &AppHandle,
    state: &Spotify,
    method: reqwest::Method,
    paths: &[String],
    body: Option<Value>,
) -> Result<(reqwest::StatusCode, Value), String> {
    let mut first = None;
    for p in paths {
        let (s, v) = api(app, state, method.clone(), p, body.clone()).await?;
        if !matches!(s.as_u16(), 403 | 404 | 405 | 410) {
            return Ok((s, v));
        }
        first.get_or_insert((s, v));
    }
    Ok(first.expect("at least one path"))
}

#[tauri::command]
pub async fn spotify_current(
    app: AppHandle,
    state: State<'_, Spotify>,
) -> Result<Option<Current>, String> {
    let (s, v) = api(
        &app,
        &state,
        reqwest::Method::GET,
        "/me/player/currently-playing",
        None,
    )
    .await?;
    if s == reqwest::StatusCode::NO_CONTENT {
        return Ok(None);
    }
    if !s.is_success() {
        return Err(api_error(s, &v));
    }
    let item = &v["item"];
    let (Some(id), Some(uri)) = (item["id"].as_str(), item["uri"].as_str()) else {
        return Ok(None); // ads, local files, DJ voice-overs
    };
    if v["currently_playing_type"].as_str() != Some("track") {
        return Ok(None);
    }
    let liked = liked_state(&app, &state, id, uri).await;
    Ok(Some(Current {
        id: id.to_string(),
        uri: uri.to_string(),
        title: item["name"].as_str().unwrap_or_default().to_string(),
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
    }))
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
    v.as_array()
        .and_then(|a| a.first())
        .and_then(|b| b.as_bool())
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
    let (s, me) = api(&app, &state, reqwest::Method::GET, "/me", None).await?;
    if !s.is_success() {
        return Err(api_error(s, &me));
    }
    let my_id = me["id"].as_str().unwrap_or_default().to_string();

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

#[tauri::command]
pub async fn spotify_queue(app: AppHandle, state: State<'_, Spotify>) -> Result<Queue, String> {
    let (s, body) = api(&app, &state, reqwest::Method::GET, "/me/player/queue", None).await?;
    if s == reqwest::StatusCode::NO_CONTENT {
        return Ok(Queue {
            current: None,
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
    Ok(Queue {
        current: body["currently_playing"]["name"].as_str().map(String::from),
        items,
    })
}

fn to_item(v: &Value) -> QueueItem {
    let artist = match v["artists"].as_array() {
        Some(a) => a
            .iter()
            .filter_map(|x| x["name"].as_str())
            .collect::<Vec<_>>()
            .join(", "),
        None => v["show"]["name"].as_str().unwrap_or_default().to_string(),
    };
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
