//! Plugins: small cards other people make, kept in `<config>/plugins/<id>/`.
//!
//! Aster never downloads or reviews plugins. A plugin only does what its
//! `plugin.json` says (`access`), and only while the person has turned it on.
//! The page asks for everything through the commands here, so a card (which
//! runs in a sandboxed frame with no network) can't reach beyond that list.
//! The list of switched-on plugins lives here, in `plugins-state.json`, not
//! in the page.

use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Manager};

use crate::net::Polite;

const MAX_UNPACKED: u64 = 20 * 1024 * 1024;
const MAX_FILES: usize = 500;
const MAX_STORAGE: usize = 64 * 1024;
const MAX_BODY: usize = 1024 * 1024;
const MAX_PER_MINUTE: usize = 30;

const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";

#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Card {
    id: String,
    name: String,
    file: String,
    sizes: Vec<String>,
}

#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Access {
    now_playing: bool,
    weather: bool,
    hosts: Vec<String>,
    commands: Vec<String>,
}

/// A colour preset a plugin offers for Settings › Look › Colours.
#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ThemePreset {
    name: String,
    bg: String,
    c1: String,
    c2: String,
    c3: String,
    accent: String,
}

/// The most colour presets one plugin may add, so the preset row stays short.
const MAX_THEMES: usize = 4;

#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
struct Manifest {
    id: String,
    name: String,
    version: String,
    author: String,
    description: String,
    min_aster: String,
    cards: Vec<Card>,
    access: Access,
    themes: Vec<ThemePreset>,
}

/// What the page sees of one plugin folder. Invalid ones carry `error`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    id: String,
    folder: String,
    name: String,
    version: String,
    author: String,
    description: String,
    min_aster: String,
    cards: Vec<Card>,
    access: Access,
    themes: Vec<ThemePreset>,
    enabled: bool,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    id: String,
    name: String,
    exists: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchResult {
    status: u16,
    content_type: String,
    body: String,
}

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|_| "Couldn't find Aster's settings folder".to_string())
}

fn plugins_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("plugins"))
}

fn valid_id(id: &str) -> bool {
    (2..=40).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// One plain folder name: nothing that could lead out of the plugins folder.
fn folder_name(s: &str) -> bool {
    !s.is_empty() && !s.starts_with('.') && !s.contains(['/', '\\', ':'])
}

// ---- enabled list -------------------------------------------------------

#[derive(Deserialize, Serialize, Default)]
struct State {
    enabled: Vec<String>,
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("plugins-state.json"))
}

fn load_enabled(app: &AppHandle) -> Vec<String> {
    state_path(app)
        .ok()
        .and_then(|p| fs::read(p).ok())
        .and_then(|b| serde_json::from_slice::<State>(&b).ok())
        .map(|s| s.enabled)
        .unwrap_or_default()
}

fn save_enabled(app: &AppHandle, enabled: Vec<String>) -> Result<(), String> {
    let p = state_path(app)?;
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|_| "Couldn't save the plugin list".to_string())?;
    }
    let bytes = serde_json::to_vec(&State { enabled }).map_err(|e| e.to_string())?;
    crate::safe::write(&p, &bytes).map_err(|_| "Couldn't save the plugin list".to_string())
}

// ---- manifest -----------------------------------------------------------

fn parse_ver(v: &str) -> Option<(u64, u64, u64)> {
    let mut it = v.trim().split('.');
    let mut n = || it.next().and_then(|p| p.parse::<u64>().ok());
    let r = (n()?, n()?, n()?);
    it.next().is_none().then_some(r)
}

