use crate::models::{aircraft_data::AircraftData, flight_phase::FlightPhase};

pub struct PhaseDetector {
    current_phase: FlightPhase,

    // State for CRUISING detection: track how long aircraft holds a stable altitude
    cruise_candidate_altitude: Option<f64>,
    cruise_candidate_since: Option<std::time::Instant>,

    // The altitude we settled on as cruise, used to detect departure for DESCENDING
    cruise_altitude: Option<f64>,
}

impl PhaseDetector {
    pub fn new() -> Self {
        Self {
            current_phase: FlightPhase::Preflight,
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
            // ----------------------------------------------------------------
            // PREFLIGHT — initial state, engines off, stationary on ground
            // Can only be the starting state; guarded at start_flight time.
            // ----------------------------------------------------------------
            FlightPhase::Preflight => {
                if data.ground_speed > 0.5 {
                    FlightPhase::PushingBack
                } else {
                    FlightPhase::Preflight
                }
            }

            // ----------------------------------------------------------------
            // PUSHING BACK — aircraft moving from stand, engines may be off
            // Next: TAXIING OUT when GS > 10 kt AND at least 1 engine running
            // ----------------------------------------------------------------
            FlightPhase::PushingBack => {
                if data.ground_speed > 10.0 && data.engines_running >= 1 {
                    FlightPhase::TaxiingOut
                } else {
                    FlightPhase::PushingBack
                }
            }

            // ----------------------------------------------------------------
            // TAXIING OUT — engines running, heading to runway
            // Next: TAKING OFF when GS > 50 kt AND flaps ≥ 1 AND all engines on
            // ----------------------------------------------------------------
            FlightPhase::TaxiingOut => {
                let all_engines_running = data.engines_running >= data.engine_count;
                if data.ground_speed > 50.0
                    && data.flaps_index >= 1
                    && all_engines_running
                {
                    FlightPhase::TakingOff
                } else {
                    FlightPhase::TaxiingOut
                }
            }

            // ----------------------------------------------------------------
            // TAKING OFF — takeoff roll in progress
            // Next: CLIMBING when radio altitude > 300 ft
            // ----------------------------------------------------------------
            FlightPhase::TakingOff => {
                if data.radio_altitude > 300.0 {
                    self.reset_cruise_tracking();
                    FlightPhase::Climbing
                } else {
                    FlightPhase::TakingOff
                }
            }

            // ----------------------------------------------------------------
            // CLIMBING — gaining altitude after takeoff or step-climb
            // Next: CRUISING when stable at an altitude for ≥ 1 min (±100 ft)
            // ----------------------------------------------------------------
            FlightPhase::Climbing => {
                if self.check_and_update_cruise_candidate(data) {
                    FlightPhase::Cruising
                } else {
                    FlightPhase::Climbing
                }
            }

            // ----------------------------------------------------------------
            // CRUISING — level flight at cruise altitude
            // Next: CLIMBING if altitude rises ≥ 300 ft above cruise (step-climb)
            //        DESCENDING if altitude drops ≥ 2000 ft below cruise altitude
            // ----------------------------------------------------------------
            FlightPhase::Cruising => {
                let cruise_alt = self.cruise_altitude.unwrap_or(data.altitude);
                if data.altitude > cruise_alt + 300.0 {
                    // Step-climb: re-enter climbing
                    self.reset_cruise_tracking();
                    FlightPhase::Climbing
                } else if data.altitude < cruise_alt - 2000.0 {
                    FlightPhase::Descending
                } else {
                    // Still cruising — keep updating candidate in case altitude drifts
                    self.check_and_update_cruise_candidate(data);
                    FlightPhase::Cruising
                }
            }

            // ----------------------------------------------------------------
            // DESCENDING — coming down from cruise
            // Next: APPROACHING when radio altitude < 10 000 ft
            // ----------------------------------------------------------------
            FlightPhase::Descending => {
                if data.radio_altitude < 10_000.0 {
                    FlightPhase::Approaching
                } else {
                    FlightPhase::Descending
                }
            }

            // ----------------------------------------------------------------
            // APPROACHING — below 10 000 ft RA, on final
            // Next: TAXIING IN when on_ground AND GS < 50 kt
            // ----------------------------------------------------------------
            FlightPhase::Approaching => {
                if data.on_ground && data.ground_speed < 50.0 {
                    FlightPhase::TaxiingIn
                } else {
                    FlightPhase::Approaching
                }
            }

            // ----------------------------------------------------------------
            // TAXIING IN — vacated runway, rolling to stand
            // Next: ARRIVING when GS = 0 AND all engines off
            // ----------------------------------------------------------------
            FlightPhase::TaxiingIn => {
                if data.ground_speed < 0.5 && data.engines_running == 0 {
                    FlightPhase::Arriving
                } else {
                    FlightPhase::TaxiingIn
                }
            }

            // Terminal state
            FlightPhase::Arriving => FlightPhase::Arriving,
        }
    }

    // -----------------------------------------------------------------------
    // Cruise candidate logic:
    // We consider the aircraft to be cruising when it holds an altitude within
    // ±100 ft for at least 60 continuous seconds.
    // -----------------------------------------------------------------------
    fn check_and_update_cruise_candidate(&mut self, data: &AircraftData) -> bool {
        let now = std::time::Instant::now();
        let altitude = data.altitude;

        match self.cruise_candidate_altitude {
            Some(candidate) if (altitude - candidate).abs() <= 100.0 => {
                // Still within tolerance — check if 60 s have elapsed
                let since = self.cruise_candidate_since.unwrap_or(now);
                if now.duration_since(since).as_secs() >= 60 {
                    self.cruise_altitude = Some(candidate);
                    self.cruise_candidate_altitude = None;
                    self.cruise_candidate_since = None;
                    return true;
                }
            }
            _ => {
                // Altitude drifted or no candidate yet — reset with current altitude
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
