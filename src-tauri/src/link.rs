//! The phone link (Settings › Network access): Aster on your phone over home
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
    /// Aster tried to remove the firewall rule and Windows (or you) said no.
    pub rule_left: bool,
}

#[derive(Serialize, Deserialize, Clone)]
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
    /// Switching or installing right now (Windows may be asking).
    pub busy: bool,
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
        let _ = std::fs::write(d.join(file), b);
    }
}

pub fn save(app: &AppHandle, link: &Link) {
    let s = link.lock().saved.clone();
    write(app, "link.json", &s);
}

pub fn devices(app: &AppHandle) -> Vec<Device> {
    read(app, "link-devices.json")
}

pub fn save_devices(app: &AppHandle, list: &[Device]) {
    write(app, "link-devices.json", &list);
}

pub fn log(app: &AppHandle) -> Vec<Entry> {
    read(app, "link-log.json")
}

/// Adds an entry to the alert log (the newest 30 are kept).
pub fn add_log(app: &AppHandle, e: Entry) {
    let mut l = log(app);
    l.insert(0, e);
    l.truncate(30);
    write(app, "link-log.json", &l);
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
    if link.lock().proc.is_some() {
        return Ok(());
    }
    let exe = exe_path(app)
        .filter(|p| p.is_file())
        .ok_or("Aster Link isn't installed.")?;
    let list: Vec<Value> = devices(app)
        .into_iter()
        .map(|d| json!({ "id": d.id, "name": d.name, "hash": d.hash }))
        .collect();
    let start = json!({
        "phoneDir": phone_dir(app).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        "version": app.package_info().version.to_string(),
        "devices": list,
    });
    link.lock().starting = true;
    let r = link_proc::start(
        app,
        &exe,
        start,
        crate::link_events::on_line,
        crate::link_events::on_exit,
    );
    let mut i = link.lock();
    i.starting = false;
    i.proc = Some(r?);
    i.error = None;
    Ok(())
}

/// Stops Aster Link if it runs. The switch is left as it is.
pub fn stop(app: &AppHandle) {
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
    if let Some(p) = p {
        crate::link_watch::stopping(&link, p.pid);
        p.stop();
    }
    emit_state(app);
}

/// Turns the link off: stops it, removes the firewall rule (Windows asks) and saves the switch.
pub fn turn_off(app: &AppHandle) -> Result<(), String> {
    let link = app.state::<Link>();
    link.lock().saved.on = false;
    save(app, &link);
    stop(app);
    remove_rule(app)
}

/// Removes the firewall rule if it's there, noting when Windows (or you) said no.
pub fn remove_rule(app: &AppHandle) -> Result<(), String> {
    let link = app.state::<Link>();
    let Some(exe) = exe_path(app) else {
        return Ok(());
    };
    let name = rule_name(app);
    let r = match guard::rule_present(&name, &exe) {
        (false, false) => Ok(()),
        _ => guard::remove_rule(&name, &exe),
    };
    link.lock().saved.rule_left = r.is_err();
    save(app, &link);
    emit_state(app);
    r.map_err(|_| "The phone link is off, but its firewall rule is still there. Remove it in Settings › Network access.".into())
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
