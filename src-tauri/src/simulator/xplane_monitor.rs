//! Stateful X-Plane frame admission and shared event-engine integration.
use super::{
    monitor::{self, ControlEvent, FlightBatch, SampleTiming},
    xplane::BridgeFrame,
};
use crate::{flight::tracker::FlightTracker, models::aircraft_data::AircraftData};
use ciallo_simulator_protocol::Continuity;
use serde::Serialize;
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", content = "field", rename_all = "snake_case")]
pub enum MonitoringState {
    Ready,
    Paused,
    Replay,
    Duplicate,
    Missing(&'static str),
    DifferentInstance,
}

pub struct FrameOutput {
    pub state: MonitoringState,
    pub aircraft: Option<AircraftData>,
    pub batches: Vec<FlightBatch>,
}

#[derive(Default)]
pub struct XPlaneMonitor {
    pub scenery_status: super::scenery_cache::SceneryStatus,
    pub coverage: Option<super::coverage::Coverage>,
    // Survives socket reconnection; an active flight must not move to another
    // simulator process or aircraft when that process happens to own the port.
    binding: Option<(Uuid, String, u64)>,
    crash_count: Option<u64>,
    last_instance: Option<(String, u64, Option<String>)>,
    // Unlike the per-socket protocol observer, this survives reconnects.
    last_counters: Option<(u64, u64)>,
    transport_observed: bool,
    bound_installation: Option<String>,
}

impl XPlaneMonitor {
    pub fn connection_lost(&mut self, tracker: Option<&mut FlightTracker>) {
        self.scenery_status = super::scenery_cache::SceneryStatus::Unavailable;
        self.coverage = None;
        if !std::mem::take(&mut self.transport_observed) { return; }
        let Some(tracker) = tracker else { return; };
        // Do not attribute an old connection's cleanup to a replacement flight.
        if self.binding.as_ref().map(|b| b.0) != Some(tracker.flight_id()) { return; }
        if let Some(evidence) = tracker.flight.monitoring_evidence.as_mut() {
            evidence.connection_interruptions = evidence.connection_interruptions.saturating_add(1);
            evidence.complete_event_coverage = false;
            // No sample was observed: retain frame counts and capture timestamps.
        }
    }

    pub fn process(
        &mut self,
        frame: &BridgeFrame,
        mut tracker: Option<&mut FlightTracker>,
    ) -> FrameOutput {
        // Source selection can race a start command. Check while the caller
        // holds the tracker lock, before controls, samples or evidence mutate it.
        if tracker.as_ref().is_some_and(|t|
            super::session::Source::of(&t.flight.environment) != Some(super::session::Source::XPlane)) {
            self.coverage = None;
            return FrameOutput { state: MonitoringState::DifferentInstance, aircraft: None, batches: Vec::new() };
        }
        self.transport_observed = true;
        let output = self.process_inner(frame, tracker.as_deref_mut());
        if output.state != MonitoringState::Duplicate {
            if let Some(tracker) = tracker {
                let evidence = tracker.flight.monitoring_evidence.get_or_insert_with(||
                    crate::models::flight::MonitoringEvidence::new("X-Plane", frame.captured.utc));
                evidence.last_observed_at = evidence.last_observed_at.max(frame.captured.utc);
                evidence.observed_frames = evidence.observed_frames.saturating_add(1);
                if output.state == MonitoringState::Ready {
                    evidence.usable_frames = evidence.usable_frames.saturating_add(1);
                } else {
                    evidence.suspended_frames = evidence.suspended_frames.saturating_add(1);
                    evidence.complete_event_coverage = false;
                }
                // Missing required measurements can suspend the entire sample.
                // Retain the affected event list too, not only the frame count.
                // Pause/replay are deliberate suspensions rather than field loss.
                if output.state == MonitoringState::Ready || matches!(output.state, MonitoringState::Missing(_)) {
                    if let Some(coverage) = &self.coverage {
                        for entry in &coverage.events {
                            let list = match entry.availability {
                                super::coverage::Availability::Available => continue,
                                super::coverage::Availability::Partial => &mut evidence.partial_events,
                                super::coverage::Availability::Unavailable => &mut evidence.unavailable_events,
                            };
                            if !list.contains(&entry.event) { list.push(entry.event); }
                            evidence.complete_event_coverage = false;
                        }
                    }
                }
                if !matches!(frame.continuity, Continuity::Initial | Continuity::Continuous) {
                    evidence.discontinuities = evidence.discontinuities.saturating_add(1);
                    evidence.complete_event_coverage = false;
                }
            }
        }
        output
    }

