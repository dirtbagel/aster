//! Whether anyone can see the player. Not while the session is locked, the screen saver
//! runs, the displays are asleep, or the player is minimised, hidden behind the dashboard or
//! covered completely by another window. The page stops everything it draws while unseen, so
//! nothing is drawn for nobody.
//! Anything uncertain counts as seen.
//!
//! It also keeps pinned windows on top (the pin, Settings › General › Keep on top, and the
//! dashboard's Keep on top): see `window_pin`.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use windows::core::GUID;
use windows::Win32::Foundation::{HANDLE, HWND, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
};
use windows::Win32::System::Power::{
    PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, POWERBROADCAST_SETTING,
};
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, OpenInputDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_SWITCHDESKTOP,
};
use windows::Win32::System::SystemServices::GUID_CONSOLE_DISPLAY_STATE;
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindow, GetWindowLongW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
    SetWindowPos, SystemParametersInfoW, DEVICE_NOTIFY_CALLBACK, GWL_EXSTYLE, GW_HWNDPREV,
    HWND_NOTOPMOST, HWND_TOPMOST, SPI_GETSCREENSAVERRUNNING, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_EX_LAYERED, WS_EX_NOREDIRECTIONBITMAP,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
};

static DISPLAY_ON: AtomicBool = AtomicBool::new(true);
/// The player or the dashboard can be seen. Background loops slow down when neither can.
pub static SEEN: AtomicBool = AtomicBool::new(true);
const PBT_POWERSETTINGCHANGE: u32 = 0x8013;

/// Windows calls this when the displays turn off, dim or come back.
unsafe extern "system" fn display_changed(
    _ctx: *const c_void,
    kind: u32,
    setting: *const c_void,
) -> u32 {
    if kind == PBT_POWERSETTINGCHANGE && !setting.is_null() {
        let s = &*(setting as *const POWERBROADCAST_SETTING);
        if s.PowerSetting == GUID_CONSOLE_DISPLAY_STATE && s.DataLength >= 1 {
            // 0 off, 1 on, 2 dimmed (still visible)
            DISPLAY_ON.store(s.Data[0] != 0, Ordering::Relaxed);
        }
    }
    0
}

// ---------- Keep on top ----------

/// Windows that should stay on top, by handle.
static PINNED: Mutex<Vec<isize>> = Mutex::new(Vec::new());

/// Keep the calling window above other windows, or stop. Returns whether Windows took it.
///
/// Tauri's own switch only talks to Windows when Tauri thinks the setting changed, and
/// asks without waiting. If "on top" was lost some other way (another program, or a
/// full-screen app, can take it away), Tauri still believed it was on, so the pin lit up
/// and nothing happened. This tells Windows directly, checks that it stuck, and the
/// loop below puts it back whenever it slips while the window is pinned.
#[tauri::command]
pub fn window_pin(window: tauri::WebviewWindow, on: bool) -> Result<bool, String> {
    let _ = window.set_always_on_top(on); // keeps Tauri's own record in step
    let id = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    if let Ok(mut p) = PINNED.lock() {
        p.retain(|w| *w != id);
        if on {
            p.push(id);
        }
    }
    Ok(set_top(HWND(id as *mut c_void), on))
}

fn is_top(w: HWND) -> bool {
    (unsafe { GetWindowLongW(w, GWL_EXSTYLE) } as u32) & WS_EX_TOPMOST.0 != 0
}

