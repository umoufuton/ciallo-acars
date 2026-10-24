use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::models::flight_phase::FlightPhase;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum EventKind {
    PhaseChange,
    EngineStart,
    EngineShutdown,
    ExcessiveBankAngle,
    ExcessivePitchAngle,
    TaxiOverspeed,
    LowAltitudeSpeedExceeded,
    LightsBelow10000,
    VerticalSpeedExceeded,
    Overspeed,
    StallWarning,
    GForceExceeded,
    FlapOverspeed,
    GearOverspeed,
    RunwayExcursion,
    TakeoffRecontact,
    UnstableApproach,
    LowAltitudeHighDescentRate,
    LowAltitudeHighBankAngle,
    ApproachHighSpeed,
    LandingGearNotDown,
    LandingFlapsAbnormal,
    HardLanding,
    TooLightLanding,
    TouchdownAttitudeAbnormal,
    Touchdown,
    Liftoff,
    Bounce,
    Landed,
    FinalApproach,
    GoAround,
    Diverted,
    SlewMode,
    MidAirRefueling,
    Pause,
    Unpause,
    SimRateChange,
    Crash,
    PushbackBeaconLight,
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
    ReverseNotStowedLowSpeed,
    PlannedCruiseAltitudeChanged,
}
impl EventKind {
    pub const ALL: &'static [Self] = &[
        Self::PhaseChange,
        Self::EngineStart,
        Self::EngineShutdown,
        Self::ExcessiveBankAngle,
        Self::ExcessivePitchAngle,
        Self::TaxiOverspeed,
        Self::LowAltitudeSpeedExceeded,
        Self::LightsBelow10000,
        Self::VerticalSpeedExceeded,
        Self::Overspeed,
        Self::StallWarning,
        Self::GForceExceeded,
        Self::FlapOverspeed,
        Self::GearOverspeed,
        Self::RunwayExcursion,
        Self::TakeoffRecontact,
        Self::UnstableApproach,
        Self::LowAltitudeHighDescentRate,
        Self::LowAltitudeHighBankAngle,
        Self::ApproachHighSpeed,
        Self::LandingGearNotDown,
        Self::LandingFlapsAbnormal,
        Self::HardLanding,
        Self::TooLightLanding,
        Self::TouchdownAttitudeAbnormal,
        Self::Touchdown,
        Self::Liftoff,
        Self::Bounce,
        Self::Landed,
        Self::FinalApproach,
        Self::GoAround,
        Self::Diverted,
        Self::SlewMode,
        Self::MidAirRefueling,
        Self::Pause,
        Self::Unpause,
        Self::SimRateChange,
        Self::Crash,
        Self::PushbackBeaconLight,
        Self::LandingLightsOn,
        Self::LandingLightsOff,
        Self::StrobeOn,
        Self::StrobeOff,
        Self::BeaconOn,
        Self::BeaconOff,
        Self::GearDown,
        Self::GearUp,
        Self::FlapsChanged,
        Self::SpoilersArmed,
        Self::SpoilersDisarmed,
        Self::SpoilersDeployed,
        Self::SpoilersRetracted,
        Self::ReverseDeployed,
        Self::ReverseStowed,
        Self::ReverseNotStowedLowSpeed,
        Self::PlannedCruiseAltitudeChanged,
    ];
}


#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlightEvent {
    #[serde(default = "new_event_id")]
    pub id: Uuid,
    pub kind: EventKind,
    pub description: String,
    pub timestamp: DateTime<Utc>,
    pub payload: EventPayload,
    #[serde(default, skip_serializing_if = "FlightEventStatus::is_active")]
    pub status: FlightEventStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retraction: Option<FlightEventRetraction>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FlightEventStatus {
    #[default]
    Active,
    Retracted,
}