/// Safe relative path: no root, drive, or `..`.
fn safe_rel(p: &str) -> bool {
    // A colon would reach a Windows alternate data stream, so it's never part of a card's path.
    !p.is_empty()
        && !p.contains(':')
        && Path::new(p)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

/// Parse and check plugin.json; the error is a sentence the person can read.
fn check_manifest(bytes: &[u8], folder_name: Option<&str>) -> Result<Manifest, String> {
    let m: Manifest = serde_json::from_slice(bytes)
        .map_err(|_| "plugin.json isn't valid, so this plugin can't be used".to_string())?;
    if !valid_id(&m.id) {
        return Err("The plugin's id must be 2 to 40 lowercase letters, numbers or dashes".into());
    }
    if folder_name.is_some_and(|f| f != m.id) {
        return Err("The plugin's folder name doesn't match its id".into());
    }
    if m.name.trim().is_empty() || m.name.chars().count() > 40 {
        return Err("The plugin's name must be 1 to 40 characters".into());
    }
    if m.description.chars().count() > 140 {
        return Err("The plugin's description is longer than 140 characters".into());
    }
    let need = parse_ver(&m.min_aster).ok_or("The plugin's minAster isn't a version like 1.3.0")?;
    let have = parse_ver(env!("CARGO_PKG_VERSION")).unwrap_or((0, 0, 0));
    if need > have {
        return Err(format!(
            "This plugin needs Aster {} or newer",
            m.min_aster.trim()
        ));
    }
    // A plugin that only brings colour presets needs no card.
    if m.cards.is_empty() && m.themes.is_empty() {
        return Err("The plugin has no cards or colour presets".into());
    }
    for c in &m.cards {
        let id_ok = (1..=40).contains(&c.id.len())
            && c.id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        if !id_ok {
            return Err("A card's id must be lowercase letters, numbers or dashes".into());
        }
        if !safe_rel(&c.file) || !c.file.to_lowercase().ends_with(".html") {
            return Err("A card's file must be an .html file inside the plugin's folder".into());
        }
        if c.sizes.is_empty()
            || c.sizes
                .iter()
                .any(|s| !["S", "W", "T", "L"].contains(&s.as_str()))
        {
            return Err("A card's sizes can only be S, W, T or L".into());
        }
    }
    if m.access.hosts.len() > 10 {
        return Err("The plugin lists more than 10 websites".into());
    }
    for h in &m.access.hosts {
        let ok = !h.is_empty()
            && h.len() <= 253
            && h.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-');
        if !ok {
            return Err("A website the plugin lists isn't a plain host name".into());
        }
    }
    check_themes(&m.themes)?;
    Ok(m)
}

/// A colour written as `#rrggbb`, nothing else (no names, no short form, no alpha).
fn hex_colour(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 7 && b[0] == b'#' && b[1..].iter().all(u8::is_ascii_hexdigit)
}

/// Colour presets: at most four, each with a short name and six `#rrggbb` colours.
fn check_themes(themes: &[ThemePreset]) -> Result<(), String> {
    if themes.len() > MAX_THEMES {
        return Err("The plugin has more than 4 colour presets".into());
    }
    for t in themes {
        if t.name.trim().is_empty() || t.name.chars().count() > 40 {
            return Err("A colour preset's name must be 1 to 40 characters".into());
        }
        let colours = [&t.bg, &t.c1, &t.c2, &t.c3, &t.accent];
        if !colours.iter().all(|c| hex_colour(c)) {
            return Err("A colour preset's colours must be written like #1a2b3c".into());
        }
    }
    Ok(())
}

fn read_manifest(dir: &Path, folder_name: Option<&str>) -> Result<Manifest, String> {
    let bytes = fs::read(dir.join("plugin.json"))
        .map_err(|_| "This folder has no plugin.json".to_string())?;
    check_manifest(&bytes, folder_name)
}

fn info_from(folder: String, r: Result<Manifest, String>, enabled: &[String]) -> PluginInfo {
    match r {
        Ok(m) => PluginInfo {
            enabled: enabled.contains(&m.id),
            id: m.id,
            folder,
            name: m.name,
            version: m.version,
            author: m.author,
            description: m.description,
            min_aster: m.min_aster,
            cards: m.cards,
            access: m.access,
            themes: m.themes,
            error: None,
        },
        Err(e) => PluginInfo {
            id: folder.clone(),
            name: folder.clone(),
            folder,
            version: String::new(),
            author: String::new(),
            description: String::new(),
            min_aster: String::new(),
            cards: vec![],
            access: Access::default(),
            themes: vec![],
            enabled: false,
            error: Some(e),
        },
    }
}

/// Every plugin folder, valid or not.
#[tauri::command]
pub fn plugins_list(app: AppHandle) -> Result<Vec<PluginInfo>, String> {
    let dir = plugins_dir(&app)?;
    let enabled = load_enabled(&app);
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(&dir) else {
        return Ok(out);
    };
    for e in rd.flatten() {
        if !e.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let folder = e.file_name().to_string_lossy().to_string();
        if folder.starts_with('.') {
            continue;
        }
        out.push(info_from(
            folder.clone(),
            read_manifest(&e.path(), Some(&folder)),
            &enabled,
        ));
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(out)
}

#[tauri::command]
pub fn plugins_set_enabled(app: AppHandle, id: String, on: bool) -> Result<(), String> {
    let mut list = load_enabled(&app);
    list.retain(|x| x != &id);
    if on {
        if !valid_id(&id) {
            return Err("That isn't a plugin".into());
        }
        let dir = plugins_dir(&app)?.join(&id);
        read_manifest(&dir, Some(&id))?;
        list.push(id);
    }
    save_enabled(&app, list)
}

// ---- import -------------------------------------------------------------

fn copy_dir(src: &Path, dst: &Path, files: &mut usize, bytes: &mut u64) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|_| "Couldn't copy the plugin".to_string())?;
    for e in fs::read_dir(src)
        .map_err(|_| "Couldn't read the plugin's folder".to_string())?
        .flatten()
    {
        let Ok(t) = e.file_type() else { continue };
        if t.is_symlink() {
            continue;
        }
        let to = dst.join(e.file_name());
        if t.is_dir() {
            *files += 1;
            if *files > MAX_FILES {
                return Err("This plugin is too big (over 500 files or 20 MB)".into());
            }
            copy_dir(&e.path(), &to, files, bytes)?;
        } else if t.is_file() {
            *files += 1;
            *bytes += e.metadata().map(|m| m.len()).unwrap_or(0);
            if *files > MAX_FILES || *bytes > MAX_UNPACKED {
                return Err("This plugin is too big (over 500 files or 20 MB)".into());
            }
            fs::copy(e.path(), &to).map_err(|_| "Couldn't copy the plugin".to_string())?;
        }
    }
    Ok(())
}