    fn process_inner(
        &mut self,
        frame: &BridgeFrame,
        mut tracker: Option<&mut FlightTracker>,
    ) -> FrameOutput {
        let mut output = FrameOutput {
            state: MonitoringState::Ready,
            aircraft: None,
            batches: Vec::new(),
        };
        if frame.continuity == Continuity::Duplicate {
            output.state = MonitoringState::Duplicate;
            return output;
        }
        self.coverage = Some(super::coverage::xplane(&frame.measurements));
        let flight_id = tracker.as_ref().map(|t| t.flight_id());
        if self.binding.as_ref().map(|b| b.0) != flight_id {
            self.binding = flight_id.map(|id| {
                let (session, generation, installation) = self.last_instance.clone().unwrap_or_else(|| {
                    (
                        frame.snapshot.session.clone(),
                        frame.snapshot.aircraft_generation,
                        frame.snapshot.installation_path.clone(),
                    )
                });
                self.bound_installation = installation;
                (id, session, generation)
            });
            self.crash_count = None;
        }
        if self.binding.as_ref().is_some_and(|(_, session, aircraft)| {
            *session != frame.snapshot.session || *aircraft != frame.snapshot.aircraft_generation
                || self.bound_installation != frame.snapshot.installation_path
        }) {
            if let Some(t) = tracker.as_deref_mut() {
                t.disconnect_telemetry();
            }
            output.state = MonitoringState::DifferentInstance;
            self.coverage = None;
            return output;
        }
        let instance = (
            frame.snapshot.session.clone(),
            frame.snapshot.aircraft_generation,
            frame.snapshot.installation_path.clone(),
        );
        if self.last_instance.as_ref() == Some(&instance)
            && self.last_counters.is_some_and(|(crashes, resets)|
                frame.snapshot.crash_count < crashes || frame.snapshot.discontinuity_count < resets)
        {
            if let Some(t) = tracker.as_deref_mut() { t.disconnect_telemetry(); }
            self.coverage = None;
            output.state = MonitoringState::Missing("lifecycle_counters");
            return output;
        }
        self.last_instance = Some(instance);
        self.last_counters = Some((frame.snapshot.crash_count, frame.snapshot.discontinuity_count));
        if frame.continuity != Continuity::Continuous {
            if let Some(t) = tracker.as_deref_mut() {
                t.interrupt_telemetry();
            }
        }

        let previous_crash_count = self.crash_count.replace(frame.snapshot.crash_count);
        let m = &frame.measurements;
        // Replayed or unknown control state cannot supply live flight events.
        let suspended = if m.replaying == Some(true) {
            Some(MonitoringState::Replay)
        } else if m.replaying.is_none() {
            Some(MonitoringState::Missing("replaying"))
        } else if m.paused.is_none() {
            Some(MonitoringState::Missing("paused"))
        } else {
            None
        };
        if let Some(state) = suspended {
            if let Some(t) = tracker.as_deref_mut() {
                t.disconnect_telemetry();
            }
            output.state = state;
            return output;
        }
        if let Some(t) = tracker.as_deref_mut() {
            output.batches.push(monitor::process_control(
                t,
                ControlEvent::Pause(if m.paused == Some(true) { 1 } else { 0 }),
                frame.captured.utc,
            ));
            if previous_crash_count.is_some_and(|count| frame.snapshot.crash_count > count) {
                output.batches.push(monitor::process_control(
                    t,
                    ControlEvent::Crash,
                    frame.captured.utc,
                ));
            }
        }
        if m.paused == Some(true) {
            output.state = MonitoringState::Paused;
            return output;
        }
        let data = match AircraftData::try_from(m) {
            Ok(data) => data,
            Err(error) => {
                if let Some(t) = tracker.as_deref_mut() {
                    t.interrupt_telemetry();
                }
                output.state = MonitoringState::Missing(error.0);
                return output;
            }
        };
        if let Some(t) = tracker {
            // A contact rate belongs only to this exact ground edge, not the next
            // sample after a dropped frame or a stale measurement from an old landing.
            let landing = frame
                .landing
                .as_ref()
                .filter(|contact| {
                    frame.continuity == Continuity::Continuous
                        && data.on_ground
                        && contact.contact_sequence == frame.snapshot.sequence
                        && contact.timestamp_ms == data.timestamp
                })
                .and_then(|contact| contact.estimate.as_ref());
            output.batches.push(monitor::process_sample(
                t,
                &data,
                SampleTiming::External {
                    captured: frame.captured,
                    landing,
                },
            ));
        }
        output.aircraft = Some(data);
        output
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        models::{
            flight::NetworkType,
            flight_event::{EventKind, LandingRateEstimate},
        },
        simulator::{
            adapter::tests::measurements, clock::CaptureTime, landing::LandingObservation,
        },
    };
    use chrono::{TimeZone, Utc};
    use ciallo_simulator_protocol::{Snapshot, PROTOCOL_VERSION};
    use std::time::Instant;

