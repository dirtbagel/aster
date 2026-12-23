//! PC and network stats for the Extra and Info dense views, plus the game
//! you're playing. A thread samples once a second while a view that shows
//! them is open (`sys_enable`), and emits `sys` and `game` events.
//!
//! - CPU: GetSystemTimes deltas. RAM: GlobalMemoryStatusEx.
//! - Uptime and the Windows drive's free space: the "System" and "LogicalDisk"
//!   performance counters (the same counters Task Manager and Resource Monitor read).
//! - GPU: the "GPU Engine" performance counters, summed per engine type, busiest
//!   type wins (what Task Manager shows). VRAM: "GPU Adapter Memory" dedicated
//!   usage against the adapter's dedicated memory from DXGI.
//! - Network: bytes in and out of the physical adapters that are up.
//! - Ping and jitter: an ICMP echo to 1.1.1.1 (or the address you set) every two seconds.
//! - Temperatures, clocks, power and fans: sensors.rs.
//! - Averages for the Activity page: averages.rs, on the game check's wake-up.
//! - Game: a running program installed under a Steam, Epic, Xbox, Riot, GOG,
//!   EA or Ubisoft games folder. Its session starts when that process started.

pub mod addon;
pub mod averages;
pub mod game;
pub mod ping;
mod read;

use crate::bell::Bell;
use game::{find_game, fullscreen_game, Game};
use read::{adapter, cpu_name, ram, CpuSampler, Gpu, Live, NetSampler, PcCounters, GB};
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

static ENABLED: AtomicBool = AtomicBool::new(false);
#[tauri::command]
pub fn sys_enable(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
    ring();
}

/// While Aster is on screen but no page shows readings, keep a light history (CPU,
/// GPU and network only) so the PC stats graphs aren't empty when you open them.
static HISTORY: AtomicBool = AtomicBool::new(false);
#[tauri::command]
pub fn sys_history(on: bool) {
    HISTORY.store(on, Ordering::Relaxed);
    ring();
}

#[derive(Serialize, Clone, Copy)]
struct Point {
    cpu: f64,
    gpu: Option<f64>,
    down: f64,
    up: f64,
}

/// The dashboard shows readings too, while the main window is hidden.
static DASH: AtomicBool = AtomicBool::new(false);
#[tauri::command]
pub fn sys_dash(on: bool) {
    DASH.store(on, Ordering::Relaxed);
    ring();
}

/// The sampling and ping loops sleep on these while nothing wants readings.
static BELL: Bell = Bell::new();
static PING_BELL: Bell = Bell::new();
fn ring() {
    BELL.ring();
    PING_BELL.ring();
}

/// The PC stats page or the dashboard is showing full readings.
fn showing() -> bool {
    ENABLED.load(Ordering::Relaxed) || DASH.load(Ordering::Relaxed)
}

/// Look for the PC sensors add-on again on the next reading.
static RECHECK: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Stats {
    cpu: f64,
    gpu: Option<f64>,
    ram: f64,
    ram_used_gb: f64,
    ram_total_gb: f64,
    vram: Option<f64>,
    vram_used_gb: Option<f64>,
    vram_total_gb: Option<f64>,
    /// Megabits per second.
    down: f64,
    up: f64,
    /// Milliseconds; None until a reply arrives.
    ping: Option<f64>,
    jitter: Option<f64>,
    /// Seconds since Windows started.
    uptime_s: u64,
    /// The Windows drive: percent used, and gigabytes free and in all.
    drive: Option<f64>,
    drive_free_gb: Option<f64>,
    drive_total_gb: Option<f64>,
    /// Disk activity on all physical drives: megabytes a second, and percent busy.
    disk_read_mb: Option<f64>,
    disk_write_mb: Option<f64>,
    disk_busy: Option<f64>,
    /// CPU clock right now (GHz), running processes.
    cpu_ghz: Option<f64>,
    processes: Option<u32>,
    /// Names, read once.
    cpu_name: Option<String>,
    gpu_name: Option<String>,
    cores: Option<u32>,
    /// Temperatures, clocks, power and fans (sensors.rs), every other second.
    sensors: Option<crate::sensors::Readings>,
}

/// How often to look for a running game, whatever page is open.
const GAME_EVERY: Duration = Duration::from_secs(5);