/// Unpack a zip into `dst`, with `prefix` (one top-level folder, or empty) removed.
fn unzip_to(z: &mut zip::ZipArchive<fs::File>, prefix: &str, dst: &Path) -> Result<(), String> {
    let (mut files, mut bytes) = (0usize, 0u64);
    for i in 0..z.len() {
        let mut f = z
            .by_index(i)
            .map_err(|_| "The zip file is damaged".to_string())?;
        if f.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err("The zip contains a link, which plugins can't use".into());
        }
        let Some(name) = f.enclosed_name() else {
            return Err("The zip has an unsafe file path".into());
        };
        let Ok(rel) = name.strip_prefix(prefix) else {
            continue;
        };
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out = dst.join(rel);
        // Folders count too: a zip of nothing but folders could otherwise fill the disk.
        files += 1;
        if files > MAX_FILES {
            return Err("This plugin is too big (over 500 files or 20 MB)".into());
        }
        if f.is_dir() {
            fs::create_dir_all(&out).map_err(|_| "Couldn't unpack the plugin".to_string())?;
            continue;
        }
        if let Some(d) = out.parent() {
            fs::create_dir_all(d).map_err(|_| "Couldn't unpack the plugin".to_string())?;
        }
        // Count what is really written, not what the zip claims.
        let mut w = fs::File::create(&out).map_err(|_| "Couldn't unpack the plugin".to_string())?;
        let n = std::io::copy(&mut (&mut f).take(MAX_UNPACKED + 1), &mut w)
            .map_err(|_| "Couldn't unpack the plugin".to_string())?;
        bytes += n;
        if bytes > MAX_UNPACKED {
            return Err("This plugin is too big (over 500 files or 20 MB)".into());
        }
    }
    Ok(())
}

/// The folder (or zip) the person picked becomes `plugins/<id>`, switched off.
/// Unpacking can take a while (up to 20 MB), so it runs off the main thread and
/// the window keeps responding.
#[tauri::command]
pub async fn plugins_import(
    app: AppHandle,
    path: String,
    replace: bool,
) -> Result<ImportResult, String> {
    tauri::async_runtime::spawn_blocking(move || import(&app, &path, replace))
        .await
        .map_err(|_| "Couldn't install the plugin".to_string())?
}

fn import(app: &AppHandle, path: &str, replace: bool) -> Result<ImportResult, String> {
    let src = PathBuf::from(path);
    let root = plugins_dir(app)?;
    fs::create_dir_all(&root).map_err(|_| "Couldn't make the plugins folder".to_string())?;
    // Unpack or copy to a scratch folder first so a bad plugin never lands.
    // One scratch folder per import, so two at once don't trip over each other.
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = root.join(format!(".import-{}-{n}", std::process::id()));
    let _ = fs::remove_dir_all(&tmp);
    let result = import_into(app, &src, &root, &tmp, replace);
    let _ = fs::remove_dir_all(&tmp);
    result
}

