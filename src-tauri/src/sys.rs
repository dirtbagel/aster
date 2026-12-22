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
//! - Game: a running program installed under a Steam, Epic, Xbox, Riot, GOG,
//!   EA or Ubisoft games folder. Its session starts when that process started.

use crate::bell::Bell;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, FILETIME};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows::Win32::NetworkManagement::IpHelper::{
    FreeMibTable, GetIfTable2, IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY,
    MIB_IF_TABLE2,
};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhOpenQueryW, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_FMT_LARGE, PDH_HCOUNTER,
    PDH_HQUERY, PDH_MORE_DATA,
};
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::{
    GetProcessTimes, GetSystemTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION,
};

static ENABLED: AtomicBool = AtomicBool::new(false);
/// Names you marked as not a game (right-click the tracker).
static IGNORED: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[tauri::command]
pub fn game_ignore(names: Vec<String>) {
    if let Ok(mut i) = IGNORED.lock() {
        *i = names.into_iter().map(|n| n.to_lowercase()).collect();
    }
}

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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SensorsInfo {
    /// The add-on is set up: PawnIO and Aster's sensor helper are both installed.
    installed: bool,
    /// PawnIO is installed (maybe by another app, or before the helper existed).
    pawnio: bool,
    /// The add-on's setup (the helper and PawnIO's setup) came with Aster.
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
    bundled(app, "aster-sensors.exe").filter(|_| bundled(app, "pawnio/PawnIO_setup.exe").is_some())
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
                _ => "it stopped",
            };
            return Err(format!("The add-on's setup stopped: {why} (code {code})"));
        }
    }
    Ok(())
}

/// Add (or update) or remove the PC sensors add-on: PawnIO and Aster's sensor
/// helper, in one step through the helper (helper/src/main.rs). Windows asks
/// for permission first. Removing takes PawnIO away too.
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

#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Game {
    name: String,
    /// When the game's process started (Unix ms).
    started_ms: i64,
}

/// How often to look for a running game, whatever page is open.
const GAME_EVERY: Duration = Duration::from_secs(5);

pub fn spawn(app: AppHandle) {
    let pings: Arc<Mutex<VecDeque<f64>>> = Arc::new(Mutex::new(VecDeque::new()));
    {
        let pings = pings.clone();
        std::thread::spawn(move || ping_loop(pings));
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
        let mut game_at = Instant::now() - Duration::from_secs(60);
        let mut slow_at = Instant::now() - Duration::from_secs(60);
        let mut slow: (Option<u64>, Option<(f64, f64)>) = (None, None);
        let mut gpu_last: Option<(f64, f64)> = None;
        let mut tick: u64 = 0;
        let mut sensors = crate::sensors::Sensors::default();
        let mut sensed: Option<crate::sensors::Readings> = None;
        let mut resting = true;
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
            if game_at.elapsed() >= GAME_EVERY {
                game_at = Instant::now();
                let g = find_game().or_else(fullscreen_game);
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
            if slow_at.elapsed() >= Duration::from_secs(30) {
                slow_at = Instant::now();
                if let Some(p) = pc.as_mut() {
                    slow = p.sample();
                }
            }
            {
                let (uptime, drive) = slow;
                s.uptime_s = uptime.map(|u| u + slow_at.elapsed().as_secs()).unwrap_or(0);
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

const GB: f64 = 1024.0 * 1024.0 * 1024.0;

fn ft(f: FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}

#[derive(Default)]
struct CpuSampler {
    last: Option<(u64, u64, u64)>,
}
impl CpuSampler {
    fn sample(&mut self) -> Option<f64> {
        let (mut idle, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).ok()? };
        let now = (ft(idle), ft(kernel), ft(user));
        let prev = self.last.replace(now)?;
        let idle_d = now.0.saturating_sub(prev.0) as f64;
        // Kernel time includes idle time.
        let total = (now.1.saturating_sub(prev.1) + now.2.saturating_sub(prev.2)) as f64;
        if total <= 0.0 {
            return None;
        }
        Some(((total - idle_d) / total * 100.0).clamp(0.0, 100.0))
    }
}

fn ram() -> Option<(f64, f64, f64)> {
    let mut m = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut m).ok()? };
    let total = m.ullTotalPhys as f64;
    let used = total - m.ullAvailPhys as f64;
    Some((used / total * 100.0, used / GB, total / GB))
}

/// Uptime and the Windows drive's free space, read from performance counters.
struct PcCounters {
    query: PDH_HQUERY,
    uptime: PDH_HCOUNTER,
    free_mb: PDH_HCOUNTER,
    free_pct: PDH_HCOUNTER,
}
// The handles are only used from the stats thread.
unsafe impl Send for PcCounters {}

impl PcCounters {
    fn open() -> Option<PcCounters> {
        let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let mut c = PcCounters {
                query,
                uptime: PDH_HCOUNTER::default(),
                free_mb: PDH_HCOUNTER::default(),
                free_pct: PDH_HCOUNTER::default(),
            };
            let u = wide("\\System\\System Up Time");
            let m = wide(&format!("\\LogicalDisk({drive})\\Free Megabytes"));
            let p = wide(&format!("\\LogicalDisk({drive})\\% Free Space"));
            let _ = PdhAddEnglishCounterW(query, PCWSTR(u.as_ptr()), 0, &mut c.uptime);
            let _ = PdhAddEnglishCounterW(query, PCWSTR(m.as_ptr()), 0, &mut c.free_mb);
            let _ = PdhAddEnglishCounterW(query, PCWSTR(p.as_ptr()), 0, &mut c.free_pct);
            let _ = PdhCollectQueryData(query);
            Some(c)
        }
    }

    /// (seconds since Windows started, (GB free, percent free) on the Windows drive)
    fn sample(&mut self) -> (Option<u64>, Option<(f64, f64)>) {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return (None, None);
            }
        }
        let one = |c: PDH_HCOUNTER, large: bool| counter_array(c, large).first().map(|(_, v)| *v);
        let uptime = one(self.uptime, true).map(|v| v.max(0.0) as u64);
        let drive = one(self.free_mb, true).zip(one(self.free_pct, false));
        (uptime, drive.map(|(mb, pct)| (mb / 1024.0, pct)))
    }
}

