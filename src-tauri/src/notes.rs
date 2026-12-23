//! Notes left Aster in 2.1. The page hands over what was written there once, and each note becomes
//! a text file in Documents › Aster notes. Nothing already in that folder is ever replaced.

use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

#[derive(Deserialize)]
pub struct Note {
    name: String,
    text: String,
}

#[derive(Serialize)]
pub struct Saved {
    folder: String,
    count: usize,
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .document_dir()
        .map(|d| d.join("Aster notes"))
        .map_err(|e| e.to_string())
}

/// A name Windows accepts: no reserved characters or names, no dots or spaces at the end.
fn file_name(title: &str) -> String {
    let clean: String = title
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                ' '
            } else {
                c
            }
        })
        .take(80)
        .collect();
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean = clean.trim_end_matches(['.', ' ']);
    let stem = clean.split('.').next().unwrap_or("").trim().to_uppercase();
    let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.chars().count() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")));
    match clean {
        "" => "Untitled".into(),
        c if device => format!("Note {c}"),
        c => c.into(),
    }
}

/// Writes one note under the first free name. A file that already holds this very text (from a
/// start that was cut short) counts as written.
fn write_note(dir: &Path, note: &Note) -> std::io::Result<()> {
    let name = file_name(&note.name);
    for n in 1..10_000 {
        let path = dir.join(if n == 1 {
            format!("{name}.txt")
        } else {
            format!("{name} ({n}).txt")
        });
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                let done = f
                    .write_all(note.text.as_bytes())
                    .and_then(|()| f.sync_all());
                if done.is_err() {
                    drop(f);
                    let _ = fs::remove_file(&path); // ours, and only half written
                }
                return done;
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {
                if fs::read(&path).is_ok_and(|had| had == note.text.as_bytes()) {
                    return Ok(());
                }
            }
            Err(e) => return Err(e),
        }
    }
    Err(ErrorKind::AlreadyExists.into())
}

#[tauri::command(async)]
pub fn notes_save(app: AppHandle, files: Vec<Note>) -> Result<Saved, String> {
    let dir = folder(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for f in &files {
        write_note(&dir, f).map_err(|e| format!("{}: {e}", f.name))?;
    }
    Ok(Saved {
        folder: dir.display().to_string(),
        count: files.len(),
    })
}

/// Opens the folder the notes went to.
#[tauri::command]
pub fn notes_folder(app: AppHandle) -> Result<(), String> {
    let dir = folder(&app)?;
    let r = unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &HSTRING::from(dir.as_os_str()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if r.0 as isize <= 32 {
        return Err("Windows couldn't open the folder".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_windows_accepts() {
        assert_eq!(file_name("Shopping / list: \"May\"..."), "Shopping list May");
        assert_eq!(file_name("  "), "Untitled");
        assert_eq!(file_name("con"), "Note con");
        assert_eq!(file_name("COM1.old"), "Note COM1.old");
        assert_eq!(file_name("Ideas ✓"), "Ideas ✓");
    }

    #[test]
    fn never_replaces_a_file() {
        let dir = std::env::temp_dir().join(format!("aster-notes-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let note = |t: &str| Note { name: "A".into(), text: t.into() };
        write_note(&dir, &note("one")).unwrap();
        write_note(&dir, &note("two")).unwrap();
        write_note(&dir, &note("two")).unwrap();
        assert_eq!(fs::read_to_string(dir.join("A.txt")).unwrap(), "one");
        assert_eq!(fs::read_to_string(dir.join("A (2).txt")).unwrap(), "two");
        assert!(!dir.join("A (3).txt").exists());
        fs::remove_dir_all(&dir).unwrap();
    }
}
