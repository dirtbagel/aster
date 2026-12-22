//! The World page's data, from free public services that need no account and
//! whose terms allow use in an app that is sold or shared (see SOURCES.md).
//! The page asks for a kind of data by name; the addresses live here.
//!
//! - quakes: USGS, magnitude 4.5 and up in the past week (US public domain)
//! - storms: the US National Hurricane Center's active storms (US public domain)
//! - launches: Launch Library 2, upcoming launches (15 requests an hour, free)
//! - iss: the space station's orbit (CelesTrak), for working out its passes
//! - planes: adsb.lol, aircraft within about 100 km (no key; 500 requests a
//!   day per address; data under the Open Database License, credit shown)
//!
//! The picture of the day is NASA's Image of the Day feed, read by the page.
//! (NASA's Astronomy Picture of the Day was dropped: many of its pictures
//! belong to their photographers, and its API key is only for trying out.)

use crate::net::Polite;
use base64::Engine;
use serde_json::Value;
use std::sync::OnceLock;
use std::time::Duration;

#[tauri::command]
pub async fn world_get(what: String, lat: f64, lon: f64) -> Result<Value, String> {
    let (lat, lon) = (lat.clamp(-89.0, 89.0), lon.clamp(-180.0, 180.0));
    let url = match what.as_str() {
        "quakes" => {
            "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson".to_string()
        }
        "storms" => "https://www.nhc.noaa.gov/CurrentStorms.json".to_string(),
        "launches" => "https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=8".to_string(),
        "iss" => "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE".to_string(),
        // 54 nautical miles is about 100 km.
        "planes" => format!("https://api.adsb.lol/v2/point/{lat:.4}/{lon:.4}/54"),
        _ => return Err("Unknown kind of data".into()),
    };
    fetch(&url).await
}

async fn fetch(url: &str) -> Result<Value, String> {
    let r = crate::net::http()
        .get(url)
        .polite()
        .await
        .map_err(|_| "Couldn't reach the service".to_string())?;
    let status = r.status();
    if status.as_u16() == 429 {
        return Err("The service is busy. Aster will try again in a while.".into());
    }
    if !status.is_success() {
        return Err(format!("The service answered {status}"));
    }
    let text = r
        .text()
        .await
        .map_err(|_| "The service stopped part way through".to_string())?;
    Ok(serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

/// The biggest picture Aster keeps.
const MAX_PICTURE: usize = 12 * 1024 * 1024;

/// NASA lists its pictures at full size, sometimes 30 MB and more. Its site also hands out
/// smaller copies: this asks for one 1600 pixels wide, plenty for any window.
fn smaller(url: &str) -> Option<String> {
    let at = url.split("://").nth(1)?;
    let nasa = at.starts_with("www.nasa.gov/wp-content/uploads/");
    (nasa && !url.contains('?')).then(|| format!("{url}?w=1600"))
}

/// A large picture (NASA's image of the day) as a data URL. NASA's picture
/// server can be slow, so this allows 45 seconds and up to 12 MB.
#[tauri::command]
pub async fn world_image(url: String) -> Result<String, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Not a web address".into());
    }
    if let Some(small) = smaller(&url) {
        // A few pictures are too big for NASA's server to shrink; ask for the original then.
        if let Ok(data) = picture(&small).await {
            return Ok(data);
        }
    }
    picture(&url).await
}

async fn picture(url: &str) -> Result<String, String> {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    let client = C.get_or_init(|| crate::net::client(Duration::from_secs(45)));
    let mut r = client.get(url).polite().await.map_err(|e| {
        if e == crate::net::TOO_LONG {
            "NASA took too long to send the picture".to_string()
        } else {
            "Couldn't reach NASA's picture server".to_string()
        }
    })?;
    if !r.status().is_success() {
        return Err(format!("NASA answered {}", r.status()));
    }
    let kind = r
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .map(|v| v.trim().to_string())
        .unwrap_or_default();
    // Some servers leave the type out; go by the file name then.
    let kind = if kind.starts_with("image/") && !kind.contains("svg") {
        kind
    } else {
        let l = url.to_ascii_lowercase();
        if l.ends_with(".png") {
            "image/png".into()
        } else if l.ends_with(".gif") {
            "image/gif".into()
        } else if l.ends_with(".jpg") || l.ends_with(".jpeg") {
            "image/jpeg".into()
        } else {
            return Err("That isn't a picture".into());
        }
    };
    // Give up on one that is too big before downloading it, or as soon as it proves to be.
    let too_large = || "The picture is too large".to_string();
    if r.content_length().is_some_and(|n| n > MAX_PICTURE as u64) {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    while let Some(part) = r
        .chunk()
        .await
        .map_err(|_| "The picture download stopped".to_string())?
    {
        if bytes.len() + part.len() > MAX_PICTURE {
            return Err(too_large());
        }
        bytes.extend_from_slice(&part);
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{kind};base64,{b64}"))
}