    fn frame(sequence: u64) -> BridgeFrame {
        let mut m = measurements();
        m.paused = Some(false);
        m.replaying = Some(false);
        m.captured_unix_ms = 1700000000000 + sequence * 20;
        BridgeFrame {
            captured: CaptureTime {
                utc: Utc.timestamp_millis_opt(m.captured_unix_ms as i64).unwrap(),
                monotonic: Instant::now(),
            },
            snapshot: Snapshot {
                protocol: PROTOCOL_VERSION,
                session: "instance-a".into(),
                sequence,
                aircraft_generation: 1,
                captured_unix_ms: m.captured_unix_ms,
                monotonic_us: sequence * 20000,
                simulator_version: 12000,
                plugin_version: "0.1.0".into(),
            installation_path: None,
                crash_count: 0,
                discontinuity_count: 0,
                values: Default::default(),
            },
            continuity: if sequence == 1 {
                Continuity::Initial
            } else {
                Continuity::Continuous
            },
            measurements: m,
            landing: None,
        }
    }

    fn tracker() -> FlightTracker {
        let mut tracker = FlightTracker::new(
            "CCA1".into(),
            "ZBAA".into(),
            "ZSPD".into(),
            "A320".into(),
            NetworkType::Offline,
            None,
            None,
            35000.0,
        );
        tracker.force_cruising();
        tracker.flight.environment.simulator = "X-Plane 12".into();
        tracker
    }

    #[test]
    fn foreign_source_frame_cannot_write_events_or_monitoring_evidence() {
        let mut monitor = XPlaneMonitor::default();
        let mut tracker = tracker();
        tracker.flight.environment.simulator = "Microsoft Flight Simulator 2024".into();
        let before = serde_json::to_value(&tracker.flight).unwrap();
        let mut sample = frame(1);
        sample.snapshot.crash_count = 1;
        sample.measurements.paused = Some(true);
        let output = monitor.process(&sample, Some(&mut tracker));
        assert_eq!(output.state, MonitoringState::DifferentInstance);
        assert!(output.batches.is_empty());
        assert!(output.aircraft.is_none());
        assert_eq!(serde_json::to_value(&tracker.flight).unwrap(), before);
        monitor.connection_lost(Some(&mut tracker));
        assert_eq!(serde_json::to_value(&tracker.flight).unwrap(), before);
    }

