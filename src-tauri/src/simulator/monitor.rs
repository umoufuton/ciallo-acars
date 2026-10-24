//! Shared flight processing and delivery, independent of the simulator transport.
use super::clock::CaptureTime;
use crate::{
    flight::tracker::FlightTracker,
    models::{
        aircraft_data::AircraftData,
        flight_event::{EventKind, FlightEvent, FlightEventUpdate, LandingRateEstimate},
        flight_phase::FlightPhase,
    },
};
use parking_lot::Mutex;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

pub enum SampleTiming<'a> {
    Native,
    External {
        captured: CaptureTime,
        landing: Option<&'a LandingRateEstimate>,
    },
}

pub enum ControlEvent {
    Pause(u32),
    Crash,
}

pub fn process_native_sample(tracker: &mut FlightTracker, data: &AircraftData) -> Option<FlightBatch> {
    (super::session::Source::of(&tracker.flight.environment) == Some(super::session::Source::Msfs))
        .then(|| process_sample(tracker, data, SampleTiming::Native))
}

pub fn process_native_control(tracker: &mut FlightTracker, control: ControlEvent,
    captured_at: chrono::DateTime<chrono::Utc>) -> Option<FlightBatch> {
    (super::session::Source::of(&tracker.flight.environment) == Some(super::session::Source::Msfs))
        .then(|| process_control(tracker, control, captured_at))
}

pub fn process_control(
    tracker: &mut FlightTracker,
    control: ControlEvent,
    captured_at: chrono::DateTime<chrono::Utc>,
) -> FlightBatch {
    let events = match control {
        ControlEvent::Pause(flags) => tracker.handle_pause_state_at(flags, captured_at),
        ControlEvent::Crash => vec![tracker.handle_crash_at(captured_at)],
    };
    FlightBatch {
        flight_id: tracker.flight_id(),
        phase: tracker.flight.phase,
        events,
        updates: tracker.drain_event_updates(),
        landing: None,
    }
}

pub struct FlightBatch {
    flight_id: Uuid,
    pub phase: FlightPhase,
    events: Vec<FlightEvent>,
    updates: Vec<FlightEventUpdate>,
    landing: Option<LandingDelivery>,
}

struct LandingDelivery {
    arrival_icao: String,
    latitude: f64,
    longitude: f64,
    event: FlightEvent,
    flight_events: Vec<FlightEvent>,
}

pub fn process_sample(
    tracker: &mut FlightTracker,
    data: &AircraftData,
    timing: SampleTiming<'_>,
) -> FlightBatch {
    let events = match timing {
        SampleTiming::Native => tracker.update(data),
        SampleTiming::External { captured, landing } => tracker.update_with_landing_measurement_at(
            data,
            landing,
            captured.utc,
            captured.monotonic,
        ),
    };
    let landing = events
        .iter()
        .find(|event| event.kind == EventKind::Landed)
        .map(|event| LandingDelivery {
            arrival_icao: tracker.flight.arrival_icao.clone(),
            latitude: data.latitude,
            longitude: data.longitude,
            event: event.clone(),
            flight_events: tracker.flight.events.clone(),
        });
    FlightBatch {
        flight_id: tracker.flight_id(),
        phase: tracker.flight.phase,
        events,
        updates: tracker.drain_event_updates(),
        landing,
    }
}

impl FlightBatch {
    /// A navigation lookup may finish after the user ends or replaces a flight.
    /// Never append that result to the new flight or publish it as its event.
    fn complete_diversion(
        &mut self,
        active: &mut Option<FlightTracker>,
        diverted: Option<FlightEvent>,
    ) -> bool {
        let Some(tracker) = active.as_mut().filter(|t| t.flight_id() == self.flight_id) else {
            return false;
        };
        if let Some(event) = diverted {
            tracker.record_event(event.clone());
            self.events.push(event);
        }
        true
    }
}

pub struct DeliveryResult {
    pub has_events: bool,
    pub diversion_error: Option<String>,
}

pub fn publish(
    app: &AppHandle,
    active: &Mutex<Option<FlightTracker>>,
    batch: FlightBatch,
) -> DeliveryResult {
    publish_with_airports(app, active, batch, AirportSource::LocalNavdata)
}

pub enum AirportSource<'a> {
    LocalNavdata,
    XPlane(Option<&'a super::airport_index::AirportIndex>),
}

