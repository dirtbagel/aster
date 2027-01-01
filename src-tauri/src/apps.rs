//! Quick launch and weather.
//!
//! - `app_icon` reads the icon Windows shows for a program, shortcut or game link
//!   (48 px, from the shell's image list) and returns its pixels for the page to
//!   draw. `app_launch` opens it the way double-clicking it would.
//! - `weather` asks MET Norway (no account; free for any use, credit shown) for
//!   the forecast at a place; the page shapes it (weather.js).
//!   `weather_place` looks a city up by name and `weather_locate` names the
//!   place Windows' location service reports, both with OpenStreetMap's
//!   Nominatim (credit shown; one search at a time, never as you type).

use crate::net::Polite;
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Graphics::Gdi::{
    DeleteObject, GetDC, GetDIBits, ReleaseDC, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
};
use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Controls::IImageList;
use windows::Win32::UI::Shell::{
    SHGetFileInfoW, SHGetImageList, ShellExecuteW, SHFILEINFOW, SHGFI_SYSICONINDEX, SHIL_EXTRALARGE,
};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, ICONINFO, SW_SHOWNORMAL};

#[derive(Serialize)]
pub struct Icon {
    w: u32,
    h: u32,
    /// RGBA pixels, base64
    rgba: String,
}

#[tauri::command]
pub async fn app_icon(path: String) -> Result<Icon, String> {
    // Network (UNC) paths would make Windows open a connection to another machine.
    if path.starts_with("\\\\") || path.starts_with("//") {
        return Err("unsupported path".into());
    }
    // The shell wants one single-threaded COM apartment, and it drops icons when
    // many are asked for at once, so one worker thread takes them in turn.
    type Job = (String, std::sync::mpsc::Sender<Result<Icon, String>>);
    static WORKER: std::sync::OnceLock<std::sync::Mutex<std::sync::mpsc::Sender<Job>>> =
        std::sync::OnceLock::new();
    let tx = WORKER.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<Job>();
        std::thread::spawn(move || {
            for (path, reply) in rx {
                let mut r = icon_for(&path);
                if r.is_err() {
                    std::thread::sleep(std::time::Duration::from_millis(150));
                    r = icon_for(&path);
                }
                let _ = reply.send(r);
            }
        });
        std::sync::Mutex::new(tx)
    });
    let (reply, wait) = std::sync::mpsc::channel();
    tx.lock()
        .map_err(|e| e.to_string())?
        .send((path, reply))
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || wait.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?
}

fn icon_for(path: &str) -> Result<Icon, String> {
    // The shell only understands backslashes.
    let path = path.replace('/', "\\");
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let mut info = SHFILEINFOW::default();
        let p = HSTRING::from(path.as_str());
        let r = SHGetFileInfoW(
            PCWSTR(p.as_ptr()),
            FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(&mut info),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_SYSICONINDEX,
        );
        if r == 0 {
            return Err("No icon for that file".into());
        }
        let list: IImageList = SHGetImageList(SHIL_EXTRALARGE as i32).map_err(|e| e.to_string())?;
        let icon = list
            .GetIcon(info.iIcon, 0x1 /* ILD_TRANSPARENT */)
            .map_err(|e| e.to_string())?;
        let mut ii = ICONINFO::default();
        if GetIconInfo(icon, &mut ii).is_err() {
            let _ = DestroyIcon(icon);
            return Err("Couldn't read the icon".into());
        }
        let out = read_bitmap(ii.hbmColor);
        let _ = DeleteObject(ii.hbmColor.into());
        let _ = DeleteObject(ii.hbmMask.into());
        let _ = DestroyIcon(icon);
        out
    }
}

