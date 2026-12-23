//! The phone link's commands for the page (Settings › Shortcuts and devices › Phone link, the top
//! bar's link light and the command layer). link.rs has the link itself.
//! `link_switch` is the only one that can turn the link on, and only the switch
//! in Settings calls it; everything else can only turn it off or disconnect.

use std::path::PathBuf;
use std::sync::atomic::Ordering;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::link::{
    claim, copy_in, devices, edit_devices, edit_log, emit_state, exe_path, log, remove_rule,
    rule_name, save, set_rule_left, shut, start, state, stop, turn_off, Claim, Entry, Link,
    LinkState, PHONE_VIZ,
};
use crate::link_guard as guard;

/// Runs blocking work (Windows may be asking for permission) off the window's thread.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|_| "That didn't work just now.".to_string())
}

/// The link is this command's to change until the claim is dropped.
fn mine(app: &AppHandle) -> Result<Claim, String> {
    claim(app).ok_or_else(|| "Wait a moment: the phone link is still changing.".into())
}

/// The page asks for this once its listeners are ready.
#[tauri::command]
pub fn link_state(app: AppHandle) -> LinkState {
    app.state::<Link>().lock().page_ready = true;
    state(&app)
}

#[tauri::command]
pub async fn link_install(app: AppHandle) -> Result<LinkState, String> {
    let a = app.clone();
    blocking(move || copy_in(&a)).await??;
    emit_state(&app);
    Ok(state(&app))
}

#[tauri::command]
pub async fn link_remove(app: AppHandle) -> Result<LinkState, String> {
    let held = mine(&app)?;
    let a = app.clone();
    blocking(move || -> Result<(), String> {
        let _held = held;
        shut(&a);
        remove_rule(&a).map_err(|_| "Windows didn't remove the firewall rule, so network access stays installed. Try again.".to_string())?;
        if let Some(dir) = exe_path(&a).and_then(|p| p.parent().map(PathBuf::from)) {
            std::fs::remove_dir_all(&dir).map_err(|_| "Aster couldn't delete Aster Link. Try again in a moment.".to_string())?;
        }
        edit_devices(&a, |l| l.clear());
        Ok(())
    })
    .await??;
    emit_state(&app);
    Ok(state(&app))
}

/// The switch in Settings › Shortcuts and devices › Phone link. The only way to turn the link on.
#[tauri::command]
pub async fn link_switch(
    app: AppHandle,
    window: tauri::WebviewWindow,
    on: bool,
) -> Result<LinkState, String> {
    // Only Aster's own main window (its Settings) may flip it.
    if window.label() != "main" {
        return Err("The phone link can only be switched in Settings › Shortcuts and devices › Phone link.".into());
    }
    let held = mine(&app)?;
    let a = app.clone();
    blocking(move || {
        let _held = held;
        if on {
            switch_on(&a)
        } else {
            turn_off(&a)
        }
    })
    .await??;
    Ok(state(&app))
}

fn switch_on(app: &AppHandle) -> Result<(), String> {
    let exe = exe_path(app)
        .filter(|p| p.is_file())
        .ok_or("Install network access first.")?;
    if guard::on_public_network() {
        return Err("This PC is on a public network, so the phone link stays off. Make the network Private in Windows' settings if it's your home.".into());
    }
    let name = rule_name(app);
    if guard::rule_present(&name, &exe) == (false, false) {
        // As in remove_rule: noted first, in case Aster closes between the rule and the switch.
        set_rule_left(app, true);
        if let Err(e) = guard::add_rule(&name, &exe) {
            set_rule_left(app, false);
            return Err(format!("{e} The phone link stays off."));
        }
    }
    let link = app.state::<Link>();
    {
        let mut i = link.lock();
        i.saved.on = true;
        i.saved.rule_left = false;
        i.crashes = 0;
    }
    save(app, &link);
    let paused = link.lock().paused;
    if !paused {
        if let Err(e) = start(app) {
            let _ = turn_off(app);
            return Err(e);
        }
    }
    Ok(())
}

