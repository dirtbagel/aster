//! In-depth PC readings for PC stats and the dashboard (1.2): temperatures,
//! clocks, power and fans. Read by the stats thread in sys.rs every other
//! second while something shows them; nothing runs otherwise.
//!
//! - CPU temperature and power: PawnIO (the "PC sensors add-on", pawnio.eu), a
//!   signed driver that runs small checked modules. Aster carries two of them
//!   (pawnio/IntelMSR.bin and pawnio/AMDFamily17.bin, from PawnIO.Modules,
//!   LGPL 2.1) and only ever reads with them:
//!   - Intel: package temperature from IA32_PACKAGE_THERM_STATUS against TjMax,
//!     package power from the RAPL energy counter.
//!   - AMD Ryzen (family 17h to 1Ah): Tctl from the SMN thermal register, package
//!     power from the RAPL energy counter.
//! - PawnIO only opens for administrators, so Aster offers to restart as one.
//!   Without it the CPU falls back to the ACPI thermal zone (gaming.rs).
//! - GPU temperature: the graphics kernel, any vendor (gaming.rs).
//! - GPU clocks, power and fan: NVIDIA's own library (nvml.dll), when there is one.
//! - Drive temperatures: Windows asks each drive (no add-on, no admin).

use serde::Serialize;
use std::ffi::c_void;
use std::time::Instant;
use windows::core::{PCSTR, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HMODULE};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows::Win32::System::Ioctl::{
    PropertyStandardQuery, StorageDeviceProperty, StorageDeviceTemperatureProperty,
    IOCTL_STORAGE_QUERY_PROPERTY, STORAGE_DEVICE_DESCRIPTOR, STORAGE_PROPERTY_QUERY,
    STORAGE_TEMPERATURE_DATA_DESCRIPTOR,
};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject};
use windows::Win32::System::IO::DeviceIoControl;

use crate::gaming::{CpuTemp, GpuTemp};

const INTEL_MSR: &[u8] = include_bytes!("../pawnio/IntelMSR.bin");
const AMD_17: &[u8] = include_bytes!("../pawnio/AMDFamily17.bin");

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
    /// The add-on: "none" (not installed), "admin" (installed, but Aster isn't
    /// running as administrator), "unsupported" (no module for this processor) or "ok".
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

