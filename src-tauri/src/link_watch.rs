//! The phone link's watchdog. At start-up, the moment Windows Firewall's rules
//! change, and every few seconds while Aster runs, it checks that nothing lets
//! data leave Aster without the switch:
//! Aster Link running when Aster didn't start it, its port open, or its
//! firewall rule there while the switch is off. A program it finds is stopped at
//! once, then the big "Data is able to leave Aster" alert shows (even during a
//! game) and goes in the log under Connected devices. Removing a rule needs your
//! permission, so the alert comes first and Windows' question a moment later.
//!
//! While the switch is on it also turns the link off on a Public network, and
//! starts Aster Link again (a few times) if it stopped by itself.
//!
//! Aster's own changes hold a claim (link.rs), and its own leftover rule is
//! noted (`rule_left`), so neither is taken for something that got in.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, UserAttentionType};

use crate::bell::Bell;
use crate::link::{self, Entry, Link};
use crate::link_guard as guard;

const EVERY: Duration = Duration::from_secs(4);
/// The same while Aster Link isn't installed, so there is no copy of it to run.
const EVERY_ABSENT: Duration = Duration::from_secs(15);
/// The rule is looked for when Windows says the rules changed, and this often anyway.
const RULE_EVERY: Duration = Duration::from_secs(30);

/// Wakes the watchdog at once: the rules changed.
static BELL: Bell = Bell::new();
/// The rules changed since the watchdog last looked.
static RULES_CHANGED: AtomicBool = AtomicBool::new(true);
/// Windows won't say when the rules change, so the watchdog looks every time instead.
static NOT_TOLD: AtomicBool = AtomicBool::new(false);
/// Aster Link stopping by itself more often than this in a row is left stopped.
const RESTARTS: u32 = 3;
/// A process Aster has just asked to stop may take this long to go.
const GRACE: Duration = Duration::from_secs(5);
/// Time to read why, before Windows asks for permission.
const READ_FIRST: Duration = Duration::from_secs(3);
/// At start-up, how long a notice waits for the page to be there to show it.
const PAGE_WAIT: Duration = Duration::from_secs(15);

const RULE_REMOVED: &str = "Removed the firewall rule.";
const RULE_KEPT: &str =
    "The firewall rule is still there: Windows didn't allow Aster to remove it.";

pub fn run(app: &AppHandle) {
    unfinished(app);
    startup(app);
    let mut stuck = Vec::new();
    std::thread::spawn(|| {
        guard::watch_rules(|| {
            RULES_CHANGED.store(true, Ordering::Release);
            BELL.ring();
        });
        NOT_TOLD.store(true, Ordering::Release);
    });
    let mut tick = 0u64;
    let mut rule_at: Option<Instant> = None;
    loop {
        check(app, &mut stuck, &mut rule_at, tick);
        tick += 1;
        BELL.wait(if link::installed(app) {
            EVERY
        } else {
            EVERY_ABSENT
        });
    }
}

/// Alerts still waiting for Windows' answer when Aster last closed.
fn unfinished(app: &AppHandle) {
    if link::log(app).iter().any(|e| e.pending) {
        link::edit_log(app, |l| {
            for e in l.iter_mut().filter(|e| e.pending) {
                e.pending = false;
                e.failed
                    .push("Aster closed before the firewall rule was removed.".into());
            }
        });
    }
}

/// Left on: it comes back, unless the network is Public now or its rule has gone.
fn startup(app: &AppHandle) {
    let link = app.state::<Link>();
    if !link.lock().saved.on {
        return;
    }
    let why = if !link::installed(app) {
        Some("The phone link stayed off: Aster Link isn't installed any more.")
    } else if guard::on_public_network() {
        Some("The phone link stayed off: this PC is on a public network.")
    } else if !link::has_rule(app) {
        Some("The phone link stayed off: its firewall rule had gone. Turn it on in Settings › Shortcuts and devices › Phone link if you want it.")
    } else {
        None
    };
    match why {
        Some(text) => {
            // Off first; only the notice waits for the page.
            let Some(_held) = link::claim(app) else {
                return;
            };
            link::shut(app);
            let from = Instant::now();
            while !link.lock().page_ready && from.elapsed() < PAGE_WAIT {
                std::thread::sleep(Duration::from_millis(200));
            }
            explain_and_tidy(app, text);
        }
        None => {
            if let Err(e) = link::start(app) {
                link.lock().error = Some(e);
            }
        }
    }
}

/// Says why Aster turned the link off, then removes its rule (Windows asks).
/// The link is already off by now, and the caller holds the claim.
fn explain_and_tidy(app: &AppHandle, text: &str) {
    if !link::has_rule(app) {
        note(app, text);
        return;
    }
    link::set_rule_left(app, true);
    note(
        app,
        &format!("{text} Windows will ask for permission to remove its firewall rule."),
    );
    std::thread::sleep(READ_FIRST);
    if let Err(e) = link::remove_rule(app) {
        let _ = app.emit_to("main", "link-error", json!({ "reason": e }));
    }
}

