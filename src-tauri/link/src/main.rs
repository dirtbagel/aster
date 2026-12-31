//! Aster Link: the small program behind Aster's phone link (Settings › Shortcuts
//! and devices › Phone link). It is the only part of Aster that listens beyond this PC,
//! so it lives on its own, is installed only when you choose, and runs only
//! while the switch is on. Aster starts it, hands it a one-time secret
//! (ticket.rs) and talks to it over its stdin and stdout; Aster itself keeps
//! listening on 127.0.0.1 only. When Aster closes, stdin closes and so does
//! the link.
//!
//! It serves the phone page from Aster's `phone` folder, takes phones in
//! only from the home network (peers.rs), signs them in by pairing
//! (pairing.rs) and passes their messages to Aster and back (hub.rs). The
//! messages are described in proto.rs.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod http;
mod hub;
mod pairing;
mod peers;
mod proto;
mod server;
mod ticket;

// The main app's build check, tested here because this crate builds on any system.
#[cfg(test)]
#[path = "../../loopback_check.rs"]
mod loopback_check;

// The main app's safety helpers, tested here for the same reason.
#[cfg(test)]
#[path = "../../src/safe.rs"]
mod safe;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

/// Each line from Aster is at most this long (a cover picture is the biggest).
const LINE_MAX: usize = 4 * 1024 * 1024;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Reads and deletes the ticket beside the program. Deleting it first means
/// the same ticket can never be used twice, whether the secret was right or not.
fn take_ticket() -> String {
    let Some(path) = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join(ticket::FILE)))
    else {
        return String::new();
    };
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let _ = std::fs::remove_file(&path);
    text
}

fn main() {
    let Ok(rt) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        std::process::exit(1);
    };
    std::process::exit(rt.block_on(run()));
}

async fn run() -> i32 {
    let mut lines = BufReader::with_capacity(64 * 1024, tokio::io::stdin()).lines();
    // 1. The secret, checked against the ticket. Nothing else happens without it.
    let first = lines.next_line().await.ok().flatten().unwrap_or_default();
    let secret = serde_json::from_str::<Value>(&first)
        .ok()
        .and_then(|v| v.get("secret").and_then(Value::as_str).map(String::from))
        .unwrap_or_default();
    if !ticket::check(&take_ticket(), &secret, now_ms()) {
        return 2;
    }
    // 2. Where the phone page is, and the paired phones.
    let start: Value = lines
        .next_line()
        .await
        .ok()
        .flatten()
        .and_then(|l| serde_json::from_str(&l).ok())
        .unwrap_or_default();
    if start.get("t").and_then(Value::as_str) != Some("start") {
        return 3;
    }

    // Everything for Aster goes through one writer, a line at a time.
    let (to_aster, mut out_rx) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(async move {
        let mut out = tokio::io::stdout();
        while let Some(line) = out_rx.recv().await {
            if out.write_all(line.as_bytes()).await.is_err()
                || out.write_all(b"\n").await.is_err()
                || out.flush().await.is_err()
            {
                break;
            }
        }
    });
    let hub = hub::Hub::new(to_aster);
    {
        let mut i = hub.lock();
        i.version = start
            .get("version")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        i.devices = start
            .get("devices")
            .cloned()
            .and_then(|d| serde_json::from_value(d).ok())
            .unwrap_or_default();
    }
    let root = Arc::new(PathBuf::from(
        start.get("phoneDir").and_then(Value::as_str).unwrap_or(""),
    ));

    // 3. Open the port.
    let Some((listener, port)) = server::bind().await else {
        hub.tell(json!({ "t": "fail", "reason": "Every port Aster Link can use is taken by another program." }));
        drop(hub);
        let _ = writer.await;
        return 4;
    };
    hub.tell(json!({ "t": "ready", "port": port, "addrs": server::home_addrs() }));
    let server = tokio::spawn(server::serve(hub.clone(), listener, root));

    // 4. Aster's messages, until it says stop or goes away.
    loop {
        match lines.next_line().await {
            Ok(Some(line)) if line.len() <= LINE_MAX => {
                if !hub.on_aster(&line, Instant::now()) {
                    break;
                }
            }
            Ok(Some(_)) => {}
            _ => break,
        }
    }
    server.abort();
    // Only reaches phones if Aster went away without saying stop (it closed, or is updating).
    hub.on_aster(r#"{"t":"stop","why":"pause"}"#, Instant::now());
    // A moment for the goodbyes to reach the phones.
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    0
}