pub(crate) unsafe fn read_bitmap(
    bmp: windows::Win32::Graphics::Gdi::HBITMAP,
) -> Result<Icon, String> {
    let dc = GetDC(None);
    let mut bi = BITMAPINFO::default();
    bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    // First call fills in the size.
    if GetDIBits(dc, bmp, 0, 0, None, &mut bi, DIB_RGB_COLORS) == 0 {
        ReleaseDC(None, dc);
        return Err("Couldn't read the icon".into());
    }
    let (w, h) = (
        bi.bmiHeader.biWidth.unsigned_abs(),
        bi.bmiHeader.biHeight.unsigned_abs(),
    );
    bi.bmiHeader.biBitCount = 32;
    bi.bmiHeader.biCompression = BI_RGB.0;
    bi.bmiHeader.biHeight = -(h as i32); // top-down rows
    bi.bmiHeader.biPlanes = 1;
    let mut px = vec![0u8; (w * h * 4) as usize];
    let n = GetDIBits(
        dc,
        bmp,
        0,
        h,
        Some(px.as_mut_ptr() as *mut _),
        &mut bi,
        DIB_RGB_COLORS,
    );
    ReleaseDC(None, dc);
    if n == 0 {
        return Err("Couldn't read the icon".into());
    }
    let has_alpha = px.chunks(4).any(|p| p[3] != 0);
    for p in px.chunks_mut(4) {
        p.swap(0, 2); // BGRA -> RGBA
        if !has_alpha && (p[0] | p[1] | p[2]) != 0 {
            p[3] = 255;
        }
    }
    Ok(Icon {
        w,
        h,
        rgba: base64::engine::general_purpose::STANDARD.encode(px),
    })
}

/// Opens a file or folder the way double-clicking it would.
pub fn shell_open(what: &std::ffi::OsStr) -> Result<(), String> {
    let r = unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &HSTRING::from(what),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if r.0 as isize <= 32 {
        return Err("Windows couldn't open it".into());
    }
    Ok(())
}

#[tauri::command]
pub fn app_launch(path: String, pins: tauri::State<crate::pins::Pins>) -> Result<(), String> {
    // Only open what you pinned yourself, or a game Aster found (see pins.rs).
    let (target, args) = if let Some(found) = crate::pins::library_target(&pins, &path) {
        found
    } else if crate::pins::is_pinned(&pins, &path) {
        (path.replace('/', "\\"), String::new())
    } else {
        return Err("Aster only opens programs you've added to quick launch".into());
    };
    unsafe {
        let p = HSTRING::from(target.as_str());
        let a = HSTRING::from(args.as_str());
        // Games expect to start in their own folder.
        let dir = std::path::Path::new(&target)
            .parent()
            .filter(|_| target.to_lowercase().ends_with(".exe"))
            .map(|d| HSTRING::from(d.as_os_str()));
        let r = ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &p,
            if args.is_empty() {
                PCWSTR::null()
            } else {
                PCWSTR(a.as_ptr())
            },
            dir.as_ref().map_or(PCWSTR::null(), |d| PCWSTR(d.as_ptr())),
            SW_SHOWNORMAL,
        );
        if r.0 as isize <= 32 {
            return Err("Windows couldn't open it. It may have moved or been uninstalled.".into());
        }
    }
    Ok(())
}

// ---------- Weather ----------

#[tauri::command]
pub async fn weather(lat: f64, lon: f64) -> Result<Value, String> {
    // MET Norway asks for at most 4 decimals, an identifying User-Agent
    // (net::http sets it), and no repeat of a request before its Expires.
    let url = format!(
        "https://api.met.no/weatherapi/locationforecast/2.0/complete?lat={lat:.4}&lon={lon:.4}"
    );
    static CACHE: Mutex<Option<Cached>> = Mutex::new(None);
    let prior = CACHE.lock().unwrap().clone().filter(|c| c.url == url);
    if let Some(c) = &prior {
        if Instant::now() < c.fresh_until {
            return Ok(c.body.clone());
        }
    }
    let mut req = crate::net::http().get(&url);
    if let Some(lm) = prior.as_ref().and_then(|c| c.last_modified.clone()) {
        req = req.header(reqwest::header::IF_MODIFIED_SINCE, lm);
    }
    let r = req
        .polite()
        .await
        .map_err(|_| "Couldn't reach the weather service".to_string())?;
    let header = |k: reqwest::header::HeaderName| {
        r.headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(String::from)
    };
    let expires = header(reqwest::header::EXPIRES);
    let last_modified = header(reqwest::header::LAST_MODIFIED);
    let body = if r.status() == reqwest::StatusCode::NOT_MODIFIED {
        prior
            .map(|c| c.body)
            .ok_or("The weather service sent nothing new")?
    } else if r.status().is_success() {
        crate::net::json(r)
            .await
            .map_err(|_| "The weather service sent something Aster couldn't read".to_string())?
    } else if r.status().as_u16() == 429 {
        return Err("The weather service is busy. Aster will try again in a while.".into());
    } else {
        return Err(format!("Weather service answered {}", r.status()));
    };
    // Keep it until the service's Expires time (at least 10 minutes, at most 2 hours).
    let secs = expires
        .and_then(|e| {
            time::OffsetDateTime::parse(&e, &time::format_description::well_known::Rfc2822).ok()
        })
        .map(|t| {
            (t - time::OffsetDateTime::now_utc())
                .whole_seconds()
                .clamp(600, 7200)
        })
        .unwrap_or(1800);
    *CACHE.lock().unwrap() = Some(Cached {
        url,
        fresh_until: Instant::now() + Duration::from_secs(secs as u64),
        last_modified,
        body: body.clone(),
    });
    Ok(body)
}

