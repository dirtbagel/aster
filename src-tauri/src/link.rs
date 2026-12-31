//! The phone link (Settings › Shortcuts and devices › Phone link): Aster on your phone over home
//! Wi-Fi, hard off by default.
//!
//! The listening is done by a separate program, Aster Link (link/), which is
//! only on the PC if you install it and only runs while the switch is on.
//! Installing copies it from Aster's own files (`link/aster-link.exe.pkg`, a
//! name Windows won't run) to Aster's local data folder and records it; updates
//! refresh that copy only where it's already installed. Removing deletes it,
//! the firewall rule and the paired phones.
//!
//! Only a click on the switch in Settings turns the link on (`link_switch`).
//! Commands (keys, Stream Deck, plugins, the phone) can only turn it off or
//! disconnect everyone. The switch is saved, so the link comes back after a
//! restart or update only if it was left on, and a watchdog (link_watch.rs)
//! makes sure nothing runs while it's off.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::link_guard as guard;
use crate::link_proc::{self, Proc};

/// A phone wants the visualizer (viz.rs keeps listening for it, and sends it here).
pub static PHONE_VIZ: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Saved {
    /// The switch. Only `link_switch` sets it to true.
    pub on: bool,
    /// Aster's own firewall rule is still there with the switch off: Windows (or you)
    /// said no to removing it, or Aster closed before Windows answered.
    pub rule_left: bool,
}

#[derive(Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    /// SHA-256 of the phone's pairing key. The key itself is only on the phone.
    pub hash: String,
    pub paired_at: u64,
    pub last_seen: u64,
    /// Its last connection was a reconnect by itself.
    #[serde(default)]
    pub auto: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub at: u64,
    /// "alert" (something ran while the switch was off) or "note" (Aster turned it off).
    pub kind: String,
    pub found: Vec<String>,
    pub done: Vec<String>,
    /// What Aster couldn't stop or remove.
    #[serde(default)]
    pub failed: Vec<String>,
    /// Aster is about to ask Windows to remove the firewall rule, or waiting for the answer.
    #[serde(default)]
    pub pending: bool,
    /// "no" or "yes" once answered.
    pub answer: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Online {
    pub id: String,
    pub name: String,
    pub auto: bool,
    pub addr: String,
}

#[derive(Default)]
pub struct Inner {
    pub saved: Saved,
    pub proc: Option<Proc>,
    pub port: Option<u16>,
    pub addrs: Vec<String>,
    /// The pairing code and when it runs out (Unix ms).
    pub code: Option<(String, u64)>,
    pub online: HashMap<u64, Online>,
    /// Closed for a game ("Phone link off while gaming").
    pub paused: bool,
    pub gaming: bool,
    /// A phone wants the visualizer (it pauses during games).
    pub want_viz: bool,
    /// Switching, removing or tidying up right now (Windows may be asking); see [`claim`].
    pub busy: bool,
    /// The page is up and listening, so a notice will be seen.
    pub page_ready: bool,
    /// Aster Link stopped by itself this many times in a row.
    pub crashes: u32,
    /// Starting Aster Link right now (the watchdog waits).
    pub starting: bool,
    /// Processes Aster just asked to stop, and when (the watchdog lets them go quietly).
    pub stopping: Vec<(u32, std::time::Instant)>,
    pub error: Option<String>,
}

#[derive(Clone, Default)]
pub struct Link(pub Arc<Mutex<Inner>>);

impl Link {
    pub fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// Sends a message to Aster Link if it's running.
    pub fn send(&self, v: &Value) -> bool {
        self.lock().proc.as_ref().is_some_and(|p| p.send(v))
    }
}

/// Held while the link's program or firewall rule is being changed, so only one
/// change runs at a time and the watchdog doesn't take Aster's own work for a
/// stranger's. Let go of when dropped, however the work ended.
pub struct Claim(AppHandle);

impl Drop for Claim {
    fn drop(&mut self) {
        self.0.state::<Link>().lock().busy = false;
        emit_state(&self.0);
    }
}

