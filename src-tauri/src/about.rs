//! Settings › About: the update check, and links to Aster's page and the
//! services it gets its data from. Only the fixed addresses below can be opened.

use serde::Serialize;
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

use crate::net::REPO;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Update {
    /// What to call the newest release: its version, such as "1.2.0", or
    /// for a main-branch build its name on GitHub, such as "Aster (build 42)".
    latest: String,
    /// Its name on GitHub.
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

/// Whether a tag names a version ("v1.2.0") rather than a build ("build-42").
fn is_version(tag: &str) -> bool {
    parse(tag).iter().any(|&n| n > 0)
}

/// For a "build-N" release: newer when it was built from another commit and
/// published after this copy was built. (A copy can't be newer than the
/// release made from its own commit, and test builds of pull requests made
/// after the latest release shouldn't be told to "update" to it.)
fn newer_build(release_commit: &str, published: &str, my_commit: &str, built: u64) -> bool {
    if my_commit.is_empty() || release_commit.eq_ignore_ascii_case(my_commit) {
        return false;
    }
    chrono::DateTime::parse_from_rfc3339(published)
        .map(|t| t.timestamp() > built as i64)
        .unwrap_or(false)
}

/// Asks GitHub for the newest published release. Sends nothing about you or your PC.
#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<Update, String> {
    let r = crate::net::http()
        .get(format!(
            "https://api.github.com/repos/{}/releases/latest",
            REPO.trim_start_matches("https://github.com/")
        ))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Couldn't reach GitHub. Check your connection.".to_string())?;
    match r.status().as_u16() {
        404 => return Err("No releases have been published yet".into()),
        403 | 429 => return Err("GitHub is busy. Try again in a while.".into()),
        s if !(200..300).contains(&s) => return Err(format!("GitHub answered {s}")),
        _ => {}
    }
    let v: serde_json::Value = r
        .json()
        .await
        .map_err(|_| "GitHub sent a reply Aster couldn't read".to_string())?;
    let tag = v["tag_name"].as_str().unwrap_or("").to_string();
    let url = v["html_url"].as_str().unwrap_or("").to_string();
    let name = v["name"]
        .as_str()
        .filter(|n| !n.trim().is_empty())
        .unwrap_or(&tag)
        .to_string();
    let current = app.package_info().version.to_string();
    let (latest, is_newer) = if is_version(&tag) {
        let latest = parse(&tag)
            .iter()
            .map(|n| n.to_string())
            .collect::<Vec<_>>()
            .join(".");
        (latest, newer(&tag, &current))
    } else {
        let built = env!("ASTER_BUILT").parse().unwrap_or(u64::MAX);
        let is_newer = newer_build(
            v["target_commitish"].as_str().unwrap_or(""),
            v["published_at"].as_str().unwrap_or(""),
            env!("ASTER_COMMIT"),
            built,
        );
        (name.clone(), is_newer)
    };
    Ok(Update {
        latest,
        name,
        newer: is_newer,
        url: if url.starts_with(&format!("{REPO}/")) {
            url
        } else {
            format!("{REPO}/releases")
        },
    })
}

/// Opens one of Aster's own links in the browser.
#[tauri::command]
pub fn about_open(what: String) -> Result<(), String> {
    let url = match what.as_str() {
        "repo" => REPO,
        "releases" => "https://github.com/dirtbagel/aster/releases",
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
    use super::{is_version, newer, newer_build};
    #[test]
    fn builds() {
        assert!(!is_version("build-42"));
        assert!(is_version("v1.2.0"));
        let t = 1_800_000_000; // 2027-01-15
        assert!(newer_build("abc", "2027-02-01T00:00:00Z", "def", t));
        assert!(!newer_build("abc", "2027-02-01T00:00:00Z", "ABC", t));
        assert!(!newer_build("abc", "2026-12-01T00:00:00Z", "def", t));
        assert!(!newer_build("abc", "2027-02-01T00:00:00Z", "", t));
    }
    #[test]
    fn versions() {
        assert!(newer("v0.2.0", "0.1.0"));
        assert!(!newer("v0.1.0-known-good", "0.1.0"));
        assert!(newer("0.1.1", "0.1"));
        assert!(!newer("garbage", "0.1.0"));
    }
}
