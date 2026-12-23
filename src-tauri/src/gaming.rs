//! Gaming extras: the PC dashboard and overlay ticker windows, and CPU and GPU
//! temperatures for the ticker and the phone link's hot PC notice.
//!
//! - Temperatures are read every 3 seconds, and only while the page asks for them
//!   (`temps_enable`: while the ticker shows, or during a game with the phone link on). Nothing runs otherwise.
//!   - GPU: the adapter's performance data from the graphics kernel
//!     (D3DKMTQueryAdapterInfo, KMTQAITYPE_ADAPTERPERFDATA), the same reading Task
//!     Manager shows as "GPU temperature". Works with any vendor on Windows 10 2004
//!     and later, with no driver or admin rights.
//!   - CPU: the hottest ACPI thermal zone ("Thermal Zone Information" performance
//!     counter). Windows has no other way to read it without a kernel driver, and
//!     some motherboards don't report it; then the CPU shows as unknown.
//! - The dashboard and the ticker are windows of their own, made when
//!   needed and closed (not hidden) when not, so they cost nothing while off.
//!   The ticker can't be focused or clicked, so it never takes input from a game.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use windows::core::PCWSTR;
use windows::Wdk::Graphics::Direct3D::{
    D3DKMTCloseAdapter, D3DKMTOpenAdapterFromLuid, D3DKMTQueryAdapterInfo, D3DKMT_ADAPTER_PERFDATA,
    D3DKMT_CLOSEADAPTER, D3DKMT_OPENADAPTERFROMLUID, D3DKMT_QUERYADAPTERINFO,
    KMTQAITYPE_ADAPTERPERFDATA,
};
use windows::Win32::Foundation::LUID;
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhOpenQueryW, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY,
    PDH_MORE_DATA,
};

/// What every Aster window asks of its web view, and the same as the main window's
/// `additionalBrowserArgs` in tauri.conf.json: windows that share one web view must ask for
/// exactly the same, or the second one fails to open. The first part is Tauri's usual set
/// (no pop-up text menu, no SmartScreen check on local pages); the second lets the welcome
/// sound play at start-up before anything has been clicked.
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

// ---------- Temperatures ----------

static WANT_TEMPS: AtomicBool = AtomicBool::new(false);
static TEMPS_BELL: crate::bell::Bell = crate::bell::Bell::new();

#[tauri::command]
pub fn temps_enable(on: bool) {
    WANT_TEMPS.store(on, Ordering::Relaxed);
    if on {
        TEMPS_BELL.ring();
    }
}

#[derive(Serialize, Clone, Default)]
struct Temps {
    /// Degrees Celsius; None when this PC doesn't report it.
    cpu: Option<f64>,
    gpu: Option<f64>,
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        // Opened on first use, then kept.
        let mut gpu: Option<Option<GpuTemp>> = None;
        let mut cpu: Option<Option<CpuTemp>> = None;
        loop {
            if !WANT_TEMPS.load(Ordering::Relaxed) {
                TEMPS_BELL.wait(Duration::from_secs(600));
                continue;
            }
            std::thread::sleep(Duration::from_secs(3));
            let g = gpu.get_or_insert_with(GpuTemp::open);
            let c = cpu.get_or_insert_with(CpuTemp::open);
            let t = Temps {
                gpu: g.as_ref().and_then(|g| g.read()),
                cpu: c.as_ref().and_then(|c| c.read()),
            };
            let _ = app.emit("temps", t);
        }
    });
}

/// Plausible readings only: a zone that reports 0 or nonsense counts as unknown.
fn plausible(c: f64) -> Option<f64> {
    (c > 5.0 && c < 125.0).then_some((c * 10.0).round() / 10.0)
}

pub(crate) struct GpuTemp {
    adapter: u32,
}

