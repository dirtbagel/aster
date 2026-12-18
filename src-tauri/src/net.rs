//! The one web client Aster's online features share. Every request names
//! Aster and its home page, as MET Norway, OpenStreetMap and MusicBrainz ask.

use std::sync::OnceLock;
use std::time::Duration;

/// Aster's home page.
pub(crate) const REPO: &str = "https://github.com/dirtbagel/aster";

/// "Aster/1.2.0 (+https://github.com/dirtbagel/aster)"
pub(crate) const USER_AGENT: &str = concat!(
    "Aster/",
    env!("CARGO_PKG_VERSION"),
    " (+https://github.com/dirtbagel/aster)"
);

/// A client that waits at most `timeout` for an answer. Building one can only
/// fail if the system's TLS setup is broken; then a plain client is used.
pub(crate) fn client(timeout: Duration) -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(timeout)
        .build()
        .unwrap_or_default()
}

pub(crate) fn http() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| client(Duration::from_secs(10)))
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
