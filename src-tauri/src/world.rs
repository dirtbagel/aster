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
        .send()
        .await
        .map_err(|_| "Couldn't reach the service".to_string())?;
    let status = r.status();
    if status.as_u16() == 429 {
        return Err("The service is busy. Aster will try again in a while.".into());
    }
    if !status.is_success() {
        return Err(format!("The service answered {status}"));
    }
    let text = r.text().await.map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

/// A large picture (NASA's image of the day) as a data URL. NASA's picture
/// server can be slow, so this allows 45 seconds and up to 12 MB.
#[tauri::command]
pub async fn world_image(url: String) -> Result<String, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Not a web address".into());
    }
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    let client = C.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("Aster/1.0 (+https://github.com/dirtbagel/aster-app)")
            .timeout(Duration::from_secs(45))
            .build()
            .expect("http client")
    });
    let r = client.get(&url).send().await.map_err(|e| {
        if e.is_timeout() {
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
    let bytes = r
        .bytes()
        .await
        .map_err(|_| "The picture download stopped".to_string())?;
    if bytes.len() > 12 * 1024 * 1024 {
        return Err("The picture is too large".into());
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{kind};base64,{b64}"))
}