#[derive(Clone)]
struct Cached {
    url: String,
    fresh_until: Instant,
    last_modified: Option<String>,
    body: Value,
}

#[derive(Serialize)]
pub struct Place {
    name: String,
    lat: f64,
    lon: f64,
}

/// Nominatim (OpenStreetMap's place search) allows one request a second.
async fn nominatim(path: &str, query: &[(&str, &str)]) -> Result<Value, String> {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let wait = {
        let mut last = LAST.lock().unwrap();
        let now = Instant::now();
        let next = last.map_or(now, |t| (t + Duration::from_millis(1100)).max(now));
        *last = Some(next);
        next - now
    };
    tokio::time::sleep(wait).await;
    let url = reqwest::Url::parse_with_params(
        &format!("https://nominatim.openstreetmap.org/{path}"),
        query,
    )
    .map_err(|e| e.to_string())?;
    let r = crate::net::http()
        .get(url)
        .header(reqwest::header::ACCEPT_LANGUAGE, "en")
        .polite()
        .await
        .map_err(|_| "Couldn't reach the place search".to_string())?;
    if !r.status().is_success() {
        return Err(format!("The place search answered {}", r.status()));
    }
    crate::net::json(r)
        .await
        .map_err(|_| "The place search sent something Aster couldn't read".to_string())
}

/// "City, State" (or "City, Country") from a Nominatim result.
fn place_name(r: &Value) -> Option<String> {
    let a = &r["address"];
    let town = [
        "city",
        "town",
        "village",
        "hamlet",
        "municipality",
        "county",
    ]
    .iter()
    .find_map(|k| a[k].as_str())
    .or(r["name"].as_str())
    .filter(|s| !s.is_empty())?;
    let region = a["state"].as_str().or(a["country"].as_str()).unwrap_or("");
    Some(if region.is_empty() || region == town {
        town.to_string()
    } else {
        format!("{town}, {region}")
    })
}

/// A weather warning for your place, while it lasts.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WxAlert {
    /// "Winter Storm Warning"
    event: String,
    /// "Extreme", "Severe", "Moderate", "Minor" or "Unknown".
    severity: String,
    /// When it ends (ISO 8601), if the service says.
    ends: Option<String>,
}

