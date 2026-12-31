//! Small safety helpers with no Windows in them, so they can be tested anywhere
//! (Aster Link's tests include this file, see link/src/main.rs):
//! - `private`: whether an address is on this PC or the home network.
//! - `write`: saves a file so that a crash or a power cut can't leave half of it.
//! - `random`: random bytes for codes and keys, or an error. Never zeros.

use std::io::Write;
use std::net::IpAddr;
use std::path::Path;
use std::sync::Mutex;

/// This PC, the home network and other addresses that aren't a website's. What feeds and
/// plugins ask Aster to load must never reach a router or another device at home.
pub fn private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            a == 0
                || v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || (a == 100 && (64..128).contains(&b)) // shared by a provider's customers, and VPNs
                || a >= 224 // multicast, reserved and broadcast
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            // An IPv4 address written as an IPv6 one counts as what it stands for.
            let inside = match s {
                [0, 0, 0, 0, 0, 0 | 0xffff, hi, lo] | [0x64, 0xff9b, 0, 0, 0, 0, hi, lo] => {
                    Some([(hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8])
                }
                _ => None,
            };
            inside.is_some_and(|v4| private(IpAddr::from(v4)))
                || (s[0] & 0xfe00) == 0xfc00 // home networks
                || (s[0] & 0xffc0) == 0xfe80 // this cable or Wi-Fi only
                || s[0] >= 0xff00 // multicast
        }
    }
}

/// Writes beside the file, then swaps it in. One at a time, as two could share the name beside.
pub fn write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let mut beside = path.as_os_str().to_owned();
    beside.push(".tmp");
    let beside = Path::new(&beside);
    let done = std::fs::File::create(beside)
        .and_then(|mut f| {
            f.write_all(bytes)?;
            f.sync_all()
        })
        .and_then(|()| std::fs::rename(beside, path));
    if done.is_err() {
        let _ = std::fs::remove_file(beside);
    }
    done
}

/// Random bytes from the system. A code or key made without them could be guessed, so
/// there is none at all then.
pub fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    getrandom::getrandom(&mut b)
        .map_err(|_| "Windows couldn't make a random code. Try again.".to_string())?;
    Ok(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_and_this_pc_are_private() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "fd00::1",
            "fe80::1",
            "ff02::1",
            "::ffff:192.168.1.1",
            "64:ff9b::7f00:1",
        ] {
            assert!(private(ip.parse().unwrap()), "{ip}");
        }
        assert!(private(IpAddr::from([0, 0, 0, 0])));
        assert!(private(IpAddr::from([0u16; 8])));
    }

    #[test]
    fn websites_are_not() {
        for ip in [
            "1.1.1.1",
            "172.32.0.1",
            "192.0.66.108",
            "100.128.0.1",
            "2606:4700::1111",
            "::ffff:1.1.1.1",
            "64:ff9b::101:101",
        ] {
            assert!(!private(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn a_file_is_replaced_whole() {
        let dir = std::env::temp_dir().join(format!("aster-safe-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.json");
        write(&f, b"first, and longer").unwrap();
        write(&f, b"second").unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"second");
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            1,
            "nothing left beside it"
        );
        assert!(write(&dir.join("no such folder").join("b"), b"x").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn random_bytes_differ() {
        assert_ne!(random::<32>().unwrap(), random::<32>().unwrap());
    }
}
