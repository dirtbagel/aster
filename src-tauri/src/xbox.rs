//! Games installed from the Xbox app or PC Game Pass.
//!
//! Windows is asked for the packages installed for this user; the ones that
//! ship a `MicrosoftGame.config` are games. Nothing is remembered between
//! scans, so a moved or updated game is simply found again.
//!
//! A game starts through Windows' own app launcher (`shell:AppsFolder\` plus
//! its app id), never by running a file from its folder. The id is checked for
//! a safe shape here, and games.rs only lets the page start games a scan found.
//! `xbox_cover` serves the largest logo a found game ships.

use crate::games::LibGame;
use base64::Engine;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use windows::core::HSTRING;
use windows::Management::Deployment::PackageManager;

/// Each found game's logo file, so `xbox_cover` only reads what a scan found.
static COVERS: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);

/// The start link for a game's app id (`<PackageFamilyName>!<AppId>`).
pub(crate) fn launch_link(aumid: &str) -> String {
    format!(r"shell:AppsFolder\{aumid}")
}

/// Whether a target is an app link made by `launch_link` with a safe id.
pub(crate) fn link_ok(target: &str) -> bool {
    target
        .strip_prefix(r"shell:AppsFolder\")
        .is_some_and(safe_aumid)
}

fn safe_aumid(s: &str) -> bool {
    let part = |p: &str| {
        !p.is_empty()
            && p.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    };
    s.split_once('!')
        .is_some_and(|(family, app)| part(family) && part(app))
}

/// Games from the Xbox app, found by asking Windows for this user's packages.
pub(crate) fn xbox_games() -> Vec<LibGame> {
    // WinRT needs the thread set up; it is fine if it already is.
    unsafe {
        let _ = windows::Win32::System::WinRT::RoInitialize(
            windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
        );
    }
    let Ok(packages) =
        PackageManager::new().and_then(|pm| pm.FindPackagesByUserSecurityId(&HSTRING::new()))
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut covers = HashMap::new();
    for pkg in packages {
        if pkg.IsFramework().unwrap_or(true) || pkg.IsResourcePackage().unwrap_or(true) {
            continue;
        }
        let Some(root) = pkg
            .InstalledPath()
            .ok()
            .map(|p| PathBuf::from(p.to_string()))
        else {
            continue;
        };
        let Some((config_dir, config)) =
            [root.clone(), root.join("Content")]
                .into_iter()
                .find_map(|d| {
                    let text = read_text(&d.join("MicrosoftGame.config"))?;
                    Some((d, text))
                })
        else {
            continue;
        };
        let Some(family) = pkg
            .Id()
            .and_then(|id| id.FamilyName())
            .ok()
            .map(|f| f.to_string())
        else {
            continue;
        };
        let Some(app_id) = app_id(&root, &config) else {
            continue;
        };
        let aumid = format!("{family}!{app_id}");
        let visuals = tags(&config, "ShellVisuals").next().unwrap_or("");
        let name = attr(visuals, "DefaultDisplayName")
            .filter(|n| !n.starts_with("ms-resource:"))
            .or_else(|| pkg.DisplayName().ok().map(|n| n.to_string()))
            .unwrap_or_default();
        if name.is_empty() || !safe_aumid(&aumid) {
            continue;
        }
        let path = format!("xbox://{aumid}");
        if let Some(logo) = ["Square480x480Logo", "Square150x150Logo", "StoreLogo"]
            .iter()
            .find_map(|k| attr(visuals, k).and_then(|l| largest_file(&config_dir, &l)))
        {
            covers.insert(path.clone(), logo);
        }
        out.push(LibGame::found(
            name,
            path,
            launch_link(&aumid),
            "Xbox",
            install_folder(&root),
        ));
    }
    *COVERS.lock().unwrap() = Some(covers);
    out
}

/// A game's logo as a data URL, for a game the last scan found.
#[tauri::command]
pub async fn xbox_cover(id: String) -> Option<String> {
    let file = COVERS.lock().unwrap().as_ref()?.get(&id).cloned()?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = std::fs::read(&file).ok().filter(|b| b.len() < 8_000_000)?;
        let ext = file.extension()?.to_str()?.to_lowercase();
        let mime = if ext == "png" {
            "image/png"
        } else {
            "image/jpeg"
        };
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        Some(format!("data:{mime};base64,{b64}"))
    })
    .await
    .ok()
    .flatten()
}