fn set_top(w: HWND, on: bool) -> bool {
    unsafe {
        let _ = SetWindowPos(
            w,
            Some(if on { HWND_TOPMOST } else { HWND_NOTOPMOST }),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
    is_top(w) == on
}

/// Put pinned windows back on top if they slipped. Not while a full-screen game or
/// app runs, so Aster never jumps in front of one; it catches up once it's closed.
fn keep_pinned() {
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    let Ok(mut p) = PINNED.lock() else { return };
    p.retain(|&id| unsafe { IsWindow(Some(HWND(id as *mut c_void))) }.as_bool());
    let slipped: Vec<HWND> = p
        .iter()
        .map(|&id| HWND(id as *mut c_void))
        .filter(|&w| unsafe { IsWindowVisible(w) }.as_bool() && !is_top(w))
        .collect();
    drop(p);
    if slipped.is_empty() {
        return;
    }
    if let Ok(state) = unsafe { SHQueryUserNotificationState() } {
        if state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_BUSY {
            return;
        }
    }
    for w in slipped {
        set_top(w, true);
    }
}

// ---------- Seen ----------

pub fn spawn(app: AppHandle, hwnd: isize) {
    std::thread::spawn(move || {
        unsafe {
            // Leaked on purpose: Windows keeps the pointer for the life of the app.
            let params: &'static mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS =
                Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
                    Callback: Some(display_changed),
                    Context: std::ptr::null_mut(),
                }));
            let mut handle: *mut c_void = std::ptr::null_mut();
            let guid: GUID = GUID_CONSOLE_DISPLAY_STATE;
            let _ = PowerSettingRegisterNotification(
                &guid,
                DEVICE_NOTIFY_CALLBACK,
                HANDLE(params as *mut _ as *mut c_void),
                &mut handle,
            );
        }
        let me = HWND(hwnd as *mut c_void);
        let mut last = true;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            keep_pinned();
            let awake = DISPLAY_ON.load(Ordering::Relaxed) && !locked() && !screensaver();
            // Minimised, or hidden while the dashboard is open, counts as not seen.
            let seen = awake
                && unsafe { IsWindowVisible(me).as_bool() && !IsIconic(me).as_bool() }
                && !covered(me);
            // The dashboard shows the song and the volume too, so it keeps those up to date.
            let dash = awake && app.get_webview_window("dash").is_some();
            SEEN.store(seen || dash, Ordering::Relaxed);
            if seen != last {
                last = seen;
                let _ = app.emit("seen", seen);
            }
        }
    });
}

/// The lock screen (or another secure desktop) has the input.
fn locked() -> bool {
    unsafe {
        match OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_SWITCHDESKTOP) {
            Ok(d) => {
                let _ = CloseDesktop(d);
                false
            }
            Err(_) => true,
        }
    }
}

fn screensaver() -> bool {
    let mut on = windows::core::BOOL(0);
    unsafe {
        SystemParametersInfoW(
            SPI_GETSCREENSAVERRUNNING,
            0,
            Some(&mut on as *mut _ as *mut c_void),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_ok()
            && on.as_bool()
    }
}

fn bounds(w: HWND) -> Option<RECT> {
    let mut r = RECT::default();
    unsafe {
        DwmGetWindowAttribute(
            w,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut r as *mut _ as *mut c_void,
            std::mem::size_of::<RECT>() as u32,
        )
    }
    .ok()
    .map(|_| r)
}

/// An ordinary window above the player hides all of it. Overlays, see-through and
/// tool windows never count, so a game overlay or a tray popup can't pause anything.
fn covered(me: HWND) -> bool {
    unsafe {
        let Some(mine) = bounds(me) else { return false };
        let mut my_pid = 0u32;
        GetWindowThreadProcessId(me, Some(&mut my_pid));
        let skip =
            (WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOREDIRECTIONBITMAP).0;
        let mut w = me;
        for _ in 0..1000 {
            w = match GetWindow(w, GW_HWNDPREV) {
                Ok(w) if !w.is_invalid() => w,
                _ => return false,
            };
            if !IsWindowVisible(w).as_bool() || IsIconic(w).as_bool() {
                continue;
            }
            if (GetWindowLongW(w, GWL_EXSTYLE) as u32) & skip != 0 {
                continue;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(w, Some(&mut pid));
            if pid == my_pid {
                continue;
            }
            let mut cloaked = 0u32;
            let _ =
                DwmGetWindowAttribute(w, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut c_void, 4);
            if cloaked != 0 {
                continue;
            }
            if let Some(r) = bounds(w) {
                if r.left <= mine.left
                    && r.top <= mine.top
                    && r.right >= mine.right
                    && r.bottom >= mine.bottom
                {
                    return true;
                }
            }
        }
        false
    }
}
