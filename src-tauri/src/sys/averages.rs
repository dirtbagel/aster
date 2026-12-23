//! Average PC stats for the Activity page: how busy the processor, graphics card and memory are,
//! with a game running and without. Taken on the game check's five-second wake-up (sys.rs), so it
//! adds no wake-ups of its own; the graphics card, the costliest reading, only once a minute. Each
//! reading covers all the time since the one before. Running totals per day, kept in averages.json
//! next to Aster's settings and nowhere else. Off until the page says it's on (Settings › PC stats).

use super::read::{ram, CpuSampler, Gpu};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use windows::Win32::System::SystemInformation::GetLocalTime;

const GPU_EVERY: Duration = Duration::from_secs(60);
const SAVE_EVERY: Duration = Duration::from_secs(10 * 60);
/// A longer gap than this means the PC slept, so what the counters say isn't about use.
const SLEPT: Duration = Duration::from_secs(30);
/// This month and all of the one before.
const KEEP_DAYS: usize = 62;

/// A sum and how many readings are in it.
#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug, PartialEq)]
struct Total(f64, u32);
impl Total {
    fn add(&mut self, v: Option<f64>) {
        if let Some(v) = v {
            self.0 += v;
            self.1 += 1;
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Default)]
#[serde(default)]
struct Kind {
    cpu: Total,
    gpu: Total,
    ram: Total,
}

/// One day: while gaming, and the rest of the time.
#[derive(Serialize, Deserialize, Clone, Copy, Default)]
#[serde(default)]
pub struct Day {
    game: Kind,
    rest: Kind,
}

type Days = BTreeMap<String, Day>; // "2026-12-23"

static ON: AtomicBool = AtomicBool::new(false);
static DAYS: Mutex<Option<Days>> = Mutex::new(None);

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("averages.json"))
}

/// The totals, read from the file the first time they're wanted.
fn days(app: &AppHandle) -> MutexGuard<'static, Option<Days>> {
    let mut d = DAYS.lock().unwrap_or_else(|e| e.into_inner());
    d.get_or_insert_with(|| {
        file(app)
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    });
    d
}

fn prune(days: &mut Days) {
    while days.len() > KEEP_DAYS {
        days.pop_first();
    }
}

/// Writes the totals, by way of a second file so a crash can't leave half of one.
pub fn save(app: &AppHandle) {
    let mut all = days(app);
    let (Some(f), Some(d)) = (file(app), all.as_mut()) else {
        return;
    };
    if d.is_empty() {
        return;
    }
    prune(d);
    let part = f.with_extension("part");
    let done = serde_json::to_vec(d)
        .map_err(std::io::Error::from)
        .and_then(|b| std::fs::write(&part, b))
        .and_then(|()| std::fs::rename(&part, &f));
    if let Err(e) = done {
        eprintln!("averages: {e}");
    }
}

#[tauri::command]
pub fn averages_on(on: bool) {
    ON.store(on, Ordering::Relaxed);
}

#[tauri::command]
pub fn averages_get(app: AppHandle) -> Days {
    days(&app).clone().unwrap_or_default()
}

#[tauri::command]
pub fn averages_clear(app: AppHandle) {
    *days(&app) = Some(Days::new());
    if let Some(f) = file(&app) {
        let _ = std::fs::remove_file(f);
    }
}

fn today() -> String {
    let t = unsafe { GetLocalTime() };
    format!("{:04}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay)
}

pub(super) struct Averages {
    cpu: CpuSampler,
    at: Option<Instant>,
    gpu_at: Instant,
    saved: Instant,
}

impl Averages {
    pub(super) fn new() -> Averages {
        let now = Instant::now();
        Averages {
            cpu: CpuSampler::default(),
            at: None,
            gpu_at: now,
            saved: now,
        }
    }

    /// One reading. `busy` is the graphics card as a page on screen last read it, if one is.
    pub(super) fn take(
        &mut self,
        app: &AppHandle,
        gaming: bool,
        gpu: Option<&mut Gpu>,
        busy: Option<f64>,
    ) {
        if !ON.load(Ordering::Relaxed) {
            self.at = None;
            return;
        }
        let slept = self
            .at
            .replace(Instant::now())
            .is_none_or(|t| t.elapsed() > SLEPT);
        let cpu = self.cpu.sample();
        let gpu = if slept || self.gpu_at.elapsed() >= GPU_EVERY {
            self.gpu_at = Instant::now();
            busy.or_else(|| gpu.and_then(|g| g.sample()).map(|(b, _)| b))
        } else {
            None
        };
        if slept {
            return; // only a starting point
        }
        if let Some(d) = days(app).as_mut() {
            let day = d.entry(today()).or_default();
            let k = if gaming { &mut day.game } else { &mut day.rest };
            k.cpu.add(cpu);
            k.gpu.add(gpu);
            k.ram.add(ram().map(|(pct, _, _)| pct));
        }
        if self.saved.elapsed() >= SAVE_EVERY {
            self.saved = Instant::now();
            save(app);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totals_add_up_and_skip_what_is_missing() {
        let mut t = Total::default();
        t.add(Some(10.0));
        t.add(None);
        t.add(Some(30.0));
        assert_eq!(t, Total(40.0, 2));
    }

    #[test]
    fn old_days_go_and_a_damaged_day_reads_as_empty() {
        let mut d: Days = (0..70)
            .map(|i| (format!("2026-{i:03}"), Day::default()))
            .collect();
        prune(&mut d);
        assert_eq!(d.len(), KEEP_DAYS);
        assert!(!d.contains_key("2026-000") && d.contains_key("2026-069"));
        let d: Days = serde_json::from_str(r#"{"2026-12-23":{"rest":{"cpu":[12.5,2]}}}"#).unwrap();
        assert_eq!(d["2026-12-23"].rest.cpu, Total(12.5, 2));
        assert_eq!(d["2026-12-23"].game.gpu, Total(0.0, 0));
    }
}
