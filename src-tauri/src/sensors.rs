//! In-depth PC readings for PC stats and the dashboard (1.2): temperatures,
//! clocks, power and fans. Read by the stats thread in sys.rs every other
//! second while something shows them; nothing runs otherwise.
//!
//! - CPU temperature and power: the PC sensors add-on, which is PawnIO (a signed
//!   driver, pawnio.eu) and Aster's sensor helper (helper/, a small service).
//!   PawnIO only opens for administrators, so the helper reads it and Aster asks
//!   the helper over a local pipe; Aster itself never runs as administrator.
//!   Without the add-on the CPU falls back to the ACPI thermal zone (gaming.rs).
//! - GPU temperature: the graphics kernel, any vendor (gaming.rs).
//! - GPU clocks, power and fan: NVIDIA's own library (nvml.dll), when there is one.
//! - Drive temperatures: Windows asks each drive (no add-on, no admin).

use serde::{Deserialize, Serialize};
use std::ffi::c_void;
use std::time::Instant;
use windows::core::{PCSTR, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_PIPE_BUSY, HANDLE};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, ReadFile, FILE_FLAGS_AND_ATTRIBUTES, FILE_GENERIC_READ, FILE_SHARE_NONE,
    FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Ioctl::{
    PropertyStandardQuery, StorageDeviceProperty, StorageDeviceTemperatureProperty,
    IOCTL_STORAGE_QUERY_PROPERTY, STORAGE_DEVICE_DESCRIPTOR, STORAGE_PROPERTY_QUERY,
    STORAGE_TEMPERATURE_DATA_DESCRIPTOR,
};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::System::Pipes::{PeekNamedPipe, WaitNamedPipeW};
use windows::Win32::System::IO::DeviceIoControl;

use crate::gaming::{CpuTemp, GpuTemp};

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Drive {
    pub name: String,
    /// The drive Windows is on.
    pub system: bool,
    pub temp: f64,
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Readings {
    /// Degrees Celsius, watts, megahertz; None when this PC doesn't say.
    pub cpu_temp: Option<f64>,
    pub cpu_power: Option<f64>,
    pub gpu_temp: Option<f64>,
    pub gpu_clock: Option<f64>,
    pub gpu_mem_clock: Option<f64>,
    pub gpu_power: Option<f64>,
    /// Percent of the fan's top speed.
    pub gpu_fan: Option<f64>,
    pub drives: Vec<Drive>,
    /// The add-on: "none" (not installed), "setup" (PawnIO is there but the helper
    /// isn't: finish setting it up), "off" (the helper isn't answering), "update"
    /// (it answers, but is older than the one Aster came with), "unsupported" (no
    /// module for this processor) or "ok".
    pub addon: &'static str,
}

/// Is the PC sensors add-on (PawnIO) installed? Its folder, from its uninstall entry.
pub fn pawnio_dir() -> Option<std::path::PathBuf> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    let hk = RegKey::predef(HKEY_LOCAL_MACHINE);
    let dir = hk
        .open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO")
        .ok()
        .and_then(|k| k.get_value::<String, _>("InstallLocation").ok())
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("ProgramFiles").map(|p| std::path::PathBuf::from(p).join("PawnIO"))
        })?;
    dir.join("PawnIOLib.dll").exists().then_some(dir)
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// ---------- The sensor helper ----------
// PawnIO only opens for administrators, so Aster doesn't open it itself: its
// sensor helper (helper/, a small service the add-on's setup installs) does, and
// answers on a local pipe with one line of JSON. Aster only reads from it.

/// The helper Aster came with. An installed one that's older is offered an update.
pub const HELPER_VERSION: &str = "1.0.0";
const PIPE: &str = r"\\.\pipe\AsterSensors";

