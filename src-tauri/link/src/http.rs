//! The little web server: just enough HTTP to hand the phone its page (the
//! phone build in Aster's `phone` folder) and to open the WebSocket at `/link`.
//! Only GET and HEAD, one request per connection, no directory listings, and
//! file names limited to plain letters, digits, dots, dashes and slashes.
//!
//! Every request must name the PC by its IP address in its Host header. That
//! stops a web site the phone visits from reaching the link through a made-up
//! domain name that points at the PC ("DNS rebinding"). The WebSocket also
//! needs an Origin from that same address, so only the page Aster Link served
//! can open it.

use std::collections::HashMap;
use std::net::IpAddr;
use std::path::{Path, PathBuf};

/// A request's first line and headers (names in lower case).
#[derive(Debug)]
pub struct Head {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
}

impl Head {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).map(String::as_str)
    }
}

/// Where the head ends (just past the blank line), if it's all there.
pub fn head_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

pub fn parse(raw: &[u8]) -> Option<Head> {
    let text = std::str::from_utf8(raw).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let method = first.next()?.to_string();
    let target = first.next()?;
    if !first.next()?.starts_with("HTTP/1.") {
        return None;
    }
    // The query string (?…) and fragment don't pick a file.
    let path = target.split(['?', '#']).next()?.to_string();
    let mut headers = HashMap::new();
    for l in lines.take_while(|l| !l.is_empty()) {
        let (k, v) = l.split_once(':')?;
        headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
    }
    Some(Head {
        method,
        path,
        headers,
    })
}

/// The Host header as an IP address and port, or None when it's a name (or
/// missing). `[fe80::1]:39230`, `192.168.1.4:39230` and `192.168.1.4` all work.
/// Anything else after the address (other than a port number) is refused, as the
/// Host is repeated in the page's Content-Security-Policy.
pub fn host_ip(host: &str) -> Option<IpAddr> {
    let port_ok = |p: &str| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit());
    if let Some(rest) = host.strip_prefix('[') {
        let (ip, after) = rest.split_once(']')?;
        if !(after.is_empty() || after.strip_prefix(':').is_some_and(port_ok)) {
            return None;
        }
        let (ip, zone) = ip.split_once('%').unwrap_or((ip, ""));
        if !zone.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return None;
        }
        return ip.parse().ok();
    }
    let ip = match host.split_once(':') {
        Some((h, p)) if port_ok(p) => h,
        Some(_) => return None,
        None => host,
    };
    ip.parse::<std::net::Ipv4Addr>().ok().map(IpAddr::V4)
}

/// May this request be answered? The Host must be an IP address the link could
/// really be reached on (home ranges, or loopback on development builds).
pub fn host_ok(h: &Head) -> bool {
    h.header("host")
        .and_then(host_ip)
        .is_some_and(crate::peers::allowed)
}

/// May this request open the WebSocket? It must ask to, and come from a page
/// at the very address it's talking to (the phone page Aster Link serves).
pub fn upgrade_ok(h: &Head) -> bool {
    let (Some(host), Some(origin)) = (h.header("host"), h.header("origin")) else {
        return false;
    };
    h.method == "GET"
        && h.path == crate::proto::WS_PATH
        && host_ok(h)
        && h.header("upgrade")
            .is_some_and(|u| u.eq_ignore_ascii_case("websocket"))
        && h.header("sec-websocket-key").is_some()
        && h.header("sec-websocket-version") == Some("13")
        && origin == format!("http://{host}")
}

/// The file a path asks for inside `root`, or None if it isn't a plain file name.
pub fn file_for(root: &Path, path: &str) -> Option<PathBuf> {
    let rel = path.strip_prefix('/')?;
    let rel = if rel.is_empty() { "phone.html" } else { rel };
    let plain = rel
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '/'));
    let tidy = rel
        .split('/')
        .all(|p| !p.is_empty() && !p.starts_with('.') && !windows_device(p));
    (plain && tidy && rel.len() < 200).then(|| root.join(rel))
}

/// Names Windows keeps for devices (CON, NUL, COM1…), with or without an
/// extension: opening one would reach the device, not a file in the folder.
fn windows_device(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
}

pub fn content_type(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// A whole response: status line, the safety headers every answer carries, the body.
pub fn response(status: &str, ctype: &str, host: &str, body: &[u8], head_only: bool) -> Vec<u8> {
    let html = ctype.starts_with("text/html");
    let mut out = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {ctype}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\
         Cache-Control: {}\r\n\
         X-Content-Type-Options: nosniff\r\n\
         X-Frame-Options: DENY\r\n\
         Referrer-Policy: no-referrer\r\n\
         Cross-Origin-Resource-Policy: same-origin\r\n",
        body.len(),
        if html { "no-store" } else { "no-cache" },
    );
    if html {
        // The page may only load its own files and talk to this link.
        out.push_str(&format!(
            "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
             img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://{host}; \
             object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n"
        ));
    }
    out.push_str("\r\n");
    let mut bytes = out.into_bytes();
    if !head_only {
        bytes.extend_from_slice(body);
    }
    bytes
}

