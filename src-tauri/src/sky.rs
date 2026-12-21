//! Data for the sky alerts and the Overhead card, from free services that need
//! no key or account and allow use in an app that is sold or shared.
//!
//! - kp: NOAA SWPC's planetary Kp index forecast (US government, public domain),
//!   for aurora alerts
//! - kp_now: the latest measured planetary K index from the same service, for the aurora
//!   on the backdrop. Asked for at most once an hour, however often the page asks.
//! - routes: adsb.lol's route lookup (ODbL; routes from the vradarserver
//!   standing data, CC0): where a flight comes from and goes to. One call
//!   carries every callsign the page asks about.

use crate::net::Polite;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The last K index read and when, so the service is asked at most once an hour.
static KP_NOW: Mutex<Option<(Instant, f64)>> = Mutex::new(None);
const KP_EVERY: Duration = Duration::from_secs(60 * 60);

#[derive(Deserialize)]
pub struct Flight {
    callsign: String,
    lat: f64,
    lon: f64,
}

#[tauri::command]
pub async fn sky_kp() -> Result<Value, String> {
    get_json(
        crate::net::http()
            .get("https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json"),
    )
    .await
}

/// The latest planetary K index (0 to 9). SWPC publishes it two ways: a table of three-hour
/// readings, and a minute-by-minute estimate. The table comes first; the estimate is the
/// fallback. Both have changed shape over the years (rows of strings, or objects), so either is read.
#[tauri::command]
pub async fn sky_kp_now() -> Result<f64, String> {
    if let Some((at, v)) = *KP_NOW.lock().map_err(|_| "busy".to_string())? {
        if at.elapsed() < KP_EVERY {
            return if v.is_nan() {
                Err("No reading yet".into())
            } else {
                Ok(v)
            };
        }
    }
    let mut last_err = String::from("No reading yet");
    for url in [
        "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json",
        "https://services.swpc.noaa.gov/json/planetary_k_index_1m.json",
    ] {
        match get_json(crate::net::http().get(url)).await {
            Ok(v) => {
                if let Some(kp) = latest_kp(&v) {
                    if let Ok(mut g) = KP_NOW.lock() {
                        *g = Some((Instant::now(), kp));
                    }
                    return Ok(kp);
                }
                last_err = "The aurora service sent no reading".into();
            }
            Err(e) => last_err = e,
        }
    }
    // Remember the miss too, so a service that's down isn't asked again every few minutes.
    if let Ok(mut g) = KP_NOW.lock() {
        if g.is_none() {
            *g = Some((
                Instant::now() - KP_EVERY + Duration::from_secs(15 * 60),
                f64::NAN,
            ));
        }
    }
    Err(last_err)
}

/// The newest K index in either of SWPC's shapes: a header row then rows, or a list of objects.
fn latest_kp(v: &Value) -> Option<f64> {
    let rows = v.as_array()?;
    let num = |x: &Value| {
        x.as_f64()
            .or_else(|| x.as_str().and_then(|s| s.trim().parse().ok()))
    };
    let ok = |k: f64| (0.0..=9.0).contains(&k);
    if let Some(head) = rows.first().and_then(Value::as_array) {
        let i = head
            .iter()
            .position(|h| h.as_str().is_some_and(|s| s.eq_ignore_ascii_case("kp")))?;
        return rows[1..]
            .iter()
            .rev()
            .filter_map(|r| r.as_array().and_then(|r| r.get(i)).and_then(num))
            .find(|k| ok(*k));
    }
    rows.iter().rev().find_map(|r| {
        ["Kp", "kp", "estimated_kp", "kp_index"]
            .iter()
            .find_map(|k| r.get(*k).and_then(num))
            .filter(|k| ok(*k))
    })
}

#[tauri::command]
pub async fn sky_routes(flights: Vec<Flight>) -> Result<Value, String> {
    let planes: Vec<Value> = flights
        .iter()
        .take(20)
        .map(|f| json!({ "callsign": f.callsign.trim(), "lat": f.lat, "lng": f.lon }))
        .collect();
    if planes.is_empty() {
        return Ok(json!([]));
    }
    get_json(
        crate::net::http()
            .post("https://api.adsb.lol/api/0/routeset")
            .json(&json!({ "planes": planes })),
    )
    .await
}

async fn get_json(req: reqwest::RequestBuilder) -> Result<Value, String> {
    let r = req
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
    r.json::<Value>()
        .await
        .map_err(|_| "The service sent something Aster couldn't read".to_string())
}