/// Is the helper service registered? (Its key is readable by everyone.)
pub fn helper_installed() -> bool {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SYSTEM\CurrentControlSet\Services\AsterSensors")
        .is_ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HelperReply {
    pub version: String,
    pub addon: String,
    pub cpu_temp: Option<f64>,
    pub cpu_power: Option<f64>,
}

/// Ask the helper once. Never waits more than about half a second.
pub fn ask_helper() -> Option<HelperReply> {
    let name = wide(PIPE);
    let open = || unsafe {
        CreateFileW(
            PCWSTR(name.as_ptr()),
            FILE_GENERIC_READ.0,
            FILE_SHARE_NONE,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(0),
            None,
        )
    };
    let h = match open() {
        Ok(h) => h,
        Err(_) if unsafe { GetLastError() } == ERROR_PIPE_BUSY => {
            unsafe {
                let _ = WaitNamedPipeW(PCWSTR(name.as_ptr()), 200);
            }
            open().ok()?
        }
        Err(_) => return None,
    };
    // Read what's there without ever blocking: peek, read, until the helper
    // closes its end (one short line) or time runs out.
    let mut got = Vec::with_capacity(256);
    let start = Instant::now();
    loop {
        let mut avail = 0u32;
        if unsafe { PeekNamedPipe(h, None, 0, None, Some(&mut avail), None) }.is_err() {
            break; // closed: everything has been read
        }
        if avail > 0 {
            let mut buf = [0u8; 512];
            let want = (avail as usize).min(buf.len());
            let mut n = 0u32;
            if unsafe { ReadFile(h, Some(&mut buf[..want]), Some(&mut n), None) }.is_err() {
                break;
            }
            got.extend_from_slice(&buf[..n as usize]);
            if got.len() > 2048 || got.ends_with(b"\n") {
                break;
            }
        } else if start.elapsed().as_millis() > 500 {
            break;
        } else {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }
    unsafe {
        let _ = CloseHandle(h);
    }
    let r: HelperReply = serde_json::from_slice(got.trim_ascii()).ok()?;
    // Only believe numbers a processor could give
    let ok = |v: Option<f64>, hi: f64| v.filter(|v| v.is_finite() && *v > 0.0 && *v < hi);
    Some(HelperReply {
        cpu_temp: ok(r.cpu_temp, 125.0),
        cpu_power: ok(r.cpu_power, 1000.0),
        ..r
    })
}

/// "1.0.0" is older than "1.0.1"
pub fn older(have: &str, want: &str) -> bool {
    let v = |s: &str| {
        s.split('.')
            .map(|p| p.parse::<u32>().unwrap_or(0))
            .collect::<Vec<_>>()
    };
    v(have) < v(want)
}

// ---------- NVIDIA ----------

type NvInit = unsafe extern "C" fn() -> i32;
type NvByIndex = unsafe extern "C" fn(u32, *mut *mut c_void) -> i32;
type NvClock = unsafe extern "C" fn(*mut c_void, u32, *mut u32) -> i32;
type NvU32 = unsafe extern "C" fn(*mut c_void, *mut u32) -> i32;

struct Nvml {
    dev: *mut c_void,
    clock: NvClock,
    power: NvU32,
    fan: NvU32,
}
unsafe impl Send for Nvml {}

impl Nvml {
    fn open() -> Option<Nvml> {
        unsafe {
            let mut lib = LoadLibraryW(PCWSTR(wide("nvml.dll").as_ptr())).ok();
            if lib.is_none() {
                let pf =
                    std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".into());
                let p = wide(&format!(r"{pf}\NVIDIA Corporation\NVSMI\nvml.dll"));
                lib = LoadLibraryW(PCWSTR(p.as_ptr())).ok();
            }
            let lib = lib?;
            let f = |n: &[u8]| GetProcAddress(lib, PCSTR(n.as_ptr()));
            let init: NvInit = std::mem::transmute(f(b"nvmlInit_v2\0")?);
            let by: NvByIndex = std::mem::transmute(f(b"nvmlDeviceGetHandleByIndex_v2\0")?);
            let clock: NvClock = std::mem::transmute(f(b"nvmlDeviceGetClockInfo\0")?);
            let power: NvU32 = std::mem::transmute(f(b"nvmlDeviceGetPowerUsage\0")?);
            let fan: NvU32 = std::mem::transmute(f(b"nvmlDeviceGetFanSpeed\0")?);
            if init() != 0 {
                return None;
            }
            let mut dev = std::ptr::null_mut();
            if by(0, &mut dev) != 0 {
                return None;
            }
            Some(Nvml {
                dev,
                clock,
                power,
                fan,
            })
        }
    }
    fn read(&self, r: &mut Readings) {
        unsafe {
            let mut v = 0u32;
            if (self.clock)(self.dev, 0, &mut v) == 0 && v > 0 {
                r.gpu_clock = Some(v as f64);
            }
            if (self.clock)(self.dev, 2, &mut v) == 0 && v > 0 {
                r.gpu_mem_clock = Some(v as f64);
            }
            if (self.power)(self.dev, &mut v) == 0 && v > 0 {
                r.gpu_power = Some((v as f64 / 100.0).round() / 10.0);
            }
            if (self.fan)(self.dev, &mut v) == 0 && v <= 100 {
                r.gpu_fan = Some(v as f64);
            }
        }
    }
}

// ---------- Drives ----------

/// Each physical drive's temperature, as the drive reports it. Needs no rights:
/// the drives are opened for queries only.
fn drives() -> Vec<Drive> {
    let system = system_disk();
    let mut out = Vec::new();
    for n in 0..16u32 {
        let path = wide(&format!(r"\\.\PhysicalDrive{n}"));
        let Ok(h) = (unsafe {
            CreateFileW(
                PCWSTR(path.as_ptr()),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAGS_AND_ATTRIBUTES(0),
                None,
            )
        }) else {
            continue;
        };
        let temp = query_temp(h);
        let name = query_name(h).unwrap_or_else(|| format!("Drive {n}"));
        unsafe {
            let _ = CloseHandle(h);
        }
        if let Some(t) = temp {
            out.push(Drive {
                name,
                system: system == Some(n),
                temp: t,
            });
        }
    }
    out
}

fn query(
    h: HANDLE,
    id: windows::Win32::System::Ioctl::STORAGE_PROPERTY_ID,
    out: &mut [u8],
) -> bool {
    let q = STORAGE_PROPERTY_QUERY {
        PropertyId: id,
        QueryType: PropertyStandardQuery,
        AdditionalParameters: [0],
    };
    let mut got = 0u32;
    unsafe {
        DeviceIoControl(
            h,
            IOCTL_STORAGE_QUERY_PROPERTY,
            Some(&q as *const _ as *const c_void),
            std::mem::size_of::<STORAGE_PROPERTY_QUERY>() as u32,
            Some(out.as_mut_ptr() as *mut c_void),
            out.len() as u32,
            Some(&mut got),
            None,
        )
        .is_ok()
            && got > 0
    }
}

fn query_temp(h: HANDLE) -> Option<f64> {
    let mut buf = [0u64; 64];
    let bytes = unsafe { std::slice::from_raw_parts_mut(buf.as_mut_ptr() as *mut u8, 512) };
    if !query(h, StorageDeviceTemperatureProperty, bytes) {
        return None;
    }
    let d = unsafe { &*(buf.as_ptr() as *const STORAGE_TEMPERATURE_DATA_DESCRIPTOR) };
    if d.InfoCount == 0 {
        return None;
    }
    // The first entry is the drive as a whole.
    let t = d.TemperatureInfo[0].Temperature as f64;
    (t > 0.0 && t < 110.0).then_some(t)
}

fn query_name(h: HANDLE) -> Option<String> {
    let mut buf = [0u64; 128];
    let bytes = unsafe { std::slice::from_raw_parts_mut(buf.as_mut_ptr() as *mut u8, 1024) };
    if !query(h, StorageDeviceProperty, bytes) {
        return None;
    }
    let d = unsafe { &*(buf.as_ptr() as *const STORAGE_DEVICE_DESCRIPTOR) };
    let at = d.ProductIdOffset as usize;
    if at == 0 || at >= bytes.len() {
        return None;
    }
    let end = bytes[at..]
        .iter()
        .position(|&b| b == 0)
        .map_or(bytes.len(), |e| at + e);
    let s = String::from_utf8_lossy(&bytes[at..end]).trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// Which physical drive holds the Windows folder.
fn system_disk() -> Option<u32> {
    use windows::Win32::Storage::FileSystem::IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS;
    use windows::Win32::System::Ioctl::VOLUME_DISK_EXTENTS;
    let root = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    let path = wide(&format!(r"\\.\{root}"));
    unsafe {
        let h = CreateFileW(
            PCWSTR(path.as_ptr()),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(0),
            None,
        )
        .ok()?;
        let mut ext = VOLUME_DISK_EXTENTS::default();
        let mut got = 0u32;
        let ok = DeviceIoControl(
            h,
            IOCTL_VOLUME_GET_VOLUME_DISK_EXTENTS,
            None,
            0,
            Some(&mut ext as *mut _ as *mut c_void),
            std::mem::size_of::<VOLUME_DISK_EXTENTS>() as u32,
            Some(&mut got),
            None,
        )
        .is_ok();
        let _ = CloseHandle(h);
        (ok && ext.NumberOfDiskExtents > 0).then_some(ext.Extents[0].DiskNumber)
    }
}

// ---------- All of it ----------

/// Opened on first use and kept; the drives are asked every 30 seconds.
#[derive(Default)]
pub struct Sensors {
    /// Is the helper registered? Looked up again every 30 seconds.
    helper: Option<(bool, Instant)>,
    nv: Option<Option<Nvml>>,
    gpu: Option<Option<GpuTemp>>,
    acpi: Option<Option<CpuTemp>>,
    drives: Vec<Drive>,
    drives_at: Option<Instant>,
}

impl Sensors {
    /// Look for the add-on again on the next read (after it's added or removed).
    pub fn recheck(&mut self) {
        self.helper = None;
    }

    pub fn read(&mut self) -> Readings {
        let mut r = Readings::default();
        if self.helper.is_none_or(|(_, t)| t.elapsed().as_secs() >= 30) {
            self.helper = Some((helper_installed(), Instant::now()));
        }
        let installed = self.helper.is_some_and(|(on, _)| on);
        r.addon = if !installed {
            if pawnio_dir().is_some() {
                "setup"
            } else {
                "none"
            }
        } else {
            match ask_helper() {
                None => "off",
                Some(h) => {
                    r.cpu_temp = h.cpu_temp;
                    r.cpu_power = h.cpu_power;
                    match h.addon.as_str() {
                        "none" => "setup",
                        "unsupported" => "unsupported",
                        _ if older(&h.version, HELPER_VERSION) => "update",
                        "ok" => "ok",
                        _ => "off",
                    }
                }
            }
        };
        if r.cpu_temp.is_none() {
            r.cpu_temp = self
                .acpi
                .get_or_insert_with(CpuTemp::open)
                .as_ref()
                .and_then(|c| c.read());
        }
        r.gpu_temp = self
            .gpu
            .get_or_insert_with(GpuTemp::open)
            .as_ref()
            .and_then(|g| g.read());
        if let Some(nv) = self.nv.get_or_insert_with(Nvml::open) {
            nv.read(&mut r);
        }
        if self.drives_at.is_none_or(|t| t.elapsed().as_secs() >= 30) {
            self.drives_at = Some(Instant::now());
            self.drives = drives();
        }
        r.drives = self.drives.clone();
        r
    }
}
