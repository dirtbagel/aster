//! Controllers (Stream Deck plugins and the like) talk to Aster over a
//! WebSocket on this PC only (127.0.0.1). Pairing gives a controller a secret
//! token; only its SHA-256 is kept. Commands are relayed to the page, which
//! runs them and answers through `control_reply`.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;

const FIRST_PORT: u16 = 39217;
const LAST_PORT: u16 = 39226;
const MAX_CONNS: usize = 4;
const MAX_MSG: usize = 64 * 1024;
const RATE: u32 = 30;
const PAIR_SECS: u64 = 120;
const PAIR_TRIES: u32 = 5;
const REPLY_WAIT: Duration = Duration::from_secs(5);
/// A controller that connects but never finishes saying hello is let go after this.
const HANDSHAKE_WAIT: Duration = Duration::from_secs(5);
/// Messages waiting to go out to one controller. One that stops reading misses
/// updates rather than making Aster hold on to them.
const OUT_QUEUE: usize = 32;
/// A controller that stops reading is let go once a message can't reach it in this time.
const SEND_WAIT: Duration = Duration::from_secs(5);

enum Out {
    Text(String),
    Close,
}

struct Conn {
    /// Controller id once paired or signed in.
    id: Option<String>,
    tx: mpsc::Sender<Out>,
    subscribed: bool,
}

struct Pairing {
    code: String,
    expires: Instant,
    tries: u32,
}

#[derive(Default)]
struct Inner {
    on: bool,
    port: Option<u16>,
    stop: Option<watch::Sender<bool>>,
    conns: HashMap<u64, Conn>,
    /// Connections still in their WebSocket handshake; they count towards MAX_CONNS.
    opening: usize,
    next_conn: u64,
    pairing: Option<Pairing>,
    pending: HashMap<String, oneshot::Sender<Value>>,
    next_req: u64,
    status: Option<Value>,
    cover: Option<String>,
}

#[derive(Default, Clone)]
pub struct Control(Arc<Mutex<Inner>>);

impl Control {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Serialize, Clone)]
pub struct ControlState {
    on: bool,
    port: Option<u16>,
    connected: usize,
}

fn state_of(i: &Inner) -> ControlState {
    ControlState {
        on: i.on,
        port: i.port,
        connected: i.conns.values().filter(|c| c.id.is_some()).count(),
    }
}

fn subscribers(i: &Inner) -> usize {
    i.conns.values().filter(|c| c.subscribed).count()
}

fn emit_state(app: &AppHandle, ctl: &Control) {
    let s = state_of(&ctl.lock());
    let _ = app.emit_to("main", "control-state", s);
}

fn emit_subs(app: &AppHandle, ctl: &Control) {
    let n = subscribers(&ctl.lock());
    let _ = app.emit_to("main", "control-subscribers", json!({ "count": n }));
}

// ---- stored controllers ----

#[derive(Serialize, Deserialize, Clone)]
struct Stored {
    id: String,
    hash: String,
    name: String,
    #[serde(rename = "pairedAt")]
    paired_at: u64,
}