pub fn publish_with_airports(
    app: &AppHandle,
    active: &Mutex<Option<FlightTracker>>,
    mut batch: FlightBatch,
    airports: AirportSource<'_>,
) -> DeliveryResult {
    // Local navigation work stays outside the tracker lock.
    let resolution = match &batch.landing {
        Some(landing) => match airports {
            AirportSource::XPlane(Some(index)) => super::diversion::detect_xplane_diversion(
                index,
                &landing.arrival_icao,
                landing.latitude,
                landing.longitude,
                landing.event.timestamp,
            ),
            AirportSource::XPlane(None) => Ok(None),
            AirportSource::LocalNavdata => super::diversion::detect_diverted_landing(
                app,
                &landing.arrival_icao,
                landing.latitude,
                landing.longitude,
                landing.event.timestamp,
            ),
        },
        None => Ok(None),
    };
    let (diverted, diversion_error) = match resolution {
        Ok(event) => (event, None),
        Err(error) => (None, Some(error)),
    };
    let mut guard = active.lock();
    if !batch.complete_diversion(&mut guard, diverted) {
        return DeliveryResult {
            has_events: false,
            diversion_error: None,
        };
    }
    // Keep flight replacement serialized with this batch's event delivery.
    for update in &batch.updates {
        let _ = app.emit("flight-event-update", update);
    }
    for event in &batch.events {
        let _ = app.emit("flight-event", event);
    }
    if let Some(landing) = &batch.landing {
        crate::notify_acars_landed(
            app,
            &landing.arrival_icao,
            &landing.flight_events,
            &landing.event,
        );
    }
    DeliveryResult {
        has_events: !batch.events.is_empty(),
        diversion_error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{flight::NetworkType, flight_event::EventPayload};
    use chrono::{TimeZone, Utc};
    use std::time::{Duration, Instant};

    fn tracker() -> FlightTracker {
        FlightTracker::new(
            "CCA1".into(),
            "ZBAA".into(),
            "ZSPD".into(),
            "A320".into(),
            NetworkType::Offline,
            None,
            None,
            35_000.0,
        )
    }

    #[test]
    fn native_samples_and_controls_cannot_modify_an_external_flight() {
        let mut flight = tracker();
        flight.flight.environment.simulator = "X-Plane 12".into();
        let before = serde_json::to_value(&flight.flight).unwrap();
        assert!(process_native_sample(&mut flight, &sample()).is_none());
        assert!(process_native_control(&mut flight, ControlEvent::Crash, Utc::now()).is_none());
        assert!(process_native_control(&mut flight, ControlEvent::Pause(1), Utc::now()).is_none());
        assert_eq!(serde_json::to_value(&flight.flight).unwrap(), before);
        flight.flight.environment.simulator = "Microsoft Flight Simulator 2024".into();
        assert!(process_native_sample(&mut flight, &sample()).is_some());
        assert!(process_native_control(&mut flight, ControlEvent::Crash, Utc::now()).is_some());
        assert!(flight.flight.events.iter().any(|e| e.kind == EventKind::Crash));
    }

    fn sample() -> AircraftData {
        serde_json::from_str(
            r#"{
            "latitude": 31.0, "longitude": 121.0, "altitude": 3000.0,
            "radio_altitude": 10.0, "indicated_airspeed": 130.0, "mach": 0.2,
            "ground_speed": 130.0, "heading": 90.0, "vertical_speed": -300.0,
            "timestamp": 1700000000000, "on_ground": false, "bank_angle": 0.0,
            "pitch_angle": 3.0, "fuel_on_board": 10000.0, "flaps_index": 3,
            "engine_count": 2, "engines_running": 2, "engine_n1": [40.0,40.0,0.0,0.0],
            "landing_lights": true, "strobe_lights": true, "beacon_lights": true,
            "gear_down": true, "spoilers_armed": true, "spoilers_handle_position": 0.0,
            "spoilers_left_position": 0.0, "spoilers_right_position": 0.0,
            "reverse_nozzle_percent": [0.0,0.0,0.0,0.0], "sim_rate": 1.0,
            "g_force": 1.0, "max_g_force": 1.0, "min_g_force": 1.0,
            "is_slew_active": false, "stall_warning": false, "overspeed_warning": false,
            "flap_speed_exceeded": false, "flaps_speed_limit": 180.0,
            "gear_damage_by_speed": false, "reference_speed_max_ias": 330.0,
            "reference_speed_max_ias_gear_down": 250.0, "mach_max_operate": 0.82,
            "on_any_runway": true, "surface_type": 0, "surface_info_valid": true
        }"#,
        )
        .unwrap()
    }

    #[test]
    fn both_transports_reach_the_same_touchdown_event_pipeline() {
        let mut native = tracker();
        let mut external = tracker();
        native.force_cruising();
        external.force_cruising();
        let mut data = sample();
        let start = CaptureTime {
            utc: Utc.timestamp_millis_opt(data.timestamp as i64).unwrap(),
            monotonic: Instant::now(),
        };
        process_sample(&mut native, &data, SampleTiming::Native);
        process_sample(
            &mut external,
            &data,
            SampleTiming::External {
                captured: start,
                landing: None,
            },
        );
        data.on_ground = true;
        data.radio_altitude = 0.0;
        data.vertical_speed = 0.0;
        data.timestamp += 20;
        data.touchdown_normal_velocity_fps = Some(5.0);
        let native_batch = process_sample(&mut native, &data, SampleTiming::Native);
        data.touchdown_normal_velocity_fps = None;
        let rate = LandingRateEstimate {
            vertical_speed_fpm: -300.0,
            observed_vertical_speed_fpm: -300.0,
            touchdown_normal_velocity_fps: None,
            source: "xplane_precontact_vertical_velocity".into(),
            sample_count: 1,
        };
        let contact = CaptureTime {
            utc: start.utc + chrono::Duration::milliseconds(20),
            monotonic: start.monotonic + Duration::from_millis(20),
        };
        let external_batch = process_sample(
            &mut external,
            &data,
            SampleTiming::External {
                captured: contact,
                landing: Some(&rate),
            },
        );
        for batch in [&native_batch, &external_batch] {
            let event = batch
                .events
                .iter()
                .find(|e| e.kind == EventKind::Touchdown)
                .unwrap();
            assert!(
                matches!(&event.payload, EventPayload::Touchdown { vertical_speed_fpm, .. } if *vertical_speed_fpm == -300.0)
            );
        }
        assert!(external_batch
            .events
            .iter()
            .all(|event| event.timestamp == contact.utc));
        assert_eq!(native_batch.phase, external_batch.phase);
        assert_eq!(native.flight.landing_vs, external.flight.landing_vs);
        data.ground_speed = 40.0;
        data.timestamp += 20;
        let landed_at = CaptureTime {
            utc: contact.utc + chrono::Duration::milliseconds(20),
            monotonic: contact.monotonic + Duration::from_millis(20),
        };
        let native_landed = process_sample(&mut native, &data, SampleTiming::Native);
        let external_landed = process_sample(
            &mut external,
            &data,
            SampleTiming::External {
                captured: landed_at,
                landing: None,
            },
        );
        for batch in [&native_landed, &external_landed] {
            let delivery = batch
                .landing
                .as_ref()
                .expect("landing must request notification and airport resolution");
            assert_eq!(delivery.arrival_icao, "ZSPD");
            assert_eq!(
                (delivery.latitude, delivery.longitude),
                (data.latitude, data.longitude)
            );
            assert_eq!(delivery.event.kind, EventKind::Landed);
            assert!(delivery
                .flight_events
                .iter()
                .any(|event| event.kind == EventKind::Touchdown));
        }
    }

    #[test]
    fn batch_cannot_write_into_a_replacement_flight() {
        let mut original = tracker();
        let mut batch = process_sample(&mut original, &sample(), SampleTiming::Native);
        let event = FlightEvent::new(
            EventKind::Diverted,
            "Diverted",
            Utc::now(),
            EventPayload::Diverted {
                planned_arrival_icao: "ZSPD".into(),
                actual_arrival_icao: Some("ZSSS".into()),
                actual_airport_name: None,
                distance_from_planned_nm: 25.0,
                distance_to_actual_nm: Some(0.1),
                landing_latitude: 31.0,
                landing_longitude: 121.0,
                destination_radius_nm: 5.0,
                nearest_search_radius_nm: 15.0,
                detection_source: "test_airport_resolution".into(),
            },
        );
        let mut active = Some(tracker());
        let before = active.as_ref().unwrap().flight.events.len();
        assert!(!batch.complete_diversion(&mut active, Some(event.clone())));
        assert_eq!(active.as_ref().unwrap().flight.events.len(), before);
        assert!(!batch.complete_diversion(&mut None, Some(event.clone())));
        let mut active = Some(original);
        assert!(batch.complete_diversion(&mut active, Some(event.clone())));
        assert_eq!(active.unwrap().flight.events.last().unwrap().id, event.id);
        assert_eq!(batch.events.last().unwrap().id, event.id);
    }

    #[test]
    fn control_events_share_captured_timestamps_and_event_storage() {
        let mut flight = tracker();
        flight.force_cruising();
        let start = Utc.timestamp_millis_opt(1700000000000).unwrap();
        assert!(process_control(&mut flight, ControlEvent::Pause(1), start)
            .events
            .is_empty());
        let resumed = start + chrono::Duration::seconds(12);
        let batch = process_control(&mut flight, ControlEvent::Pause(0), resumed);
        assert_eq!(
            batch.events.iter().map(|e| e.kind).collect::<Vec<_>>(),
            vec![EventKind::Pause, EventKind::Unpause]
        );
        assert_eq!(batch.events[0].timestamp, start);
        assert_eq!(batch.events[1].timestamp, resumed);
        let crash = process_control(&mut flight, ControlEvent::Crash, resumed);
        assert_eq!(crash.events[0].timestamp, resumed);
        assert_eq!(flight.flight.events.last().unwrap().id, crash.events[0].id);
    }
}
