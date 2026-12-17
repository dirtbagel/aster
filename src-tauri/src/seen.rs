//! Whether anyone can see the player. Not while the session is locked, the screen saver
//! runs, the displays are asleep, or another window covers the player completely. The page
//! stops the visualizer and the PC stats while unseen, so nothing is drawn for nobody.
//! Anything uncertain counts as seen.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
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
    GetWindow, GetWindowLongW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    SystemParametersInfoW, DEVICE_NOTIFY_CALLBACK, GWL_EXSTYLE, GW_HWNDPREV,
    SPI_GETSCREENSAVERRUNNING, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_EX_LAYERED,
    WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
};

static DISPLAY_ON: AtomicBool = AtomicBool::new(true);
/// The player can be seen (and isn't minimised). Background loops slow down when it can't.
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
            // Minimised counts as not seen, for the page as well as for the Rust pollers.
            let seen = DISPLAY_ON.load(Ordering::Relaxed)
                && !locked()
                && !screensaver()
                && !covered(me)
                && !unsafe { IsIconic(me) }.as_bool();
            SEEN.store(seen, Ordering::Relaxed);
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
        if IsIconic(me).as_bool() {
            return false; // minimised: the page already knows it's hidden
        }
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
