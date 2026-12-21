//! The network side: listens on the home network, drops anyone outside it,
//! serves the phone page and runs each phone's WebSocket. What the messages
//! mean is hub.rs's job.

use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::{Role, WebSocketConfig};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;

use crate::http;
use crate::hub::{err, Hub, Out, OUT_QUEUE};
use crate::peers;
use crate::proto::IDLE_SECS;

/// The ports tried in turn. The firewall rule Aster adds covers this range only.
pub const FIRST_PORT: u16 = 39230;
pub const LAST_PORT: u16 = 39239;
/// At most this many connections (phones, and pages loading) at once.
const MAX_CONNS: usize = 8;
const HEAD_MAX: usize = 8 * 1024;
const HEAD_WAIT: Duration = Duration::from_secs(5);
const MSG_MAX: usize = 256 * 1024;
const FILE_MAX: u64 = 16 * 1024 * 1024;
/// Messages a phone may send per second.
const RATE: u32 = 40;
const SEND_WAIT: Duration = Duration::from_secs(5);
/// A connection that hasn't signed in by now is closed, so nobody can hold the
/// few places open (pinging away) and keep the real phones out.
const SIGN_IN_WAIT: Duration = Duration::from_secs(20);

pub async fn bind() -> Option<(TcpListener, u16)> {
    for p in FIRST_PORT..=LAST_PORT {
        // Every address on this PC, so phones on Wi-Fi or a cable can reach it.
        // peers.rs and the firewall rule keep it to the home network.
        if let Ok(l) = TcpListener::bind((std::net::Ipv4Addr::UNSPECIFIED, p)).await {
            return Some((l, p));
        }
    }
    None
}

/// This PC's address on the home network, for the QR code. Connecting a UDP
/// socket sends nothing; it only asks Windows which address it would use.
pub fn home_addrs() -> Vec<String> {
    let mut out = Vec::new();
    for probe in ["192.168.0.1:9", "10.0.0.1:9", "172.16.0.1:9", "8.8.8.8:9"] {
        let Ok(s) = std::net::UdpSocket::bind((std::net::Ipv4Addr::UNSPECIFIED, 0)) else {
            continue;
        };
        if s.connect(probe).is_err() {
            continue;
        }
        if let Ok(a) = s.local_addr() {
            let ip = a.ip().to_string();
            if peers::is_home(a.ip()) && !out.contains(&ip) {
                out.push(ip);
            }
        }
    }
    out
}

pub async fn serve(hub: Hub, listener: TcpListener, root: Arc<PathBuf>) {
    loop {
        let Ok((sock, addr)) = listener.accept().await else {
            tokio::time::sleep(Duration::from_millis(250)).await;
            continue;
        };
        if !peers::allowed(addr.ip()) {
            continue; // dropped unread: not from the home network
        }
        {
            let mut i = hub.lock();
            if i.phones.len() + i.opening >= MAX_CONNS {
                continue;
            }
            i.opening += 1;
        }
        tokio::spawn(connection(hub.clone(), sock, addr, root.clone()));
    }
}

async fn read_head(sock: &mut TcpStream) -> Option<(Vec<u8>, usize)> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        let n = sock.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = http::head_end(&buf) {
            return Some((buf, end));
        }
        if buf.len() > HEAD_MAX {
            return None;
        }
    }
}

async fn connection(hub: Hub, mut sock: TcpStream, addr: SocketAddr, root: Arc<PathBuf>) {
    let head = tokio::time::timeout(HEAD_WAIT, read_head(&mut sock)).await;
    let parsed = match head {
        Ok(Some((buf, end))) => http::parse(&buf[..end]).map(|h| (h, buf[end..].to_vec())),
        _ => None,
    };
    let Some((h, rest)) = parsed else {
        hub.lock().opening -= 1;
        return;
    };
    if h.path == crate::proto::WS_PATH {
        if !http::upgrade_ok(&h) {
            hub.lock().opening -= 1;
            let _ = sock
                .write_all(&http::plain("403 Forbidden", "Not allowed"))
                .await;
            return;
        }
        let key = derive_accept_key(h.header("sec-websocket-key").unwrap_or("").as_bytes());
        let ok = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {key}\r\n\r\n");
        if sock.write_all(ok.as_bytes()).await.is_err() {
            hub.lock().opening -= 1;
            return;
        }
        let cfg = WebSocketConfig::default()
            .max_message_size(Some(MSG_MAX))
            .max_frame_size(Some(MSG_MAX));
        let ws = WebSocketStream::from_partially_read(sock, rest, Role::Server, Some(cfg)).await;
        phone(hub, ws, addr.ip()).await;
        return;
    }
    hub.lock().opening -= 1;
    let reply = page(&h, &root).await;
    let _ = tokio::time::timeout(SEND_WAIT, sock.write_all(&reply)).await;
    let _ = sock.shutdown().await;
}

