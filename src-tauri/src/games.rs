//! Your game library: games installed from Steam, the Epic Games Launcher,
//! Riot, Battle.net, Rockstar, EA, Ubisoft Connect, GOG and the Xbox app.
//!
//! - Steam: each library's `appmanifest_*.acf`. Epic: its `Manifests\*.item` files.
//! - Riot, Battle.net, Rockstar and EA: the games' entries in Windows'
//!   installed-programs list (the Uninstall registry keys).
//! - Ubisoft and GOG: the install lists those launchers keep in the registry.
//! - Xbox app and PC Game Pass: see xbox.rs.
//!
//! Each game gets an id-like `path` the page uses; what that runs (and with
//! which arguments) stays here and in pins.rs, so the page can only start
//! games this scan found. `game_cover` reads a Steam game's cover from
//! Steam's own picture cache.

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use winreg::enums::{
    HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY,
};
use winreg::RegKey;

/// Steam's install folders that exist on this PC.
pub(crate) fn steam_roots() -> Vec<std::path::PathBuf> {
    let mut dirs = vec![
        std::path::PathBuf::from(r"C:\Program Files (x86)\Steam"),
        std::path::PathBuf::from(r"C:\Program Files\Steam"),
    ];
    dirs.retain(|d| d.join("steamapps").is_dir());
    dirs
}

pub(crate) fn steam_library() -> Vec<LibGame> {
    let steam_dirs = steam_roots();
    let mut libraries: Vec<std::path::PathBuf> = Vec::new();
    for d in &steam_dirs {
        libraries.push(d.clone());
        // Other library folders are listed in libraryfolders.vdf as "path" "D:\SteamLibrary"
        if let Ok(text) = std::fs::read_to_string(d.join(r"steamapps\libraryfolders.vdf")) {
            for line in text.lines() {
                let l = line.trim();
                if let Some(rest) = l.strip_prefix("\"path\"") {
                    let p = rest.trim().trim_matches('"').replace("\\\\", "\\");
                    libraries.push(std::path::PathBuf::from(p));
                }
            }
        }
    }
    libraries.sort();
    libraries.dedup_by(|a, b| {
        a.to_string_lossy()
            .eq_ignore_ascii_case(&b.to_string_lossy())
    });

    let mut out = Vec::new();
    for lib in libraries {
        let apps = lib.join("steamapps");
        let Ok(rd) = std::fs::read_dir(&apps) else {
            continue;
        };
        for entry in rd.flatten() {
            let fname = entry.file_name().to_string_lossy().to_lowercase();
            if !(fname.starts_with("appmanifest_") && fname.ends_with(".acf")) {
                continue;
            }
            let Ok(text) = std::fs::read_to_string(entry.path()) else {
                continue;
            };
            let field = |k: &str| {
                text.lines().find_map(|l| {
                    let rest = l.trim().strip_prefix(&format!("\"{k}\""))?.trim();
                    Some(rest.trim_matches('"').to_string())
                })
            };
            let (Some(id), Some(name), Some(dir)) =
                (field("appid"), field("name"), field("installdir"))
            else {
                continue;
            };
            if crate::sys::game::NOT_GAMES.contains(&dir.to_lowercase().as_str()) {
                continue;
            }
            let icon = crate::apps::main_exe(&apps.join("common").join(&dir)).unwrap_or_default();
            let path = format!("steam://rungameid/{id}");
            out.push(LibGame {
                name,
                target: path.clone(),
                args: String::new(),
                path,
                icon,
                source: "Steam",
                steam_id: Some(id),
                folder: dir,
            });
        }
    }
    out
}

