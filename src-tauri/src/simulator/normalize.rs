//! X-Plane dataref measurements in the existing event engine's units.
//! No unavailable measurement is converted into a valid zero/false.
use crate::models::flight::SimEnvironment;
use ciallo_simulator_protocol::{DataValue, Snapshot};
use serde::Serialize;

const MPS_TO_KNOTS: f64 = 1.943_844_492_440_6;
const KG_TO_LB: f64 = 2.204_622_621_848_8;
const MPS_TO_FPM: f64 = 196.850_393_700_79;

#[derive(Debug, Clone, Serialize)]
pub struct EngineMeasurements {
    pub count: u8,
    pub n1_percent: [f64; 4],
    pub running: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct XPlaneMeasurements {
    pub environment: SimEnvironment,
    pub captured_unix_ms: u64,
    pub monotonic_us: u64,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub altitude_ft: Option<f64>,
    pub radio_altitude_ft: Option<f64>,
    pub indicated_airspeed_kts: Option<f64>,
    pub mach: Option<f64>,
    pub ground_speed_kts: Option<f64>,
    pub heading_degrees: Option<f64>,
    pub vertical_speed_fpm: Option<f64>,
    pub raw_vertical_speed_fpm: Option<f64>,
    pub pitch_degrees: Option<f64>,
    pub bank_degrees: Option<f64>,
    pub on_ground: Option<bool>,
    /// Desktop scenery geometry; unavailable until a matching installation is loaded.
    pub runway_membership: Option<bool>,
    pub airport_data_loaded: bool,
    pub g_force: Option<f64>,
    pub fuel_lbs: Option<f64>,
    pub engines: Option<EngineMeasurements>,
    pub flaps_index: Option<i32>,
    pub flap_handle_ratio: Option<f64>,
    pub gear_handle_down: Option<bool>,
    pub landing_lights: Option<bool>,
    pub strobe_lights: Option<bool>,
    pub beacon_lights: Option<bool>,
    pub spoilers_armed: Option<bool>,
    pub spoilers_handle_percent: Option<f64>,
    pub spoilers_surface_percent: Option<f64>,
    pub reverse_percent: Option<[f64; 4]>,
    pub stall_warning: Option<bool>,
    pub flap_speed_exceeded: Option<bool>,
    pub paused: Option<bool>,
    pub replaying: Option<bool>,
    /// None while paused if the source exposes zero instead of the requested rate.
    pub requested_sim_rate: Option<f64>,
    pub flight_time_seconds: Option<f64>,
    pub crashed: Option<bool>,
    /// Standard Vfe is only valid at full flap extension.
    pub current_flap_limit_kts: Option<f64>,
    pub gear_limit_kts: Option<f64>,
    /// Retain the actual name. Vne must not silently become a jet's Vmo.
    pub vne_kts: Option<f64>,
    pub vmo_kts: Option<f64>,
    pub mmo: Option<f64>,
}

fn scalar(s: &Snapshot, key: &str, low: f64, high: f64) -> Option<f64> {
    s.number(key).filter(|n| (low..=high).contains(n))
}

fn flag(s: &Snapshot, key: &str) -> Option<bool> {
    match s.number(key)? {
        0.0 => Some(false),
        1.0 => Some(true),
        _ => None,
    }
}

fn array<'a>(s: &'a Snapshot, key: &str) -> Option<&'a [f64]> {
    match s.values.get(key)? {
        DataValue::Array(v) if !v.is_empty() && v.iter().all(|n| n.is_finite()) => Some(v),
        _ => None,
    }
}

fn text(s: &Snapshot, key: &str) -> String {
    match s.values.get(key) {
        Some(DataValue::Text(value)) => value.trim().to_string(),
        _ => String::new(),
    }
}

