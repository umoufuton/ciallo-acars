use crate::models::{aircraft_data::AircraftData, flight_phase::FlightPhase};

const CRUISE_STABLE_SECONDS: u64 = 60;
const CRUISE_HOLD_TOLERANCE_FT: f64 = 100.0;
const CRUISE_NEAR_TARGET_WINDOW_FT: f64 = 10_000.0;
const CRUISE_FALLBACK_STABLE_SECONDS: u64 = 300;

pub struct PhaseDetector {
    current_phase: FlightPhase,
    planned_cruise_altitude: f64,

    // State for CRUISING detection: track how long aircraft holds a stable altitude
    cruise_candidate_altitude: Option<f64>,
    cruise_candidate_since: Option<std::time::Instant>,

    // The altitude we settled on as cruise, used to detect departure for DESCENDING
    cruise_altitude: Option<f64>,
}

impl PhaseDetector {
    pub fn new(planned_cruise_altitude: f64) -> Self {
        Self {
            current_phase: FlightPhase::Preflight,
            planned_cruise_altitude,
            cruise_candidate_altitude: None,
            cruise_candidate_since: None,
            cruise_altitude: None,
        }
    }

    pub fn current_phase(&self) -> FlightPhase {
        self.current_phase
    }

    /// Feed in a new data frame. Returns the old phase if a transition occurred.
    pub fn update(&mut self, data: &AircraftData) -> Option<FlightPhase> {
        let next = self.next_phase(data);
        if next != self.current_phase {
            let old = self.current_phase;
            self.current_phase = next;
            Some(old)
        } else {
            None
        }
    }

    fn next_phase(&mut self, data: &AircraftData) -> FlightPhase {
        match self.current_phase {
            FlightPhase::Preflight => {
                if data.ground_speed > 0.5 {
                    FlightPhase::PushingBack
                } else {
                    FlightPhase::Preflight
                }
            }
            FlightPhase::PushingBack => {
                if data.ground_speed > 10.0 && data.engines_running >= 1 {
                    FlightPhase::TaxiingOut
                } else {
                    FlightPhase::PushingBack
                }
            }
            FlightPhase::TaxiingOut => {
                let all_engines_running = data.engines_running >= data.engine_count;
                if data.ground_speed > 50.0 && data.flaps_index >= 1 && all_engines_running {
                    FlightPhase::TakingOff
                } else {
                    FlightPhase::TaxiingOut
                }
            }
            FlightPhase::TakingOff => {
                if data.radio_altitude > 300.0 {
                    self.reset_cruise_tracking();
                    FlightPhase::Climbing
                } else {
                    FlightPhase::TakingOff
                }
            }
            FlightPhase::Climbing => {
                if self.check_and_update_cruise_candidate(data) {
                    FlightPhase::Cruising
                } else {
                    FlightPhase::Climbing
                }
            }
            FlightPhase::Cruising => {
                let cruise_alt = self.cruise_altitude.unwrap_or(self.planned_cruise_altitude);
                if data.altitude > cruise_alt + 300.0 {
                    // Step-climb: re-enter climbing and wait for target hold again.
                    self.reset_cruise_tracking();
                    FlightPhase::Climbing
                } else if data.altitude < cruise_alt - 2000.0 {
                    FlightPhase::Descending
                } else {
                    FlightPhase::Cruising
                }
            }
            FlightPhase::Descending => {
                if data.radio_altitude < 10_000.0 {
                    FlightPhase::Approaching
                } else {
                    FlightPhase::Descending
                }
            }
            FlightPhase::Approaching => {
                if data.on_ground && data.ground_speed < 50.0 {
                    FlightPhase::TaxiingIn
                } else {
                    FlightPhase::Approaching
                }
            }
            FlightPhase::TaxiingIn => {
                if data.ground_speed < 0.5 && data.engines_running == 0 {
                    FlightPhase::Arriving
                } else {
                    FlightPhase::TaxiingIn
                }
            }
            FlightPhase::Arriving => FlightPhase::Arriving,
        }
    }

    // Cruise entry rules while CLIMBING:
    // 1) Preferred: hold planned cruise altitude (±100 ft) for >= 60 s.
    // 2) Fallback: if within planned altitude ±10000 ft, hold any altitude
    //    (±100 ft) for >= 300 s.
    fn check_and_update_cruise_candidate(&mut self, data: &AircraftData) -> bool {
        let now = std::time::Instant::now();
        let altitude = data.altitude;
        let delta_from_planned = (altitude - self.planned_cruise_altitude).abs();
        let at_planned_cruise_level = delta_from_planned <= CRUISE_HOLD_TOLERANCE_FT;
        let in_near_target_window = delta_from_planned <= CRUISE_NEAR_TARGET_WINDOW_FT;

        if !in_near_target_window {
            self.cruise_candidate_altitude = None;
            self.cruise_candidate_since = None;
            return false;
        }

        let required_stable_seconds = if at_planned_cruise_level {
            CRUISE_STABLE_SECONDS
        } else {
            CRUISE_FALLBACK_STABLE_SECONDS
        };

        match self.cruise_candidate_altitude {
            Some(candidate) if (altitude - candidate).abs() <= CRUISE_HOLD_TOLERANCE_FT => {
                let since = self.cruise_candidate_since.unwrap_or(now);
                if now.duration_since(since).as_secs() >= required_stable_seconds {
                    self.cruise_altitude = if at_planned_cruise_level {
                        Some(self.planned_cruise_altitude)
                    } else {
                        Some(candidate)
                    };
                    self.cruise_candidate_altitude = None;
                    self.cruise_candidate_since = None;
                    return true;
                }
            }
            _ => {
                self.cruise_candidate_altitude = Some(altitude);
                self.cruise_candidate_since = Some(now);
            }
        }

        false
    }

    fn reset_cruise_tracking(&mut self) {
        self.cruise_candidate_altitude = None;
        self.cruise_candidate_since = None;
        self.cruise_altitude = None;
    }

    pub fn cruise_altitude(&self) -> Option<f64> {
        self.cruise_altitude
    }
}
