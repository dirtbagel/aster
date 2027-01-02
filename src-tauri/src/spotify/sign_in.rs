//! Signing in: open Spotify's page, wait on this PC for its answer, trade the code for tokens.

use super::{open_in_browser, read_tokens, save, Spotify, OFFLINE, REDIRECT_URI, SCOPES};
use base64::Engine;
use sha2::{Digest, Sha256};
use std::time::Duration;
use tauri::{AppHandle, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const LISTEN_ADDR: &str = "127.0.0.1:43821";

fn random_string<const N: usize>() -> Result<String, String> {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    Ok(crate::safe::random::<N>()?
        .iter()
        .map(|b| CHARS[(*b as usize) % CHARS.len()] as char)
        .collect())
}

pub(super) fn enc(s: &str) -> String {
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

    let verifier = random_string::<64>()?;
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .encode(Sha256::digest(verifier.as_bytes()));
    let csrf = random_string::<16>()?;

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
        // Only the waiting is cut short: a browser that has connected is always heard out.
        let Ok(met) = tokio::time::timeout(Duration::from_millis(500), listener.accept()).await
        else {
            continue;
        };
        let (sock, _) =
            met.map_err(|_| "Couldn't hear back from Spotify. Try again.".to_string())?;
        if let Some(r) = hear(sock, &csrf).await {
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
    state.forget_account();
    *state.tokens.lock().unwrap() = Some(tokens);
    Ok(())
}

/// What one connection to the redirect address said: the code or an error from Spotify, or
/// None when it was something else. That includes an answer to another request: any web page
/// can call this address, and must not be able to end a sign-in by doing so.
async fn hear(mut sock: TcpStream, csrf: &str) -> Option<Result<String, String>> {
    const PATIENCE: Duration = Duration::from_secs(2);
    let mut buf = Vec::with_capacity(2048);
    let mut part = [0u8; 2048];
    // Up to the end of the headers: a request can arrive in pieces.
    let _ = tokio::time::timeout(PATIENCE, async {
        while buf.len() < 16 * 1024 && !buf.windows(4).any(|w| w == b"\r\n\r\n") {
            match sock.read(&mut part).await {
                Ok(n) if n > 0 => buf.extend_from_slice(&part[..n]),
                _ => break,
            }
        }
    })
    .await;
    let req = String::from_utf8_lossy(&buf);
    let target = req.split_whitespace().nth(1).unwrap_or("");
    let query = target.strip_prefix("/callback?").unwrap_or("");
    let get = |key: &str| {
        query
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == key)
            .map(|(_, v)| dec(v))
    };
    if get("state").as_deref() != Some(csrf) {
        let no = b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = tokio::time::timeout(PATIENCE, sock.write_all(no)).await;
        return None;
    }
    let result = if let Some(err) = get("error") {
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
    let page = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
    let _ = tokio::time::timeout(PATIENCE, sock.write_all(page.as_bytes())).await;
    Some(result)
}