/// The hardware graphics adapter with the most dedicated memory: its memory
/// in bytes and its name.
fn adapter() -> (Option<f64>, Option<String>) {
    unsafe {
        let Ok(f) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return (None, None);
        };
        let mut best = 0u64;
        let mut name = None;
        let mut i = 0;
        while let Ok(a) = f.EnumAdapters1(i) {
            i += 1;
            if let Ok(d) = a.GetDesc1() {
                if d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
                    continue;
                }
                if d.DedicatedVideoMemory as u64 > best {
                    best = d.DedicatedVideoMemory as u64;
                    let end = d
                        .Description
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(d.Description.len());
                    name = Some(
                        String::from_utf16_lossy(&d.Description[..end])
                            .trim()
                            .to_string(),
                    );
                }
            }
        }
        ((best > 0).then_some(best as f64), name)
    }
}

/// The processor's name, as Windows lists it.
fn cpu_name() -> Option<String> {
    let k = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
        .open_subkey("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0")
        .ok()?;
    let n: String = k.get_value("ProcessorNameString").ok()?;
    let n = n.split_whitespace().collect::<Vec<_>>().join(" ");
    (!n.is_empty()).then_some(n)
}

/// Counters read every second: disk activity, CPU clock and process count.
struct Live {
    query: PDH_HQUERY,
    read: PDH_HCOUNTER,
    write: PDH_HCOUNTER,
    idle: PDH_HCOUNTER,
    freq: PDH_HCOUNTER,
    perf: PDH_HCOUNTER,
    procs: PDH_HCOUNTER,
}
// The handles are only used from the stats thread.
unsafe impl Send for Live {}

