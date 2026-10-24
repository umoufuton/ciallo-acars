//! Pause suppresses aircraft-data deadlines only while the transport stays live.
use std::time::{Duration, Instant};

pub struct StreamHealth {
    aircraft_at: Instant,
    heartbeat_at: Instant,
    paused: bool,
}

impl StreamHealth {
    pub fn new(now: Instant) -> Self {
        Self {
            aircraft_at: now,
            heartbeat_at: now,
            paused: false,
        }
    }

    pub fn aircraft(&mut self, now: Instant) {
        self.aircraft_at = now;
        self.heartbeat_at = now;
    }

    pub fn heartbeat(&mut self, now: Instant) {
        self.heartbeat_at = now;
    }

    pub fn pause(&mut self, flags: u32, now: Instant) {
        // Same current Pause_EX1 flags used by the existing event engine.
        let paused = flags & 13 != 0;
        if self.paused && !paused {
            // Give the resumed aircraft stream a full deadline to deliver a sample.
            self.aircraft_at = now;
        }
        self.paused = paused;
        self.heartbeat(now);
    }

    pub fn paused(&self) -> bool {
        self.paused
    }

    pub fn timed_out(&self, now: Instant, timeout: Duration) -> bool {
        let last = if self.paused {
            self.heartbeat_at
        } else {
            self.aircraft_at
        };
        now.saturating_duration_since(last) > timeout
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const TIMEOUT: Duration = Duration::from_secs(5);
    #[test]
    fn live_paused_stream_is_kept_but_dead_paused_stream_expires() {
        for flags in [1, 4, 8, 13] {
            let start = Instant::now();
            let mut health = StreamHealth::new(start);
            health.pause(flags, start);
            for seconds in 1..=60 {
                let now = start + Duration::from_secs(seconds);
                health.heartbeat(now);
                assert!(!health.timed_out(now, TIMEOUT));
            }
            assert!(health.timed_out(start + Duration::from_secs(66), TIMEOUT));
        }
    }

    #[test]
    fn resume_has_grace_but_heartbeats_and_repeated_unpause_do_not_hide_missing_data() {
        let start = Instant::now();
        let mut health = StreamHealth::new(start);
        health.pause(4, start);
        let resumed = start + Duration::from_secs(60);
        health.pause(0, resumed);
        assert!(!health.timed_out(resumed, TIMEOUT));
        let later = resumed + Duration::from_secs(6);
        health.pause(0, later);
        health.heartbeat(later);
        assert!(health.timed_out(later, TIMEOUT));
        health.aircraft(later);
        assert!(!health.timed_out(later, TIMEOUT));
        assert!(!StreamHealth::new(later).paused());
    }
}