impl LibGame {
    /// A game started through an app link (no program or arguments of its own).
    pub(crate) fn found(
        name: String,
        path: String,
        target: String,
        source: &'static str,
        folder: String,
    ) -> Self {
        LibGame {
            name,
            path,
            icon: String::new(),
            source,
            steam_id: None,
            folder,
            target,
            args: String::new(),
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LibGame {
    pub(crate) name: String,
    /// The store's own link that starts the game.
    pub(crate) path: String,
    /// The game's program, for its icon (empty: none found).
    pub(crate) icon: String,
    /// Which store or launcher it came from, e.g. "Steam"
    source: &'static str,
    /// Steam's number for the game, for its cover picture.
    steam_id: Option<String>,
    /// The folder it is installed in, to match the game the tracker sees running.
    folder: String,
    /// What opening it runs, and with what (kept in Aster, not sent to the page).
    #[serde(skip)]
    target: String,
    #[serde(skip)]
    args: String,
}

/// Games installed from Steam, Epic, Riot, Battle.net, Rockstar, EA, Ubisoft and GOG.
#[tauri::command]
pub async fn game_library(app: tauri::AppHandle) -> Vec<LibGame> {
    use tauri::Manager;
    let mut list = tauri::async_runtime::spawn_blocking(|| {
        let mut out = steam_library();
        out.extend(epic_games());
        let uninstall = uninstall_entries();
        out.extend(riot_games(&uninstall));
        out.extend(battlenet_games(&uninstall));
        out.extend(publisher_games(
            &uninstall,
            "Rockstar Games",
            "Rockstar",
            &["launcher", "social club"],
        ));
        out.extend(publisher_games(
            &uninstall,
            "Electronic Arts",
            "EA",
            &["ea app", "origin"],
        ));
        out.extend(ubisoft_games(&uninstall));
        out.extend(gog_games());
        out.extend(crate::xbox::xbox_games());
        out.retain(|g| target_ok(&g.target));
        out
    })
    .await
    .unwrap_or_default();
    list.sort_by_key(|g| g.name.to_lowercase());
    list.dedup_by(|a, b| a.name.eq_ignore_ascii_case(&b.name));
    crate::pins::remember_library(
        &app.state::<crate::pins::Pins>(),
        list.iter()
            .map(|g| (g.path.as_str(), g.target.as_str(), g.args.as_str())),
    );
    list
}

/// Epic writes one JSON file per installed item into its Manifests folder.
fn epic_games() -> Vec<LibGame> {
    let data = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".into());
    let dir = std::path::PathBuf::from(data).join(r"Epic\EpicGamesLauncher\Data\Manifests");
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) != Some("item") {
            continue;
        }
        let Some(m) = std::fs::read_to_string(&p)
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        else {
            continue;
        };
        let text = |k: &str| m.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let is_game = m
            .get("AppCategories")
            .and_then(Value::as_array)
            .is_some_and(|c| c.iter().any(|v| v.as_str() == Some("games")));
        if !is_game || m.get("bIsIncompleteInstall").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let (name, app, ns, item) = (
            text("DisplayName"),
            text("AppName"),
            text("CatalogNamespace"),
            text("CatalogItemId"),
        );
        let ok = |s: &str| {
            !s.is_empty()
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        };
        if name.is_empty() || !ok(&app) || !ok(&ns) || !ok(&item) {
            continue;
        }
        let location = std::path::PathBuf::from(text("InstallLocation"));
        let exe = text("LaunchExecutable");
        let icon = if exe.is_empty() {
            String::new()
        } else {
            location.join(&exe).to_string_lossy().to_string()
        };
        let path = format!(
            "com.epicgames.launcher://apps/{ns}%3A{item}%3A{app}?action=launch&silent=true"
        );
        out.push(LibGame {
            name,
            target: path.clone(),
            args: String::new(),
            path,
            icon,
            source: "Epic",
            steam_id: None,
            folder: location
                .file_name()
                .map(|f| f.to_string_lossy().to_string())
                .unwrap_or_default(),
        });
    }
    out
}

// ---------- Windows' installed-programs list ----------

struct Installed {
    key: String,
    name: String,
    publisher: String,
    location: String,
    icon: String,
    uninstall: String,
}

fn uninstall_entries() -> Vec<Installed> {
    const PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    let mut out = Vec::new();
    for (hive, flags) in [
        (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY),
        (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY),
        (HKEY_CURRENT_USER, 0),
    ] {
        let Ok(root) = RegKey::predef(hive).open_subkey_with_flags(PATH, KEY_READ | flags) else {
            continue;
        };
        for key in root.enum_keys().flatten() {
            let Ok(sub) = root.open_subkey_with_flags(&key, KEY_READ | flags) else {
                continue;
            };
            let v = |n: &str| sub.get_value::<String, _>(n).unwrap_or_default();
            let name = v("DisplayName");
            if name.is_empty() {
                continue;
            }
            out.push(Installed {
                key,
                name,
                publisher: v("Publisher"),
                location: v("InstallLocation"),
                icon: v("DisplayIcon"),
                uninstall: v("UninstallString"),
            });
        }
    }
    out
}

/// `"C:\x\game.exe",0` -> `C:\x\game.exe`
fn exe_of(s: &str) -> String {
    let s = s.trim();
    let s = if let Some(rest) = s.strip_prefix('"') {
        rest.split('"').next().unwrap_or("")
    } else {
        s.split(',').next().unwrap_or("")
    };
    if s.to_lowercase().ends_with(".exe") {
        s.to_string()
    } else {
        String::new()
    }
}

/// A store's own id, safe to put in a launch argument or link.
fn safe_id(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// The value after `--flag=` in a command line.
fn flag<'a>(cmd: &'a str, name: &str) -> Option<&'a str> {
    let at = cmd.find(&format!("--{name}="))? + name.len() + 3;
    cmd[at..].split([' ', '"']).next()
}