fn read_text(p: &Path) -> Option<String> {
    let t = std::fs::read_to_string(p).ok()?;
    Some(t.trim_start_matches('\u{feff}').to_string())
}

/// The app id Windows registered the game under: the package manifest's
/// `<Application Id>`, else the config's first `<Executable Id>`.
fn app_id(root: &Path, config: &str) -> Option<String> {
    read_text(&root.join("AppxManifest.xml"))
        .and_then(|m| tags(&m, "Application").find_map(|t| attr(t, "Id")))
        .or_else(|| tags(config, "Executable").find_map(|t| attr(t, "Id")))
}

/// The folder name the game tracker uses: the one under `XboxGames`, else the package folder.
fn install_folder(root: &Path) -> String {
    let parts: Vec<String> = root
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    match parts
        .iter()
        .position(|p| p.eq_ignore_ascii_case("XboxGames"))
        .and_then(|i| parts.get(i + 1))
    {
        Some(f) => f.clone(),
        None => parts.last().cloned().unwrap_or_default(),
    }
}

/// Start of each `<name ...>` tag, up to its closing `>`.
fn tags<'a>(xml: &'a str, name: &'a str) -> impl Iterator<Item = &'a str> {
    let open = format!("<{name}");
    let mut at = 0;
    std::iter::from_fn(move || loop {
        let i = at + xml.get(at..)?.find(&open)?;
        let after = i + open.len();
        at = after;
        // "<Application " but not "<Applications>"
        if xml[after..].starts_with(|c: char| c.is_whitespace()) {
            let end = xml[after..].find('>').map_or(xml.len(), |e| after + e);
            return Some(&xml[i..end]);
        }
    })
}

/// An attribute's value in one tag, with the usual XML escapes undone.
fn attr(tag: &str, name: &str) -> Option<String> {
    for quote in ['"', '\''] {
        let key = format!("{name}={quote}");
        let mut from = 0;
        while let Some(i) = tag[from..].find(&key) {
            let start = from + i;
            from = start + key.len();
            if tag[..start].ends_with(|c: char| c.is_whitespace()) {
                let end = tag[from..].find(quote)?;
                let v = tag[from..from + end]
                    .replace("&quot;", "\"")
                    .replace("&apos;", "'")
                    .replace("&lt;", "<")
                    .replace("&gt;", ">")
                    .replace("&amp;", "&");
                return Some(v);
            }
        }
    }
    None
}

/// The biggest file for a logo path from the config. Windows picks
/// `Logo.scale-200.png` for `Logo.png`, so look for those too.
fn largest_file(base: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.replace('/', "\\");
    if rel.split('\\').any(|p| p == ".." || p.contains(':')) || rel.starts_with('\\') {
        return None;
    }
    let file = base.join(&rel);
    let stem = file.file_stem()?.to_string_lossy().to_lowercase();
    let ext = file.extension()?.to_string_lossy().to_lowercase();
    if ext != "png" && ext != "jpg" && ext != "jpeg" {
        return None;
    }
    let mut best: Option<(u64, PathBuf)> = None;
    for e in std::fs::read_dir(file.parent()?).ok()?.flatten() {
        let n = e.file_name().to_string_lossy().to_lowercase();
        let same = n == format!("{stem}.{ext}")
            || (n.starts_with(&format!("{stem}.")) && n.ends_with(&format!(".{ext}")));
        let size = e.metadata().map(|m| m.len()).unwrap_or(0);
        if same && size > 0 && best.as_ref().is_none_or(|(s, _)| size > *s) {
            best = Some((size, e.path()));
        }
    }
    best.map(|(_, p)| p)
}