impl Live {
    fn open() -> Option<Live> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let mut l = Live {
                query,
                read: PDH_HCOUNTER::default(),
                write: PDH_HCOUNTER::default(),
                idle: PDH_HCOUNTER::default(),
                freq: PDH_HCOUNTER::default(),
                perf: PDH_HCOUNTER::default(),
                procs: PDH_HCOUNTER::default(),
            };
            for (path, c) in [
                ("\\PhysicalDisk(_Total)\\Disk Read Bytes/sec", &mut l.read),
                ("\\PhysicalDisk(_Total)\\Disk Write Bytes/sec", &mut l.write),
                ("\\PhysicalDisk(_Total)\\% Idle Time", &mut l.idle),
                (
                    "\\Processor Information(_Total)\\Processor Frequency",
                    &mut l.freq,
                ),
                (
                    "\\Processor Information(_Total)\\% Processor Performance",
                    &mut l.perf,
                ),
                ("\\System\\Processes", &mut l.procs),
            ] {
                let w = wide(path);
                let _ = PdhAddEnglishCounterW(query, PCWSTR(w.as_ptr()), 0, c);
            }
            let _ = PdhCollectQueryData(query);
            Some(l)
        }
    }

    fn sample(&mut self, s: &mut Stats) {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return;
            }
        }
        let one = |c: PDH_HCOUNTER| counter_array(c, false).first().map(|(_, v)| *v);
        const MB: f64 = 1024.0 * 1024.0;
        s.disk_read_mb = one(self.read).map(|v| v.max(0.0) / MB);
        s.disk_write_mb = one(self.write).map(|v| v.max(0.0) / MB);
        s.disk_busy = one(self.idle).map(|v| (100.0 - v).clamp(0.0, 100.0));
        // Base clock (MHz) times how hard it's boosting right now.
        s.cpu_ghz = one(self.freq)
            .zip(one(self.perf))
            .map(|(mhz, pct)| mhz * pct / 100.0 / 1000.0)
            .filter(|g| *g > 0.1 && *g < 10.0);
        s.processes = one(self.procs).map(|v| v.max(0.0) as u32);
    }
}

struct Gpu {
    query: PDH_HQUERY,
    engines: PDH_HCOUNTER,
    memory: PDH_HCOUNTER,
}
// The handles are only used from the stats thread.
unsafe impl Send for Gpu {}

impl Gpu {
    fn open() -> Option<Gpu> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let mut engines = PDH_HCOUNTER::default();
            let mut memory = PDH_HCOUNTER::default();
            let e = wide("\\GPU Engine(*)\\Utilization Percentage");
            let m = wide("\\GPU Adapter Memory(*)\\Dedicated Usage");
            if PdhAddEnglishCounterW(query, PCWSTR(e.as_ptr()), 0, &mut engines) != 0 {
                let _ = PdhCloseQuery(query);
                return None;
            }
            let _ = PdhAddEnglishCounterW(query, PCWSTR(m.as_ptr()), 0, &mut memory);
            let _ = PdhCollectQueryData(query);
            Some(Gpu {
                query,
                engines,
                memory,
            })
        }
    }

    /// (busiest engine type %, dedicated memory in use in bytes)
    fn sample(&mut self) -> Option<(f64, f64)> {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
        }
        let mut by_type: HashMap<String, f64> = HashMap::new();
        for (name, v) in counter_array(self.engines, false) {
            // Instance names look like "pid_1234_luid_..._phys_0_eng_0_engtype_3D".
            let kind = name.rsplit("engtype_").next().unwrap_or("").to_string();
            *by_type.entry(kind).or_default() += v;
        }
        let busy = by_type
            .values()
            .copied()
            .fold(0.0, f64::max)
            .clamp(0.0, 100.0);
        let used = counter_array(self.memory, true)
            .into_iter()
            .map(|(_, v)| v)
            .fold(0.0, f64::max);
        Some((busy, used))
    }
}

fn counter_array(counter: PDH_HCOUNTER, large: bool) -> Vec<(String, f64)> {
    let fmt = if large { PDH_FMT_LARGE } else { PDH_FMT_DOUBLE };
    let mut out = Vec::new();
    unsafe {
        let (mut size, mut count) = (0u32, 0u32);
        let r = PdhGetFormattedCounterArrayW(counter, fmt, &mut size, &mut count, None);
        if r != PDH_MORE_DATA || size == 0 {
            return out;
        }
        // u64-aligned buffer for the items
        let mut buf = vec![0u64; (size as usize).div_ceil(8) + 1];
        let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
        if PdhGetFormattedCounterArrayW(counter, fmt, &mut size, &mut count, Some(items)) != 0 {
            return out;
        }
        for i in 0..count as usize {
            let it = &*items.add(i);
            if it.FmtValue.CStatus != 0 {
                continue;
            }
            let name = it.szName.to_string().unwrap_or_default();
            let v = if large {
                it.FmtValue.Anonymous.largeValue as f64
            } else {
                it.FmtValue.Anonymous.doubleValue
            };
            out.push((name, v));
        }
    }
    out
}