fn folder_name(p: &str) -> String {
    Path::new(p.trim_end_matches(['\\', '/']))
        .file_name()
        .map(|f| f.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// Only start programs that exist, or a store's own launch link.
fn target_ok(t: &str) -> bool {
    let l = t.to_lowercase();
    l.starts_with("steam://rungameid/")
        || l.starts_with("com.epicgames.launcher://apps/")
        || l.starts_with("uplay://launch/")
        || crate::xbox::link_ok(t)
        || (l.ends_with(".exe") && Path::new(t).is_file())
}

/// Riot lists each game as "Riot Game <product>.<patchline>"; the Riot Client
/// starts it with --launch-product and --launch-patchline.
fn riot_games(list: &[Installed]) -> Vec<LibGame> {
    let mut out = Vec::new();
    for e in list.iter().filter(|e| e.key.starts_with("Riot Game ")) {
        let client = exe_of(&e.uninstall);
        let (Some(product), Some(line)) = (
            flag(&e.uninstall, "uninstall-product"),
            flag(&e.uninstall, "uninstall-patchline"),
        ) else {
            continue;
        };
        if client.is_empty() || !safe_id(product) || !safe_id(line) {
            continue;
        }
        // C:\Riot Games\VALORANT\live -> "VALORANT", as the game tracker names it.
        let loc = e.location.replace('/', "\\");
        let folder = loc
            .to_lowercase()
            .find("riot games\\")
            .and_then(|i| loc.get(i + 11..)?.split('\\').next().map(str::to_string))
            .unwrap_or_else(|| folder_name(&loc));
        let icon = exe_of(&e.icon);
        out.push(LibGame {
            name: e.name.clone(),
            path: format!("riot://{product}.{line}"),
            icon: if icon.is_empty() {
                client.clone()
            } else {
                icon
            },
            source: "Riot",
            steam_id: None,
            folder,
            target: client,
            args: format!("--launch-product={product} --launch-patchline={line}"),
        });
    }
    out
}

/// Blizzard games are removed with "Blizzard Uninstaller.exe". Each one has a
/// "<Game> Launcher.exe" beside it that opens it through Battle.net.
fn battlenet_games(list: &[Installed]) -> Vec<LibGame> {
    let mut out = Vec::new();
    for e in list
        .iter()
        .filter(|e| e.uninstall.contains("Blizzard Uninstaller") && e.name != "Battle.net")
    {
        let dir = PathBuf::from(&e.location);
        let launcher = std::fs::read_dir(&dir).ok().and_then(|rd| {
            rd.flatten().map(|f| f.path()).find(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.to_lowercase().ends_with(" launcher.exe"))
            })
        });
        let target = launcher
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| exe_of(&e.icon));
        out.push(LibGame {
            name: e.name.clone(),
            path: format!("battlenet://{}", e.key.to_lowercase()),
            icon: target.clone(),
            source: "Battle.net",
            steam_id: None,
            folder: folder_name(&e.location),
            target,
            args: String::new(),
        });
    }
    out
}

/// Games from one publisher's launcher (Rockstar, EA): the game's own program
/// hands over to its launcher when started.
fn publisher_games(
    list: &[Installed],
    publisher: &str,
    source: &'static str,
    skip: &[&str],
) -> Vec<LibGame> {
    let mut out = Vec::new();
    for e in list.iter().filter(|e| e.publisher.contains(publisher)) {
        let lower = e.name.to_lowercase();
        if skip.iter().any(|s| lower.contains(s)) || e.location.is_empty() {
            continue;
        }
        let mut target = exe_of(&e.icon);
        if target.is_empty() || target.to_lowercase().contains("unins") {
            target = crate::apps::main_exe(Path::new(&e.location)).unwrap_or_default();
        }
        out.push(LibGame {
            name: e.name.clone(),
            path: format!(
                "{}://{}",
                source.to_lowercase(),
                e.key.to_lowercase().replace(' ', "-")
            ),
            icon: target.clone(),
            source,
            steam_id: None,
            folder: folder_name(&e.location),
            target,
            args: String::new(),
        });
    }
    out
}

