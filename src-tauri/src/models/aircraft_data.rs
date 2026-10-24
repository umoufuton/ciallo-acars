use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AircraftData {
    pub latitude: f64,
    pub longitude: f64,
    pub altitude: f64,           // ft MSL
    pub radio_altitude: f64,     // ft AGL
    pub indicated_airspeed: f64, // knots
    pub mach: f64,
    pub ground_speed: f64,                          // knots
    pub heading: f64,                               // degrees true
    pub vertical_speed: f64,                        // fpm
    pub touchdown_normal_velocity_fps: Option<f64>, // ft/s from last touchdown
    pub timestamp: u64,                             // Unix ms
    pub on_ground: bool,
    pub bank_angle: f64,     // degrees
    pub pitch_angle: f64,    // degrees, positive = nose up
    pub fuel_on_board: f64,  // lbs
    pub flaps_index: Option<i32>,    // flap handle index (0 = up)
    pub engine_count: u8,    // total engines on aircraft
    pub engines_running: u8, // engines with N1 > 10%
    pub engine_n1: [f64; 4], // per-engine N1 % (unused slots = 0.0)
    pub landing_lights: Option<bool>,
    pub strobe_lights: Option<bool>,
    pub beacon_lights: Option<bool>,
    pub gear_down: bool,
    pub spoilers_armed: bool,
    pub spoilers_handle_position: f64,
    pub spoilers_left_position: Option<f64>,
    pub spoilers_right_position: Option<f64>,
    pub spoilers_surface_position: Option<f64>, // aggregate surface measurement, when available
    pub reverse_nozzle_percent: [f64; 4],
    pub sim_rate: f64,
    pub g_force: f64, // current G load (normal axis, 1.0 = level flight)
    pub max_g_force: Option<f64>,
    pub min_g_force: Option<f64>,
    pub is_slew_active: Option<bool>, // None when no equivalent mode can be observed
    pub stall_warning: Option<bool>,
    pub overspeed_warning: Option<bool>,
    pub flap_speed_exceeded: Option<bool>,
    pub flaps_speed_limit: Option<f64>,
    pub gear_damage_by_speed: Option<bool>,
    pub reference_speed_max_ias: Option<f64>,
    pub reference_speed_max_ias_gear_down: Option<f64>,
    pub mach_max_operate: Option<f64>,
    pub on_any_runway: bool,
    pub surface_type: Option<i32>,
    pub surface_info_valid: bool,
}
