//! The readings themselves, one sampler each: processor, memory, graphics, disks and network.
//! What each one asks Windows is listed at the top of sys.rs.

use super::Stats;
use std::collections::HashMap;
use std::time::Instant;
use windows::core::PCWSTR;
use windows::Win32::Foundation::FILETIME;
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows::Win32::NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhOpenQueryW, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_FMT_LARGE, PDH_HCOUNTER,
    PDH_HQUERY, PDH_MORE_DATA,
};
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::GetSystemTimes;

pub(super) const GB: f64 = 1024.0 * 1024.0 * 1024.0;

pub(super) fn ft(f: FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}

#[derive(Default)]
pub(super) struct CpuSampler {
    last: Option<(u64, u64, u64)>,
}
impl CpuSampler {
    pub(super) fn sample(&mut self) -> Option<f64> {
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

pub(super) fn ram() -> Option<(f64, f64, f64)> {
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
pub(super) struct PcCounters {
    query: PDH_HQUERY,
    uptime: PDH_HCOUNTER,
    free_mb: PDH_HCOUNTER,
    free_pct: PDH_HCOUNTER,
}
// The handles are only used from the stats thread.
unsafe impl Send for PcCounters {}

impl PcCounters {
    pub(super) fn open() -> Option<PcCounters> {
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
    pub(super) fn sample(&mut self) -> (Option<u64>, Option<(f64, f64)>) {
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
pub(super) fn adapter() -> (Option<f64>, Option<String>) {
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
pub(super) fn cpu_name() -> Option<String> {
    let k = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
        .open_subkey("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0")
        .ok()?;
    let n: String = k.get_value("ProcessorNameString").ok()?;
    let n = n.split_whitespace().collect::<Vec<_>>().join(" ");
    (!n.is_empty()).then_some(n)
}

/// Counters read every second: disk activity, CPU clock and process count.
pub(super) struct Live {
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
    pub(super) fn open() -> Option<Live> {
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

    pub(super) fn sample(&mut self, s: &mut Stats) {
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

pub(super) struct Gpu {
    query: PDH_HQUERY,
    engines: PDH_HCOUNTER,
    memory: PDH_HCOUNTER,
}
// The handles are only used from the stats thread.
unsafe impl Send for Gpu {}

impl Gpu {
    pub(super) fn open() -> Option<Gpu> {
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
    pub(super) fn sample(&mut self) -> Option<(f64, f64)> {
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
pub(super) struct NetSampler {
    last: Option<(Instant, u64, u64)>,
}
impl NetSampler {
    pub(super) fn sample(&mut self) -> Option<(f64, f64)> {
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

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
