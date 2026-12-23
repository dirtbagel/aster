//! Audio visualizer feed. Listens only to the app the player is showing
//! (Spotify, a browser…) through Windows' per-app loopback capture, so other
//! sounds, calls and games don't move the bars. Nothing is recorded or
//! stored: it runs an FFT and sends the window a few dozen band levels about
//! 30 times a second, and only while the window asks for it.

use crate::bell::Bell;
use crate::volume::APP_PID;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use windows::core::{implement, IUnknown, Interface, HRESULT};
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Media::Audio::{
    ActivateAudioInterfaceAsync, IActivateAudioInterfaceAsyncOperation,
    IActivateAudioInterfaceCompletionHandler, IActivateAudioInterfaceCompletionHandler_Impl,
    IAudioCaptureClient, IAudioClient, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
    AUDCLNT_STREAMFLAGS_LOOPBACK, AUDIOCLIENT_ACTIVATION_PARAMS, AUDIOCLIENT_ACTIVATION_PARAMS_0,
    AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS,
    PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE, VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
    WAVEFORMATEX,
};
use windows::Win32::System::Com::StructuredStorage::{
    PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
};
use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemAlloc, BLOB, COINIT_MULTITHREADED};
use windows::Win32::System::Threading::CreateEventW;
use windows::Win32::System::Variant::VT_BLOB;

static ON: AtomicBool = AtomicBool::new(false);
/// Rung when the visualizer is wanted or not, or the app making the sound changes.
pub static BELL: Bell = Bell::new();

const N: usize = 2048; // FFT size
pub const BANDS: usize = 40;
const FRAME: Duration = Duration::from_millis(33);
const RATE: u32 = 48_000;
const CHANNELS: u16 = 2;

/// Someone wants the levels: the window's visualizer, or a phone (link.rs).
fn wanted() -> bool {
    ON.load(Ordering::Relaxed) || crate::link::PHONE_VIZ.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn viz_enable(on: bool) {
    ON.store(on, Ordering::Relaxed);
    BELL.ring();
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let mut cleared = true;
        // Capture that keeps failing for the same app (older Windows, or an app
        // Windows won't let us hear) is tried less and less often, up to every
        // 30 seconds, instead of every second for as long as the bars show.
        let mut failed: (u32, u32) = (0, 0); // (pid, failures in a row)
        loop {
            let pid = APP_PID.load(Ordering::Relaxed);
            if wanted() && pid != 0 {
                // Returns when switched off, when the app changes, or on failure.
                cleared = false;
                if failed.0 != pid {
                    failed = (pid, 0);
                }
                if capture(&app, pid).is_err() {
                    // Listening can end part way (a device unplugged): the last levels must not stay up.
                    let _ = app.emit("viz", vec![0u8; BANDS]);
                    crate::link::viz(&app, &[0u8; BANDS]);
                    failed.1 = failed.1.saturating_add(1);
                    let secs = 1u64 << (failed.1 - 1).min(5);
                    rest(Duration::from_secs(secs.min(30)), pid);
                } else {
                    failed.1 = 0;
                }
                // Never straight back into a capture that just ended.
                std::thread::sleep(Duration::from_millis(200));
                continue;
            }
            if !cleared {
                let _ = app.emit("viz", vec![0u8; BANDS]);
                cleared = true;
            }
            BELL.wait(Duration::from_secs(30));
        }
    });
}

/// Wait, but stop early when the visualizer is switched off or the app changes.
fn rest(total: Duration, pid: u32) {
    let until = Instant::now() + total;
    while Instant::now() < until && wanted() && APP_PID.load(Ordering::Relaxed) == pid {
        BELL.wait(until.saturating_duration_since(Instant::now()));
    }
}

/// Windows calls this when the audio client for the process is ready.
#[implement(IActivateAudioInterfaceCompletionHandler)]
struct Activated;

static ACTIVATED: AtomicBool = AtomicBool::new(false);

impl IActivateAudioInterfaceCompletionHandler_Impl for Activated_Impl {
    fn ActivateCompleted(
        &self,
        _op: windows::core::Ref<'_, IActivateAudioInterfaceAsyncOperation>,
    ) -> windows::core::Result<()> {
        ACTIVATED.store(true, Ordering::SeqCst);
        Ok(())
    }
}

struct Stream {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    event: HANDLE,
    channels: usize,
    float: bool,
    bits: u16,
    rate: f32,
    pid: u32,
}