pub fn plain(status: &str, text: &str) -> Vec<u8> {
    response(
        status,
        "text/plain; charset=utf-8",
        "",
        text.as_bytes(),
        false,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn head(lines: &str) -> Head {
        parse(lines.replace('\n', "\r\n").as_bytes()).unwrap()
    }

    #[test]
    fn parses_a_request() {
        let raw =
            b"GET /assets/a.js?v=2 HTTP/1.1\r\nHost: 192.168.1.4:39230\r\nX-Thing:  y \r\n\r\n";
        let end = head_end(raw).unwrap();
        assert_eq!(end, raw.len());
        let h = parse(&raw[..end]).unwrap();
        assert_eq!(h.method, "GET");
        assert_eq!(h.path, "/assets/a.js");
        assert_eq!(h.header("x-thing"), Some("y"));
        assert!(parse(b"nonsense").is_none());
        assert!(parse(b"GET / SPDY/3\r\n\r\n").is_none());
    }

    #[test]
    fn host_must_be_a_home_address() {
        assert_eq!(
            host_ip("192.168.1.4:39230"),
            Some("192.168.1.4".parse().unwrap())
        );
        assert_eq!(
            host_ip("[fe80::1%25eth0]:39230"),
            Some("fe80::1".parse().unwrap())
        );
        assert_eq!(host_ip("10.0.0.2"), Some("10.0.0.2".parse().unwrap()));
        assert_eq!(host_ip("evil.example:39230"), None);
        assert_eq!(host_ip("192.168.1.4:1; script-src *"), None);
        assert_eq!(host_ip("192.168.1.4:"), None);
        assert_eq!(host_ip("[fe80::1]evil"), None);
        assert_eq!(host_ip("[fe80::1%25eth0 x]:1"), None);
        assert_eq!(host_ip("fe80::1"), None);
        assert!(host_ok(&head(
            "GET / HTTP/1.1\nHost: 192.168.1.4:39230\n\n"
        )));
        assert!(!host_ok(&head(
            "GET / HTTP/1.1\nHost: aster.evil.example:39230\n\n"
        )));
        assert!(!host_ok(&head("GET / HTTP/1.1\nHost: 8.8.8.8\n\n")));
        assert!(!host_ok(&head("GET / HTTP/1.1\n\n")));
    }

    #[test]
    fn websocket_needs_same_origin() {
        let good = "GET /link HTTP/1.1\nHost: 192.168.1.4:39230\nUpgrade: websocket\nConnection: Upgrade\n\
                    Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\nSec-WebSocket-Version: 13\nOrigin: http://192.168.1.4:39230\n\n";
        assert!(upgrade_ok(&head(good)));
        assert!(!upgrade_ok(&head(&good.replace(
            "Origin: http://192.168.1.4:39230",
            "Origin: https://evil.example"
        ))));
        assert!(!upgrade_ok(&head(
            &good.replace("Origin: http://192.168.1.4:39230\n", "")
        )));
        assert!(!upgrade_ok(&head(&good.replace("GET /link", "GET /other"))));
        assert!(!upgrade_ok(&head(
            &good.replace("Upgrade: websocket", "Upgrade: h2c")
        )));
    }

    #[test]
    fn only_plain_files_inside_the_folder() {
        let root = Path::new("/r");
        assert_eq!(file_for(root, "/"), Some(root.join("phone.html")));
        assert_eq!(
            file_for(root, "/assets/x-1.js"),
            Some(root.join("assets/x-1.js"))
        );
        for bad in [
            "/../secret",
            "/a/../../b",
            "/.hidden",
            "/a//b",
            "/a\\b",
            "/%2e%2e/x",
            "/C:/x",
            "nope",
            "/a/",
            "/NUL",
            "/assets/con.js",
            "/COM1.txt",
            "/lpt9",
        ] {
            assert_eq!(file_for(root, bad), None, "{bad}");
        }
    }

    #[test]
    fn responses_carry_safety_headers() {
        let r = String::from_utf8(response(
            "200 OK",
            "text/html; charset=utf-8",
            "10.0.0.2:39230",
            b"hi",
            false,
        ))
        .unwrap();
        assert!(r.contains("Content-Security-Policy:"));
        assert!(r.contains("connect-src 'self' ws://10.0.0.2:39230"));
        assert!(r.contains("X-Frame-Options: DENY"));
        assert!(r.ends_with("\r\n\r\nhi"));
        let h = String::from_utf8(response("200 OK", "image/png", "", b"xyz", true)).unwrap();
        assert!(h.ends_with("\r\n\r\n"));
        assert!(h.contains("Content-Length: 3"));
    }
}