fn import_into(
    app: &AppHandle,
    src: &Path,
    root: &Path,
    tmp: &Path,
    replace: bool,
) -> Result<ImportResult, String> {
    let is_zip = src.is_file()
        && src
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("zip"));
    let manifest;
    if is_zip {
        let file = fs::File::open(src).map_err(|_| "Couldn't open that file".to_string())?;
        let mut z = zip::ZipArchive::new(file).map_err(|_| "That isn't a zip file".to_string())?;
        // plugin.json at the root, or inside one top-level folder.
        let mut prefix = None;
        for i in 0..z.len() {
            let Ok(f) = z.by_index(i) else { continue };
            let Some(n) = f.enclosed_name() else { continue };
            let parts: Vec<_> = n.components().collect();
            if f.is_file() && parts.last().is_some_and(|p| p.as_os_str() == "plugin.json") {
                if parts.len() == 1 {
                    prefix = Some(String::new());
                    break;
                } else if parts.len() == 2 && prefix.is_none() {
                    prefix = Some(parts[0].as_os_str().to_string_lossy().to_string());
                }
            }
        }
        let prefix = prefix.ok_or("The zip has no plugin.json at its top")?;
        let mut bytes = Vec::new();
        let name = if prefix.is_empty() {
            "plugin.json".to_string()
        } else {
            format!("{prefix}/plugin.json")
        };
        z.by_name(&name)
            .map_err(|_| "The zip has no plugin.json at its top".to_string())?
            .take(MAX_STORAGE as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| "Couldn't read plugin.json".to_string())?;
        manifest = check_manifest(&bytes, None)?;
        unzip_to(&mut z, &prefix, tmp)?;
    } else if src.is_dir() {
        manifest = read_manifest(src, None)?;
        copy_dir(src, tmp, &mut 0, &mut 0)?;
    } else {
        return Err("Pick a plugin folder or a .zip file".into());
    }
    let dest = root.join(&manifest.id);
    if dest.exists() && !replace {
        return Ok(ImportResult {
            id: manifest.id,
            name: manifest.name,
            exists: true,
        });
    }
    // New or replaced, it starts off until the person turns it on. Switched off first, so new
    // code can never run on the old copy's switch.
    let mut list = load_enabled(app);
    list.retain(|x| x != &manifest.id);
    save_enabled(app, list)?;
    // The old copy steps aside, and comes back if the new one can't take its place.
    let mut aside = tmp.as_os_str().to_owned();
    aside.push("-old");
    let aside = PathBuf::from(aside);
    let had = dest.exists();
    if had {
        fs::rename(&dest, &aside).map_err(|_| "Couldn't replace the old copy".to_string())?;
    }
    if fs::rename(tmp, &dest).is_err() {
        if had {
            let _ = fs::rename(&aside, &dest);
        }
        return Err("Couldn't install the plugin".into());
    }
    if had {
        let _ = fs::remove_dir_all(&aside);
    }
    Ok(ImportResult {
        id: manifest.id,
        name: manifest.name,
        exists: false,
    })
}

#[tauri::command]
pub fn plugins_remove(app: AppHandle, id: String) -> Result<(), String> {
    // A broken plugin is known by its folder's name, which may not be a valid id.
    if !valid_id(&id) && !folder_name(&id) {
        return Err("That isn't a plugin".into());
    }
    let root = plugins_dir(&app)?
        .canonicalize()
        .map_err(|_| "There are no plugins".to_string())?;
    let dir = root.join(&id);
    if dir.exists() {
        let real = dir
            .canonicalize()
            .map_err(|_| "Couldn't find that plugin".to_string())?;
        if real.parent() != Some(root.as_path()) {
            return Err("That isn't inside the plugins folder".into());
        }
        fs::remove_dir_all(&real).map_err(|_| "Couldn't remove the plugin".to_string())?;
    }
    if valid_id(&id) {
        if let Ok(p) = data_path(&app, &id) {
            let _ = fs::remove_file(p);
        }
    }
    let mut list = load_enabled(&app);
    list.retain(|x| x != &id);
    save_enabled(&app, list)
}

#[tauri::command]
pub fn plugins_open_folder(app: AppHandle) -> Result<(), String> {
    let dir = plugins_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|_| "Couldn't make the plugins folder".to_string())?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Couldn't open the plugins folder".to_string())
}

// ---- web requests -------------------------------------------------------

fn limiter() -> &'static Mutex<HashMap<String, VecDeque<Instant>>> {
    static L: OnceLock<Mutex<HashMap<String, VecDeque<Instant>>>> = OnceLock::new();
    L.get_or_init(Default::default)
}

