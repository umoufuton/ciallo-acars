use crate::models::{aircraft_data::AircraftData, flight_phase::FlightPhase};

const CRUISE_STABLE_SECONDS: u64 = 60;
const CRUISE_HOLD_TOLERANCE_FT: f64 = 100.0;
const LEVEL_VERTICAL_SPEED_TOLERANCE_FPM: f64 = 300.0;
const STEP_CLIMB_TRIGGER_ALTITUDE_DELTA_FT: f64 = 300.0;
const STEP_CLIMB_TRIGGER_VERTICAL_SPEED_FPM: f64 = 300.0;
const STEP_CLIMB_TRIGGER_CONFIRM_SECONDS: u64 = 15;
const STEP_CLIMB_MIN_NEW_CRUISE_GAIN_FT: f64 = 500.0;
const STEP_CLIMB_REJOIN_OLD_CRUISE_TOLERANCE_FT: f64 = 300.0;
const GO_AROUND_MINIMUM_APPROACH_RA_FT: f64 = 1_500.0;
const GO_AROUND_RECOVERY_MARGIN_FT: f64 = 200.0;
const GO_AROUND_POSITIVE_VS_FPM: f64 = 500.0;
const GO_AROUND_MIN_GS_KTS: f64 = 80.0;
const CLIMBING_DESCENT_FALLBACK_VS_FPM: f64 = -500.0;
const CLIMBING_DESCENT_FALLBACK_CONFIRM_SECONDS: u64 = 60;
const CLIMBING_DESCENT_FALLBACK_MIN_DROP_FT: f64 = 1_500.0;
const CLIMBING_DESCENT_FALLBACK_MIN_TOP_ALT_FT: f64 = 8_000.0;
const CLIMBING_DESCENT_FALLBACK_PLANNED_MARGIN_FT: f64 = 2_000.0;

pub struct PhaseDetector {
    observation_now: std::time::Instant,
    current_phase: FlightPhase,
    planned_cruise_altitude: f64,

    // Shared level-capture state used for both initial cruise capture and step-climb rejoin.
    cruise_candidate_altitude: Option<f64>,
    cruise_candidate_since: Option<std::time::Instant>,

    // The currently active cruise altitude. For initial cruise this is the planned level;
    // after a step climb this becomes the newly stabilized cruise level.
    cruise_altitude: Option<f64>,

    // Step-climb departure confirmation state to avoid flipping out of cruise on brief bumps.
    step_climb_candidate_since: Option<std::time::Instant>,

    // Track the lowest radio altitude reached during descent/approach to identify a missed approach.
    approach_lowest_radio_altitude: Option<f64>,

    // Climbing fallback tracking: used only when cruise was never formally captured.
    climbing_max_altitude: Option<f64>,
    climbing_descent_candidate_since: Option<std::time::Instant>,
}

impl PhaseDetector {
    pub fn new(planned_cruise_altitude: f64) -> Self {
        Self {
            observation_now: std::time::Instant::now(),
            current_phase: FlightPhase::Preflight,
            planned_cruise_altitude,
            cruise_candidate_altitude: None,
            cruise_candidate_since: None,
            cruise_altitude: None,
            step_climb_candidate_since: None,
            approach_lowest_radio_altitude: None,
            climbing_max_altitude: None,
            climbing_descent_candidate_since: None,
        }
    }

    pub fn current_phase(&self) -> FlightPhase {
        self.current_phase
    }

    pub fn update_planned_cruise_altitude(&mut self, planned_cruise_altitude: f64) {
        self.planned_cruise_altitude = planned_cruise_altitude;
        self.reset_level_capture_tracking();
        self.cruise_altitude = None;
    }

    pub fn force_cruising(&mut self, cruise_altitude: f64) {
        self.current_phase = FlightPhase::Cruising;
        self.reset_level_capture_tracking();
        self.reset_step_climb_detection();
        self.reset_approach_tracking();
        self.cruise_altitude = Some(cruise_altitude);
    }

