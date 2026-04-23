use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::models::{
    aircraft_data::AircraftData,
    flight::{Flight, NetworkType},
    flight_event::{EventKind, EventPayload, FlightEvent},
    flight_phase::FlightPhase,
    position_report::PositionReport,
};

use super::phase_detector::PhaseDetector;

const POSITION_REPORT_INTERVAL_SECS: i64 = 10;
const ENGINE_RUNNING_THRESHOLD: f64 = 10.0;
const BOUNCE_WINDOW_SECS: i64 = 10;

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
    prev_gear_down: Option<bool>,
    prev_flaps_index: Option<i32>,
    prev_slew_active: Option<bool>,

    // Landing roll tracking
    touchdown_lat: Option<f64>,
    touchdown_lon: Option<f64>,
    last_touchdown_at: Option<DateTime<Utc>>,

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
            prev_gear_down: None,
            prev_flaps_index: None,
            prev_slew_active: None,
            touchdown_lat: None,
            touchdown_lon: None,
            last_touchdown_at: None,
            final_approach_fired: 0,
        }
    }

    fn event(kind: EventKind, description: impl Into<String>, payload: EventPayload) -> FlightEvent {
        FlightEvent::new(kind, description, Utc::now(), payload)
    }

    pub fn update(&mut self, data: &AircraftData) -> Vec<FlightEvent> {
        let now = Utc::now();
        let mut events = Vec::new();
        let mut pending_phase_change: Option<(FlightPhase, FlightPhase)> = None;

        // ── Phase detection ──────────────────────────────────────────────────
        if let Some(old_phase) = self.phase_detector.update(data) {
            let new_phase = self.phase_detector.current_phase();
            self.flight.phase = new_phase;

            match new_phase {
                FlightPhase::TaxiingOut => {
                    if self.flight.actual_off.is_none() {
                        self.flight.actual_off = Some(now);
                    }
                }
                FlightPhase::TaxiingIn => {
                    self.flight.actual_on = Some(now);

                    let landing_distance_m = match (self.touchdown_lat, self.touchdown_lon) {
                        (Some(td_lat), Some(td_lon)) =>
                            haversine_m(td_lat, td_lon, data.latitude, data.longitude),
                        _ => 0.0,
                    };
                    let fuel = data.fuel_on_board;
                    events.push(Self::event(
                        EventKind::Landed,
                        format!(
                            "Landed. Fuel remaining: {:.0} lbs. Landing roll: {:.0} m.",
                            fuel, landing_distance_m
                        ),
                        EventPayload::Landed { fuel_remaining_lbs: fuel, landing_distance_m },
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
        if self.prev_on_ground == Some(true) && !data.on_ground && self.flight.phase == FlightPhase::TakingOff {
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
            self.flight.landing_vs = Some(data.vertical_speed);
            self.flight.landing_g = Some(data.g_force);

            let seconds_since_last_touchdown = self
                .last_touchdown_at
                .map(|ts| (now - ts).num_seconds());
            let is_bounce = seconds_since_last_touchdown
                .map(|secs| secs >= 0 && secs <= BOUNCE_WINDOW_SECS)
                .unwrap_or(false);

            if is_bounce {
                let secs = seconds_since_last_touchdown.unwrap_or(0);
                events.push(Self::event(
                    EventKind::Bounce,
                    format!(
                        "Bounce detected: {:.0} fpm, {:.2} G, {:.0} kts GS ({}s after touchdown).",
                        data.vertical_speed, data.g_force, data.ground_speed, secs
                    ),
                    EventPayload::Bounce {
                        vertical_speed_fpm: data.vertical_speed,
                        g_force: data.g_force,
                        pitch_degrees: data.pitch_angle,
                        flaps_index: data.flaps_index,
                        ground_speed_kts: data.ground_speed,
                        seconds_since_touchdown: secs,
                    },
                ));
            } else {
                events.push(Self::event(
                    EventKind::Touchdown,
                    format!(
                        "Touchdown: {:.0} fpm, {:.2} G, pitch {:.1}°, flaps {}, {:.0} kts GS.",
                        data.vertical_speed, data.g_force, data.pitch_angle,
                        data.flaps_index, data.ground_speed
                    ),
                    EventPayload::Touchdown {
                        vertical_speed_fpm: data.vertical_speed,
                        g_force: data.g_force,
                        pitch_degrees: data.pitch_angle,
                        flaps_index: data.flaps_index,
                        ground_speed_kts: data.ground_speed,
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
                        EventPayload::EngineStart { engine_index: eng, n1_percent: n1 },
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
                events.push(Self::event(EventKind::LandingLightsOn, "Landing lights turned on.", EventPayload::LandingLightsOn));
            } else if prev && !data.landing_lights {
                events.push(Self::event(EventKind::LandingLightsOff, "Landing lights turned off.", EventPayload::LandingLightsOff));
            }
        }
        self.prev_landing_lights = Some(data.landing_lights);

        // ── Strobe lights ────────────────────────────────────────────────────
        if let Some(prev) = self.prev_strobe_lights {
            if !prev && data.strobe_lights {
                events.push(Self::event(EventKind::StrobeOn, "Strobe lights turned on.", EventPayload::StrobeOn));
            } else if prev && !data.strobe_lights {
                events.push(Self::event(EventKind::StrobeOff, "Strobe lights turned off.", EventPayload::StrobeOff));
            }
        }
        self.prev_strobe_lights = Some(data.strobe_lights);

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

        if should_report {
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

fn phase_change_description(from: FlightPhase, to: FlightPhase) -> String {
    match to {
        FlightPhase::PushingBack  => "Aircraft began pushback from stand.".into(),
        FlightPhase::TaxiingOut   => "Engines running; taxiing out to runway.".into(),
        FlightPhase::TakingOff    => "Takeoff roll commenced.".into(),
        FlightPhase::Climbing     => "Aircraft airborne; climbing.".into(),
        FlightPhase::Cruising     => "Aircraft reached cruise altitude and levelled off.".into(),
        FlightPhase::Descending   => "Aircraft departed cruise altitude; descending.".into(),
        FlightPhase::Approaching  => "Aircraft below 10,000 ft; on approach.".into(),
        FlightPhase::TaxiingIn    => "Aircraft landed; vacating runway.".into(),
        FlightPhase::Arriving     => "Engines shut down; aircraft on stand.".into(),
        FlightPhase::Preflight    => format!("Reverted to preflight from {:?}.", from),
    }
}
