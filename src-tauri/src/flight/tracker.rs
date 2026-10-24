use chrono::{DateTime, Duration, Utc};
use std::collections::VecDeque;
use uuid::Uuid;

use crate::models::{
    aircraft_data::AircraftData,
    flight::{Flight, NetworkType},
    flight_event::{
        EventKind, EventPayload, FlightEvent, FlightEventRetraction, FlightEventStatus,
        FlightEventUpdate, LandingRateEstimate, LandingTelemetrySample,
    },
    flight_phase::FlightPhase,
    position_report::PositionReport,
};

use super::phase_detector::PhaseDetector;

const POSITION_REPORT_INTERVAL_SECS: i64 = 10;
const POSITION_REPORT_HEARTBEAT_SECS: i64 = 120;
const POSITION_REPORT_MIN_MOVE_METERS: f64 = 8.0;
const POSITION_REPORT_IDLE_GS_KTS: f64 = 1.0;
const POSITION_REPORT_ALTITUDE_DELTA_FT: f64 = 20.0;
const POSITION_REPORT_HEADING_DELTA_DEG: f64 = 2.0;
const POSITION_REPORT_FUEL_DELTA_LBS: f64 = 25.0;
const ENGINE_RUNNING_THRESHOLD: f64 = 10.0;
const BOUNCE_WINDOW_SECS: i64 = 10;
const SIM_RATE_CHANGE_EPSILON: f64 = 0.01;
const SPOILERS_DEPLOYED_THRESHOLD: f64 = 1.0;
const REVERSE_DEPLOYED_THRESHOLD: f64 = 1.0;
const REVERSE_STOWED_LOW_SPEED_KTS: f64 = 30.0;
const PAUSE_STATE_FLAG_PAUSE: u32 = 1;
const PAUSE_STATE_FLAG_ACTIVE_PAUSE: u32 = 4;
const PAUSE_STATE_FLAG_SIM_PAUSE: u32 = 8;
const MIN_LOGGED_PAUSE_DURATION_SECS: f64 = 5.0;
const LANDING_TELEMETRY_RA_THRESHOLD_FT: f64 = 1_500.0;
const LANDING_TELEMETRY_MAX_SAMPLES: usize = 1_500;
const LANDING_TELEMETRY_EXPORT_RA_THRESHOLD_FT: f64 = 500.0;
const LANDING_TELEMETRY_EXPORT_PRE_TOUCHDOWN_MS: u64 = 75_000;
const LANDING_TELEMETRY_EXPORT_POST_TOUCHDOWN_MS: u64 = 30_000;
const LANDING_TELEMETRY_STOP_GS_KTS: f64 = 40.0;
const TAXI_OVERSPEED_KTS: f64 = 30.0;
const TAXI_OVERSPEED_DURATION_SECS: i64 = 10;
const TAKEOFF_ROLL_SUPPRESSION_N1_PERCENT: f64 = 60.0;
const RUNWAY_EXCURSION_GS_KTS: f64 = 35.0;
const TAKEOFF_RECONTACT_WINDOW_SECS: i64 = 30;
const BANK_EXCEEDED_DEGREES: f64 = 35.0;
const PITCH_HIGH_EXCEEDED_DEGREES: f64 = 20.0;
const PITCH_LOW_EXCEEDED_DEGREES: f64 = -10.0;
const G_FORCE_HIGH_LIMIT: f64 = 2.5;
const G_FORCE_LOW_LIMIT: f64 = -0.5;
const SPEED_LIMIT_TOLERANCE_KTS: f64 = 5.0;
const LOW_ALTITUDE_SPEED_LIMIT_ALT_FT: f64 = 10_000.0;
const LOW_ALTITUDE_SPEED_LIMIT_KTS: f64 = 260.0;
const LOW_ALTITUDE_SPEED_DURATION_SECS: i64 = 10;
const LOW_ALTITUDE_LIGHTS_ALT_FT: f64 = 9_000.0;
const VERTICAL_SPEED_LIMIT_FPM: f64 = 5_000.0;
pub(crate) const GEAR_OVERSPEED_MIN_VALID_LIMIT_KTS: f64 = 80.0;
const APPROACH_HIGH_SPEED_KTS: f64 = 160.0;
const APPROACH_MONITOR_RA_FT: f64 = 1_000.0;
const LOW_ALTITUDE_MONITOR_RA_FT: f64 = 500.0;
const LOW_ALTITUDE_DESCENT_LIMIT_FPM: f64 = -1_000.0;
const LOW_ALTITUDE_STEEP_DESCENT_LIMIT_FPM: f64 = -1_200.0;
const LOW_ALTITUDE_BANK_LIMIT_DEGREES: f64 = 30.0;
const LOW_ALTITUDE_STEEP_BANK_LIMIT_DEGREES: f64 = 25.0;
const UNSTABLE_APPROACH_WINDOW_MS: u64 = 10_000;
const UNSTABLE_APPROACH_DESCENT_DURATION_MS: u64 = 5_000;
const UNSTABLE_APPROACH_ATTITUDE_DURATION_MS: u64 = 3_000;
const UNSTABLE_APPROACH_IAS_CHANGE_KTS: f64 = 25.0;
const UNSTABLE_APPROACH_HEADING_CHANGE_DEGREES: f64 = 35.0;
const UNSTABLE_APPROACH_HEADING_BANK_DEGREES: f64 = 20.0;
const UNSTABLE_APPROACH_PITCH_HIGH_DEGREES: f64 = 15.0;
const UNSTABLE_APPROACH_PITCH_LOW_DEGREES: f64 = -5.0;
const GO_AROUND_UNSTABLE_RETRACTION_WINDOW_SECS: i64 = 10;
const TOUCHDOWN_TOO_LIGHT_FPM: f64 = -100.0;
const TOUCHDOWN_HARD_FPM: f64 = -500.0;
const TOUCHDOWN_SEVERE_HARD_FPM: f64 = -900.0;
const TOUCHDOWN_PITCH_HIGH_DEGREES: f64 = 15.0;
const TOUCHDOWN_PITCH_LOW_DEGREES: f64 = -2.0;
const TOUCHDOWN_BANK_LIMIT_DEGREES: f64 = 10.0;
const TOUCHDOWN_NORMAL_VELOCITY_CHANGE_EPSILON_FPS: f64 = 0.01;

// Radio altitudes at which a FinalApproach callout is recorded (ft, descending order)
const FINAL_APPROACH_CALLOUTS: &[u32] = &[1500, 1000, 500, 300, 200, 100, 50, 40, 30, 20, 10];
const FINAL_APPROACH_RESET_RA_FT: f64 = 1_600.0;
const PUSHBACK_BEACON_CHECK_DELAY_SECS: i64 = 10;

struct PendingTouchdownRate {
    event_id: Uuid,
    baseline_fps: f64,
    primary_touchdown: bool,
}

pub struct FlightTracker {
    pub flight: Flight,
    pub eta: Option<DateTime<Utc>>,
    phase_detector: PhaseDetector,

    last_position_report: Option<DateTime<Utc>>,
    last_fuel: Option<f64>,
    fuel_window: super::fuel_window::FuelWindow,

    // Previous-frame state for edge detection
    prev_on_ground: Option<bool>,
    prev_touchdown_normal_velocity_fps: Option<f64>,
    prev_engine_n1: [f64; 4],
    prev_engine_count: u8,
    prev_landing_lights: Option<bool>,
    prev_strobe_lights: Option<bool>,
    prev_beacon_lights: Option<bool>,
    prev_gear_down: Option<bool>,
    prev_flaps_index: Option<i32>,
    prev_slew_active: Option<bool>,
    prev_spoilers_armed: Option<bool>,
    prev_spoilers_deployed: Option<bool>,
    prev_reverse_deployed: Option<bool>,
    prev_reverse_not_stowed_low_speed: Option<bool>,
    prev_sim_rate: Option<f64>,
    taxi_out_overspeed_recorded: bool,
    taxi_in_overspeed_recorded: bool,
    taxi_overspeed_since: Option<DateTime<Utc>>,
    landing_roll_slowed_to_taxi_speed: bool,
    low_altitude_speed_exceeded_since: Option<DateTime<Utc>>,
    prev_low_altitude_speed_exceeded: Option<bool>,
    prev_lights_below_10000: Option<bool>,
    prev_vertical_speed_exceeded: Option<bool>,
    prev_overspeed: Option<bool>,
    prev_stall_warning: Option<bool>,
    prev_g_force_exceeded: Option<bool>,
    prev_bank_exceeded: Option<bool>,
    prev_pitch_exceeded: Option<bool>,
    prev_flap_overspeed: Option<bool>,
    prev_gear_overspeed: Option<bool>,
    prev_runway_excursion: Option<bool>,
    prev_unstable_approach: Option<bool>,
    prev_low_altitude_high_descent_rate: Option<bool>,
    prev_low_altitude_high_bank_angle: Option<bool>,
    prev_approach_high_speed: Option<bool>,
    prev_pause_flags: Option<u32>,
    paused_since: Option<DateTime<Utc>>,
    paused_flags: Option<u32>,
    pushback_started_at: Option<DateTime<Utc>>,
    pushback_beacon_checked: bool,

    // Landing roll tracking
    touchdown_lat: Option<f64>,
    touchdown_lon: Option<f64>,
    last_touchdown_at: Option<DateTime<Utc>>,
    landing_telemetry_touchdown_ms: Option<u64>,
    last_liftoff_at: Option<DateTime<Utc>>,
    landing_telemetry: VecDeque<LandingTelemetrySample>,

    // Final approach callout tracking: bitmask of which altitudes have fired
    // Index matches FINAL_APPROACH_CALLOUTS order
    final_approach_fired: u16,
    pending_event_updates: Vec<FlightEventUpdate>,
    pending_touchdown_rate: Option<PendingTouchdownRate>,
    needs_observation_baseline: bool,
}

impl FlightTracker {
    pub fn new(
        flight_number: String,
        departure_icao: String,
        arrival_icao: String,
        aircraft_icao: String,
        network: NetworkType,
        bid_id: Option<String>,
        eta: Option<DateTime<Utc>>,
        planned_cruise_altitude: f64,
    ) -> Self {
        let mut flight = Flight::new(
            flight_number,
            departure_icao,
            arrival_icao,
            aircraft_icao,
            network,
            Utc::now(),
            planned_cruise_altitude,
        );
        flight.bid_id = bid_id;

        Self {
            flight,
            eta,
            phase_detector: PhaseDetector::new(planned_cruise_altitude),
            last_position_report: None,
            last_fuel: None,
            fuel_window: super::fuel_window::FuelWindow::default(),
            prev_on_ground: None,
            prev_touchdown_normal_velocity_fps: None,
            prev_engine_n1: [0.0; 4],
            prev_engine_count: 0,
            prev_landing_lights: None,
            prev_strobe_lights: None,
            prev_beacon_lights: None,
            prev_gear_down: None,
            prev_flaps_index: None,
            prev_slew_active: None,
            prev_spoilers_armed: None,
            prev_spoilers_deployed: None,
            prev_reverse_deployed: None,
            prev_reverse_not_stowed_low_speed: None,
            prev_sim_rate: None,
            taxi_out_overspeed_recorded: false,
            taxi_in_overspeed_recorded: false,
            taxi_overspeed_since: None,
            landing_roll_slowed_to_taxi_speed: true,
            low_altitude_speed_exceeded_since: None,
            prev_low_altitude_speed_exceeded: None,
            prev_lights_below_10000: None,
            prev_vertical_speed_exceeded: None,
            prev_overspeed: None,
            prev_stall_warning: None,
            prev_g_force_exceeded: None,
            prev_bank_exceeded: None,
            prev_pitch_exceeded: None,
            prev_flap_overspeed: None,
            prev_gear_overspeed: None,
            prev_runway_excursion: None,
            prev_unstable_approach: None,
            prev_low_altitude_high_descent_rate: None,
            prev_low_altitude_high_bank_angle: None,
            prev_approach_high_speed: None,
            prev_pause_flags: None,
            paused_since: None,
            paused_flags: None,
            pushback_started_at: None,
            pushback_beacon_checked: false,
            touchdown_lat: None,
            touchdown_lon: None,
            last_touchdown_at: None,
            landing_telemetry_touchdown_ms: None,
            last_liftoff_at: None,
            landing_telemetry: VecDeque::with_capacity(LANDING_TELEMETRY_MAX_SAMPLES),
            final_approach_fired: 0,
            pending_event_updates: Vec::new(),
            pending_touchdown_rate: None,
            needs_observation_baseline: false,
        }
    }

    pub fn drain_event_updates(&mut self) -> Vec<FlightEventUpdate> {
        std::mem::take(&mut self.pending_event_updates)
    }

    fn retract_latest_event(
        &mut self,
        kind: EventKind,
        max_age: Duration,
        reason: impl Into<String>,
    ) -> Option<FlightEventUpdate> {
        self.retract_latest_event_at(kind, max_age, reason, Utc::now())
    }

    fn retract_latest_event_at(
        &mut self,
        kind: EventKind,
        max_age: Duration,
        reason: impl Into<String>,
        now: DateTime<Utc>,
    ) -> Option<FlightEventUpdate> {
        let event = self.flight.events.iter_mut().rev().find(|event| {
            event.kind == kind
                && event.status == FlightEventStatus::Active
                && now.signed_duration_since(event.timestamp) >= Duration::zero()
                && now.signed_duration_since(event.timestamp) <= max_age
        })?;
        let retraction = FlightEventRetraction {
            reason: reason.into(),
            retracted_at: now,
        };
        event.status = FlightEventStatus::Retracted;
        event.retraction = Some(retraction.clone());
        let update = FlightEventUpdate {
            event_id: event.id,
            status: FlightEventStatus::Retracted,
            retraction: Some(retraction),
            event: None,
        };
        self.pending_event_updates.push(update.clone());
        Some(update)
    }

    fn event(
        kind: EventKind,
        description: impl Into<String>,
        payload: EventPayload,
    ) -> FlightEvent {
        FlightEvent::new(kind, description, Utc::now(), payload)
    }

    pub fn update_planned_cruise_altitude(
        &mut self,
        planned_cruise_altitude: f64,
    ) -> Result<FlightEvent, String> {
        if !matches!(
            self.flight.phase,
            FlightPhase::Preflight
                | FlightPhase::PushingBack
                | FlightPhase::TaxiingOut
                | FlightPhase::TakingOff
                | FlightPhase::Climbing
        ) {
            return Err(format!(
                "Planned cruise altitude is locked after reaching {:?}",
                self.flight.phase
            ));
        }

        if !planned_cruise_altitude.is_finite() || planned_cruise_altitude <= 0.0 {
            return Err("Invalid planned cruise altitude".into());
        }

        let previous = self.flight.planned_cruise_altitude;
        self.flight.planned_cruise_altitude = planned_cruise_altitude;
        self.phase_detector
            .update_planned_cruise_altitude(planned_cruise_altitude);

        let event = Self::event(
            EventKind::PlannedCruiseAltitudeChanged,
            format!(
                "Planned cruise altitude updated from FL{:.0} to FL{:.0}.",
                previous / 100.0,
                planned_cruise_altitude / 100.0
            ),
            EventPayload::PlannedCruiseAltitudeChanged {
                previous_planned_cruise_altitude: previous,
                planned_cruise_altitude,
            },
        );
        self.flight.events.push(event.clone());
        Ok(event)
    }

    pub fn force_cruising(&mut self) -> FlightEvent {
        let from = self.flight.phase;
        let to = FlightPhase::Cruising;
        let cruise_altitude = if self.flight.planned_cruise_altitude.is_finite()
            && self.flight.planned_cruise_altitude > 0.0
        {
            self.flight.planned_cruise_altitude
        } else {
            self.flight.max_altitude.max(0.0)
        };

        self.flight.phase = to;
        self.flight.cruise_altitude = cruise_altitude;
        self.phase_detector.force_cruising(cruise_altitude);

        let event = Self::event(
            EventKind::PhaseChange,
            phase_change_description(from, to),
            EventPayload::PhaseChange { from, to },
        );
        self.flight.events.push(event.clone());
        event
    }

    fn record_landing_telemetry(&mut self, data: &AircraftData) {
        let should_record = data.radio_altitude <= LANDING_TELEMETRY_RA_THRESHOLD_FT
            || !self.landing_telemetry.is_empty();
        if !should_record {
            return;
        }

        if let Some(touchdown_ms) = self.landing_telemetry_touchdown_ms {
            let age_ms = data.timestamp.saturating_sub(touchdown_ms);
            if age_ms > LANDING_TELEMETRY_EXPORT_POST_TOUCHDOWN_MS
                || (data.on_ground && data.ground_speed < LANDING_TELEMETRY_STOP_GS_KTS)
            {
                return;
            }
        }

        if data.radio_altitude > LANDING_TELEMETRY_RA_THRESHOLD_FT
            && !matches!(
                self.flight.phase,
                FlightPhase::Descending | FlightPhase::Approaching | FlightPhase::TaxiingIn
            )
        {
            self.landing_telemetry.clear();
            return;
        }

        if self.landing_telemetry.len() >= LANDING_TELEMETRY_MAX_SAMPLES {
            self.landing_telemetry.pop_front();
        }

        self.landing_telemetry.push_back(LandingTelemetrySample {
            timestamp_ms: data.timestamp,
            on_ground: data.on_ground,
            latitude: data.latitude,
            longitude: data.longitude,
            altitude_ft: data.altitude,
            radio_altitude_ft: data.radio_altitude,
            indicated_airspeed_kts: data.indicated_airspeed,
            mach: data.mach,
            ground_speed_kts: data.ground_speed,
            vertical_speed_fpm: data.vertical_speed,
            g_force: data.g_force,
            pitch_degrees: data.pitch_angle,
            bank_degrees: data.bank_angle,
            heading_degrees: data.heading,
            flaps_index: data.flaps_index,
            gear_down: data.gear_down,
            engine_n1_percent: data.engine_n1,
            spoilers_armed: data.spoilers_armed,
            spoilers_handle_position: data.spoilers_handle_position,
            reverse_nozzle_percent: data.reverse_nozzle_percent,
            sim_rate: data.sim_rate,
            on_any_runway: data.on_any_runway,
            surface_type: data.surface_type,
            surface_info_valid: data.surface_info_valid,
            stall_warning: data.stall_warning,
            overspeed_warning: data.overspeed_warning,
        });
    }

    fn landing_telemetry_samples(&self) -> Vec<LandingTelemetrySample> {
        let Some(touchdown_ms) = self.landing_telemetry_touchdown_ms else {
            return self
                .landing_telemetry
                .iter()
                .filter(|sample| {
                    sample.radio_altitude_ft <= LANDING_TELEMETRY_EXPORT_RA_THRESHOLD_FT
                })
                .cloned()
                .collect();
        };

        let pre_start_ms = touchdown_ms.saturating_sub(LANDING_TELEMETRY_EXPORT_PRE_TOUCHDOWN_MS);
        let post_end_ms = touchdown_ms.saturating_add(LANDING_TELEMETRY_EXPORT_POST_TOUCHDOWN_MS);

        self.landing_telemetry
            .iter()
            .filter(|sample| {
                sample.timestamp_ms >= pre_start_ms
                    && sample.timestamp_ms <= post_end_ms
                    && (sample.timestamp_ms >= touchdown_ms
                        || sample.radio_altitude_ft <= LANDING_TELEMETRY_EXPORT_RA_THRESHOLD_FT)
            })
            .cloned()
            .collect()
    }

