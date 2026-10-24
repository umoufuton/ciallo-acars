//! Landing airport resolution shared by simulator transports.
use crate::models::flight_event::{EventKind, EventPayload, FlightEvent};
use chrono::{DateTime, Utc};
use tauri::AppHandle;

const DIVERSION_DESTINATION_RADIUS_NM: f64 = 5.0;
const DIVERSION_NEAREST_AIRPORT_RADIUS_NM: f64 = 15.0;

pub fn detect_diverted_landing(
    app_handle: &AppHandle,
    planned_arrival_icao: &str,
    landing_lat: f64,
    landing_lon: f64,
    landed_at: DateTime<Utc>,
) -> Result<Option<FlightEvent>, String> {
    let resolution = crate::navdata::navdata_resolve_landing_airport(
        app_handle,
        planned_arrival_icao,
        landing_lat,
        landing_lon,
        DIVERSION_NEAREST_AIRPORT_RADIUS_NM,
    )?;

    event_from_resolution(
        resolution,
        landing_lat,
        landing_lon,
        landed_at,
        "local_navdata_airports",
    )
}

#[cfg(test)]
mod tests {
    use super::super::{airport_index::AirportIndex, airports};
    use super::*;
    fn index(extra: &str) -> AirportIndex {
        let text = format!("I\n1200 synthetic\n1 0 0 0 INTERN Planned\n1302 icao_code PLAN\n1302 datum_lat 0\n1302 datum_lon 0\n1 0 0 0 OTHER Actual\n1302 icao_code ALTN\n1302 datum_lat 0\n1302 datum_lon 1\n{extra}\n99\n");
        AirportIndex::from_priority([("test".into(), airports::parse(text.as_bytes()).unwrap())])
            .unwrap()
    }
    #[test]
    fn xplane_reference_points_produce_existing_diverted_payload_and_source() {
        let index = index("");
        let at = Utc::now();
        assert!(detect_xplane_diversion(&index, "PLAN", 0.0, 0.0, at)
            .unwrap()
            .is_none());
        let event = detect_xplane_diversion(&index, "PLAN", 0.0, 1.0, at)
            .unwrap()
            .unwrap();
        assert_eq!(event.kind, EventKind::Diverted);
        let value = serde_json::to_value(event.payload).unwrap();
        assert_eq!(value["planned_arrival_icao"], "PLAN");
        assert_eq!(value["actual_arrival_icao"], "ALTN");
        assert_eq!(value["destination_radius_nm"], 5.0);
        assert_eq!(value["nearest_search_radius_nm"], 15.0);
        assert_eq!(value["detection_source"], "xplane_apt_dat_airports");
        assert!(value["distance_from_planned_nm"].as_f64().unwrap() > 60.0);
    }
    #[test]
    fn missing_or_ambiguous_icao_is_not_replaced_with_internal_identifiers() {
        let at = Utc::now();
        assert!(
            detect_xplane_diversion(&index(""), "INTERN", 0.0, 1.0, at)
                .unwrap()
                .is_none()
        );
        let duplicate = index("1 0 0 0 DUP Duplicate\n1302 icao_code PLAN");
        assert!(detect_xplane_diversion(&duplicate, "PLAN", 0.0, 1.0, at).is_err());
        let missing = index("1 0 0 0 NOREF No reference\n1302 icao_code MISS");
        assert!(detect_xplane_diversion(&missing, "MISS", 0.0, 1.0, at)
            .unwrap()
            .is_none());
    }
    #[test]
    fn no_nearby_airport_keeps_unknown_destination_and_native_boundary_is_unchanged() {
        let at = Utc::now();
        let event = detect_xplane_diversion(&index(""), "PLAN", 0.0, 3.0, at)
            .unwrap()
            .unwrap();
        assert!(serde_json::to_value(event.payload).unwrap()["actual_arrival_icao"].is_null());
        for (distance, expected) in [(5.0, false), (5.0001, true)] {
            let resolution = crate::navdata::LandingAirportResolution {
                planned_airport: Some(crate::navdata::LandingAirportCandidate {
                    icao: "PLAN".into(),
                    name: None,
                    distance_nm: distance,
                }),
                nearest_airport: None,
            };
            assert_eq!(
                event_from_resolution(resolution, 0.0, 1.0, at, "local_navdata_airports")
                    .unwrap()
                    .is_some(),
                expected
            );
        }
    }
}

pub fn detect_xplane_diversion(
    index: &super::airport_index::AirportIndex,
    planned: &str,
    latitude: f64,
    longitude: f64,
    at: DateTime<Utc>,
) -> Result<Option<FlightEvent>, String> {
    let resolution = index.resolve_landing(
        planned,
        latitude,
        longitude,
        DIVERSION_NEAREST_AIRPORT_RADIUS_NM,
    )?;
    event_from_resolution(
        resolution,
        latitude,
        longitude,
        at,
        "xplane_apt_dat_airports",
    )
}

fn event_from_resolution(
    resolution: crate::navdata::LandingAirportResolution,
    landing_lat: f64,
    landing_lon: f64,
    landed_at: DateTime<Utc>,
    source: &str,
) -> Result<Option<FlightEvent>, String> {
    let Some(planned_airport) = resolution.planned_airport else {
        return Ok(None);
    };

    if planned_airport.distance_nm <= DIVERSION_DESTINATION_RADIUS_NM {
        return Ok(None);
    }

    let actual_airport = resolution.nearest_airport;
    let (actual_icao, actual_name, actual_distance) = match actual_airport {
        Some(airport) => (Some(airport.icao), airport.name, Some(airport.distance_nm)),
        None => (None, None, None),
    };

    let planned_icao = planned_airport.icao.clone();
    let description = match (&actual_icao, actual_distance) {
        (Some(actual_icao), Some(distance)) => format!(
            "Diverted from {planned_icao} to {actual_icao}: landing position was {:.1} nm from planned destination and {:.1} nm from the detected airport.",
            planned_airport.distance_nm,
            distance
        ),
        _ => format!(
            "Diverted from {planned_icao}: landing position was {:.1} nm from planned destination; no airport was detected within {:.0} nm.",
            planned_airport.distance_nm,
            DIVERSION_NEAREST_AIRPORT_RADIUS_NM
        ),
    };

    Ok(Some(FlightEvent::new(
        EventKind::Diverted,
        description,
        landed_at,
        EventPayload::Diverted {
            planned_arrival_icao: planned_icao,
            actual_arrival_icao: actual_icao,
            actual_airport_name: actual_name,
            distance_from_planned_nm: planned_airport.distance_nm,
            distance_to_actual_nm: actual_distance,
            landing_latitude: landing_lat,
            landing_longitude: landing_lon,
            destination_radius_nm: DIVERSION_DESTINATION_RADIUS_NM,
            nearest_search_radius_nm: DIVERSION_NEAREST_AIRPORT_RADIUS_NM,
            detection_source: source.to_string(),
        },
    )))
}