impl GpuTemp {
    /// The hardware adapter with the most dedicated memory (the one games use).
    pub(crate) fn open() -> Option<GpuTemp> {
        unsafe {
            let f = CreateDXGIFactory1::<IDXGIFactory1>().ok()?;
            let mut best: Option<(u64, LUID)> = None;
            let mut i = 0;
            while let Ok(a) = f.EnumAdapters1(i) {
                i += 1;
                let Ok(d) = a.GetDesc1() else { continue };
                if d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
                    continue;
                }
                let mem = d.DedicatedVideoMemory as u64;
                if best.is_none_or(|(m, _)| mem > m) {
                    best = Some((mem, d.AdapterLuid));
                }
            }
            let mut open = D3DKMT_OPENADAPTERFROMLUID {
                AdapterLuid: best?.1,
                hAdapter: 0,
            };
            if D3DKMTOpenAdapterFromLuid(&mut open).0 < 0 {
                return None;
            }
            Some(GpuTemp {
                adapter: open.hAdapter,
            })
        }
    }

    pub(crate) fn read(&self) -> Option<f64> {
        let mut perf = D3DKMT_ADAPTER_PERFDATA::default();
        let mut q = D3DKMT_QUERYADAPTERINFO {
            hAdapter: self.adapter,
            Type: KMTQAITYPE_ADAPTERPERFDATA,
            pPrivateDriverData: &mut perf as *mut _ as *mut core::ffi::c_void,
            PrivateDriverDataSize: std::mem::size_of::<D3DKMT_ADAPTER_PERFDATA>() as u32,
        };
        if unsafe { D3DKMTQueryAdapterInfo(&mut q) }.0 < 0 {
            return None;
        }
        // Tenths of a degree Celsius.
        plausible(perf.Temperature as f64 / 10.0)
    }
}

// Only used from one thread at a time.
unsafe impl Send for GpuTemp {}

impl Drop for GpuTemp {
    fn drop(&mut self) {
        let c = D3DKMT_CLOSEADAPTER {
            hAdapter: self.adapter,
        };
        unsafe {
            let _ = D3DKMTCloseAdapter(&c);
        }
    }
}

pub(crate) struct CpuTemp {
    query: PDH_HQUERY,
    zones: PDH_HCOUNTER,
}
// Only used from the temperatures thread.
unsafe impl Send for CpuTemp {}

impl CpuTemp {
    pub(crate) fn open() -> Option<CpuTemp> {
        unsafe {
            let mut query = PDH_HQUERY::default();
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let mut zones = PDH_HCOUNTER::default();
            let path: Vec<u16> = "\\Thermal Zone Information(*)\\Temperature"
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            if PdhAddEnglishCounterW(query, PCWSTR(path.as_ptr()), 0, &mut zones) != 0 {
                let _ = PdhCloseQuery(query);
                return None;
            }
            Some(CpuTemp { query, zones })
        }
    }

    /// The hottest zone, in Celsius (the counter is in kelvin).
    pub(crate) fn read(&self) -> Option<f64> {
        unsafe {
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            let (mut size, mut count) = (0u32, 0u32);
            let r = PdhGetFormattedCounterArrayW(
                self.zones,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                None,
            );
            if r != PDH_MORE_DATA || size == 0 {
                return None;
            }
            let mut buf = vec![0u64; (size as usize).div_ceil(8) + 1];
            let items = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            if PdhGetFormattedCounterArrayW(
                self.zones,
                PDH_FMT_DOUBLE,
                &mut size,
                &mut count,
                Some(items),
            ) != 0
            {
                return None;
            }
            let mut hottest: Option<f64> = None;
            for i in 0..count as usize {
                let it = &*items.add(i);
                if it.FmtValue.CStatus != 0 {
                    continue;
                }
                if let Some(c) = plausible(it.FmtValue.Anonymous.doubleValue - 273.15) {
                    hottest = Some(hottest.map_or(c, |h: f64| h.max(c)));
                }
            }
            hottest
        }
    }
}

// ---------- Dashboard ----------

/// Open the dashboard (dash.html): a small window with the player and the panels
/// you pick. It replaced the mini player in 1.2. `w`/`h` are the layout's size and
/// `x`/`y` (logical pixels) put it back where it was last left. With `hide_main`,
/// the main window steps aside. Async: on Windows a window made from a plain
/// command waits on itself and never appears (that was the mini player's fault).
#[tauri::command]
pub async fn dash_open(
    app: AppHandle,
    w: f64,
    h: f64,
    x: Option<f64>,
    y: Option<f64>,
    on_top: bool,
    hide_main: bool,
) -> Result<(), String> {
    if let Some(d) = app.get_webview_window("dash") {
        let _ = d.set_size(tauri::LogicalSize::new(w, h));
        let _ = d.show();
        let _ = d.set_focus();
    } else {
        let mut b = WebviewWindowBuilder::new(&app, "dash", WebviewUrl::App("dash.html".into()))
            .additional_browser_args(BROWSER_ARGS)
            .title("Aster dashboard")
            .inner_size(w, h)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(on_top)
            .skip_taskbar(false);
        b = match (x, y) {
            (Some(x), Some(y)) => b.position(x, y),
            _ => b.center(),
        };
        let d = b.build().map_err(|e| e.to_string())?;
        keep_on_screen(&d, w, h);
    }
    if hide_main {
        if let Some(m) = app.get_webview_window("main") {
            let _ = m.hide();
        }
    }
    Ok(())
}