    fn estimate_landing_rate(&self, data: &AircraftData) -> LandingRateEstimate {
        let (mut vertical_speed_fpm, source, sample_count) =
            match data.touchdown_normal_velocity_fps {
                Some(value) if value.is_finite() => (
                    -value.abs() * 60.0,
                    "simconnect_touchdown_normal_velocity",
                    1,
                ),
                _ => (0.0, "pending_touchdown_normal_velocity", 0),
            };

        if !vertical_speed_fpm.is_finite() {
            vertical_speed_fpm = 0.0;
        }
        if vertical_speed_fpm > 0.0 {
            vertical_speed_fpm = 0.0;
        }

        LandingRateEstimate {
            vertical_speed_fpm,
            observed_vertical_speed_fpm: vertical_speed_fpm,
            touchdown_normal_velocity_fps: data.touchdown_normal_velocity_fps,
            source: source.to_string(),
            sample_count,
        }
    }

    fn touchdown_normal_velocity_updated(&self, data: &AircraftData) -> bool {
        let Some(current) = data
            .touchdown_normal_velocity_fps
            .filter(|value| value.is_finite())
        else {
            return false;
        };
        let baseline = self.prev_touchdown_normal_velocity_fps.unwrap_or(0.0);
        current.abs() >= TOUCHDOWN_NORMAL_VELOCITY_CHANGE_EPSILON_FPS
            && (current - baseline).abs() >= TOUCHDOWN_NORMAL_VELOCITY_CHANGE_EPSILON_FPS
    }

    fn record_landing_rate_quality(
        landing_vertical_speed: f64,
        g_force: f64,
        events: &mut Vec<FlightEvent>,
    ) {
        if landing_vertical_speed <= TOUCHDOWN_HARD_FPM {
            let severity = if landing_vertical_speed <= TOUCHDOWN_SEVERE_HARD_FPM {
                "severe_hard"
            } else {
                "hard"
            };
            events.push(Self::event(
                EventKind::HardLanding,
                format!(
                    "Hard landing: {:.0} fpm, {:.2} G ({}).",
                    landing_vertical_speed, g_force, severity
                ),
                EventPayload::HardLanding {
                    vertical_speed_fpm: landing_vertical_speed,
                    g_force,
                    severity: severity.to_string(),
                },
            ));
        } else if landing_vertical_speed <= 0.0 && landing_vertical_speed > TOUCHDOWN_TOO_LIGHT_FPM
        {
            events.push(Self::event(
                EventKind::TooLightLanding,
                format!(
                    "Too light touchdown: {:.0} fpm, {:.2} G.",
                    landing_vertical_speed, g_force
                ),
                EventPayload::TooLightLanding {
                    vertical_speed_fpm: landing_vertical_speed,
                    g_force,
                },
            ));
        }
    }

    fn finalize_pending_touchdown_rate(
        &mut self,
        data: &AircraftData,
        events: &mut Vec<FlightEvent>,
    ) {
        let Some(pending) = self.pending_touchdown_rate.as_ref() else {
            return;
        };
        let Some(value) = data
            .touchdown_normal_velocity_fps
            .filter(|value| value.is_finite())
        else {
            return;
        };
        if value.abs() < TOUCHDOWN_NORMAL_VELOCITY_CHANGE_EPSILON_FPS
            || (value - pending.baseline_fps).abs() < TOUCHDOWN_NORMAL_VELOCITY_CHANGE_EPSILON_FPS
        {
            return;
        }

        let event_id = pending.event_id;
        let primary_touchdown = pending.primary_touchdown;
        let landing_vertical_speed = -value.abs() * 60.0;
        let Some(event) = self
            .flight
            .events
            .iter_mut()
            .find(|event| event.id == event_id)
        else {
            self.pending_touchdown_rate = None;
            return;
        };

        let g_force = match &mut event.payload {
            EventPayload::Touchdown {
                vertical_speed_fpm,
                observed_vertical_speed_fpm,
                g_force,
                pitch_degrees,
                flaps_index,
                ground_speed_kts,
                landing_rate_estimate,
                ..
            } => {
                *vertical_speed_fpm = landing_vertical_speed;
                *observed_vertical_speed_fpm = landing_vertical_speed;
                *landing_rate_estimate = LandingRateEstimate {
                    vertical_speed_fpm: landing_vertical_speed,
                    observed_vertical_speed_fpm: landing_vertical_speed,
                    touchdown_normal_velocity_fps: Some(value),
                    source: "simconnect_touchdown_normal_velocity".to_string(),
                    sample_count: 1,
                };
                event.description = format!(
                    "Touchdown: {:.0} fpm, {:.2} G, pitch {:.1}°, flaps {}, {:.0} kts GS.",
                    landing_vertical_speed,
                    *g_force,
                    *pitch_degrees,
                    optional_flaps(*flaps_index),
                    *ground_speed_kts
                );
                *g_force
            }
            EventPayload::Bounce {
                vertical_speed_fpm,
                observed_vertical_speed_fpm,
                g_force,
                ground_speed_kts,
                seconds_since_touchdown,
                landing_rate_estimate,
                ..
            } => {
                *vertical_speed_fpm = landing_vertical_speed;
                *observed_vertical_speed_fpm = landing_vertical_speed;
                *landing_rate_estimate = LandingRateEstimate {
                    vertical_speed_fpm: landing_vertical_speed,
                    observed_vertical_speed_fpm: landing_vertical_speed,
                    touchdown_normal_velocity_fps: Some(value),
                    source: "simconnect_touchdown_normal_velocity".to_string(),
                    sample_count: 1,
                };
                event.description = format!(
                    "Bounce detected: {:.0} fpm, {:.2} G, {:.0} kts GS ({}s after touchdown).",
                    landing_vertical_speed, *g_force, *ground_speed_kts, *seconds_since_touchdown
                );
                *g_force
            }
            _ => {
                self.pending_touchdown_rate = None;
                return;
            }
        };

        let updated_event = event.clone();
        if primary_touchdown {
            self.flight.landing_vs = Some(landing_vertical_speed);
            Self::record_landing_rate_quality(landing_vertical_speed, g_force, events);
        }
        self.pending_event_updates.push(FlightEventUpdate {
            event_id,
            status: FlightEventStatus::Active,
            retraction: None,
            event: Some(updated_event),
        });
        self.pending_touchdown_rate = None;
    }

    fn airborne_envelope_phase(&self) -> bool {
        matches!(
            self.flight.phase,
            FlightPhase::Climbing
                | FlightPhase::Cruising
                | FlightPhase::StepClimb
                | FlightPhase::Descending
        )
    }

    fn flap_overspeed_state(data: &AircraftData) -> Option<bool> {
        let numeric = data.flaps_index.and_then(|index| {
            if index <= 0 { Some(false) } else {
                data.flaps_speed_limit.filter(|limit| limit.is_finite() && *limit > 0.0)
                    .map(|limit| data.indicated_airspeed > limit + SPEED_LIMIT_TOLERANCE_KTS)
            }
        });
        if data.flap_speed_exceeded == Some(true) || numeric == Some(true) {
            Some(true)
        } else if data.flap_speed_exceeded.is_some() || numeric.is_some() {
            Some(false)
        } else {
            None
        }
    }

    fn gear_overspeed_state(data: &AircraftData) -> Option<bool> {
        if data.on_ground {
            return Some(false);
        }

        data.reference_speed_max_ias_gear_down
            .filter(|limit| limit.is_finite() && *limit >= GEAR_OVERSPEED_MIN_VALID_LIMIT_KTS)
            .map(|limit| data.indicated_airspeed > limit + SPEED_LIMIT_TOLERANCE_KTS
                && (data.gear_down || data.gear_damage_by_speed == Some(true)))
    }

    fn max_active_engine_n1(data: &AircraftData) -> f64 {
        data.engine_n1
            .iter()
            .take(data.engine_count as usize)
            .copied()
            .fold(0.0, f64::max)
    }

    fn likely_takeoff_roll_while_taxiing_out(&self, data: &AircraftData) -> bool {
        matches!(self.flight.phase, FlightPhase::TaxiingOut)
            // Unknown flap position cannot rule out a takeoff roll. Suppress the
            // taxi warning conservatively while takeoff thrust is present.
            && data.flaps_index.is_none_or(|index| index >= 1)
            && data.engine_count > 0
            && data.engines_running >= data.engine_count
            && Self::max_active_engine_n1(data) >= TAKEOFF_ROLL_SUPPRESSION_N1_PERCENT
    }

    fn overspeed_active(data: &AircraftData) -> bool {
        data.overspeed_warning == Some(true)
            || data.reference_speed_max_ias.is_some_and(|limit| limit.is_finite() && limit > 0.0
                && data.indicated_airspeed > limit + SPEED_LIMIT_TOLERANCE_KTS)
            || data.mach_max_operate.is_some_and(|limit| limit.is_finite() && limit > 0.0
                && data.mach > limit + 0.005)
    }

    fn approach_monitor_phase(&self) -> bool {
        matches!(
            self.flight.phase,
            FlightPhase::Descending | FlightPhase::Approaching
        )
    }

    fn telemetry_window(&self, now_ms: u64, window_ms: u64) -> Vec<&LandingTelemetrySample> {
        self.landing_telemetry
            .iter()
            .filter(|sample| {
                now_ms.saturating_sub(sample.timestamp_ms) <= window_ms
                    && sample.radio_altitude_ft <= APPROACH_MONITOR_RA_FT
                    && !sample.on_ground
            })
            .collect()
    }

    fn condition_span_ms<F>(samples: &[&LandingTelemetrySample], condition: F) -> u64
    where
        F: Fn(&LandingTelemetrySample) -> bool,
    {
        let mut current_start = None;
        let mut max_span = 0;

        for sample in samples {
            if condition(sample) {
                if current_start.is_none() {
                    current_start = Some(sample.timestamp_ms);
                }
                if let Some(start) = current_start {
                    max_span = max_span.max(sample.timestamp_ms.saturating_sub(start));
                }
            } else {
                current_start = None;
            }
        }

        max_span
    }

    fn approach_window_changes(
        samples: &[&LandingTelemetrySample],
        data: &AircraftData,
    ) -> (f64, f64) {
        let (min_ias, max_ias) = samples.iter().fold(
            (data.indicated_airspeed, data.indicated_airspeed),
            |(min_value, max_value), sample| {
                (
                    min_value.min(sample.indicated_airspeed_kts),
                    max_value.max(sample.indicated_airspeed_kts),
                )
            },
        );

        let heading_delta = samples
            .first()
            .map(|sample| heading_delta_deg(sample.heading_degrees, data.heading))
            .unwrap_or(0.0);

        (max_ias - min_ias, heading_delta)
    }

    fn unstable_approach_reasons(&self, data: &AircraftData) -> (Vec<String>, f64, f64) {
        if data.on_ground
            || data.radio_altitude > APPROACH_MONITOR_RA_FT
            || !self.approach_monitor_phase()
        {
            return (Vec::new(), 0.0, 0.0);
        }

        let samples = self.telemetry_window(data.timestamp, UNSTABLE_APPROACH_WINDOW_MS);
        let (ias_change, heading_change) = Self::approach_window_changes(&samples, data);
        let mut reasons = Vec::new();

        if !data.gear_down {
            reasons.push("gear_not_down_below_1000ft".to_string());
        }

        if data.flaps_index.is_some_and(|index| index <= 0) {
            reasons.push("no_landing_flaps_below_1000ft".to_string());
        }

        if data.stall_warning == Some(true) {
            reasons.push("stall_warning".to_string());
        }

        if data.overspeed_warning == Some(true) {
            reasons.push("overspeed_warning".to_string());
        }

        let descent_span = Self::condition_span_ms(&samples, |sample| {
            sample.vertical_speed_fpm < LOW_ALTITUDE_DESCENT_LIMIT_FPM
        });
        if descent_span >= UNSTABLE_APPROACH_DESCENT_DURATION_MS {
            reasons.push("descent_rate_below_minus_1000_fpm_for_5s".to_string());
        }

        let bank_span = Self::condition_span_ms(&samples, |sample| {
            sample.bank_degrees.abs() > LOW_ALTITUDE_BANK_LIMIT_DEGREES
        });
        if bank_span >= UNSTABLE_APPROACH_ATTITUDE_DURATION_MS {
            reasons.push("bank_over_30_degrees_for_3s".to_string());
        }

        let pitch_span = Self::condition_span_ms(&samples, |sample| {
            sample.pitch_degrees > UNSTABLE_APPROACH_PITCH_HIGH_DEGREES
                || sample.pitch_degrees < UNSTABLE_APPROACH_PITCH_LOW_DEGREES
        });
        if pitch_span >= UNSTABLE_APPROACH_ATTITUDE_DURATION_MS {
            reasons.push("pitch_outside_stable_range_for_3s".to_string());
        }

        if data.radio_altitude <= LOW_ALTITUDE_MONITOR_RA_FT
            && data.vertical_speed < LOW_ALTITUDE_STEEP_DESCENT_LIMIT_FPM
        {
            reasons.push("descent_rate_below_minus_1200_fpm_below_500ft".to_string());
        }

        if data.radio_altitude <= LOW_ALTITUDE_MONITOR_RA_FT
            && data.bank_angle.abs() > LOW_ALTITUDE_STEEP_BANK_LIMIT_DEGREES
        {
            reasons.push("bank_over_25_degrees_below_500ft".to_string());
        }

        if ias_change > UNSTABLE_APPROACH_IAS_CHANGE_KTS {
            reasons.push("ias_changed_more_than_25_kts_in_10s".to_string());
        }

        if heading_change > UNSTABLE_APPROACH_HEADING_CHANGE_DEGREES
            && data.bank_angle.abs() > UNSTABLE_APPROACH_HEADING_BANK_DEGREES
        {
            reasons.push("large_heading_change_with_bank_in_10s".to_string());
        }

        (reasons, ias_change, heading_change)
    }

