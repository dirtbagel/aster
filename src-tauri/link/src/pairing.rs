//! Pairing and signing in. A phone gets in once by typing (or scanning) the
//! six-digit code Aster shows; it then gets a long random pairing key that only
//! it keeps. Aster stores just the key's SHA-256, so the file on the PC can't be
//! used to sign in. Wrong codes are limited three ways: each address gets three
//! tries a minute, each code ten tries in all (then it's withdrawn and Aster
//! must show a new one), and a code only lasts ten minutes.

use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

use crate::ticket::{same, sha_hex};

/// How long a code works.
pub const CODE_SECS: u64 = 600;
/// Wrong tries one code allows before it's withdrawn.
const CODE_WRONG: u32 = 10;
/// Wrong tries (codes or keys) one address may make per `STRIKE_WINDOW`.
const IP_WRONG: u32 = 3;
const STRIKE_WINDOW: Duration = Duration::from_secs(60);

pub fn random_bytes(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    // With no randomness the keys would be guessable: better not to run at all.
    getrandom::getrandom(&mut b).expect("Windows gave no random numbers");
    b
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// A six-digit code, every value equally likely.
fn six_digits() -> String {
    loop {
        let b = random_bytes(4);
        let n = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        // Drop the top sliver so 0–999999 come out evenly.
        if n < 4_294_000_000 {
            return format!("{:06}", n % 1_000_000);
        }
    }
}

struct Code {
    code: String,
    until: Instant,
    wrong: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Attempt {
    /// The code was right: it's used up and the phone can be given a key.
    Paired,
    /// Wrong code; try again.
    Wrong,
    /// Wrong, and that was the code's last try: Aster should say so.
    Withdrawn,
    /// No code is showing (none asked for, or it ran out).
    Closed,
    /// This address made too many wrong tries; it has to wait.
    Blocked,
}

#[derive(Default)]
pub struct Gate {
    code: Option<Code>,
    /// Per address: wrong tries in the current window, and when it began.
    strikes: HashMap<IpAddr, (u32, Instant)>,
}

impl Gate {
    /// Replaces any code with a new one. Returns it and how long it lasts.
    pub fn new_code(&mut self, now: Instant) -> (String, u64) {
        let code = six_digits();
        self.code = Some(Code {
            code: code.clone(),
            until: now + Duration::from_secs(CODE_SECS),
            wrong: 0,
        });
        (code, CODE_SECS)
    }

    #[cfg(test)]
    fn set_code(&mut self, code: &str, now: Instant) {
        self.code = Some(Code {
            code: code.into(),
            until: now + Duration::from_secs(CODE_SECS),
            wrong: 0,
        });
    }

    pub fn close(&mut self) {
        self.code = None;
    }

    /// Whether this address has used up its tries for now.
    pub fn blocked(&self, ip: IpAddr, now: Instant) -> bool {
        self.strikes
            .get(&ip)
            .is_some_and(|(n, since)| *n >= IP_WRONG && now.duration_since(*since) < STRIKE_WINDOW)
    }

    /// Counts a wrong try (a code or a pairing key) against an address.
    pub fn strike(&mut self, ip: IpAddr, now: Instant) {
        let e = self.strikes.entry(ip).or_insert((0, now));
        if now.duration_since(e.1) >= STRIKE_WINDOW {
            *e = (0, now);
        }
        e.0 += 1;
        // Old entries are dropped so a busy network can't grow the list for ever.
        if self.strikes.len() > 256 {
            self.strikes
                .retain(|_, (_, since)| now.duration_since(*since) < STRIKE_WINDOW);
        }
    }

    pub fn try_code(&mut self, ip: IpAddr, code: &str, now: Instant) -> Attempt {
        if self.blocked(ip, now) {
            return Attempt::Blocked;
        }
        let Some(c) = self.code.as_mut() else {
            return Attempt::Closed;
        };
        if now >= c.until {
            self.code = None;
            return Attempt::Closed;
        }
        if same(code.trim(), &c.code) {
            self.code = None;
            return Attempt::Paired;
        }
        c.wrong += 1;
        let gone = c.wrong >= CODE_WRONG;
        if gone {
            self.code = None;
        }
        self.strike(ip, now);
        if gone {
            Attempt::Withdrawn
        } else {
            Attempt::Wrong
        }
    }
}

/// A paired phone as Aster Link knows it: its id, name and the key's hash.
#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub hash: String,
}

/// A fresh pairing key and its device id. Only the key's hash is ever stored.
pub fn new_key() -> (String, String) {
    (hex(&random_bytes(32)), hex(&random_bytes(6)))
}

/// The paired phone this key belongs to, if any. Every stored hash is compared
/// in full, so the time taken says nothing about how close a guess was.
pub fn find<'a>(devices: &'a [Device], key: &str) -> Option<&'a Device> {
    if key.len() != 64 {
        return None;
    }
    let h = sha_hex(key);
    let mut hit = None;
    for d in devices {
        if same(&d.hash, &h) && hit.is_none() {
            hit = Some(d);
        }
    }
    hit
}

