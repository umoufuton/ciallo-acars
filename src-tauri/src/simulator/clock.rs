//! Map plugin monotonic capture times to one stable session clock.
use chrono::{DateTime, Utc};
use ciallo_simulator_protocol::{Continuity, Snapshot};
use std::{
    io,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug)]
pub struct CaptureTime {
    pub utc: DateTime<Utc>,
    pub monotonic: Instant,
}

#[derive(Default)]
pub struct CaptureClock {
    anchor: Option<(u64, CaptureTime)>,
}

/// A local transport may still deliver old bytes from its TCP receive buffer.
/// Check the first capture against the shared host wall clock, then retain a
/// monotonic anchor so later system-clock adjustments do not look like backlog.
#[derive(Default)]
pub struct FreshnessGuard {
    anchor: Option<(u64, Instant)>,
}

impl FreshnessGuard {
    pub fn check(&mut self, sample: &Snapshot, continuity: Continuity,
        received_utc: DateTime<Utc>, received: Instant) -> io::Result<()> {
        const MAX_AGE: Duration = Duration::from_secs(5);
        if self.anchor.is_none() || continuity == Continuity::SessionChanged {
            let capture = i64::try_from(sample.captured_unix_ms).ok()
                .and_then(DateTime::from_timestamp_millis).ok_or_else(invalid_clock)?;
            let offset = received_utc.signed_duration_since(capture);
            let age = offset.abs().to_std().map_err(|_| invalid_clock())?;
            if age > MAX_AGE { return Err(stale_capture()); }
            let capture_instant = if offset < chrono::Duration::zero() {
                received.checked_add(age)
            } else { received.checked_sub(age) }.ok_or_else(invalid_clock)?;
            self.anchor = Some((sample.monotonic_us, capture_instant));
        }
        let (origin_us, origin) = self.anchor.unwrap();
        let elapsed = sample.monotonic_us.checked_sub(origin_us).ok_or_else(invalid_clock)?;
        let capture = origin.checked_add(Duration::from_micros(elapsed)).ok_or_else(invalid_clock)?;
        if received.saturating_duration_since(capture) > MAX_AGE
            || capture.saturating_duration_since(received) > MAX_AGE {
            return Err(stale_capture());
        }
        Ok(())
    }
}

fn stale_capture() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Simulator telemetry is stale or its capture clock is inconsistent")
}

impl CaptureClock {
    pub fn observe(
        &mut self,
        sample: &Snapshot,
        continuity: Continuity,
    ) -> io::Result<CaptureTime> {
        if self.anchor.is_none()
            || matches!(continuity, Continuity::SessionChanged | Continuity::Reset)
        {
            let utc = i64::try_from(sample.captured_unix_ms)
                .ok()
                .and_then(DateTime::from_timestamp_millis)
                .ok_or_else(invalid_clock)?;
            let time = CaptureTime {
                utc,
                monotonic: Instant::now(),
            };
            self.anchor = Some((sample.monotonic_us, time));
            return Ok(time);
        }
        let (origin_us, origin) = self.anchor.unwrap();
        let elapsed_us = sample
            .monotonic_us
            .checked_sub(origin_us)
            .ok_or_else(invalid_clock)?;
        let elapsed = Duration::from_micros(elapsed_us);
        let utc = chrono::Duration::from_std(elapsed)
            .ok()
            .and_then(|delta| origin.utc.checked_add_signed(delta))
            .ok_or_else(invalid_clock)?;
        let monotonic = origin
            .monotonic
            .checked_add(elapsed)
            .ok_or_else(invalid_clock)?;
        Ok(CaptureTime { utc, monotonic })
    }
}

fn invalid_clock() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Invalid simulator capture clock",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use ciallo_simulator_protocol::PROTOCOL_VERSION;

    fn sample() -> Snapshot {
        Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "clock-test".into(),
            sequence: 1,
            aircraft_generation: 1,
            captured_unix_ms: 1_700_000_000_000,
            monotonic_us: 50_000,
            simulator_version: 12000,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        }
    }

    #[test]
    fn delivery_latency_and_system_clock_adjustment_do_not_change_elapsed_time() {
        let mut clock = CaptureClock::default();
        let mut sample = sample();
        let first = clock.observe(&sample, Continuity::Initial).unwrap();
        sample.monotonic_us += 60_000_000;
        sample.captured_unix_ms -= 3_600_000;
        let next = clock.observe(&sample, Continuity::Continuous).unwrap();
        assert_eq!(next.utc - first.utc, chrono::Duration::seconds(60));
        assert_eq!(
            next.monotonic.duration_since(first.monotonic),
            Duration::from_secs(60)
        );
        assert_eq!(
            clock.observe(&sample, Continuity::Duplicate).unwrap().utc,
            next.utc
        );
    }

    #[test]
    fn reset_reanchors_but_a_gap_keeps_elapsed_time() {
        let mut clock = CaptureClock::default();
        let mut sample = sample();
        let first = clock.observe(&sample, Continuity::Initial).unwrap();
        sample.monotonic_us += 10_000_000;
        assert_eq!(
            clock.observe(&sample, Continuity::Gap).unwrap().utc - first.utc,
            chrono::Duration::seconds(10)
        );
        sample.monotonic_us = 0;
        assert!(clock.observe(&sample, Continuity::Continuous).is_err());
        sample.captured_unix_ms += 20_000;
        assert_eq!(
            clock
                .observe(&sample, Continuity::Reset)
                .unwrap()
                .utc
                .timestamp_millis(),
            sample.captured_unix_ms as i64
        );
        sample.captured_unix_ms = u64::MAX;
        assert!(clock.observe(&sample, Continuity::SessionChanged).is_err());
    }

    #[test]
    fn freshness_rejects_old_initial_frames_and_contiguous_tcp_backlog() {
        let mut sample = sample();
        let utc = DateTime::from_timestamp_millis(sample.captured_unix_ms as i64).unwrap();
        let now = Instant::now();
        let mut guard = FreshnessGuard::default();
        assert!(guard.check(&sample, Continuity::Initial, utc + chrono::Duration::seconds(6), now).is_err());
        guard.check(&sample, Continuity::Initial, utc, now).unwrap();
        sample.monotonic_us += 20_000;
        assert!(guard.check(&sample, Continuity::Continuous, utc, now + Duration::from_secs(6)).is_err());
    }

    #[test]
    fn freshness_retains_initial_age_and_ignores_later_wall_clock_adjustments() {
        let mut sample = sample();
        let utc = DateTime::from_timestamp_millis(sample.captured_unix_ms as i64).unwrap();
        let now = Instant::now();
        let mut guard = FreshnessGuard::default();
        guard.check(&sample, Continuity::Initial, utc + chrono::Duration::seconds(4), now).unwrap();
        sample.monotonic_us += 1_000_000;
        guard.check(&sample, Continuity::Continuous, utc - chrono::Duration::hours(1), now + Duration::from_secs(2)).unwrap();
        assert!(guard.check(&sample, Continuity::Duplicate, utc, now + Duration::from_secs(3)).is_err());
        // Airport resets do not reset the plugin's monotonic clock or forgive backlog.
        assert!(guard.check(&sample, Continuity::Reset, utc, now + Duration::from_secs(3)).is_err());
    }
}
