//! A touchdown measurement is separate from the touchdown edge itself.
//! X-Plane's pre-contact vertical velocity is never labelled as MSFS normal velocity.
use super::normalize::XPlaneMeasurements;
use crate::models::flight_event::LandingRateEstimate;
use ciallo_simulator_protocol::Continuity;

const MAX_PRECONTACT_AGE_US: u64 = 50_000;

#[derive(Debug, Clone)]
pub struct LandingObservation {
    /// The stream sequence of this ground edge, not a comparison of rate values.
    pub contact_sequence: u64,
    pub timestamp_ms: u64,
    pub estimate: Option<LandingRateEstimate>,
}

#[derive(Default)]
pub struct LandingObserver {
    previous_on_ground: Option<bool>,
    last_airborne: Option<(u64, f64)>,
}

impl LandingObserver {
    pub fn reset(&mut self) {
        self.previous_on_ground = None;
        self.last_airborne = None;
    }

    pub fn observe(
        &mut self,
        sequence: u64,
        continuity: Continuity,
        data: &XPlaneMeasurements,
    ) -> Option<LandingObservation> {
        if continuity == Continuity::Duplicate {
            return None;
        }
        if continuity != Continuity::Continuous {
            self.reset();
        }
        if data.paused != Some(false) || data.replaying != Some(false) {
            self.reset();
            return None;
        }
        let Some(on_ground) = data.on_ground else {
            self.reset();
            return None;
        };
        let touchdown = self.previous_on_ground == Some(false) && on_ground;
        self.previous_on_ground = Some(on_ground);
        if !on_ground {
            // Do not retain an older valid velocity across an invalid newest sample.
            self.last_airborne = data.raw_vertical_speed_fpm.map(|v| (data.monotonic_us, v));
        }
        if !touchdown {
            return None;
        }
        let estimate = self.last_airborne.take().and_then(|(time, rate)| {
            let age = data.monotonic_us.checked_sub(time)?;
            if age == 0 || age > MAX_PRECONTACT_AGE_US || rate > 0.0 || !rate.is_finite() {
                return None;
            }
            Some(LandingRateEstimate {
                vertical_speed_fpm: rate,
                observed_vertical_speed_fpm: rate,
                touchdown_normal_velocity_fps: None,
                source: "xplane_precontact_vertical_velocity".into(),
                sample_count: 1,
            })
        });
        Some(LandingObservation {
            contact_sequence: sequence,
            timestamp_ms: data.captured_unix_ms,
            estimate,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::normalize::normalize;
    use super::*;
    use ciallo_simulator_protocol::{DataValue, Snapshot, PROTOCOL_VERSION};
    fn frame(time: u64, on_ground: bool, velocity: Option<f64>) -> XPlaneMeasurements {
        let mut s = Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "landing".into(),
            sequence: 1,
            aircraft_generation: 0,
            captured_unix_ms: time / 1000,
            monotonic_us: time,
            simulator_version: 12000,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        };
        for (key, value) in [
            (
                "sim/flightmodel/failures/onground_any",
                if on_ground { 1.0 } else { 0.0 },
            ),
            ("sim/time/paused", 0.0),
            ("sim/operation/prefs/replay_mode", 0.0),
        ] {
            s.values.insert(key.into(), DataValue::Number(value));
        }
        if let Some(v) = velocity {
            s.values.insert(
                "sim/flightmodel/position/local_vy".into(),
                DataValue::Number(v),
            );
        }
        normalize(&s).unwrap()
    }
    #[test]
    fn uses_last_airborne_velocity_not_the_zeroed_ground_value() {
        let mut observer = LandingObserver::default();
        assert!(observer
            .observe(1, Continuity::Initial, &frame(100_000, false, Some(-2.0)))
            .is_none());
        let contact = observer
            .observe(2, Continuity::Continuous, &frame(120_000, true, Some(0.0)))
            .unwrap();
        assert_eq!(contact.contact_sequence, 2);
        assert_eq!(contact.timestamp_ms, 120);
        let rate = contact.estimate.unwrap();
        assert!((rate.vertical_speed_fpm + 393.700787).abs() < 0.001);
        assert_eq!(rate.touchdown_normal_velocity_fps, None);
        assert_eq!(rate.source, "xplane_precontact_vertical_velocity");
    }
    #[test]
    fn identical_bounce_rates_have_distinct_contact_sequences() {
        let mut observer = LandingObserver::default();
        observer.observe(1, Continuity::Initial, &frame(100_000, false, Some(-2.0)));
        let first = observer
            .observe(2, Continuity::Continuous, &frame(120_000, true, Some(0.0)))
            .unwrap();
        assert!(observer
            .observe(3, Continuity::Continuous, &frame(140_000, true, Some(0.0)))
            .is_none());
        observer.observe(
            4,
            Continuity::Continuous,
            &frame(160_000, false, Some(-2.0)),
        );
        let second = observer
            .observe(5, Continuity::Continuous, &frame(180_000, true, Some(0.0)))
            .unwrap();
        assert_ne!(first.contact_sequence, second.contact_sequence);
        assert_eq!(
            first.estimate.unwrap().vertical_speed_fpm,
            second.estimate.unwrap().vertical_speed_fpm
        );
    }
    #[test]
    fn a_gap_cannot_be_interpreted_as_a_touchdown() {
        for discontinuity in [
            Continuity::Gap,
            Continuity::SessionChanged,
            Continuity::AircraftChanged,
            Continuity::Reset,
        ] {
            let mut observer = LandingObserver::default();
            observer.observe(1, Continuity::Initial, &frame(100_000, false, Some(-2.0)));
            assert!(observer
                .observe(2, discontinuity, &frame(120_000, true, Some(0.0)))
                .is_none());
        }
    }
    #[test]
    fn insufficient_evidence_keeps_contact_but_not_a_fake_zero_rate() {
        for (age, velocity) in [(100_000, Some(-2.0)), (20_000, None), (20_000, Some(2.0))] {
            let mut observer = LandingObserver::default();
            observer.observe(1, Continuity::Initial, &frame(100_000, false, velocity));
            let contact = observer
                .observe(
                    2,
                    Continuity::Continuous,
                    &frame(100_000 + age, true, Some(0.0)),
                )
                .unwrap();
            assert!(contact.estimate.is_none());
        }
    }
    #[test]
    fn pause_and_replay_reset_touchdown_baselines() {
        for replay in [true, false] {
            let mut observer = LandingObserver::default();
            observer.observe(1, Continuity::Initial, &frame(100_000, false, Some(-2.0)));
            let mut invalid = frame(120_000, true, Some(0.0));
            if replay {
                invalid.replaying = Some(true);
            } else {
                invalid.paused = Some(true);
            }
            assert!(observer
                .observe(2, Continuity::Continuous, &invalid)
                .is_none());
            assert!(observer
                .observe(3, Continuity::Continuous, &frame(140_000, true, Some(0.0)))
                .is_none());
        }
    }
}