/// A phone's name as shown on the PC: printable, trimmed, at most 40 characters.
pub fn clean_name(raw: &str) -> String {
    let n: String = raw
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(40)
        .collect();
    if n.is_empty() {
        "Phone".into()
    } else {
        n
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn codes_are_six_digits() {
        let mut g = Gate::default();
        for _ in 0..50 {
            let (c, secs) = g.new_code(Instant::now());
            assert_eq!(c.len(), 6);
            assert!(c.chars().all(|x| x.is_ascii_digit()));
            assert_eq!(secs, CODE_SECS);
        }
    }

    #[test]
    fn right_code_pairs_once() {
        let now = Instant::now();
        let mut g = Gate::default();
        g.set_code("123456", now);
        assert_eq!(
            g.try_code(ip("192.168.1.5"), "123456", now),
            Attempt::Paired
        );
        assert_eq!(
            g.try_code(ip("192.168.1.6"), "123456", now),
            Attempt::Closed
        );
    }

    #[test]
    fn no_code_or_expired_code_is_closed() {
        let now = Instant::now();
        let mut g = Gate::default();
        assert_eq!(g.try_code(ip("10.0.0.2"), "000000", now), Attempt::Closed);
        g.set_code("123456", now);
        let later = now + Duration::from_secs(CODE_SECS);
        assert_eq!(g.try_code(ip("10.0.0.2"), "123456", later), Attempt::Closed);
    }

    #[test]
    fn three_wrong_tries_block_an_address_for_a_minute() {
        let now = Instant::now();
        let mut g = Gate::default();
        g.set_code("123456", now);
        let a = ip("192.168.1.7");
        for _ in 0..3 {
            assert_eq!(g.try_code(a, "000000", now), Attempt::Wrong);
        }
        assert_eq!(g.try_code(a, "123456", now), Attempt::Blocked);
        // Another phone still can.
        assert_eq!(
            g.try_code(ip("192.168.1.8"), "123456", now),
            Attempt::Paired
        );
        // And after the minute the first may try again.
        g.set_code("654321", now);
        let later = now + STRIKE_WINDOW;
        assert_eq!(g.try_code(a, "654321", later), Attempt::Paired);
    }

    #[test]
    fn ten_wrong_tries_withdraw_the_code() {
        let now = Instant::now();
        let mut g = Gate::default();
        g.set_code("123456", now);
        let mut last = Attempt::Wrong;
        for i in 0..10 {
            last = g.try_code(ip(&format!("10.0.0.{}", 10 + i)), "999999", now);
        }
        assert_eq!(last, Attempt::Withdrawn);
        assert_eq!(g.try_code(ip("10.0.0.99"), "123456", now), Attempt::Closed);
    }

    #[test]
    fn keys_sign_in_only_their_own_phone() {
        let (k1, id1) = new_key();
        let (k2, id2) = new_key();
        assert_eq!(k1.len(), 64);
        assert_ne!(k1, k2);
        let list = vec![
            Device {
                id: id1.clone(),
                name: "A".into(),
                hash: sha_hex(&k1),
            },
            Device {
                id: id2.clone(),
                name: "B".into(),
                hash: sha_hex(&k2),
            },
        ];
        assert_eq!(find(&list, &k1).map(|d| d.id.clone()), Some(id1));
        assert_eq!(find(&list, &k2).map(|d| d.id.clone()), Some(id2));
        assert!(find(&list, &"0".repeat(64)).is_none());
        assert!(find(&list, "short").is_none());
        assert!(find(&[], &k1).is_none());
    }

    #[test]
    fn stored_hash_is_not_a_key() {
        let (k, id) = new_key();
        let list = vec![Device {
            id,
            name: "A".into(),
            hash: sha_hex(&k),
        }];
        // Someone who read the stored file only has the hash; it signs nothing in.
        assert!(find(&list, &list[0].hash.clone()).is_none());
    }

    #[test]
    fn names_are_cleaned() {
        assert_eq!(clean_name("  Pixel 8 \n"), "Pixel 8");
        assert_eq!(clean_name(""), "Phone");
        assert_eq!(clean_name("\u{7}\u{1b}"), "Phone");
        assert_eq!(clean_name(&"x".repeat(80)).len(), 40);
    }
}
