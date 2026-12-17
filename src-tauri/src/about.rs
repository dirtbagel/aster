//! Settings › About: the update check, and links to Aster's page and the
//! services it gets its data from. Only the fixed addresses below can be opened.

use serde::Serialize;
use std::time::Duration;
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const REPO: &str = "https://github.com/dirtbagel/aster-app";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    /// The newest release's version, such as "0.2.0".
    latest: String,
    /// Its name on GitHub, such as "Known Good, Dec 15".
    name: String,
    /// True when it is newer than the running app.
    newer: bool,
    url: String,
}

/// "v0.2.0-beta" or "0.2.0" -> [0, 2, 0]
fn parse(v: &str) -> Vec<u64> {
    v.trim_start_matches(['v', 'V'])
        .split(|c: char| !c.is_ascii_digit() && c != '.')
        .next()
        .unwrap_or("")
        .split('.')
        .map(|p| p.parse().unwrap_or(0))
        .collect()
}

fn newer(latest: &str, current: &str) -> bool {
    let (mut a, mut b) = (parse(latest), parse(current));
    let n = a.len().max(b.len());
    a.resize(n, 0);
    b.resize(n, 0);
    a > b
}

/// Asks GitHub for the newest published release. Sends nothing about you or your PC.
#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<Update, String> {
    let client = reqwest::Client::builder()
        .user_agent("Aster/1.0 (+https://github.com/dirtbagel/aster-app)")
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let r = client
        .get("https://api.github.com/repos/dirtbagel/aster-app/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Couldn't reach GitHub. Check your connection.".to_string())?;
    if r.status().as_u16() == 404 {
        return Err("No releases have been published yet".into());
    }
    if !r.status().is_success() {
        return Err(format!("GitHub answered {}", r.status().as_u16()));
    }
    let v: serde_json::Value = r.json().await.map_err(|e| e.to_string())?;
    let tag = v["tag_name"].as_str().unwrap_or("").to_string();
    let url = v["html_url"].as_str().unwrap_or("").to_string();
    let current = app.package_info().version.to_string();
    Ok(Update {
        latest: parse(&tag).iter().map(|n| n.to_string()).collect::<Vec<_>>().join("."),
        name: v["name"].as_str().unwrap_or(&tag).to_string(),
        newer: newer(&tag, &current),
        url: if url.starts_with(&format!("{REPO}/")) { url } else { format!("{REPO}/releases") },
    })
}

/// Opens one of Aster's own links in the browser.
#[tauri::command]
pub fn about_open(what: String) -> Result<(), String> {
    let url = match what.as_str() {
        "repo" => REPO,
        "releases" => "https://github.com/dirtbagel/aster-app/releases",
        "met" => "https://api.met.no",
        "ccby" => "https://creativecommons.org/licenses/by/4.0/",
        "musicbrainz" => "https://musicbrainz.org",
        "reccobeats" => "https://reccobeats.com",
        "nasa" => "https://www.nasa.gov",
        "usgs" => "https://earthquake.usgs.gov",
        "nhc" => "https://www.nhc.noaa.gov",
        "ll2" => "https://thespacedevs.com",
        "celestrak" => "https://celestrak.org",
        "swpc" => "https://www.swpc.noaa.gov",
        "adsblol" => "https://www.adsb.lol",
        "vrs" => "https://github.com/vradarserver/standing-data",
        "osm" => "https://www.openstreetmap.org/copyright",
        "spotify" => "https://developer.spotify.com",
        _ => return Err("Unknown link".into()),
    };
    let r = unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &HSTRING::from(url),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if r.0 as isize <= 32 {
        return Err("Windows couldn't open your browser".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::newer;
    #[test]
    fn versions() {
        assert!(newer("v0.2.0", "0.1.0"));
        assert!(!newer("v0.1.0-known-good", "0.1.0"));
        assert!(newer("0.1.1", "0.1"));
        assert!(!newer("garbage", "0.1.0"));
    }
}