pub fn is_admin() -> bool {
    unsafe { windows::Win32::UI::Shell::IsUserAnAdmin().as_bool() }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

// ---------- PawnIO ----------

type FnOpen = unsafe extern "system" fn(*mut HANDLE) -> i32;
type FnLoad = unsafe extern "system" fn(HANDLE, *const u8, usize) -> i32;
type FnExec =
    unsafe extern "system" fn(HANDLE, PCSTR, *const u64, usize, *mut u64, usize, *mut usize) -> i32;
type FnClose = unsafe extern "system" fn(HANDLE) -> i32;

struct Pawn {
    h: HANDLE,
    exec: FnExec,
    close: FnClose,
    amd: bool,
    /// RAPL energy unit (joules per count), and the last count and when.
    unit: Option<f64>,
    tjmax: f64,
    energy: Option<(u32, Instant)>,
    /// AMD's PCI lock, shared with other monitoring tools.
    pci: Option<HANDLE>,
}
// Only used from the stats thread.
unsafe impl Send for Pawn {}

enum PawnState {
    Open(Box<Pawn>),
    Missing,
    NeedsAdmin,
    Unsupported,
}

fn cpu_vendor() -> (bool, bool, u32) {
    #[cfg(target_arch = "x86_64")]
    {
        use std::arch::x86_64::__cpuid;
        let v = __cpuid(0);
        let mut id = [0u8; 12];
        id[0..4].copy_from_slice(&v.ebx.to_le_bytes());
        id[4..8].copy_from_slice(&v.edx.to_le_bytes());
        id[8..12].copy_from_slice(&v.ecx.to_le_bytes());
        let f = __cpuid(1).eax;
        let family = ((f >> 8) & 0xF)
            + if (f >> 8) & 0xF == 0xF {
                (f >> 20) & 0xFF
            } else {
                0
            };
        (&id == b"GenuineIntel", &id == b"AuthenticAMD", family)
    }
    #[cfg(not(target_arch = "x86_64"))]
    (false, false, 0)
}

impl Pawn {
    fn open() -> PawnState {
        let Some(dir) = pawnio_dir() else {
            return PawnState::Missing;
        };
        if !is_admin() {
            return PawnState::NeedsAdmin;
        }
        let (intel, amd, family) = cpu_vendor();
        let blob = if intel {
            INTEL_MSR
        } else if amd && (0x17..=0x1A).contains(&family) {
            AMD_17
        } else {
            return PawnState::Unsupported;
        };
        unsafe {
            let path = wide(&dir.join("PawnIOLib.dll").to_string_lossy());
            let Ok(lib) = LoadLibraryW(PCWSTR(path.as_ptr())) else {
                return PawnState::Missing;
            };
            let f = |n: &[u8]| GetProcAddress(lib, PCSTR(n.as_ptr()));
            let (Some(open), Some(load), Some(exec), Some(close)) = (
                f(b"pawnio_open\0"),
                f(b"pawnio_load\0"),
                f(b"pawnio_execute\0"),
                f(b"pawnio_close\0"),
            ) else {
                return PawnState::Missing;
            };
            let open: FnOpen = std::mem::transmute(open);
            let load: FnLoad = std::mem::transmute(load);
            let exec: FnExec = std::mem::transmute(exec);
            let close: FnClose = std::mem::transmute(close);
            let mut h = HANDLE::default();
            if open(&mut h) < 0 {
                return PawnState::NeedsAdmin;
            }
            if load(h, blob.as_ptr(), blob.len()) < 0 {
                close(h);
                return PawnState::Unsupported;
            }
            let _: HMODULE = lib; // kept loaded for the life of the app
            let pci = if amd {
                let n = wide("Global\\Access_PCI");
                CreateMutexW(None, false, PCWSTR(n.as_ptr())).ok()
            } else {
                None
            };
            let mut p = Pawn {
                h,
                exec,
                close,
                amd,
                unit: None,
                tjmax: 100.0,
                energy: None,
                pci,
            };
            // RAPL units: bits 12:8 are the energy unit, 1/2^n joules.
            let units = if amd { 0xC001_0299 } else { 0x606 };
            p.unit = p
                .msr(units)
                .map(|v| 1.0 / (1u64 << ((v >> 8) & 0x1F)) as f64);
            if !amd {
                if let Some(v) = p.msr(0x1A2) {
                    let t = ((v >> 16) & 0xFF) as f64;
                    if t > 50.0 {
                        p.tjmax = t;
                    }
                }
            }
            PawnState::Open(Box::new(p))
        }
    }

    fn call(&self, name: &[u8], arg: u64) -> Option<u64> {
        let mut out = 0u64;
        let mut got = 0usize;
        let r =
            unsafe { (self.exec)(self.h, PCSTR(name.as_ptr()), &arg, 1, &mut out, 1, &mut got) };
        (r >= 0 && got >= 1).then_some(out)
    }
    fn msr(&self, msr: u32) -> Option<u64> {
        self.call(b"ioctl_read_msr\0", msr as u64)
    }

    fn temp(&self) -> Option<f64> {
        if self.amd {
            let lock = self
                .pci
                .filter(|m| unsafe { WaitForSingleObject(*m, 20).0 } == 0);
            if self.pci.is_some() && lock.is_none() {
                return None;
            }
            let v = self.call(b"ioctl_read_smn\0", 0x0005_9800);
            if let Some(m) = lock {
                unsafe {
                    let _ = ReleaseMutex(m);
                }
            }
            let v = v? as u32;
            let mut t = ((v >> 21) & 0x7FF) as f64 * 0.125;
            if v & (1 << 19) != 0 {
                t -= 49.0;
            }
            plausible(t)
        } else {
            let v = self.msr(0x1B1)?;
            plausible(self.tjmax - ((v >> 16) & 0x7F) as f64)
        }
    }

    /// Package power from the change in the energy counter since the last read.
    fn power(&mut self) -> Option<f64> {
        let unit = self.unit?;
        let msr = if self.amd { 0xC001_029B } else { 0x611 };
        let now = (self.msr(msr)? & 0xFFFF_FFFF) as u32;
        let at = Instant::now();
        let last = self.energy.replace((now, at));
        let (was, then) = last?;
        let secs = at.duration_since(then).as_secs_f64();
        if secs < 0.2 {
            return None;
        }
        let w = now.wrapping_sub(was) as f64 * unit / secs;
        (0.0..1000.0)
            .contains(&w)
            .then_some((w * 10.0).round() / 10.0)
    }
}

impl Drop for Pawn {
    fn drop(&mut self) {
        unsafe {
            (self.close)(self.h);
            if let Some(m) = self.pci {
                let _ = CloseHandle(m);
            }
        }
    }
}

fn plausible(c: f64) -> Option<f64> {
    (c > 5.0 && c < 125.0).then_some((c * 10.0).round() / 10.0)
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
    pawn: Option<PawnState>,
    nv: Option<Option<Nvml>>,
    gpu: Option<Option<GpuTemp>>,
    acpi: Option<Option<CpuTemp>>,
    drives: Vec<Drive>,
    drives_at: Option<Instant>,
}

impl Sensors {
    /// Forget PawnIO's state, so the next read looks again (after the add-on
    /// is added or removed).
    pub fn recheck(&mut self) {
        self.pawn = None;
    }

    pub fn read(&mut self) -> Readings {
        let mut r = Readings::default();
        let pawn = self.pawn.get_or_insert_with(Pawn::open);
        r.addon = match pawn {
            PawnState::Open(p) => {
                r.cpu_temp = p.temp();
                r.cpu_power = p.power();
                "ok"
            }
            PawnState::Missing => "none",
            PawnState::NeedsAdmin => "admin",
            PawnState::Unsupported => "unsupported",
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
