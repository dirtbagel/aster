//! Optional Spotify account connection: the play queue (Windows' media controls
//! don't expose it), liking the current song and adding it to a playlist.
//! Authorization Code + PKCE, so no client secret: the user supplies their own
//! app's Client ID.

pub mod library;
mod pace;
pub mod sign_in;

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

pub const REDIRECT_URI: &str = "http://127.0.0.1:43821/callback";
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

impl Spotify {
    /// Another account may be next: it has its own songs, id and limits.
    fn forget_account(&self) {
        *self.pace.lock().unwrap() = Default::default();
        *self.liked.lock().unwrap() = None;
        *self.me.lock().unwrap() = None;
    }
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
    /// What Spotify has asked Aster to leave alone for a while (pace.rs).
    pace: Mutex<pace::Pace>,
    /// The last song looked up in Liked Songs, whether it's there, and when that was known.
    liked: Mutex<Option<(String, bool, Instant)>>,
    /// The account's id, asked for once.
    me: Mutex<Option<String>>,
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

fn store_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("spotify.json"))
}

/// spotify.json since 2.3.1: the keys to the account are sealed (seal.rs). The Client ID isn't
/// secret, and stays readable so that connecting again starts with it filled in.
#[derive(Serialize, Deserialize)]
struct Kept {
    client_id: String,
    sealed: String,
}

fn save(app: &AppHandle, t: &Tokens) {
    let sealed = serde_json::to_vec(t)
        .ok()
        .and_then(|b| crate::seal::seal(&b));
    let (Some(p), Some(sealed)) = (store_path(app), sealed) else {
        return;
    };
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let kept = Kept {
        client_id: t.client_id.clone(),
        sealed: base64::engine::general_purpose::STANDARD.encode(sealed),
    };
    let _ = crate::safe::write(&p, &serde_json::to_vec(&kept).unwrap_or_default());
}

/// The saved sign-in. One this account on this PC can't open leaves only the Client ID.
fn kept(app: &AppHandle) -> Option<Tokens> {
    let file = std::fs::read(store_path(app)?).ok()?;
    if let Ok(k) = serde_json::from_slice::<Kept>(&file) {
        let opened = base64::engine::general_purpose::STANDARD
            .decode(&k.sealed)
            .ok()
            .and_then(|b| crate::seal::open(&b))
            .and_then(|b| serde_json::from_slice(&b).ok());
        return Some(opened.unwrap_or(Tokens {
            client_id: k.client_id,
            ..Default::default()
        }));
    }
    // Saved before 2.3.1, readable as it was: sealed from now on.
    let t: Tokens = serde_json::from_slice(&file).ok()?;
    save(app, &t);
    Some(t)
}

pub fn load(app: &AppHandle) -> Spotify {
    Spotify {
        tokens: Mutex::new(kept(app)),
        refreshing: Default::default(),
        pace: Default::default(),
        liked: Default::default(),
        me: Default::default(),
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
    state.forget_account();
    if let Some(p) = store_path(&app) {
        let _ = std::fs::remove_file(p);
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
/// Returns the status and the JSON body (Null when there is none). While Spotify has asked for
/// quiet, it fails without asking.
async fn api(
    app: &AppHandle,
    state: &Spotify,
    method: reqwest::Method,
    path: &str,
    body: Option<Value>,
) -> Result<(reqwest::StatusCode, Value), String> {
    let saved = state.tokens.lock().unwrap().clone();
    let Some(mut t) = saved.filter(|t| !t.refresh_token.is_empty()) else {
        return Err("not_connected".into());
    };
    let reading = method == reqwest::Method::GET;
    let wait = state
        .pace
        .lock()
        .unwrap()
        .wait(path, reading, Instant::now());
    if let Some(why) = wait {
        return Err(why);
    }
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
    let retry_after = res
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse().ok());
    let text = res.text().await.unwrap_or_default();
    let json: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        let quota = json["error"]["reason"].as_str() == Some("QUOTA_EXCEEDED");
        return Err(state.pace.lock().unwrap().refused(
            path,
            reading,
            retry_after,
            quota,
            Instant::now(),
        ));
    }
    Ok((status, json))
}

/// Turn a failed call into a short message for the UI.
fn api_error(status: reqwest::StatusCode, body: &Value) -> String {
    let why = body["error"]["message"].as_str().unwrap_or("");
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