fn engine_measurements(s: &Snapshot) -> Option<EngineMeasurements> {
    let count = scalar(s, "sim/aircraft/engine/acf_num_engines", 1.0, 4.0)?;
    if count.fract() != 0.0 {
        return None;
    }
    let count = count as usize;
    let values = array(s, "sim/flightmodel/engine/ENGN_N1_")?;
    if values.len() < count || values[..count].iter().any(|n| !(0.0..=150.0).contains(n)) {
        return None;
    }
    let mut n1_percent = [0.0; 4];
    n1_percent[..count].copy_from_slice(&values[..count]);
    Some(EngineMeasurements {
        count: count as u8,
        running: values[..count].iter().filter(|n| **n > 10.0).count() as u8,
        n1_percent,
    })
}

fn reversers(s: &Snapshot, engines: &Option<EngineMeasurements>) -> Option<[f64; 4]> {
    let count = engines.as_ref()?.count as usize;
    let values = array(s, "sim/flightmodel2/engines/thrust_reverser_deploy_ratio")?;
    if values.len() < count || values[..count].iter().any(|n| !(0.0..=1.0).contains(n)) {
        return None;
    }
    let mut result = [0.0; 4];
    for index in 0..count {
        result[index] = values[index] * 100.0;
    }
    Some(result)
}

/// Plane Maker's count excludes the zeroth (up) position. If the handle is between
/// stops, return unknown instead of inventing a discrete flap-change event.
fn flap_index(s: &Snapshot) -> (Option<i32>, Option<f64>) {
    let handle = if s.simulator_version >= 12000 {
        scalar(
            s,
            "sim/cockpit2/controls/flap_handle_request_ratio",
            0.0,
            1.0,
        )
        .or_else(|| scalar(s, "sim/cockpit2/controls/flap_ratio", 0.0, 1.0))
    } else {
        scalar(s, "sim/cockpit2/controls/flap_ratio", 0.0, 1.0)
    };
    let Some(ratio) = handle else {
        return (None, None);
    };
    let Some(detents) =
        scalar(s, "sim/aircraft/controls/acf_flap_detents", 1.0, 9.0).filter(|n| n.fract() == 0.0)
    else {
        return (None, Some(ratio));
    };
    let index = ratio * detents;
    (
        (index - index.round())
            .abs()
            .le(&0.02)
            .then_some(index.round() as i32),
        Some(ratio),
    )
}

fn landing_lights(s: &Snapshot) -> Option<bool> {
    let values = array(s, "sim/cockpit2/switches/landing_lights_switch")?;
    if values.iter().any(|n| !(0.0..=1.0).contains(n)) {
        return None;
    }
    Some(values.iter().any(|n| *n > 0.0))
}