#[derive(Default)]
struct NetSampler {
    last: Option<(Instant, u64, u64)>,
}
impl NetSampler {
    fn sample(&mut self) -> Option<(f64, f64)> {
        let (rx, tx) = net_bytes()?;
        let now = Instant::now();
        let prev = self.last.replace((now, rx, tx))?;
        let secs = now.duration_since(prev.0).as_secs_f64();
        if secs <= 0.0 {
            return None;
        }
        let mbps = |a: u64, b: u64| a.saturating_sub(b) as f64 * 8.0 / secs / 1_000_000.0;
        Some((mbps(rx, prev.1), mbps(tx, prev.2)))
    }
}

/// Bytes received and sent by the physical network adapters that are up.
fn net_bytes() -> Option<(u64, u64)> {
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return None;
        }
        let t = &*table;
        let rows = std::slice::from_raw_parts(t.Table.as_ptr(), t.NumEntries as usize);
        let (mut rx, mut tx) = (0u64, 0u64);
        for r in rows {
            let flags = r.InterfaceAndOperStatusFlags._bitfield;
            let hardware = flags & 0b1 != 0;
            let filter = flags & 0b10 != 0;
            if hardware && !filter && r.OperStatus == IfOperStatusUp {
                rx += r.InOctets;
                tx += r.OutOctets;
            }
        }
        FreeMibTable(table as *const _);
        Some((rx, tx))
    }
}

/// Where the ping goes (Settings › PC stats › Network): an IPv4 address, 1.1.1.1 by default.
static PING_TO: std::sync::atomic::AtomicU32 =
    std::sync::atomic::AtomicU32::new(u32::from_ne_bytes([1, 1, 1, 1]));

#[tauri::command]
pub fn ping_target(addr: String) -> Result<(), String> {
    let ip: std::net::Ipv4Addr = addr
        .trim()
        .parse()
        .map_err(|_| "That isn't an address like 1.1.1.1".to_string())?;
    PING_TO.store(u32::from_ne_bytes(ip.octets()), Ordering::Relaxed);
    Ok(())
}

