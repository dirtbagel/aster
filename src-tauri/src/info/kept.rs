//! Song details already looked up, kept so a song heard again needs no lookup. One line of JSON per
//! song in `song-details.json` (about half a kilobyte each), added as they're found. The page says
//! for how many days (`song_details_keep`); older ones go at the start and once a day.

use super::Info;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const DAY: u64 = 86_400;
const MOST: usize = 4000;

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Kept {
    song: String,
    /// When it was looked up, in seconds
    at: u64,
    pub info: Info,
    /// ReccoBeats answered (it may not know the song)
    pub asked_features: bool,
    /// MusicBrainz answered
    pub asked_credits: bool,
    pub isrc: Option<String>,
}

#[derive(Default)]
struct Store {
    songs: HashMap<String, Kept>,
    pruned: u64,
}

static DAYS: AtomicU64 = AtomicU64::new(30);
static STORE: Mutex<Option<Store>> = Mutex::new(None);

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("song-details.json"))
}

/// A later line for a song replaces an earlier one; a damaged line is skipped.
fn read(text: &str) -> HashMap<String, Kept> {
    text.lines()
        .filter_map(|l| serde_json::from_str::<Kept>(l).ok())
        .map(|k| (k.song.clone(), k))
        .collect()
}

/// Forgets what is older than `days`, then the oldest past `MOST`. Whether anything went.
/// A date in the future (the clock was put back) counts as old.
fn prune(songs: &mut HashMap<String, Kept>, now: u64, days: u64) -> bool {
    let before = songs.len();
    songs.retain(|_, k| k.at <= now + DAY && now.saturating_sub(k.at) < days * DAY);
    if songs.len() > MOST {
        let mut ages: Vec<u64> = songs.values().map(|k| k.at).collect();
        ages.sort_unstable();
        let oldest = ages[songs.len() - MOST];
        songs.retain(|_, k| k.at >= oldest);
    }
    songs.len() < before
}

fn write_all(app: &AppHandle, songs: &HashMap<String, Kept>) {
    let Some(f) = file(app) else { return };
    let mut out = String::new();
    for k in songs.values() {
        if let Ok(l) = serde_json::to_string(k) {
            out.push_str(&l);
            out.push('\n');
        }
    }
    let new = f.with_extension("json.new");
    if let Err(e) = fs::write(&new, out).and_then(|()| fs::rename(&new, &f)) {
        eprintln!("song details: {e}");
    }
}

fn store(app: &AppHandle) -> MutexGuard<'static, Option<Store>> {
    let mut s = STORE.lock().unwrap_or_else(|e| e.into_inner());
    let held = s.get_or_insert_with(|| {
        let text = file(app)
            .and_then(|f| fs::read_to_string(f).ok())
            .unwrap_or_default();
        let songs = read(&text);
        // Songs asked about twice leave a spare line: tidied with the next write_all.
        Store { songs, pruned: 0 }
    });
    let now = now();
    if now.saturating_sub(held.pruned) >= DAY {
        held.pruned = now;
        if prune(&mut held.songs, now, DAYS.load(Ordering::Relaxed)) {
            write_all(app, &held.songs);
        }
    }
    s
}

pub fn get(app: &AppHandle, song: &str) -> Kept {
    store(app)
        .as_ref()
        .and_then(|s| s.songs.get(song).cloned())
        .unwrap_or_else(|| Kept {
            song: song.into(),
            ..Kept::default()
        })
}

pub fn put(app: &AppHandle, mut k: Kept) {
    k.at = now();
    let mut held = store(app);
    let line = serde_json::to_string(&k);
    if let Some(s) = held.as_mut() {
        s.songs.insert(k.song.clone(), k);
    }
    let (Some(f), Ok(line)) = (file(app), line) else {
        return;
    };
    let added = f
        .parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| fs::OpenOptions::new().create(true).append(true).open(f))
        .and_then(|mut f| writeln!(f, "{line}"));
    if let Err(e) = added {
        eprintln!("song details: {e}");
    }
}

/// How many days details are kept (1 to 30).
#[tauri::command(async)]
pub fn song_details_keep(app: AppHandle, days: u64) {
    DAYS.store(days.clamp(1, 30), Ordering::Relaxed);
    if let Some(s) = store(&app).as_mut() {
        s.pruned = 0;
    }
    drop(store(&app)); // prunes
}

#[tauri::command(async)]
pub fn song_details_clear(app: AppHandle) -> Result<(), String> {
    let mut s = store(&app);
    if let Some(f) = file(&app).filter(|f| f.exists()) {
        fs::remove_file(f).map_err(|e| e.to_string())?;
    }
    *s = Some(Store {
        pruned: now(),
        ..Store::default()
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kept(song: &str, at: u64) -> Kept {
        Kept {
            song: song.into(),
            at,
            ..Kept::default()
        }
    }

    #[test]
    fn a_later_line_wins_and_a_damaged_one_is_skipped() {
        let line = |k: &Kept| serde_json::to_string(k).unwrap();
        let text = format!(
            "{}\n{{broken\n{}\n",
            line(&kept("a", 1)),
            line(&kept("a", 2))
        );
        let songs = read(&text);
        assert_eq!((songs.len(), songs["a"].at), (1, 2));
    }

    #[test]
    fn old_songs_go() {
        let now = 100 * DAY;
        let mut songs: HashMap<_, _> = [("old", 92 * DAY), ("new", 94 * DAY), ("ahead", 200 * DAY)]
            .into_iter()
            .map(|(n, at)| (n.to_string(), kept(n, at)))
            .collect();
        assert!(prune(&mut songs, now, 7));
        assert_eq!(songs.keys().collect::<Vec<_>>(), ["new"]);
        assert!(!prune(&mut songs, now, 7));
    }
}
