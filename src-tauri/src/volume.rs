//! Volume of the app that's playing (its slider in the Windows volume mixer),
//! through Core Audio's per-app audio sessions. If that app has no audio
//! session we can match, it falls back to the Windows master volume.
//! Windows announces changes made elsewhere (volume_watch.rs), so they show up here
//! too; a small thread reads them, and looks by itself only now and then.

use crate::volume_watch::{Devices, Teller, Watch};
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use windows::core::{Interface, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eConsole, eRender, AudioSessionStateActive, AudioSessionStateExpired, IAudioSessionControl2,
    IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
    DEVICE_STATE_ACTIVE,
};
use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};

/// Back-up times, for a change Windows didn't announce: reading the level, and looking
/// up devices and sessions again. The second of each is while nobody can see the player.
const READ: [Duration; 2] = [Duration::from_secs(5), Duration::from_secs(15)];
const SCAN: [Duration; 2] = [Duration::from_secs(15), Duration::from_secs(45)];
/// Announcements come in bursts (a fade, an app opening): read once per this long.
const GATHER: Duration = Duration::from_millis(60);
const SOON: Duration = Duration::from_millis(300);

pub(crate) enum Cmd {
    /// A volume or mute changed.
    Changed,
    /// A device or session came or went, or another app is being shown.
    Rescan,
    Set {
        level: Option<f32>,
        muted: Option<bool>,
        /// Whose volume it is meant for (`scope` and `app` of [`VolState`]); None means whichever is there.
        whose: Option<(String, String)>,
    },
}

pub struct Volume(Mutex<Sender<Cmd>>);

/// Process making the shown app's sound (0 if none found), for the visualizer.
pub static APP_PID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// The media source being shown: (app id from Windows, friendly name).
static TARGET: Mutex<(String, String)> = Mutex::new((String::new(), String::new()));

static TELLER: OnceLock<Teller> = OnceLock::new();

/// Called by the media thread with the source it's showing.
pub fn set_target(id: &str, name: &str) {
    if let Ok(mut t) = TARGET.lock() {
        if t.0 == id {
            return;
        }
        *t = (id.to_string(), name.to_string());
    }
    if let Some(t) = TELLER.get() {
        t.rescan();
    }
}

#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
struct VolState {
    available: bool,
    level: f32,
    muted: bool,
    /// "app" when it's the playing app's own volume, "system" for the master volume.
    scope: &'static str,
    app: String,
}

#[tauri::command]
pub fn volume_set(
    level: Option<f32>,
    muted: Option<bool>,
    scope: Option<String>,
    app: Option<String>,
    state: State<Volume>,
) -> Result<(), String> {
    state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .send(Cmd::Set {
            level,
            muted,
            whose: scope.map(|s| (s, app.unwrap_or_default())),
        })
        .map_err(|e| e.to_string())
}

pub fn spawn(app: AppHandle) -> Volume {
    let (tx, rx) = mpsc::channel();
    let teller = Teller::new(tx.clone());
    let _ = TELLER.set(teller.clone());
    std::thread::spawn(move || {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        run(app, rx, teller);
    });
    Volume(Mutex::new(tx))
}

fn enumerator() -> Option<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok() }
}

fn endpoint() -> Option<IAudioEndpointVolume> {
    unsafe {
        let dev = enumerator()?
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .ok()?;
        dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).ok()
    }
}

/// The exe file name and (for Store apps) the app id of a process, lowercased.
fn process_info(pid: u32) -> Option<(String, Option<String>)> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let exe =
            QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
                .ok()
                .map(|_| {
                    let path = String::from_utf16_lossy(&buf[..len as usize]);
                    path.rsplit('\\').next().unwrap_or("").to_lowercase()
                });
        let mut ilen = buf.len() as u32;
        let aumid = (GetApplicationUserModelId(h, &mut ilen, Some(PWSTR(buf.as_mut_ptr())))
            == ERROR_SUCCESS)
            .then(|| {
                String::from_utf16_lossy(&buf[..ilen.saturating_sub(1) as usize]).to_lowercase()
            });
        let _ = CloseHandle(h);
        Some((exe?, aumid))
    }
}

/// Does this process belong to the media source with app id `target` (lowercased)?
/// Windows gives desktop apps an id like "Spotify.exe" and Store apps one like
/// "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"; browsers use names like "MSEdge".
fn matches(target: &str, exe: &str, aumid: Option<&str>) -> bool {
    if aumid == Some(target) {
        return true;
    }
    if target == exe || target.ends_with(&format!("\\{exe}")) {
        return true;
    }
    let stem = exe.strip_suffix(".exe").unwrap_or(exe);
    stem.len() >= 4 && target.contains(stem)
}

/// Every live audio session, on any output device, that belongs to the target app.
fn app_sessions(target: &str, watch: &mut Watch) -> Vec<ISimpleAudioVolume> {
    let mut out = Vec::new();
    let mut first_pid = 0u32;
    if target.is_empty() {
        set_pid(0);
        return out;
    }
    let me = std::process::id();
    unsafe {
        let Some(en) = enumerator() else { return out };
        let Ok(devs) = en.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) else {
            return out;
        };
        // Prefer the session that is actually playing when the app has several.
        let mut active_pid = 0u32;
        for i in 0..devs.GetCount().unwrap_or(0) {
            let Ok(dev) = devs.Item(i) else { continue };
            let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(list) = mgr.GetSessionEnumerator() else {
                continue;
            };
            // After GetSessionEnumerator, as Windows needs for it to announce new ones.
            watch.sessions_of(&mgr);
            for j in 0..list.GetCount().unwrap_or(0) {
                let Ok(ctl) = list.GetSession(j) else {
                    continue;
                };
                if ctl
                    .GetState()
                    .map(|s| s == AudioSessionStateExpired)
                    .unwrap_or(true)
                {
                    continue;
                }
                let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                let pid = ctl2.GetProcessId().unwrap_or(0);
                if pid == 0 || pid == me {
                    continue;
                }
                let Some((exe, aumid)) = process_info(pid) else {
                    continue;
                };
                if matches(target, &exe, aumid.as_deref()) {
                    if first_pid == 0 {
                        first_pid = pid;
                    }
                    if active_pid == 0
                        && ctl
                            .GetState()
                            .map(|s| s == AudioSessionStateActive)
                            .unwrap_or(false)
                    {
                        active_pid = pid;
                    }
                    watch.session(&ctl);
                    if let Ok(v) = ctl.cast::<ISimpleAudioVolume>() {
                        out.push(v);
                    }
                }
            }
        }
        if active_pid != 0 {
            first_pid = active_pid;
        }
    }
    set_pid(first_pid);
    out
}