fn ping_loop(pings: Arc<Mutex<VecDeque<f64>>>) {
    let mut last_target = 0u32;
    loop {
        let target = PING_TO.load(Ordering::Relaxed);
        if target != last_target {
            // A new address: its times don't mix with the old one's.
            last_target = target;
            if let Ok(mut p) = pings.lock() {
                p.clear();
            }
        }
        if !showing() {
            if let Ok(mut p) = pings.lock() {
                p.clear();
            }
            PING_BELL.wait(Duration::from_secs(600));
            continue;
        }
        let rtt = unsafe {
            match IcmpCreateFile() {
                Ok(h) => {
                    let data = [0u8; 32];
                    let mut reply =
                        vec![0u8; std::mem::size_of::<ICMP_ECHO_REPLY>() + data.len() + 8];
                    let n = IcmpSendEcho(
                        h,
                        target,
                        data.as_ptr() as *const _,
                        data.len() as u16,
                        None,
                        reply.as_mut_ptr() as *mut _,
                        reply.len() as u32,
                        1000,
                    );
                    let _ = IcmpCloseHandle(h);
                    if n > 0 {
                        let r = &*(reply.as_ptr() as *const ICMP_ECHO_REPLY);
                        (r.Status == 0).then_some(r.RoundTripTime as f64)
                    } else {
                        None
                    }
                }
                Err(_) => None,
            }
        };
        if let (Some(ms), Ok(mut p)) = (rtt, pings.lock()) {
            p.push_back(ms);
            while p.len() > 10 {
                p.pop_front();
            }
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// ---------- Game ----------

/// Folders games install into, and the parts of them that aren't games.
const GAME_DIRS: &[&str] = &[
    "\\steamapps\\common\\",
    "\\epic games\\",
    "\\xboxgames\\",
    "\\riot games\\",
    "\\gog galaxy\\games\\",
    "\\gog games\\",
    "\\ea games\\",
    "\\ubisoft game launcher\\games\\",
];
/// Install folders that hold apps rather than games (Steam sells tools too).
pub(crate) const NOT_GAMES: &[&str] = &[
    "launcher",
    "riot client",
    "directxredist",
    "steamworks shared",
    "epic online services",
    "gamesave",
    "wallpaper_engine",
    "steamvr",
    "lossless scaling",
    "soundpad",
    "fpsvr",
    "ovr advanced settings",
    "voicemeeter",
    "aseprite",
    "blender",
    "obs studio",
    "desktop mate",
];
pub(crate) const NOT_GAME_EXES: &[&str] = &[
    "unitycrashhandler",
    "crashreportclient",
    "crashpad_handler",
    "easyanticheat",
    "beservice",
    "vc_redist",
    "dxsetup",
    "riotclient",
];

/// Full-screen apps that aren't games (browsers and video players go full screen too).
const NOT_FULLSCREEN_GAMES: &[&str] = &[
    "chrome",
    "msedge",
    "firefox",
    "opera",
    "brave",
    "vivaldi",
    "vlc",
    "mpc-",
    "mpv",
    "potplayer",
    "spotify",
    "explorer",
    "applicationframehost",
    "powerpnt",
    "wmplayer",
    "video.ui",
    "obs",
    "discord",
    "steamwebhelper",
    "aster",
    // Windows' own tools and shell (Snipping Tool's overlay goes "full screen")
    "snippingtool",
    "screenclippinghost",
    "screensketch",
    "shellexperiencehost",
    "startmenuexperiencehost",
    "searchhost",
    "searchapp",
    "textinputhost",
    "lockapp",
    "photos",
    "mstsc",
    "magnify",
];

/// A game that isn't in a known install folder (Battle.net, Microsoft Store,
/// Minecraft, emulators...): whatever is running full screen, per Windows.
fn fullscreen_game() -> Option<Game> {
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    };
    let state = unsafe { SHQueryUserNotificationState() }.ok()?;
    if state != QUNS_RUNNING_D3D_FULL_SCREEN && state != QUNS_BUSY {
        return None;
    }
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return None;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if pid == 0 || pid == std::process::id() {
        return None;
    }
    let path = image_path(pid)?;
    let exe = path.rsplit('\\').next()?.to_lowercase();
    // Anything inside the Windows folder is part of Windows, not a game
    if path.to_ascii_lowercase().contains("\\windows\\system32\\")
        || path
            .to_ascii_lowercase()
            .contains("\\windows\\systemapps\\")
    {
        return None;
    }
    if NOT_FULLSCREEN_GAMES.iter().any(|x| exe.starts_with(x))
        || NOT_GAME_EXES.iter().any(|x| exe.starts_with(x))
    {
        return None;
    }
    let mut buf = [0u16; 256];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) }.max(0) as usize;
    let title = String::from_utf16_lossy(&buf[..n.min(buf.len())])
        .trim()
        .to_string();
    let name = if title.is_empty() {
        exe.trim_end_matches(".exe").to_string()
    } else {
        title
    };
    if IGNORED
        .lock()
        .map(|i| i.contains(&name.to_lowercase()))
        .unwrap_or(false)
    {
        return None;
    }
    Some(Game {
        name,
        started_ms: process_start(pid)?,
    })
}