impl FlightEventStatus {
    fn is_active(&self) -> bool {
        *self == Self::Active
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlightEventRetraction {
    pub reason: String,
    pub retracted_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlightEventUpdate {
    pub event_id: Uuid,
    pub status: FlightEventStatus,
    pub retraction: Option<FlightEventRetraction>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event: Option<FlightEvent>,
}

fn new_event_id() -> Uuid {
    Uuid::new_v4()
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
    #[serde(default)]
    pub mach: f64,
    pub ground_speed_kts: f64,
    pub vertical_speed_fpm: f64,
    pub g_force: f64,
    pub pitch_degrees: f64,
    pub bank_degrees: f64,
    pub heading_degrees: f64,
    pub flaps_index: Option<i32>,
    pub gear_down: bool,
    #[serde(default)]
    pub engine_n1_percent: [f64; 4],
    pub spoilers_armed: bool,
    pub spoilers_handle_position: f64,
    pub reverse_nozzle_percent: [f64; 4],
    pub sim_rate: f64,
    #[serde(default)]
    pub on_any_runway: bool,
    #[serde(default)]
    pub surface_type: Option<i32>,
    #[serde(default)]
    pub surface_info_valid: bool,
    #[serde(default)]
    pub stall_warning: Option<bool>,
    #[serde(default)]
    pub overspeed_warning: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LandingRateEstimate {
    pub vertical_speed_fpm: f64,
    pub observed_vertical_speed_fpm: f64,
    #[serde(default)]
    pub touchdown_normal_velocity_fps: Option<f64>,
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
            id: new_event_id(),
            kind,
            description: description.into(),
            timestamp,
            payload,
            status: FlightEventStatus::Active,
            retraction: None,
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
        phase: FlightPhase,
    },
    ExcessivePitchAngle {
        pitch_degrees: f64,
        phase: FlightPhase,
    },
    TaxiOverspeed {
        ground_speed_kts: f64,
        phase: FlightPhase,
        on_any_runway: bool,
        surface_type: Option<i32>,
        surface_info_valid: bool,
    },
    LowAltitudeSpeedExceeded {
        indicated_airspeed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        duration_secs: i64,
        phase: FlightPhase,
    },
    LightsBelow10000 {
        altitude_ft: f64,
        landing_lights: Option<bool>,
        strobe_lights: Option<bool>,
        phase: FlightPhase,
    },
    VerticalSpeedExceeded {
        vertical_speed_fpm: f64,
        altitude_ft: f64,
        phase: FlightPhase,
    },
    Overspeed {
        indicated_airspeed_kts: f64,
        mach: f64,
        reference_speed_max_ias_kts: Option<f64>,
        mach_max_operate: Option<f64>,
        altitude_ft: f64,
        phase: FlightPhase,
        overspeed_warning: Option<bool>,
    },
    StallWarning {
        indicated_airspeed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        phase: FlightPhase,
    },
    GForceExceeded {
        g_force: f64,
        max_g_force: Option<f64>,
        min_g_force: Option<f64>,
        phase: FlightPhase,
    },
    FlapOverspeed {
        indicated_airspeed_kts: f64,
        flaps_index: Option<i32>,
        flaps_speed_limit_kts: Option<f64>,
        phase: FlightPhase,
    },
    GearOverspeed {
        indicated_airspeed_kts: f64,
        reference_speed_max_ias_gear_down_kts: Option<f64>,
        gear_down: bool,
        phase: FlightPhase,
    },
    RunwayExcursion {
        latitude: f64,
        longitude: f64,
        ground_speed_kts: f64,
        surface_type: Option<i32>,
        surface_info_valid: bool,
    },
    TakeoffRecontact {
        seconds_since_liftoff: i64,
        vertical_speed_fpm: f64,
        g_force: f64,
        pitch_degrees: f64,
        bank_degrees: f64,
        ground_speed_kts: f64,
        indicated_airspeed_kts: f64,
        radio_altitude_ft: f64,
        on_any_runway: bool,
    },
    UnstableApproach {
        radio_altitude_ft: f64,
        indicated_airspeed_kts: f64,
        vertical_speed_fpm: f64,
        bank_degrees: f64,
        pitch_degrees: f64,
        ias_change_10s_kts: f64,
        heading_change_10s_degrees: f64,
        gear_down: bool,
        flaps_index: Option<i32>,
        reasons: Vec<String>,
    },
    LowAltitudeHighDescentRate {
        radio_altitude_ft: f64,
        vertical_speed_fpm: f64,
        phase: FlightPhase,
    },
    LowAltitudeHighBankAngle {
        radio_altitude_ft: f64,
        bank_degrees: f64,
        phase: FlightPhase,
    },
    ApproachHighSpeed {
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        radio_altitude_ft: f64,
        phase: FlightPhase,
    },
    LandingGearNotDown {
        radio_altitude_ft: f64,
        indicated_airspeed_kts: f64,
    },
    LandingFlapsAbnormal {
        flaps_index: Option<i32>,
        radio_altitude_ft: f64,
        indicated_airspeed_kts: f64,
    },
    HardLanding {
        vertical_speed_fpm: f64,
        g_force: f64,
        severity: String,
    },
    TooLightLanding {
        vertical_speed_fpm: f64,
        g_force: f64,
    },
    TouchdownAttitudeAbnormal {
        pitch_degrees: f64,
        bank_degrees: f64,
    },
    Touchdown {
        vertical_speed_fpm: f64,
        observed_vertical_speed_fpm: f64,
        g_force: f64,
        pitch_degrees: f64,
        bank_degrees: f64,
        flaps_index: Option<i32>,
        ground_speed_kts: f64,
        indicated_airspeed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        heading_degrees: f64,
        gear_down: bool,
        sim_rate: f64,
        on_any_runway: bool,
        surface_type: Option<i32>,
        surface_info_valid: bool,
        landing_rate_estimate: LandingRateEstimate,
        landing_telemetry: Vec<LandingTelemetrySample>,
    },
    Liftoff {
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        vertical_speed_fpm: f64,
        pitch_degrees: f64,
        bank_degrees: f64,
        heading_degrees: f64,
        flaps_index: Option<i32>,
        gear_down: bool,
        on_any_runway: bool,
        surface_type: Option<i32>,
        surface_info_valid: bool,
    },
    Bounce {
        vertical_speed_fpm: f64,
        observed_vertical_speed_fpm: f64,
        g_force: f64,
        pitch_degrees: f64,
        bank_degrees: f64,
        flaps_index: Option<i32>,
        ground_speed_kts: f64,
        indicated_airspeed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
        heading_degrees: f64,
        gear_down: bool,
        sim_rate: f64,
        on_any_runway: bool,
        surface_type: Option<i32>,
        surface_info_valid: bool,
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
        flaps_index: Option<i32>,
        gear_down: bool,
    },
    GoAround {
        radio_altitude_ft: f64,
        lowest_radio_altitude_ft: f64,
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        vertical_speed_fpm: f64,
        flaps_index: Option<i32>,
        gear_down: bool,
    },
    Diverted {
        planned_arrival_icao: String,
        actual_arrival_icao: Option<String>,
        actual_airport_name: Option<String>,
        distance_from_planned_nm: f64,
        distance_to_actual_nm: Option<f64>,
        landing_latitude: f64,
        landing_longitude: f64,
        destination_radius_nm: f64,
        nearest_search_radius_nm: f64,
        detection_source: String,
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
    PushbackBeaconLight {
        beacon_light_on: bool,
        seconds_since_pushback: i64,
    },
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
        flaps_index: Option<i32>,
        indicated_airspeed_kts: f64,
        ground_speed_kts: f64,
        altitude_ft: f64,
        radio_altitude_ft: f64,
    },
    SpoilersArmed,
    SpoilersDisarmed,
    SpoilersDeployed {
        handle_position: f64,
        left_position: Option<f64>,
        right_position: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        surface_position: Option<f64>,
        ground_speed_kts: f64,
        radio_altitude_ft: f64,
    },
    SpoilersRetracted {
        handle_position: f64,
        left_position: Option<f64>,
        right_position: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        surface_position: Option<f64>,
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
    ReverseNotStowedLowSpeed {
        max_reverse_percent: f64,
        ground_speed_kts: f64,
        radio_altitude_ft: f64,
        phase: FlightPhase,
    },
    PlannedCruiseAltitudeChanged {
        previous_planned_cruise_altitude: f64,
        planned_cruise_altitude: f64,
    },
}