impl Drop for Stream {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
            let _ = CloseHandle(self.event);
        }
    }
}

/// An audio client that hears only `pid` and the processes it started.
unsafe fn open(pid: u32) -> windows::core::Result<Stream> {
    let params = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: pid,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    };
    // Windows may free this block itself once activation is done, so it has to
    // come from the COM allocator rather than the stack.
    let blob = CoTaskMemAlloc(std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>())
        as *mut AUDIOCLIENT_ACTIVATION_PARAMS;
    if blob.is_null() {
        return Err(windows::core::Error::from(HRESULT(0x8007_000Eu32 as i32))); // E_OUTOFMEMORY
    }
    blob.write(params);
    let prop = PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: std::mem::ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_BLOB,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 {
                    blob: BLOB {
                        cbSize: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
                        pBlobData: blob as *mut u8,
                    },
                },
            }),
        },
    };
    ACTIVATED.store(false, Ordering::SeqCst);
    let handler: IActivateAudioInterfaceCompletionHandler = Activated.into();
    let op = ActivateAudioInterfaceAsync(
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
        &IAudioClient::IID,
        Some(&prop),
        &handler,
    )?;
    let t = Instant::now();
    while !ACTIVATED.load(Ordering::SeqCst) {
        if t.elapsed() > Duration::from_secs(3) {
            return Err(windows::core::Error::from(HRESULT(0x8000_000Au32 as i32)));
            // E_PENDING
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let mut hr = HRESULT(0);
    let mut unk: Option<IUnknown> = None;
    op.GetActivateResult(&mut hr, &mut unk)?;
    hr.ok()?;
    let client: IAudioClient = unk
        .ok_or_else(|| windows::core::Error::from(HRESULT(0x8000_4005u32 as i32)))?
        .cast()?;

    // Per-app capture has no mix format of its own; ask for 32-bit float stereo.
    let fmt = WAVEFORMATEX {
        wFormatTag: 3, // WAVE_FORMAT_IEEE_FLOAT
        nChannels: CHANNELS,
        nSamplesPerSec: RATE,
        nAvgBytesPerSec: RATE * CHANNELS as u32 * 4,
        nBlockAlign: CHANNELS * 4,
        wBitsPerSample: 32,
        cbSize: 0,
    };
    client.Initialize(
        AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK
            | AUDCLNT_STREAMFLAGS_EVENTCALLBACK
            | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
        2_000_000,
        0,
        &fmt,
        None,
    )?;
    let event = CreateEventW(None, false, false, None)?;
    let capture: IAudioCaptureClient = match client.GetService() {
        Ok(c) => c,
        Err(e) => {
            let _ = CloseHandle(event);
            return Err(e);
        }
    };
    let s = Stream {
        client,
        capture,
        event,
        channels: CHANNELS as usize,
        float: true,
        bits: 32,
        rate: RATE as f32,
        pid,
    };
    s.client.SetEventHandle(s.event)?;
    s.client.Start()?;
    Ok(s)
}

fn capture(app: &AppHandle, pid: u32) -> windows::core::Result<()> {
    let s = unsafe { open(pid)? };
    let mut ring = vec![0f32; N];
    let mut w = 0usize; // write position
    let window: Vec<f32> = (0..N)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / (N - 1) as f32).cos())
        .collect();
    let edges = band_edges(s.rate);
    let mut quiet_frames = 0u32;
    // Silence is sent once, not 30 times a second, so a quiet stretch costs the page nothing.
    let mut sent_silence = false;
    // Automatic gain: levels are relative to the recent loudest band, so the
    // bars move the same whether the app plays loud or quiet.
    let mut ref_db = -60f32;

    let result = loop {
        let t0 = Instant::now();
        if !wanted() {
            break Ok(());
        }
        // The player switched apps, or the app's audio moved to another process.
        if APP_PID.load(Ordering::Relaxed) != s.pid {
            break Ok(());
        }
        let mut got = false;
        loop {
            let n = unsafe { s.capture.GetNextPacketSize() }?;
            if n == 0 {
                break;
            }
            let mut data: *mut u8 = std::ptr::null_mut();
            let mut frames = 0u32;
            let mut flags = 0u32;
            unsafe {
                s.capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, None)?
            };
            let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
            for i in 0..frames as usize {
                let mut sum = 0f32;
                if !silent && !data.is_null() {
                    for c in 0..s.channels {
                        let k = i * s.channels + c;
                        sum += unsafe {
                            if s.float && s.bits == 32 {
                                std::ptr::read_unaligned((data as *const f32).add(k))
                            } else if s.bits == 16 {
                                std::ptr::read_unaligned((data as *const i16).add(k)) as f32
                                    / 32768.0
                            } else if s.bits == 32 {
                                std::ptr::read_unaligned((data as *const i32).add(k)) as f32
                                    / 2147483648.0
                            } else {
                                0.0
                            }
                        };
                    }
                }
                ring[w] = sum / s.channels as f32;
                w = (w + 1) % N;
            }
            unsafe { s.capture.ReleaseBuffer(frames)? };
            got = true;
        }

        // Loopback sends nothing at all while the speakers are silent.
        if !got {
            quiet_frames += 1;
        } else {
            quiet_frames = 0;
        }
        let levels: Vec<u8> = if quiet_frames > 3 {
            vec![0; BANDS]
        } else {
            let db = spectrum(&ring, w, &window, &edges);
            let top = db.iter().cloned().fold(-200f32, f32::max);
            ref_db = if top > ref_db {
                top
            } else {
                (ref_db - 0.08).max(top).max(-90.0)
            };
            if top < -95.0 {
                vec![0; BANDS]
            } else {
                const RANGE: f32 = 42.0;
                db.iter()
                    .map(|d| (((d - (ref_db - RANGE)) / RANGE).clamp(0.0, 1.0) * 255.0) as u8)
                    .collect()
            }
        };
        let silence = levels.iter().all(|&v| v == 0);
        if !(silence && sent_silence) {
            crate::link::viz(app, &levels);
            // The window only hears while its own visualizer is on.
            if ON.load(Ordering::Relaxed) {
                let _ = app.emit("viz", levels);
            }
        }
        sent_silence = silence;

        if let Some(rest) = FRAME.checked_sub(t0.elapsed()) {
            std::thread::sleep(rest);
        }
    };
    let _ = app.emit("viz", vec![0u8; BANDS]);
    result
}

