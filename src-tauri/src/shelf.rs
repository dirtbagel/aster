//! The Shelf (2.1): files you mean to use soon. It holds on to where they are, never to the files
//! themselves: nothing is copied, moved or deleted here.
//!
//! - In: files dropped on the page. A web page may not see where a dropped file lives, so it hands
//!   the drop itself to WebView2, which tells `listen` the paths. (Tauri's own file drop would stop
//!   the page's dragging, so it stays off.)
//! - Out: `shelf_drag` starts an ordinary Windows drag, so any app that takes a file takes it.
//! - Latest downloads: the five newest files in Downloads, read when the page asks.
//!
//! The page can only open, drag or picture what is on the shelf or in that list.

use crate::apps::{read_bitmap, shell_open, Icon};
use serde::Serialize;
use std::fs;
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2,
};
use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
use windows::core::{HSTRING, PWSTR};
use windows::Win32::Foundation::SIZE;
use windows::Win32::Graphics::Gdi::DeleteObject;
use windows::Win32::System::Com::{
    CoInitializeEx, CoUninitialize, IDataObject, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::Ole::{
    IDropSource, OleInitialize, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_NONE,
};
use windows::Win32::UI::Shell::{
    BHID_DataObject, IShellItem, IShellItemImageFactory, SHCreateItemFromParsingName, SHDoDragDrop,
    SIIGBF_BIGGERSIZEOK, SIIGBF_THUMBNAILONLY,
};
use windows_core::Interface;

const ROOM: usize = 12;
const LATEST: usize = 5;
/// Counting a folder stops here; the page then says "999+".
const COUNT_TO: usize = 1000;

#[derive(Serialize, Default)]
pub struct Item {
    path: String,
    name: String,
    /// "PNG", "FOLDER"; empty when the name has no ending
    kind: String,
    folder: bool,
    /// Not there any more, or its drive isn't
    missing: bool,
    size: u64,
    /// What a folder holds
    count: usize,
    /// When it arrived, in ms (downloads)
    at: u64,
}

#[derive(Serialize, Clone)]
struct Dropped {
    added: usize,
    /// How many didn't fit
    left: usize,
    /// How many have no place on this PC, such as a picture dragged out of a web page
    nowhere: usize,
}

static SHELF: Mutex<Option<Vec<String>>> = Mutex::new(None);
static DOWNLOADS: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("shelf.json"))
}

/// The paths on the shelf, read from the file the first time they're wanted.
fn shelf(app: &AppHandle) -> MutexGuard<'static, Option<Vec<String>>> {
    let mut s = SHELF.lock().unwrap_or_else(|e| e.into_inner());
    s.get_or_insert_with(|| {
        file(app)
            .and_then(|f| fs::read(f).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    });
    s
}

fn paths(app: &AppHandle) -> Vec<String> {
    shelf(app).clone().unwrap_or_default()
}

/// Changes the shelf and saves it. What `change` returns is handed back.
fn edit<T>(app: &AppHandle, change: impl FnOnce(&mut Vec<String>) -> T) -> Result<T, String> {
    let mut held = shelf(app);
    let list = held.get_or_insert_with(Vec::new);
    let out = change(list);
    let f = file(app).ok_or("No folder to save the shelf in")?;
    if let Some(dir) = f.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec(list).map_err(|e| e.to_string())?;
    // Written beside it, then swapped in, so a crash can't leave half a file.
    let new = f.with_extension("json.new");
    fs::write(&new, json)
        .and_then(|()| fs::rename(&new, &f))
        .map_err(|e| e.to_string())?;
    Ok(out)
}

/// Puts `new` on the shelf until it is full. A file already there stays where it is.
fn put(list: &mut Vec<String>, new: Vec<String>) -> Dropped {
    let (mut added, mut left, mut nowhere) = (0, 0, 0);
    for p in new {
        if p.is_empty() {
            nowhere += 1;
        } else if list.iter().any(|h| h.eq_ignore_ascii_case(&p)) {
            // It stays where it is.
        } else if list.len() < ROOM {
            list.push(p);
            added += 1;
        } else {
            left += 1;
        }
    }
    Dropped {
        added,
        left,
        nowhere,
    }
}

