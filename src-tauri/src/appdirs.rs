//! Where Aster keeps its files: %APPDATA%\Aster-player (settings files, Spotify sign-in,
//! paired controllers, plugins, window position) and %LOCALAPPDATA%\Aster-player (the
//! window's own storage, which holds the Settings switches, notes and history).
//!
//! Before 1.5.2 both folders were named after the app's internal id,
//! "com.ambientplayer.app". The first time a newer Aster starts, it moves each old folder
//! to its new name before any window opens, so nothing is lost. A move is a rename on the
//! same drive, so it's instant. If the old folder can't be moved yet (a file still held
//! open for a moment after an update), Aster tries again for a few seconds, then copies it
//! instead; if even that fails it keeps using the old folder this time and tries again at
//! the next start. Test builds (Aster Sunrise) keep their own folders, untouched.

use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::utils::config::{AppDirectoriesOverride, AppDirectoryOverrides};

/// The folder name, in both %APPDATA% and %LOCALAPPDATA%.
const NEW_NAME: &str = "Aster-player";
/// The everyday Aster's old folder name (its internal id).
const OLD_NAME: &str = "com.ambientplayer.app";
/// Left in a new folder when its old one was copied rather than moved and still needs removing.
const LEFT_BEHIND: &str = ".old-folder-left";

/// Moves the old folders over if needed and points Aster at the new ones.
/// Only for the everyday Aster (`identifier` is its id); call before the app is built.
pub fn setup(config: &mut tauri::Config, main_id: &str) {
    if config.identifier != main_id {
        return;
    }
    let roaming = base("APPDATA").and_then(|b| settle(&b));
    let local = base("LOCALAPPDATA").and_then(|b| settle(&b));
    if roaming.is_none() && local.is_none() {
        return;
    }
    config.app.app_directories_override =
        Some(AppDirectoriesOverride::Directories(AppDirectoryOverrides {
            config: roaming.clone(),
            data: roaming,
            // The window's storage, and anything cached, live in the local folder as before.
            cache: local.clone(),
            log: local.as_ref().map(|l| l.join("logs")),
            local_data: local,
        }));
}

fn base(var: &str) -> Option<PathBuf> {
    std::env::var_os(var)
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
}

/// The new folder under `base` once it's ready to use, or None to stay on the old one this time.
fn settle(base: &Path) -> Option<PathBuf> {
    let old = base.join(OLD_NAME);
    let new = base.join(NEW_NAME);
    if new.exists() {
        // A copy made earlier: the old folder can go now that nothing holds it.
        if new.join(LEFT_BEHIND).exists()
            && (!old.exists() || std::fs::remove_dir_all(&old).is_ok())
        {
            let _ = std::fs::remove_file(new.join(LEFT_BEHIND));
        }
        return Some(new);
    }
    if !old.exists() {
        // A fresh install: start in the new folder.
        return Some(new);
    }
    // Moving is instant and keeps everything exactly as it was. Files from the version
    // that was just replaced can stay open for a moment, so try for about five seconds.
    for _ in 0..20 {
        if std::fs::rename(&old, &new).is_ok() {
            return Some(new);
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    // Still held: copy into a temporary folder, then give it the new name in one step,
    // so a half-finished copy is never taken for the real thing.
    let tmp = base.join(format!("{NEW_NAME}.moving"));
    let _ = std::fs::remove_dir_all(&tmp);
    if copy_dir(&old, &tmp).is_ok() && std::fs::rename(&tmp, &new).is_ok() {
        if std::fs::remove_dir_all(&old).is_err() {
            let _ = std::fs::write(new.join(LEFT_BEHIND), b"1");
        }
        return Some(new);
    }
    let _ = std::fs::remove_dir_all(&tmp);
    None
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let dest = to.join(entry.file_name());
        if kind.is_dir() {
            copy_dir(&entry.path(), &dest)?;
        } else if kind.is_file() {
            // The browser's lock files are held open by design and mean nothing once copied.
            if let Err(e) = std::fs::copy(entry.path(), &dest) {
                if entry.file_name() != "LOCK" && entry.file_name() != "lockfile" {
                    return Err(e);
                }
            }
        }
    }
    Ok(())
}
