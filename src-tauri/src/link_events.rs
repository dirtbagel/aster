//! What Aster Link tells Aster (link/src/proto.rs lists every message): it's
//! ready, a pairing code, a phone paired, came online or left, what phones want
//! pushed, and phones' calls, which go to the page to run (after a second check
//! against the same allow-list Aster Link uses).

use std::sync::atomic::Ordering;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::link::{devices, emit_state, now_ms, save_devices, Device, Link, Online, PHONE_VIZ};

/// What a phone may ask; the same lists as Aster Link's (link/src/proto.rs), checked again here.
const COMMANDS: &[&str] = &[
    "play-pause",
    "play",
    "pause",
    "next",
    "previous",
    "volume-up",
    "volume-down",
    "volume-set",
    "mute",
    "like",
    "seek",
    "sleep-15",
    "sleep-30",
    "sleep-60",
    "sleep-end-of-song",
    "sleep-cancel",
    "launch-game",
    "note-save",
    "phone-link-off",
    "phone-link-reset",
];
const GETS: &[&str] = &[
    "status", "queue", "look", "weather", "news", "world", "pcstats", "launcher", "notes",
];

pub fn on_line(app: &AppHandle, pid: u32, line: &str) {
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return;
    };
    let link = app.state::<Link>();
    if link.lock().proc.as_ref().map(|p| p.pid) != Some(pid) {
        return; // an old one, already being stopped
    }
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match s("t").as_str() {
        "ready" => {
            {
                let mut i = link.lock();
                i.port = v.get("port").and_then(Value::as_u64).map(|p| p as u16);
                i.addrs = v
                    .get("addrs")
                    .and_then(|a| serde_json::from_value(a.clone()).ok())
                    .unwrap_or_default();
                i.crashes = 0;
            }
            // Turning on shows a code at once.
            link.send(&json!({ "t": "code" }));
        }
        "fail" => {
            link.lock().error = Some(s("reason"));
        }
        "code" => {
            let secs = v.get("secs").and_then(Value::as_u64).unwrap_or(0);
            link.lock().code = Some((s("code"), now_ms() + secs * 1000));
        }
        "code-gone" => {
            link.lock().code = None;
            if s("why") == "withdrawn" {
                let _ = app.emit_to("main", "link-error", json!({ "reason": "Too many wrong codes were tried, so that code stopped working. Show a new one when you're ready." }));
            }
        }
        "paired" => {
            let mut list = devices(app);
            let now = now_ms();
            list.retain(|d| d.id != s("id"));
            list.push(Device {
                id: s("id"),
                name: s("name"),
                hash: s("hash"),
                paired_at: now,
                last_seen: now,
                auto: false,
            });
            save_devices(app, &list);
            let _ = app.emit_to("main", "link-paired", json!({ "name": s("name") }));
        }
        "online" | "offline" => {
            let conn = v.get("conn").and_then(Value::as_u64).unwrap_or(0);
            let auto = v.get("auto") == Some(&Value::Bool(true));
            if s("t") == "online" {
                link.lock().online.insert(
                    conn,
                    Online {
                        id: s("id"),
                        name: s("name"),
                        auto,
                        addr: s("addr"),
                    },
                );
            } else {
                link.lock().online.remove(&conn);
            }
            let mut list = devices(app);
            if let Some(d) = list.iter_mut().find(|d| d.id == s("id")) {
                d.last_seen = now_ms();
                if s("t") == "online" {
                    d.auto = auto;
                }
                save_devices(app, &list);
            }
        }
        "want" => {
            let topics = v.get("topics").cloned().unwrap_or_else(|| json!({}));
            let viz = topics.get("viz").and_then(Value::as_u64).unwrap_or(0) > 0;
            let gaming = {
                let mut i = link.lock();
                i.want_viz = viz;
                i.gaming
            };
            PHONE_VIZ.store(viz && !gaming, Ordering::Relaxed);
            crate::viz::BELL.ring();
            let _ = app.emit_to("main", "link-want", topics);
            return;
        }
        "call" => {
            let kind = s("kind");
            let name = s("name");
            let ok = if kind == "command" {
                COMMANDS.contains(&name.as_str())
            } else {
                GETS.contains(&name.as_str())
            };
            if !ok {
                link.send(&json!({ "t": "reply", "req": s("req"), "ok": false, "reason": "The phone can't do that." }));
                return;
            }
            let _ = app.emit_to("main", "link-call", v);
            return;
        }
        _ => return,
    }
    emit_state(app);
}

pub fn on_exit(app: &AppHandle, pid: u32) {
    let link = app.state::<Link>();
    let mine = {
        let mut i = link.lock();
        let mine = i.proc.as_ref().map(|p| p.pid) == Some(pid);
        if mine {
            i.proc = None;
            i.port = None;
            i.online.clear();
            i.code = None;
            i.crashes += 1;
        }
        mine
    };
    if mine {
        // The watchdog starts it again (a few times) while the switch is on.
        PHONE_VIZ.store(false, Ordering::Relaxed);
        crate::viz::BELL.ring();
        emit_state(app);
    }
}
