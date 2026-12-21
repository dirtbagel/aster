//! The start-up check. Aster Link does nothing unless Aster itself started it:
//! just before, Aster leaves a ticket file beside the program holding the hash
//! of a fresh random secret and the time, then hands the secret over stdin.
//! The ticket is deleted as soon as it's read, so each secret works once, and
//! only for a few seconds. Started by hand (or by anything else) there is no
//! ticket and no secret, so it quits at once without opening a port.

use sha2::{Digest, Sha256};

/// The ticket's file name, beside aster-link.exe.
pub const FILE: &str = "link.ticket";
/// How old a ticket may be, in milliseconds.
const MAX_AGE_MS: u64 = 20_000;
/// A ticket dated slightly ahead (a clock adjusting) still counts.
const SKEW_MS: u64 = 5_000;

pub fn sha_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Compares without stopping at the first difference, so timing says nothing.
pub fn same(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// True when `ticket` (the file's text: hash, newline, Unix time in ms) matches
/// `secret` and is fresh at `now_ms`. Secrets shorter than 32 characters never pass.
pub fn check(ticket: &str, secret: &str, now_ms: u64) -> bool {
    if secret.len() < 32 {
        return false;
    }
    let mut lines = ticket.lines();
    let (Some(hash), Some(when)) = (lines.next(), lines.next()) else {
        return false;
    };
    let Ok(when) = when.trim().parse::<u64>() else {
        return false;
    };
    let fresh = when <= now_ms + SKEW_MS && now_ms.saturating_sub(when) <= MAX_AGE_MS;
    fresh && same(hash.trim(), &sha_hex(secret))
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: &str = "0123456789abcdef0123456789abcdef0123456789abcdef";

    fn ticket(secret: &str, when: u64) -> String {
        format!("{}\n{when}\n", sha_hex(secret))
    }

    #[test]
    fn fresh_matching_ticket_passes() {
        assert!(check(&ticket(S, 1_000_000), S, 1_000_000));
        assert!(check(&ticket(S, 1_000_000), S, 1_019_000));
        assert!(check(&ticket(S, 1_004_000), S, 1_000_000));
    }

    #[test]
    fn wrong_old_or_odd_tickets_fail() {
        assert!(!check(&ticket(S, 1_000_000), "x", 1_000_000));
        let other = "f".repeat(48);
        assert!(!check(&ticket(&other, 1_000_000), S, 1_000_000));
        assert!(!check(&ticket(S, 1_000_000), S, 1_021_000));
        assert!(!check(&ticket(S, 1_010_000), S, 1_000_000));
        assert!(!check("", S, 1_000_000));
        assert!(!check(&sha_hex(S), S, 1_000_000));
        assert!(!check(&format!("{}\nsoon\n", sha_hex(S)), S, 1_000_000));
        let short = "abc";
        assert!(!check(&ticket(short, 1_000_000), short, 1_000_000));
    }

    #[test]
    fn same_compares_whole_strings() {
        assert!(same("abc", "abc"));
        assert!(!same("abc", "abd"));
        assert!(!same("abc", "abcd"));
    }
}