fn describe(path: &str) -> Item {
    let p = Path::new(path);
    let mut item = Item {
        path: path.into(),
        // A whole drive has no name of its own.
        name: p
            .file_name()
            .map_or_else(|| path.into(), |n| n.to_string_lossy().into_owned()),
        ..Item::default()
    };
    match fs::metadata(p) {
        Ok(m) if m.is_dir() => {
            item.folder = true;
            item.kind = "FOLDER".into();
            item.count = fs::read_dir(p).map_or(0, |d| d.take(COUNT_TO).count());
        }
        Ok(m) => item.size = m.len(),
        Err(_) => item.missing = true,
    }
    if !item.folder {
        item.kind = p
            .extension()
            .map(|e| e.to_string_lossy().to_uppercase())
            .unwrap_or_default();
    }
    item
}

fn is_known(app: &AppHandle, path: &str) -> Result<(), String> {
    let downloads = DOWNLOADS.lock().unwrap_or_else(|e| e.into_inner());
    if downloads.iter().any(|p| p == path) || paths(app).iter().any(|p| p == path) {
        Ok(())
    } else {
        Err("That isn't on the shelf".into())
    }
}

#[tauri::command(async)]
pub fn shelf_get(app: AppHandle) -> Vec<Item> {
    paths(&app).iter().map(|p| describe(p)).collect()
}

/// Adds one of the latest downloads.
#[tauri::command(async)]
pub fn shelf_add(app: AppHandle, path: String) -> Result<(), String> {
    is_known(&app, &path)?;
    match edit(&app, |list| put(list, vec![path]))?.left {
        0 => Ok(()),
        _ => Err("The shelf is full".into()),
    }
}

/// Takes one file off the shelf, or everything.
#[tauri::command(async)]
pub fn shelf_remove(app: AppHandle, path: Option<String>) -> Result<(), String> {
    edit(&app, |list| match path {
        Some(p) => list.retain(|h| *h != p),
        None => list.clear(),
    })
}

#[tauri::command(async)]
pub fn shelf_open(app: AppHandle, path: String) -> Result<(), String> {
    is_known(&app, &path)?;
    shell_open(path.as_ref())
}

// ---------- Latest downloads ----------
/// Downloads still on their way, and what Windows keeps out of sight.
fn finished(name: &str, attributes: u32) -> bool {
    const HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
    let ending = name.rsplit('.').next().unwrap_or("").to_lowercase();
    attributes & HIDDEN_OR_SYSTEM == 0
        && !matches!(
            ending.as_str(),
            "crdownload" | "part" | "partial" | "download" | "tmp" | "opdownload"
        )
}

fn downloads_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().download_dir().map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn shelf_downloads(app: AppHandle) -> Result<Vec<Item>, String> {
    let mut found: Vec<(u64, PathBuf)> = fs::read_dir(downloads_dir(&app)?)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            if !m.is_file() || !finished(&e.file_name().to_string_lossy(), m.file_attributes()) {
                return None;
            }
            // Some programs keep the date a file had where it came from, so the later of the two.
            let at = [m.created(), m.modified()]
                .into_iter()
                .flatten()
                .filter_map(|t| t.duration_since(UNIX_EPOCH).ok())
                .max()?;
            Some((at.as_millis() as u64, e.path()))
        })
        .collect();
    found.sort_unstable_by(|a, b| b.cmp(a));
    found.truncate(LATEST);
    let items: Vec<Item> = found
        .into_iter()
        .map(|(at, p)| Item {
            at,
            ..describe(&p.to_string_lossy())
        })
        .collect();
    *DOWNLOADS.lock().unwrap_or_else(|e| e.into_inner()) =
        items.iter().map(|i| i.path.clone()).collect();
    Ok(items)
}

#[tauri::command(async)]
pub fn shelf_downloads_open(app: AppHandle) -> Result<(), String> {
    shell_open(downloads_dir(&app)?.as_os_str())
}

