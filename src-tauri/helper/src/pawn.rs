//! PawnIO: CPU temperature and power (moved here from Aster's sensors.rs in 1.2).
//!
//! PawnIO (pawnio.eu) is a signed driver that runs small checked modules. The
//! helper carries two of them (pawnio/IntelMSR.bin and pawnio/AMDFamily17.bin,
//! from PawnIO.Modules, LGPL 2.1) and only ever reads with them:
//! - Intel: package temperature from IA32_PACKAGE_THERM_STATUS against TjMax,
//!   package power from the RAPL energy counter.
//! - AMD Ryzen (family 17h to 1Ah): Tctl from the SMN thermal register, package
//!   power from the RAPL energy counter. SMN reads take "Global\Access_PCI", the
//!   lock other monitoring tools share.

use std::time::Instant;
use windows::core::{PCSTR, PCWSTR};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HMODULE};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject};

const INTEL_MSR: &[u8] = include_bytes!("../../pawnio/IntelMSR.bin");
const AMD_17: &[u8] = include_bytes!("../../pawnio/AMDFamily17.bin");

/// Is PawnIO installed? Its folder, from its uninstall entry.
pub fn pawnio_dir() -> Option<std::path::PathBuf> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    let hk = RegKey::predef(HKEY_LOCAL_MACHINE);
    let dir = hk
        .open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO")
        .ok()
        .and_then(|k| k.get_value::<String, _>("InstallLocation").ok())
        .map(std::path::PathBuf::from)
        .or_else(|| program_files().map(|p| p.join("PawnIO")))?;
    dir.join("PawnIOLib.dll").exists().then_some(dir)
}

type FnOpen = unsafe extern "system" fn(*mut HANDLE) -> i32;
type FnLoad = unsafe extern "system" fn(HANDLE, *const u8, usize) -> i32;
type FnExec =
    unsafe extern "system" fn(HANDLE, PCSTR, *const u64, usize, *mut u64, usize, *mut usize) -> i32;
type FnClose = unsafe extern "system" fn(HANDLE) -> i32;

pub struct Pawn {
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
// Only used behind the helper's lock.
unsafe impl Send for Pawn {}

pub enum PawnState {
    Open(Box<Pawn>),
    Missing,
    /// PawnIO refused to open (this process isn't SYSTEM or an administrator).
    Denied,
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
    pub fn open() -> PawnState {
        let Some(dir) = pawnio_dir() else {
            return PawnState::Missing;
        };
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
                return PawnState::Denied;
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

    pub fn temp(&self) -> Option<f64> {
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
    pub fn power(&mut self) -> Option<f64> {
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

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// The real Program Files folder, from the registry (only administrators can
/// change it). Never from the environment: when this runs elevated, the
/// environment is the user's, and could point somewhere anyone can write.
pub fn program_files() -> Option<std::path::PathBuf> {
    use winreg::enums::{HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_64KEY};
    use winreg::RegKey;
    RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey_with_flags(
            r"SOFTWARE\Microsoft\Windows\CurrentVersion",
            KEY_READ | KEY_WOW64_64KEY,
        )
        .ok()?
        .get_value::<String, _>("ProgramFilesDir")
        .ok()
        .map(std::path::PathBuf::from)
}
