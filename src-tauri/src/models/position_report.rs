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
    pub altitude: f64,              // ft MSL

    // Speed
    pub indicated_airspeed: f64,    // knots
    pub ground_speed: f64,          // knots
    pub vertical_speed: f64,        // fpm

    // Attitude
    pub heading: f64,               // degrees true

    // Systems
    pub fuel_on_board: f64,         // lbs
    pub on_ground: bool,
}