fn find_game() -> Option<Game> {
    let mut best: Option<Game> = None;
    for (path, pid) in processes() {
        // ASCII-only lowercasing keeps byte offsets equal to `path`'s, so the
        // slices below can't panic on paths with letters like 'İ'.
        let lower = path.to_ascii_lowercase();
        let Some((dir, start)) = GAME_DIRS
            .iter()
            .find_map(|d| lower.find(d).map(|i| (*d, i + d.len())))
        else {
            continue;
        };
        let exe = lower.rsplit('\\').next().unwrap_or("");
        if NOT_GAME_EXES.iter().any(|x| exe.starts_with(x)) {
            continue;
        }
        let folder = &path[start..];
        let folder = folder.split('\\').next().unwrap_or("");
        if folder.is_empty() || NOT_GAMES.contains(&folder.to_lowercase().as_str()) {
            continue;
        }
        let name = if dir == "\\steamapps\\common\\" {
            steam_name(&path[..start], folder).unwrap_or_else(|| folder.to_string())
        } else {
            folder.to_string()
        };
        if IGNORED
            .lock()
            .map(|i| i.contains(&name.to_lowercase()))
            .unwrap_or(false)
        {
            continue;
        }
        let Some(started_ms) = process_start(pid) else {
            continue;
        };
        // Several processes of one game: the earliest is when the session began.
        // Two games at once: show the one started last.
        match &mut best {
            Some(b) if b.name == name => b.started_ms = b.started_ms.min(started_ms),
            Some(b) if b.started_ms >= started_ms => {}
            _ => best = Some(Game { name, started_ms }),
        }
    }
    best
}

/// Process id and program name, to the program's full path (None: Windows wouldn't say).
type KnownPaths = HashMap<(u32, String), Option<String>>;

/// Every running program's full path, with its process id. Runs every five seconds
/// for the game check, so paths are remembered by process id and program name: only
/// programs started since the last check are opened to ask where they live (most PCs
/// run a few hundred processes, and opening each one every time added up).
fn processes() -> Vec<(String, u32)> {
    static PATHS: OnceLock<Mutex<KnownPaths>> = OnceLock::new();
    let mut out = Vec::new();
    let Ok(mut known) = PATHS.get_or_init(Default::default).lock() else {
        return out;
    };
    let mut still = HashMap::with_capacity(known.len());
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return out;
        };
        let mut e = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut ok = Process32FirstW(snap, &mut e).is_ok();
        while ok {
            let pid = e.th32ProcessID;
            if pid > 4 {
                let len = e
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(e.szExeFile.len());
                let key = (pid, String::from_utf16_lossy(&e.szExeFile[..len]));
                // Programs Windows won't let Aster look at are remembered as unknown too.
                let path = match known.remove(&key) {
                    Some(p) => p,
                    None => image_path(pid),
                };
                if let Some(p) = &path {
                    out.push((p.clone(), pid));
                }
                still.insert(key, path);
            }
            ok = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    // Programs that have closed are forgotten.
    *known = still;
    out
}

/// Where a running program's file is, or None if Windows won't say.
fn image_path(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let r =
            QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(h);
        r.ok()?;
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

fn process_start(pid: u32) -> Option<i64> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let (mut c, mut e, mut k, mut u) = Default::default();
        let r = GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u);
        let _ = CloseHandle(h);
        r.ok()?;
        // FILETIME counts 100 ns since 1601.
        Some((ft(c) / 10_000) as i64 - 11_644_473_600_000)
    }
}

/// The name Steam shows for an install folder, from its appmanifest files.
fn steam_name(steamapps_common_prefix: &str, folder: &str) -> Option<String> {
    // Misses are remembered too, so a running game without a manifest doesn't
    // re-read every manifest on each check.
    static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    let key = format!("{steamapps_common_prefix}|{folder}").to_lowercase();
    if let Some(n) = cache.lock().ok()?.get(&key) {
        return n.clone();
    }
    // prefix ends with "\steamapps\common\"
    let steamapps = Path::new(steamapps_common_prefix.trim_end_matches('\\')).parent()?;
    let mut found = None;
    for entry in std::fs::read_dir(steamapps).ok()?.flatten() {
        let fname = entry.file_name().to_string_lossy().to_lowercase();
        if !(fname.starts_with("appmanifest_") && fname.ends_with(".acf")) {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(entry.path()) else {
            continue;
        };
        let field = |k: &str| {
            text.lines().find_map(|l| {
                let l = l.trim();
                let rest = l.strip_prefix(&format!("\"{k}\""))?.trim();
                Some(rest.trim_matches('"').to_string())
            })
        };
        if field("installdir").is_some_and(|d| d.eq_ignore_ascii_case(folder)) {
            found = field("name");
            break;
        }
    }
    cache.lock().ok()?.insert(key, found.clone());
    found
}
