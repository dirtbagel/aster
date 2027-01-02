#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod about;
mod appdirs;
mod apps;
mod bell;
mod control;
mod games;
mod gaming;
mod info;
mod link;
mod link_cmd;
mod link_events;
mod link_guard;
mod link_proc;
mod link_qr;
mod link_watch;
mod media;
mod net;
mod news;
mod notes;
mod pins;
mod players;
mod plugins;
mod safe;
mod seal;
mod seen;
mod sensors;
mod settings_file;
mod shelf;
mod sky;
mod spotify;
mod sys;
mod update;
mod viz;
mod volume;
mod volume_watch;
mod win;
mod world;
mod xbox;

use std::sync::{mpsc::Sender, Mutex};
use tauri::{Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_window_state::StateFlags;

/// The everyday Aster's id. Test builds use another, so both can be installed.
const MAIN_ID: &str = "com.ambientplayer.app";

struct Bridge(Mutex<Sender<media::Command>>);

#[tauri::command]
fn media_command(cmd: media::Command, bridge: State<Bridge>) -> Result<(), String> {
    bridge
        .0
        .lock()
        .map_err(|_| "The player isn't ready yet".to_string())?
        .send(cmd)
        .map_err(|_| "The player isn't ready yet".to_string())
}

/// Ask WebView2 to keep its memory low (it drops caches it can rebuild).
/// The page turns this on whenever the window isn't being used.
#[tauri::command]
fn memory_low(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    window
        .with_webview(move |wv| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;
            let Ok(core) = wv.controller().CoreWebView2() else {
                return;
            };
            let Ok(core) = core.cast::<ICoreWebView2_19>() else {
                return;
            };
            let _ = core.SetMemoryUsageTargetLevel(if on {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            });
        })
        .map_err(|e| e.to_string())
}

/// Whether the player opens when you sign in to Windows.
#[tauri::command]
fn autostart_get(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|_| "Couldn't check whether Aster opens at login".to_string())
}

#[tauri::command]
fn autostart_set(on: bool, app: tauri::AppHandle) -> Result<bool, String> {
    if cfg!(debug_assertions) {
        return Err("Open at login only works in the installed app".into());
    }
    let l = app.autolaunch();
    let failed = |_| "Windows didn't let Aster change opening at login".to_string();
    if on { l.enable() } else { l.disable() }.map_err(failed)?;
    l.is_enabled().map_err(failed)
}

/// Leaves full screen on the way out. The window's place and size are saved as Aster closes, and
/// in full screen that would be the whole screen's: the next start would open a window that big.
fn leave_full_screen(w: &tauri::Window) -> bool {
    w.is_fullscreen().unwrap_or(false) && w.set_fullscreen(false).is_ok()
}