    #[test]
    fn frames_drive_existing_touchdown_and_quality_events_with_matching_contact_only() {
        for (matching, flaps) in [(true, Some(3)), (false, Some(3)), (true, None)] {
            let mut monitor = XPlaneMonitor::default();
            let mut tracker = tracker();
            assert_eq!(
                monitor.process(&frame(1), Some(&mut tracker)).state,
                MonitoringState::Ready
            );
            monitor.process(&frame(2), Some(&mut tracker));
            let mut contact = frame(3);
            contact.measurements.flaps_index = flaps;
            if flaps.is_none() {
                contact.measurements.landing_lights = None;
                contact.measurements.strobe_lights = None;
                contact.measurements.beacon_lights = None;
                contact.measurements.stall_warning = None;
            }
            contact.measurements.on_ground = Some(true);
            contact.measurements.radio_altitude_ft = Some(0.0);
            contact.landing = Some(LandingObservation {
                contact_sequence: if matching { 3 } else { 2 },
                timestamp_ms: contact.measurements.captured_unix_ms,
                estimate: Some(LandingRateEstimate {
                    vertical_speed_fpm: -500.0,
                    observed_vertical_speed_fpm: -500.0,
                    touchdown_normal_velocity_fps: None,
                    source: "xplane_precontact_vertical_velocity".into(),
                    sample_count: 1,
                }),
            });
            let result = monitor.process(&contact, Some(&mut tracker));
            assert_eq!(result.state, MonitoringState::Ready);
            assert!(tracker
                .flight
                .events
                .iter()
                .any(|e| e.kind == EventKind::Touchdown));
            assert_eq!(
                tracker
                    .flight
                    .events
                    .iter()
                    .any(|e| e.kind == EventKind::HardLanding),
                matching
            );
            assert_eq!(tracker.flight.landing_vs, matching.then_some(-500.0));
            let touchdown = tracker.flight.events.iter().find(|e| e.kind == EventKind::Touchdown).unwrap();
            let payload = serde_json::to_value(&touchdown.payload).unwrap();
            assert_eq!(payload["flaps_index"], serde_json::to_value(flaps).unwrap());
            if flaps.is_none() {
                assert!(!tracker.flight.events.iter().any(|e| matches!(e.kind,
                    EventKind::FlapsChanged | EventKind::LandingFlapsAbnormal)));
            }
        }
    }

    #[test]
    fn connection_loss_is_saved_immediately_and_cleanup_is_idempotent() {
        let mut monitor = XPlaneMonitor::default();
        let mut flight = tracker();
        monitor.process(&frame(1), Some(&mut flight));
        let before = flight.flight.monitoring_evidence.clone().unwrap();
        monitor.connection_lost(Some(&mut flight));
        monitor.connection_lost(Some(&mut flight));
        assert!(monitor.coverage.is_none());
        let evidence = flight.flight.monitoring_evidence.as_ref().unwrap();
        assert_eq!(evidence.connection_interruptions, 1);
        assert_eq!(evidence.observed_frames, before.observed_frames);
        assert_eq!(evidence.last_observed_at, before.last_observed_at);
        assert!(!evidence.complete_event_coverage);
        // The next connection starts with Initial, not Gap; the prior loss survives.
        let mut resumed = frame(2);
        resumed.continuity = Continuity::Initial;
        monitor.process(&resumed, Some(&mut flight));
        monitor.connection_lost(Some(&mut flight));
        let json = serde_json::to_value(&flight.flight).unwrap();
        let saved: crate::models::flight::Flight = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(saved.monitoring_evidence.unwrap().connection_interruptions, 2);
        let mut legacy = json;
        legacy["monitoring_evidence"].as_object_mut().unwrap().remove("connection_interruptions");
        let saved: crate::models::flight::Flight = serde_json::from_value(legacy).unwrap();
        assert_eq!(saved.monitoring_evidence.unwrap().connection_interruptions, 0);
    }

    #[test]
    fn old_connection_cleanup_does_not_modify_a_replacement_flight() {
        let mut monitor = XPlaneMonitor::default();
        let mut old = tracker();
        monitor.process(&frame(1), Some(&mut old));
        let mut replacement = tracker();
        monitor.connection_lost(Some(&mut replacement));
        assert!(replacement.flight.monitoring_evidence.is_none());
        assert_eq!(old.flight.monitoring_evidence.unwrap().connection_interruptions, 0);
    }

