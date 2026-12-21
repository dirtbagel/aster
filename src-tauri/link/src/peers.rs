//! Who may reach Aster Link: only devices on the home network. Anything from
//! the internet, a carrier's shared range or a VPN's is dropped before a single
//! byte is read. The Windows Firewall rule (private networks, local subnet only)
//! is a second wall in front of this one.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// True for addresses a phone on the home network can have: the private IPv4
/// ranges (RFC 1918), IPv4 link-local, IPv6 unique-local (fc00::/7) and IPv6
/// link-local (fe80::/10). IPv4 written as IPv6 (::ffff:a.b.c.d) counts as IPv4.
pub fn is_home(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => home_v4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => home_v4(v4),
            None => home_v6(v6),
        },
    }
}

fn home_v4(ip: Ipv4Addr) -> bool {
    // 10/8, 172.16/12, 192.168/16, and 169.254/16 (link-local).
    ip.is_private() || ip.is_link_local()
}

fn home_v6(ip: Ipv6Addr) -> bool {
    let first = ip.segments()[0];
    // fc00::/7 (unique local) or fe80::/10 (link local).
    (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
}

/// Loopback is the PC itself. Aster Link only lets it in on development builds,
/// so the link can be tried on one computer; the real program refuses it too.
pub fn allowed(ip: IpAddr) -> bool {
    is_home(ip) || (cfg!(debug_assertions) && ip.is_loopback())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(s: &str) -> bool {
        is_home(s.parse().unwrap())
    }

    #[test]
    fn home_ranges_pass() {
        for a in [
            "10.0.0.1",
            "10.255.255.254",
            "172.16.0.1",
            "172.31.255.1",
            "192.168.1.20",
            "169.254.3.4",
            "fd12:3456::1",
            "fc00::1",
            "fe80::1",
            "febf::1",
            "::ffff:192.168.0.9",
        ] {
            assert!(ok(a), "{a} should be home");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        for a in [
            "8.8.8.8",
            "1.1.1.1",
            "172.15.0.1",
            "172.32.0.1",
            "192.169.0.1",
            "100.64.0.1",
            "127.0.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "192.0.2.2",
            "2001:db8::1",
            "2606:4700::1111",
            "::1",
            "::",
            "fec0::1",
            "ff02::1",
            "::ffff:8.8.8.8",
        ] {
            assert!(!ok(a), "{a} should be refused");
        }
    }
}
