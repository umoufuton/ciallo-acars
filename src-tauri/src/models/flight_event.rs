use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::models::flight_phase::FlightPhase;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EventKind {
    PhaseChange,
    EngineStart,
    EngineShutdown,
    ExcessiveBankAngle,
    ExcessivePitchAngle,
    Touchdown,
    Liftoff,
    Bounce,
    Landed,
    FinalApproach,
    GoAround,
    SlewMode,
    MidAirRefueling,
    Pause,
    Unpause,
    SimRateChange,
    Crash,
    LandingLightsOn,
    LandingLightsOff,
    StrobeOn,
    StrobeOff,
    BeaconOn,
    BeaconOff,
    GearDown,
    GearUp,
    FlapsChanged,
    SpoilersArmed,
    SpoilersDisarmed,
    SpoilersDeployed,
    SpoilersRetracted,
    ReverseDeployed,
    ReverseStowed,
    PlannedCruiseAltitudeChanged,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlightEvent {
    pub kind: EventKind,
    pub description: String,
    pub timestamp: DateTime<Utc>,
    pub payload: EventPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LandingTelemetrySample {
    pub timestamp_ms: u64,
    pub on_ground: bool,
    pub latitude: f64,
    pub longitude: f64,
    pub altitude_ft: f64,
    pub radio_altitude_ft: f64,
    pub indicated_airspeed_kts: f64,
    pub ground_speed_kts: f64,
    pub vertical_speed_fpm: f64,
    pub g_force: f64,
    pub pitch_degrees: f64,
    pub bank_degrees: f64,
    pub heading_degrees: f64,
    pub flaps_index: i32,
    pub gear_down: bool,
    #[serde(default)]
    pub engine_n1_percent: [f64; 4],
    pub spoilers_armed: bool,
    pub spoilers_handle_position: f64,
    pub reverse_nozzle_percent: [f64; 4],
    pub sim_rate: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LandingRateEstimate {
    pub vertical_speed_fpm: f64,
    pub observed_vertical_speed_fpm: f64,
    pub source: String,
    pub sample_count: usize,
}

impl FlightEvent {
    pub fn new(
        kind: EventKind,
        description: impl Into<String>,
        timestamp: DateTime<Utc>,
        payload: EventPayload,
    ) -> Self {
        Self {
            kind,
            description: description.into(),
            timestamp,
            payload,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EventPayload {
    PhaseChange {
        from: FlightPhase,
        to: FlightPhase,
    },
    EngineStart {
        engine_index: u8,
        n1_percent: f64,
    },
    EngineShutdown {
        engine_index: u8,
    },
    ExcessiveBankAngle {
        bank_degrees: f64,
    },
    ExcessivePitchAngle {
        pitch_degrees: f64,
    },
    Touchdown {
        vertical_speed_fpm: f64,
        observed_vertical_speed_fpm: f64,
        g_force: f64,
        pitch_degrees: f64,
        bank_degrees: f64,
        flaps_index: i32,
        ground_speed_kts: f64,
        indicated_airspeed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        heading_degrees: f64,
        gear_down: bool,
        sim_rate: f64,
        landing_rate_estimate: LandingRateEstimate,
        landing_telemetry: Vec<LandingTelemetrySample>,
    },
    Liftoff {
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        vertical_speed_fpm: f64,
        flaps_index: i32,
        gear_down: bool,
    },
    Bounce {
        vertical_speed_fpm: f64,
        observed_vertical_speed_fpm: f64,
        g_force: f64,
        pitch_degrees: f64,
        bank_degrees: f64,
        flaps_index: i32,
        ground_speed_kts: f64,
        indicated_airspeed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        heading_degrees: f64,
        gear_down: bool,
        sim_rate: f64,
        seconds_since_touchdown: i64,
        landing_rate_estimate: LandingRateEstimate,
        landing_telemetry: Vec<LandingTelemetrySample>,
    },
    Landed {
        fuel_remaining_lbs: f64,
        landing_distance_m: f64,
        #[serde(default)]
        landing_telemetry: Vec<LandingTelemetrySample>,
    },
    FinalApproach {
        radio_altitude_ft: f64,
        ground_speed_kts: f64,
        vertical_speed_fpm: f64,
        pitch_degrees: f64,
        bank_degrees: f64,
        flaps_index: i32,
        gear_down: bool,
    },
    GoAround {
        radio_altitude_ft: f64,
        lowest_radio_altitude_ft: f64,
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        vertical_speed_fpm: f64,
        flaps_index: i32,
        gear_down: bool,
    },
    SlewMode {
        active: bool,
    },
    MidAirRefueling {
        fuel_added_lbs: f64,
        fuel_total_lbs: f64,
    },
    Pause,
    Unpause {
        duration_secs: f64,
    },
    SimRateChange {
        rate: f64,
    },
    Crash,
    LandingLightsOn,
    LandingLightsOff,
    StrobeOn,
    StrobeOff,
    BeaconOn,
    BeaconOff,
    GearDown {
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
    },
    GearUp {
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
    },
    FlapsChanged {
        flaps_index: i32,
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
    },
    SpoilersArmed,
    SpoilersDisarmed,
    SpoilersDeployed {
        handle_position: f64,
        left_position: f64,
        right_position: f64,
        ground_speed_kts: f64,
        radio_altitude_ft: f64,
    },
    SpoilersRetracted {
        handle_position: f64,
        left_position: f64,
        right_position: f64,
        ground_speed_kts: f64,
        radio_altitude_ft: f64,
    },
    ReverseDeployed {
        max_reverse_percent: f64,
        ground_speed_kts: f64,
        radio_altitude_ft: f64,
    },
    ReverseStowed {
        max_reverse_percent: f64,
        ground_speed_kts: f64,
        radio_altitude_ft: f64,
    },
    PlannedCruiseAltitudeChanged {
        previous_planned_cruise_altitude: f64,
        planned_cruise_altitude: f64,
    },
}
