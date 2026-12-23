//! Starting and stopping Aster Link (the phone link's own program, link/).
//! Aster never listens beyond 127.0.0.1 itself: it starts Aster Link as a
//! child and talks to it over the child's stdin and stdout, one JSON message
//! per line, so there is no socket between them at all. When Aster closes or
//! crashes, the child's stdin closes and Aster Link quits.
//!
//! Aster Link refuses to start unless it gets a fresh one-time secret: Aster
//! writes the secret's hash and the time to a ticket file beside the program,
//! then passes the secret on stdin. Aster Link deletes the ticket on reading
//! it, so the secret works once, and only for a few seconds.

use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{sync_channel, SyncSender, TrySendError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::AppHandle;

/// Lines waiting to go to Aster Link. Visualizer frames are dropped when it falls behind.
const QUEUE: usize = 256;
/// Windows: start without a console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct Proc {
    child: Child,
    tx: SyncSender<String>,
    pub pid: u32,
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn sha_hex(s: &str) -> String {
    hex(&Sha256::digest(s.as_bytes()))
}

pub fn random_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    let _ = getrandom::getrandom(&mut b);
    hex(&b)
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Starts Aster Link at `exe`. `start` is its start message (phone folder, paired phones).
/// Lines it sends come to `on_line`; `on_exit` runs once it has gone.
pub fn start(
    app: &AppHandle,
    exe: &Path,
    mut start: Value,
    on_line: fn(&AppHandle, u32, &str),
    on_exit: fn(&AppHandle, u32),
) -> Result<Proc, String> {
    let dir = exe.parent().ok_or("Aster Link's folder is missing.")?;
    let secret = random_hex(32);
    let ticket = dir.join("link.ticket");
    std::fs::write(&ticket, format!("{}\n{}\n", sha_hex(&secret), now_ms()))
        .map_err(|_| "Aster couldn't prepare Aster Link's start.".to_string())?;
    let child = Command::new(exe)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(_) => {
            let _ = std::fs::remove_file(&ticket);
            return Err("Windows didn't start Aster Link.".into());
        }
    };
    let pid = child.id();
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        return Err("Aster couldn't talk to Aster Link.".into());
    };
    start["t"] = json!("start");
    let hello = format!("{}\n{}\n", json!({ "secret": secret }), start);
    if stdin
        .write_all(hello.as_bytes())
        .and_then(|_| stdin.flush())
        .is_err()
    {
        let _ = child.kill();
        return Err("Aster Link stopped as it started.".into());
    }
    let (tx, rx) = sync_channel::<String>(QUEUE);
    std::thread::spawn(move || {
        for line in rx {
            if stdin.write_all(line.as_bytes()).is_err()
                || stdin.write_all(b"\n").is_err()
                || stdin.flush().is_err()
            {
                break;
            }
        }
        // Dropping stdin here tells Aster Link to stop.
    });
    let app2 = app.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            on_line(&app2, pid, &line);
        }
        on_exit(&app2, pid);
    });
    Ok(Proc { child, tx, pid })
}

impl Proc {
    /// Queues a message; false if Aster Link is too far behind or gone.
    pub fn send(&self, v: &Value) -> bool {
        match self.tx.try_send(v.to_string()) {
            Ok(()) => true,
            Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)) => false,
        }
    }

    /// Asks Aster Link to say goodbye to the phones and stop; makes sure it has.
    /// `pause`: it will be back (a game is running), so the phones keep trying.
    pub fn stop(mut self, pause: bool) {
        let why = if pause { "pause" } else { "off" };
        let _ = self
            .tx
            .try_send(json!({ "t": "stop", "why": why }).to_string());
        drop(self.tx);
        for _ in 0..20 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
