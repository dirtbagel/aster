//! The PC sensors add-on's setup: is it there, and add or remove it.

use super::RECHECK;
use serde::Serialize;
use std::sync::atomic::Ordering;
use tauri::AppHandle;
use windows::core::PCWSTR;
use windows::Win32::Foundation::CloseHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SensorsInfo {
    /// The add-on is set up: PawnIO and Aster's sensor helper are both installed.
    installed: bool,
    /// PawnIO is installed (maybe by another app, or before the helper existed).
    pawnio: bool,
    /// The add-on's setup (the helper, which downloads PawnIO) came with Aster.
    bundled: bool,
}

fn bundled(app: &AppHandle, file: &str) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    let p = app
        .path()
        .resolve(file, tauri::path::BaseDirectory::Resource)
        .ok()?;
    p.exists().then_some(p)
}
fn bundled_helper(app: &AppHandle) -> Option<std::path::PathBuf> {
    bundled(app, "aster-sensors.exe")
}

#[tauri::command]
pub fn sensors_info(app: AppHandle) -> SensorsInfo {
    let pawnio = crate::sensors::pawnio_dir().is_some();
    SensorsInfo {
        installed: pawnio && crate::sensors::helper_installed(),
        pawnio,
        bundled: bundled_helper(&app).is_some(),
    }
}

/// Run a program as administrator (Windows asks first) and wait for it.
fn run_elevated(exe: &std::path::Path, args: &str) -> Result<(), String> {
    use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let w = |s: &str| {
        s.encode_utf16()
            .chain(std::iter::once(0))
            .collect::<Vec<u16>>()
    };
    let (verb, file, params) = (w("runas"), w(&exe.to_string_lossy()), w(args));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb.as_ptr()),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(params.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    unsafe {
        ShellExecuteExW(&mut info)
            .map_err(|_| "Windows didn't start it (or you said no)".to_string())?;
        if info.hProcess.is_invalid() {
            return Ok(());
        }
        WaitForSingleObject(info.hProcess, INFINITE);
        let mut code = 0u32;
        let _ = GetExitCodeProcess(info.hProcess, &mut code);
        let _ = CloseHandle(info.hProcess);
        // 3010: done, after a restart
        if code != 0 && code != 3010 {
            // The helper's own codes (helper/src/main.rs)
            let why = match code {
                2 => "PawnIO's setup didn't finish",
                3 | 5 | 6 => "Windows didn't let it set up the sensor service",
                4 => "it couldn't copy the sensor helper to Program Files",
                7 => "PawnIO couldn't be downloaded. Check your connection and try again",
                8 => "the PawnIO download wasn't the file Aster knows, so it wasn't run",
                _ => "it stopped",
            };
            return Err(format!("The add-on's setup stopped: {why} (code {code})"));
        }
    }
    Ok(())
}

/// Add (or update) or remove the PC sensors add-on: PawnIO and Aster's sensor
/// helper, in one step through the helper (helper/src/main.rs), which downloads
/// and checks PawnIO if it isn't there. Windows asks for permission first. Removing takes PawnIO away too.
#[tauri::command]
pub async fn sensors_addon(app: AppHandle, add: bool) -> Result<(), String> {
    let r = tauri::async_runtime::spawn_blocking(move || {
        let helper =
            bundled_helper(&app).ok_or("This copy of Aster came without the add-on's setup")?;
        run_elevated(&helper, if add { "--setup" } else { "--remove --pawnio" })
    })
    .await
    .map_err(|e| e.to_string())?;
    RECHECK.store(true, Ordering::Relaxed);
    r
}
