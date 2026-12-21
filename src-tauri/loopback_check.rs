// The build check that keeps Aster itself on this PC. Aster's own code (src/)
// may only listen on 127.0.0.1; the phone link's listening lives in the separate
// Aster Link program (link/), which runs only while its switch is on. build.rs
// runs this before every build, so a change that makes Aster listen on the
// network fails to build, here and in build.yml. The Aster Link crate's tests
// run the same check on sample code (link/src/main.rs includes this file).

/// What gives away a wider address: "all addresses" in its usual spellings.
const WIDE: &[&str] = &[
    "0.0.0.0",
    "UNSPECIFIED",
    "\"::\"",
    "\"[::]",
    "INADDR_ANY",
    "in6addr_any",
];
/// Calls that open a port.
const BINDS: &[&str] = &["bind(", "bind_addr("];
/// What an allowed bind names.
const LOOPBACK: &[&str] = &["127.0.0.1", "LOCALHOST", "LISTEN_ADDR"];

/// Problems in one file's text, as "line: why" strings.
pub fn problems(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for (n, line) in text.lines().enumerate() {
        let code = line.split("//").next().unwrap_or("");
        if let Some(w) = WIDE.iter().find(|w| code.contains(*w)) {
            out.push(format!("line {}: {w} (all addresses)", n + 1));
        } else if BINDS.iter().any(|b| code.contains(b))
            && !LOOPBACK.iter().any(|l| code.contains(l))
        {
            out.push(format!(
                "line {}: opens a port without naming 127.0.0.1",
                n + 1
            ));
        }
    }
    out
}

/// A constant bind address must be loopback too (spotify.rs keeps its own in LISTEN_ADDR).
pub fn bad_constants(text: &str) -> Vec<String> {
    text.lines()
        .enumerate()
        .filter(|(_, l)| l.contains("const LISTEN_ADDR") && !l.contains("\"127.0.0.1:"))
        .map(|(n, _)| format!("line {}: LISTEN_ADDR isn't 127.0.0.1", n + 1))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_binds_pass() {
        assert!(problems(r#"TcpListener::bind(("127.0.0.1", p)).await"#).is_empty());
        assert!(problems("TcpListener::bind(LISTEN_ADDR).await").is_empty());
        assert!(
            problems("let a = SocketAddr::from((Ipv4Addr::LOCALHOST, 9)); s.bind(a)").is_empty()
        );
        assert!(problems("// bind(\"0.0.0.0\") would be wrong").is_empty());
        assert!(bad_constants(r#"const LISTEN_ADDR: &str = "127.0.0.1:43821";"#).is_empty());
    }

    #[test]
    fn wider_binds_fail() {
        for bad in [
            r#"TcpListener::bind("0.0.0.0:39217")"#,
            r#"TcpListener::bind((Ipv4Addr::UNSPECIFIED, 1))"#,
            r#"UdpSocket::bind("[::]:0")"#,
            r#"TcpListener::bind(("::", 5))"#,
            r#"TcpListener::bind(addr)"#,
        ] {
            assert!(!problems(bad).is_empty(), "{bad}");
        }
        assert!(!bad_constants(r#"const LISTEN_ADDR: &str = "192.168.1.2:43821";"#).is_empty());
    }

    #[test]
    fn asters_own_code_passes() {
        // Run from the Aster Link crate: its folder sits beside Aster's src/.
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src");
        let mut files = 0;
        for e in std::fs::read_dir(dir).unwrap() {
            let p = e.unwrap().path();
            if p.extension().is_some_and(|x| x == "rs") {
                let t = std::fs::read_to_string(&p).unwrap();
                assert!(
                    problems(&t).is_empty() && bad_constants(&t).is_empty(),
                    "{}",
                    p.display()
                );
                files += 1;
            }
        }
        assert!(files > 10);
    }
}