pub fn spawn(app: AppHandle) {
    let pings: Arc<Mutex<VecDeque<f64>>> = Arc::new(Mutex::new(VecDeque::new()));
    {
        let pings = pings.clone();
        std::thread::spawn(move || ping::ping_loop(pings));
    }
    std::thread::spawn(move || {
        let mut cpu = CpuSampler::default();
        let mut net = NetSampler::default();
        let mut gpu = Gpu::open();
        let mut pc = PcCounters::open();
        let mut live = Live::open();
        let (vram_total, gpu_name) = adapter();
        let cpu_name = cpu_name();
        let cores = std::thread::available_parallelism()
            .ok()
            .map(|n| n.get() as u32);
        let mut last_game: Option<Option<Game>> = None;
        // None until the first time. (Counting back from now fails in the first minute after the PC starts.)
        let mut game_at: Option<Instant> = None;
        let mut slow_at: Option<Instant> = None;
        let mut slow: (Option<u64>, Option<(f64, f64)>) = (None, None);
        let mut gpu_last: Option<(f64, f64)> = None;
        let mut tick: u64 = 0;
        let mut sensors = crate::sensors::Sensors::default();
        let mut sensed: Option<crate::sensors::Readings> = None;
        let mut resting = true;
        let mut averages = averages::Averages::new();
        loop {
            if showing() || HISTORY.load(Ordering::Relaxed) {
                if resting {
                    // Only a starting point: the first real reading comes a second later.
                    cpu.sample();
                    net.sample();
                    resting = false;
                }
                std::thread::sleep(Duration::from_secs(1));
            } else {
                // Only the game check below still runs, every five seconds.
                BELL.wait(GAME_EVERY);
            }
            tick += 1;
            // The game check runs whatever page is open: the rest of the app
            // (Last played, the glow pausing while you play) depends on it.
            if game_at.is_none_or(|t| t.elapsed() >= GAME_EVERY) {
                game_at = Some(Instant::now());
                let g = find_game().or_else(fullscreen_game);
                averages.take(
                    &app,
                    g.is_some(),
                    gpu.as_mut(),
                    gpu_last.map(|(busy, _)| busy),
                );
                if last_game.as_ref() != Some(&g) {
                    let _ = app.emit("game", g.clone());
                    last_game = Some(g);
                }
            }
            if resting {
                continue;
            }
            if !showing() && HISTORY.load(Ordering::Relaxed) {
                // The light history: three counters, the GPU's every fourth second. The GPU
                // counters list every process's engines (the costliest reading here), and
                // this runs whenever Aster is on screen, so it reads them half as often as
                // the PC stats page does; that page goes back to every other second.
                if tick.is_multiple_of(4) || gpu_last.is_none() {
                    gpu_last = gpu.as_mut().and_then(|g| g.sample());
                }
                // The first second after a pause only sets the counters' starting point.
                if let (Some(load), Some((down, up))) = (cpu.sample(), net.sample()) {
                    let gpu = gpu_last.map(|(busy, _)| busy);
                    let _ = app.emit(
                        "sys_point",
                        Point {
                            cpu: load,
                            gpu,
                            down,
                            up,
                        },
                    );
                }
                continue;
            }
            if !showing() {
                // Forget the deltas so the first sample after a pause isn't a spike.
                cpu = CpuSampler::default();
                net = NetSampler::default();
                gpu_last = None;
                resting = true;
                continue;
            }
            let mut s = Stats {
                cpu: cpu.sample().unwrap_or(0.0),
                cpu_name: cpu_name.clone(),
                gpu_name: gpu_name.clone(),
                cores,
                ..Default::default()
            };
            if let Some((pct, used, total)) = ram() {
                s.ram = pct;
                s.ram_used_gb = used;
                s.ram_total_gb = total;
            }
            // The GPU counters list every process's engines, so they are read
            // every other second (the last reading is reused in between).
            if tick.is_multiple_of(2) || gpu_last.is_none() {
                gpu_last = gpu.as_mut().and_then(|g| g.sample());
            }
            {
                if let Some((busy, used)) = gpu_last {
                    s.gpu = Some(busy);
                    if let Some(total) = vram_total {
                        s.vram_used_gb = Some(used / GB);
                        s.vram_total_gb = Some(total / GB);
                        s.vram = Some((used / total * 100.0).clamp(0.0, 100.0));
                    }
                }
            }
            if let Some((down, up)) = net.sample() {
                s.down = down;
                s.up = up;
            }
            if let Ok(p) = pings.lock() {
                if let Some(last) = p.back() {
                    s.ping = Some(*last);
                }
                if p.len() >= 2 {
                    let v: Vec<f64> = p.iter().copied().collect();
                    let diffs: f64 = v.windows(2).map(|w| (w[1] - w[0]).abs()).sum();
                    s.jitter = Some(diffs / (v.len() - 1) as f64);
                }
            }
            if let Some(l) = live.as_mut() {
                l.sample(&mut s);
            }
            // Uptime and drive space change slowly: read them every 30 seconds.
            if slow_at.is_none_or(|t| t.elapsed() >= Duration::from_secs(30)) {
                slow_at = Some(Instant::now());
                if let Some(p) = pc.as_mut() {
                    slow = p.sample();
                }
            }
            {
                let (uptime, drive) = slow;
                s.uptime_s = uptime
                    .map(|u| u + slow_at.map_or(0, |t| t.elapsed().as_secs()))
                    .unwrap_or(0);
                if let Some((free_gb, free_pct)) = drive {
                    s.drive = Some((100.0 - free_pct).clamp(0.0, 100.0));
                    s.drive_free_gb = Some(free_gb);
                    if free_pct > 0.0 {
                        s.drive_total_gb = Some(free_gb / (free_pct / 100.0));
                    }
                }
            }
            if RECHECK.swap(false, Ordering::Relaxed) {
                sensors.recheck();
                sensed = None;
            }
            if tick.is_multiple_of(2) || sensed.is_none() {
                sensed = Some(sensors.read());
            }
            s.sensors = sensed.clone();
            let _ = app.emit("sys", s);
        }
    });
}