/// Ubisoft Connect keeps each install under Launcher\Installs\<id>; uplay://launch/<id>/0 starts it.
fn ubisoft_games(list: &[Installed]) -> Vec<LibGame> {
    let mut out = Vec::new();
    let Ok(root) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey_with_flags(
        r"SOFTWARE\Ubisoft\Launcher\Installs",
        KEY_READ | KEY_WOW64_32KEY,
    ) else {
        return out;
    };
    for id in root.enum_keys().flatten() {
        if !id.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let dir: String = root
            .open_subkey(&id)
            .and_then(|k| k.get_value("InstallDir"))
            .unwrap_or_default();
        if dir.is_empty() || !Path::new(&dir).is_dir() {
            continue;
        }
        let folder = folder_name(&dir);
        let name = list
            .iter()
            .find(|e| e.key == format!("Uplay Install {id}"))
            .map(|e| e.name.clone())
            .unwrap_or_else(|| folder.clone());
        let path = format!("uplay://launch/{id}/0");
        out.push(LibGame {
            name,
            icon: crate::apps::main_exe(Path::new(&dir)).unwrap_or_default(),
            target: path.clone(),
            path,
            source: "Ubisoft",
            steam_id: None,
            folder,
            args: String::new(),
        });
    }
    out
}

/// GOG Galaxy and GOG installers list each game under GOG.com\Games\<id>.
fn gog_games() -> Vec<LibGame> {
    let mut out = Vec::new();
    let Ok(root) = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags(r"SOFTWARE\GOG.com\Games", KEY_READ | KEY_WOW64_32KEY)
    else {
        return out;
    };
    for id in root.enum_keys().flatten() {
        let Ok(k) = root.open_subkey(&id) else {
            continue;
        };
        let v = |n: &str| k.get_value::<String, _>(n).unwrap_or_default();
        let (name, exe, dir) = (v("gameName"), v("exe"), v("path"));
        if name.is_empty() || exe.is_empty() || !safe_id(&id) {
            continue;
        }
        out.push(LibGame {
            name,
            path: format!("gog://{id}"),
            icon: exe.clone(),
            source: "GOG",
            steam_id: None,
            folder: folder_name(&dir),
            target: exe,
            args: v("launchParam"),
        });
    }
    out
}

/// A Steam game's tall cover from Steam's picture cache, as a data URL.
#[tauri::command]
pub async fn game_cover(steam_id: String) -> Option<String> {
    if steam_id.is_empty() || !steam_id.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(move || {
        const FILE: &str = "library_600x900.jpg";
        for root in steam_roots() {
            let cache = root.join(r"appcache\librarycache");
            // Older Steam: 440_library_600x900.jpg. Newer: 440\library_600x900.jpg,
            // sometimes one folder further down.
            // Steam only keeps the tall cover for some games; fall back to the
            // tall capsule, then the wide header (cropped to fit by the page).
            let mut tries = vec![
                cache.join(format!("{steam_id}_{FILE}")),
                cache.join(&steam_id).join(FILE),
            ];
            let sub: Vec<_> = std::fs::read_dir(cache.join(&steam_id))
                .map(|rd| {
                    rd.flatten()
                        .map(|e| e.path())
                        .filter(|p| p.is_dir())
                        .collect()
                })
                .unwrap_or_default();
            tries.extend(sub.iter().map(|d| d.join(FILE)));
            for name in ["library_capsule.jpg", "library_header.jpg", "header.jpg"] {
                tries.push(cache.join(format!("{steam_id}_{name}")));
                tries.push(cache.join(&steam_id).join(name));
                tries.extend(sub.iter().map(|d| d.join(name)));
            }
            for t in tries {
                if let Ok(bytes) = std::fs::read(&t) {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                    return Some(format!("data:image/jpeg;base64,{b64}"));
                }
            }
        }
        None
    })
    .await
    .ok()
    .flatten()
}