    #[test]
    fn reconnect_cannot_lower_counters_and_retrigger_a_historical_crash() {
        let mut monitor = XPlaneMonitor::default();
        let mut flight = tracker();
        let mut initial = frame(1);
        initial.snapshot.crash_count = 5;
        initial.snapshot.discontinuity_count = 3;
        monitor.process(&initial, Some(&mut flight));
        monitor.connection_lost(Some(&mut flight));
        let before = flight.flight.events.len();
        for (sequence, crashes, resets) in [(2, 0, 3), (3, 1, 3), (4, 5, 2)] {
            let mut resumed = frame(sequence);
            resumed.continuity = Continuity::Initial;
            resumed.snapshot.crash_count = crashes;
            resumed.snapshot.discontinuity_count = resets;
            let output = monitor.process(&resumed, Some(&mut flight));
            assert_eq!(output.state, MonitoringState::Missing("lifecycle_counters"));
            assert!(output.batches.is_empty());
            assert!(output.aircraft.is_none());
            assert!(monitor.coverage.is_none());
            assert_eq!(flight.flight.events.len(), before);
        }
        let mut recovered = frame(5);
        recovered.snapshot.crash_count = 5;
        recovered.snapshot.discontinuity_count = 3;
        assert_eq!(monitor.process(&recovered, Some(&mut flight)).state, MonitoringState::Ready);
        assert!(!flight.flight.events.iter().any(|e| e.kind == EventKind::Crash));
        recovered.snapshot.sequence += 1;
        recovered.snapshot.crash_count = 6;
        monitor.process(&recovered, Some(&mut flight));
        assert_eq!(flight.flight.events.iter().filter(|e| e.kind == EventKind::Crash).count(), 1);
        // Beginning a new flight baselines existing crash history rather than copying it.
        let mut next_flight = tracker();
        monitor.process(&recovered, Some(&mut next_flight));
        assert!(!next_flight.flight.events.iter().any(|e| e.kind == EventKind::Crash));
    }

    #[test]
    fn native_flap_warning_uses_existing_event_without_inventing_detent_or_limit() {
        let mut monitor = XPlaneMonitor::default();
        let mut flight = tracker();
        let mut first = frame(1);
        first.measurements.flaps_index = None;
        first.measurements.current_flap_limit_kts = None;
        first.measurements.flap_speed_exceeded = Some(false);
        monitor.process(&first, Some(&mut flight));
        let mut warned = frame(2);
        warned.measurements.flaps_index = None;
        warned.measurements.current_flap_limit_kts = None;
        warned.measurements.flap_speed_exceeded = Some(true);
        assert_eq!(monitor.process(&warned, Some(&mut flight)).state, MonitoringState::Ready);
        let events: Vec<_> = flight.flight.events.iter().filter(|e| e.kind == EventKind::FlapOverspeed).collect();
        assert_eq!(events.len(), 1);
        let payload = serde_json::to_value(&events[0].payload).unwrap();
        assert!(payload["flaps_index"].is_null());
        assert!(payload["flaps_speed_limit_kts"].is_null());
        assert_eq!(monitor.coverage.as_ref().unwrap().events.iter().find(|e| e.event == EventKind::FlapOverspeed).unwrap().availability,
            crate::simulator::coverage::Availability::Available);
        for (sequence, warning, count) in [(3, None, 1), (4, Some(true), 1), (5, Some(false), 1), (6, Some(true), 2)] {
            let mut next = frame(sequence);
            next.measurements.flaps_index = None;
            next.measurements.current_flap_limit_kts = None;
            next.measurements.flap_speed_exceeded = warning;
            assert_eq!(monitor.process(&next, Some(&mut flight)).state, MonitoringState::Ready);
            assert_eq!(flight.flight.events.iter().filter(|e| e.kind == EventKind::FlapOverspeed).count(), count);
        }
    }

    #[test]
    fn installation_change_is_rejected_even_when_session_and_aircraft_ids_are_reused() {
        for start_before_change in [true, false] {
            let mut monitor = XPlaneMonitor::default();
            let mut tracker = tracker();
            let mut first = frame(1);
            first.snapshot.installation_path = Some("F:/X-Plane 12/".into());
            monitor.process(&first, if start_before_change { Some(&mut tracker) } else { None });
            let mut changed = frame(2);
            changed.snapshot.installation_path = Some("G:/Other X-Plane 12/".into());
            assert_eq!(monitor.process(&changed, Some(&mut tracker)).state, MonitoringState::DifferentInstance);
        }
    }