/// Active alerts from the US National Weather Service (api.weather.gov, free,
/// asks only for an identifying User-Agent, which net::http sets). Places
/// outside the United States get none. Kept for 5 minutes.
#[tauri::command]
pub async fn weather_alerts(lat: f64, lon: f64) -> Result<Vec<WxAlert>, String> {
    let url = format!("https://api.weather.gov/alerts/active?point={lat:.4},{lon:.4}");
    static CACHE: Mutex<Option<(String, Instant, Value)>> = Mutex::new(None);
    let hit = CACHE
        .lock()
        .unwrap()
        .as_ref()
        // A place abroad (no answer to keep) is asked about again after 6 hours.
        .filter(|(u, at, v)| {
            *u == url && at.elapsed() < Duration::from_secs(if v.is_null() { 21_600 } else { 300 })
        })
        .map(|(_, _, v)| v.clone());
    let v = match hit {
        Some(v) => v,
        None => {
            let r = crate::net::http()
                .get(&url)
                .header(reqwest::header::ACCEPT, "application/geo+json")
                .polite()
                .await
                .map_err(|_| "Couldn't reach the weather service".to_string())?;
            // Outside the US the service answers 400 or 404: no alerts there.
            // Remember that too, so a place abroad isn't asked about again and again.
            let v = if r.status().is_success() {
                crate::net::json(r).await.map_err(|_| {
                    "The weather service sent something Aster couldn't read".to_string()
                })?
            } else if matches!(r.status().as_u16(), 400 | 404) {
                Value::Null
            } else {
                return Err(format!("The weather service answered {}", r.status()));
            };
            *CACHE.lock().unwrap() = Some((url, Instant::now(), v.clone()));
            v
        }
    };
    let rank = |s: &str| match s {
        "Extreme" => 0,
        "Severe" => 1,
        "Moderate" => 2,
        "Minor" => 3,
        _ => 4,
    };
    let mut out: Vec<WxAlert> = v["features"]
        .as_array()
        .map(|a| a.as_slice())
        .unwrap_or_default()
        .iter()
        .filter_map(|f| {
            let p = &f["properties"];
            if p["status"].as_str() != Some("Actual") {
                return None;
            }
            Some(WxAlert {
                event: p["event"].as_str()?.chars().take(80).collect(),
                severity: p["severity"].as_str().unwrap_or("Unknown").to_string(),
                ends: p["ends"]
                    .as_str()
                    .or(p["expires"].as_str())
                    .map(String::from),
            })
        })
        .collect();
    out.sort_by_key(|a| rank(&a.severity));
    out.truncate(3);
    Ok(out)
}

#[tauri::command]
pub async fn weather_place(query: String) -> Result<Vec<Place>, String> {
    let v = nominatim(
        "search",
        &[
            ("q", query.as_str()),
            ("format", "jsonv2"),
            ("addressdetails", "1"),
            ("featureType", "settlement"),
            ("limit", "5"),
        ],
    )
    .await?;
    let num = |x: &Value| x.as_str().and_then(|s| s.parse::<f64>().ok());
    let mut out: Vec<Place> = Vec::new();
    for r in v.as_array().cloned().unwrap_or_default() {
        let (Some(name), Some(lat), Some(lon)) = (place_name(&r), num(&r["lat"]), num(&r["lon"]))
        else {
            continue;
        };
        if !out.iter().any(|p| p.name == name) {
            out.push(Place { name, lat, lon });
        }
    }
    Ok(out)
}