/// One of the phone page's files.
async fn page(h: &http::Head, root: &std::path::Path) -> Vec<u8> {
    if !http::host_ok(h) {
        return http::plain("403 Forbidden", "Open the link from Aster's QR code.");
    }
    if h.method != "GET" && h.method != "HEAD" {
        return http::plain("405 Method Not Allowed", "Only GET.");
    }
    let Some(file) = http::file_for(root, &h.path) else {
        return http::plain("404 Not Found", "Not here.");
    };
    let fits = tokio::fs::metadata(&file)
        .await
        .is_ok_and(|m| m.is_file() && m.len() <= FILE_MAX);
    let body = if fits {
        tokio::fs::read(&file).await.ok()
    } else {
        None
    };
    match body {
        Some(b) => http::response(
            "200 OK",
            http::content_type(&file),
            h.header("host").unwrap_or(""),
            &b,
            h.method == "HEAD",
        ),
        None => http::plain("404 Not Found", "Not here."),
    }
}

async fn put<S>(sink: &mut S, m: Message) -> bool
where
    S: SinkExt<Message> + Unpin,
{
    matches!(
        tokio::time::timeout(SEND_WAIT, sink.send(m)).await,
        Ok(Ok(()))
    )
}

async fn phone(hub: Hub, ws: WebSocketStream<TcpStream>, ip: IpAddr) {
    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::channel::<Out>(OUT_QUEUE);
    let conn = {
        let c = hub.add_phone(ip, tx);
        hub.lock().opening -= 1;
        c
    };
    let mut window = Instant::now();
    let mut count = 0u32;
    let idle = Duration::from_secs(IDLE_SECS);
    let opened = Instant::now();
    loop {
        // Until it signs in, a connection only has what's left of SIGN_IN_WAIT.
        let wait = if hub.signed_in(conn) {
            idle
        } else {
            match SIGN_IN_WAIT.checked_sub(opened.elapsed()) {
                Some(left) if !left.is_zero() => left.min(idle),
                _ => break,
            }
        };
        tokio::select! {
            o = rx.recv() => match o {
                Some(Out::Text(t)) => { if !put(&mut sink, Message::text(t)).await { break; } }
                Some(Out::Bin(b)) => { if !put(&mut sink, Message::binary(b)).await { break; } }
                _ => break,
            },
            m = tokio::time::timeout(wait, stream.next()) => {
                let Ok(Some(Ok(m))) = m else { break };
                let text = match m {
                    Message::Text(t) => t.as_str().to_owned(),
                    Message::Close(_) => break,
                    Message::Binary(_) => { if put(&mut sink, Message::text(err("bad-message", "Send text."))).await { continue; } break; }
                    _ => continue,
                };
                if window.elapsed() >= Duration::from_secs(1) { window = Instant::now(); count = 0; }
                count += 1;
                if count > RATE {
                    if put(&mut sink, Message::text(err("too-fast", "Too many messages. Slow down."))).await { continue; }
                    break;
                }
                let (reply, close) = hub.on_phone(conn, &text, Instant::now());
                if let Some(r) = reply {
                    if !put(&mut sink, Message::text(r)).await { break; }
                }
                if close { break; }
            }
        }
    }
    let _ = tokio::time::timeout(SEND_WAIT, sink.close()).await;
    hub.drop_phone(conn);
}