    #[test]
    fn loaded_runway_geometry_drives_existing_excursion_rule_without_inventing_surface_type() {
        use super::super::{airports, airport_index::AirportIndex};
        let text = "I\n1200 synthetic\n1 0 0 0 TEST Test\n100 40 1 0 0.25 0 2 1 09 0 0 0 0 2 0 0 1 27 0 0.02 0 0 2 0 0 1\n99\n";
        let index = AirportIndex::from_priority([("test".into(), airports::parse(text.as_bytes()).unwrap())]).unwrap();
        for (latitude, speed, expected) in [(0.001, 40.0, true), (0.0, 40.0, false),
            (10.0, 40.0, false), (0.001, 30.0, false)] {
            let mut monitor = XPlaneMonitor::default();
            let mut tracker = tracker();
            for sequence in 1..=3 { monitor.process(&frame(sequence), Some(&mut tracker)); }
            let mut contact = frame(4);
            contact.measurements.on_ground = Some(true);
            contact.measurements.radio_altitude_ft = Some(0.0);
            contact.measurements.ground_speed_kts = Some(40.0);
            contact.measurements.runway_membership = index.runway_membership(0.0,0.01);
            monitor.process(&contact, Some(&mut tracker));
            assert!(tracker.flight.events.iter().any(|e| e.kind == EventKind::Touchdown));
            let mut rollout = frame(5);
            rollout.measurements.on_ground = Some(true);
            rollout.measurements.radio_altitude_ft = Some(0.0);
            rollout.measurements.ground_speed_kts = Some(speed);
            rollout.measurements.runway_membership = index.runway_membership(latitude,0.01);
            let output = monitor.process(&rollout, Some(&mut tracker));
            assert_eq!(output.state, MonitoringState::Ready);
            let event = tracker.flight.events.iter().find(|e| e.kind == EventKind::RunwayExcursion);
            assert_eq!(event.is_some(), expected, "{latitude}, {speed}");
            if let Some(event) = event {
                assert!(serde_json::to_value(&event.payload).unwrap()["surface_type"].is_null());
            }
        }
    }

    #[test]
    fn replay_missing_and_gap_samples_cannot_invent_a_contact() {
        for state in [
            MonitoringState::Replay,
            MonitoringState::Missing("fuel_lbs"),
        ] {
            let mut monitor = XPlaneMonitor::default();
            let mut tracker = tracker();
            monitor.process(&frame(1), Some(&mut tracker));
            let mut interrupted = frame(2);
            if state == MonitoringState::Replay {
                interrupted.measurements.replaying = Some(true);
            } else {
                interrupted.measurements.fuel_lbs = None;
            }
            let result = monitor.process(&interrupted, Some(&mut tracker));
            assert_eq!(result.state, state);
            assert!(result.aircraft.is_none());
            let mut ground = frame(3);
            ground.measurements.on_ground = Some(true);
            monitor.process(&ground, Some(&mut tracker));
            assert!(!tracker
                .flight
                .events
                .iter()
                .any(|e| e.kind == EventKind::Touchdown));
            ground.continuity = Continuity::Gap;
            ground.measurements.on_ground = Some(false);
            monitor.process(&ground, Some(&mut tracker));
            ground.measurements.on_ground = Some(true);
            monitor.process(&ground, Some(&mut tracker));
            assert!(!tracker
                .flight
                .events
                .iter()
                .any(|e| e.kind == EventKind::Touchdown));
        }
    }

