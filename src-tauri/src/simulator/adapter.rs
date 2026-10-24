//! X-Plane measurements to the shared event engine's input contract.
use super::normalize::XPlaneMeasurements;
use crate::models::aircraft_data::AircraftData;

#[derive(Debug, PartialEq, Eq)]
pub struct MissingMeasurement(pub &'static str);

impl TryFrom<&XPlaneMeasurements> for AircraftData {
    type Error = MissingMeasurement;

    fn try_from(m: &XPlaneMeasurements) -> Result<Self, Self::Error> {
        macro_rules! required {
            ($field:ident) => {
                m.$field.ok_or(MissingMeasurement(stringify!($field)))?
            };
        }
        let engines = m.engines.as_ref().ok_or(MissingMeasurement("engines"))?;
        Ok(Self {
            latitude: required!(latitude),
            longitude: required!(longitude),
            altitude: required!(altitude_ft),
            radio_altitude: required!(radio_altitude_ft),
            indicated_airspeed: required!(indicated_airspeed_kts),
            mach: required!(mach),
            ground_speed: required!(ground_speed_kts),
            heading: required!(heading_degrees),
            vertical_speed: required!(vertical_speed_fpm),
            touchdown_normal_velocity_fps: None,
            timestamp: m.captured_unix_ms,
            on_ground: required!(on_ground),
            bank_angle: required!(bank_degrees),
            pitch_angle: required!(pitch_degrees),
            fuel_on_board: required!(fuel_lbs),
            flaps_index: m.flaps_index,
            engine_count: engines.count,
            engines_running: engines.running,
            engine_n1: engines.n1_percent,
            landing_lights: m.landing_lights,
            strobe_lights: m.strobe_lights,
            beacon_lights: m.beacon_lights,
            gear_down: required!(gear_handle_down),
            spoilers_armed: required!(spoilers_armed),
            spoilers_handle_position: required!(spoilers_handle_percent),
            spoilers_left_position: None,
            spoilers_right_position: None,
            spoilers_surface_position: m.spoilers_surface_percent,
            reverse_nozzle_percent: required!(reverse_percent),
            sim_rate: required!(requested_sim_rate),
            g_force: required!(g_force),
            max_g_force: None,
            min_g_force: None,
            is_slew_active: None,
            stall_warning: m.stall_warning,
            overspeed_warning: None,
            flap_speed_exceeded: m.flap_speed_exceeded,
            flaps_speed_limit: m.current_flap_limit_kts,
            gear_damage_by_speed: None,
            // Vne and Vmo are not interchangeable. A validated profile must
            // resolve IAS limits; the standard Mach limit remains usable.
            reference_speed_max_ias: m.vmo_kts,
            reference_speed_max_ias_gear_down: m.gear_limit_kts,
            mach_max_operate: m.mmo,
            // Existing surface_info_valid explicitly gates these legacy fields.
            on_any_runway: m.runway_membership.unwrap_or(false),
            surface_type: None,
            surface_info_valid: m.runway_membership.is_some(),
        })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::simulator::normalize::{normalize, EngineMeasurements};
    use ciallo_simulator_protocol::{Snapshot, PROTOCOL_VERSION};

    pub(crate) fn measurements() -> XPlaneMeasurements {
        let mut m = normalize(&Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "adapter-test".into(),
            sequence: 1,
            aircraft_generation: 1,
            captured_unix_ms: 1000,
            monotonic_us: 1000,
            simulator_version: 12000,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        })
        .unwrap();
        m.latitude = Some(31.0);
        m.longitude = Some(121.0);
        m.altitude_ft = Some(3000.0);
        m.radio_altitude_ft = Some(50.0);
        m.indicated_airspeed_kts = Some(130.0);
        m.mach = Some(0.2);
        m.ground_speed_kts = Some(135.0);
        m.heading_degrees = Some(90.0);
        m.vertical_speed_fpm = Some(-300.0);
        m.bank_degrees = Some(0.0);
        m.pitch_degrees = Some(3.0);
        m.on_ground = Some(false);
        m.fuel_lbs = Some(10000.0);
        m.flaps_index = Some(3);
        m.engines = Some(EngineMeasurements {
            count: 2,
            running: 2,
            n1_percent: [40.0, 40.0, 0.0, 0.0],
        });
        m.landing_lights = Some(true);
        m.strobe_lights = Some(true);
        m.beacon_lights = Some(true);
        m.gear_handle_down = Some(true);
        m.spoilers_armed = Some(true);
        m.spoilers_handle_percent = Some(0.0);
        m.spoilers_surface_percent = Some(0.0);
        m.reverse_percent = Some([0.0; 4]);
        m.requested_sim_rate = Some(1.0);
        m.g_force = Some(1.0);
        m.stall_warning = Some(false);
        m.vne_kts = Some(330.0);
        m
    }

    #[test]
    fn required_missing_data_is_rejected_but_valid_zero_is_preserved() {
        let mut m = measurements();
        m.fuel_lbs = Some(0.0);
        assert_eq!(AircraftData::try_from(&m).unwrap().fuel_on_board, 0.0);
        m.fuel_lbs = None;
        assert_eq!(
            AircraftData::try_from(&m).unwrap_err(),
            MissingMeasurement("fuel_lbs")
        );
        m.engines = None;
        assert_eq!(
            AircraftData::try_from(&m).unwrap_err(),
            MissingMeasurement("engines")
        );
    }

    #[test]
    fn optional_measurements_remain_unknown_in_public_data() {
        let data = AircraftData::try_from(&measurements()).unwrap();
        let json = serde_json::to_value(&data).unwrap();
        for key in [
            "reference_speed_max_ias",
            "reference_speed_max_ias_gear_down",
            "flaps_speed_limit",
            "overspeed_warning",
            "gear_damage_by_speed",
            "max_g_force",
            "min_g_force",
            "is_slew_active",
            "spoilers_left_position",
            "spoilers_right_position",
        ] {
            assert!(json[key].is_null(), "{key}");
        }
        assert_eq!(json["spoilers_surface_position"], 0.0);
        assert!(!data.surface_info_valid);
        assert_eq!(data.pitch_angle, 3.0);
    }
}
