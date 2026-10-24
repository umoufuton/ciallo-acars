//! Detection coverage, not a claim of aircraft certification or successful scoring.
use super::normalize::XPlaneMeasurements;
use crate::models::{aircraft_data::AircraftData, flight_event::EventKind};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Availability {
    Available,
    Partial,
    Unavailable,
}

#[derive(Debug, Clone, Serialize)]
pub struct EventCoverage {
    pub event: EventKind,
    pub availability: Availability,
    pub reason: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct Coverage {
    pub available: usize,
    pub partial: usize,
    pub unavailable: usize,
    pub events: Vec<EventCoverage>,
}

pub fn xplane(m: &XPlaneMeasurements) -> Coverage {
    let admitted =
        AircraftData::try_from(m).is_ok() && m.paused == Some(false) && m.replaying == Some(false);
    let events: Vec<_> = EventKind::ALL
        .iter()
        .map(|event| {
            let (availability, reason) = detection(*event, m, admitted);
            EventCoverage {
                event: *event,
                availability,
                reason,
            }
        })
        .collect();
    Coverage {
        available: events
            .iter()
            .filter(|e| e.availability == Availability::Available)
            .count(),
        partial: events
            .iter()
            .filter(|e| e.availability == Availability::Partial)
            .count(),
        unavailable: events
            .iter()
            .filter(|e| e.availability == Availability::Unavailable)
            .count(),
        events,
    }
}

fn detection(
    event: EventKind,
    m: &XPlaneMeasurements,
    admitted: bool,
) -> (Availability, &'static str) {
    use Availability::*;
    use EventKind::*;
    // Exhaustive match: adding an event requires making its coverage decision.
    let support = match event {
        PlannedCruiseAltitudeChanged => return (Available, "client_command"),
        Pause | Unpause | Crash => {
            return if m.paused.is_some() && m.replaying == Some(false) {
                (Available, "plugin_control_state")
            } else {
                (Unavailable, "control_state_unavailable")
            }
        }
        SlewMode => (Unavailable, "no_equivalent_slew_signal"),
        RunwayExcursion => if m.runway_membership.is_some() {
            (Partial, "apt_runway_geometry_requires_validation")
        } else { (Unavailable, "runway_geometry_unavailable_at_position") },
        Diverted => if m.airport_data_loaded {
            (Partial, "requires_unique_icao_and_airport_reference_point")
        } else { (Unavailable, "xplane_airport_database_unavailable") },
        Overspeed => {
            if m.vmo_kts.is_some() && m.mmo.is_some() {
                (Available, "aircraft_ias_and_mach_limits")
            } else if m.vmo_kts.is_some() {
                (Partial, "ias_limit_only")
            } else if m.mmo.is_some() {
                (Partial, "mach_limit_only_no_vmo_profile")
            } else {
                (Unavailable, "speed_limits_unavailable")
            }
        }
        FlapOverspeed => {
            if m.flap_speed_exceeded.is_some() {
                (Available, "native_flap_overspeed_state")
            } else if m.current_flap_limit_kts.is_some() && m.flaps_index.is_some() {
                (Available, "current_flap_limit")
            } else {
                (Unavailable, "current_flap_limit_unavailable")
            }
        }
        GearOverspeed => {
            if m.gear_limit_kts.is_some_and(|limit| limit.is_finite()
                && limit >= crate::flight::tracker::GEAR_OVERSPEED_MIN_VALID_LIMIT_KTS) {
                (Available, "aircraft_gear_limit")
            } else {
                (Unavailable, "gear_limit_unavailable")
            }
        }
        Touchdown | Bounce | HardLanding | TooLightLanding => {
            if m.raw_vertical_speed_fpm.is_some() {
                (Partial, "precontact_estimate_requires_contiguous_samples")
            } else {
                match event {
                    Touchdown | Bounce => (Partial, "contact_only_landing_rate_unavailable"),
                    _ => (Unavailable, "landing_rate_unavailable"),
                }
            }
        }
        UnstableApproach => if m.stall_warning.is_some() {
            (Partial, "native_overspeed_warning_unavailable")
        } else { (Partial, "stall_and_native_overspeed_warnings_unavailable") },
        StallWarning => if m.stall_warning.is_some() {
            (Available, "known_stall_warning")
        } else { (Unavailable, "stall_warning_unavailable") },
        LandingLightsOn | LandingLightsOff | StrobeOn | StrobeOff | BeaconOn | BeaconOff | PushbackBeaconLight => {
            let known = match event {
                LandingLightsOn | LandingLightsOff => m.landing_lights.is_some(),
                StrobeOn | StrobeOff => m.strobe_lights.is_some(),
                _ => m.beacon_lights.is_some(),
            };
            if known { (Available, "known_light_state") }
            else { (Unavailable, "light_state_unavailable") }
        }
        LightsBelow10000 => {
            match (m.landing_lights.is_some(), m.strobe_lights.is_some()) {
                (true, true) => (Available, "known_light_states"),
                (false, false) => (Unavailable, "light_states_unavailable"),
                _ => (Partial, "one_light_state_unavailable"),
            }
        }
        FlapsChanged | LandingFlapsAbnormal => {
            if m.flaps_index.is_some() {
                (Available, "known_flap_detent")
            } else {
                (Unavailable, "flap_detent_unavailable")
            }
        }
        PhaseChange | TaxiOverspeed => {
            if m.flaps_index.is_some() {
                (Available, "standard_measurements")
            } else {
                (Partial, "takeoff_flap_input_unavailable")
            }
        }
        SpoilersDeployed | SpoilersRetracted => {
            if m.spoilers_surface_percent.is_some() {
                (Available, "aggregate_spoiler_surface")
            } else {
                (Partial, "handle_only_cannot_confirm_surface_retraction")
            }
        }
        EngineStart
        | EngineShutdown
        | ExcessiveBankAngle
        | ExcessivePitchAngle
        | LowAltitudeSpeedExceeded
        | VerticalSpeedExceeded
        | GForceExceeded
        | TakeoffRecontact
        | LowAltitudeHighDescentRate
        | LowAltitudeHighBankAngle
        | ApproachHighSpeed
        | LandingGearNotDown
        | TouchdownAttitudeAbnormal
        | Liftoff
        | Landed
        | FinalApproach
        | GoAround
        | MidAirRefueling
        | SimRateChange
        | GearDown
        | GearUp
        | SpoilersArmed
        | SpoilersDisarmed
        | ReverseDeployed
        | ReverseStowed
        | ReverseNotStowedLowSpeed => (Available, "standard_measurements"),
    };
    if admitted {
        support
    } else {
        (Unavailable, "sample_monitoring_suspended")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::simulator::adapter::tests::measurements;

    #[test]
    fn covers_every_existing_event_once_without_claiming_full_support() {
        let mut m = measurements();
        m.paused = Some(false);
        m.replaying = Some(false);
        let report = xplane(&m);
        let mut names: Vec<_> = report
            .events
            .iter()
            .map(|e| format!("{:?}", e.event))
            .collect();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), 56);
        assert_eq!(report.available + report.partial + report.unavailable, 56);
        for event in [
            EventKind::SlewMode,
            EventKind::RunwayExcursion,
            EventKind::GearOverspeed,
            EventKind::HardLanding,
        ] {
            assert_eq!(
                report
                    .events
                    .iter()
                    .find(|e| e.event == event)
                    .unwrap()
                    .availability,
                Availability::Unavailable
            );
        }
        m.mmo = Some(0.82);
        assert_eq!(
            xplane(&m)
                .events
                .iter()
                .find(|e| e.event == EventKind::Overspeed)
                .unwrap()
                .availability,
            Availability::Partial
        );
    }

