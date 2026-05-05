use chrono::{DateTime, Utc};
use std::collections::VecDeque;
use uuid::Uuid;

use crate::models::{
    aircraft_data::AircraftData,
    flight::{Flight, NetworkType},
    flight_event::{
        EventKind, EventPayload, FlightEvent, LandingRateEstimate, LandingTelemetrySample,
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
const PAUSE_STATE_FLAG_PAUSE: u32 = 1;
const PAUSE_STATE_FLAG_ACTIVE_PAUSE: u32 = 4;
const PAUSE_STATE_FLAG_SIM_PAUSE: u32 = 8;
const MIN_LOGGED_PAUSE_DURATION_SECS: f64 = 5.0;
const LANDING_TELEMETRY_RA_THRESHOLD_FT: f64 = 500.0;
const LANDING_TELEMETRY_MAX_SAMPLES: usize = 1_500;
const LANDING_RATE_WINDOW_START_MS: u64 = 900;
const LANDING_RATE_WINDOW_END_MS: u64 = 100;
const LANDING_RATE_FALLBACK_SAMPLES: usize = 7;

// Radio altitudes at which a FinalApproach callout is recorded (ft, descending order)
const FINAL_APPROACH_CALLOUTS: &[u32] = &[1500, 1000, 500, 300, 200, 100, 50, 40, 30, 20, 10];

pub struct FlightTracker {
    pub flight: Flight,
    pub eta: Option<DateTime<Utc>>,
    phase_detector: PhaseDetector,

    last_position_report: Option<DateTime<Utc>>,
    last_fuel: Option<f64>,

    // Previous-frame state for edge detection
    prev_on_ground: Option<bool>,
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
    prev_sim_rate: Option<f64>,
    prev_pause_flags: Option<u32>,
    paused_since: Option<DateTime<Utc>>,
    paused_flags: Option<u32>,

    // Landing roll tracking
    touchdown_lat: Option<f64>,
    touchdown_lon: Option<f64>,
    last_touchdown_at: Option<DateTime<Utc>>,
    landing_telemetry: VecDeque<LandingTelemetrySample>,

    // Final approach callout tracking: bitmask of which altitudes have fired
    // Index matches FINAL_APPROACH_CALLOUTS order
    final_approach_fired: u16,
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
            prev_on_ground: None,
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
            prev_sim_rate: None,
            prev_pause_flags: None,
            paused_since: None,
            paused_flags: None,
            touchdown_lat: None,
            touchdown_lon: None,
            last_touchdown_at: None,
            landing_telemetry: VecDeque::with_capacity(LANDING_TELEMETRY_MAX_SAMPLES),
            final_approach_fired: 0,
        }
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
        });
    }

    fn landing_telemetry_samples(&self) -> Vec<LandingTelemetrySample> {
        self.landing_telemetry.iter().cloned().collect()
    }

    fn estimate_landing_rate(&self, data: &AircraftData) -> LandingRateEstimate {
        let touchdown_ms = data.timestamp;
        let mut candidates = self
            .landing_telemetry
            .iter()
            .filter(|sample| {
                let age_ms = touchdown_ms.saturating_sub(sample.timestamp_ms);
                age_ms >= LANDING_RATE_WINDOW_END_MS
                    && age_ms <= LANDING_RATE_WINDOW_START_MS
                    && !sample.on_ground
                    && sample.radio_altitude_ft <= 80.0
                    && sample.ground_speed_kts >= 40.0
                    && sample.vertical_speed_fpm.is_finite()
            })
            .map(|sample| sample.vertical_speed_fpm)
            .collect::<Vec<_>>();

        let source = if candidates.is_empty() {
            candidates = self
                .landing_telemetry
                .iter()
                .rev()
                .filter(|sample| {
                    !sample.on_ground
                        && sample.radio_altitude_ft <= 120.0
                        && sample.ground_speed_kts >= 40.0
                        && sample.vertical_speed_fpm.is_finite()
                })
                .take(LANDING_RATE_FALLBACK_SAMPLES)
                .map(|sample| sample.vertical_speed_fpm)
                .collect();
            "fallback_airborne_median"
        } else {
            "pre_touchdown_median"
        };

        let sample_count = candidates.len();
        let vertical_speed_fpm = median_f64(candidates).unwrap_or(data.vertical_speed);

        LandingRateEstimate {
            vertical_speed_fpm,
            observed_vertical_speed_fpm: data.vertical_speed,
            source: source.to_string(),
            sample_count,
        }
    }

    pub fn update(&mut self, data: &AircraftData) -> Vec<FlightEvent> {
        let now = Utc::now();
        let mut events = Vec::new();
        let mut pending_phase_change: Option<(FlightPhase, FlightPhase)> = None;

        self.record_landing_telemetry(data);

        // ── Phase detection ──────────────────────────────────────────────────
        if let Some(old_phase) = self.phase_detector.update(data) {
            let new_phase = self.phase_detector.current_phase();
            self.flight.phase = new_phase;

            if matches!(
                old_phase,
                FlightPhase::Approaching | FlightPhase::Descending
            ) && new_phase == FlightPhase::Climbing
            {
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
                        data.flaps_index,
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
            events.push(Self::event(
                EventKind::Liftoff,
                format!(
                    "Liftoff: IAS {:.0} kts, GS {:.0} kts, ALT {:.0} ft, RA {:.0} ft, VS {:+.0} fpm, flaps {}, gear {}.",
                    data.indicated_airspeed,
                    data.ground_speed,
                    data.altitude,
                    data.radio_altitude,
                    data.vertical_speed,
                    data.flaps_index,
                    if data.gear_down { "down" } else { "up" },
                ),
                EventPayload::Liftoff {
                    indicated_airspeed_kts: data.indicated_airspeed,
                    ground_speed_kts: data.ground_speed,
                    altitude_ft: data.altitude,
                    radio_altitude_ft: data.radio_altitude,
                    vertical_speed_fpm: data.vertical_speed,
                    flaps_index: data.flaps_index,
                    gear_down: data.gear_down,
                },
            ));
        }

        if self.prev_on_ground == Some(false) && data.on_ground {
            self.touchdown_lat = Some(data.latitude);
            self.touchdown_lon = Some(data.longitude);
            let landing_rate_estimate = self.estimate_landing_rate(data);
            let landing_vertical_speed = landing_rate_estimate.vertical_speed_fpm;
            let landing_telemetry = self.landing_telemetry_samples();
            self.flight.landing_vs = Some(landing_vertical_speed);
            self.flight.landing_g = Some(data.g_force);

            let seconds_since_last_touchdown =
                self.last_touchdown_at.map(|ts| (now - ts).num_seconds());
            let is_bounce = seconds_since_last_touchdown
                .map(|secs| secs >= 0 && secs <= BOUNCE_WINDOW_SECS)
                .unwrap_or(false);

            if is_bounce {
                let secs = seconds_since_last_touchdown.unwrap_or(0);
                events.push(Self::event(
                    EventKind::Bounce,
                    format!(
                        "Bounce detected: {:.0} fpm, {:.2} G, {:.0} kts GS ({}s after touchdown).",
                        landing_vertical_speed, data.g_force, data.ground_speed, secs
                    ),
                    EventPayload::Bounce {
                        vertical_speed_fpm: landing_vertical_speed,
                        observed_vertical_speed_fpm: data.vertical_speed,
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
                        seconds_since_touchdown: secs,
                        landing_rate_estimate,
                        landing_telemetry,
                    },
                ));
            } else {
                events.push(Self::event(
                    EventKind::Touchdown,
                    format!(
                        "Touchdown: {:.0} fpm, {:.2} G, pitch {:.1}°, flaps {}, {:.0} kts GS.",
                        landing_vertical_speed,
                        data.g_force,
                        data.pitch_angle,
                        data.flaps_index,
                        data.ground_speed
                    ),
                    EventPayload::Touchdown {
                        vertical_speed_fpm: landing_vertical_speed,
                        observed_vertical_speed_fpm: data.vertical_speed,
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
                        landing_rate_estimate,
                        landing_telemetry,
                    },
                ));
            }

            self.last_touchdown_at = Some(now);
        }
        self.prev_on_ground = Some(data.on_ground);

        // ── Final approach callouts ───────────────────────────────────────────
        // Only fire when airborne AND in Approaching phase (not during climb-out).
        // Each altitude fires exactly once per approach; bitmask resets on touchdown.
        let in_approach = matches!(
            self.flight.phase,
            FlightPhase::Approaching | FlightPhase::Descending
        );
        if !data.on_ground && in_approach {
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
                            data.flaps_index,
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
        } else {
            // Reset callouts after landing so a go-around + second approach works
            self.final_approach_fired = 0;
        }

        // ── Slew mode ────────────────────────────────────────────────────────
        if let Some(prev) = self.prev_slew_active {
            if !prev && data.is_slew_active {
                events.push(Self::event(
                    EventKind::SlewMode,
                    "Slew mode activated.",
                    EventPayload::SlewMode { active: true },
                ));
            } else if prev && !data.is_slew_active {
                events.push(Self::event(
                    EventKind::SlewMode,
                    "Slew mode deactivated.",
                    EventPayload::SlewMode { active: false },
                ));
            }
        }
        self.prev_slew_active = Some(data.is_slew_active);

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
                } else if prev_n1 > ENGINE_RUNNING_THRESHOLD && n1 <= ENGINE_RUNNING_THRESHOLD {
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
        if let Some(prev) = self.prev_landing_lights {
            if !prev && data.landing_lights {
                events.push(Self::event(
                    EventKind::LandingLightsOn,
                    "Landing lights turned on.",
                    EventPayload::LandingLightsOn,
                ));
            } else if prev && !data.landing_lights {
                events.push(Self::event(
                    EventKind::LandingLightsOff,
                    "Landing lights turned off.",
                    EventPayload::LandingLightsOff,
                ));
            }
        }
        self.prev_landing_lights = Some(data.landing_lights);

        // ── Strobe lights ────────────────────────────────────────────────────
        if let Some(prev) = self.prev_strobe_lights {
            if !prev && data.strobe_lights {
                events.push(Self::event(
                    EventKind::StrobeOn,
                    "Strobe lights turned on.",
                    EventPayload::StrobeOn,
                ));
            } else if prev && !data.strobe_lights {
                events.push(Self::event(
                    EventKind::StrobeOff,
                    "Strobe lights turned off.",
                    EventPayload::StrobeOff,
                ));
            }
        }
        self.prev_strobe_lights = Some(data.strobe_lights);

        if let Some(prev) = self.prev_beacon_lights {
            if !prev && data.beacon_lights {
                events.push(Self::event(
                    EventKind::BeaconOn,
                    "Beacon light turned on.",
                    EventPayload::BeaconOn,
                ));
            } else if prev && !data.beacon_lights {
                events.push(Self::event(
                    EventKind::BeaconOff,
                    "Beacon light turned off.",
                    EventPayload::BeaconOff,
                ));
            }
        }
        self.prev_beacon_lights = Some(data.beacon_lights);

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
        if let Some(prev) = self.prev_flaps_index {
            if prev != data.flaps_index {
                events.push(Self::event(
                    EventKind::FlapsChanged,
                    format!(
                        "Flaps changed from {} to {}: IAS {:.0} kts, GS {:.0} kts, ALT {:.0} ft, RA {:.0} ft.",
                        prev, data.flaps_index, data.indicated_airspeed, data.ground_speed, data.altitude, data.radio_altitude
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
        self.prev_flaps_index = Some(data.flaps_index);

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

        let spoilers_deployed = data.spoilers_handle_position > SPOILERS_DEPLOYED_THRESHOLD
            || data.spoilers_left_position > SPOILERS_DEPLOYED_THRESHOLD
            || data.spoilers_right_position > SPOILERS_DEPLOYED_THRESHOLD;
        if let Some(prev) = self.prev_spoilers_deployed {
            if !prev && spoilers_deployed {
                events.push(Self::event(
                    EventKind::SpoilersDeployed,
                    format!(
                        "Spoilers deployed: handle {:.0}%, left {:.0}%, right {:.0}%, GS {:.0} kts, RA {:.0} ft.",
                        data.spoilers_handle_position,
                        data.spoilers_left_position,
                        data.spoilers_right_position,
                        data.ground_speed,
                        data.radio_altitude,
                    ),
                    EventPayload::SpoilersDeployed {
                        handle_position: data.spoilers_handle_position,
                        left_position: data.spoilers_left_position,
                        right_position: data.spoilers_right_position,
                        ground_speed_kts: data.ground_speed,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            } else if prev && !spoilers_deployed {
                events.push(Self::event(
                    EventKind::SpoilersRetracted,
                    format!(
                        "Spoilers retracted: handle {:.0}%, left {:.0}%, right {:.0}%, GS {:.0} kts, RA {:.0} ft.",
                        data.spoilers_handle_position,
                        data.spoilers_left_position,
                        data.spoilers_right_position,
                        data.ground_speed,
                        data.radio_altitude,
                    ),
                    EventPayload::SpoilersRetracted {
                        handle_position: data.spoilers_handle_position,
                        left_position: data.spoilers_left_position,
                        right_position: data.spoilers_right_position,
                        ground_speed_kts: data.ground_speed,
                        radio_altitude_ft: data.radio_altitude,
                    },
                ));
            }
        }
        self.prev_spoilers_deployed = Some(spoilers_deployed);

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
        if let Some(last) = self.last_fuel {
            let delta = data.fuel_on_board - last;
            if !data.on_ground && delta > 50.0 {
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
                indicated_airspeed: data.indicated_airspeed,
                ground_speed: data.ground_speed,
                vertical_speed: data.vertical_speed,
                heading: data.heading,
                fuel_on_board: data.fuel_on_board,
                on_ground: data.on_ground,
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
            self.paused_since = Some(Utc::now());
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
                ((Utc::now() - paused_since).num_milliseconds() as f64 / 1000.0).max(0.0);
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
            let unpause_event = Self::event(
                EventKind::Unpause,
                format!(
                    "Simulation resumed after {:.1} seconds paused.",
                    duration_secs
                ),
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
        let event = Self::event(
            EventKind::Crash,
            "Aircraft crash detected.",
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

fn median_f64(mut values: Vec<f64>) -> Option<f64> {
    values.retain(|value| value.is_finite());
    if values.is_empty() {
        return None;
    }

    values.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = values.len() / 2;
    if values.len() % 2 == 0 {
        Some((values[mid - 1] + values[mid]) / 2.0)
    } else {
        Some(values[mid])
    }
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