/// Where you are, from Windows' own location service (Settings > Privacy &
/// security > Location), named with OpenStreetMap. Nothing is sent anywhere
/// but the place search. If location is off, the page asks you to pick a city.
#[tauri::command]
pub async fn weather_locate() -> Result<Place, String> {
    let (lat, lon) = tauri::async_runtime::spawn_blocking(|| {
        use windows::Devices::Geolocation::Geolocator;
        let g = Geolocator::new()?;
        let p = g
            .GetGeopositionAsync()?
            .join()?
            .Coordinate()?
            .Point()?
            .Position()?;
        Ok::<_, windows::core::Error>((p.Latitude, p.Longitude))
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|_| {
        "Aster can't tell where you are. Search a city in Settings, or turn on location in Windows."
            .to_string()
    })?;
    let (la, lo) = (format!("{lat:.4}"), format!("{lon:.4}"));
    let name = nominatim(
        "reverse",
        &[
            ("lat", la.as_str()),
            ("lon", lo.as_str()),
            ("format", "jsonv2"),
            ("zoom", "10"),
        ],
    )
    .await
    .ok()
    .and_then(|v| place_name(&v))
    .unwrap_or_else(|| "Your area".into());
    Ok(Place { name, lat, lon })
}

// ---------- Finding programs to add ----------

#[derive(Serialize, Clone)]
pub struct AppEntry {
    name: String,
    /// What opening it runs: a shortcut, a program or a steam:// link.
    path: String,
    /// File whose icon stands for it (empty: none found).
    icon: String,
    /// "Steam" or "Start menu"
    source: &'static str,
}

/// Programs in the Start menu and games in your Steam libraries.
#[tauri::command]
pub async fn app_list(app: tauri::AppHandle) -> Vec<AppEntry> {
    use tauri::Manager;
    let list = tauri::async_runtime::spawn_blocking(|| {
        let mut out: Vec<AppEntry> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for e in steam_games().into_iter().chain(start_menu()) {
            if seen.insert(e.name.to_lowercase()) {
                out.push(e);
            }
        }
        out.sort_by_key(|e| e.name.to_lowercase());
        out
    })
    .await
    .unwrap_or_default();
    // What was found here may be pinned to quick launch.
    crate::pins::remember_found(
        &app.state::<crate::pins::Pins>(),
        list.iter().map(|e| e.path.as_str()),
    );
    list
}

const NOT_APPS: &[&str] = &[
    "uninstall",
    "readme",
    "read me",
    "help",
    "website",
    "web site",
    "documentation",
    "manual",
    "release notes",
    "license",
    "licence",
    "changelog",
    "what's new",
    "support",
    "faq",
    "visit ",
    "on the web",
    // Windows plumbing that lands in the Start menu
    "administrative tools",
    "application verifier",
    "windows kits",
    "debuggable package manager",
    "windows app cert kit",
    "windows software development kit",
    "tools for desktop apps",
    "tools for uwp apps",
    "sample desktop apps",
    "sample uwp apps",
    "native tools command prompt",
    "cross tools command prompt",
    "install additional tools",
    "odbc data sources",
    "iscsi initiator",
    "component services",
    "recoverydrive",
    "dfrgui",
    // shortcuts that sit beside a program rather than being one
    "reference",
    "revision history",
    "example scripts",
    "reset preferences",
    "(safe mode)",
    "what is new",
];
/// This app's own shortcut. Matched whole, so other apps with "Aster" in their name still show.
const SELF_NAME: &str = "aster";

fn start_menu() -> Vec<AppEntry> {
    let mut roots = Vec::new();
    if let Ok(p) = std::env::var("ProgramData") {
        roots.push(std::path::PathBuf::from(p).join(r"Microsoft\Windows\Start Menu\Programs"));
    }
    if let Ok(p) = std::env::var("APPDATA") {
        roots.push(std::path::PathBuf::from(p).join(r"Microsoft\Windows\Start Menu\Programs"));
    }
    let mut out = Vec::new();
    let mut stack = roots;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                stack.push(p);
                continue;
            }
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if ext != "lnk" && ext != "url" {
                continue;
            }
            let name = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let lower = name.to_lowercase();
            if name.is_empty() || lower == SELF_NAME || NOT_APPS.iter().any(|w| lower.contains(w)) {
                continue;
            }
            let path = p.to_string_lossy().to_string();
            out.push(AppEntry {
                name,
                icon: path.clone(),
                path,
                source: "Start menu",
            });
        }
    }
    out
}

fn steam_games() -> Vec<AppEntry> {
    crate::games::steam_library()
        .into_iter()
        .map(|g| AppEntry {
            name: g.name,
            path: g.path,
            icon: g.icon,
            source: "Steam",
        })
        .collect()
}

/// The game's own program: the biggest .exe in its folder (or one folder down).
pub(crate) fn main_exe(dir: &std::path::Path) -> Option<String> {
    let mut best: Option<(u64, std::path::PathBuf)> = None;
    let consider = |best: &mut Option<(u64, std::path::PathBuf)>, p: std::path::PathBuf| {
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_lowercase();
        if !name.ends_with(".exe")
            || name.starts_with("unins")
            || crate::sys::game::NOT_GAME_EXES
                .iter()
                .any(|x| name.starts_with(x))
        {
            return;
        }
        let size = p.metadata().map(|m| m.len()).unwrap_or(0);
        if best.as_ref().is_none_or(|(s, _)| size > *s) {
            *best = Some((size, p));
        }
    };
    let mut subdirs = Vec::new();
    for e in std::fs::read_dir(dir).ok()?.flatten() {
        let p = e.path();
        if p.is_dir() {
            subdirs.push(p)
        } else {
            consider(&mut best, p)
        }
    }
    if best.is_none() {
        for d in subdirs {
            if let Ok(rd) = std::fs::read_dir(d) {
                for e in rd.flatten() {
                    if e.path().is_file() {
                        consider(&mut best, e.path());
                    }
                }
            }
        }
    }
    best.map(|(_, p)| p.to_string_lossy().to_string())
}
