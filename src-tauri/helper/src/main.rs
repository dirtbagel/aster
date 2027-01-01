//! Aster's sensor helper (1.2): a small Windows service that reads the CPU's
//! temperature and power through PawnIO and hands them to Aster.
//!
//! PawnIO only opens for administrators. Running all of Aster as one would give
//! every page it shows admin rights too, so this helper does that one job and
//! nothing else:
//! - It runs as a service (LocalSystem) from %ProgramFiles%\Aster Sensors, a
//!   folder only administrators can change.
//! - It answers on the local pipe \\.\pipe\AsterSensors. Remote clients are
//!   refused, and signed-in users may only read from it. It never reads from the
//!   pipe, so there is no request to parse: each connection gets one line of
//!   JSON with the readings, then the pipe closes.
//! - It touches the hardware only when asked (Aster asks every 2 seconds while
//!   PC stats or the dashboard shows CPU readings), and is idle otherwise.
//!
//! Run by Aster's installer and Settings › PC stats, always elevated (Windows asks):
//!   aster-sensors.exe --setup     install PawnIO if needed (downloaded and
//!                                 checked, fetch.rs), copy the helper to Program Files,
//!                                 register and start the service
//!   aster-sensors.exe --remove    stop and delete the service and its folder;
//!                                 with --pawnio, uninstall PawnIO too
//! Windows starts it with --service.

#![windows_subsystem = "windows"]

mod fetch;
mod pawn;

// Aster's own use of Windows' encryption, tested here because build.yml tests this crate on Windows.
#[cfg(test)]
#[path = "../../src/seal.rs"]
mod seal;

use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use pawn::{wide, Pawn, PawnState};
use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, GetLastError, LocalFree, ERROR_PIPE_BUSY, ERROR_PIPE_CONNECTED,
    ERROR_SERVICE_ALREADY_RUNNING, ERROR_SERVICE_DOES_NOT_EXIST, HANDLE, HLOCAL,
};
use windows::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::{PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FlushFileBuffers, WriteFile, FILE_FLAGS_AND_ATTRIBUTES,
    FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_GENERIC_READ, FILE_SHARE_NONE, OPEN_EXISTING,
    PIPE_ACCESS_OUTBOUND,
};
use windows::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_BYTE,
    PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
};
use windows::Win32::System::Services::*;

/// The helper's own version, sent with every reading so Aster can tell when
/// the installed copy is older than the one it came with.
const VERSION: &str = env!("CARGO_PKG_VERSION");
const NAME: &str = "AsterSensors";
const PIPE: &str = r"\\.\pipe\AsterSensors";
/// SYSTEM and administrators: everything; interactive (signed-in) users: read.
const PIPE_SDDL: &str = "D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GR;;;IU)";
/// At most this many answers at once; more wait their turn.
const INSTANCES: u32 = 4;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |a: &str| args.iter().any(|x| x == a);
    let r = if has("--service") {
        run_service()
    } else if has("--setup") {
        setup()
    } else if has("--remove") {
        remove(has("--pawnio"))
    } else {
        Err(1)
    };
    match r {
        Ok(()) => ExitCode::SUCCESS,
        Err(code) => ExitCode::from(code),
    }
}

// ---------- Readings ----------

struct Reader {
    pawn: Option<PawnState>,
    /// When PawnIO was last looked for, so a missing one is looked for again now and then.
    looked: Option<Instant>,
}

impl Reader {
    fn line(&mut self) -> String {
        if matches!(
            self.pawn,
            Some(PawnState::Missing) | Some(PawnState::Denied)
        ) && self
            .looked
            .is_some_and(|t| t.elapsed() > Duration::from_secs(30))
        {
            self.pawn = None;
        }
        if self.pawn.is_none() {
            self.looked = Some(Instant::now());
        }
        let (addon, temp, power) = match self.pawn.get_or_insert_with(Pawn::open) {
            PawnState::Open(p) => ("ok", p.temp(), p.power()),
            PawnState::Missing => ("none", None, None),
            PawnState::Denied => ("denied", None, None),
            PawnState::Unsupported => ("unsupported", None, None),
        };
        let n = |v: Option<f64>| v.map_or("null".to_string(), |v| format!("{v:.1}"));
        format!(
            "{{\"v\":1,\"version\":\"{VERSION}\",\"addon\":\"{addon}\",\"cpuTemp\":{},\"cpuPower\":{}}}\n",
            n(temp),
            n(power)
        )
    }
}

// ---------- The pipe ----------

static STOP: AtomicBool = AtomicBool::new(false);