/// Off, from a command (keys, Stream Deck, plugins, the phone) or the top bar.
#[tauri::command]
pub async fn link_off(app: AppHandle) -> Result<(), String> {
    if !app.state::<Link>().lock().saved.on {
        return Ok(());
    }
    let held = mine(&app)?;
    let a = app.clone();
    blocking(move || shut(&a)).await?;
    // It's off now. Windows may wait a long time for an answer about the firewall rule, so
    // whoever asked (a Stream Deck key, say) isn't kept waiting for that.
    std::thread::spawn(move || {
        let _held = held;
        if let Err(e) = remove_rule(&app) {
            let _ = app.emit_to("main", "link-error", json!({ "reason": e }));
        }
    });
    Ok(())
}

/// Disconnect all and new codes: every phone dropped and its key forgotten, a new code.
#[tauri::command]
pub fn link_reset(app: AppHandle) {
    edit_devices(&app, |l| l.clear());
    let link = app.state::<Link>();
    link.send(&json!({ "t": "reset" }));
    link.send(&json!({ "t": "code" }));
    link.lock().online.clear();
    emit_state(&app);
}

#[tauri::command]
pub fn link_new_code(app: AppHandle) -> Result<(), String> {
    if !app.state::<Link>().send(&json!({ "t": "code" })) {
        return Err("Turn the phone link on first.".into());
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceOut {
    id: String,
    name: String,
    paired_at: u64,
    last_seen: u64,
    auto: bool,
    online: bool,
}

#[tauri::command]
pub fn link_devices(app: AppHandle) -> Vec<DeviceOut> {
    let online: Vec<String> = app
        .state::<Link>()
        .lock()
        .online
        .values()
        .map(|o| o.id.clone())
        .collect();
    devices(&app)
        .into_iter()
        .map(|d| DeviceOut {
            online: online.contains(&d.id),
            id: d.id,
            name: d.name,
            paired_at: d.paired_at,
            last_seen: d.last_seen,
            auto: d.auto,
        })
        .collect()
}

/// Forget one phone: its key stops working at once.
#[tauri::command]
pub fn link_forget(app: AppHandle, id: String) {
    edit_devices(&app, |l| l.retain(|d| d.id != id));
    let link = app.state::<Link>();
    link.send(&json!({ "t": "forget", "id": id }));
    link.lock().online.retain(|_, o| o.id != id);
    emit_state(&app);
}

#[tauri::command]
pub fn link_reply(app: AppHandle, req: String, result: Value) {
    let mut msg =
        json!({ "t": "reply", "req": req, "ok": result.get("ok") == Some(&Value::Bool(true)) });
    for k in ["reason", "data"] {
        if let Some(x) = result.get(k) {
            msg[k] = x.clone();
        }
    }
    app.state::<Link>().send(&msg);
}

/// Status, cover, look or a notice for phones that want it.
#[tauri::command]
pub fn link_push(app: AppHandle, topic: String, msg: Value) {
    app.state::<Link>()
        .send(&json!({ "t": "push", "topic": topic, "msg": msg }));
}

#[tauri::command]
pub fn link_gaming(app: AppHandle, on: bool) {
    let link = app.state::<Link>();
    let want = {
        let mut i = link.lock();
        i.gaming = on;
        i.want_viz
    };
    PHONE_VIZ.store(want && !on, Ordering::Relaxed);
    crate::viz::BELL.ring();
    link.send(&json!({ "t": "gaming", "on": on }));
}

/// "Phone link off while gaming": closes Aster Link for a game, opens it after.
#[tauri::command]
pub fn link_pause(app: AppHandle, paused: bool) -> Result<(), String> {
    let link = app.state::<Link>();
    let on = {
        let mut i = link.lock();
        i.paused = paused;
        i.saved.on
    };
    if paused {
        stop(&app, true);
    } else if on {
        start(&app)?;
        emit_state(&app);
    }
    Ok(())
}

#[tauri::command]
pub fn link_log(app: AppHandle) -> Vec<Entry> {
    log(&app)
}

#[tauri::command]
pub fn link_answer(app: AppHandle, at: u64, answer: String) {
    edit_log(&app, |l| {
        if let Some(e) = l.iter_mut().find(|e| e.at == at) {
            e.answer = Some(if answer == "yes" { "yes" } else { "no" }.into());
        }
    });
}

/// Try again to remove a firewall rule left behind.
#[tauri::command]
pub async fn link_remove_rule(app: AppHandle) -> Result<(), String> {
    let held = mine(&app)?;
    let a = app.clone();
    blocking(move || {
        let _held = held;
        remove_rule(&a)?;
        crate::link_watch::rule_gone(&a);
        Ok(())
    })
    .await?
}
