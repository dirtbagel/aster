//! Quick launch safety: Aster only opens things you pinned yourself.
//!
//! The pinned list lives here, in `launch-pins.json` beside Aster's other
//! saved data, not in the page. Something can only join it in one of two ways:
//! - you pick it in the Windows file picker, which Aster opens itself, or
//! - you pick it from the list of your Start menu programs and Steam games
//!   that Aster found on this PC.
//!
//! Games in your library (found installed on this PC by `game_library` in
//! games.rs) can be started too, but only the way that scan found them.
//!
//! `app_launch` refuses anything else, so even a bad response from a website
//! can't make Aster run a program you didn't choose.

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

pub struct Pins {
    set: Mutex<BTreeSet<String>>,
    /// The file didn't exist when Aster started: the page may hand over the
    /// list it kept before this version, once.
    can_import: Mutex<bool>,
    /// What `app_list` last found on this PC (the paths you can pin from it).
    found: Mutex<BTreeSet<String>>,
    /// Games `game_library` last found: their id -> (program or link, arguments).
    library: Mutex<HashMap<String, (String, String)>>,
}

/// Same spelling for the same thing: backslashes, any letter case.
fn key(path: &str) -> String {
    path.replace('/', "\\").to_lowercase()
}

fn store_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("launch-pins.json"))
}

pub fn load(app: &AppHandle) -> Pins {
    let saved = store_path(app)
        .and_then(|p| std::fs::read(p).ok())
        .map(|b| serde_json::from_slice::<Vec<String>>(&b).unwrap_or_default());
    Pins {
        can_import: Mutex::new(saved.is_none()),
        set: Mutex::new(saved.unwrap_or_default().iter().map(|p| key(p)).collect()),
        found: Mutex::new(BTreeSet::new()),
        library: Mutex::new(HashMap::new()),
    }
}

fn save(app: &AppHandle, set: &BTreeSet<String>) {
    if let Some(p) = store_path(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_vec(&set.iter().collect::<Vec<_>>()) {
            // Write beside, then swap in, so a crash can't leave a half-written file.
            let tmp = p.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &p);
            }
        }
    }
}

/// Only kinds of thing quick launch was made for: programs, shortcuts and
/// game links.
fn launchable(path: &str) -> bool {
    let p = path.to_lowercase();
    p.ends_with(".exe")
        || p.ends_with(".lnk")
        || p.ends_with(".url")
        || p.starts_with("steam://rungameid/")
        || p.starts_with("com.epicgames.launcher://")
}

fn add(app: &AppHandle, pins: &Pins, path: &str) {
    let mut set = pins.set.lock().unwrap();
    set.insert(key(path));
    save(app, &set);
    *pins.can_import.lock().unwrap() = false;
}

/// Remember what `app_list` found, so it can be pinned.
pub fn remember_found<'a>(pins: &Pins, paths: impl Iterator<Item = &'a str>) {
    let mut found = pins.found.lock().unwrap();
    found.extend(paths.map(key));
}

/// Remember the games `game_library` found, so they can be started.
pub fn remember_library<'a>(pins: &Pins, games: impl Iterator<Item = (&'a str, &'a str, &'a str)>) {
    let mut lib = pins.library.lock().unwrap();
    *lib = games
        .map(|(id, target, args)| (key(id), (target.to_string(), args.to_string())))
        .collect();
}

/// What starting a game from your library runs: (program or link, arguments).
pub fn library_target(pins: &Pins, id: &str) -> Option<(String, String)> {
    pins.library.lock().unwrap().get(&key(id)).cloned()
}

/// Whether quick launch may open this.
pub fn is_pinned(pins: &Pins, path: &str) -> bool {
    pins.set.lock().unwrap().contains(&key(path))
}

/// Pin something from the list of programs and games Aster found.
#[tauri::command]
pub fn app_pin(path: String, app: AppHandle, pins: State<Pins>) -> Result<(), String> {
    if !pins.found.lock().unwrap().contains(&key(&path)) {
        return Err("Only programs from the list can be added this way".into());
    }
    add(&app, &pins, &path);
    Ok(())
}

/// Open the Windows file picker and pin what you choose. Returns its path,
/// or nothing if you cancelled.
#[tauri::command]
pub async fn app_pin_browse(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("Add to quick launch")
        .add_filter("Games and programs", &["exe", "lnk", "url"])
        .pick_file(move |f| {
            let _ = tx.send(f);
        });
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .map_err(|e| e.to_string())?;
    let Some(file) = picked else {
        return Ok(None);
    };
    let path = file
        .into_path()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into_owned();
    if !launchable(&path) {
        return Err("Pick a program, shortcut or game link".into());
    }
    let pins = app.state::<Pins>();
    add(&app, &pins, &path);
    Ok(Some(path))
}

#[tauri::command]
pub fn app_unpin(path: String, app: AppHandle, pins: State<Pins>) {
    let mut set = pins.set.lock().unwrap();
    if set.remove(&key(&path)) {
        save(&app, &set);
    }
}

/// Carry over the quick launch list saved before this version. Works once,
/// the first time this version runs; after that it does nothing.
#[tauri::command]
pub fn app_pins_import(paths: Vec<String>, app: AppHandle, pins: State<Pins>) {
    let mut can = pins.can_import.lock().unwrap();
    if !*can {
        return;
    }
    *can = false;
    let mut set = pins.set.lock().unwrap();
    for p in paths
        .iter()
        .filter(|p| launchable(p) && !p.starts_with("\\\\") && !p.starts_with("//"))
    {
        set.insert(key(p));
    }
    save(&app, &set);
}