/// Bring the main window back to the front.
pub fn show_main(app: &AppHandle) {
    if let Some(m) = app.get_webview_window("main") {
        let _ = m.show();
        let _ = m.unminimize();
        let _ = m.set_focus();
    }
}

/// Close the dashboard and bring the main window back.
#[tauri::command]
pub async fn dash_close(app: AppHandle) {
    show_main(&app);
    // Closing it stops its readings and tells the main window (main.rs).
    if let Some(w) = app.get_webview_window("dash") {
        let _ = w.close();
    }
}

/// A new layout: the window takes its size.
#[tauri::command]
pub async fn dash_size(app: AppHandle, w: f64, h: f64) {
    if let Some(d) = app.get_webview_window("dash") {
        let _ = d.set_size(tauri::LogicalSize::new(w, h));
        keep_on_screen(&d, w, h);
    }
}

/// A larger layout grows down and to the right, which near an edge takes it off the screen:
/// move it back so all of it shows, clear of the taskbar. `w`/`h` are logical pixels.
fn keep_on_screen(win: &tauri::WebviewWindow, w: f64, h: f64) {
    let (Ok(Some(mon)), Ok(at)) = (win.current_monitor(), win.outer_position()) else {
        return;
    };
    let (area, scale) = (mon.work_area(), mon.scale_factor());
    let fit = |at: i32, from: i32, room: u32, size: f64| {
        let last = from + room as i32 - (size * scale).ceil() as i32;
        at.min(last).max(from)
    };
    let to = tauri::PhysicalPosition::new(
        fit(at.x, area.position.x, area.size.width, w),
        fit(at.y, area.position.y, area.size.height, h),
    );
    if to != at {
        let _ = win.set_position(to);
    }
}

// ---------- Overlay ticker ----------

/// Show the ticker: a thin, see-through bar that floats over borderless and
/// windowed games. `place` is "top-left", "top", "top-right", "bottom-left",
/// "bottom" or "bottom-right" on the main screen; `w`/`h` are logical pixels.
/// Called again with new values, it moves and resizes.
#[tauri::command]
pub async fn ticker_open(app: AppHandle, place: String, w: f64, h: f64) -> Result<(), String> {
    let mon = app
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("No screen found")?;
    let scale = mon.scale_factor();
    let (mx, my) = (
        mon.position().x as f64 / scale,
        mon.position().y as f64 / scale,
    );
    let (mw, mh) = (
        mon.size().width as f64 / scale,
        mon.size().height as f64 / scale,
    );
    const MARGIN: f64 = 6.0;
    let x = if place.ends_with("left") {
        mx + MARGIN
    } else if place.ends_with("right") {
        mx + mw - w - MARGIN
    } else {
        mx + (mw - w) / 2.0
    };
    let y = if place.starts_with("bottom") {
        my + mh - h - MARGIN
    } else {
        my + MARGIN
    };
    if let Some(t) = app.get_webview_window("ticker") {
        let _ = t.set_size(tauri::LogicalSize::new(w, h));
        let _ = t.set_position(tauri::LogicalPosition::new(x, y));
        return Ok(());
    }
    let t = WebviewWindowBuilder::new(&app, "ticker", WebviewUrl::App("ticker.html".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title("Aster ticker")
        .inner_size(w, h)
        .position(x, y)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        // Never takes focus from the game, not even when it appears.
        .focused(false)
        .focusable(false)
        .build()
        .map_err(|e| e.to_string())?;
    // Clicks go straight through to whatever is underneath.
    let _ = t.set_ignore_cursor_events(true);
    Ok(())
}

#[tauri::command]
pub fn ticker_close(app: AppHandle) {
    if let Some(t) = app.get_webview_window("ticker") {
        let _ = t.close();
    }
}