    pub fn update(&mut self, data: &AircraftData) -> Option<FlightPhase> {
        self.update_at(data, std::time::Instant::now())
    }

    /// The caller supplies a monotonic capture clock, independent of delivery latency.
    pub fn update_at(
        &mut self,
        data: &AircraftData,
        now: std::time::Instant,
    ) -> Option<FlightPhase> {
        if now < self.observation_now {
            self.reset_observation_window();
        }
        self.observation_now = now;
        let next = self.next_phase(data);
        if next != self.current_phase {
            let old = self.current_phase;
            self.current_phase = next;
            Some(old)
        } else {
            None
        }
    }

    /// A gap, pause, or replay cannot count as continuously observed stable flight.
    pub fn reset_observation_window(&mut self) {
        self.reset_level_capture_tracking();
        self.reset_step_climb_detection();
        self.reset_climbing_descent_candidate();
        self.reset_approach_tracking();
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
                if data.ground_speed > 50.0 && data.flaps_index.is_some_and(|index| index >= 1) && all_engines_running {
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
                self.reset_approach_tracking();
                self.update_climbing_max_altitude(data);
                if data.on_ground && data.ground_speed < 50.0 {
                    self.reset_climbing_descent_fallback();
                    FlightPhase::TaxiingIn
                } else if self.check_and_capture_initial_cruise(data) {
                    self.reset_climbing_descent_fallback();
                    FlightPhase::Cruising
                } else if self.should_fallback_from_climbing_to_descending(data) {
                    self.reset_level_capture_tracking();
                    self.reset_climbing_descent_fallback();
                    FlightPhase::Descending
                } else {
                    FlightPhase::Climbing
                }
            }
            FlightPhase::Cruising => {
                self.reset_approach_tracking();
                let cruise_alt = self.cruise_altitude.unwrap_or(self.planned_cruise_altitude);

                if data.on_ground && data.ground_speed < 50.0 {
                    self.reset_step_climb_detection();
                    FlightPhase::TaxiingIn
                } else if self.should_enter_step_climb(data, cruise_alt) {
                    self.reset_level_capture_tracking();
                    FlightPhase::StepClimb
                } else if data.altitude < cruise_alt - 2_000.0 {
                    self.reset_step_climb_detection();
                    FlightPhase::Descending
                } else {
                    FlightPhase::Cruising
                }
            }
            FlightPhase::StepClimb => {
                self.reset_approach_tracking();
                self.reset_step_climb_detection();
                let previous_cruise_alt =
                    self.cruise_altitude.unwrap_or(self.planned_cruise_altitude);

                if data.on_ground && data.ground_speed < 50.0 {
                    self.reset_level_capture_tracking();
                    FlightPhase::TaxiingIn
                } else if data.altitude < previous_cruise_alt - 2_000.0 {
                    self.reset_level_capture_tracking();
                    FlightPhase::Descending
                } else if self.check_and_capture_step_climb_cruise(data, previous_cruise_alt) {
                    FlightPhase::Cruising
                } else if (data.altitude - previous_cruise_alt).abs()
                    <= STEP_CLIMB_REJOIN_OLD_CRUISE_TOLERANCE_FT
                    && data.vertical_speed.abs() <= LEVEL_VERTICAL_SPEED_TOLERANCE_FPM
                {
                    self.reset_level_capture_tracking();
                    FlightPhase::Cruising
                } else {
                    FlightPhase::StepClimb
                }
            }
            FlightPhase::Descending => {
                self.update_approach_tracking(data);
                if data.on_ground && data.ground_speed < 50.0 {
                    FlightPhase::TaxiingIn
                } else if self.is_go_around(data) {
                    self.reset_cruise_tracking();
                    self.reset_approach_tracking();
                    FlightPhase::Climbing
                } else if data.radio_altitude < 10_000.0 {
                    FlightPhase::Approaching
                } else {
                    FlightPhase::Descending
                }
            }
            FlightPhase::Approaching => {
                self.update_approach_tracking(data);
                if self.is_go_around(data) {
                    self.reset_cruise_tracking();
                    self.reset_approach_tracking();
                    FlightPhase::Climbing
                } else if data.on_ground && data.ground_speed < 50.0 {
                    self.reset_approach_tracking();
                    FlightPhase::TaxiingIn
                } else {
                    FlightPhase::Approaching
                }
            }
            FlightPhase::TaxiingIn => {
                self.reset_approach_tracking();
                if data.ground_speed < 5.0 && data.engines_running == 0 {
                    FlightPhase::Arriving
                } else {
                    FlightPhase::TaxiingIn
                }
            }
            FlightPhase::Arriving => {
                self.reset_approach_tracking();
                FlightPhase::Arriving
            }
        }
    }

    fn check_and_capture_initial_cruise(&mut self, data: &AircraftData) -> bool {
        let altitude = data.altitude;
        let delta_from_planned = (altitude - self.planned_cruise_altitude).abs();

        // Before the initial planned cruise level is actually reached, all temporary level-offs
        // remain part of CLIMBING regardless of how long the altitude restriction is held.
        if delta_from_planned > CRUISE_HOLD_TOLERANCE_FT {
            self.reset_level_capture_tracking();
            return false;
        }

        self.capture_level_altitude(data, self.planned_cruise_altitude)
    }

    fn check_and_capture_step_climb_cruise(
        &mut self,
        data: &AircraftData,
        previous_cruise_alt: f64,
    ) -> bool {
        if data.altitude < previous_cruise_alt + STEP_CLIMB_MIN_NEW_CRUISE_GAIN_FT {
            self.reset_level_capture_tracking();
            return false;
        }

        self.capture_level_altitude(data, data.altitude)
    }

    fn capture_level_altitude(
        &mut self,
        data: &AircraftData,
        resolved_cruise_altitude: f64,
    ) -> bool {
        let now = self.observation_now;
        let altitude = data.altitude;

        if data.vertical_speed.abs() > LEVEL_VERTICAL_SPEED_TOLERANCE_FPM {
            self.reset_level_capture_tracking();
            return false;
        }

        match self.cruise_candidate_altitude {
            Some(candidate) if (altitude - candidate).abs() <= CRUISE_HOLD_TOLERANCE_FT => {
                let since = self.cruise_candidate_since.unwrap_or(now);
                if now.duration_since(since).as_secs() >= CRUISE_STABLE_SECONDS {
                    self.cruise_altitude = Some(resolved_cruise_altitude);
                    self.reset_level_capture_tracking();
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

    fn reset_level_capture_tracking(&mut self) {
        self.cruise_candidate_altitude = None;
        self.cruise_candidate_since = None;
    }

    fn reset_cruise_tracking(&mut self) {
        self.reset_level_capture_tracking();
        self.reset_step_climb_detection();
        self.reset_climbing_descent_fallback();
        self.cruise_altitude = None;
    }

    fn reset_step_climb_detection(&mut self) {
        self.step_climb_candidate_since = None;
    }

    fn update_climbing_max_altitude(&mut self, data: &AircraftData) {
        if data.on_ground {
            return;
        }
        self.climbing_max_altitude = Some(
            self.climbing_max_altitude
                .map(|altitude| altitude.max(data.altitude))
                .unwrap_or(data.altitude),
        );
    }

    fn should_fallback_from_climbing_to_descending(&mut self, data: &AircraftData) -> bool {
        let Some(max_altitude) = self.climbing_max_altitude else {
            self.reset_climbing_descent_candidate();
            return false;
        };

        let altitude_drop = max_altitude - data.altitude;
        let close_to_planned_cruise = max_altitude
            >= self.planned_cruise_altitude - CLIMBING_DESCENT_FALLBACK_PLANNED_MARGIN_FT;
        let descending = !data.on_ground
            && (max_altitude >= CLIMBING_DESCENT_FALLBACK_MIN_TOP_ALT_FT
                || close_to_planned_cruise)
            && altitude_drop >= CLIMBING_DESCENT_FALLBACK_MIN_DROP_FT
            && data.vertical_speed <= CLIMBING_DESCENT_FALLBACK_VS_FPM;

        if !descending {
            self.reset_climbing_descent_candidate();
            return false;
        }

        let now = self.observation_now;
        let since = self.climbing_descent_candidate_since.get_or_insert(now);
        now.duration_since(*since).as_secs() >= CLIMBING_DESCENT_FALLBACK_CONFIRM_SECONDS
    }

    fn reset_climbing_descent_candidate(&mut self) {
        self.climbing_descent_candidate_since = None;
    }

    fn reset_climbing_descent_fallback(&mut self) {
        self.climbing_max_altitude = None;
        self.reset_climbing_descent_candidate();
    }

    fn update_approach_tracking(&mut self, data: &AircraftData) {
        if data.on_ground {
            return;
        }
        self.approach_lowest_radio_altitude = Some(
            self.approach_lowest_radio_altitude
                .map(|lowest| lowest.min(data.radio_altitude))
                .unwrap_or(data.radio_altitude),
        );
    }

    fn reset_approach_tracking(&mut self) {
        self.approach_lowest_radio_altitude = None;
    }

    fn is_go_around(&self, data: &AircraftData) -> bool {
        if data.on_ground
            || data.vertical_speed <= GO_AROUND_POSITIVE_VS_FPM
            || data.ground_speed < GO_AROUND_MIN_GS_KTS
        {
            return false;
        }

        let lowest = match self.approach_lowest_radio_altitude {
            Some(value) => value,
            None => return false,
        };

        lowest <= GO_AROUND_MINIMUM_APPROACH_RA_FT
            && data.radio_altitude >= lowest + GO_AROUND_RECOVERY_MARGIN_FT
    }

    fn should_enter_step_climb(&mut self, data: &AircraftData, cruise_alt: f64) -> bool {
        let left_cruise_level = data.altitude >= cruise_alt + STEP_CLIMB_TRIGGER_ALTITUDE_DELTA_FT;
        let climbing_positive = data.vertical_speed >= STEP_CLIMB_TRIGGER_VERTICAL_SPEED_FPM;

        if data.on_ground || !left_cruise_level || !climbing_positive {
            self.reset_step_climb_detection();
            return false;
        }

        let now = self.observation_now;
        let since = self.step_climb_candidate_since.get_or_insert(now);
        now.duration_since(*since).as_secs() >= STEP_CLIMB_TRIGGER_CONFIRM_SECONDS
    }

    pub fn cruise_altitude(&self) -> Option<f64> {
        self.cruise_altitude
    }

    pub fn approach_lowest_radio_altitude(&self) -> Option<f64> {
        self.approach_lowest_radio_altitude
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn aircraft_data(altitude: f64, radio_altitude: f64, vertical_speed: f64) -> AircraftData {
        AircraftData {
            latitude: 0.0,
            longitude: 0.0,
            altitude,
            radio_altitude,
            indicated_airspeed: 250.0,
            mach: 0.5,
            ground_speed: 250.0,
            heading: 0.0,
            vertical_speed,
            touchdown_normal_velocity_fps: None,
            timestamp: 0,
            on_ground: false,
            bank_angle: 0.0,
            pitch_angle: 5.0,
            fuel_on_board: 10_000.0,
            flaps_index: Some(0),
            engine_count: 2,
            engines_running: 2,
            engine_n1: [70.0, 70.0, 0.0, 0.0],
            landing_lights: Some(true),
            strobe_lights: Some(true),
            beacon_lights: Some(true),
            gear_down: false,
            spoilers_armed: false,
            spoilers_handle_position: 0.0,
            spoilers_left_position: Some(0.0),
            spoilers_right_position: Some(0.0),
            spoilers_surface_position: None,
            reverse_nozzle_percent: [0.0; 4],
            sim_rate: 1.0,
            g_force: 1.0,
            max_g_force: Some(1.0),
            min_g_force: Some(1.0),
            is_slew_active: Some(false),
            stall_warning: Some(false),
            overspeed_warning: Some(false),
            flap_speed_exceeded: Some(false),
            flaps_speed_limit: Some(0.0),
            gear_damage_by_speed: Some(false),
            reference_speed_max_ias: Some(330.0),
            reference_speed_max_ias_gear_down: Some(250.0),
            mach_max_operate: Some(0.82),
            on_any_runway: true,
            surface_type: Some(0),
            surface_info_valid: true,
        }
    }

    fn climbing_detector() -> PhaseDetector {
        let mut detector = PhaseDetector::new(35_000.0);
        detector.current_phase = FlightPhase::Climbing;
        detector
    }

    #[test]
    fn captured_time_drives_cruise_and_gaps_restart_confirmation() {
        let mut detector = climbing_detector();
        let sample = aircraft_data(30_000.0, 29_000.0, 0.0);
        let start = Instant::now();
        detector.planned_cruise_altitude = 30_000.0;
        assert_eq!(detector.update_at(&sample, start), None);
        assert_eq!(detector.update_at(&sample, start + Duration::from_secs(59)), None);
        detector.reset_observation_window();
        assert_eq!(detector.update_at(&sample, start + Duration::from_secs(120)), None);
        assert_eq!(detector.update_at(&sample, start + Duration::from_secs(179)), None);
        assert_eq!(detector.update_at(&sample, start + Duration::from_secs(180)), Some(FlightPhase::Climbing));
        assert_eq!(detector.current_phase(), FlightPhase::Cruising);
    }

    #[test]
    fn backwards_clock_restarts_confirmation_without_changing_phase() {
        let mut detector = PhaseDetector::new(30_000.0);
        detector.force_cruising(30_000.0);
        let sample = aircraft_data(30_500.0, 29_000.0, 800.0);
        let start = Instant::now();
        assert_eq!(detector.update_at(&sample, start + Duration::from_secs(100)), None);
        assert_eq!(detector.update_at(&sample, start), None);
        assert_eq!(detector.update_at(&sample, start + Duration::from_secs(14)), None);
        assert_eq!(detector.update_at(&sample, start + Duration::from_secs(15)), Some(FlightPhase::Cruising));
        assert_eq!(detector.current_phase(), FlightPhase::StepClimb);
    }

    #[test]
    fn climbing_altitude_constraint_dip_stays_climbing() {
        let mut detector = climbing_detector();
        detector.climbing_max_altitude = Some(12_000.0);
        detector.climbing_descent_candidate_since = Some(
            Instant::now() - Duration::from_secs(CLIMBING_DESCENT_FALLBACK_CONFIRM_SECONDS + 10),
        );

        let data = aircraft_data(11_100.0, 11_000.0, -800.0);
        assert_eq!(detector.next_phase(&data), FlightPhase::Climbing);
        assert!(detector.climbing_descent_candidate_since.is_none());
    }

    #[test]
    fn climbing_fallback_requires_confirmed_large_descent() {
        let mut detector = climbing_detector();
        detector.climbing_max_altitude = Some(12_000.0);
        let data = aircraft_data(10_400.0, 9_500.0, -800.0);

        assert_eq!(detector.next_phase(&data), FlightPhase::Climbing);
        assert!(detector.climbing_descent_candidate_since.is_some());

        detector.climbing_descent_candidate_since = Some(
            Instant::now() - Duration::from_secs(CLIMBING_DESCENT_FALLBACK_CONFIRM_SECONDS + 1),
        );
        assert_eq!(detector.next_phase(&data), FlightPhase::Descending);
    }

    #[test]
    fn climbing_fallback_allows_low_planned_cruise_routes() {
        let mut detector = PhaseDetector::new(6_000.0);
        detector.current_phase = FlightPhase::Climbing;
        detector.climbing_max_altitude = Some(5_500.0);
        detector.climbing_descent_candidate_since = Some(
            Instant::now() - Duration::from_secs(CLIMBING_DESCENT_FALLBACK_CONFIRM_SECONDS + 1),
        );

        let data = aircraft_data(3_900.0, 3_800.0, -800.0);
        assert_eq!(detector.next_phase(&data), FlightPhase::Descending);
    }
}