fn main() {
    let mut context = tauri::generate_context!();
    // Settings and data live in folders named Aster-player (moved over from the old names once).
    appdirs::setup(context.config_mut(), MAIN_ID);
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // Windows shutting down closes nothing first, so full screen is left and the PC averages are
        // saved here. This has to come before the window-state plugin: they hear that Aster is ending in this order.
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("tidy-up")
                .on_event(|app, e| {
                    if !matches!(e, tauri::RunEvent::Exit) {
                        return;
                    }
                    sys::averages::save(app);
                    if let Some(w) = app.get_webview_window("main") {
                        leave_full_screen(&w.as_ref().window());
                    }
                })
                .build(),
        )
        // Reopen where it was left: same screen, position and size.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED)
                // The dashboard and ticker place themselves.
                .with_denylist(&["dash", "ticker"])
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        // Updates from tagged releases (update.rs).
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Media keys (Settings › Music › Playback): the page registers them while the switch is on.
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // Plugin card files: http://asterplugin.localhost/<id>/<file> (plugins.rs).
        // Files are read off the main thread, so a big picture can't stall the window.
        .register_asynchronous_uri_scheme_protocol("asterplugin", |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            let path = req.uri().path().to_string();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(plugins::serve(&app, &path));
            });
        })
        .setup(|app| {
            let tx = media::spawn(app.handle().clone());
            app.manage(Bridge(Mutex::new(tx)));
            app.manage(spotify::load(app.handle()));
            app.manage(pins::load(app.handle()));
            app.manage(control::Control::default());
            app.manage(volume::spawn(app.handle().clone()));
            viz::spawn(app.handle().clone());
            sys::spawn(app.handle().clone());
            gaming::spawn(app.handle().clone());
            // The phone link: off unless its switch was left on; its watchdog starts here.
            link::setup(app.handle());
            if let Some(w) = app.get_webview_window("main") {
                shelf::listen(&w);
                if let Ok(h) = w.hwnd() {
                    seen::spawn(app.handle().clone(), h.0 as isize);
                }
            }

            // The installed app turns on "open at login" the first time it runs.
            // Test builds (Aster Sunrise) leave it off, so they don't start
            // beside your everyday Aster.
            if !cfg!(debug_assertions) && app.config().identifier == MAIN_ID {
                if let Ok(dir) = app.path().app_config_dir() {
                    let marker = dir.join("autostart-set");
                    if !marker.exists() {
                        let _ = app.autolaunch().enable();
                        let _ = std::fs::create_dir_all(&dir);
                        let _ = std::fs::write(marker, b"1");
                    }
                }
            }
            Ok(())
        })
        // Closing the main window quits, even while the dashboard or ticker is open.
        .on_window_event(|w, e| {
            // Closed in full screen (its X, Alt+F4, the taskbar): back to a window, then close.
            if let ("main", tauri::WindowEvent::CloseRequested { api, .. }) = (w.label(), e) {
                if leave_full_screen(w) {
                    api.prevent_close();
                    let _ = w.close();
                }
            }
            if w.label() == "main" && matches!(e, tauri::WindowEvent::Destroyed) {
                w.app_handle().exit(0);
            }
            // However the dashboard closes (its X, Alt+F4, the taskbar), its readings stop, the main
            // window hears, and full Aster comes back rather than staying hidden.
            if w.label() == "dash" && matches!(e, tauri::WindowEvent::Destroyed) {
                sys::sys_dash(false);
                gaming::show_main(w.app_handle());
                let _ = tauri::Emitter::emit(w.app_handle(), "dash-closed", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            media_command,
            memory_low,
            settings_file::settings_file_save,
            settings_file::settings_file_load,
            autostart_get,
            autostart_set,
            info::track_info,
            info::track_mood,
            info::kept::song_details_keep,
            info::kept::song_details_clear,
            info::cover_art,
            spotify::spotify_status,
            spotify::sign_in::spotify_connect,
            spotify::sign_in::spotify_cancel,
            spotify::spotify_disconnect,
            spotify::library::spotify_queue,
            spotify::library::spotify_current,
            spotify::library::spotify_album,
            spotify::library::spotify_set_liked,
            spotify::library::spotify_playlists,
            spotify::library::spotify_add_to_playlist,
            spotify::open_spotify_dashboard,
            spotify::open_spotify_uri,
            viz::viz_enable,
            sys::sys_enable,
            sys::sys_history,
            sys::averages::averages_on,
            sys::averages::averages_get,
            sys::averages::averages_clear,
            sys::game::game_ignore,
            gaming::temps_enable,
            gaming::dash_open,
            gaming::dash_close,
            gaming::dash_size,
            sys::sys_dash,
            sys::ping::ping_target,
            seen::window_pin,
            win::screen_ppi,
            sys::addon::sensors_info,
            sys::addon::sensors_addon,
            apps::weather_alerts,
            gaming::ticker_open,
            gaming::ticker_close,
            apps::app_icon,
            apps::app_launch,
            pins::app_pin,
            pins::app_pin_browse,
            pins::app_unpin,
            pins::app_pins_import,
            apps::app_list,
            games::game_library,
            games::game_cover,
            xbox::xbox_cover,
            news::news_fetch,
            news::news_image,
            news::news_open,
            notes::notes_save,
            notes::notes_folder,
            shelf::shelf_get,
            shelf::shelf_add,
            shelf::shelf_remove,
            shelf::shelf_open,
            shelf::shelf_drag,
            shelf::shelf_picture,
            shelf::shelf_downloads,
            shelf::shelf_downloads_open,
            world::world_get,
            world::world_image,
            sky::sky_kp,
            sky::sky_kp_now,
            sky::sky_routes,
            apps::weather,
            apps::weather_place,
            apps::weather_locate,
            volume::volume_set,
            update::update_check,
            update::update_install,
            plugins::plugins_list,
            plugins::plugins_set_enabled,
            plugins::plugins_import,
            plugins::plugins_remove,
            plugins::plugins_open_folder,
            plugins::plugin_fetch,
            plugins::plugin_storage_get,
            plugins::plugin_storage_set,
            control::control_enable,
            control::control_state,
            control::control_pair_start,
            control::control_list,
            control::control_remove,
            control::control_reply,
            control::control_status,
            control::control_cover,
            link_cmd::link_state,
            link_cmd::link_install,
            link_cmd::link_remove,
            link_cmd::link_switch,
            link_cmd::link_off,
            link_cmd::link_reset,
            link_cmd::link_new_code,
            link_cmd::link_devices,
            link_cmd::link_forget,
            link_cmd::link_reply,
            link_cmd::link_push,
            link_cmd::link_gaming,
            link_cmd::link_pause,
            link_cmd::link_log,
            link_cmd::link_answer,
            link_cmd::link_remove_rule,
            about::about_open
        ])
        .run(context)
        .expect("error while running Aster");
}