    #[test]
    fn missing_required_sample_suspends_detection_but_not_control_notifications() {
        let mut m = measurements();
        m.paused = Some(false);
        m.replaying = Some(false);
        m.fuel_lbs = None;
        let report = xplane(&m);
        assert_eq!(report.available, 4); // Pause, Unpause, Crash, client command.
        assert_eq!(report.partial, 0);
        assert_eq!(report.unavailable, 52);
    }

    #[test]
    fn unknown_flaps_degrade_only_dependent_rules() {
        let mut m = measurements();
        m.paused = Some(false);
        m.replaying = Some(false);
        m.flaps_index = None;
        m.current_flap_limit_kts = Some(180.0);
        let report = xplane(&m);
        for (event, expected) in [
            (EventKind::FlapsChanged, Availability::Unavailable),
            (EventKind::FlapOverspeed, Availability::Unavailable),
            (EventKind::LandingFlapsAbnormal, Availability::Unavailable),
            (EventKind::PhaseChange, Availability::Partial),
            (EventKind::EngineStart, Availability::Available),
        ] {
            assert_eq!(report.events.iter().find(|e| e.event == event).unwrap().availability, expected);
        }
    }

    #[test]
    fn unknown_lights_leave_other_measurements_usable() {
        let mut m = measurements();
        m.paused = Some(false);
        m.replaying = Some(false);
        m.landing_lights = None;
        m.beacon_lights = None;
        assert!(AircraftData::try_from(&m).is_ok());
        let report = xplane(&m);
        for (event, expected) in [
            (EventKind::LandingLightsOff, Availability::Unavailable),
            (EventKind::PushbackBeaconLight, Availability::Unavailable),
            (EventKind::LightsBelow10000, Availability::Partial),
            (EventKind::StrobeOn, Availability::Available),
            (EventKind::EngineStart, Availability::Available),
        ] {
            assert_eq!(report.events.iter().find(|e| e.event == event).unwrap().availability, expected);
        }
    }

    #[test]
    fn unknown_stall_warning_does_not_suspend_unrelated_events() {
        let mut m = measurements();
        m.paused = Some(false);
        m.replaying = Some(false);
        m.stall_warning = None;
        let data = AircraftData::try_from(&m).unwrap();
        let mut json = serde_json::to_value(&data).unwrap();
        assert!(json["stall_warning"].is_null());
        assert_eq!(serde_json::from_value::<AircraftData>(json.clone()).unwrap().stall_warning, None);
        json["stall_warning"] = serde_json::json!(false);
        assert_eq!(serde_json::from_value::<AircraftData>(json).unwrap().stall_warning, Some(false));
        let report = xplane(&m);
        for (event, expected) in [
            (EventKind::StallWarning, Availability::Unavailable),
            (EventKind::UnstableApproach, Availability::Partial),
            (EventKind::EngineStart, Availability::Available),
        ] {
            assert_eq!(report.events.iter().find(|e| e.event == event).unwrap().availability, expected);
        }
    }

    #[test]
    fn gear_coverage_uses_the_existing_event_engines_minimum_limit() {
        let mut m = measurements();
        m.paused = Some(false);
        m.replaying = Some(false);
        for (limit, expected) in [(Some(79.0), Availability::Unavailable), (None, Availability::Unavailable),
            (Some(80.0), Availability::Available), (Some(210.0), Availability::Available)] {
            m.gear_limit_kts = limit;
            assert_eq!(xplane(&m).events.iter().find(|e| e.event == EventKind::GearOverspeed).unwrap().availability, expected);
        }
    }
}
