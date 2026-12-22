//! Which game is running: a program from a games folder, or whatever fills the screen.

use super::read::ft;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use windows::core::PWSTR;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION,
};

/// Names you marked as not a game (right-click the tracker).
static IGNORED: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[tauri::command]
pub fn game_ignore(names: Vec<String>) {
    if let Ok(mut i) = IGNORED.lock() {
        *i = names.into_iter().map(|n| n.to_lowercase()).collect();
    }
}

#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Game {
    name: String,
    /// When the game's process started (Unix ms).
    started_ms: i64,
}

/// Folders games install into, and the parts of them that aren't games.
const GAME_DIRS: &[&str] = &[
    "\\steamapps\\common\\",
    "\\epic games\\",
    "\\xboxgames\\",
    "\\riot games\\",
    "\\gog galaxy\\games\\",
    "\\gog games\\",
    "\\ea games\\",
    "\\ubisoft game launcher\\games\\",
];
/// Install folders that hold apps rather than games (Steam sells tools too).
pub(crate) const NOT_GAMES: &[&str] = &[
    "launcher",
    "riot client",
    "directxredist",
    "steamworks shared",
    "epic online services",
    "gamesave",
    "wallpaper_engine",
    "steamvr",
    "lossless scaling",
    "soundpad",
    "fpsvr",
    "ovr advanced settings",
    "voicemeeter",
    "aseprite",
    "blender",
    "obs studio",
    "desktop mate",
];
pub(crate) const NOT_GAME_EXES: &[&str] = &[
    "unitycrashhandler",
    "crashreportclient",
    "crashpad_handler",
    "easyanticheat",
    "beservice",
    "vc_redist",
    "dxsetup",
    "riotclient",
];

/// Full-screen apps that aren't games (browsers and video players go full screen too).
const NOT_FULLSCREEN_GAMES: &[&str] = &[
    "chrome",
    "msedge",
    "firefox",
    "opera",
    "brave",
    "vivaldi",
    "vlc",
    "mpc-",
    "mpv",
    "potplayer",
    "spotify",
    "explorer",
    "applicationframehost",
    "powerpnt",
    "wmplayer",
    "video.ui",
    "obs",
    "discord",
    "steamwebhelper",
    "aster",
    // Windows' own tools and shell (Snipping Tool's overlay goes "full screen")
    "snippingtool",
    "screenclippinghost",
    "screensketch",
    "shellexperiencehost",
    "startmenuexperiencehost",
    "searchhost",
    "searchapp",
    "textinputhost",
    "lockapp",
    "photos",
    "mstsc",
    "magnify",
];

/// A game that isn't in a known install folder (Battle.net, Microsoft Store,
/// Minecraft, emulators...): whatever is running full screen, per Windows.
pub(super) fn fullscreen_game() -> Option<Game> {
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    };
    let state = unsafe { SHQueryUserNotificationState() }.ok()?;
    if state != QUNS_RUNNING_D3D_FULL_SCREEN && state != QUNS_BUSY {
        return None;
    }
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return None;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == 0 || pid == std::process::id() {
        return None;
    }
    let path = image_path(pid)?;
    let exe = path.rsplit('\\').next()?.to_lowercase();
    // Anything inside the Windows folder is part of Windows, not a game
    if path.to_ascii_lowercase().contains("\\windows\\system32\\")
        || path
            .to_ascii_lowercase()
            .contains("\\windows\\systemapps\\")
    {
        return None;
    }
    if NOT_FULLSCREEN_GAMES.iter().any(|x| exe.starts_with(x))
        || NOT_GAME_EXES.iter().any(|x| exe.starts_with(x))
    {
        return None;
    }
    let mut buf = [0u16; 256];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) }.max(0) as usize;
    let title = String::from_utf16_lossy(&buf[..n.min(buf.len())])
        .trim()
        .to_string();
    let name = if title.is_empty() {
        exe.trim_end_matches(".exe").to_string()
    } else {
        title
    };
    if IGNORED
        .lock()
        .map(|i| i.contains(&name.to_lowercase()))
        .unwrap_or(false)
    {
        return None;
    }
    Some(Game {
        name,
        started_ms: process_start(pid)?,
    })
}