fn set_pid(pid: u32) {
    if APP_PID.swap(pid, Ordering::Relaxed) != pid {
        crate::viz::BELL.ring();
    }
}

fn run(app: AppHandle, rx: Receiver<Cmd>, teller: Teller) {
    let mut watch = Watch::new(&teller);
    let _devices = Devices::new(enumerator(), &teller); // for as long as Aster runs
    let mut ep: Option<IAudioEndpointVolume> = None;
    let mut sessions: Vec<ISimpleAudioVolume> = Vec::new();
    let mut target = String::new();
    // Devices and sessions come and go (headphones plugged in, an app starting
    // to play), so look them up again now and then.
    // None: due now. (Counting back from now fails in the first minute after the PC starts.)
    let mut scan_at: Option<Instant> = None;
    let mut last: Option<VolState> = None;
    let mut again = true; // look again soon: the first look, or a session just went away
    let mut set_at: Option<Instant> = None;

    loop {
        let unseen = usize::from(!crate::seen::SEEN.load(Ordering::Relaxed));
        let cmd = rx.recv_timeout(if again { SOON } else { READ[unseen] });
        again = false;
        if let Err(mpsc::RecvTimeoutError::Disconnected) = cmd {
            return;
        }
        let mut rescan = false;
        if let Ok(Cmd::Changed | Cmd::Rescan) = &cmd {
            // Not while the slider here is being dragged, which would make it lag.
            if set_at.is_none_or(|t| t.elapsed() > Duration::from_millis(500)) {
                std::thread::sleep(GATHER);
            }
            rescan = teller.heard();
        }
        let (id, name) = TARGET.lock().map(|t| t.clone()).unwrap_or_default();
        let id = id.to_lowercase();
        if rescan || id != target || scan_at.is_none_or(|t| t.elapsed() > SCAN[unseen]) {
            target = id;
            watch.clear(); // the old announcements stop before the new ones start
            sessions = app_sessions(&target, &mut watch);
            ep = endpoint();
            if let Some(e) = &ep {
                watch.endpoint(e);
            }
            scan_at = Some(Instant::now());
        }

        let mut force = false;
        if let Ok(Cmd::Set {
            level,
            muted,
            whose,
        }) = &cmd
        {
            // The player may have closed since the page sent this: a level meant for one app
            // must not land on another, or on the whole PC.
            let here = if sessions.is_empty() {
                ("system", "")
            } else {
                ("app", name.as_str())
            };
            let meant = whose
                .as_ref()
                .is_none_or(|(s, a)| (s.as_str(), a.as_str()) == here);
            if meant {
                set_at = Some(Instant::now());
            }
            unsafe {
                if !meant {
                    // Nothing is changed; the page is told what is there now.
                } else if !sessions.is_empty() {
                    for s in &sessions {
                        if let Some(l) = level {
                            let _ = s.SetMasterVolume(l.clamp(0.0, 1.0), std::ptr::null());
                            // Turning it up from muted should be heard.
                            if *l > 0.0 && muted.is_none() {
                                let _ = s.SetMute(false, std::ptr::null());
                            }
                        }
                        if let Some(m) = muted {
                            let _ = s.SetMute(*m, std::ptr::null());
                        }
                    }
                } else if let Some(e) = &ep {
                    if let Some(l) = level {
                        let _ = e.SetMasterVolumeLevelScalar(l.clamp(0.0, 1.0), std::ptr::null());
                        if *l > 0.0 && muted.is_none() {
                            let _ = e.SetMute(false, std::ptr::null());
                        }
                    }
                    if let Some(m) = muted {
                        let _ = e.SetMute(*m, std::ptr::null());
                    }
                }
            }
            // An empty set asks for the current state.
            force = !meant || (level.is_none() && muted.is_none());
        }

        let read_app = sessions.first().and_then(|s| unsafe {
            Some(VolState {
                available: true,
                level: s.GetMasterVolume().ok()?,
                muted: s.GetMute().ok()?.as_bool(),
                scope: "app",
                app: name.clone(),
            })
        });
        if read_app.is_none() && !sessions.is_empty() {
            sessions.clear(); // the session went away; rescan next time
            scan_at = None;
            again = true;
        }
        let now = read_app
            .or_else(|| {
                ep.as_ref().and_then(|e| unsafe {
                    Some(VolState {
                        available: true,
                        level: e.GetMasterVolumeLevelScalar().ok()?,
                        muted: e.GetMute().ok()?.as_bool(),
                        scope: "system",
                        app: String::new(),
                    })
                })
            })
            .unwrap_or_else(|| {
                ep = None;
                VolState {
                    available: false,
                    level: 0.0,
                    muted: false,
                    scope: "system",
                    app: String::new(),
                }
            });
        if force || last.as_ref() != Some(&now) {
            let _ = app.emit("volume", now.clone());
            last = Some(now);
        }
    }
}
