//! When Spotify says "too many requests", how long to leave it alone. Since July 2026 it gives each
//! developer account a quota for each group of requests, and can ask for hours of quiet once one is
//! used up. Asking again before then never works, so Aster answers for it until the time is over.

use std::collections::HashMap;
use std::time::{Duration, Instant};

const DAY: Duration = Duration::from_secs(86_400);
/// Used when Spotify doesn't say how long to wait.
const UNSAID: Duration = Duration::from_secs(60);

/// Everything, for a short-term limit: that one counts all of an app's requests together.
const ALL: &str = "all";

#[derive(Default)]
pub struct Pace {
    /// what was asked for -> (don't ask again before, whether the quota is used up)
    quiet: HashMap<&'static str, (Instant, bool)>,
}

/// Which requests are likely to share a quota. Spotify doesn't publish its groups, so reading and
/// changing are kept apart: one being used up shouldn't stop the other from being tried.
fn group(path: &str, reading: bool) -> &'static str {
    let path = path
        .strip_prefix("https://api.spotify.com/v1")
        .unwrap_or(path);
    let is = |p: &str| path.starts_with(p);
    match (
        is("/me/library") || is("/me/tracks"),
        is("/me/playlists") || is("/playlists"),
        reading,
    ) {
        (true, _, true) => "library",
        (true, _, false) => "library changes",
        (_, true, true) => "playlists",
        (_, true, false) => "playlist changes",
        _ if is("/me/player") => "player",
        _ if is("/albums") => "albums",
        _ => "account",
    }
}

impl Pace {
    /// What to tell the user instead of asking, while Spotify wants quiet.
    pub fn wait(&self, path: &str, reading: bool, now: Instant) -> Option<String> {
        [ALL, group(path, reading)]
            .iter()
            .filter_map(|g| self.quiet.get(g))
            .filter(|(until, _)| *until > now)
            .max_by_key(|(until, _)| *until)
            .map(|(until, quota)| message(*until - now, *quota))
    }

    /// Spotify answered "too many requests". Returns what to tell the user.
    pub fn refused(
        &mut self,
        path: &str,
        reading: bool,
        retry_after: Option<u64>,
        quota: bool,
        now: Instant,
    ) -> String {
        let wait = retry_after
            .map_or(UNSAID, Duration::from_secs)
            .clamp(Duration::from_secs(1), DAY);
        let what = if quota { group(path, reading) } else { ALL };
        self.quiet.insert(what, (now + wait, quota));
        message(wait, quota)
    }
}

fn message(wait: Duration, quota: bool) -> String {
    let s = wait.as_secs().max(1);
    let (n, unit) = match s {
        0..=89 => (s, "second"),
        90..=5_399 => (s.div_ceil(60), "minute"),
        _ => (s.div_ceil(3_600), "hour"),
    };
    let many = if n == 1 { "" } else { "s" };
    if quota {
        format!("Spotify's limit for your account is used up. Try again in about {n} {unit}{many}.")
    } else {
        format!("Spotify asked Aster to slow down. Try again in {n} {unit}{many}.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_used_up_quota_stops_only_its_own_group() {
        let (mut p, now) = (Pace::default(), Instant::now());
        let said = p.refused("/me/library/contains?uris=x", true, Some(18_000), true, now);
        assert!(said.ends_with("about 5 hours."), "{said}");
        assert!(p.wait("/me/tracks/contains?ids=x", true, now).is_some());
        assert!(p.wait("/me/library?uris=x", false, now).is_none());
        assert!(p.wait("/me/player/queue", true, now).is_none());
        let later = now + Duration::from_secs(18_001);
        assert!(p.wait("/me/library/contains?uris=x", true, later).is_none());
    }

    #[test]
    fn a_short_limit_stops_everything_until_it_is_over() {
        let (mut p, now) = (Pace::default(), Instant::now());
        p.refused("/me/player/queue", true, Some(20), false, now);
        let said = p.wait("/playlists/x/items", false, now).unwrap();
        assert!(said.ends_with("in 20 seconds."), "{said}");
        let later = now + Duration::from_secs(21);
        assert!(p.wait("/me/player/queue", true, later).is_none());
    }

    #[test]
    fn the_next_page_of_playlists_counts_as_playlists() {
        let next = "https://api.spotify.com/v1/me/playlists?offset=50";
        assert_eq!(group(next, true), "playlists");
    }

    #[test]
    fn no_time_given_means_a_minute() {
        let (mut p, now) = (Pace::default(), Instant::now());
        p.refused("/me", true, None, false, now);
        assert!(p.wait("/me", true, now + Duration::from_secs(59)).is_some());
        assert!(p.wait("/me", true, now + Duration::from_secs(61)).is_none());
    }
}