pub(super) fn find_game() -> Option<Game> {
    let mut best: Option<Game> = None;
    for (path, pid) in processes() {
        // ASCII-only lowercasing keeps byte offsets equal to `path`'s, so the
        // slices below can't panic on paths with letters like 'İ'.
        let lower = path.to_ascii_lowercase();
        let Some((dir, start)) = GAME_DIRS
            .iter()
            .find_map(|d| lower.find(d).map(|i| (*d, i + d.len())))
        else {
            continue;
        };
        let exe = lower.rsplit('\\').next().unwrap_or("");
        if NOT_GAME_EXES.iter().any(|x| exe.starts_with(x)) {
            continue;
        }
        let folder = &path[start..];
        let folder = folder.split('\\').next().unwrap_or("");
        if folder.is_empty() || NOT_GAMES.contains(&folder.to_lowercase().as_str()) {
            continue;
        }
        let name = if dir == "\\steamapps\\common\\" {
            steam_name(&path[..start], folder).unwrap_or_else(|| folder.to_string())
        } else {
            folder.to_string()
        };
        if IGNORED
            .lock()
            .map(|i| i.contains(&name.to_lowercase()))
            .unwrap_or(false)
        {
            continue;
        }
        let Some(started_ms) = process_start(pid) else {
            continue;
        };
        // Several processes of one game: the earliest is when the session began.
        // Two games at once: show the one started last.
        match &mut best {
            Some(b) if b.name == name => b.started_ms = b.started_ms.min(started_ms),
            Some(b) if b.started_ms >= started_ms => {}
            _ => best = Some(Game { name, started_ms }),
        }
    }
    best
}

/// Process id and program name, to the program's full path (None: Windows wouldn't say).
type KnownPaths = HashMap<(u32, String), Option<String>>;

/// Every running program's full path, with its process id. Runs every five seconds
/// for the game check, so paths are remembered by process id and program name: only
/// programs started since the last check are opened to ask where they live (most PCs
/// run a few hundred processes, and opening each one every time added up).
fn processes() -> Vec<(String, u32)> {
    static PATHS: OnceLock<Mutex<KnownPaths>> = OnceLock::new();
    let mut out = Vec::new();
    let Ok(mut known) = PATHS.get_or_init(Default::default).lock() else {
        return out;
    };
    let mut still = HashMap::with_capacity(known.len());
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return out;
        };
        let mut e = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut ok = Process32FirstW(snap, &mut e).is_ok();
        while ok {
            let pid = e.th32ProcessID;
            if pid > 4 {
                let len = e
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(e.szExeFile.len());
                let key = (pid, String::from_utf16_lossy(&e.szExeFile[..len]));
                // Programs Windows won't let Aster look at are remembered as unknown too.
                let path = match known.remove(&key) {
                    Some(p) => p,
                    None => image_path(pid),
                };
                if let Some(p) = &path {
                    out.push((p.clone(), pid));
                }
                still.insert(key, path);
            }
            ok = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    // Programs that have closed are forgotten.
    *known = still;
    out
}

/// Where a running program's file is, or None if Windows won't say.
fn image_path(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let r =
            QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(h);
        r.ok()?;
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

fn process_start(pid: u32) -> Option<i64> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut c, mut e, mut k, mut u) = Default::default();
        let r = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u);
        let _ = CloseHandle(h);
        r.ok()?;
        // FILETIME counts 100 ns since 1601.
        Some((ft(c) / 10_000) as i64 - 11_644_473_600_000)
    }
}

/// The name Steam shows for an install folder, from its appmanifest files.
fn steam_name(steamapps_common_prefix: &str, folder: &str) -> Option<String> {
    // Misses are remembered too, so a running game without a manifest doesn't
    // re-read every manifest on each check.
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let key = format!("{steamapps_common_prefix}|{folder}").to_lowercase();
    if let Some(n) = cache.lock().ok()?.get(&key) {
        return n.clone();
    }
    // prefix ends with "\steamapps\common\"
    let steamapps = Path::new(steamapps_common_prefix.trim_end_matches('\\')).parent()?;
    let mut found = None;
    for entry in std::fs::read_dir(steamapps).ok()?.flatten() {
        let fname = entry.file_name().to_string_lossy().to_lowercase();
        if !(fname.starts_with("appmanifest_") && fname.ends_with(".acf")) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(entry.path()) else {
            continue;
        };
        let field = |k: &str| {
            text.lines().find_map(|l| {
                let l = l.trim();
                let rest = l.strip_prefix(&format!("\"{k}\""))?.trim();
                Some(rest.trim_matches('"').to_string())
            })
        };
        if field("installdir").is_some_and(|d| d.eq_ignore_ascii_case(folder)) {
            found = field("name");
            break;
        }
    }
    cache.lock().ok()?.insert(key, found.clone());
    found
}
