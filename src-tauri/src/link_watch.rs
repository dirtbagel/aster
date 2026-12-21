//! The phone link's watchdog. At start-up and every few seconds while Aster
//! runs, it checks that nothing lets data leave Aster without the switch:
//! Aster Link running when Aster didn't start it, its port open, or its
//! firewall rule there while the switch is off. Whatever it finds, it stops
//! and removes at once, then shows the big "Data is able to leave Aster" alert
//! (even during a game) and writes it in the log under Connected devices.
//!
//! While the switch is on it also turns the link off on a Public network, and
//! starts Aster Link again (a few times) if it stopped by itself.

use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, UserAttentionType};

use crate::link::{self, Entry, Link};
use crate::link_guard as guard;

const EVERY: Duration = Duration::from_secs(4);
/// Aster Link stopping by itself more often than this in a row is left stopped.
const RESTARTS: u32 = 3;
/// A process Aster has just asked to stop may take this long to go.
const GRACE: Duration = Duration::from_secs(5);

pub fn run(app: &AppHandle) {
    startup(app);
    let mut last = String::new();
    let mut tick = 0u64;
    loop {
        check(app, &mut last, tick);
        tick += 1;
        std::thread::sleep(EVERY);
    }
}

/// Left on: it comes back, unless the network is Public now or its rule has gone.
fn startup(app: &AppHandle) {
    let link = app.state::<Link>();
    if !link.lock().saved.on {
        return;
    }
    let Some(exe) = link::exe_path(app).filter(|p| p.is_file()) else {
        link.lock().saved.on = false;
        link::save(app, &link);
        return;
    };
    let why = if guard::on_public_network() {
        Some("The phone link stayed off: this PC is on a public network.")
    } else if guard::rule_present(&link::rule_name(app), &exe) == (false, false) {
        Some("The phone link stayed off: its firewall rule had gone. Turn it on in Settings › Network access if you want it.")
    } else {
        None
    };
    match why {
        Some(text) => {
            link.lock().saved.on = false;
            link::save(app, &link);
            note(app, text);
        }
        None => {
            if let Err(e) = link::start(app) {
                link.lock().error = Some(e);
            }
        }
    }
}

fn check(app: &AppHandle, last: &mut String, tick: u64) {
    let link = app.state::<Link>();
    let (on, mine, paused, crashes) = {
        let mut i = link.lock();
        if i.busy || i.starting {
            return;
        }
        i.stopping.retain(|(_, t)| t.elapsed() < GRACE);
        let mut mine: Vec<u32> = i.stopping.iter().map(|(p, _)| *p).collect();
        mine.extend(i.proc.as_ref().map(|p| p.pid));
        (i.saved.on, mine, i.paused, i.crashes)
    };
    let mut found = Vec::new();
    let mut done = Vec::new();

    let foreign: Vec<(u32, String)> = guard::link_processes()
        .into_iter()
        .filter(|(pid, _)| !mine.contains(pid))
        .collect();
    if !foreign.is_empty() {
        let pids: Vec<u32> = foreign.iter().map(|(p, _)| *p).collect();
        for port in guard::listening_ports(&pids) {
            found.push(format!("Port {port} was open to your network."));
        }
        for (pid, path) in &foreign {
            found.insert(
                0,
                format!("Aster Link was running without the switch ({path}, process {pid})."),
            );
            done.push(if guard::kill(*pid) {
                format!("Stopped process {pid}.")
            } else {
                format!("Windows didn't let Aster stop process {pid}. Restart the PC to be sure.")
            });
        }
    }
    if !on && !link.lock().saved.rule_left {
        if let Some(exe) = link::exe_path(app) {
            if guard::rule_present(&link::rule_name(app), &exe) != (false, false) {
                found.push(
                    "Its firewall rule was there, letting devices on your network in.".into(),
                );
                done.push(match link::remove_rule(app) {
                    Ok(()) => "Removed the firewall rule.".into(),
                    Err(_) => "Couldn't remove the firewall rule: Windows didn't allow it. Settings › Network access can try again.".into(),
                });
            }
        }
    }
    let key = found.join("|");
    if !found.is_empty() && key != *last {
        alert(app, found, done);
    }
    *last = key;

    if !on {
        return;
    }
    if tick.is_multiple_of(2) && guard::on_public_network() {
        let _ = link::turn_off(app);
        note(app, "The phone link turned off: this PC joined a public network. Turn it on again in Settings › Network access when you're home.");
        return;
    }
    let running = link.lock().proc.is_some();
    if !running && !paused {
        if crashes <= RESTARTS {
            if let Err(e) = link::start(app) {
                link.lock().error = Some(e);
            }
        } else {
            link.lock().error =
                Some("Aster Link keeps stopping. Turn the phone link off and on again.".into());
        }
        link::emit_state(app);
    }
}

fn alert(app: &AppHandle, found: Vec<String>, done: Vec<String>) {
    let e = Entry {
        at: link::now_ms(),
        kind: "alert".into(),
        found,
        done,
        answer: None,
    };
    link::add_log(app, e.clone());
    // Shown at once, even during a game: bring the window up and ask Windows to flash it.
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.request_user_attention(Some(UserAttentionType::Critical));
    }
    let _ = app.emit_to("main", "link-alert", e);
    link::emit_state(app);
}

/// Something Aster did by itself (turned the link off), for the log and a short notice.
fn note(app: &AppHandle, text: &str) {
    link::add_log(
        app,
        Entry {
            at: link::now_ms(),
            kind: "note".into(),
            found: vec![text.into()],
            done: vec![],
            answer: None,
        },
    );
    let _ = app.emit_to("main", "link-error", json!({ "reason": text }));
    link::emit_state(app);
}

/// For the grace list: when Aster itself stops a process.
pub fn stopping(link: &Link, pid: u32) {
    link.lock().stopping.push((pid, Instant::now()));
}
