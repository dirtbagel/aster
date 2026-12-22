//! Lets a background loop sleep until there is something to do. The loop waits
//! on its bell with a slow back-up time; whoever changes something rings it.

use std::sync::{Condvar, Mutex};
use std::time::Duration;

pub struct Bell {
    rung: Mutex<bool>,
    wake: Condvar,
}

impl Bell {
    pub const fn new() -> Bell {
        Bell {
            rung: Mutex::new(false),
            wake: Condvar::new(),
        }
    }

    /// Wakes the loop now, or as soon as it next waits.
    pub fn ring(&self) {
        *self.rung.lock().unwrap_or_else(|e| e.into_inner()) = true;
        self.wake.notify_all();
    }

    /// Sleeps until the bell rings or `most` has passed.
    pub fn wait(&self, most: Duration) {
        let rung = self.rung.lock().unwrap_or_else(|e| e.into_inner());
        let (mut rung, _) = self
            .wake
            .wait_timeout_while(rung, most, |r| !*r)
            .unwrap_or_else(|e| e.into_inner());
        *rung = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn a_ring_before_the_wait_still_counts() {
        let b = Bell::new();
        b.ring();
        let t = Instant::now();
        b.wait(Duration::from_secs(5));
        assert!(t.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn it_waits_the_whole_time_when_nothing_rings() {
        let b = Bell::new();
        b.ring();
        b.wait(Duration::from_secs(5));
        let t = Instant::now();
        b.wait(Duration::from_millis(60));
        assert!(t.elapsed() >= Duration::from_millis(60));
    }
}
