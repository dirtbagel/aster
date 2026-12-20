//! Data for the sky alerts and the Overhead card, from free services that need
//! no key or account and allow use in an app that is sold or shared.
//!
//! - kp: NOAA SWPC's planetary Kp index forecast (US government, public domain),
//!   for aurora alerts
//! - routes: adsb.lol's route lookup (ODbL; routes from the vradarserver
//!   standing data, CC0): where a flight comes from and goes to. One call
//!   carries every callsign the page asks about.

use crate::net::Polite;
use serde::Deserialize;
use serde_json::{json, Value};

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