#[derive(Serialize)]
pub struct Listed {
    id: String,
    name: String,
    #[serde(rename = "pairedAt")]
    paired_at: u64,
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn load(app: &AppHandle) -> Vec<Stored> {
    dir(app)
        .ok()
        .and_then(|d| std::fs::read(d.join("controllers.json")).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle, list: &[Stored]) -> Result<(), String> {
    let b = serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(dir(app)?.join("controllers.json"), b).map_err(|e| e.to_string())
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn sha_hex(s: &str) -> String {
    hex(&Sha256::digest(s.as_bytes()))
}

fn random(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    let _ = getrandom::getrandom(&mut b);
    b
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// ---- commands from the page ----

#[tauri::command]
pub async fn control_enable(
    app: AppHandle,
    ctl: State<'_, Control>,
    on: bool,
) -> Result<ControlState, String> {
    let ctl = ctl.inner().clone();
    if on {
        if ctl.lock().on {
            return Ok(state_of(&ctl.lock()));
        }
        let mut found = None;
        for p in FIRST_PORT..=LAST_PORT {
            if let Ok(l) = TcpListener::bind(("127.0.0.1", p)).await {
                found = Some((l, p));
                break;
            }
        }
        let Some((listener, port)) = found else {
            return Err("Aster couldn't find a free port for controllers.".into());
        };
        if let Ok(d) = dir(&app) {
            let _ = std::fs::write(d.join("control-port.txt"), port.to_string());
        }
        let (stop_tx, stop_rx) = watch::channel(false);
        {
            let mut i = ctl.lock();
            i.on = true;
            i.port = Some(port);
            i.stop = Some(stop_tx);
        }
        tauri::async_runtime::spawn(serve(app.clone(), ctl.clone(), listener, stop_rx));
    } else {
        stop(&app, &ctl);
    }
    let s = state_of(&ctl.lock());
    Ok(s)
}

fn stop(app: &AppHandle, ctl: &Control) {
    {
        let mut i = ctl.lock();
        if let Some(s) = i.stop.take() {
            let _ = s.send(true);
        }
        for c in i.conns.values() {
            let _ = c.tx.try_send(Out::Close);
        }
        i.conns.clear();
        i.pending.clear();
        i.pairing = None;
        i.on = false;
        i.port = None;
        i.status = None;
        i.cover = None;
    }
    if let Ok(d) = dir(app) {
        let _ = std::fs::remove_file(d.join("control-port.txt"));
    }
    emit_state(app, ctl);
    emit_subs(app, ctl);
}

#[tauri::command]
pub fn control_state(ctl: State<'_, Control>) -> ControlState {
    state_of(&ctl.lock())
}

#[tauri::command]
pub fn control_pair_start(ctl: State<'_, Control>) -> Result<Value, String> {
    let mut i = ctl.lock();
    if !i.on {
        return Err("Turn controllers on first.".into());
    }
    let n = u32::from_le_bytes(random(4).try_into().unwrap_or([0; 4])) % 1_000_000;
    let code = format!("{n:06}");
    i.pairing = Some(Pairing {
        code: code.clone(),
        expires: Instant::now() + Duration::from_secs(PAIR_SECS),
        tries: 0,
    });
    Ok(json!({ "code": code, "expiresInSecs": PAIR_SECS }))
}

#[tauri::command]
pub fn control_list(app: AppHandle) -> Vec<Listed> {
    load(&app)
        .into_iter()
        .map(|s| Listed {
            id: s.id,
            name: s.name,
            paired_at: s.paired_at,
        })
        .collect()
}

#[tauri::command]
pub fn control_remove(app: AppHandle, ctl: State<'_, Control>, id: String) -> Result<(), String> {
    let mut list = load(&app);
    list.retain(|s| s.id != id);
    save(&app, &list)?;
    {
        // Signed out at once, even if the close can't be queued (a controller
        // that has stopped reading), so it can't send another command.
        let mut i = ctl.lock();
        for c in i.conns.values_mut() {
            if c.id.as_deref() == Some(id.as_str()) {
                c.id = None;
                c.subscribed = false;
                let _ = c.tx.try_send(Out::Close);
            }
        }
    }
    emit_state(&app, &ctl);
    emit_subs(&app, &ctl);
    Ok(())
}

#[tauri::command]
pub fn control_reply(ctl: State<'_, Control>, req_id: String, result: Value) {
    let tx = ctl.lock().pending.remove(&req_id);
    if let Some(tx) = tx {
        let _ = tx.send(result);
    }
}

fn broadcast_subscribed(ctl: &Control, msg: &Value) {
    let text = msg.to_string();
    for c in ctl.lock().conns.values().filter(|c| c.subscribed) {
        let _ = c.tx.try_send(Out::Text(text.clone()));
    }
}

#[tauri::command]
pub fn control_status(ctl: State<'_, Control>, status: Value) {
    let msg = json!({ "type": "status", "nowPlaying": status });
    ctl.lock().status = Some(status);
    broadcast_subscribed(&ctl, &msg);
}

#[tauri::command]
pub fn control_cover(ctl: State<'_, Control>, data_url: String) {
    let msg = json!({ "type": "cover", "dataUrl": data_url });
    ctl.lock().cover = Some(data_url);
    broadcast_subscribed(&ctl, &msg);
}

// ---- the server ----

async fn serve(
    app: AppHandle,
    ctl: Control,
    listener: TcpListener,
    mut stop: watch::Receiver<bool>,
) {
    loop {
        tokio::select! {
            _ = stop.changed() => break,
            r = listener.accept() => {
                let Ok((sock, addr)) = r else {
                    // Out of sockets or similar: wait a moment rather than spin.
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    continue;
                };
                if !addr.ip().is_loopback() {
                    continue;
                }
                {
                    let mut i = ctl.lock();
                    if i.conns.len() + i.opening >= MAX_CONNS {
                        // Full: the one that has gone longest without pairing or signing in
                        // makes room, so silent programs can't keep a real controller out.
                        let silent = i.conns.iter().filter(|(_, c)| c.id.is_none());
                        let Some(cid) = silent.map(|(cid, _)| *cid).min() else {
                            continue; // dropped: too many controllers
                        };
                        if let Some(c) = i.conns.remove(&cid) {
                            let _ = c.tx.try_send(Out::Close);
                        }
                    }
                    i.opening += 1;
                }
                tauri::async_runtime::spawn(connection(app.clone(), ctl.clone(), sock, addr, stop.clone()));
            }
        }
    }
}

/// Send one text message; false when the controller is gone or stopped reading.
async fn put<S>(sink: &mut S, text: String) -> bool
where
    S: SinkExt<Message> + Unpin,
{
    matches!(
        tokio::time::timeout(SEND_WAIT, sink.send(Message::text(text))).await,
        Ok(Ok(()))
    )
}

fn err(reason: &str) -> String {
    json!({ "type": "error", "reason": reason }).to_string()
}

async fn connection(
    app: AppHandle,
    ctl: Control,
    sock: TcpStream,
    _addr: SocketAddr,
    mut stop: watch::Receiver<bool>,
) {
    // Web pages always send an Origin header; real controllers don't.
    let check = |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        if req.headers().contains_key("origin") {
            let mut r = http::Response::new(Some("Not allowed".to_string()));
            *r.status_mut() = http::StatusCode::FORBIDDEN;
            Err(r)
        } else {
            Ok(resp)
        }
    };
    let cfg = WebSocketConfig::default()
        .max_message_size(Some(MAX_MSG))
        .max_frame_size(Some(MAX_MSG));
    let ws = tokio::time::timeout(
        HANDSHAKE_WAIT,
        tokio_tungstenite::accept_hdr_async_with_config(sock, check, Some(cfg)),
    )
    .await;
    {
        let mut i = ctl.lock();
        i.opening = i.opening.saturating_sub(1);
    }
    let Ok(Ok(ws)) = ws else {
        return;
    };
    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::channel::<Out>(OUT_QUEUE);
    let cid = {
        let mut i = ctl.lock();
        // Turned off during the handshake, or full.
        if !i.on || i.conns.len() >= MAX_CONNS {
            return;
        }
        i.next_conn += 1;
        let cid = i.next_conn;
        i.conns.insert(
            cid,
            Conn {
                id: None,
                tx: tx.clone(),
                subscribed: false,
            },
        );
        cid
    };

    let mut window = Instant::now();
    let mut count = 0u32;
    loop {
        tokio::select! {
            _ = stop.changed() => break,
            o = rx.recv() => match o {
                Some(Out::Text(t)) => { if !put(&mut sink, t).await { break; } }
                _ => break,
            },
            m = stream.next() => {
                let Some(Ok(m)) = m else { break };
                let text = match m {
                    Message::Text(t) => t.as_str().to_owned(),
                    Message::Close(_) => break,
                    Message::Binary(_) => { if put(&mut sink, err("Aster only reads text messages.")).await { continue; } break; }
                    _ => continue,
                };
                if window.elapsed() >= Duration::from_secs(1) { window = Instant::now(); count = 0; }
                count += 1;
                if count > RATE {
                    if put(&mut sink, err("Too many messages. Slow down.")).await { continue; }
                    break;
                }
                let (reply, close) = handle(&app, &ctl, cid, &tx, &text).await;
                if let Some(r) = reply {
                    if !put(&mut sink, r).await { break; }
                }
                if close { break; }
            }
        }
    }
    let _ = tokio::time::timeout(SEND_WAIT, sink.close()).await;
    let (was_subbed, was_authed) = {
        let mut i = ctl.lock();
        let c = i.conns.remove(&cid);
        (
            c.as_ref().is_some_and(|c| c.subscribed),
            c.is_some_and(|c| c.id.is_some()),
        )
    };
    if was_authed {
        emit_state(&app, &ctl);
    }
    if was_subbed {
        emit_subs(&app, &ctl);
    }
}

/// Returns the reply to send (if any) and whether to close the connection.
async fn handle(
    app: &AppHandle,
    ctl: &Control,
    cid: u64,
    tx: &mpsc::Sender<Out>,
    text: &str,
) -> (Option<String>, bool) {
    let Ok(v) = serde_json::from_str::<Value>(text) else {
        return (Some(err("Aster couldn't read that message.")), false);
    };
    let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
    let authed = ctl.lock().conns.get(&cid).is_some_and(|c| c.id.is_some());

    if !authed {
        return match kind {
            "pair" => pair(app, ctl, cid, &v),
            "hello" => {
                let token = v.get("token").and_then(Value::as_str).unwrap_or("");
                let h = sha_hex(token);
                match load(app).into_iter().find(|s| s.hash == h) {
                    Some(s) => {
                        sign_in(app, ctl, cid, s.id);
                        (
                            Some(json!({ "type": "ready", "version": app.package_info().version.to_string() }).to_string()),
                            false,
                        )
                    }
                    None => (
                        Some(err("Aster doesn't know this controller. Pair it again.")),
                        true,
                    ),
                }
            }
            _ => (Some(err("Pair or say hello first.")), false),
        };
    }

    match kind {
        "subscribe" | "unsubscribe" => {
            let on = kind == "subscribe";
            let (st, cv) = {
                let mut i = ctl.lock();
                if let Some(c) = i.conns.get_mut(&cid) {
                    c.subscribed = on;
                }
                (i.status.clone(), i.cover.clone())
            };
            emit_subs(app, ctl);
            if on {
                if let Some(s) = st {
                    let _ = tx.try_send(Out::Text(
                        json!({ "type": "status", "nowPlaying": s }).to_string(),
                    ));
                }
                if let Some(c) = cv {
                    let _ = tx.try_send(Out::Text(
                        json!({ "type": "cover", "dataUrl": c }).to_string(),
                    ));
                }
            }
            (None, false)
        }
        "commands" => {
            let r = relay(app, ctl, "__list", json!({})).await;
            let ok = r.get("ok").and_then(Value::as_bool).unwrap_or(false);
            if ok {
                (
                    Some(json!({ "type": "commands", "commands": r.get("data").cloned().unwrap_or(Value::Null) }).to_string()),
                    false,
                )
            } else {
                (
                    Some(err(r
                        .get("reason")
                        .and_then(Value::as_str)
                        .unwrap_or("Aster couldn't list its commands."))),
                    false,
                )
            }
        }
        "command" => {
            let id = v.get("id").cloned().unwrap_or(Value::Null);
            let Some(name) = v.get("name").and_then(Value::as_str) else {
                return (Some(json!({ "type": "result", "id": id, "ok": false, "reason": "No command name." }).to_string()), false);
            };
            let args = v.get("args").cloned().unwrap_or_else(|| json!({}));
            let r = relay(app, ctl, name, args).await;
            let mut out = json!({
                "type": "result",
                "id": id,
                "ok": r.get("ok").and_then(Value::as_bool).unwrap_or(false),
            });
            if let Some(x) = r.get("reason") {
                out["reason"] = x.clone();
            }
            if let Some(x) = r.get("data") {
                out["data"] = x.clone();
            }
            (Some(out.to_string()), false)
        }
        _ => (Some(err("Aster doesn't know that message.")), false),
    }
}

fn sign_in(app: &AppHandle, ctl: &Control, cid: u64, id: String) {
    if let Some(c) = ctl.lock().conns.get_mut(&cid) {
        c.id = Some(id);
    }
    emit_state(app, ctl);
}

fn pair(app: &AppHandle, ctl: &Control, cid: u64, v: &Value) -> (Option<String>, bool) {
    let code = v.get("code").and_then(Value::as_str).unwrap_or("");
    let name: String = v
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .chars()
        .take(40)
        .collect();
    let name = if name.is_empty() {
        "Controller".to_string()
    } else {
        name
    };
    let ok = {
        let mut i = ctl.lock();
        match i.pairing.as_mut() {
            Some(p) if p.expires > Instant::now() => {
                if p.code == code {
                    i.pairing = None;
                    true
                } else {
                    p.tries += 1;
                    if p.tries >= PAIR_TRIES {
                        i.pairing = None;
                    }
                    false
                }
            }
            Some(_) => {
                i.pairing = None;
                false
            }
            None => false,
        }
    };
    if !ok {
        return (Some(err("That code isn't right.")), false);
    }
    let token = hex(&random(32));
    let id = sha_hex(&token)[..12].to_string();
    let mut list = load(app);
    list.push(Stored {
        id: id.clone(),
        hash: sha_hex(&token),
        name: name.clone(),
        paired_at: now_secs(),
    });
    if save(app, &list).is_err() {
        return (Some(err("Aster couldn't save the pairing.")), false);
    }
    sign_in(app, ctl, cid, id.clone());
    let _ = app.emit_to("main", "control-paired", json!({ "id": id, "name": name }));
    (
        Some(json!({ "type": "paired", "token": token }).to_string()),
        false,
    )
}

/// Hands a command to the page and waits for its answer.
async fn relay(app: &AppHandle, ctl: &Control, name: &str, args: Value) -> Value {
    let (tx, rx) = oneshot::channel();
    let req_id = {
        let mut i = ctl.lock();
        i.next_req += 1;
        let id = format!("r{}", i.next_req);
        i.pending.insert(id.clone(), tx);
        id
    };
    let sent = app.emit_to(
        "main",
        "control-command",
        json!({ "reqId": req_id, "name": name, "args": args }),
    );
    let timeout = json!({ "ok": false, "reason": "Aster didn't answer in time." });
    if sent.is_err() {
        ctl.lock().pending.remove(&req_id);
        return timeout;
    }
    match tokio::time::timeout(REPLY_WAIT, rx).await {
        Ok(Ok(v)) => v,
        _ => {
            ctl.lock().pending.remove(&req_id);
            timeout
        }
    }
}