/// FFT bin ranges for log-spaced bands from 35 Hz to 16 kHz.
fn band_edges(rate: f32) -> Vec<(usize, usize)> {
    let (lo, hi) = (35f32, 16_000f32.min(rate / 2.0 - 1.0));
    let bin = rate / N as f32;
    let mut out = Vec::with_capacity(BANDS);
    let mut prev_end = 1usize;
    for b in 0..BANDS {
        let f0 = lo * (hi / lo).powf(b as f32 / BANDS as f32);
        let f1 = lo * (hi / lo).powf((b + 1) as f32 / BANDS as f32);
        // Low bands are narrower than one bin; give each its own bin instead of repeating one.
        let start = ((f0 / bin) as usize).max(prev_end);
        let end = ((f1 / bin).ceil() as usize).max(start + 1).min(N / 2);
        prev_end = end;
        out.push((start, end));
    }
    out
}

fn spectrum(ring: &[f32], w: usize, window: &[f32], edges: &[(usize, usize)]) -> Vec<f32> {
    let mut re = vec![0f32; N];
    let mut im = vec![0f32; N];
    for i in 0..N {
        re[i] = ring[(w + i) % N] * window[i];
    }
    fft(&mut re, &mut im);
    let n = edges.len();
    edges
        .iter()
        .enumerate()
        .map(|(b, &(s, e))| {
            let mut peak = 0f32;
            for k in s..e {
                peak = peak.max((re[k] * re[k] + im[k] * im[k]).sqrt());
            }
            // Normalize and tilt up the highs (music is bass-heavy); in dB.
            let mag = peak * 2.0 / N as f32 * (1.0 + 3.0 * b as f32 / n as f32);
            20.0 * mag.max(1e-9).log10()
        })
        .collect()
}

/// In-place iterative radix-2 FFT.
fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * std::f32::consts::PI / len as f32;
        let (wr, wi) = (ang.cos(), ang.sin());
        for start in (0..n).step_by(len) {
            let (mut cr, mut ci) = (1f32, 0f32);
            for k in 0..len / 2 {
                let (a, b) = (start + k, start + k + len / 2);
                let (tr, ti) = (re[b] * cr - im[b] * ci, re[b] * ci + im[b] * cr);
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
                let ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
        }
        len <<= 1;
    }
}
