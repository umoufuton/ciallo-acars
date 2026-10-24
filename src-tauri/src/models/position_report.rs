use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::flight_phase::FlightPhase;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PositionReport {
    pub timestamp: DateTime<Utc>,
    pub phase: FlightPhase,

    // Position
    pub latitude: f64,
    pub longitude: f64,
    pub altitude: f64, // ft MSL
    #[serde(default)]
    pub radio_altitude: f64, // ft AGL

    // Speed
    pub indicated_airspeed: f64, // knots
    #[serde(default)]
    pub mach: f64,
    pub ground_speed: f64,   // knots
    pub vertical_speed: f64, // fpm

    // Attitude
    pub heading: f64, // degrees true
    #[serde(default)]
    pub bank_angle: f64,
    #[serde(default)]
    pub pitch_angle: f64,

    // Systems
    pub fuel_on_board: f64, // lbs
    pub on_ground: bool,
    #[serde(default)]
    pub g_force: f64,
    #[serde(default)]
    pub flaps_index: Option<i32>,
    #[serde(default)]
    pub gear_down: bool,
    #[serde(default)]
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
