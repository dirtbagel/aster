//! The one web client Aster's online features share. Every request names
//! Aster and its home page, as MET Norway, OpenStreetMap and MusicBrainz ask.

use std::sync::OnceLock;
use std::time::Duration;

pub(crate) fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent("Aster/1.1 (+https://github.com/dirtbagel/aster-app)")
            .timeout(Duration::from_secs(10))
            .build()
            .expect("http client")
    })
}

/// "Song - Remastered 2011" / "Song (feat. X)" → "Song"
pub(crate) fn clean_title(t: &str) -> String {
    let mut s = t.to_string();
    for sep in [" - ", " (", " ["] {
        if let Some(i) = s.find(sep) {
            if i > 0 {
                s.truncate(i);
            }
        }
    }
    s.trim().to_string()
}