// ---------- Pictures ----------
/// The small picture File Explorer shows for a photo, video or document, where it has one.
#[tauri::command(async)]
pub fn shelf_picture(app: AppHandle, path: String) -> Result<Icon, String> {
    is_known(&app, &path)?;
    unsafe {
        let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let picture = || {
            let item: IShellItemImageFactory =
                SHCreateItemFromParsingName(&HSTRING::from(path.as_str()), None)?;
            item.GetImage(
                SIZE { cx: 176, cy: 176 },
                SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK,
            )
        };
        let out = picture()
            .map_err(|e: windows_core::Error| e.to_string())
            .and_then(|bmp| {
                let icon = read_bitmap(bmp);
                let _ = DeleteObject(bmp.into());
                icon
            });
        if com {
            CoUninitialize();
        }
        out
    }
}

// ---------- Out ----------
/// Drags a file out of Aster. Called while the mouse button is held; answers when it is let go,
/// with whether an app took the file. Only copying and linking are offered, so whatever the file
/// is dropped on can't move it from its place.
#[tauri::command]
pub async fn shelf_drag(window: WebviewWindow, path: String) -> Result<bool, String> {
    is_known(window.app_handle(), &path)?;
    if !Path::new(&path).exists() {
        return Err("That file has moved or been deleted".into());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let w = window.clone();
    // Windows wants the drag on the thread the window lives on.
    window
        .run_on_main_thread(move || {
            let hwnd = w.hwnd().ok();
            let _ = tx.send(unsafe { drag(hwnd, &path) }.map_err(|e| e.to_string()));
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?
}

unsafe fn drag(
    hwnd: Option<windows::Win32::Foundation::HWND>,
    path: &str,
) -> windows_core::Result<bool> {
    let _ = OleInitialize(None); // already done on this thread, most likely: that is no error
    let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None)?;
    let data: IDataObject = item.BindToHandler(None, &BHID_DataObject)?;
    // With no source of its own, Windows supplies one, with the usual picture under the pointer.
    let done = SHDoDragDrop(
        hwnd,
        &data,
        None::<&IDropSource>,
        DROPEFFECT_COPY | DROPEFFECT_LINK,
    )?;
    Ok(done != DROPEFFECT_NONE)
}

// ---------- In ----------
/// Hears drops: the page posts the dropped files to WebView2, and here their paths come out.
pub fn listen(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    let _ = window.with_webview(move |wv| unsafe {
        let Ok(core) = wv.controller().CoreWebView2() else {
            return;
        };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            // Tauri's own messages carry no files and end here.
            let Some(files) = args
                .and_then(|a| a.cast::<ICoreWebView2WebMessageReceivedEventArgs2>().ok())
                .and_then(|a| a.AdditionalObjects().ok())
            else {
                return Ok(());
            };
            let mut n = 0;
            files.Count(&mut n)?;
            let mut dropped = Vec::new();
            for i in 0..n {
                if let Ok(f) = files
                    .GetValueAtIndex(i)
                    .and_then(|f| f.cast::<ICoreWebView2File>())
                {
                    let mut path = PWSTR::null();
                    f.Path(&mut path)?;
                    dropped.push(take_pwstr(path));
                }
            }
            if !dropped.is_empty() {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    match edit(&app, |list| put(list, dropped)) {
                        Ok(d) => drop(app.emit_to("main", "shelf", d)),
                        Err(e) => eprintln!("shelf: {e}"),
                    }
                });
            }
            Ok(())
        }));
        let mut token = 0;
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fills_up_and_never_holds_a_file_twice() {
        let mut list = vec!["C:\\a.png".to_string()];
        let d = put(&mut list, vec!["c:\\A.PNG".into(), "C:\\b.png".into()]);
        assert_eq!((d.added, d.left, list.len()), (1, 0, 2));
        let d = put(&mut list, (0..20).map(|i| format!("C:\\{i}")).collect());
        assert_eq!((d.added, d.left, list.len()), (10, 10, ROOM));
        assert_eq!(put(&mut list, vec![String::new()]).nowhere, 1);
    }

    #[test]
    fn unfinished_downloads_stay_out() {
        assert!(finished("song.mp3", 0x20));
        assert!(!finished("song.mp3.crdownload", 0x20));
        assert!(!finished("desktop.ini", 0x26));
    }

    #[test]
    fn a_file_that_went_is_still_described() {
        let i = describe("C:\\nowhere\\Set list.pdf");
        assert!(i.missing && !i.folder);
        assert_eq!((i.name.as_str(), i.kind.as_str()), ("Set list.pdf", "PDF"));
    }
}
