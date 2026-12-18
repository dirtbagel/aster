// Clipboard history (Notes › Clipboard): text you copy is sent to the page,
// which keeps the last few items in memory only (never written to disk).
// Cheap by design: one counter read a second, and the clipboard is only
// opened when that counter says something new was copied.
// Copies that apps mark as private (password managers set these formats so
// Windows' own clipboard history skips them) are skipped here too.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use windows::core::w;
use windows::Win32::Foundation::HGLOBAL;
use windows::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, GetClipboardSequenceNumber, IsClipboardFormatAvailable,
    OpenClipboard, RegisterClipboardFormatW,
};
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

static ON: AtomicBool = AtomicBool::new(false);
const CF_UNICODETEXT: u32 = 13;
const MAX_CHARS: usize = 4000;

/// The page turns watching on or off (Settings › Extras › Clipboard history).
#[tauri::command]
pub fn clip_watch(on: bool) {
    ON.store(on, Ordering::Relaxed);
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last = unsafe { GetClipboardSequenceNumber() };
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let seq = unsafe { GetClipboardSequenceNumber() };
            if seq == last {
                continue;
            }
            last = seq;
            if !ON.load(Ordering::Relaxed) {
                continue;
            }
            if let Some(t) = read_text() {
                let _ = app.emit("clip", t);
            }
        }
    });
}

fn read_text() -> Option<String> {
    unsafe {
        let private = [
            RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")),
            RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory")),
            RegisterClipboardFormatW(w!("Clipboard Viewer Ignore")),
        ];
        if private
            .iter()
            .any(|&f| f != 0 && IsClipboardFormatAvailable(f).is_ok())
        {
            return None;
        }
        IsClipboardFormatAvailable(CF_UNICODETEXT).ok()?;
        // The app that just copied may still hold the clipboard for a moment.
        let mut open = false;
        for _ in 0..5 {
            if OpenClipboard(None).is_ok() {
                open = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        if !open {
            return None;
        }
        let text = (|| {
            let h = GetClipboardData(CF_UNICODETEXT).ok()?;
            let g = HGLOBAL(h.0);
            let p = GlobalLock(g) as *const u16;
            if p.is_null() {
                return None;
            }
            let cap = GlobalSize(g) / 2;
            let s = std::slice::from_raw_parts(p, cap);
            let len = s.iter().position(|&c| c == 0).unwrap_or(cap);
            let t = String::from_utf16_lossy(&s[..len]);
            let _ = GlobalUnlock(g);
            Some(t)
        })();
        let _ = CloseClipboard();
        let t = text?;
        if t.trim().is_empty() {
            return None;
        }
        Some(t.chars().take(MAX_CHARS).collect())
    }
}