/// Aster Link running that Aster didn't start: (process id, path).
fn strangers(app: &AppHandle, link: &Link) -> Vec<(u32, String)> {
    let mut running = guard::link_processes();
    // The test copy (Sunrise) looks after its own Aster Link only: everyday Aster's may well be
    // running beside it, and isn't a stranger. Everyday Aster still stops any other.
    if app.config().identifier != crate::MAIN_ID {
        let own = link::exe_path(app).unwrap_or_default();
        running.retain(|(_, path)| own.to_string_lossy().eq_ignore_ascii_case(path));
    }
    if running.is_empty() {
        return running;
    }
    // Aster's own are read after the list, so one started in between isn't a stranger.
    let mut i = link.lock();
    if i.busy || i.starting {
        return Vec::new();
    }
    i.stopping.retain(|(_, t)| t.elapsed() < GRACE);
    let mut mine: Vec<u32> = i.stopping.iter().map(|(p, _)| *p).collect();
    mine.extend(i.proc.as_ref().map(|p| p.pid));
    running
        .into_iter()
        .filter(|(pid, _)| !mine.contains(pid))
        .collect()
}

/// `stuck`: processes Windows wouldn't let Aster stop, already in an alert.
/// `rule_at`: when the firewall's rules were last read.
fn check(app: &AppHandle, stuck: &mut Vec<u32>, rule_at: &mut Option<Instant>, tick: u64) {
    let link = app.state::<Link>();
    {
        let i = link.lock();
        if i.busy || i.starting {
            return;
        }
    }
    let mut e = Entry {
        at: link::now_ms(),
        kind: "alert".into(),
        found: vec![],
        done: vec![],
        failed: vec![],
        pending: false,
        answer: None,
    };

    let foreign = strangers(app, &link);
    stuck.retain(|pid| foreign.iter().any(|(p, _)| p == pid));
    let ports: Vec<u16> =
        guard::listening_ports(&foreign.iter().map(|(p, _)| *p).collect::<Vec<_>>());
    for (pid, path) in &foreign {
        let killed = guard::kill(*pid);
        if stuck.contains(pid) {
            continue; // already told; Aster keeps trying
        }
        e.found.push(format!(
            "Aster Link was running without the switch ({path}, process {pid})."
        ));
        if killed {
            e.done.push(format!("Stopped process {pid}."));
        } else {
            stuck.push(*pid);
            e.failed.push(format!(
                "Windows didn't let Aster stop process {pid}. Restart the PC to be sure."
            ));
        }
    }
    if !e.found.is_empty() {
        for port in ports {
            e.found
                .push(format!("Port {port} was open to your network."));
        }
    }

    // The rule, while the switch is off. Held from here until Windows has answered.
    let mut held = None;
    let look = RULES_CHANGED.swap(false, Ordering::AcqRel)
        || NOT_TOLD.load(Ordering::Acquire)
        || rule_at.is_none_or(|t| t.elapsed() >= RULE_EVERY);
    if link.lock().saved.on {
        *rule_at = None; // look at once when the switch goes off
    } else if look {
        *rule_at = Some(Instant::now());
        let there = link::has_rule(app);
        if link.lock().saved.rule_left {
            if !there {
                // It went some other way: nothing left to remove.
                link::set_rule_left(app, false);
                link::emit_state(app);
            }
        } else if there {
            held = link::claim(app);
            // Switched on in the meantime: then the rule is Aster's own.
            if link.lock().saved.on {
                held = None;
            }
        }
    }
    if held.is_some() {
        e.found
            .push("Its firewall rule was there, letting devices on your network in.".into());
        e.pending = true;
    }
    if !e.found.is_empty() {
        alert(app, &e);
    }
    if let Some(_held) = held {
        std::thread::sleep(READ_FIRST);
        let gone = link::remove_rule(app).is_ok();
        amend(app, e.at, |e| {
            e.pending = false;
            if gone {
                e.done.push(RULE_REMOVED.into());
            } else {
                e.failed.push(RULE_KEPT.into());
            }
        });
        return;
    }

    let (on, paused, crashes) = {
        let i = link.lock();
        (i.saved.on, i.paused, i.crashes)
    };
    if !on {
        return;
    }
    if tick.is_multiple_of(2) && guard::on_public_network() {
        let Some(_held) = link::claim(app) else {
            return;
        };
        link::shut(app);
        explain_and_tidy(app, "The phone link turned off: this PC joined a public network. Turn it on again in Settings › Shortcuts and devices › Phone link when you're home.");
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

fn alert(app: &AppHandle, e: &Entry) {
    link::add_log(app, e.clone());
    // Shown at once, even during a game: bring the window up and ask Windows to flash it.
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.request_user_attention(Some(UserAttentionType::Critical));
    }
    let _ = app.emit_to("main", "link-alert", e.clone());
    link::emit_state(app);
}

/// Adds how it went to an alert already logged, and to its window if that's still open.
fn amend(app: &AppHandle, at: u64, f: impl FnOnce(&mut Entry)) {
    let e = link::edit_log(app, |l| {
        l.iter_mut().find(|e| e.at == at).map(|e| {
            f(e);
            e.clone()
        })
    });
    if let Some(e) = e {
        let _ = app.emit_to("main", "link-alert-update", e);
    }
    link::emit_state(app);
}

/// The rule was removed on a second try: the newest alert that had to leave it says so.
pub fn rule_gone(app: &AppHandle) {
    let left = link::log(app)
        .into_iter()
        .find(|e| e.failed.iter().any(|f| f == RULE_KEPT));
    if let Some(e) = left {
        amend(app, e.at, |e| {
            e.failed.retain(|f| f != RULE_KEPT);
            e.done.push(RULE_REMOVED.into());
        });
    }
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
            failed: vec![],
            pending: false,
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