pub fn normalize(snapshot: &Snapshot) -> std::io::Result<XPlaneMeasurements> {
    snapshot.validate()?;
    let engines = engine_measurements(snapshot);
    let reverse_percent = reversers(snapshot, &engines);
    let (flaps_index, flap_ratio) = flap_index(snapshot);
    let spoiler_handle = scalar(
        snapshot,
        "sim/cockpit2/controls/speedbrake_ratio",
        -0.5,
        1.0,
    );
    let spoiler_state_valid = spoiler_handle.filter(|n| *n >= 0.0 || (*n + 0.5).abs() < 0.01);
    let version = snapshot.simulator_version;
    Ok(XPlaneMeasurements {
        environment: SimEnvironment {
            simulator: format!("X-Plane {}", version / 1000),
            simulator_version: format!("{}.{:02}", version / 1000, (version % 1000) / 10),
            aircraft_type: text(snapshot, "sim/aircraft/view/acf_ICAO"),
            aircraft_title: text(snapshot, "sim/aircraft/view/acf_descrip"),
            livery: None,
            addon_name: None,
            os: std::env::consts::OS.into(),
        },
        captured_unix_ms: snapshot.captured_unix_ms,
        monotonic_us: snapshot.monotonic_us,
        latitude: scalar(snapshot, "sim/flightmodel/position/latitude", -90.0, 90.0),
        longitude: scalar(
            snapshot,
            "sim/flightmodel/position/longitude",
            -180.0,
            180.0,
        ),
        altitude_ft: scalar(
            snapshot,
            "sim/cockpit2/gauges/indicators/altitude_ft_pilot",
            -3000.0,
            150_000.0,
        ),
        radio_altitude_ft: scalar(
            snapshot,
            "sim/cockpit2/gauges/indicators/radio_altimeter_height_ft_pilot",
            -100.0,
            150_000.0,
        ),
        indicated_airspeed_kts: scalar(
            snapshot,
            "sim/cockpit2/gauges/indicators/airspeed_kts_pilot",
            0.0,
            3000.0,
        ),
        mach: scalar(
            snapshot,
            "sim/cockpit2/gauges/indicators/mach_pilot",
            0.0,
            10.0,
        )
        .or_else(|| scalar(snapshot, "sim/flightmodel/misc/machno", 0.0, 10.0)),
        ground_speed_kts: scalar(
            snapshot,
            "sim/flightmodel/position/groundspeed",
            0.0,
            2000.0,
        )
        .map(|v| v * MPS_TO_KNOTS),
        heading_degrees: scalar(snapshot, "sim/flightmodel/position/psi", -360.0, 360.0)
            .map(|v| v.rem_euclid(360.0)),
        vertical_speed_fpm: scalar(
            snapshot,
            "sim/flightmodel/position/vh_ind_fpm",
            -100_000.0,
            100_000.0,
        ),
        raw_vertical_speed_fpm: scalar(
            snapshot,
            "sim/flightmodel/position/local_vy",
            -1000.0,
            1000.0,
        )
        .map(|v| v * MPS_TO_FPM),
        pitch_degrees: scalar(snapshot, "sim/flightmodel/position/theta", -180.0, 180.0),
        bank_degrees: scalar(snapshot, "sim/flightmodel/position/phi", -180.0, 180.0),
        on_ground: flag(snapshot, "sim/flightmodel/failures/onground_any"),
        g_force: scalar(snapshot, "sim/flightmodel/forces/g_nrml", -100.0, 100.0),
        fuel_lbs: scalar(
            snapshot,
            "sim/flightmodel/weight/m_fuel_total",
            0.0,
            1_000_000.0,
        )
        .map(|v| v * KG_TO_LB),
        engines,
        runway_membership: None,
        airport_data_loaded: false,
        flaps_index,
        flap_handle_ratio: flap_ratio,
        gear_handle_down: flag(snapshot, "sim/cockpit2/controls/gear_handle_down"),
        landing_lights: landing_lights(snapshot),
        strobe_lights: flag(snapshot, "sim/cockpit2/switches/strobe_lights_on"),
        beacon_lights: flag(snapshot, "sim/cockpit2/switches/beacon_on"),
        spoilers_armed: spoiler_state_valid.map(|n| n < 0.0),
        spoilers_handle_percent: spoiler_state_valid.map(|n| n.max(0.0) * 100.0),
        spoilers_surface_percent: scalar(
            snapshot,
            "sim/flightmodel2/controls/speedbrake_ratio",
            0.0,
            1.0,
        )
        .map(|n| n * 100.0),
        reverse_percent,
        stall_warning: flag(snapshot, "sim/cockpit2/annunciators/stall_warning"),
        flap_speed_exceeded: flag(snapshot, "sim/flightmodel/failures/over_vfe"),
        paused: flag(snapshot, "sim/time/paused"),
        replaying: flag(snapshot, "sim/operation/prefs/replay_mode"),
        requested_sim_rate: scalar(snapshot, "sim/time/sim_speed", 0.01, 128.0),
        flight_time_seconds: scalar(snapshot, "sim/time/total_flight_time_sec", 0.0, f64::MAX),
        crashed: flag(snapshot, "sim/flightmodel2/misc/has_crashed"),
        current_flap_limit_kts: if flap_ratio.is_some_and(|n| (n - 1.0).abs() < 0.001) {
            scalar(snapshot, "sim/aircraft/view/acf_Vfe", 1.0, 1000.0)
        } else {
            None
        },
        // Laminar's catalogue exposes this accessor as veh[p0].Vle_kts,
        // although its separate value_units entry is blank. Preserve knots.
        gear_limit_kts: scalar(snapshot, "sim/aircraft/overflow/acf_Vle", 1.0, 1000.0),
        vne_kts: scalar(snapshot, "sim/aircraft/view/acf_Vne", 1.0, 3000.0),
        vmo_kts: None,
        mmo: scalar(snapshot, "sim/aircraft/view/acf_Mmo", 0.01, 10.0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ciallo_simulator_protocol::PROTOCOL_VERSION;
    fn snapshot(version: i32, numbers: &[(&str, f64)]) -> Snapshot {
        Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "normalization-test".into(),
            sequence: 1,
            aircraft_generation: 0,
            captured_unix_ms: 1000,
            monotonic_us: 10,
            simulator_version: version,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: numbers
                .iter()
                .map(|(key, value)| (key.to_string(), DataValue::Number(*value)))
                .collect(),
        }
    }
    #[test]
    fn physical_units_and_instrument_altitude_are_preserved() {
        let s = snapshot(
            11550,
            &[
                ("sim/flightmodel/position/groundspeed", 100.0),
                ("sim/flightmodel/weight/m_fuel_total", 1000.0),
                ("sim/flightmodel/position/local_vy", -2.0),
                ("sim/cockpit2/gauges/indicators/altitude_ft_pilot", 5000.0),
                ("sim/flightmodel/position/elevation", 1400.0),
                ("sim/flightmodel/position/theta", 10.0),
                ("sim/flightmodel/position/psi", -1.0),
            ],
        );
        let n = normalize(&s).unwrap();
        assert!((n.ground_speed_kts.unwrap() - 194.384449).abs() < 0.00001);
        assert!((n.fuel_lbs.unwrap() - 2204.622622).abs() < 0.00001);
        assert!((n.raw_vertical_speed_fpm.unwrap() + 393.700787).abs() < 0.00001);
        assert_eq!(n.altitude_ft, Some(5000.0));
        assert_eq!(n.pitch_degrees, Some(10.0));
        assert_eq!(n.heading_degrees, Some(359.0));
        assert_eq!(n.environment.simulator, "X-Plane 11");
        assert_eq!(n.environment.simulator_version, "11.55");
    }

    #[test]
    fn standard_gear_limit_is_knots_and_missing_or_invalid_values_stay_unknown() {
        for version in [11550, 12000] {
            assert_eq!(normalize(&snapshot(version, &[("sim/aircraft/overflow/acf_Vle", 210.0)])).unwrap().gear_limit_kts, Some(210.0));
            assert_eq!(normalize(&snapshot(version, &[])).unwrap().gear_limit_kts, None);
            for limit in [-1.0, 0.0, 1001.0] {
                assert_eq!(normalize(&snapshot(version, &[("sim/aircraft/overflow/acf_Vle", limit)])).unwrap().gear_limit_kts, None);
            }
        }
    }

    #[test]
    fn native_flap_warning_is_a_state_not_an_overspeed_preference() {
        for version in [11550, 12000] {
            for (value, expected) in [(0.0, Some(false)), (1.0, Some(true)), (2.0, None)] {
                assert_eq!(normalize(&snapshot(version, &[("sim/flightmodel/failures/over_vfe", value)])).unwrap().flap_speed_exceeded, expected);
            }
            assert_eq!(normalize(&snapshot(version, &[("sim/operation/prefs/warn_overspeed_flaps", 1.0)])).unwrap().flap_speed_exceeded, None);
        }
    }
    #[test]
    fn zero_is_valid_but_missing_wrong_type_and_invalid_ranges_are_unknown() {
        let mut s = snapshot(
            12000,
            &[
                ("sim/flightmodel/position/latitude", 91.0),
                ("sim/flightmodel/weight/m_fuel_total", 0.0),
                ("sim/time/paused", 2.0),
            ],
        );
        s.values.insert(
            "sim/cockpit2/controls/gear_handle_down".into(),
            DataValue::Text("1".into()),
        );
        let n = normalize(&s).unwrap();
        assert_eq!(n.latitude, None);
        assert_eq!(n.fuel_lbs, Some(0.0));
        assert_eq!(n.gear_handle_down, None);
        assert_eq!(n.paused, None);
        assert_eq!(n.beacon_lights, None);
        assert_eq!(n.flaps_index, None);
    }
    #[test]
    fn flap_mapping_is_version_aware_and_does_not_assign_full_vfe_to_partial_flaps() {
        let mut s = snapshot(
            12000,
            &[
                ("sim/cockpit2/controls/flap_ratio", 0.25),
                ("sim/cockpit2/controls/flap_handle_request_ratio", 0.75),
                ("sim/aircraft/controls/acf_flap_detents", 4.0),
                ("sim/aircraft/view/acf_Vfe", 180.0),
            ],
        );
        assert_eq!(normalize(&s).unwrap().flaps_index, Some(3));
        assert_eq!(normalize(&s).unwrap().current_flap_limit_kts, None);
        s.simulator_version = 11550;
        assert_eq!(normalize(&s).unwrap().flaps_index, Some(1));
        s.values.insert(
            "sim/cockpit2/controls/flap_ratio".into(),
            DataValue::Number(1.0),
        );
        assert_eq!(normalize(&s).unwrap().current_flap_limit_kts, Some(180.0));
        s.values.insert(
            "sim/cockpit2/controls/flap_ratio".into(),
            DataValue::Number(0.33),
        );
        assert_eq!(normalize(&s).unwrap().flaps_index, None);
    }
    #[test]
    fn engine_arrays_are_validated_without_truncation_and_reverse_is_percent() {
        let mut s = snapshot(12000, &[("sim/aircraft/engine/acf_num_engines", 2.0)]);
        s.values.insert(
            "sim/flightmodel/engine/ENGN_N1_".into(),
            DataValue::Array(vec![9.0, 40.0]),
        );
        s.values.insert(
            "sim/flightmodel2/engines/thrust_reverser_deploy_ratio".into(),
            DataValue::Array(vec![0.5, 1.0]),
        );
        let n = normalize(&s).unwrap();
        assert_eq!(n.engines.unwrap().running, 1);
        assert_eq!(n.reverse_percent, Some([50.0, 100.0, 0.0, 0.0]));
        s.values.insert(
            "sim/aircraft/engine/acf_num_engines".into(),
            DataValue::Number(6.0),
        );
        assert!(normalize(&s).unwrap().engines.is_none());
        s.values.insert(
            "sim/aircraft/engine/acf_num_engines".into(),
            DataValue::Number(3.0),
        );
        assert!(normalize(&s).unwrap().engines.is_none());
    }
    #[test]
    fn pause_is_not_a_rate_change_and_armed_spoilers_are_not_deployed() {
        let s = snapshot(
            12000,
            &[
                ("sim/time/paused", 1.0),
                ("sim/time/sim_speed", 0.0),
                ("sim/time/sim_speed_actual", 0.3),
                ("sim/cockpit2/controls/speedbrake_ratio", -0.5),
            ],
        );
        let n = normalize(&s).unwrap();
        assert_eq!(n.paused, Some(true));
        assert_eq!(n.requested_sim_rate, None);
        assert_eq!(n.spoilers_armed, Some(true));
        assert_eq!(n.spoilers_handle_percent, Some(0.0));
        assert_eq!(n.spoilers_surface_percent, None);
    }
    #[test]
    fn all_landing_lights_are_aggregated() {
        let mut s = snapshot(12000, &[]);
        s.values.insert(
            "sim/cockpit2/switches/landing_lights_switch".into(),
            DataValue::Array(vec![0.0, 0.5, 0.0]),
        );
        assert_eq!(normalize(&s).unwrap().landing_lights, Some(true));
        s.values.insert(
            "sim/cockpit2/switches/landing_lights_switch".into(),
            DataValue::Array(vec![]),
        );
        assert_eq!(normalize(&s).unwrap().landing_lights, None);
    }
}
