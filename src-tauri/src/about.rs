//! Settings › About: links to Aster's page and the services it gets its
//! data from (updates are in update.rs). Only the fixed addresses below can be opened.

use windows::core::{HSTRING, PCWSTR};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

use crate::net::REPO;

/// Opens one of Aster's own links in the browser.
#[tauri::command]
pub fn about_open(what: String) -> Result<(), String> {
    let url = match what.as_str() {
        "repo" => REPO,
        "releases" => "https://github.com/dirtbagel/aster/releases",
        "met" => "https://api.met.no",
        "ccby" => "https://creativecommons.org/licenses/by/4.0/",
        "musicbrainz" => "https://musicbrainz.org",
        "caa" => "https://coverartarchive.org",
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
        "pawnio" => "https://pawnio.eu",
        "nws" => "https://www.weather.gov",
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