    #[test]
    fn coverage_history_survives_recovery_and_serialization_without_duplicate_frames() {
        let mut monitor = XPlaneMonitor::default();
        let mut tracker = tracker();
        monitor.process(&frame(1), Some(&mut tracker));
        let mut missing = frame(2);
        missing.measurements.fuel_lbs = None;
        monitor.process(&missing, Some(&mut tracker));
        let mut recovered = frame(3);
        recovered.continuity = Continuity::Gap;
        monitor.process(&recovered, Some(&mut tracker));
        recovered.continuity = Continuity::Duplicate;
        monitor.process(&recovered, Some(&mut tracker));
        let evidence = tracker.flight.monitoring_evidence.as_ref().unwrap();
        assert_eq!(evidence.observed_frames, 3);
        assert_eq!(evidence.usable_frames, 2);
        assert_eq!(evidence.suspended_frames, 1);
        assert_eq!(evidence.discontinuities, 1);
        assert!(!evidence.complete_event_coverage);
        assert!(evidence.unavailable_events.contains(&EventKind::SlewMode));
        // Engine data was present throughout, but missing required fuel suspended
        // all sample-driven rules. Recovery cannot erase that interval's gap.
        assert!(evidence.unavailable_events.contains(&EventKind::EngineStart));
        assert!(!evidence.unavailable_events.contains(&EventKind::Pause));
        assert_eq!(monitor.coverage.as_ref().unwrap().events.iter().find(|e| e.event == EventKind::EngineStart).unwrap().availability,
            crate::simulator::coverage::Availability::Available);
        let mut saved = serde_json::to_value(&tracker.flight).unwrap();
        let restored: crate::models::flight::Flight = serde_json::from_value(saved.clone()).unwrap();
        let restored_evidence = restored.monitoring_evidence.unwrap();
        assert_eq!(restored_evidence.suspended_frames, 1);
        assert!(restored_evidence.unavailable_events.contains(&EventKind::EngineStart));
        saved.as_object_mut().unwrap().remove("monitoring_evidence");
        let historical: crate::models::flight::Flight = serde_json::from_value(saved).unwrap();
        assert!(historical.monitoring_evidence.is_none());
    }

    #[test]
    fn starting_flight_does_not_accept_an_aircraft_reload_after_last_ready_frame() {
        let mut monitor = XPlaneMonitor::default();
        monitor.process(&frame(1), None);
        let mut tracker = tracker();
        let mut changed = frame(2);
        changed.snapshot.aircraft_generation = 2;
        changed.continuity = Continuity::AircraftChanged;
        let count = tracker.flight.events.len();
        assert_eq!(monitor.process(&changed, Some(&mut tracker)).state, MonitoringState::DifferentInstance);
        assert_eq!(tracker.flight.events.len(), count);
    }

    #[test]
    fn pause_frames_skip_samples_and_resume_records_capture_duration() {
        let mut monitor = XPlaneMonitor::default();
        let mut tracker = tracker();
        monitor.process(&frame(1), Some(&mut tracker));
        let before = tracker.flight.events.len();
        let mut paused = frame(2);
        paused.measurements.paused = Some(true);
        paused.measurements.requested_sim_rate = None;
        assert_eq!(
            monitor.process(&paused, Some(&mut tracker)).state,
            MonitoringState::Paused
        );
        paused.measurements.on_ground = Some(true);
        monitor.process(&paused, Some(&mut tracker));
        assert_eq!(tracker.flight.events.len(), before);
        let resumed = frame(602);
        assert_eq!(
            monitor.process(&resumed, Some(&mut tracker)).state,
            MonitoringState::Ready
        );
        let events = &tracker.flight.events[before..];
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].kind, EventKind::Pause);
        assert_eq!(events[1].kind, EventKind::Unpause);
        assert_eq!(events[0].timestamp, paused.captured.utc);
        assert_eq!(events[1].timestamp, resumed.captured.utc);
    }

    #[test]
    fn crash_counters_are_deduplicated_and_active_flight_is_bound_to_instance() {
        let mut monitor = XPlaneMonitor::default();
        let mut tracker = tracker();
        monitor.process(&frame(1), Some(&mut tracker));
        let mut sample = frame(2);
        sample.snapshot.crash_count = 1;
        monitor.process(&sample, Some(&mut tracker));
        sample.continuity = Continuity::Duplicate;
        assert_eq!(
            monitor.process(&sample, Some(&mut tracker)).state,
            MonitoringState::Duplicate
        );
        sample.continuity = Continuity::Continuous;
        monitor.process(&sample, Some(&mut tracker));
        assert_eq!(
            tracker
                .flight
                .events
                .iter()
                .filter(|e| e.kind == EventKind::Crash)
                .count(),
            1
        );
        sample.snapshot.session = "instance-b".into();
        let count = tracker.flight.events.len();
        assert_eq!(
            monitor.process(&sample, Some(&mut tracker)).state,
            MonitoringState::DifferentInstance
        );
        assert_eq!(tracker.flight.events.len(), count);
        // Ending a flight releases its binding for the next one.
        assert_eq!(monitor.process(&sample, None).state, MonitoringState::Ready);
    }
}