fn serve() {
    let reader = Arc::new(Mutex::new(Reader {
        pawn: None,
        looked: None,
    }));
    let mut sd = PSECURITY_DESCRIPTOR::default();
    let sddl = wide(PIPE_SDDL);
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            PCWSTR(sddl.as_ptr()),
            SDDL_REVISION_1,
            &mut sd,
            None,
        )
    }
    .is_err()
    {
        return;
    }
    let sa = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: sd.0,
        bInheritHandle: false.into(),
    };
    let name = wide(PIPE);
    let mut first = true;
    while !STOP.load(Ordering::Relaxed) {
        // The first instance must be ours: if something else already made a pipe
        // by this name, wait and try again rather than share it.
        let flags = if first {
            PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE
        } else {
            PIPE_ACCESS_OUTBOUND
        };
        let h = unsafe {
            CreateNamedPipeW(
                PCWSTR(name.as_ptr()),
                flags,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                INSTANCES,
                512,
                0,
                0,
                Some(&sa),
            )
        };
        if h.is_invalid() {
            let busy = unsafe { GetLastError() } == ERROR_PIPE_BUSY;
            std::thread::sleep(Duration::from_millis(if busy { 100 } else { 5000 }));
            continue;
        }
        first = false;
        let connected = unsafe { ConnectNamedPipe(h, None) }.is_ok()
            || unsafe { GetLastError() } == ERROR_PIPE_CONNECTED;
        if STOP.load(Ordering::Relaxed) || !connected {
            unsafe {
                let _ = CloseHandle(h);
            }
            continue;
        }
        // Answer on a thread of its own, so a client that never reads can't hold
        // up the others (at most INSTANCES of these exist at once).
        let reader = reader.clone();
        let h = SendHandle(h);
        std::thread::spawn(move || {
            let h = h;
            let line = reader.lock().map(|mut r| r.line()).unwrap_or_default();
            unsafe {
                let mut wrote = 0u32;
                let _ = WriteFile(h.0, Some(line.as_bytes()), Some(&mut wrote), None);
                let _ = FlushFileBuffers(h.0);
                let _ = DisconnectNamedPipe(h.0);
                let _ = CloseHandle(h.0);
            }
        });
    }
    unsafe {
        let _ = LocalFree(Some(HLOCAL(sd.0)));
    }
}

struct SendHandle(HANDLE);
unsafe impl Send for SendHandle {}

/// Wake the pipe loop so it sees STOP.
fn poke() {
    let name = wide(PIPE);
    if let Ok(h) = unsafe {
        CreateFileW(
            PCWSTR(name.as_ptr()),
            FILE_GENERIC_READ.0,
            FILE_SHARE_NONE,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(0),
            None,
        )
    } {
        unsafe {
            let _ = CloseHandle(h);
        }
    }
}

// ---------- The service ----------

static STATUS: OnceLock<usize> = OnceLock::new();

fn set_state(state: SERVICE_STATUS_CURRENT_STATE) {
    let Some(&h) = STATUS.get() else { return };
    let status = SERVICE_STATUS {
        dwServiceType: SERVICE_WIN32_OWN_PROCESS,
        dwCurrentState: state,
        dwControlsAccepted: if state == SERVICE_RUNNING {
            SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN
        } else {
            0
        },
        dwWaitHint: 3000,
        ..Default::default()
    };
    unsafe {
        let _ = SetServiceStatus(SERVICE_STATUS_HANDLE(h as *mut c_void), &status);
    }
}

unsafe extern "system" fn control(code: u32, _: u32, _: *mut c_void, _: *mut c_void) -> u32 {
    if code == SERVICE_CONTROL_STOP || code == SERVICE_CONTROL_SHUTDOWN {
        set_state(SERVICE_STOP_PENDING);
        STOP.store(true, Ordering::Relaxed);
        poke();
    }
    0
}

unsafe extern "system" fn service_main(_: u32, _: *mut PWSTR) {
    let name = wide(NAME);
    let Ok(h) = RegisterServiceCtrlHandlerExW(PCWSTR(name.as_ptr()), Some(control), None) else {
        return;
    };
    let _ = STATUS.set(h.0 as usize);
    set_state(SERVICE_RUNNING);
    serve();
    set_state(SERVICE_STOPPED);
}

fn run_service() -> Result<(), u8> {
    let mut name = wide(NAME);
    let table = [
        SERVICE_TABLE_ENTRYW {
            lpServiceName: PWSTR(name.as_mut_ptr()),
            lpServiceProc: Some(service_main),
        },
        SERVICE_TABLE_ENTRYW::default(),
    ];
    unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) }.map_err(|_| 1)
}

// ---------- Setting up and removing ----------

/// %ProgramFiles%\Aster Sensors: only administrators can change what's in it.
fn home() -> Option<PathBuf> {
    Some(pawn::program_files()?.join("Aster Sensors"))
}

struct Sc(SC_HANDLE);
impl Drop for Sc {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseServiceHandle(self.0);
        }
    }
}

fn manager() -> Result<Sc, u8> {
    unsafe { OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_ALL_ACCESS) }
        .map(Sc)
        .map_err(|_| 3)
}

