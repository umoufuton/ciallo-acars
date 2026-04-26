use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AircraftData {
    pub latitude: f64,
    pub longitude: f64,
    pub altitude: f64,              // ft MSL
    pub radio_altitude: f64,        // ft AGL
    pub indicated_airspeed: f64,    // knots
    pub ground_speed: f64,          // knots
    pub heading: f64,               // degrees true
    pub vertical_speed: f64,        // fpm
    pub timestamp: u64,             // Unix ms
    pub on_ground: bool,
    pub bank_angle: f64,            // degrees
    pub pitch_angle: f64,           // degrees
    pub fuel_on_board: f64,         // lbs
    pub flaps_index: i32,           // flap handle index (0 = up)
    pub engine_count: u8,           // total engines on aircraft
    pub engines_running: u8,        // engines with N1 > 10%
    pub engine_n1: [f64; 4],        // per-engine N1 % (unused slots = 0.0)
    pub landing_lights: bool,
    pub strobe_lights: bool,
    pub beacon_lights: bool,
    pub gear_down: bool,
    pub spoilers_armed: bool,
    pub spoilers_handle_position: f64,
    pub spoilers_left_position: f64,
    pub spoilers_right_position: f64,
    pub reverse_nozzle_percent: [f64; 4],
    pub sim_rate: f64,
    pub g_force: f64,               // current G load (normal axis, 1.0 = level flight)
    pub is_slew_active: bool,       // slew mode (position override) active
}
