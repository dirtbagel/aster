//! Settings › About › Back up and share: saves a settings code to a small
//! .aster-settings file and reads one back. The page picks the file with the
//! usual Save and Open boxes; this only writes and reads that one kind of file,
//! and only small ones, so it can't be used to touch anything else on the PC.

use std::path::Path;

/// The biggest settings file Aster writes or reads. Real codes are a few
/// kilobytes at most, so anything bigger isn't one of ours.
const MAX_BYTES: u64 = 64 * 1024;

/// Checks the path names a .aster-settings file.
fn check_path(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    let ok = p
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("aster-settings"));
    if ok {
        Ok(p)
    } else {
        Err("Aster can only use .aster-settings files here.".into())
    }
}

/// Writes a settings code to a .aster-settings file the person chose.
#[tauri::command]
pub fn settings_file_save(path: String, text: String) -> Result<(), String> {
    let p = check_path(&path)?;
    if text.len() as u64 > MAX_BYTES {
        return Err("Those settings are too big to save.".into());
    }
    std::fs::write(p, text).map_err(|e| format!("The file couldn't be saved: {e}"))
}

/// Reads the settings code from a .aster-settings file the person chose.
#[tauri::command]
pub fn settings_file_load(path: String) -> Result<String, String> {
    let p = check_path(&path)?;
    let size = std::fs::metadata(p)
        .map_err(|e| format!("The file couldn't be opened: {e}"))?
        .len();
    if size > MAX_BYTES {
        return Err("That file is too big to be an Aster settings file.".into());
    }
    std::fs::read_to_string(p).map_err(|_| "That file isn't an Aster settings file.".into())
}