fn open_service(scm: &Sc) -> Option<Sc> {
    let name = wide(NAME);
    unsafe { OpenServiceW(scm.0, PCWSTR(name.as_ptr()), SERVICE_ALL_ACCESS) }
        .ok()
        .map(Sc)
}

/// Stop the service and wait (up to 10 seconds) until it has.
fn stop(svc: &Sc) {
    let mut status = SERVICE_STATUS::default();
    unsafe {
        let _ = ControlService(svc.0, SERVICE_CONTROL_STOP, &mut status);
    }
    for _ in 0..100 {
        if unsafe { QueryServiceStatus(svc.0, &mut status) }.is_err()
            || status.dwCurrentState == SERVICE_STOPPED
        {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Run a program and wait for it; Ok for 0, and 3010 (done, after a restart).
fn run(exe: &Path, args: &[&str]) -> Result<(), u8> {
    let code = std::process::Command::new(exe)
        .args(args)
        .status()
        .map_err(|_| 2u8)?
        .code()
        .unwrap_or(1);
    if code == 0 || code == 3010 {
        Ok(())
    } else {
        Err(2)
    }
}

fn setup() -> Result<(), u8> {
    let me = std::env::current_exe().map_err(|_| 1u8)?;
    let dir = home().ok_or(4u8)?;
    // 1. PawnIO, from its own setup
    if pawn::pawnio_dir().is_none() {
        let setup = fetch::pawnio_setup(&dir)?;
        let done = run(&setup, &["-install", "-silent"]);
        let _ = std::fs::remove_file(&setup);
        if done.is_err() {
            let _ = std::fs::remove_dir(&dir); // only if there's nothing else in it
        }
        done?;
    }
    // 2. The helper itself, where only administrators can change it
    let exe = dir.join("aster-sensors.exe");
    let scm = manager()?;
    let existing = open_service(&scm);
    if let Some(svc) = &existing {
        stop(svc);
    }
    std::fs::create_dir_all(&dir).map_err(|_| 4u8)?;
    if me != exe {
        // The old copy may take a moment to let go after the service stops.
        let mut copied = false;
        for _ in 0..20 {
            if std::fs::copy(&me, &exe).is_ok() {
                copied = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        if !copied {
            return Err(4);
        }
    }
    // 3. The service: starts with Windows, runs as LocalSystem
    let svc = match existing {
        Some(svc) => svc,
        None => {
            let name = wide(NAME);
            let shown = wide("Aster sensors");
            let cmd = wide(&format!("\"{}\" --service", exe.display()));
            let svc = unsafe {
                CreateServiceW(
                    scm.0,
                    PCWSTR(name.as_ptr()),
                    PCWSTR(shown.as_ptr()),
                    SERVICE_ALL_ACCESS,
                    SERVICE_WIN32_OWN_PROCESS,
                    SERVICE_AUTO_START,
                    SERVICE_ERROR_NORMAL,
                    PCWSTR(cmd.as_ptr()),
                    PCWSTR::null(),
                    None,
                    PCWSTR::null(),
                    PCWSTR::null(),
                    PCWSTR::null(),
                )
            }
            .map(Sc)
            .map_err(|_| 5u8)?;
            let mut about = wide(
                "Reads the CPU's temperature and power for Aster through PawnIO. \
                 Removed with Aster, or in Aster's Settings > PC stats.",
            );
            let desc = SERVICE_DESCRIPTIONW {
                lpDescription: PWSTR(about.as_mut_ptr()),
            };
            unsafe {
                let _ = ChangeServiceConfig2W(
                    svc.0,
                    SERVICE_CONFIG_DESCRIPTION,
                    Some(&desc as *const _ as *const c_void),
                );
            }
            svc
        }
    };
    match unsafe { StartServiceW(svc.0, None) } {
        Ok(()) => Ok(()),
        Err(_) if unsafe { GetLastError() } == ERROR_SERVICE_ALREADY_RUNNING => Ok(()),
        Err(_) => Err(6),
    }
}

fn remove(pawnio: bool) -> Result<(), u8> {
    let scm = manager()?;
    if let Some(svc) = open_service(&scm) {
        stop(&svc);
        if unsafe { DeleteService(svc.0) }.is_err()
            && unsafe { GetLastError() } != ERROR_SERVICE_DOES_NOT_EXIST
        {
            return Err(5);
        }
    }
    if let Some(dir) = home() {
        let me = std::env::current_exe().ok();
        for _ in 0..20 {
            let exe = dir.join("aster-sensors.exe");
            if me.as_deref() == Some(exe.as_path()) {
                break; // never run from there; just in case, leave it
            }
            if !dir.exists() || std::fs::remove_dir_all(&dir).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }
    if pawnio {
        if let Some(dir) = pawn::pawnio_dir() {
            run(&dir.join("uninstall.exe"), &["-uninstall", "-silent"])?;
        }
    }
    Ok(())
}
