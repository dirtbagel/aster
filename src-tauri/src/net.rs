//! The one web client Aster's online features share. Every request names
//! Aster and its home page, as MET Norway, OpenStreetMap, MusicBrainz and the
//! US National Weather Service ask.
//!
//! `send` adds the manners every free service asks for, across a whole public
//! user base:
//! - When a service says it's busy (429, or 503 from MusicBrainz and the like),
//!   Aster leaves it alone for as long as it says (Retry-After), or 10 minutes.
//! - Services with a published allowance get no more than a share of it from
//!   each copy: adsb.lol 400 of its 500 requests a day, Launch Library 2 12 of
//!   its 15 an hour. Callers cache on top of this (see each one).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use std::time::Instant;

/// Aster's home page.
pub(crate) const REPO: &str = "https://github.com/dirtbagel/aster";

/// "Aster/1.2.0 (+https://github.com/dirtbagel/aster)"
pub(crate) const USER_AGENT: &str = concat!(
    "Aster/",
    env!("CARGO_PKG_VERSION"),
    " (+https://github.com/dirtbagel/aster)"
);

/// The start of every client: names Aster, and waits at most `timeout`.
/// Always begin here: reqwest stops the program if no TLS provider is set, and left to
/// itself it has Windows check each site, which keeps some 40 MB of certificate lists in
/// memory. Aster checks sites against Mozilla's list of trusted authorities instead.
pub(crate) fn builder(timeout: Duration) -> reqwest::ClientBuilder {
    // An error only means the updater has set the same one already.
    #[allow(deprecated)] // the updater's choice; the newer one makes Aster much bigger
    let _ = rustls::crypto::ring::default_provider().install_default();
    static TLS: OnceLock<rustls::ClientConfig> = OnceLock::new();
    let tls = TLS.get_or_init(|| {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let mut c = rustls::ClientConfig::builder()
            .with_root_certificates(roots)
            .with_no_client_auth();
        c.alpn_protocols = vec!["http/1.1".into()]; // as reqwest sets it
        c
    });
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(timeout)
        .tls_backend_preconfigured(tls.clone())
}

/// A client that waits at most `timeout` for an answer. Building one can only
/// fail if the system's TLS setup is broken; then a plain client is used.
pub(crate) fn client(timeout: Duration) -> reqwest::Client {
    builder(timeout).build().unwrap_or_default()
}