    fn record_scoring_monitor_events(
        &mut self,
        data: &AircraftData,
        now: DateTime<Utc>,
        events: &mut Vec<FlightEvent>,
    ) {
        if self.touchdown_lat.is_some() && data.on_ground && data.ground_speed <= TAXI_OVERSPEED_KTS
        {
            self.landing_roll_slowed_to_taxi_speed = true;
        }

        let taxi_overspeed_recorded = match self.flight.phase {
            FlightPhase::TaxiingOut => self.taxi_out_overspeed_recorded,
            FlightPhase::TaxiingIn => self.taxi_in_overspeed_recorded,
            _ => true,
        };
        let taxi_in_ready = !matches!(self.flight.phase, FlightPhase::TaxiingIn)
            || self.landing_roll_slowed_to_taxi_speed;
        let taxi_overspeed = data.on_ground
            && data.ground_speed > TAXI_OVERSPEED_KTS
            && taxi_in_ready
            && !self.likely_takeoff_roll_while_taxiing_out(data)
            && matches!(
                self.flight.phase,
                FlightPhase::TaxiingOut | FlightPhase::TaxiingIn
            );
        if taxi_overspeed && !taxi_overspeed_recorded && self.taxi_overspeed_since.is_none() {
            self.taxi_overspeed_since = Some(now);
        } else if !taxi_overspeed || taxi_overspeed_recorded {
            self.taxi_overspeed_since = None;
        }

        let taxi_overspeed_duration = self
            .taxi_overspeed_since
            .map(|started_at| (now - started_at).num_seconds())
            .unwrap_or(0);
        if !taxi_overspeed_recorded
            && taxi_overspeed
            && taxi_overspeed_duration >= TAXI_OVERSPEED_DURATION_SECS
        {
            events.push(Self::event(
                EventKind::TaxiOverspeed,
                format!(
                    "Taxi overspeed: GS {:.0} kts in {:?} for {}s.",
                    data.ground_speed, self.flight.phase, taxi_overspeed_duration
                ),
                EventPayload::TaxiOverspeed {
                    ground_speed_kts: data.ground_speed,
                    phase: self.flight.phase,
                    on_any_runway: data.on_any_runway,
                    surface_type: data.surface_type,
                    surface_info_valid: data.surface_info_valid,
                },
            ));
            match self.flight.phase {
                FlightPhase::TaxiingOut => self.taxi_out_overspeed_recorded = true,
                FlightPhase::TaxiingIn => self.taxi_in_overspeed_recorded = true,
                _ => {}
            }
        }
        let low_altitude_speed_active = !data.on_ground
            && data.altitude < LOW_ALTITUDE_SPEED_LIMIT_ALT_FT
            && data.indicated_airspeed > LOW_ALTITUDE_SPEED_LIMIT_KTS
            && matches!(
                self.flight.phase,
                FlightPhase::Climbing | FlightPhase::Descending | FlightPhase::Approaching
            );
        if low_altitude_speed_active && self.low_altitude_speed_exceeded_since.is_none() {
            self.low_altitude_speed_exceeded_since = Some(now);
        } else if !low_altitude_speed_active {
            self.low_altitude_speed_exceeded_since = None;
        }

        let low_altitude_speed_duration = self
            .low_altitude_speed_exceeded_since
            .map(|start| (now - start).num_seconds())
            .unwrap_or(0);
        let low_altitude_speed_exceeded = low_altitude_speed_active
            && low_altitude_speed_duration >= LOW_ALTITUDE_SPEED_DURATION_SECS;
        if self.prev_low_altitude_speed_exceeded != Some(true) && low_altitude_speed_exceeded {
            events.push(Self::event(
                EventKind::LowAltitudeSpeedExceeded,
                format!(
                    "Speed restriction exceeded below 10,000 ft: IAS {:.0} kts for {}s at ALT {:.0} ft.",
                    data.indicated_airspeed, low_altitude_speed_duration, data.altitude
                ),
                EventPayload::LowAltitudeSpeedExceeded {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    altitude_ft: data.altitude,
                    radio_altitude_ft: data.radio_altitude,
                    duration_secs: low_altitude_speed_duration,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_low_altitude_speed_exceeded = Some(low_altitude_speed_exceeded);

        let lights_below_10000 = !data.on_ground
            && data.altitude < LOW_ALTITUDE_LIGHTS_ALT_FT
            && matches!(
                self.flight.phase,
                FlightPhase::Climbing | FlightPhase::Descending | FlightPhase::Approaching
            )
            && (data.landing_lights == Some(false) || data.strobe_lights == Some(false));
        if self.prev_lights_below_10000 != Some(true) && lights_below_10000 {
            events.push(Self::event(
                EventKind::LightsBelow10000,
                format!(
                    "Required lights off below 9,000 ft: landing {}, strobe {}, ALT {:.0} ft.",
                    light_description(data.landing_lights),
                    light_description(data.strobe_lights),
                    data.altitude
                ),
                EventPayload::LightsBelow10000 {
                    altitude_ft: data.altitude,
                    landing_lights: data.landing_lights,
                    strobe_lights: data.strobe_lights,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_lights_below_10000 = Some(lights_below_10000);

        let vertical_speed_exceeded = !data.on_ground
            && self.airborne_envelope_phase()
            && data.vertical_speed.abs() > VERTICAL_SPEED_LIMIT_FPM;
        if self.prev_vertical_speed_exceeded != Some(true) && vertical_speed_exceeded {
            events.push(Self::event(
                EventKind::VerticalSpeedExceeded,
                format!(
                    "Vertical speed exceeded: VS {:+.0} fpm at ALT {:.0} ft in {:?}.",
                    data.vertical_speed, data.altitude, self.flight.phase
                ),
                EventPayload::VerticalSpeedExceeded {
                    vertical_speed_fpm: data.vertical_speed,
                    altitude_ft: data.altitude,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_vertical_speed_exceeded = Some(vertical_speed_exceeded);

        let overspeed = !data.on_ground && Self::overspeed_active(data);
        if self.prev_overspeed != Some(true) && overspeed {
            events.push(Self::event(
                EventKind::Overspeed,
                format!(
                    "Overspeed detected: IAS {:.0} kts, Mach {:.3}, ALT {:.0} ft.",
                    data.indicated_airspeed, data.mach, data.altitude
                ),
                EventPayload::Overspeed {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    mach: data.mach,
                    reference_speed_max_ias_kts: data.reference_speed_max_ias,
                    mach_max_operate: data.mach_max_operate,
                    altitude_ft: data.altitude,
                    phase: self.flight.phase,
                    overspeed_warning: data.overspeed_warning,
                },
            ));
        }
        self.prev_overspeed = Some(overspeed);

        if self.prev_stall_warning != Some(true) && data.stall_warning == Some(true) {
            events.push(Self::event(
                EventKind::StallWarning,
                format!(
                    "Stall warning: IAS {:.0} kts, ALT {:.0} ft, RA {:.0} ft.",
                    data.indicated_airspeed, data.altitude, data.radio_altitude
                ),
                EventPayload::StallWarning {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    altitude_ft: data.altitude,
                    radio_altitude_ft: data.radio_altitude,
                    phase: self.flight.phase,
                },
            ));
        }
        // Missing input does not prove that an active warning cleared.
        self.prev_stall_warning = data.stall_warning.or(self.prev_stall_warning);

        let g_force_exceeded = !data.on_ground
            && (data.g_force > G_FORCE_HIGH_LIMIT || data.g_force < G_FORCE_LOW_LIMIT);
        if self.prev_g_force_exceeded != Some(true) && g_force_exceeded {
            events.push(Self::event(
                EventKind::GForceExceeded,
                format!(
                    "G force exceeded: {:.2} G in {:?}.",
                    data.g_force, self.flight.phase
                ),
                EventPayload::GForceExceeded {
                    g_force: data.g_force,
                    max_g_force: data.max_g_force,
                    min_g_force: data.min_g_force,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_g_force_exceeded = Some(g_force_exceeded);

        let check_envelope_attitude = !data.on_ground && self.airborne_envelope_phase();
        let bank_exceeded =
            check_envelope_attitude && data.bank_angle.abs() > BANK_EXCEEDED_DEGREES;
        if self.prev_bank_exceeded != Some(true) && bank_exceeded {
            events.push(Self::event(
                EventKind::ExcessiveBankAngle,
                format!(
                    "Excessive bank angle: {:.1} degrees in {:?}.",
                    data.bank_angle, self.flight.phase
                ),
                EventPayload::ExcessiveBankAngle {
                    bank_degrees: data.bank_angle,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_bank_exceeded = Some(bank_exceeded);

        let pitch_exceeded = check_envelope_attitude
            && (data.pitch_angle > PITCH_HIGH_EXCEEDED_DEGREES
                || data.pitch_angle < PITCH_LOW_EXCEEDED_DEGREES);
        if self.prev_pitch_exceeded != Some(true) && pitch_exceeded {
            events.push(Self::event(
                EventKind::ExcessivePitchAngle,
                format!(
                    "Excessive pitch angle: {:.1} degrees in {:?}.",
                    data.pitch_angle, self.flight.phase
                ),
                EventPayload::ExcessivePitchAngle {
                    pitch_degrees: data.pitch_angle,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_pitch_exceeded = Some(pitch_exceeded);

        let flap_overspeed = Self::flap_overspeed_state(data);
        if self.prev_flap_overspeed != Some(true) && flap_overspeed == Some(true) {
            events.push(Self::event(
                EventKind::FlapOverspeed,
                format!(
                    "Flap overspeed: IAS {:.0} kts, flaps {}, limit {}.",
                    data.indicated_airspeed, optional_flaps(data.flaps_index), optional_speed_limit(data.flaps_speed_limit)
                ),
                EventPayload::FlapOverspeed {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    flaps_index: data.flaps_index,
                    flaps_speed_limit_kts: data.flaps_speed_limit,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_flap_overspeed = flap_overspeed.or(self.prev_flap_overspeed);

        let gear_overspeed = Self::gear_overspeed_state(data);
        if self.prev_gear_overspeed != Some(true) && gear_overspeed == Some(true) {
            events.push(Self::event(
                EventKind::GearOverspeed,
                format!(
                    "Gear overspeed: IAS {:.0} kts, gear {}, limit {}.",
                    data.indicated_airspeed,
                    if data.gear_down { "down" } else { "up" },
                    optional_speed_limit(data.reference_speed_max_ias_gear_down)
                ),
                EventPayload::GearOverspeed {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    reference_speed_max_ias_gear_down_kts: data.reference_speed_max_ias_gear_down,
                    gear_down: data.gear_down,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_gear_overspeed = gear_overspeed.or(self.prev_gear_overspeed);

        let low_altitude_high_descent_rate = !data.on_ground
            && self.approach_monitor_phase()
            && data.radio_altitude <= LOW_ALTITUDE_MONITOR_RA_FT
            && data.vertical_speed < LOW_ALTITUDE_DESCENT_LIMIT_FPM;
        if self.prev_low_altitude_high_descent_rate != Some(true) && low_altitude_high_descent_rate
        {
            events.push(Self::event(
                EventKind::LowAltitudeHighDescentRate,
                format!(
                    "High descent rate below 500 ft: VS {:+.0} fpm, RA {:.0} ft.",
                    data.vertical_speed, data.radio_altitude
                ),
                EventPayload::LowAltitudeHighDescentRate {
                    radio_altitude_ft: data.radio_altitude,
                    vertical_speed_fpm: data.vertical_speed,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_low_altitude_high_descent_rate = Some(low_altitude_high_descent_rate);

        let low_altitude_high_bank_angle = !data.on_ground
            && self.approach_monitor_phase()
            && data.radio_altitude <= LOW_ALTITUDE_MONITOR_RA_FT
            && data.bank_angle.abs() > LOW_ALTITUDE_BANK_LIMIT_DEGREES;
        if self.prev_low_altitude_high_bank_angle != Some(true) && low_altitude_high_bank_angle {
            events.push(Self::event(
                EventKind::LowAltitudeHighBankAngle,
                format!(
                    "High bank angle below 500 ft: bank {:.1}°, RA {:.0} ft.",
                    data.bank_angle, data.radio_altitude
                ),
                EventPayload::LowAltitudeHighBankAngle {
                    radio_altitude_ft: data.radio_altitude,
                    bank_degrees: data.bank_angle,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_low_altitude_high_bank_angle = Some(low_altitude_high_bank_angle);

        let approach_high_speed = !data.on_ground
            && self.approach_monitor_phase()
            && data.radio_altitude <= APPROACH_MONITOR_RA_FT
            && data.indicated_airspeed > APPROACH_HIGH_SPEED_KTS;
        if self.prev_approach_high_speed != Some(true) && approach_high_speed {
            events.push(Self::event(
                EventKind::ApproachHighSpeed,
                format!(
                    "High approach speed: IAS {:.0} kts, GS {:.0} kts, RA {:.0} ft.",
                    data.indicated_airspeed, data.ground_speed, data.radio_altitude
                ),
                EventPayload::ApproachHighSpeed {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    ground_speed_kts: data.ground_speed,
                    radio_altitude_ft: data.radio_altitude,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_approach_high_speed = Some(approach_high_speed);

        let (unstable_reasons, ias_change, heading_change) = self.unstable_approach_reasons(data);
        let unstable_approach = !unstable_reasons.is_empty();
        if self.prev_unstable_approach != Some(true) && unstable_approach {
            events.push(Self::event(
                EventKind::UnstableApproach,
                format!(
                    "Unstable approach: RA {:.0} ft, IAS {:.0} kts, VS {:+.0} fpm, reasons: {}.",
                    data.radio_altitude,
                    data.indicated_airspeed,
                    data.vertical_speed,
                    unstable_reasons.join(", ")
                ),
                EventPayload::UnstableApproach {
                    radio_altitude_ft: data.radio_altitude,
                    indicated_airspeed_kts: data.indicated_airspeed,
                    vertical_speed_fpm: data.vertical_speed,
                    bank_degrees: data.bank_angle,
                    pitch_degrees: data.pitch_angle,
                    ias_change_10s_kts: ias_change,
                    heading_change_10s_degrees: heading_change,
                    gear_down: data.gear_down,
                    flaps_index: data.flaps_index,
                    reasons: unstable_reasons,
                },
            ));
        }
        self.prev_unstable_approach = Some(unstable_approach);

        let runway_excursion = self.runway_excursion_state(data);
        if self.prev_runway_excursion != Some(true) && runway_excursion == Some(true) {
            events.push(Self::event(
                EventKind::RunwayExcursion,
                format!(
                    "Runway excursion candidate: GS {:.0} kts, surface {}.",
                    data.ground_speed, data.surface_type.map(|s| s.to_string()).unwrap_or_else(|| "unknown".into())
                ),
                EventPayload::RunwayExcursion {
                    latitude: data.latitude,
                    longitude: data.longitude,
                    ground_speed_kts: data.ground_speed,
                    surface_type: data.surface_type,
                    surface_info_valid: data.surface_info_valid,
                },
            ));
        }
        // Missing geometry is not evidence of returning to the runway. Retain a
        // known active candidate until an observed state actually clears it.
        if runway_excursion.is_some() { self.prev_runway_excursion = runway_excursion; }
    }

    fn runway_excursion_state(&self, data: &AircraftData) -> Option<bool> {
        let eligible = self.touchdown_lat.is_some()
            && data.on_ground
            && data.ground_speed > RUNWAY_EXCURSION_GS_KTS
            && matches!(
                self.flight.phase,
                FlightPhase::TaxiingIn | FlightPhase::Arriving
            );
        if !eligible { Some(false) }
        else if data.surface_info_valid { Some(!data.on_any_runway) }
        else { None }
    }

    fn record_pushback_beacon_check(
        &mut self,
        data: &AircraftData,
        now: DateTime<Utc>,
        events: &mut Vec<FlightEvent>,
    ) {
        if self.pushback_beacon_checked
            || !matches!(
                self.flight.phase,
                FlightPhase::PushingBack | FlightPhase::TaxiingOut
            )
        {
            return;
        }

        let Some(started_at) = self.pushback_started_at else {
            return;
        };

        let elapsed_secs = (now - started_at).num_seconds();
        if elapsed_secs < PUSHBACK_BEACON_CHECK_DELAY_SECS {
            return;
        }

        let Some(beacon) = data.beacon_lights else { return; };
        let status = if beacon { "on" } else { "off" };
        events.push(Self::event(
            EventKind::PushbackBeaconLight,
            format!("Pushback with beacon light {status} after {elapsed_secs}s."),
            EventPayload::PushbackBeaconLight {
                beacon_light_on: beacon,
                seconds_since_pushback: elapsed_secs,
            },
        ));
        self.pushback_beacon_checked = true;
    }

    pub fn update(&mut self, data: &AircraftData) -> Vec<FlightEvent> {
        self.update_internal(data, None, false, Utc::now(), std::time::Instant::now())
    }

    /// Keep recorded flight history, but stop comparing across an unobserved interval.
    /// The next accepted sample seeds edges without inventing transitions or fuel use.
    pub fn interrupt_telemetry(&mut self) {
        self.fuel_window.reset();
        self.needs_observation_baseline = true;
        self.phase_detector.reset_observation_window();
        self.landing_telemetry.clear();
        self.landing_telemetry_touchdown_ms = None;
        self.pending_touchdown_rate = None;
        self.taxi_overspeed_since = None;
        self.low_altitude_speed_exceeded_since = None;
        self.last_liftoff_at = None;
        self.last_touchdown_at = None;
        // The original delay can no longer be proven continuously observed.
        self.pushback_started_at = None;
    }

    pub fn disconnect_telemetry(&mut self) {
        self.interrupt_telemetry();
        // Pause flags belong to the old connection; do not invent an Unpause
        // event or suppress a new connection indefinitely using its old flags.
        self.prev_pause_flags = None;
        self.paused_since = None;
        self.paused_flags = None;
    }

    fn seed_observation_baseline(&mut self, data: &AircraftData) {
        self.prev_on_ground = Some(data.on_ground);
        self.prev_touchdown_normal_velocity_fps = data.touchdown_normal_velocity_fps;
        self.prev_engine_count = data.engine_count;
        self.prev_engine_n1 = data.engine_n1;
        self.prev_landing_lights = data.landing_lights;
        self.prev_strobe_lights = data.strobe_lights;
        self.prev_beacon_lights = data.beacon_lights;
        self.prev_gear_down = Some(data.gear_down);
        self.prev_flaps_index = data.flaps_index;
        self.prev_slew_active = data.is_slew_active;
        self.prev_spoilers_armed = Some(data.spoilers_armed);
        self.prev_spoilers_deployed = spoilers_deployed_state(data);
        self.prev_reverse_deployed = Some(data.reverse_nozzle_percent.iter().any(|value| *value > REVERSE_DEPLOYED_THRESHOLD));
        self.prev_sim_rate = Some(data.sim_rate);
        self.prev_runway_excursion = self.runway_excursion_state(data).or(self.prev_runway_excursion);
        self.last_fuel = Some(data.fuel_on_board);
        self.fuel_window.observe(data.timestamp, data.fuel_on_board, data.on_ground);
        self.needs_observation_baseline = false;
    }

    /// Consume an independently measured contact rate without pretending it is a
    /// SimConnect last-touchdown simvar. None means the contact has insufficient evidence.
    pub fn update_with_landing_measurement(
        &mut self,
        data: &AircraftData,
        measurement: Option<&LandingRateEstimate>,
    ) -> Vec<FlightEvent> {
        self.update_internal(data, measurement, true, Utc::now(), std::time::Instant::now())
    }

    /// External transports supply the sample's UTC time and a monotonic clock
    /// anchored to the simulator session. Never use TCP receive time here.
    pub fn update_with_landing_measurement_at(
        &mut self,
        data: &AircraftData,
        measurement: Option<&LandingRateEstimate>,
        captured_at: DateTime<Utc>,
        monotonic_at: std::time::Instant,
    ) -> Vec<FlightEvent> {
        self.update_internal(data, measurement, true, captured_at, monotonic_at)
    }

    fn update_internal(
        &mut self,
        data: &AircraftData,
        measurement: Option<&LandingRateEstimate>,
        external_measurement: bool,
        now: DateTime<Utc>,
        monotonic_at: std::time::Instant,
    ) -> Vec<FlightEvent> {
        let mut events = Vec::new();
        let mut pending_phase_change: Option<(FlightPhase, FlightPhase)> = None;

        if self.prev_pause_flags.is_some_and(is_any_pause_active) {
            return events;
        }
        if self.needs_observation_baseline {
            self.seed_observation_baseline(data);
            return events;
        }

        self.record_landing_telemetry(data);
        if !external_measurement {
            self.finalize_pending_touchdown_rate(data, &mut events);
        }

        // ── Phase detection ──────────────────────────────────────────────────
        if let Some(old_phase) = self.phase_detector.update_at(data, monotonic_at) {
            let new_phase = self.phase_detector.current_phase();
            self.flight.phase = new_phase;

            if matches!(
                old_phase,
                FlightPhase::Approaching | FlightPhase::Descending
            ) && new_phase == FlightPhase::Climbing
            {
                self.retract_latest_event_at(
                    EventKind::UnstableApproach,
                    Duration::seconds(GO_AROUND_UNSTABLE_RETRACTION_WINDOW_SECS),
                    "Retracted because the condition was caused by a go-around transition.",
                    now,
                );
                let lowest_ra = self
                    .phase_detector
                    .approach_lowest_radio_altitude()
                    .unwrap_or(data.radio_altitude);
                events.push(Self::event(
                    EventKind::GoAround,
                    format!(
                        "Go-around initiated: RA {:.0} ft (lowest {:.0} ft), IAS {:.0} kts, GS {:.0} kts, VS {:+.0} fpm, flaps {}, gear {}.",
                        data.radio_altitude,
                        lowest_ra,
                        data.indicated_airspeed,
                        data.ground_speed,
                        data.vertical_speed,
                        optional_flaps(data.flaps_index),
                        if data.gear_down { "down" } else { "up" },
                    ),
                    EventPayload::GoAround {
                        radio_altitude_ft: data.radio_altitude,
                        lowest_radio_altitude_ft: lowest_ra,
                        indicated_airspeed_kts: data.indicated_airspeed,
                        ground_speed_kts: data.ground_speed,
                        vertical_speed_fpm: data.vertical_speed,
                        flaps_index: data.flaps_index,
                        gear_down: data.gear_down,
                    },
                ));
            }

            match new_phase {
                FlightPhase::Preflight => {
                    self.pushback_started_at = None;
                    self.pushback_beacon_checked = false;
                }
                FlightPhase::PushingBack => {
                    self.pushback_started_at = Some(now);
                    self.pushback_beacon_checked = false;
                }
                FlightPhase::TakingOff => {}
                FlightPhase::TaxiingOut => {
                    if self.flight.actual_off.is_none() {
                        self.flight.actual_off = Some(now);
                    }
                }
                FlightPhase::TaxiingIn => {
                    self.flight.actual_on = Some(now);

                    let landing_distance_m = match (self.touchdown_lat, self.touchdown_lon) {
                        (Some(td_lat), Some(td_lon)) => {
                            haversine_m(td_lat, td_lon, data.latitude, data.longitude)
                        }
                        _ => 0.0,
                    };
                    let fuel = data.fuel_on_board;
                    events.push(Self::event(
                        EventKind::Landed,
                        format!(
                            "Landed. Fuel remaining: {:.0} lbs. Landing roll: {:.0} m.",
                            fuel, landing_distance_m
                        ),
                        EventPayload::Landed {
                            fuel_remaining_lbs: fuel,
                            landing_distance_m,
                            landing_telemetry: self.landing_telemetry_samples(),
                        },
                    ));
                }
                FlightPhase::Arriving => {
                    self.flight.actual_in = Some(now);
                }
                _ => {}
            }

            if let Some(alt) = self.phase_detector.cruise_altitude() {
                self.flight.cruise_altitude = alt;
            }

            pending_phase_change = Some((old_phase, new_phase));
        }

        // ── Touchdown ────────────────────────────────────────────────────────
        if self.prev_on_ground == Some(true)
            && !data.on_ground
            && self.flight.phase == FlightPhase::TakingOff
        {
            self.last_liftoff_at = Some(now);
            self.landing_telemetry_touchdown_ms = None;
            events.push(Self::event(
                EventKind::Liftoff,
                format!(
                    "Liftoff: IAS {:.0} kts, GS {:.0} kts, ALT {:.0} ft, RA {:.0} ft, VS {:+.0} fpm, pitch {:.1}°, bank {:.1}°, flaps {}, gear {}.",
                    data.indicated_airspeed,
                    data.ground_speed,
                    data.altitude,
                    data.radio_altitude,
                    data.vertical_speed,
                    data.pitch_angle,
                    data.bank_angle,
                    optional_flaps(data.flaps_index),
                    if data.gear_down { "down" } else { "up" },
                ),
                EventPayload::Liftoff {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    ground_speed_kts: data.ground_speed,
                    altitude_ft: data.altitude,
                    radio_altitude_ft: data.radio_altitude,
                    vertical_speed_fpm: data.vertical_speed,
                    pitch_degrees: data.pitch_angle,
                    bank_degrees: data.bank_angle,
                    heading_degrees: data.heading,
                    flaps_index: data.flaps_index,
                    gear_down: data.gear_down,
                    on_any_runway: data.on_any_runway,
                    surface_type: data.surface_type,
                    surface_info_valid: data.surface_info_valid,
                },
            ));
        }

        if self.prev_on_ground == Some(false) && data.on_ground {
            let seconds_since_liftoff = self.last_liftoff_at.map(|ts| (now - ts).num_seconds());
            let is_takeoff_recontact = seconds_since_liftoff
                .map(|secs| {
                    secs >= 0
                        && secs <= TAKEOFF_RECONTACT_WINDOW_SECS
                        && matches!(
                            self.flight.phase,
                            FlightPhase::TakingOff | FlightPhase::Climbing
                        )
                })
                .unwrap_or(false);

            if is_takeoff_recontact {
                let secs = seconds_since_liftoff.unwrap_or(0);
                events.push(Self::event(
                    EventKind::TakeoffRecontact,
                    format!(
                        "Takeoff recontact: VS {:+.0} fpm, {:.2} G, GS {:.0} kts ({}s after liftoff).",
                        data.vertical_speed, data.g_force, data.ground_speed, secs
                    ),
                    EventPayload::TakeoffRecontact {
                        seconds_since_liftoff: secs,
                        vertical_speed_fpm: data.vertical_speed,
                        g_force: data.g_force,
                        pitch_degrees: data.pitch_angle,
                        bank_degrees: data.bank_angle,
                        ground_speed_kts: data.ground_speed,
                        indicated_airspeed_kts: data.indicated_airspeed,
                        radio_altitude_ft: data.radio_altitude,
                        on_any_runway: data.on_any_runway,
                    },
                ));
                self.prev_on_ground = Some(data.on_ground);
                self.prev_touchdown_normal_velocity_fps = data.touchdown_normal_velocity_fps;
                self.record_scoring_monitor_events(data, now, &mut events);

                if let Some((from, to)) = pending_phase_change {
                    events.push(Self::event(
                        EventKind::PhaseChange,
                        phase_change_description(from, to),
                        EventPayload::PhaseChange { from, to },
                    ));
                }

                for event in &mut events {
                    event.timestamp = now;
                }
                self.flight.events.extend(events.clone());
                return events;
            }

            self.touchdown_lat = Some(data.latitude);
            self.touchdown_lon = Some(data.longitude);
            self.landing_telemetry_touchdown_ms = Some(data.timestamp);
            self.landing_roll_slowed_to_taxi_speed = data.ground_speed <= TAXI_OVERSPEED_KTS;
            let landing_rate_estimate = if external_measurement {
                measurement.filter(|rate| {
                    rate.sample_count > 0
                        && rate.vertical_speed_fpm.is_finite()
                        && rate.vertical_speed_fpm <= 0.0
                        && rate.observed_vertical_speed_fpm.is_finite()
                        && rate.observed_vertical_speed_fpm <= 0.0
                        && !rate.source.is_empty()
                        && !rate.source.starts_with("pending_")
                }).cloned().unwrap_or_else(|| LandingRateEstimate {
                    vertical_speed_fpm: 0.0,
                    observed_vertical_speed_fpm: 0.0,
                    touchdown_normal_velocity_fps: None,
                    source: "pending_external_touchdown_measurement".into(),
                    sample_count: 0,
                })
            } else {
                self.estimate_landing_rate(data)
            };
            let landing_vertical_speed = landing_rate_estimate.vertical_speed_fpm;
            let touchdown_rate_pending = if external_measurement {
                landing_rate_estimate.sample_count == 0
            } else {
                !self.touchdown_normal_velocity_updated(data)
            };
            let touchdown_rate_baseline = self.prev_touchdown_normal_velocity_fps.unwrap_or(0.0);
            let landing_telemetry = self.landing_telemetry_samples();
            let seconds_since_last_touchdown =
                self.last_touchdown_at.map(|ts| (now - ts).num_seconds());
            let is_bounce = seconds_since_last_touchdown
                .map(|secs| secs >= 0 && secs <= BOUNCE_WINDOW_SECS)
                .unwrap_or(false);

            if !is_bounce {
                if !touchdown_rate_pending {
                    self.flight.landing_vs = Some(landing_vertical_speed);
                }
                self.flight.landing_g = Some(data.g_force);

                if data.indicated_airspeed > APPROACH_HIGH_SPEED_KTS
                    && self.prev_approach_high_speed != Some(true)
                {
                    events.push(Self::event(
                        EventKind::ApproachHighSpeed,
                        format!(
                            "High speed before touchdown: IAS {:.0} kts, GS {:.0} kts.",
                            data.indicated_airspeed, data.ground_speed
                        ),
                        EventPayload::ApproachHighSpeed {
                            indicated_airspeed_kts: data.indicated_airspeed,
                            ground_speed_kts: data.ground_speed,
                            radio_altitude_ft: data.radio_altitude,
                            phase: self.flight.phase,
                        },
                    ));
                    self.prev_approach_high_speed = Some(true);
                }

                if !data.gear_down {
                    events.push(Self::event(
                        EventKind::LandingGearNotDown,
                        format!(
                            "Landing gear not down at touchdown: IAS {:.0} kts, RA {:.0} ft.",
                            data.indicated_airspeed, data.radio_altitude
                        ),
                        EventPayload::LandingGearNotDown {
                            radio_altitude_ft: data.radio_altitude,
                            indicated_airspeed_kts: data.indicated_airspeed,
                        },
                    ));
                }

                if data.flaps_index.is_some_and(|index| index <= 0) {
                    events.push(Self::event(
                        EventKind::LandingFlapsAbnormal,
                        format!(
                            "Landing flap configuration abnormal at touchdown: flaps {}, IAS {:.0} kts.",
                            optional_flaps(data.flaps_index), data.indicated_airspeed
                        ),
                        EventPayload::LandingFlapsAbnormal {
                            flaps_index: data.flaps_index,
                            radio_altitude_ft: data.radio_altitude,
                            indicated_airspeed_kts: data.indicated_airspeed,
                        },
                    ));
                }

                if !touchdown_rate_pending {
                    Self::record_landing_rate_quality(
                        landing_vertical_speed,
                        data.g_force,
                        &mut events,
                    );
                }

                let touchdown_attitude_abnormal = data.pitch_angle > TOUCHDOWN_PITCH_HIGH_DEGREES
                    || data.pitch_angle < TOUCHDOWN_PITCH_LOW_DEGREES
                    || data.bank_angle.abs() > TOUCHDOWN_BANK_LIMIT_DEGREES;
                if touchdown_attitude_abnormal {
                    events.push(Self::event(
                        EventKind::TouchdownAttitudeAbnormal,
                        format!(
                            "Touchdown attitude abnormal: pitch {:.1}°, bank {:.1}°.",
                            data.pitch_angle, data.bank_angle
                        ),
                        EventPayload::TouchdownAttitudeAbnormal {
                            pitch_degrees: data.pitch_angle,
                            bank_degrees: data.bank_angle,
                        },
                    ));
                }
            }

            if is_bounce {
                let secs = seconds_since_last_touchdown.unwrap_or(0);
                let mut event = Self::event(
                    EventKind::Bounce,
                    format!(
                        "Bounce detected: {:.0} fpm, {:.2} G, {:.0} kts GS ({}s after touchdown).",
                        landing_vertical_speed, data.g_force, data.ground_speed, secs
                    ),
                    EventPayload::Bounce {
                        vertical_speed_fpm: landing_vertical_speed,
                        observed_vertical_speed_fpm: landing_vertical_speed,
                        g_force: data.g_force,
                        pitch_degrees: data.pitch_angle,
                        bank_degrees: data.bank_angle,
                        flaps_index: data.flaps_index,
                        ground_speed_kts: data.ground_speed,
                        indicated_airspeed_kts: data.indicated_airspeed,
                        altitude_ft: data.altitude,
                        radio_altitude_ft: data.radio_altitude,
                        heading_degrees: data.heading,
                        gear_down: data.gear_down,
                        sim_rate: data.sim_rate,
                        on_any_runway: data.on_any_runway,
                        surface_type: data.surface_type,
                        surface_info_valid: data.surface_info_valid,
                        seconds_since_touchdown: secs,
                        landing_rate_estimate,
                        landing_telemetry,
                    },
                );
                if touchdown_rate_pending && external_measurement {
                    event.description = "Bounce detected; landing rate unavailable because contact telemetry is insufficient.".into();
                }
                if touchdown_rate_pending && !external_measurement {
                    self.pending_touchdown_rate = Some(PendingTouchdownRate {
                        event_id: event.id,
                        baseline_fps: touchdown_rate_baseline,
                        primary_touchdown: false,
                    });
                }
                events.push(event);
            } else {
                let mut event = Self::event(
                    EventKind::Touchdown,
                    format!(
                        "Touchdown: {:.0} fpm, {:.2} G, pitch {:.1}°, flaps {}, {:.0} kts GS.",
                        landing_vertical_speed,
                        data.g_force,
                        data.pitch_angle,
                        optional_flaps(data.flaps_index),
                        data.ground_speed
                    ),
                    EventPayload::Touchdown {
                        vertical_speed_fpm: landing_vertical_speed,
                        observed_vertical_speed_fpm: landing_vertical_speed,
                        g_force: data.g_force,
                        pitch_degrees: data.pitch_angle,
                        bank_degrees: data.bank_angle,
                        flaps_index: data.flaps_index,
                        ground_speed_kts: data.ground_speed,
                        indicated_airspeed_kts: data.indicated_airspeed,
                        altitude_ft: data.altitude,
                        radio_altitude_ft: data.radio_altitude,
                        heading_degrees: data.heading,
                        gear_down: data.gear_down,
                        sim_rate: data.sim_rate,
                        on_any_runway: data.on_any_runway,
                        surface_type: data.surface_type,
                        surface_info_valid: data.surface_info_valid,
                        landing_rate_estimate,
                        landing_telemetry,
                    },
                );
                if touchdown_rate_pending && external_measurement {
                    event.description = "Touchdown detected; landing rate unavailable because contact telemetry is insufficient.".into();
                }
                if touchdown_rate_pending && !external_measurement {
                    self.pending_touchdown_rate = Some(PendingTouchdownRate {
                        event_id: event.id,
                        baseline_fps: touchdown_rate_baseline,
                        primary_touchdown: true,
                    });
                }
                events.push(event);
            }

            self.last_touchdown_at = Some(now);
        }
        self.prev_on_ground = Some(data.on_ground);
        self.prev_touchdown_normal_velocity_fps = data.touchdown_normal_velocity_fps;

        self.record_scoring_monitor_events(data, now, &mut events);

        // ── Final approach callouts ───────────────────────────────────────────
        // Only fire when airborne AND in Approaching phase (not during climb-out).
        // Each altitude fires once per approach; reset only after climbing out of the callout window.
        let in_approach = matches!(
            self.flight.phase,
            FlightPhase::Approaching | FlightPhase::Descending
        );
        let recent_touchdown = self
            .last_touchdown_at
            .map(|ts| {
                let secs = (now - ts).num_seconds();
                secs >= 0 && secs <= BOUNCE_WINDOW_SECS
            })
            .unwrap_or(false);
        if !data.on_ground && in_approach && !recent_touchdown {
            let ra = data.radio_altitude;
            for (i, &threshold) in FINAL_APPROACH_CALLOUTS.iter().enumerate() {
                let bit = 1u16 << i;
                let already_fired = self.final_approach_fired & bit != 0;
                if !already_fired && ra <= threshold as f64 {
                    self.final_approach_fired |= bit;
                    events.push(Self::event(
                        EventKind::FinalApproach,
                        format!(
                            "{} ft: {:.0} kts GS, {:.0} fpm, pitch {:.1}°, bank {:.1}°, flaps {}, gear {}.",
                            threshold,
                            data.ground_speed,
                            data.vertical_speed,
                            data.pitch_angle,
                            data.bank_angle,
                            optional_flaps(data.flaps_index),
                            if data.gear_down { "down" } else { "up" },
                        ),
                        EventPayload::FinalApproach {
                            radio_altitude_ft: ra,
                            ground_speed_kts: data.ground_speed,
                            vertical_speed_fpm: data.vertical_speed,
                            pitch_degrees: data.pitch_angle,
                            bank_degrees: data.bank_angle,
                            flaps_index: data.flaps_index,
                            gear_down: data.gear_down,
                        },
                    ));
                }
            }
        } else if !data.on_ground && data.radio_altitude > FINAL_APPROACH_RESET_RA_FT {
            self.final_approach_fired = 0;
        }

        self.record_pushback_beacon_check(data, now, &mut events);

        // ── Slew mode ────────────────────────────────────────────────────────
        if let (Some(prev), Some(active)) = (self.prev_slew_active, data.is_slew_active) {
            if !prev && active {
                events.push(Self::event(
                    EventKind::SlewMode,
                    "Slew mode activated.",
                    EventPayload::SlewMode { active: true },
                ));
            } else if prev && !active {
                events.push(Self::event(
                    EventKind::SlewMode,
                    "Slew mode deactivated.",
                    EventPayload::SlewMode { active: false },
                ));
            }
        }
        self.prev_slew_active = data.is_slew_active;

        let preflight_initialization_frame = matches!(self.flight.phase, FlightPhase::Preflight)
            || pending_phase_change.is_some_and(|(from, _)| from == FlightPhase::Preflight);

        // ── Engine start / shutdown ───────────────────────────────────────────
        if self.prev_engine_count > 0 {
            for i in 0..data.engine_count as usize {
                let n1 = data.engine_n1[i];
                let prev_n1 = self.prev_engine_n1[i];
                let eng = (i + 1) as u8;

                if prev_n1 <= ENGINE_RUNNING_THRESHOLD && n1 > ENGINE_RUNNING_THRESHOLD {
                    events.push(Self::event(
                        EventKind::EngineStart,
                        format!("Engine {} started (N1 {:.0}%).", eng, n1),
                        EventPayload::EngineStart {
                            engine_index: eng,
                            n1_percent: n1,
                        },
                    ));
                } else if prev_n1 > ENGINE_RUNNING_THRESHOLD
                    && n1 <= ENGINE_RUNNING_THRESHOLD
                    && !preflight_initialization_frame
                {
                    events.push(Self::event(
                        EventKind::EngineShutdown,
                        format!("Engine {} shut down.", eng),
                        EventPayload::EngineShutdown { engine_index: eng },
                    ));
                }
            }
        }
        self.prev_engine_n1 = data.engine_n1;
        self.prev_engine_count = data.engine_count;

        // ── Landing lights ───────────────────────────────────────────────────
        if !preflight_initialization_frame {
            if let (Some(prev), Some(current)) = (self.prev_landing_lights, data.landing_lights) {
                if !prev && current {
                    events.push(Self::event(
                        EventKind::LandingLightsOn,
                        "Landing lights turned on.",
                        EventPayload::LandingLightsOn,
                    ));
                } else if prev && !current {
                    events.push(Self::event(
                        EventKind::LandingLightsOff,
                        "Landing lights turned off.",
                        EventPayload::LandingLightsOff,
                    ));
                }
            }
        }
        self.prev_landing_lights = data.landing_lights;

        // ── Strobe lights ────────────────────────────────────────────────────
        if !preflight_initialization_frame {
            if let (Some(prev), Some(current)) = (self.prev_strobe_lights, data.strobe_lights) {
                if !prev && current {
                    events.push(Self::event(
                        EventKind::StrobeOn,
                        "Strobe lights turned on.",
                        EventPayload::StrobeOn,
                    ));
                } else if prev && !current {
                    events.push(Self::event(
                        EventKind::StrobeOff,
                        "Strobe lights turned off.",
                        EventPayload::StrobeOff,
                    ));
                }
            }
        }
        self.prev_strobe_lights = data.strobe_lights;

        if !preflight_initialization_frame {
            if let (Some(prev), Some(current)) = (self.prev_beacon_lights, data.beacon_lights) {
                if !prev && current {
                    events.push(Self::event(
                        EventKind::BeaconOn,
                        "Beacon light turned on.",
                        EventPayload::BeaconOn,
                    ));
                } else if prev && !current {
                    events.push(Self::event(
                        EventKind::BeaconOff,
                        "Beacon light turned off.",
                        EventPayload::BeaconOff,
                    ));
                }
            }
        }
        self.prev_beacon_lights = data.beacon_lights;

        // ── Gear ─────────────────────────────────────────────────────────────
        if let Some(prev) = self.prev_gear_down {
            if !prev && data.gear_down {
                events.push(Self::event(
                    EventKind::GearDown,
                    format!(
                        "Landing gear selected down: IAS {:.0} kts, GS {:.0} kts, ALT {:.0} ft, RA {:.0} ft.",
                        data.indicated_airspeed, data.ground_speed, data.altitude, data.radio_altitude
                    ),
                    EventPayload::GearDown {
                        indicated_airspeed_kts: data.indicated_airspeed,
                        ground_speed_kts: data.ground_speed,
                        altitude_ft: data.altitude,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            } else if prev && !data.gear_down {
                events.push(Self::event(
                    EventKind::GearUp,
                    format!(
                        "Landing gear selected up: IAS {:.0} kts, GS {:.0} kts, ALT {:.0} ft, RA {:.0} ft.",
                        data.indicated_airspeed, data.ground_speed, data.altitude, data.radio_altitude
                    ),
                    EventPayload::GearUp {
                        indicated_airspeed_kts: data.indicated_airspeed,
                        ground_speed_kts: data.ground_speed,
                        altitude_ft: data.altitude,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            }
        }
        self.prev_gear_down = Some(data.gear_down);

        // ── Flaps ────────────────────────────────────────────────────────────
        if let (Some(prev), Some(current)) = (self.prev_flaps_index, data.flaps_index) {
            if prev != current {
                events.push(Self::event(
                    EventKind::FlapsChanged,
                    format!(
                        "Flaps changed from {} to {}: IAS {:.0} kts, GS {:.0} kts, ALT {:.0} ft, RA {:.0} ft.",
                        prev, optional_flaps(data.flaps_index), data.indicated_airspeed, data.ground_speed, data.altitude, data.radio_altitude
                    ),
                    EventPayload::FlapsChanged {
                        flaps_index: data.flaps_index,
                        indicated_airspeed_kts: data.indicated_airspeed,
                        ground_speed_kts: data.ground_speed,
                        altitude_ft: data.altitude,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            }
        }
        self.prev_flaps_index = data.flaps_index;

        if let Some(prev) = self.prev_spoilers_armed {
            if !prev && data.spoilers_armed {
                events.push(Self::event(
                    EventKind::SpoilersArmed,
                    "Spoilers armed.",
                    EventPayload::SpoilersArmed,
                ));
            } else if prev && !data.spoilers_armed {
                events.push(Self::event(
                    EventKind::SpoilersDisarmed,
                    "Spoilers disarmed.",
                    EventPayload::SpoilersDisarmed,
                ));
            }
        }
        self.prev_spoilers_armed = Some(data.spoilers_armed);

        let observed_spoilers_deployed = spoilers_deployed_state(data);
        if let (Some(prev), Some(spoilers_deployed)) = (self.prev_spoilers_deployed, observed_spoilers_deployed) {
            if !prev && spoilers_deployed {
                events.push(Self::event(
                    EventKind::SpoilersDeployed,
                    format!(
                        "Spoilers deployed: handle {:.0}%, left {}, right {}, GS {:.0} kts, RA {:.0} ft.",
                        data.spoilers_handle_position,
                        optional_percent(data.spoilers_left_position),
                        optional_percent(data.spoilers_right_position),
                        data.ground_speed,
                        data.radio_altitude,
                    ),
                    EventPayload::SpoilersDeployed {
                        handle_position: data.spoilers_handle_position,
                        left_position: data.spoilers_left_position,
                        right_position: data.spoilers_right_position,
                        surface_position: data.spoilers_surface_position,
                        ground_speed_kts: data.ground_speed,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            } else if prev && !spoilers_deployed {
                events.push(Self::event(
                    EventKind::SpoilersRetracted,
                    format!(
                        "Spoilers retracted: handle {:.0}%, left {}, right {}, GS {:.0} kts, RA {:.0} ft.",
                        data.spoilers_handle_position,
                        optional_percent(data.spoilers_left_position),
                        optional_percent(data.spoilers_right_position),
                        data.ground_speed,
                        data.radio_altitude,
                    ),
                    EventPayload::SpoilersRetracted {
                        handle_position: data.spoilers_handle_position,
                        left_position: data.spoilers_left_position,
                        right_position: data.spoilers_right_position,
                        surface_position: data.spoilers_surface_position,
                        ground_speed_kts: data.ground_speed,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            }
        }
        self.prev_spoilers_deployed = observed_spoilers_deployed;

        let max_reverse_percent = data
            .reverse_nozzle_percent
            .iter()
            .copied()
            .fold(0.0_f64, f64::max);
        let reverse_deployed = max_reverse_percent > REVERSE_DEPLOYED_THRESHOLD;
        if let Some(prev) = self.prev_reverse_deployed {
            if !prev && reverse_deployed {
                events.push(Self::event(
                    EventKind::ReverseDeployed,
                    format!(
                        "Reverse thrust deployed: max {:.0}%, GS {:.0} kts, RA {:.0} ft.",
                        max_reverse_percent, data.ground_speed, data.radio_altitude,
                    ),
                    EventPayload::ReverseDeployed {
                        max_reverse_percent,
                        ground_speed_kts: data.ground_speed,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            } else if prev && !reverse_deployed {
                events.push(Self::event(
                    EventKind::ReverseStowed,
                    format!(
                        "Reverse thrust stowed: max {:.0}%, GS {:.0} kts, RA {:.0} ft.",
                        max_reverse_percent, data.ground_speed, data.radio_altitude,
                    ),
                    EventPayload::ReverseStowed {
                        max_reverse_percent,
                        ground_speed_kts: data.ground_speed,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            }
        }
        self.prev_reverse_deployed = Some(reverse_deployed);

        let reverse_not_stowed_low_speed = self.touchdown_lat.is_some()
            && data.on_ground
            && reverse_deployed
            && data.ground_speed < REVERSE_STOWED_LOW_SPEED_KTS;
        if self.prev_reverse_not_stowed_low_speed != Some(true) && reverse_not_stowed_low_speed {
            events.push(Self::event(
                EventKind::ReverseNotStowedLowSpeed,
                format!(
                    "Reverse thrust still deployed below {:.0} kts: max {:.0}%, GS {:.0} kts.",
                    REVERSE_STOWED_LOW_SPEED_KTS, max_reverse_percent, data.ground_speed,
                ),
                EventPayload::ReverseNotStowedLowSpeed {
                    max_reverse_percent,
                    ground_speed_kts: data.ground_speed,
                    radio_altitude_ft: data.radio_altitude,
                    phase: self.flight.phase,
                },
            ));
        }
        self.prev_reverse_not_stowed_low_speed = Some(reverse_not_stowed_low_speed);

        if let Some(prev) = self.prev_sim_rate {
            if (prev - data.sim_rate).abs() > SIM_RATE_CHANGE_EPSILON {
                events.push(Self::event(
                    EventKind::SimRateChange,
                    format!("Simulation rate changed to {:.4}x.", data.sim_rate),
                    EventPayload::SimRateChange {
                        rate: data.sim_rate,
                    },
                ));
            }
        }
        self.prev_sim_rate = Some(data.sim_rate);

        // ── Mid-air refueling (fuel increased while airborne) ─────────────────
        if let Some(delta) = self.fuel_window.observe(data.timestamp, data.fuel_on_board, data.on_ground) {
                events.push(Self::event(
                    EventKind::MidAirRefueling,
                    format!(
                        "Mid-air refueling: +{:.0} lbs (total {:.0} lbs).",
                        delta, data.fuel_on_board
                    ),
                    EventPayload::MidAirRefueling {
                        fuel_added_lbs: delta,
                        fuel_total_lbs: data.fuel_on_board,
                    },
                ));
        }
        if let Some(last) = self.last_fuel {
            if last > data.fuel_on_board {
                self.flight.fuel_used += last - data.fuel_on_board;
            }
        }
        self.last_fuel = Some(data.fuel_on_board);

        // ── Summary data ──────────────────────────────────────────────────────
        if data.altitude > self.flight.max_altitude {
            self.flight.max_altitude = data.altitude;
        }

        // ── Position report every 30 s ────────────────────────────────────────
        let should_report = self
            .last_position_report
            .map(|t| (now - t).num_seconds() >= POSITION_REPORT_INTERVAL_SECS)
            .unwrap_or(true);

        if should_report && self.should_keep_position_report(data, now) {
            self.flight.position_reports.push(PositionReport {
                timestamp: now,
                phase: self.flight.phase,
                latitude: data.latitude,
                longitude: data.longitude,
                altitude: data.altitude,
                radio_altitude: data.radio_altitude,
                indicated_airspeed: data.indicated_airspeed,
                mach: data.mach,
                ground_speed: data.ground_speed,
                vertical_speed: data.vertical_speed,
                heading: data.heading,
                bank_angle: data.bank_angle,
                pitch_angle: data.pitch_angle,
                fuel_on_board: data.fuel_on_board,
                on_ground: data.on_ground,
                g_force: data.g_force,
                flaps_index: data.flaps_index,
                gear_down: data.gear_down,
                sim_rate: data.sim_rate,
                on_any_runway: data.on_any_runway,
                surface_type: data.surface_type,
                surface_info_valid: data.surface_info_valid,
                stall_warning: data.stall_warning,
                overspeed_warning: data.overspeed_warning,
            });
            self.last_position_report = Some(now);
        }

        if let Some((from, to)) = pending_phase_change {
            events.push(Self::event(
                EventKind::PhaseChange,
                phase_change_description(from, to),
                EventPayload::PhaseChange { from, to },
            ));
        }

        for event in &mut events {
            event.timestamp = now;
        }
        self.flight.events.extend(events.clone());
        events
    }

    pub fn record_event(&mut self, event: FlightEvent) {
        self.flight.events.push(event);
    }

    fn should_keep_position_report(&self, data: &AircraftData, now: DateTime<Utc>) -> bool {
        let Some(last) = self.flight.position_reports.last() else {
            return true;
        };

        if (now - last.timestamp).num_seconds() >= POSITION_REPORT_HEARTBEAT_SECS {
            return true;
        }

        if last.phase != self.flight.phase || last.on_ground != data.on_ground {
            return true;
        }

        let moved_m = haversine_m(last.latitude, last.longitude, data.latitude, data.longitude);
        if moved_m >= POSITION_REPORT_MIN_MOVE_METERS {
            return true;
        }

        if data.ground_speed >= POSITION_REPORT_IDLE_GS_KTS
            || last.ground_speed >= POSITION_REPORT_IDLE_GS_KTS
        {
            return true;
        }

        let altitude_changed =
            (data.altitude - last.altitude).abs() >= POSITION_REPORT_ALTITUDE_DELTA_FT;
        let heading_changed =
            heading_delta_deg(data.heading, last.heading) >= POSITION_REPORT_HEADING_DELTA_DEG;
        let fuel_changed =
            (data.fuel_on_board - last.fuel_on_board).abs() >= POSITION_REPORT_FUEL_DELTA_LBS;

        altitude_changed || heading_changed || fuel_changed
    }

    pub fn handle_pause_state(&mut self, pause_flags: u32) -> Vec<FlightEvent> {
        self.handle_pause_state_at(pause_flags, Utc::now())
    }

    pub fn handle_pause_state_at(&mut self, pause_flags: u32, now: DateTime<Utc>) -> Vec<FlightEvent> {
        if is_any_pause_active(pause_flags) {
            self.interrupt_telemetry();
        }
        if self.flight.phase == FlightPhase::Preflight {
            self.prev_pause_flags = Some(pause_flags);
            self.paused_since = None;
            self.paused_flags = None;
            return Vec::new();
        }

        let was_paused = self
            .prev_pause_flags
            .map(is_any_pause_active)
            .unwrap_or(false);
        let is_paused = is_any_pause_active(pause_flags);

        if !was_paused && is_paused {
            self.paused_since = Some(now);
            self.paused_flags = Some(pause_flags);
            self.prev_pause_flags = Some(pause_flags);
            Vec::new()
        } else if was_paused && !is_paused {
            self.prev_pause_flags = Some(pause_flags);
            let Some(paused_since) = self.paused_since.take() else {
                self.paused_flags = None;
                return Vec::new();
            };
            let duration_secs =
                ((now - paused_since).num_milliseconds() as f64 / 1000.0).max(0.0);
            let paused_flags = self.paused_flags.take().unwrap_or(PAUSE_STATE_FLAG_PAUSE);
            if duration_secs < MIN_LOGGED_PAUSE_DURATION_SECS {
                return Vec::new();
            }

            let pause_event = FlightEvent::new(
                EventKind::Pause,
                pause_description(paused_flags),
                paused_since,
                EventPayload::Pause,
            );
            let unpause_event = FlightEvent::new(
                EventKind::Unpause,
                format!(
                    "Simulation resumed after {:.1} seconds paused.",
                    duration_secs
                ),
                now,
                EventPayload::Unpause { duration_secs },
            );
            self.flight.events.push(pause_event.clone());
            self.flight.events.push(unpause_event.clone());
            vec![pause_event, unpause_event]
        } else {
            self.prev_pause_flags = Some(pause_flags);
            Vec::new()
        }
    }

    pub fn handle_crash(&mut self) -> FlightEvent {
        self.handle_crash_at(Utc::now())
    }

    pub fn handle_crash_at(&mut self, now: DateTime<Utc>) -> FlightEvent {
        let event = FlightEvent::new(
            EventKind::Crash,
            "Aircraft crash detected.",
            now,
            EventPayload::Crash,
        );
        self.flight.events.push(event.clone());
        event
    }

    pub fn set_landing_quality(&mut self, vs: f64, g: f64) {
        self.flight.landing_vs = Some(vs);
        self.flight.landing_g = Some(g);
    }

    pub fn is_complete(&self) -> bool {
        self.flight.phase == FlightPhase::Arriving
    }

    pub fn flight_id(&self) -> Uuid {
        self.flight.id
    }
}

fn haversine_m(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    const R: f64 = 6_371_000.0;
    let dlat = (lat2 - lat1).to_radians();
    let dlon = (lon2 - lon1).to_radians();
    let a = (dlat / 2.0).sin().powi(2)
        + lat1.to_radians().cos() * lat2.to_radians().cos() * (dlon / 2.0).sin().powi(2);
    2.0 * R * a.sqrt().asin()
}

fn heading_delta_deg(a: f64, b: f64) -> f64 {
    let diff = (a - b).rem_euclid(360.0).abs();
    diff.min(360.0 - diff)
}

fn phase_change_description(from: FlightPhase, to: FlightPhase) -> String {
    match to {
        FlightPhase::PushingBack => "Aircraft began pushback from stand.".into(),
        FlightPhase::TaxiingOut => "Engines running; taxiing out to runway.".into(),
        FlightPhase::TakingOff => "Takeoff roll commenced.".into(),
        FlightPhase::Climbing => "Aircraft airborne; climbing.".into(),
        FlightPhase::Cruising => "Aircraft reached cruise altitude and levelled off.".into(),
        FlightPhase::StepClimb => "Aircraft left cruise altitude for a planned step climb.".into(),
        FlightPhase::Descending => "Aircraft departed cruise altitude; descending.".into(),
        FlightPhase::Approaching => "Aircraft below 10,000 ft; on approach.".into(),
        FlightPhase::TaxiingIn => "Aircraft landed; vacating runway.".into(),
        FlightPhase::Arriving => "Engines shut down; aircraft on stand.".into(),
        FlightPhase::Preflight => format!("Reverted to preflight from {:?}.", from),
    }
}

fn optional_speed_limit(value: Option<f64>) -> String {
    value.filter(|value| value.is_finite() && *value > 0.0).map(|value| format!("{value:.0} kts")).unwrap_or_else(|| "unknown".into())
}

fn optional_percent(value: Option<f64>) -> String {
    value.filter(|value| value.is_finite()).map(|value| format!("{value:.0}%")).unwrap_or_else(|| "unknown".into())
}

fn spoilers_deployed_state(data: &AircraftData) -> Option<bool> {
    let left = data.spoilers_left_position.filter(|n| n.is_finite());
    let right = data.spoilers_right_position.filter(|n| n.is_finite());
    let surface = data.spoilers_surface_position.filter(|n| n.is_finite());
    if data.spoilers_handle_position > SPOILERS_DEPLOYED_THRESHOLD
        || [left, right, surface].iter().flatten().any(|n| *n > SPOILERS_DEPLOYED_THRESHOLD)
    {
        return Some(true);
    }
    // A stowed handle alone cannot prove that the surfaces have retracted.
    if data.spoilers_handle_position.is_finite() && (surface.is_some() || left.is_some() && right.is_some()) {
        Some(false)
    } else {
        None
    }
}

fn is_any_pause_active(flags: u32) -> bool {
    flags & (PAUSE_STATE_FLAG_PAUSE | PAUSE_STATE_FLAG_ACTIVE_PAUSE | PAUSE_STATE_FLAG_SIM_PAUSE)
        != 0
}

fn pause_description(flags: u32) -> String {
    if flags & PAUSE_STATE_FLAG_ACTIVE_PAUSE != 0 {
        "Active Pause engaged.".into()
    } else if flags & PAUSE_STATE_FLAG_SIM_PAUSE != 0 {
        "Simulation pause engaged.".into()
    } else if flags & PAUSE_STATE_FLAG_PAUSE != 0 {
        "Simulation paused.".into()
    } else {
        "Pause state changed.".into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{Duration, TimeZone};

    #[test]
    fn unknown_runway_membership_cannot_clear_and_retrigger_an_excursion() {
        let mut tracker = tracker_after_touchdown();
        tracker.flight.phase = FlightPhase::TaxiingIn;
        let mut data = base_data(2000);
        data.on_ground = true;
        data.ground_speed = 40.0;
        data.surface_info_valid = true;
        data.on_any_runway = false;
        assert!(has_event(&monitor_events(&mut tracker,&data,2),EventKind::RunwayExcursion));
        data.surface_info_valid = false;
        assert!(!has_event(&monitor_events(&mut tracker,&data,3),EventKind::RunwayExcursion));
        data.surface_info_valid = true;
        assert!(!has_event(&monitor_events(&mut tracker,&data,4),EventKind::RunwayExcursion));
        data.on_any_runway = true;
        assert!(!has_event(&monitor_events(&mut tracker,&data,5),EventKind::RunwayExcursion));
        data.on_any_runway = false;
        assert!(has_event(&monitor_events(&mut tracker,&data,6),EventKind::RunwayExcursion));
    }

    #[test]
    fn reconnect_baselines_an_off_runway_position_without_creating_a_new_edge() {
        let mut tracker = tracker_after_touchdown();
        tracker.flight.phase = FlightPhase::TaxiingIn;
        let mut data = base_data(2000);
        data.on_ground = true;
        data.ground_speed = 40.0;
        data.surface_info_valid = true;
        data.on_any_runway = true;
        monitor_events(&mut tracker,&data,2);
        tracker.disconnect_telemetry();
        data.on_any_runway = false;
        data.timestamp = 3000;
        assert!(!has_event(&tracker.update(&data),EventKind::RunwayExcursion));
        data.timestamp = 4000;
        assert!(!has_event(&tracker.update(&data),EventKind::RunwayExcursion));
        data.on_any_runway = true;
        monitor_events(&mut tracker,&data,5);
        data.on_any_runway = false;
        assert!(has_event(&monitor_events(&mut tracker,&data,6),EventKind::RunwayExcursion));
    }

    #[test]
    fn unavailable_lights_do_not_become_off_or_recovery_edges() {
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        let mut data = base_data(0);
        data.altitude = 8000.0;
        tracker.update(&data);
        data.landing_lights = None;
        data.strobe_lights = None;
        data.beacon_lights = None;
        let light_events = |events: &[FlightEvent]| events.iter().any(|e| matches!(e.kind,
            EventKind::LightsBelow10000 | EventKind::LandingLightsOn | EventKind::LandingLightsOff
            | EventKind::StrobeOn | EventKind::StrobeOff | EventKind::BeaconOn | EventKind::BeaconOff));
        assert!(!light_events(&tracker.update(&data)));
        data.landing_lights = Some(true);
        data.strobe_lights = Some(true);
        data.beacon_lights = Some(true);
        assert!(!light_events(&tracker.update(&data)));
        data.landing_lights = Some(false);
        data.strobe_lights = None;
        let events = tracker.update(&data);
        assert!(has_event(&events, EventKind::LandingLightsOff));
        let warning = events.iter().find(|e| e.kind == EventKind::LightsBelow10000).unwrap();
        assert!(warning.description.contains("strobe unknown"));
        let json = serde_json::to_value(&warning.payload).unwrap();
        assert_eq!(json["landing_lights"], false);
        assert!(json["strobe_lights"].is_null());
    }

    #[test]
    fn pushback_beacon_check_waits_for_an_observed_state() {
        let mut tracker = tracker_in_phase(FlightPhase::PushingBack);
        tracker.pushback_started_at = Some(base_time(0));
        let mut data = base_data(0);
        data.beacon_lights = None;
        let mut events = Vec::new();
        tracker.record_pushback_beacon_check(&data, base_time(60), &mut events);
        assert!(events.is_empty());
        assert!(!tracker.pushback_beacon_checked);
        data.beacon_lights = Some(false);
        tracker.record_pushback_beacon_check(&data, base_time(61), &mut events);
        assert!(has_event(&events, EventKind::PushbackBeaconLight));
        assert!(tracker.pushback_beacon_checked);
    }

    #[test]
    fn missing_flap_data_does_not_fabricate_edges_or_flap_warnings() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        let mut data = base_data(0);
        tracker.update(&data);
        for index in [None, Some(3)] {
            data.flaps_index = index;
            data.timestamp += 1000;
            let events = tracker.update(&data);
            assert!(!has_event(&events, EventKind::FlapsChanged));
        }
        data.flaps_index = Some(4);
        data.timestamp += 1000;
        assert!(has_event(&tracker.update(&data), EventKind::FlapsChanged));
        data.flaps_index = None;
        data.indicated_airspeed = 300.0;
        data.flaps_speed_limit = Some(180.0);
        assert_ne!(FlightTracker::flap_overspeed_state(&data), Some(true));
        // An explicit native warning remains independent of the missing index.
        data.flap_speed_exceeded = Some(true);
        assert_eq!(FlightTracker::flap_overspeed_state(&data), Some(true));
        let json = serde_json::to_value(&data).unwrap();
        assert!(json["flaps_index"].is_null());
        let mut legacy = json;
        legacy["flaps_index"] = serde_json::json!(2);
        assert_eq!(serde_json::from_value::<AircraftData>(legacy).unwrap().flaps_index, Some(2));
    }

    fn base_time(seconds: i64) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap() + Duration::seconds(seconds)
    }

    fn base_data(timestamp: u64) -> AircraftData {
        AircraftData {
            latitude: 39.0,
            longitude: 116.0,
            altitude: 12_000.0,
            radio_altitude: 5_000.0,
            indicated_airspeed: 240.0,
            mach: 0.4,
            ground_speed: 240.0,
            heading: 90.0,
            vertical_speed: -700.0,
            touchdown_normal_velocity_fps: None,
            timestamp,
            on_ground: false,
            bank_angle: 0.0,
            pitch_angle: 2.0,
            fuel_on_board: 10_000.0,
            flaps_index: Some(1),
            engine_count: 2,
            engines_running: 2,
            engine_n1: [55.0, 55.0, 0.0, 0.0],
            landing_lights: Some(true),
            strobe_lights: Some(true),
            beacon_lights: Some(true),
            gear_down: true,
            spoilers_armed: false,
            spoilers_handle_position: 0.0,
            spoilers_left_position: Some(0.0),
            spoilers_right_position: Some(0.0),
            spoilers_surface_position: None,
            reverse_nozzle_percent: [0.0; 4],
            sim_rate: 1.0,
            g_force: 1.0,
            max_g_force: Some(1.0),
            min_g_force: Some(1.0),
            is_slew_active: Some(false),
            stall_warning: Some(false),
            overspeed_warning: Some(false),
            flap_speed_exceeded: Some(false),
            flaps_speed_limit: Some(220.0),
            gear_damage_by_speed: Some(false),
            reference_speed_max_ias: Some(340.0),
            reference_speed_max_ias_gear_down: Some(250.0),
            mach_max_operate: Some(0.82),
            on_any_runway: true,
            surface_type: Some(0),
            surface_info_valid: true,
        }
    }

    #[test]
    fn midair_refueling_events_are_independent_of_render_frame_frequency() {
        for hz in [1, 20, 60] {
            let mut tracker = tracker_in_phase(FlightPhase::Cruising);
            tracker.phase_detector.force_cruising(35000.0);
            let mut data = base_data(0);
            data.altitude = 35000.0;
            data.vertical_speed = 0.0;
            let clock = std::time::Instant::now();
            for index in 0..=3*hz {
                let ms = index * 1000 / hz;
                data.timestamp = base_time(0).timestamp_millis() as u64 + ms;
                data.fuel_on_board = 10000.0 + ms as f64 * 0.1;
                tracker.update_with_landing_measurement_at(&data, None,
                    base_time(0) + Duration::milliseconds(ms as i64),
                    clock + std::time::Duration::from_millis(ms));
            }
            let refueling: Vec<_> = tracker.flight.events.iter().filter(|event| event.kind == EventKind::MidAirRefueling).collect();
            assert_eq!(refueling.len(), 3, "{hz} Hz");
            for (index, event) in refueling.iter().enumerate() {
                assert_eq!(event.timestamp, base_time(index as i64 + 1));
                assert!(matches!(event.payload, EventPayload::MidAirRefueling { fuel_added_lbs, .. } if fuel_added_lbs == 100.0));
            }
            assert_eq!(tracker.flight.fuel_used, 0.0);
        }
    }

    #[test]
    fn missing_limits_and_extrema_are_not_fabricated_in_scoring_events() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);
        let mut data = base_data(0);
        data.indicated_airspeed = 400.0;
        data.mach = 1.2;
        data.flaps_speed_limit = None;
        data.reference_speed_max_ias = None;
        data.reference_speed_max_ias_gear_down = None;
        data.mach_max_operate = None;
        data.overspeed_warning = None;
        data.flap_speed_exceeded = None;
        data.gear_damage_by_speed = None;
        data.max_g_force = None;
        data.min_g_force = None;
        data.g_force = 4.0;
        let events = tracker.update(&data);
        for kind in [EventKind::Overspeed, EventKind::FlapOverspeed, EventKind::GearOverspeed] {
            assert!(!has_event(&events, kind));
        }
        let event = first_event(&events, EventKind::GForceExceeded);
        let payload = serde_json::to_value(&event.payload).unwrap();
        assert!(payload["max_g_force"].is_null());
        assert!(payload["min_g_force"].is_null());
        data.flap_speed_exceeded = Some(true);
        let events = tracker.update(&data);
        let event = first_event(&events, EventKind::FlapOverspeed);
        assert!(event.description.contains("limit unknown"));
        assert!(serde_json::to_value(&event.payload).unwrap()["flaps_speed_limit_kts"].is_null());
    }

    #[test]
    fn missing_slew_state_does_not_mean_slew_was_disabled() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);
        let mut data = base_data(0);
        data.is_slew_active = Some(true);
        tracker.update(&data);
        data.is_slew_active = None;
        assert!(!has_event(&tracker.update(&data), EventKind::SlewMode));
        data.is_slew_active = Some(false);
        assert!(!has_event(&tracker.update(&data), EventKind::SlewMode));
        data.is_slew_active = Some(true);
        assert!(has_event(&tracker.update(&data), EventKind::SlewMode));
    }

    #[test]
    fn aggregate_spoiler_measurement_preserves_unknown_sides_in_existing_events() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);
        let mut data = base_data(0);
        data.spoilers_left_position = None;
        data.spoilers_right_position = None;
        data.spoilers_surface_position = Some(0.0);
        tracker.update(&data);
        data.spoilers_surface_position = Some(80.0);
        let events = tracker.update(&data);
        let event = first_event(&events, EventKind::SpoilersDeployed);
        let payload = serde_json::to_value(&event.payload).unwrap();
        assert!(payload["left_position"].is_null());
        assert!(payload["right_position"].is_null());
        assert_eq!(payload["surface_position"], 80.0);
        assert!(event.description.contains("left unknown"));
        data.spoilers_surface_position = None;
        assert!(!has_event(&tracker.update(&data), EventKind::SpoilersRetracted));
        data.spoilers_surface_position = Some(0.0);
        assert!(!has_event(&tracker.update(&data), EventKind::SpoilersRetracted));
        data.spoilers_surface_position = Some(80.0);
        assert!(has_event(&tracker.update(&data), EventKind::SpoilersDeployed));
        data.spoilers_surface_position = Some(0.0);
        assert!(has_event(&tracker.update(&data), EventKind::SpoilersRetracted));
        let mut legacy = payload;
        legacy.as_object_mut().unwrap().remove("surface_position");
        legacy["left_position"] = serde_json::json!(80.0);
        legacy["right_position"] = serde_json::json!(80.0);
        let decoded: EventPayload = serde_json::from_value(legacy).unwrap();
        assert!(matches!(decoded, EventPayload::SpoilersDeployed {
            left_position: Some(80.0), right_position: Some(80.0), surface_position: None, ..
        }));
    }

    #[test]
    fn reconnect_seeds_edges_without_inventing_unobserved_changes() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);
        let mut data = base_data(0);
        tracker.update(&data);
        let recorded = tracker.flight.events.len();
        let fuel_used = tracker.flight.fuel_used;
        tracker.disconnect_telemetry();
        data.on_ground = true;
        data.engine_n1 = [0.0; 4];
        data.engines_running = 0;
        data.landing_lights = Some(false);
        data.strobe_lights = Some(false);
        data.gear_down = false;
        data.flaps_index = Some(0);
        data.fuel_on_board += 1000.0;
        data.sim_rate = 4.0;
        assert!(tracker.update(&data).is_empty());
        assert_eq!(tracker.flight.events.len(), recorded);
        assert_eq!(tracker.flight.fuel_used, fuel_used);
        assert_eq!(tracker.flight.landing_vs, None);
        data.landing_lights = Some(true);
        data.fuel_on_board -= 5.0;
        let events = tracker.update(&data);
        assert!(has_event(&events, EventKind::LandingLightsOn));
        assert!(!has_event(&events, EventKind::Touchdown));
        assert!(!has_event(&events, EventKind::MidAirRefueling));
        assert!(!has_event(&events, EventKind::EngineShutdown));
        assert_eq!(tracker.flight.fuel_used, fuel_used + 5.0);
    }

    #[test]
    fn paused_frames_do_not_advance_flight_and_disconnect_clears_old_pause() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);
        let data = base_data(0);
        tracker.update(&data);
        let recorded = tracker.flight.events.len();
        tracker.handle_pause_state_at(PAUSE_STATE_FLAG_PAUSE, base_time(0));
        for _ in 0..3 {
            assert!(tracker.update(&data).is_empty());
        }
        assert_eq!(tracker.flight.events.len(), recorded);
        assert!(tracker.needs_observation_baseline);
        tracker.disconnect_telemetry();
        assert!(tracker.update(&data).is_empty());
        assert!(!tracker.needs_observation_baseline);
        let mut next = data;
        next.landing_lights = Some(false);
        assert!(has_event(&tracker.update(&next), EventKind::LandingLightsOff));
    }

    #[test]
    fn buffered_samples_preserve_capture_times_in_events_and_position_reports() {
        let mut tracker = tracker_in_phase(FlightPhase::Preflight);
        let captured = base_time(10);
        let clock = std::time::Instant::now();
        let mut data = base_data(captured.timestamp_millis() as u64);
        data.on_ground = true;
        data.ground_speed = 1.0;
        let events = tracker.update_with_landing_measurement_at(&data, None, captured, clock);
        assert!(events.iter().any(|event| event.kind == EventKind::PhaseChange));
        assert!(events.iter().all(|event| event.timestamp == captured));
        assert_eq!(tracker.flight.position_reports.last().unwrap().timestamp, captured);
        assert_eq!(tracker.pushback_started_at, Some(captured));

        let next = captured + Duration::seconds(35);
        data.timestamp = next.timestamp_millis() as u64;
        data.beacon_lights = Some(false);
        let events = tracker.update_with_landing_measurement_at(
            &data, None, next, clock + std::time::Duration::from_secs(35),
        );
        assert!(events.iter().any(|event| event.kind == EventKind::PushbackBeaconLight));
        assert!(events.iter().all(|event| event.timestamp == next));
        for event in events {
            assert_eq!(tracker.flight.events.iter().find(|saved| saved.id == event.id).unwrap().timestamp, next);
        }
    }

    #[test]
    fn pause_and_crash_use_capture_clock_when_messages_arrive_together() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        let start = base_time(0);
        assert!(tracker.handle_pause_state_at(PAUSE_STATE_FLAG_PAUSE, start).is_empty());
        let resumed = start + Duration::seconds(12);
        let events = tracker.handle_pause_state_at(0, resumed);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].timestamp, start);
        assert_eq!(events[1].timestamp, resumed);
        assert!(matches!(events[1].payload, EventPayload::Unpause { duration_secs } if duration_secs == 12.0));
        assert_eq!(tracker.handle_crash_at(resumed).timestamp, resumed);
    }

    fn tracker_in_phase(phase: FlightPhase) -> FlightTracker {
        let mut tracker = FlightTracker::new(
            "CCA001".into(),
            "ZBAA".into(),
            "ZSPD".into(),
            "A320".into(),
            NetworkType::Offline,
            None,
            None,
            35_000.0,
        );
        tracker.flight.phase = phase;
        tracker
    }

    fn monitor_events(
        tracker: &mut FlightTracker,
        data: &AircraftData,
        seconds: i64,
    ) -> Vec<FlightEvent> {
        let mut events = Vec::new();
        tracker.record_landing_telemetry(data);
        tracker.record_scoring_monitor_events(data, base_time(seconds), &mut events);
        events
    }

    fn has_event(events: &[FlightEvent], kind: EventKind) -> bool {
        events.iter().any(|event| event.kind == kind)
    }

    fn event_count(events: &[FlightEvent], kind: EventKind) -> usize {
        events.iter().filter(|event| event.kind == kind).count()
    }

    fn first_event<'a>(events: &'a [FlightEvent], kind: EventKind) -> &'a FlightEvent {
        events
            .iter()
            .find(|event| event.kind == kind)
            .expect("expected event kind")
    }

    #[test]
    fn retract_latest_event_updates_the_recent_matching_entry() {
        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        let older = FlightEvent::new(
            EventKind::UnstableApproach,
            "Older unstable approach",
            Utc::now() - Duration::seconds(30),
            EventPayload::UnstableApproach {
                radio_altitude_ft: 900.0,
                indicated_airspeed_kts: 150.0,
                vertical_speed_fpm: -800.0,
                bank_degrees: 0.0,
                pitch_degrees: 3.0,
                ias_change_10s_kts: 0.0,
                heading_change_10s_degrees: 0.0,
                gear_down: true,
                flaps_index: Some(3),
                reasons: vec!["test".into()],
            },
        );
        let recent = FlightEvent::new(
            EventKind::UnstableApproach,
            "Recent unstable approach",
            Utc::now() - Duration::seconds(2),
            EventPayload::UnstableApproach {
                radio_altitude_ft: 700.0,
                indicated_airspeed_kts: 160.0,
                vertical_speed_fpm: 1_500.0,
                bank_degrees: 0.0,
                pitch_degrees: 8.0,
                ias_change_10s_kts: 0.0,
                heading_change_10s_degrees: 0.0,
                gear_down: false,
                flaps_index: Some(2),
                reasons: vec!["go_around_transition".into()],
            },
        );
        let recent_id = recent.id;
        tracker.flight.events.extend([older, recent]);

        let update = tracker
            .retract_latest_event(
                EventKind::UnstableApproach,
                Duration::seconds(10),
                "Go-around transition",
            )
            .expect("recent event should be retracted");

        assert_eq!(update.event_id, recent_id);
        assert_eq!(update.status, FlightEventStatus::Retracted);
        assert_eq!(tracker.flight.events[0].status, FlightEventStatus::Active);
        assert_eq!(
            tracker.flight.events[1].status,
            FlightEventStatus::Retracted
        );
        assert_eq!(tracker.drain_event_updates().len(), 1);
        assert!(tracker.drain_event_updates().is_empty());
    }

    #[test]
    fn low_altitude_speed_uses_altitude_speed_and_duration_edges() {
        let mut data = base_data(0);
        data.altitude = 9_999.0;
        data.radio_altitude = 4_000.0;
        data.indicated_airspeed = LOW_ALTITUDE_SPEED_LIMIT_KTS + 0.1;

        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(!has_event(
            &monitor_events(&mut tracker, &data, 0),
            EventKind::LowAltitudeSpeedExceeded
        ));
        assert!(!has_event(
            &monitor_events(&mut tracker, &data, LOW_ALTITUDE_SPEED_DURATION_SECS - 1),
            EventKind::LowAltitudeSpeedExceeded
        ));
        assert!(has_event(
            &monitor_events(&mut tracker, &data, LOW_ALTITUDE_SPEED_DURATION_SECS),
            EventKind::LowAltitudeSpeedExceeded
        ));
        assert!(!has_event(
            &monitor_events(&mut tracker, &data, LOW_ALTITUDE_SPEED_DURATION_SECS + 5),
            EventKind::LowAltitudeSpeedExceeded
        ));

        let mut exact_speed = data.clone();
        exact_speed.indicated_airspeed = LOW_ALTITUDE_SPEED_LIMIT_KTS;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        monitor_events(&mut tracker, &exact_speed, 0);
        assert!(!has_event(
            &monitor_events(&mut tracker, &exact_speed, LOW_ALTITUDE_SPEED_DURATION_SECS),
            EventKind::LowAltitudeSpeedExceeded
        ));

        let mut exact_altitude = data;
        exact_altitude.altitude = LOW_ALTITUDE_SPEED_LIMIT_ALT_FT;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        monitor_events(&mut tracker, &exact_altitude, 0);
        assert!(!has_event(
            &monitor_events(
                &mut tracker,
                &exact_altitude,
                LOW_ALTITUDE_SPEED_DURATION_SECS
            ),
            EventKind::LowAltitudeSpeedExceeded
        ));
    }

    #[test]
    fn low_altitude_lights_and_vertical_speed_edges() {
        let mut lights = base_data(0);
        lights.altitude = LOW_ALTITUDE_LIGHTS_ALT_FT;
        lights.landing_lights = Some(false);
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(!has_event(
            &monitor_events(&mut tracker, &lights, 0),
            EventKind::LightsBelow10000
        ));

        lights.altitude = LOW_ALTITUDE_LIGHTS_ALT_FT - 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(has_event(
            &monitor_events(&mut tracker, &lights, 0),
            EventKind::LightsBelow10000
        ));

        let mut strobe = lights;
        strobe.landing_lights = Some(true);
        strobe.strobe_lights = Some(false);
        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        assert!(has_event(
            &monitor_events(&mut tracker, &strobe, 0),
            EventKind::LightsBelow10000
        ));

        let mut vs = base_data(0);
        vs.vertical_speed = VERTICAL_SPEED_LIMIT_FPM;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(!has_event(
            &monitor_events(&mut tracker, &vs, 0),
            EventKind::VerticalSpeedExceeded
        ));

        vs.vertical_speed = VERTICAL_SPEED_LIMIT_FPM + 0.1;
        assert!(has_event(
            &monitor_events(&mut tracker, &vs, 1),
            EventKind::VerticalSpeedExceeded
        ));

        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        vs.vertical_speed = -VERTICAL_SPEED_LIMIT_FPM - 0.1;
        assert!(has_event(
            &monitor_events(&mut tracker, &vs, 0),
            EventKind::VerticalSpeedExceeded
        ));
    }

    #[test]
    fn taxi_and_airborne_envelope_monitoring_points_emit() {
        let mut taxi = base_data(0);
        taxi.on_ground = true;
        taxi.ground_speed = TAXI_OVERSPEED_KTS;
        let mut tracker = tracker_in_phase(FlightPhase::TaxiingOut);
        assert!(!has_event(
            &monitor_events(&mut tracker, &taxi, 0),
            EventKind::TaxiOverspeed
        ));

        taxi.ground_speed = TAXI_OVERSPEED_KTS + 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::TaxiingOut);
        assert!(!has_event(
            &monitor_events(&mut tracker, &taxi, 0),
            EventKind::TaxiOverspeed
        ));
        assert!(!has_event(
            &monitor_events(&mut tracker, &taxi, TAXI_OVERSPEED_DURATION_SECS - 1),
            EventKind::TaxiOverspeed
        ));
        assert!(has_event(
            &monitor_events(&mut tracker, &taxi, TAXI_OVERSPEED_DURATION_SECS),
            EventKind::TaxiOverspeed
        ));

        taxi.ground_speed = TAXI_OVERSPEED_KTS - 1.0;
        assert!(!has_event(
            &monitor_events(&mut tracker, &taxi, TAXI_OVERSPEED_DURATION_SECS + 1),
            EventKind::TaxiOverspeed
        ));

        taxi.ground_speed = TAXI_OVERSPEED_KTS + 10.0;
        assert!(!has_event(
            &monitor_events(&mut tracker, &taxi, TAXI_OVERSPEED_DURATION_SECS + 12),
            EventKind::TaxiOverspeed
        ));

        tracker.flight.phase = FlightPhase::TaxiingIn;
        taxi.ground_speed = TAXI_OVERSPEED_KTS + 0.1;
        assert!(!has_event(
            &monitor_events(&mut tracker, &taxi, TAXI_OVERSPEED_DURATION_SECS + 13),
            EventKind::TaxiOverspeed
        ));
        assert!(has_event(
            &monitor_events(&mut tracker, &taxi, (TAXI_OVERSPEED_DURATION_SECS * 2) + 13),
            EventKind::TaxiOverspeed
        ));

        let mut takeoff_roll = base_data(0);
        takeoff_roll.on_ground = true;
        takeoff_roll.ground_speed = TAXI_OVERSPEED_KTS + 20.0;
        takeoff_roll.flaps_index = Some(1);
        takeoff_roll.engines_running = takeoff_roll.engine_count;
        takeoff_roll.engine_n1 = [70.0, 70.0, 0.0, 0.0];
        let mut tracker = tracker_in_phase(FlightPhase::TaxiingOut);
        assert!(!has_event(
            &monitor_events(&mut tracker, &takeoff_roll, 0),
            EventKind::TaxiOverspeed
        ));
        assert!(!has_event(
            &monitor_events(
                &mut tracker,
                &takeoff_roll,
                TAXI_OVERSPEED_DURATION_SECS + 5
            ),
            EventKind::TaxiOverspeed
        ));

        let mut overspeed = base_data(0);
        overspeed.reference_speed_max_ias = Some(250.0);
        overspeed.indicated_airspeed = 255.0;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(!has_event(
            &monitor_events(&mut tracker, &overspeed, 0),
            EventKind::Overspeed
        ));

        overspeed.indicated_airspeed = 255.1;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(has_event(
            &monitor_events(&mut tracker, &overspeed, 0),
            EventKind::Overspeed
        ));

        let mut mach = base_data(0);
        mach.mach_max_operate = Some(0.82);
        mach.mach = 0.826;
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        assert!(has_event(
            &monitor_events(&mut tracker, &mach, 0),
            EventKind::Overspeed
        ));

        let mut stall = base_data(0);
        stall.stall_warning = Some(true);
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(has_event(
            &monitor_events(&mut tracker, &stall, 0),
            EventKind::StallWarning
        ));

        stall.stall_warning = None;
        assert!(!has_event(&monitor_events(&mut tracker, &stall, 1), EventKind::StallWarning));
        stall.stall_warning = Some(true);
        assert!(!has_event(&monitor_events(&mut tracker, &stall, 2), EventKind::StallWarning));
        stall.stall_warning = Some(false);
        assert!(!has_event(&monitor_events(&mut tracker, &stall, 3), EventKind::StallWarning));
        stall.stall_warning = Some(true);
        assert!(has_event(&monitor_events(&mut tracker, &stall, 4), EventKind::StallWarning));

        let mut high_g = base_data(0);
        high_g.g_force = G_FORCE_HIGH_LIMIT + 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(has_event(
            &monitor_events(&mut tracker, &high_g, 0),
            EventKind::GForceExceeded
        ));

        let mut low_g = base_data(0);
        low_g.g_force = G_FORCE_LOW_LIMIT - 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(has_event(
            &monitor_events(&mut tracker, &low_g, 0),
            EventKind::GForceExceeded
        ));

        let mut bank = base_data(0);
        bank.bank_angle = BANK_EXCEEDED_DEGREES + 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(has_event(
            &monitor_events(&mut tracker, &bank, 0),
            EventKind::ExcessiveBankAngle
        ));

        let mut pitch_high = base_data(0);
        pitch_high.pitch_angle = PITCH_HIGH_EXCEEDED_DEGREES + 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(has_event(
            &monitor_events(&mut tracker, &pitch_high, 0),
            EventKind::ExcessivePitchAngle
        ));

        let mut pitch_low = base_data(0);
        pitch_low.pitch_angle = PITCH_LOW_EXCEEDED_DEGREES - 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(has_event(
            &monitor_events(&mut tracker, &pitch_low, 0),
            EventKind::ExcessivePitchAngle
        ));
    }

    #[test]
    fn configuration_overspeed_monitoring_points_emit() {
        let mut flap_limit = base_data(0);
        flap_limit.flaps_index = Some(1);
        flap_limit.flaps_speed_limit = Some(200.0);
        flap_limit.indicated_airspeed = 205.0;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(!has_event(
            &monitor_events(&mut tracker, &flap_limit, 0),
            EventKind::FlapOverspeed
        ));

        flap_limit.indicated_airspeed = 205.1;
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(has_event(
            &monitor_events(&mut tracker, &flap_limit, 0),
            EventKind::FlapOverspeed
        ));

        let mut flap_flag = base_data(0);
        flap_flag.flap_speed_exceeded = Some(true);
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        assert!(has_event(
            &monitor_events(&mut tracker, &flap_flag, 0),
            EventKind::FlapOverspeed
        ));

        let mut gear_limit = base_data(0);
        gear_limit.gear_down = true;
        gear_limit.reference_speed_max_ias_gear_down = Some(250.0);
        gear_limit.indicated_airspeed = 255.0;
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(!has_event(
            &monitor_events(&mut tracker, &gear_limit, 0),
            EventKind::GearOverspeed
        ));

        gear_limit.indicated_airspeed = 255.1;
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(has_event(
            &monitor_events(&mut tracker, &gear_limit, 0),
            EventKind::GearOverspeed
        ));

        let mut gear_flag = base_data(0);
        gear_flag.gear_damage_by_speed = Some(true);
        gear_flag.indicated_airspeed = 255.1;
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(has_event(
            &monitor_events(&mut tracker, &gear_flag, 0),
            EventKind::GearOverspeed
        ));

        let mut startup_metadata = base_data(0);
        startup_metadata.on_ground = true;
        startup_metadata.indicated_airspeed = 0.0;
        startup_metadata.gear_down = true;
        startup_metadata.reference_speed_max_ias_gear_down = Some(4.0);
        startup_metadata.gear_damage_by_speed = Some(true);
        let mut tracker = tracker_in_phase(FlightPhase::Preflight);
        assert!(!has_event(
            &monitor_events(&mut tracker, &startup_metadata, 0),
            EventKind::GearOverspeed
        ));

        let mut invalid_limit = base_data(0);
        invalid_limit.reference_speed_max_ias_gear_down = Some(4.0);
        invalid_limit.gear_damage_by_speed = Some(true);
        invalid_limit.indicated_airspeed = 120.0;
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(!has_event(
            &monitor_events(&mut tracker, &invalid_limit, 0),
            EventKind::GearOverspeed
        ));
    }

    #[test]
    fn missing_gear_limit_cannot_clear_and_retrigger_an_active_warning() {
        let mut data = base_data(0);
        data.on_ground = false;
        data.gear_down = true;
        data.indicated_airspeed = 220.0;
        data.reference_speed_max_ias_gear_down = Some(210.0);
        let mut tracker = tracker_in_phase(FlightPhase::Descending);
        assert!(has_event(&monitor_events(&mut tracker, &data, 0), EventKind::GearOverspeed));
        for (time, limit) in [(1, None), (2, Some(4.0)), (3, Some(210.0))] {
            data.reference_speed_max_ias_gear_down = limit;
            assert!(!has_event(&monitor_events(&mut tracker, &data, time), EventKind::GearOverspeed));
        }
        data.indicated_airspeed = 210.0;
        assert!(!has_event(&monitor_events(&mut tracker, &data, 4), EventKind::GearOverspeed));
        data.indicated_airspeed = 220.0;
        assert!(has_event(&monitor_events(&mut tracker, &data, 5), EventKind::GearOverspeed));
    }

    #[test]
    fn preflight_suppresses_light_edges_and_engine_shutdown_noise() {
        let mut tracker = tracker_in_phase(FlightPhase::Preflight);
        let mut ready = base_data(0);
        ready.on_ground = true;
        ready.ground_speed = 0.0;
        ready.indicated_airspeed = 0.0;
        ready.engines_running = 2;
        ready.engine_n1 = [70.0, 70.0, 0.0, 0.0];
        ready.landing_lights = Some(true);
        ready.strobe_lights = Some(true);
        ready.beacon_lights = Some(true);
        tracker.update(&ready);

        let mut cold = ready;
        cold.timestamp = 1_000;
        cold.engines_running = 0;
        cold.engine_n1 = [0.0, 0.0, 0.0, 0.0];
        cold.landing_lights = Some(false);
        cold.strobe_lights = Some(false);
        cold.beacon_lights = Some(false);
        let events = tracker.update(&cold);

        assert!(!has_event(&events, EventKind::EngineShutdown));
        assert!(!has_event(&events, EventKind::LandingLightsOff));
        assert!(!has_event(&events, EventKind::StrobeOff));
        assert!(!has_event(&events, EventKind::BeaconOff));
    }

    #[test]
    fn pushback_beacon_status_is_checked_once_after_delay() {
        let mut tracker = tracker_in_phase(FlightPhase::Preflight);
        let mut ready = base_data(0);
        ready.on_ground = true;
        ready.ground_speed = 0.0;
        ready.indicated_airspeed = 0.0;
        ready.landing_lights = Some(true);
        ready.strobe_lights = Some(true);
        ready.beacon_lights = Some(true);
        tracker.update(&ready);

        let mut pushback = ready;
        pushback.timestamp = 1_000;
        pushback.ground_speed = 1.0;
        pushback.landing_lights = Some(false);
        pushback.strobe_lights = Some(false);
        pushback.beacon_lights = Some(false);
        let transition_events = tracker.update(&pushback);
        assert_eq!(tracker.flight.phase, FlightPhase::PushingBack);
        assert!(!has_event(&transition_events, EventKind::LandingLightsOff));
        assert!(!has_event(&transition_events, EventKind::StrobeOff));
        assert!(!has_event(&transition_events, EventKind::BeaconOff));
        assert!(!has_event(
            &transition_events,
            EventKind::PushbackBeaconLight
        ));

        tracker.pushback_started_at =
            Some(Utc::now() - Duration::seconds(PUSHBACK_BEACON_CHECK_DELAY_SECS));
        let check_events = tracker.update(&pushback);
        let beacon_event = first_event(&check_events, EventKind::PushbackBeaconLight);
        match &beacon_event.payload {
            EventPayload::PushbackBeaconLight {
                beacon_light_on,
                seconds_since_pushback,
            } => {
                assert!(!beacon_light_on);
                assert!(*seconds_since_pushback >= PUSHBACK_BEACON_CHECK_DELAY_SECS);
            }
            _ => unreachable!(),
        }

        assert_eq!(
            event_count(&tracker.update(&pushback), EventKind::PushbackBeaconLight),
            0
        );
    }

    #[test]
    fn approach_low_altitude_descent_bank_and_speed_edges() {
        let mut data = base_data(0);
        data.radio_altitude = LOW_ALTITUDE_MONITOR_RA_FT;
        data.vertical_speed = LOW_ALTITUDE_DESCENT_LIMIT_FPM;
        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        assert!(!has_event(
            &monitor_events(&mut tracker, &data, 0),
            EventKind::LowAltitudeHighDescentRate
        ));

        data.vertical_speed = LOW_ALTITUDE_DESCENT_LIMIT_FPM - 0.1;
        assert!(has_event(
            &monitor_events(&mut tracker, &data, 1),
            EventKind::LowAltitudeHighDescentRate
        ));

        let mut data = base_data(0);
        data.radio_altitude = LOW_ALTITUDE_MONITOR_RA_FT + 0.1;
        data.vertical_speed = LOW_ALTITUDE_DESCENT_LIMIT_FPM - 0.1;
        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        assert!(!has_event(
            &monitor_events(&mut tracker, &data, 0),
            EventKind::LowAltitudeHighDescentRate
        ));

        let mut data = base_data(0);
        data.radio_altitude = LOW_ALTITUDE_MONITOR_RA_FT;
        data.bank_angle = LOW_ALTITUDE_BANK_LIMIT_DEGREES;
        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        assert!(!has_event(
            &monitor_events(&mut tracker, &data, 0),
            EventKind::LowAltitudeHighBankAngle
        ));

        data.bank_angle = LOW_ALTITUDE_BANK_LIMIT_DEGREES + 0.1;
        assert!(has_event(
            &monitor_events(&mut tracker, &data, 1),
            EventKind::LowAltitudeHighBankAngle
        ));

        let mut data = base_data(0);
        data.radio_altitude = APPROACH_MONITOR_RA_FT;
        data.indicated_airspeed = APPROACH_HIGH_SPEED_KTS;
        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        assert!(!has_event(
            &monitor_events(&mut tracker, &data, 0),
            EventKind::ApproachHighSpeed
        ));

        data.indicated_airspeed = APPROACH_HIGH_SPEED_KTS + 0.1;
        assert!(has_event(
            &monitor_events(&mut tracker, &data, 1),
            EventKind::ApproachHighSpeed
        ));
    }

    #[test]
    fn unstable_approach_uses_ra_and_rolling_window_edges() {
        let mut gear_up = base_data(0);
        gear_up.radio_altitude = APPROACH_MONITOR_RA_FT + 0.1;
        gear_up.gear_down = false;
        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        assert!(!has_event(
            &monitor_events(&mut tracker, &gear_up, 0),
            EventKind::UnstableApproach
        ));

        gear_up.radio_altitude = APPROACH_MONITOR_RA_FT;
        assert!(has_event(
            &monitor_events(&mut tracker, &gear_up, 1),
            EventKind::UnstableApproach
        ));

        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        let mut first = base_data(0);
        first.radio_altitude = 900.0;
        first.indicated_airspeed = 120.0;
        tracker.record_landing_telemetry(&first);

        let mut exact_delta = first.clone();
        exact_delta.timestamp = UNSTABLE_APPROACH_WINDOW_MS;
        exact_delta.indicated_airspeed = 120.0 + UNSTABLE_APPROACH_IAS_CHANGE_KTS;
        assert!(!has_event(
            &monitor_events(&mut tracker, &exact_delta, 10),
            EventKind::UnstableApproach
        ));

        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        tracker.record_landing_telemetry(&first);
        let mut outside_delta = exact_delta;
        outside_delta.indicated_airspeed = 120.0 + UNSTABLE_APPROACH_IAS_CHANGE_KTS + 0.1;
        assert!(has_event(
            &monitor_events(&mut tracker, &outside_delta, 10),
            EventKind::UnstableApproach
        ));

        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        let mut descent_start = base_data(0);
        descent_start.radio_altitude = 900.0;
        descent_start.vertical_speed = LOW_ALTITUDE_DESCENT_LIMIT_FPM - 0.1;
        tracker.record_landing_telemetry(&descent_start);

        let mut short_descent = descent_start.clone();
        short_descent.timestamp = UNSTABLE_APPROACH_DESCENT_DURATION_MS - 1;
        assert!(!has_event(
            &monitor_events(&mut tracker, &short_descent, 5),
            EventKind::UnstableApproach
        ));

        let mut tracker = tracker_in_phase(FlightPhase::Approaching);
        tracker.record_landing_telemetry(&descent_start);
        let mut long_descent = descent_start;
        long_descent.timestamp = UNSTABLE_APPROACH_DESCENT_DURATION_MS;
        assert!(has_event(
            &monitor_events(&mut tracker, &long_descent, 5),
            EventKind::UnstableApproach
        ));
    }

    fn touchdown_events<F>(vertical_speed: f64, configure_touchdown: F) -> Vec<FlightEvent>
    where
        F: FnOnce(&mut AircraftData),
    {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);

        let mut approach = base_data(0);
        approach.altitude = 3_000.0;
        approach.radio_altitude = 50.0;
        approach.ground_speed = 135.0;
        approach.indicated_airspeed = 135.0;
        approach.vertical_speed = vertical_speed;
        approach.flaps_index = Some(3);
        approach.gear_down = true;
        approach.on_ground = false;
        tracker.update(&approach);

        let mut touchdown = approach.clone();
        touchdown.timestamp = 1_000;
        touchdown.radio_altitude = 0.0;
        touchdown.on_ground = true;
        touchdown.vertical_speed = vertical_speed;
        touchdown.touchdown_normal_velocity_fps = Some(vertical_speed.abs() / 60.0);
        configure_touchdown(&mut touchdown);
        tracker.update(&touchdown)
    }

    #[test]
    fn touchdown_rate_boundaries_are_classified() {
        assert!(!has_event(
            &touchdown_events(TOUCHDOWN_HARD_FPM + 0.1, |_| {}),
            EventKind::HardLanding
        ));

        let hard = touchdown_events(TOUCHDOWN_HARD_FPM, |_| {});
        assert!(has_event(&hard, EventKind::HardLanding));
        match &first_event(&hard, EventKind::HardLanding).payload {
            EventPayload::HardLanding { severity, .. } => assert_eq!(severity, "hard"),
            _ => unreachable!(),
        }

        let severe = touchdown_events(TOUCHDOWN_SEVERE_HARD_FPM, |_| {});
        match &first_event(&severe, EventKind::HardLanding).payload {
            EventPayload::HardLanding { severity, .. } => assert_eq!(severity, "severe_hard"),
            _ => unreachable!(),
        }

        assert!(!has_event(
            &touchdown_events(TOUCHDOWN_TOO_LIGHT_FPM, |_| {}),
            EventKind::TooLightLanding
        ));
        assert!(has_event(
            &touchdown_events(TOUCHDOWN_TOO_LIGHT_FPM + 0.1, |_| {}),
            EventKind::TooLightLanding
        ));
        assert!(!has_event(
            &touchdown_events(0.0, |_| {}),
            EventKind::TooLightLanding
        ));
    }

    fn external_touchdown(
        rate: Option<&LandingRateEstimate>,
    ) -> (FlightTracker, Vec<FlightEvent>, AircraftData) {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);
        let mut sample = base_data(0);
        sample.altitude = 3_000.0;
        sample.radio_altitude = 50.0;
        sample.ground_speed = 135.0;
        sample.indicated_airspeed = 135.0;
        sample.flaps_index = Some(3);
        sample.gear_down = true;
        sample.on_ground = false;
        sample.touchdown_normal_velocity_fps = None;
        tracker.update_with_landing_measurement(&sample, None);
        sample.on_ground = true;
        sample.radio_altitude = 0.0;
        sample.timestamp = 20;
        sample.vertical_speed = 0.0;
        let events = tracker.update_with_landing_measurement(&sample, rate);
        (tracker, events, sample)
    }

    fn external_rate(rate: f64) -> LandingRateEstimate {
        LandingRateEstimate {
            vertical_speed_fpm: rate,
            observed_vertical_speed_fpm: rate,
            touchdown_normal_velocity_fps: None,
            source: "xplane_precontact_vertical_velocity".into(),
            sample_count: 1,
        }
    }

    #[test]
    fn buffered_contact_uses_capture_interval_for_bounce_classification() {
        for interval in [5, BOUNCE_WINDOW_SECS + 1] {
            let (mut tracker, _, mut sample) = external_touchdown(Some(&external_rate(-300.0)));
            let start = base_time(0);
            tracker.last_touchdown_at = Some(start);
            let clock = std::time::Instant::now();
            sample.on_ground = false;
            sample.radio_altitude = 3.0;
            sample.timestamp = (start + Duration::seconds(1)).timestamp_millis() as u64;
            tracker.update_with_landing_measurement_at(&sample, None, start + Duration::seconds(1), clock);
            sample.on_ground = true;
            sample.radio_altitude = 0.0;
            let contact = start + Duration::seconds(interval);
            sample.timestamp = contact.timestamp_millis() as u64;
            let events = tracker.update_with_landing_measurement_at(
                &sample, Some(&external_rate(-300.0)), contact,
                clock + std::time::Duration::from_secs(interval as u64 - 1),
            );
            assert_eq!(has_event(&events, EventKind::Bounce), interval <= BOUNCE_WINDOW_SECS);
            assert!(events.iter().all(|event| event.timestamp == contact));
        }
    }

    #[test]
    fn external_touchdown_reuses_existing_event_and_hard_landing_threshold() {
        let (tracker, events, _) = external_touchdown(Some(&external_rate(-500.0)));
        assert!(has_event(&events, EventKind::HardLanding));
        assert_eq!(tracker.flight.landing_vs, Some(-500.0));
        match &first_event(&events, EventKind::Touchdown).payload {
            EventPayload::Touchdown { landing_rate_estimate, vertical_speed_fpm, .. } => {
                assert_eq!(*vertical_speed_fpm, -500.0);
                assert_eq!(landing_rate_estimate.source, "xplane_precontact_vertical_velocity");
                assert_eq!(landing_rate_estimate.touchdown_normal_velocity_fps, None);
            }
            _ => unreachable!(),
        }
        assert!(tracker.pending_touchdown_rate.is_none());
    }

    #[test]
    fn unavailable_external_rate_is_not_a_zero_rate_or_a_quality_event() {
        let mut pending = external_rate(-600.0);
        pending.source = "pending_external_touchdown_measurement".into();
        for rate in [None, Some(external_rate(f64::NAN)), Some(external_rate(200.0)), Some(pending)] {
            let (tracker, events, _) = external_touchdown(rate.as_ref());
            assert!(has_event(&events, EventKind::Touchdown));
            assert!(!has_event(&events, EventKind::HardLanding));
            assert!(!has_event(&events, EventKind::TooLightLanding));
            assert_eq!(tracker.flight.landing_vs, None);
            assert!(tracker.pending_touchdown_rate.is_none());
        }
    }

    #[test]
    fn equal_external_bounce_rate_is_ready_and_does_not_replace_primary_landing() {
        let (mut tracker, _, mut sample) = external_touchdown(Some(&external_rate(-300.0)));
        sample.on_ground = false; sample.radio_altitude = 3.0; sample.timestamp = 40;
        tracker.update_with_landing_measurement(&sample, None);
        sample.on_ground = true; sample.radio_altitude = 0.0; sample.timestamp = 60;
        let events = tracker.update_with_landing_measurement(&sample, Some(&external_rate(-300.0)));
        assert!(has_event(&events, EventKind::Bounce));
        assert_eq!(tracker.flight.landing_vs, Some(-300.0));
        match &first_event(&events, EventKind::Bounce).payload {
            EventPayload::Bounce { landing_rate_estimate, .. } => assert_eq!(landing_rate_estimate.sample_count, 1),
            _ => unreachable!(),
        }
        assert!(tracker.pending_touchdown_rate.is_none());
    }

    #[test]
    fn touchdown_rate_uses_simconnect_touchdown_normal_velocity() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);

        let mut final_airborne = base_data(0);
        final_airborne.on_ground = false;
        final_airborne.altitude = 3_000.0;
        final_airborne.radio_altitude = 60.0;
        final_airborne.ground_speed = 130.0;
        final_airborne.indicated_airspeed = 130.0;
        final_airborne.vertical_speed = -900.0;
        final_airborne.flaps_index = Some(3);
        final_airborne.gear_down = true;
        tracker.update(&final_airborne);

        let mut touchdown = final_airborne;
        touchdown.timestamp = 1_000;
        touchdown.on_ground = true;
        touchdown.radio_altitude = 0.0;
        touchdown.vertical_speed = -32.0;
        touchdown.touchdown_normal_velocity_fps = Some(4.2);
        let events = tracker.update(&touchdown);

        match &first_event(&events, EventKind::Touchdown).payload {
            EventPayload::Touchdown {
                vertical_speed_fpm,
                observed_vertical_speed_fpm,
                landing_rate_estimate,
                ..
            } => {
                assert_eq!(*vertical_speed_fpm, -252.0);
                assert_eq!(*observed_vertical_speed_fpm, -252.0);
                assert_eq!(landing_rate_estimate.observed_vertical_speed_fpm, -252.0);
                assert_eq!(
                    landing_rate_estimate.source,
                    "simconnect_touchdown_normal_velocity"
                );
                assert_eq!(landing_rate_estimate.sample_count, 1);
                assert_eq!(
                    landing_rate_estimate.touchdown_normal_velocity_fps,
                    Some(4.2)
                );
            }
            _ => unreachable!(),
        }
        assert_eq!(tracker.flight.landing_vs, Some(-252.0));
    }

    #[test]
    fn touchdown_rate_waits_for_last_touchdown_simvar_to_refresh() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);

        let mut approach = base_data(0);
        approach.on_ground = false;
        approach.radio_altitude = 18.0;
        approach.altitude = 3_000.0;
        approach.ground_speed = 133.0;
        approach.indicated_airspeed = 130.0;
        approach.vertical_speed = -197.0;
        approach.flaps_index = Some(3);
        approach.gear_down = true;
        approach.touchdown_normal_velocity_fps = Some(0.0);
        tracker.update(&approach);

        let mut touchdown = approach.clone();
        touchdown.timestamp = 1_000;
        touchdown.on_ground = true;
        let touchdown_events = tracker.update(&touchdown);
        let touchdown_id = first_event(&touchdown_events, EventKind::Touchdown).id;
        assert_eq!(tracker.flight.landing_vs, None);
        assert!(!has_event(&touchdown_events, EventKind::TooLightLanding));

        let mut refreshed = touchdown;
        refreshed.timestamp = 2_000;
        refreshed.touchdown_normal_velocity_fps = Some(3.622_597_694_396_97);
        tracker.update(&refreshed);

        let updates = tracker.drain_event_updates();
        let update = updates
            .iter()
            .find(|update| update.event_id == touchdown_id)
            .expect("touchdown event should be updated");
        let updated_event = update.event.as_ref().expect("updated event payload");
        match &updated_event.payload {
            EventPayload::Touchdown {
                vertical_speed_fpm,
                landing_rate_estimate,
                ..
            } => {
                assert!((*vertical_speed_fpm + 217.355_861_663_818_2).abs() < 0.001);
                assert_eq!(
                    landing_rate_estimate.source,
                    "simconnect_touchdown_normal_velocity"
                );
            }
            _ => unreachable!(),
        }
        assert!(
            (tracker.flight.landing_vs.expect("landing rate") + 217.355_861_663_818_2).abs()
                < 0.001
        );
    }

    #[test]
    fn bounce_does_not_replace_primary_touchdown_rate() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);

        let mut approach = base_data(0);
        approach.on_ground = false;
        approach.radio_altitude = 30.0;
        approach.altitude = 3_000.0;
        approach.ground_speed = 130.0;
        approach.indicated_airspeed = 130.0;
        approach.vertical_speed = -300.0;
        approach.flaps_index = Some(3);
        approach.gear_down = true;
        tracker.update(&approach);

        let mut touchdown = approach.clone();
        touchdown.timestamp = 1_000;
        touchdown.on_ground = true;
        touchdown.radio_altitude = 0.0;
        touchdown.touchdown_normal_velocity_fps = Some(5.0);
        assert!(has_event(&tracker.update(&touchdown), EventKind::Touchdown));
        assert_eq!(tracker.flight.landing_vs, Some(-300.0));

        let mut airborne = touchdown.clone();
        airborne.timestamp = 2_000;
        airborne.on_ground = false;
        airborne.radio_altitude = 6.0;
        tracker.update(&airborne);

        let mut bounce = airborne;
        bounce.timestamp = 3_000;
        bounce.on_ground = true;
        bounce.radio_altitude = 0.0;
        bounce.touchdown_normal_velocity_fps = Some(15.0);
        assert!(has_event(&tracker.update(&bounce), EventKind::Bounce));
        assert_eq!(tracker.flight.landing_vs, Some(-300.0));
    }

    #[test]
    fn final_approach_callouts_do_not_refire_during_bounce() {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);

        let mut approach = base_data(0);
        approach.on_ground = false;
        approach.radio_altitude = 20.0;
        approach.altitude = 3_000.0;
        approach.ground_speed = 130.0;
        approach.indicated_airspeed = 130.0;
        approach.vertical_speed = -450.0;
        approach.flaps_index = Some(5);
        approach.gear_down = true;
        let approach_events = tracker.update(&approach);
        assert!(has_event(&approach_events, EventKind::FinalApproach));

        let mut touchdown = approach.clone();
        touchdown.timestamp = 1_000;
        touchdown.on_ground = true;
        touchdown.radio_altitude = 0.0;
        touchdown.ground_speed = 128.0;
        touchdown.vertical_speed = -250.0;
        let touchdown_events = tracker.update(&touchdown);
        assert!(has_event(&touchdown_events, EventKind::Touchdown));
        assert_eq!(event_count(&touchdown_events, EventKind::FinalApproach), 0);

        let mut bounce_airborne = touchdown;
        bounce_airborne.timestamp = 2_000;
        bounce_airborne.on_ground = false;
        bounce_airborne.radio_altitude = 9.0;
        bounce_airborne.ground_speed = 124.0;
        bounce_airborne.vertical_speed = -117.0;
        let bounce_airborne_events = tracker.update(&bounce_airborne);
        assert_eq!(
            event_count(&bounce_airborne_events, EventKind::FinalApproach),
            0
        );
    }

    #[test]
    fn touchdown_configuration_attitude_and_speed_edges() {
        assert!(!has_event(
            &touchdown_events(-250.0, |data| data.indicated_airspeed =
                APPROACH_HIGH_SPEED_KTS),
            EventKind::ApproachHighSpeed
        ));
        assert!(has_event(
            &touchdown_events(-250.0, |data| {
                data.indicated_airspeed = APPROACH_HIGH_SPEED_KTS + 0.1
            }),
            EventKind::ApproachHighSpeed
        ));

        assert!(has_event(
            &touchdown_events(-250.0, |data| data.gear_down = false),
            EventKind::LandingGearNotDown
        ));
        assert!(!has_event(
            &touchdown_events(-250.0, |data| data.gear_down = true),
            EventKind::LandingGearNotDown
        ));

        assert!(has_event(
            &touchdown_events(-250.0, |data| data.flaps_index = Some(0)),
            EventKind::LandingFlapsAbnormal
        ));
        assert!(!has_event(
            &touchdown_events(-250.0, |data| data.flaps_index = Some(1)),
            EventKind::LandingFlapsAbnormal
        ));

        assert!(!has_event(
            &touchdown_events(-250.0, |data| {
                data.pitch_angle = TOUCHDOWN_PITCH_HIGH_DEGREES;
                data.bank_angle = TOUCHDOWN_BANK_LIMIT_DEGREES;
            }),
            EventKind::TouchdownAttitudeAbnormal
        ));
        assert!(has_event(
            &touchdown_events(-250.0, |data| data.pitch_angle =
                TOUCHDOWN_PITCH_HIGH_DEGREES + 0.1),
            EventKind::TouchdownAttitudeAbnormal
        ));
        assert!(has_event(
            &touchdown_events(-250.0, |data| data.pitch_angle =
                TOUCHDOWN_PITCH_LOW_DEGREES - 0.1),
            EventKind::TouchdownAttitudeAbnormal
        ));
        assert!(has_event(
            &touchdown_events(-250.0, |data| data.bank_angle =
                TOUCHDOWN_BANK_LIMIT_DEGREES + 0.1),
            EventKind::TouchdownAttitudeAbnormal
        ));
    }

    fn advance_to_taxiing_out(tracker: &mut FlightTracker) {
        let mut pushback = base_data(0);
        pushback.on_ground = true;
        pushback.ground_speed = 1.0;
        pushback.engines_running = 0;
        pushback.engine_n1 = [0.0; 4];
        tracker.update(&pushback);

        let mut taxi = pushback;
        taxi.timestamp = 1_000;
        taxi.ground_speed = 11.0;
        taxi.engines_running = 1;
        taxi.engine_n1 = [20.0, 0.0, 0.0, 0.0];
        tracker.update(&taxi);
    }

    #[test]
    fn takeoff_recontact_and_runway_excursion_monitoring_points_emit() {
        let mut tracker = FlightTracker::new(
            "CCA001".into(),
            "ZBAA".into(),
            "ZSPD".into(),
            "A320".into(),
            NetworkType::Offline,
            None,
            None,
            35_000.0,
        );
        advance_to_taxiing_out(&mut tracker);

        let mut takeoff = base_data(2_000);
        takeoff.on_ground = true;
        takeoff.ground_speed = 60.0;
        takeoff.indicated_airspeed = 60.0;
        takeoff.flaps_index = Some(1);
        takeoff.engines_running = 2;
        takeoff.engine_n1 = [70.0, 70.0, 0.0, 0.0];
        takeoff.surface_info_valid = true;
        takeoff.on_any_runway = true;
        tracker.update(&takeoff);

        let mut liftoff = takeoff.clone();
        liftoff.timestamp = 3_000;
        liftoff.on_ground = false;
        liftoff.radio_altitude = 50.0;
        liftoff.vertical_speed = 1_200.0;
        assert!(has_event(&tracker.update(&liftoff), EventKind::Liftoff));

        let mut recontact = liftoff;
        recontact.timestamp = 4_000;
        recontact.on_ground = true;
        recontact.radio_altitude = 0.0;
        recontact.vertical_speed = -200.0;
        assert!(has_event(
            &tracker.update(&recontact),
            EventKind::TakeoffRecontact
        ));

        let mut tracker = tracker_after_touchdown();
        tracker.flight.phase = FlightPhase::TaxiingIn;
        let mut excursion = base_data(0);
        excursion.on_ground = true;
        excursion.ground_speed = RUNWAY_EXCURSION_GS_KTS + 0.1;
        excursion.surface_info_valid = true;
        excursion.on_any_runway = false;
        assert!(has_event(
            &monitor_events(&mut tracker, &excursion, 0),
            EventKind::RunwayExcursion
        ));
    }

    #[test]
    fn taxi_in_overspeed_starts_after_landing_roll_slows() {
        assert!(!has_event(
            &touchdown_events(-250.0, |data| {
                data.ground_speed = TAXI_OVERSPEED_KTS + 50.0;
            }),
            EventKind::TaxiOverspeed
        ));

        let mut tracker = tracker_after_touchdown();
        tracker.flight.phase = FlightPhase::TaxiingIn;

        let mut rollout = base_data(2_000);
        rollout.on_ground = true;
        rollout.ground_speed = TAXI_OVERSPEED_KTS + 50.0;
        assert!(!has_event(
            &monitor_events(&mut tracker, &rollout, 2),
            EventKind::TaxiOverspeed
        ));

        rollout.ground_speed = TAXI_OVERSPEED_KTS;
        assert!(!has_event(
            &monitor_events(&mut tracker, &rollout, 3),
            EventKind::TaxiOverspeed
        ));

        rollout.ground_speed = TAXI_OVERSPEED_KTS + 0.1;
        assert!(!has_event(
            &monitor_events(&mut tracker, &rollout, 4),
            EventKind::TaxiOverspeed
        ));
        assert!(has_event(
            &monitor_events(&mut tracker, &rollout, 4 + TAXI_OVERSPEED_DURATION_SECS),
            EventKind::TaxiOverspeed
        ));
    }

    fn tracker_after_touchdown() -> FlightTracker {
        let mut tracker = tracker_in_phase(FlightPhase::Cruising);
        tracker.phase_detector.force_cruising(35_000.0);

        let mut approach = base_data(0);
        approach.altitude = 3_000.0;
        approach.radio_altitude = 50.0;
        approach.ground_speed = 120.0;
        approach.indicated_airspeed = 130.0;
        approach.vertical_speed = -250.0;
        approach.flaps_index = Some(3);
        approach.on_ground = false;
        tracker.update(&approach);

        let mut touchdown = approach.clone();
        touchdown.timestamp = 1_000;
        touchdown.radio_altitude = 0.0;
        touchdown.on_ground = true;
        tracker.update(&touchdown);
        tracker
    }

    #[test]
    fn reverse_low_speed_boundary_requires_touchdown_and_less_than_30_kts() {
        let mut before_touchdown = tracker_in_phase(FlightPhase::TaxiingIn);
        let mut roll = base_data(0);
        roll.on_ground = true;
        roll.ground_speed = REVERSE_STOWED_LOW_SPEED_KTS - 0.1;
        roll.reverse_nozzle_percent = [20.0, 20.0, 0.0, 0.0];
        assert!(!has_event(
            &before_touchdown.update(&roll),
            EventKind::ReverseNotStowedLowSpeed
        ));

        let mut tracker = tracker_after_touchdown();
        let mut exact = roll.clone();
        exact.timestamp = 2_000;
        exact.ground_speed = REVERSE_STOWED_LOW_SPEED_KTS;
        assert!(!has_event(
            &tracker.update(&exact),
            EventKind::ReverseNotStowedLowSpeed
        ));

        let mut below = exact;
        below.timestamp = 3_000;
        below.ground_speed = REVERSE_STOWED_LOW_SPEED_KTS - 0.1;
        assert!(has_event(
            &tracker.update(&below),
            EventKind::ReverseNotStowedLowSpeed
        ));
    }

    #[test]
    fn abnormal_operation_boundaries_cover_slew_sim_rate_fuel_and_crash() {
        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        let mut data = base_data(0);
        tracker.update(&data);

        data.timestamp = 1_000;
        data.is_slew_active = Some(true);
        assert!(has_event(&tracker.update(&data), EventKind::SlewMode));

        data.timestamp = 2_000;
        assert!(!has_event(&tracker.update(&data), EventKind::SlewMode));

        data.timestamp = 3_000;
        data.is_slew_active = Some(false);
        assert!(has_event(&tracker.update(&data), EventKind::SlewMode));

        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        let mut data = base_data(0);
        tracker.update(&data);
        data.timestamp = 1_000;
        data.sim_rate = 1.005;
        assert!(!has_event(&tracker.update(&data), EventKind::SimRateChange));
        data.timestamp = 2_000;
        data.sim_rate = 1.02;
        assert!(has_event(&tracker.update(&data), EventKind::SimRateChange));

        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        let mut data = base_data(0);
        data.fuel_on_board = 10_000.0;
        tracker.update(&data);
        data.timestamp = 1_000;
        data.fuel_on_board = 10_050.0;
        assert!(!has_event(
            &tracker.update(&data),
            EventKind::MidAirRefueling
        ));

        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        let mut data = base_data(0);
        data.fuel_on_board = 10_000.0;
        tracker.update(&data);
        data.timestamp = 1_000;
        data.fuel_on_board = 10_050.1;
        assert!(has_event(
            &tracker.update(&data),
            EventKind::MidAirRefueling
        ));

        let mut tracker = tracker_in_phase(FlightPhase::Climbing);
        let crash = tracker.handle_crash();
        assert_eq!(crash.kind, EventKind::Crash);
        assert!(tracker
            .flight
            .events
            .iter()
            .any(|event| event.kind == EventKind::Crash));
    }
}

fn optional_flaps(index: Option<i32>) -> String {
    index.map(|n| n.to_string()).unwrap_or_else(|| "unknown".into())
}

fn light_description(value: Option<bool>) -> &'static str {
    match value { Some(true) => "on", Some(false) => "off", None => "unknown" }
}