/// A plugin's web request: only to a host its manifest lists, only while it's on.
#[tauri::command]
pub async fn plugin_fetch(app: AppHandle, id: String, url: String) -> Result<FetchResult, String> {
    if !valid_id(&id) || !load_enabled(&app).contains(&id) {
        return Err("This plugin is turned off".into());
    }
    let m = read_manifest(&plugins_dir(&app)?.join(&id), Some(&id))?;
    let u = reqwest::Url::parse(&url).map_err(|_| "That isn't a web address".to_string())?;
    if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() {
        return Err("Plugins can only use https addresses".into());
    }
    let host = u.host_str().unwrap_or_default().to_lowercase();
    if host == "localhost"
        || host.ends_with(".localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok()
    {
        return Err("Plugins can't connect to this computer or to numbered addresses".into());
    }
    if !m.access.hosts.iter().any(|h| h.to_lowercase() == host) {
        return Err("This plugin didn't ask to connect to that website".into());
    }
    {
        let mut l = limiter().lock().unwrap_or_else(|e| e.into_inner());
        let q = l.entry(id).or_default();
        let now = Instant::now();
        while q
            .front()
            .is_some_and(|t| now.duration_since(*t) > Duration::from_secs(60))
        {
            q.pop_front();
        }
        if q.len() >= MAX_PER_MINUTE {
            return Err("This plugin is making too many requests. Try again in a minute.".into());
        }
        q.push_back(now);
    }
    // Redirects would slip past the host list, so none are followed.
    static NO_REDIRECT: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    let client = NO_REDIRECT
        .get_or_init(|| {
            crate::net::outside(Duration::from_secs(10))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .ok()
        })
        .as_ref()
        .ok_or("Couldn't reach the service")?;
    let mut r = client.get(u).polite().await?;
    let status = r.status().as_u16();
    let content_type = r
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let essence = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    if !(essence.starts_with("text/") || essence == "application/json") {
        return Err("The website sent something other than text or JSON".into());
    }
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = r
        .chunk()
        .await
        .map_err(|_| "The download was cut off".to_string())?
    {
        if buf.len() + chunk.len() > MAX_BODY {
            return Err("The website's answer is too big (over 1 MB)".into());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(FetchResult {
        status,
        content_type,
        body: String::from_utf8_lossy(&buf).to_string(),
    })
}

// ---- storage ------------------------------------------------------------

fn data_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("That isn't a plugin".into());
    }
    Ok(config_dir(app)?
        .join("plugin-data")
        .join(format!("{id}.json")))
}

#[tauri::command]
pub fn plugin_storage_get(app: AppHandle, id: String) -> Result<Value, String> {
    let p = data_path(&app, &id)?;
    Ok(fs::read(p)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(Value::Null))
}

#[tauri::command]
pub fn plugin_storage_set(app: AppHandle, id: String, value: Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_STORAGE {
        return Err("A plugin can keep at most 64 KB".into());
    }
    let p = data_path(&app, &id)?;
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|_| "Couldn't save".to_string())?;
    }
    crate::safe::write(&p, &bytes).map_err(|_| "Couldn't save".to_string())
}

// ---- card files (asterplugin://) ------------------------------------------

fn mime(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "json" => "application/json",
        _ => return None,
    })
}

fn reply(code: StatusCode, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(code)
        .header(header::CONTENT_TYPE, mime)
        .header("Content-Security-Policy", CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("Access-Control-Allow-Origin", "*")
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .unwrap_or_default()
}

/// Serve `/<id>/<path>` from an enabled plugin's folder, nothing else.
pub fn serve(app: &AppHandle, uri_path: &str) -> Response<Vec<u8>> {
    let not_found = || reply(StatusCode::NOT_FOUND, "text/plain", b"Not found".to_vec());
    let decoded = percent_decode(uri_path.trim_start_matches('/'));
    let Some((id, rel)) = decoded.split_once('/') else {
        return not_found();
    };
    if !valid_id(id) || !safe_rel(rel) || !load_enabled(app).iter().any(|e| e == id) {
        return not_found();
    }
    let Ok(root) =
        plugins_dir(app).and_then(|d| d.join(id).canonicalize().map_err(|e| e.to_string()))
    else {
        return not_found();
    };
    let Ok(file) = root.join(rel).canonicalize() else {
        return not_found();
    };
    let Some(mt) = mime(&file) else {
        return not_found();
    };
    if !file.starts_with(&root) || !file.is_file() {
        return not_found();
    }
    match fs::read(&file) {
        Ok(b) => reply(StatusCode::OK, mt, b),
        Err(_) => not_found(),
    }
}

/// %XX escapes in a URL path (invalid ones are kept as they are).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok();
            if let Some(v) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}
