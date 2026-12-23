//! Updates: Aster checks its own GitHub releases for a newer tagged version
//! and, when one is out, downloads it, checks its signature and installs it,
//! then starts again. Nothing about you or your PC is sent; the request is a
//! plain download of the newest release's `latest.json`.
//!
//! Only tagged versions (v1.2.0…) publish `latest.json`, so builds from the
//! main branch never reach anyone on their own. Installers are signed in the
//! release build; the public half of that key is built into each copy of
//! Aster (CI puts it in the config), and an update that isn't signed with it
//! is refused. The signature also names the version it was made for, and an
//! update whose latest.json claims another version is refused too
//! (`requireSignedVersion`), so an old, genuinely signed installer can't be
//! passed off as a new one. A copy built without the key (`npm run tauri dev`, or before
//! the key was set up) still finds updates but sends you to the download page.

use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Error, UpdaterExt};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    /// A newer version is out.
    available: bool,
    /// Its version, such as "1.2.0".
    version: String,
    /// Its release notes, if it has any.
    notes: String,
    /// This copy can install it by itself (it knows the signing key).
    can_install: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    /// 0 to 1, or None while the size isn't known yet.
    share: Option<f64>,
}

/// Whether this copy was built with the update signing key.
fn can_install(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u["pubkey"].as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

/// A short message for the page, from an updater error.
fn say(e: &Error) -> String {
    match e {
        Error::Reqwest(_) | Error::Network(_) => {
            "Couldn't reach GitHub. Check your connection.".into()
        }
        Error::Minisign(_) | Error::SignatureUtf8(_) | Error::Base64(_) => {
            "The update's signature didn't match, so it wasn't installed.".into()
        }
        Error::SignedVersionMismatch { .. } | Error::MissingSignedVersion => {
            "The update wasn't signed for the version it claims to be, so it wasn't installed."
                .into()
        }
        _ => format!("Couldn't update: {e}"),
    }
}

/// `wait` covers the whole request, the download included, so installing allows
/// much longer than checking: a slow connection still gets the installer.
async fn find(
    app: &AppHandle,
    wait: Duration,
) -> Result<Option<tauri_plugin_updater::Update>, String> {
    let updater = app
        .updater_builder()
        .timeout(wait)
        .build()
        .map_err(|e| say(&e))?;
    match updater.check().await {
        Ok(u) => Ok(u),
        // The newest release doesn't offer an update file (it isn't a tagged
        // version, or it came before self-updating): nothing to install.
        Err(Error::ReleaseNotFound) => Ok(None),
        Err(e) => Err(say(&e)),
    }
}

/// Is a newer version out?
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<UpdateInfo, String> {
    let can_install = can_install(&app);
    Ok(match find(&app, Duration::from_secs(60)).await? {
        Some(u) => UpdateInfo {
            available: true,
            version: u.version.clone(),
            notes: u.body.clone().unwrap_or_default(),
            can_install,
        },
        None => UpdateInfo {
            available: false,
            version: app.package_info().version.to_string(),
            notes: String::new(),
            can_install,
        },
    })
}

/// Download the newer version, check it and install it. Sends `update-progress`
/// events while it downloads. On Windows the installer then takes over: Aster
/// closes, the installer runs with a small progress bar and opens Aster again.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    if !can_install(&app) {
        return Err(
            "This copy of Aster can't update itself. Get the new version from the download page."
                .into(),
        );
    }
    let Some(update) = find(&app, Duration::from_secs(900)).await? else {
        return Err("You're already up to date.".into());
    };
    let (mut got, mut last) = (0u64, None::<Instant>);
    let (tell, done) = (app.clone(), app.clone());
    update
        .download_and_install(
            move |chunk, total| {
                got += chunk as u64;
                // A few times a second is plenty for a progress bar.
                if last.is_none_or(|t| t.elapsed() >= Duration::from_millis(150)) {
                    last = Some(Instant::now());
                    let share = total
                        .filter(|t| *t > 0)
                        .map(|t| (got as f64 / t as f64).min(1.0));
                    let _ = tell.emit("update-progress", Progress { share });
                }
            },
            move || {
                let _ = done.emit("update-progress", Progress { share: Some(1.0) });
            },
        )
        .await
        .map_err(|e| say(&e))?;
    // Only reached where the installer doesn't restart the app itself.
    #[allow(unreachable_code)]
    {
        app.restart();
    }
}
