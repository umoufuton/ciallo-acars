//! Explicit local aircraft limits. No bundled guesses or ICAO-only fallback.
use super::normalize::XPlaneMeasurements;
use serde::Deserialize;
use std::{collections::HashSet, io, io::Read, path::Path};

const MAX_BYTES: usize = 256 * 1024;
const DETENT_TOLERANCE: f64 = 0.002;

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profiles {
    schema_version: u32,
    profiles: Vec<Profile>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Profile {
    id: String,
    /// Human-readable origin of the limits; validation is not certification.
    source: String,
    simulator_version: i32,
    aircraft_icao: String,
    aircraft_title: String,
    vmo_kts: Option<f64>,
    gear_limit_kts: Option<f64>,
    mmo: Option<f64>,
    /// Ascending handle positions, including up at index zero.
    flap_detents: Option<Vec<Detent>>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Detent {
    ratio: f64,
    limit_kts: Option<f64>,
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

fn valid_text(s: &str) -> bool {
    !s.is_empty() && s.len() <= 1024 && s.trim() == s && !s.chars().any(char::is_control)
}

fn valid_limit(value: Option<f64>, max: f64) -> bool {
    value.is_none_or(|n| n.is_finite() && n > 0.0 && n <= max)
}

impl Profiles {
    pub fn load(path: &Path) -> io::Result<Self> {
        let file = match std::fs::File::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(error) => return Err(error),
        };
        let mut bytes = Vec::new();
        file.take((MAX_BYTES + 1) as u64).read_to_end(&mut bytes)?;
        Self::parse(&bytes)
    }

    fn parse(bytes: &[u8]) -> io::Result<Self> {
        if bytes.len() > MAX_BYTES {
            return Err(invalid("Aircraft profiles exceed 256 KiB"));
        }
        let result: Self = serde_json::from_slice(bytes).map_err(|e| invalid(e.to_string()))?;
        if result.schema_version != 1 || result.profiles.len() > 256 {
            return Err(invalid("Unsupported aircraft profile schema or count"));
        }
        let mut ids = HashSet::new();
        let mut identities = HashSet::new();
        for p in &result.profiles {
            if ![&p.id, &p.source, &p.aircraft_icao, &p.aircraft_title]
                .into_iter()
                .all(|s| valid_text(s))
                || !(11000..13000).contains(&p.simulator_version)
                || !ids.insert(&p.id)
                || !identities.insert((p.simulator_version, &p.aircraft_icao, &p.aircraft_title))
                || !valid_limit(p.vmo_kts, 3000.0)
                || !valid_limit(p.gear_limit_kts, 1000.0)
                || !valid_limit(p.mmo, 10.0)
            {
                return Err(invalid(
                    "Invalid or ambiguous aircraft profile identity/limits",
                ));
            }
            if let Some(detents) = &p.flap_detents {
                if !(2..=10).contains(&detents.len())
                    || detents
                        .first()
                        .is_none_or(|d| d.ratio != 0.0 || d.limit_kts.is_some())
                    || detents.last().is_none_or(|d| d.ratio != 1.0)
                    || detents
                        .iter()
                        .any(|d| !d.ratio.is_finite() || !(0.0..=1.0).contains(&d.ratio))
                    || detents
                        .iter()
                        .skip(1)
                        .any(|d| d.limit_kts.is_none() || !valid_limit(d.limit_kts, 1000.0))
                    || detents
                        .windows(2)
                        .any(|pair| pair[1].ratio - pair[0].ratio <= 2.0 * DETENT_TOLERANCE)
                {
                    return Err(invalid("Invalid or ambiguous aircraft flap detents"));
                }
            }
        }
        Ok(result)
    }

    /// Call once on a fresh normalized sample, before coverage and event processing.
    pub fn apply(&self, simulator_version: i32, m: &mut XPlaneMeasurements) {
        let Some(p) = self.profiles.iter().find(|p| {
            p.simulator_version == simulator_version
                && p.aircraft_icao == m.environment.aircraft_type
                && p.aircraft_title == m.environment.aircraft_title
        }) else {
            return;
        };
        m.vmo_kts = p.vmo_kts;
        if p.gear_limit_kts.is_some() {
            m.gear_limit_kts = p.gear_limit_kts;
        }
        if p.mmo.is_some() {
            m.mmo = p.mmo;
        }
        if let Some(detents) = &p.flap_detents {
            let selected = m
                .flap_handle_ratio
                .filter(|r| r.is_finite())
                .and_then(|ratio| {
                    detents
                        .iter()
                        .enumerate()
                        .find(|(_, d)| (d.ratio - ratio).abs() <= DETENT_TOLERANCE)
                });
            // Between detents is unknown, never a rounded flap event or a stale limit.
            m.flaps_index = selected.map(|(index, _)| index as i32);
            m.current_flap_limit_kts = selected.and_then(|(_, d)| d.limit_kts);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::aircraft_data::AircraftData;
    use serde_json::{json, Value};

    fn config() -> Value {
        // Synthetic fixture, not operating limits for a real aircraft.
        json!({"schema_version":1,"profiles":[{
            "id":"synthetic","source":"automated test fixture",
            "simulator_version":12000,"aircraft_icao":"TEST","aircraft_title":"Test model",
            "vmo_kts":310,"gear_limit_kts":210,"mmo":0.8,
            "flap_detents":[{"ratio":0},{"ratio":0.3,"limit_kts":200},{"ratio":1,"limit_kts":160}]
        }]})
    }

    fn parse(v: Value) -> io::Result<Profiles> {
        Profiles::parse(&serde_json::to_vec(&v).unwrap())
    }

    fn measurements() -> XPlaneMeasurements {
        let mut m = super::super::adapter::tests::measurements();
        m.environment.aircraft_type = "TEST".into();
        m.environment.aircraft_title = "Test model".into();
        m.flap_handle_ratio = Some(0.3);
        m
    }

    #[test]
    fn exact_identity_limits_reach_existing_event_inputs() {
        let profiles = parse(config()).unwrap();
        let mut m = measurements();
        profiles.apply(12000, &mut m);
        let data = AircraftData::try_from(&m).unwrap();
        assert_eq!(data.reference_speed_max_ias, Some(310.0));
        assert_eq!(data.reference_speed_max_ias_gear_down, Some(210.0));
        assert_eq!(data.flaps_speed_limit, Some(200.0));
        assert_eq!(data.flaps_index, Some(1));
        for version in [11550, 12001] {
            let mut other = measurements();
            profiles.apply(version, &mut other);
            assert_eq!(other.vmo_kts, None);
        }
        let mut other = measurements();
        other.environment.aircraft_title.push_str(" variant");
        profiles.apply(12000, &mut other);
        assert_eq!(other.vmo_kts, None);
    }

    #[test]
    fn flap_transitions_and_missing_ratio_cannot_reuse_a_limit() {
        let profiles = parse(config()).unwrap();
        for ratio in [None, Some(0.6), Some(f64::NAN)] {
            let mut m = measurements();
            m.flap_handle_ratio = ratio;
            m.current_flap_limit_kts = Some(999.0);
            profiles.apply(12000, &mut m);
            assert_eq!(m.flaps_index, None);
            assert_eq!(m.current_flap_limit_kts, None);
        }
    }

    #[test]
    fn optional_profile_gear_limit_preserves_standard_data_until_explicitly_overridden() {
        let mut config = config();
        config["profiles"][0]["gear_limit_kts"] = Value::Null;
        let mut m = measurements();
        m.gear_limit_kts = Some(220.0);
        parse(config.clone()).unwrap().apply(12000, &mut m);
        assert_eq!(AircraftData::try_from(&m).unwrap().reference_speed_max_ias_gear_down, Some(220.0));
        config["profiles"][0]["gear_limit_kts"] = json!(210.0);
        parse(config).unwrap().apply(12000, &mut m);
        assert_eq!(AircraftData::try_from(&m).unwrap().reference_speed_max_ias_gear_down, Some(210.0));
    }

    #[test]
    fn malformed_or_ambiguous_profiles_are_rejected_as_a_whole() {
        let mut duplicate = config();
        let mut second = duplicate["profiles"][0].clone();
        second["id"] = json!("second");
        duplicate["profiles"].as_array_mut().unwrap().push(second);
        assert!(parse(duplicate).is_err());
        for (pointer, value) in [
            ("/schema_version", json!(2)),
            ("/profiles/0/vmo_kts", json!(-1)),
            ("/profiles/0/source", json!("")),
            ("/profiles/0/flap_detents/1/ratio", json!(0.999)),
            ("/profiles/0/flap_detents/1/limit_kts", Value::Null),
        ] {
            let mut bad = config();
            *bad.pointer_mut(pointer).unwrap() = value;
            assert!(parse(bad).is_err(), "{pointer}");
        }
        let mut typo = config();
        typo["profiles"][0]["vmo_mps"] = json!(100);
        assert!(parse(typo).is_err());
    }
}