/// Finds websites only: a name that leads to this PC or the home network has no address here.
struct Websites;
impl reqwest::dns::Resolve for Websites {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        Box::pin(async move {
            let mut found: Vec<std::net::SocketAddr> =
                tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            found.retain(|a| !crate::safe::private(a.ip()));
            if found.is_empty() {
                return Err("not a website's address".into());
            }
            Ok(Box::new(found.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// Whether an address may be loaded for a feed or a plugin. A number isn't looked up
/// (`Websites`), so it is checked here.
pub(crate) fn website(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    matches!(url.scheme(), "http" | "https")
        && !host.is_empty()
        && host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .map_or(true, |ip| !crate::safe::private(ip))
}

/// The start of a client for addresses that come from outside (a feed's pictures, a plugin's
/// requests): it can't be sent to this PC or the home network, by name, number or redirect.
pub(crate) fn outside(timeout: Duration) -> reqwest::ClientBuilder {
    builder(timeout)
        .dns_resolver(std::sync::Arc::new(Websites))
        .redirect(reqwest::redirect::Policy::custom(|a| {
            if a.previous().len() < 10 && website(a.url()) {
                a.follow()
            } else {
                a.stop()
            }
        }))
}

/// A picture from an address in a feed, as a data URL.
pub(crate) async fn picture(
    client: &reqwest::Client,
    url: &str,
    max: usize,
) -> Result<String, String> {
    let u = reqwest::Url::parse(url)
        .ok()
        .filter(website)
        .ok_or("Not a web address")?;
    let r = client.get(u).polite().await?;
    if !r.status().is_success() {
        return Err(format!("The website answered {}", r.status()));
    }
    let said = r
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let bytes = body(r, max).await?;
    picture_url(&bytes, &said).ok_or_else(|| "That isn't a picture".into())
}

/// Picture bytes as a data URL. Goes by the bytes, or else by what the server `said`;
/// a drawing (SVG) or anything else is refused.
pub(crate) fn picture_url(bytes: &[u8], said: &str) -> Option<String> {
    use base64::Engine;
    let kind = crate::players::picture_type(bytes, said);
    let known =
        crate::players::picture_type(bytes, "") != "image/png" || bytes.starts_with(b"\x89PNG");
    if bytes.is_empty() || kind.contains("svg") || !(known || said.starts_with("image/")) {
        return None;
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{kind};base64,{b64}"))
}

/// The biggest answer Aster takes from a service (the week's earthquakes are about 1 MB).
pub(crate) const MAX_ANSWER: usize = 16 * 1024 * 1024;

/// All of an answer, up to `max` bytes: a service that has gone wrong can't fill the memory.
pub(crate) async fn body(mut r: reqwest::Response, max: usize) -> Result<Vec<u8>, String> {
    if r.content_length().is_some_and(|n| n > max as u64) {
        return Err("The answer is too big".into());
    }
    let mut out = Vec::new();
    while let Some(part) = r
        .chunk()
        .await
        .map_err(|_| "The service stopped part way through".to_string())?
    {
        if out.len() + part.len() > max {
            return Err("The answer is too big".into());
        }
        out.extend_from_slice(&part);
    }
    Ok(out)
}

/// The same, read as JSON.
pub(crate) async fn json(r: reqwest::Response) -> Result<serde_json::Value, String> {
    let bytes = body(r, MAX_ANSWER).await?;
    serde_json::from_slice(&bytes)
        .map_err(|_| "The service sent something Aster couldn't read".to_string())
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

/// How many requests a host may get in a window, from each copy of Aster.
fn allowance(host: &str) -> Option<(u32, Duration)> {
    match host {
        "api.adsb.lol" => Some((400, Duration::from_secs(86_400))),
        "ll.thespacedevs.com" => Some((12, Duration::from_secs(3_600))),
        _ => None,
    }
}

#[derive(Default)]
struct Manners {
    /// host -> don't ask again before
    quiet: HashMap<String, Instant>,
    /// host -> (window started, requests in it)
    used: HashMap<String, (Instant, u32)>,
}

fn manners() -> &'static Mutex<Manners> {
    static M: OnceLock<Mutex<Manners>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(Manners::default()))
}

pub(crate) const TOO_LONG: &str = "The service took too long to answer";

/// `request.polite()` in place of `request.send()`: see `send`.
pub(crate) trait Polite {
    async fn polite(self) -> Result<reqwest::Response, String>;
    /// The same, when anything but a good answer is an error to show.
    async fn answer(self) -> Result<reqwest::Response, String>;
}
impl Polite for reqwest::RequestBuilder {
    async fn polite(self) -> Result<reqwest::Response, String> {
        send(self).await
    }
    async fn answer(self) -> Result<reqwest::Response, String> {
        let r = self
            .polite()
            .await
            .map_err(|_| "Couldn't reach the service".to_string())?;
        match r.status() {
            s if s.as_u16() == 429 => {
                Err("The service is busy. Aster will try again in a while.".into())
            }
            s if !s.is_success() => Err(format!("The service answered {s}")),
            _ => Ok(r),
        }
    }
}

/// Send a request politely: refused without asking while the service has said
/// it's busy or this copy has used its share; a busy answer quiets the host.
pub(crate) async fn send(req: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
    let (client, req) = req.build_split();
    let req = req.map_err(|_| "That web address isn't valid".to_string())?;
    let host = req.url().host_str().unwrap_or_default().to_string();
    {
        let mut m = manners().lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if m.quiet.get(&host).is_some_and(|t| now < *t) {
            return Err("The service is busy. Aster will try again in a while.".into());
        }
        if let Some((cap, window)) = allowance(&host) {
            let e = m.used.entry(host.clone()).or_insert((now, 0));
            if now.duration_since(e.0) >= window {
                *e = (now, 0);
            }
            if e.1 >= cap {
                return Err(
                    "Aster has used its share of this service for now. It will try again later."
                        .into(),
                );
            }
            e.1 += 1;
        }
    }
    let r = client.execute(req).await.map_err(|e| {
        if e.is_timeout() {
            TOO_LONG.to_string()
        } else {
            "Couldn't reach the service".to_string()
        }
    })?;
    let code = r.status().as_u16();
    if code == 429 || code == 503 {
        let secs = r
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse::<u64>().ok())
            .unwrap_or(600)
            .clamp(30, 3_600);
        manners()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .quiet
            .insert(host, Instant::now() + Duration::from_secs(secs));
    }
    Ok(r)
}