/// None while something else is already changing the link.
pub fn claim(app: &AppHandle) -> Option<Claim> {
    {
        let link = app.state::<Link>();
        let mut i = link.lock();
        if i.busy {
            return None;
        }
        i.busy = true;
    }
    emit_state(app);
    Some(Claim(app.clone()))
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// ---------- Files ----------

fn config_dir(app: &AppHandle) -> Option<PathBuf> {
    let d = app.path().app_config_dir().ok()?;
    std::fs::create_dir_all(&d).ok()?;
    Some(d)
}

fn read<T: for<'de> Deserialize<'de> + Default>(app: &AppHandle, file: &str) -> T {
    config_dir(app)
        .and_then(|d| std::fs::read(d.join(file)).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub fn write<T: Serialize>(app: &AppHandle, file: &str, v: &T) {
    if let (Some(d), Ok(b)) = (config_dir(app), serde_json::to_vec_pretty(v)) {
        let _ = crate::safe::write(&d.join(file), &b);
    }
}

pub fn save(app: &AppHandle, link: &Link) {
    let s = link.lock().saved.clone();
    write(app, "link.json", &s);
}

/// Held while the list of paired phones is read or changed.
static DEVICES: Mutex<()> = Mutex::new(());

pub fn devices(app: &AppHandle) -> Vec<Device> {
    let _one = DEVICES.lock().unwrap_or_else(|e| e.into_inner());
    read(app, "link-devices.json")
}

/// Changes the list of paired phones, one change at a time like the alert log below.
/// Saved only when it changed.
pub fn edit_devices(app: &AppHandle, f: impl FnOnce(&mut Vec<Device>)) {
    let _one = DEVICES.lock().unwrap_or_else(|e| e.into_inner());
    let was: Vec<Device> = read(app, "link-devices.json");
    let mut list = was.clone();
    f(&mut list);
    if list != was {
        write(app, "link-devices.json", &list);
    }
}

pub fn log(app: &AppHandle) -> Vec<Entry> {
    read(app, "link-log.json")
}

/// Changes the alert log. One change at a time: the page may be saving an answer
/// while the watchdog adds what it did.
pub fn edit_log<T>(app: &AppHandle, f: impl FnOnce(&mut Vec<Entry>) -> T) -> T {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut l = log(app);
    let r = f(&mut l);
    write(app, "link-log.json", &l);
    r
}

/// Adds an entry to the alert log (the newest 30 are kept).
pub fn add_log(app: &AppHandle, e: Entry) {
    edit_log(app, |l| {
        l.insert(0, e);
        l.truncate(30);
    });
}

/// Where the installed Aster Link lives: Aster's local data folder.
pub fn exe_path(app: &AppHandle) -> Option<PathBuf> {
    Some(
        app.path()
            .app_local_data_dir()
            .ok()?
            .join("link")
            .join(guard::EXE_NAME),
    )
}

/// The copy that comes with Aster, under a name Windows won't run.
fn bundled(app: &AppHandle) -> Option<PathBuf> {
    let p = app
        .path()
        .resolve(
            "link/aster-link.exe.pkg",
            tauri::path::BaseDirectory::Resource,
        )
        .ok()?;
    p.is_file().then_some(p)
}

fn phone_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .resolve("phone", tauri::path::BaseDirectory::Resource)
        .ok()
}

pub fn installed(app: &AppHandle) -> bool {
    exe_path(app).is_some_and(|p| p.is_file())
}

/// The firewall rule's name: "Aster Link", or "Aster Sunrise Link" for the test copy.
pub fn rule_name(app: &AppHandle) -> String {
    format!(
        "{} Link",
        app.config()
            .product_name
            .clone()
            .unwrap_or_else(|| "Aster".into())
    )
}

fn file_hash(p: &std::path::Path) -> Option<String> {
    std::fs::read(p)
        .ok()
        .map(|b| link_proc::hex(&<sha2::Sha256 as sha2::Digest>::digest(&b)))
}

/// Copies the bundled Aster Link into place and records which one it is.
pub fn copy_in(app: &AppHandle) -> Result<(), String> {
    let from = bundled(app).ok_or("This copy of Aster came without Aster Link.")?;
    let to = exe_path(app).ok_or("Aster couldn't find its data folder.")?;
    let dir = to.parent().ok_or("Aster couldn't find its data folder.")?;
    std::fs::create_dir_all(dir)
        .map_err(|_| "Aster couldn't make Aster Link's folder.".to_string())?;
    std::fs::copy(&from, &to)
        .map_err(|_| "Aster couldn't copy Aster Link into place.".to_string())?;
    let rec = json!({ "hash": file_hash(&to), "installedAt": now_ms() });
    let _ = std::fs::write(dir.join("installed.json"), rec.to_string());
    Ok(())
}

/// After an update: refresh Aster Link where it's installed (never adds it).
fn refresh_install(app: &AppHandle) {
    let (Some(to), Some(from)) = (exe_path(app), bundled(app)) else {
        return;
    };
    if to.is_file() && file_hash(&to) != file_hash(&from) {
        let _ = copy_in(app);
    }
}

// ---------- What the page sees ----------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LinkState {
    installed: bool,
    bundled: bool,
    on: bool,
    running: bool,
    paused: bool,
    busy: bool,
    port: Option<u16>,
    url: Option<String>,
    code: Option<String>,
    code_left: u64,
    qr: Option<String>,
    connected: Vec<Online>,
    rule_left: bool,
    error: Option<String>,
}

pub fn state(app: &AppHandle) -> LinkState {
    let link = app.state::<Link>();
    let i = link.lock();
    let now = now_ms();
    let code = i.code.clone().filter(|(_, until)| *until > now);
    let url = match (i.port, i.addrs.first()) {
        (Some(p), Some(a)) => Some(format!("http://{a}:{p}/")),
        _ => None,
    };
    let pair_url = url
        .as_ref()
        .zip(code.as_ref())
        .map(|(u, (c, _))| format!("{u}#pair={c}"));
    LinkState {
        installed: installed(app),
        bundled: bundled(app).is_some(),
        on: i.saved.on,
        running: i.proc.is_some() && i.port.is_some(),
        paused: i.paused,
        busy: i.busy,
        port: i.port,
        qr: pair_url.as_deref().and_then(crate::link_qr::svg),
        url,
        code_left: code.as_ref().map_or(0, |(_, until)| (until - now) / 1000),
        code: code.map(|(c, _)| c),
        connected: i.online.values().cloned().collect(),
        rule_left: i.saved.rule_left,
        error: i.error.clone(),
    }
}

pub fn emit_state(app: &AppHandle) {
    let _ = app.emit_to("main", "link-state", state(app));
}

// ---------- Starting and stopping ----------

/// Starts Aster Link (the switch is on and no game is pausing it).
pub fn start(app: &AppHandle) -> Result<(), String> {
    let link = app.state::<Link>();
    let exe = exe_path(app)
        .filter(|p| p.is_file())
        .ok_or("Aster Link isn't installed.")?;
    let known = devices(app);
    let list: Vec<Value> = known
        .iter()
        .map(|d| json!({ "id": d.id, "name": d.name, "hash": d.hash }))
        .collect();
    let start = json!({
        "phoneDir": phone_dir(app).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        "version": app.package_info().version.to_string(),
        "devices": list,
    });
    {
        let mut i = link.lock();
        if i.proc.is_some() || i.starting {
            return Ok(());
        }
        i.starting = true;
    }
    let r = link_proc::start(
        app,
        &exe,
        start,
        crate::link_events::on_line,
        crate::link_events::on_exit,
    );
    let unwanted = {
        let mut i = link.lock();
        i.starting = false;
        i.proc = Some(r?);
        i.error = None;
        (!i.saved.on || i.paused).then_some(i.saved.on)
    };
    // The list of phones may have changed while it was starting.
    let now = devices(app);
    for d in known.iter().filter(|d| !now.iter().any(|n| n.id == d.id)) {
        link.send(&json!({ "t": "forget", "id": d.id }));
    }
    // Switched off, or a game began, while it was starting: it doesn't get to stay.
    if let Some(back_later) = unwanted {
        stop(app, back_later);
    }
    Ok(())
}

/// Stops Aster Link if it runs. The switch is left as it is.
pub fn stop(app: &AppHandle, pause: bool) {
    let link = app.state::<Link>();
    let p = {
        let mut i = link.lock();
        i.port = None;
        i.addrs.clear();
        i.code = None;
        i.online.clear();
        i.proc.take()
    };
    PHONE_VIZ.store(false, Ordering::Relaxed);
    crate::viz::BELL.ring();
    if let Some(p) = p {
        crate::link_watch::stopping(&link, p.pid);
        p.stop(pause);
    }
    emit_state(app);
}

/// Saves the switch as off and stops Aster Link. Nothing listens after this; the
/// firewall rule is still to go ([`remove_rule`]).
pub fn shut(app: &AppHandle) {
    let link = app.state::<Link>();
    link.lock().saved.on = false;
    save(app, &link);
    stop(app, false);
}

/// Turns the link off: saves the switch, stops it and removes the firewall rule
/// (Windows asks). Call it holding a [`claim`].
pub fn turn_off(app: &AppHandle) -> Result<(), String> {
    shut(app);
    remove_rule(app)
}

/// Saves whether Aster's own rule is there with the switch off.
pub fn set_rule_left(app: &AppHandle, left: bool) {
    let link = app.state::<Link>();
    link.lock().saved.rule_left = left;
    save(app, &link);
}

/// Is there a firewall rule for Aster Link?
pub fn has_rule(app: &AppHandle) -> bool {
    exe_path(app).is_some_and(|exe| guard::rule_present(&rule_name(app), &exe) != (false, false))
}

/// Removes the firewall rule if it's there, noting when Windows (or you) said no.
/// Call it holding a [`claim`].
pub fn remove_rule(app: &AppHandle) -> Result<(), String> {
    let Some(exe) = exe_path(app) else {
        return Ok(());
    };
    let r = if has_rule(app) {
        // Noted before Windows asks: if Aster closes with the question still open, the
        // next start knows the rule is its own leftover and doesn't raise the alert.
        set_rule_left(app, true);
        guard::remove_rule(&rule_name(app), &exe)
    } else {
        Ok(())
    };
    set_rule_left(app, r.is_err());
    emit_state(app);
    r.map_err(|_| "The phone link is off, but its firewall rule is still there. Remove it in Settings › Shortcuts and devices › Phone link.".into())
}

/// A visualizer frame from viz.rs, for phones that want it.
pub fn viz(app: &AppHandle, levels: &[u8]) {
    if PHONE_VIZ.load(Ordering::Relaxed) {
        app.state::<Link>()
            .send(&json!({ "t": "viz", "l": levels }));
    }
}

/// Called once at start-up.
pub fn setup(app: &AppHandle) {
    let link = Link::default();
    link.lock().saved = read(app, "link.json");
    app.manage(link);
    let a = app.clone();
    std::thread::spawn(move || {
        refresh_install(&a);
        crate::link_watch::run(&a);
    });
}
