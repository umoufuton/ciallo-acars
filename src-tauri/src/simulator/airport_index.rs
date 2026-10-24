//! Effective airport selection and spherical runway-footprint queries.
//! This does not classify terrain outside a runway or load scenery_packs.ini.
use super::airports::{Airport, AirportFile, Runway};
use std::{collections::HashSet, io};

const EARTH_RADIUS_M: f64 = 6_371_008.8;
const MAX_LENGTH_M: f64 = 20_000.0;
const MAX_WIDTH_M: f64 = 2_000.0;

#[derive(Clone, Copy)]
struct Vector(f64, f64, f64);
impl Vector {
    fn point(latitude: f64, longitude: f64) -> Option<Self> {
        if !latitude.is_finite()
            || !longitude.is_finite()
            || !(-90.0..=90.0).contains(&latitude)
            || !(-180.0..=180.0).contains(&longitude)
        {
            return None;
        }
        let (lat, lon) = (latitude.to_radians(), longitude.to_radians());
        Some(Self(
            lat.cos() * lon.cos(),
            lat.cos() * lon.sin(),
            lat.sin(),
        ))
    }
    fn dot(self, b: Self) -> f64 {
        self.0 * b.0 + self.1 * b.1 + self.2 * b.2
    }
    fn cross(self, b: Self) -> Self {
        Self(
            self.1 * b.2 - self.2 * b.1,
            self.2 * b.0 - self.0 * b.2,
            self.0 * b.1 - self.1 * b.0,
        )
    }
    fn scale(self, scale: f64) -> Self {
        Self(self.0 * scale, self.1 * scale, self.2 * scale)
    }
}

struct Footprint {
    start: Vector,
    tangent: Vector,
    normal: Vector,
    length_m: f64,
    half_width_m: f64,
}
impl Footprint {
    fn new(runway: &Runway) -> Option<Self> {
        let a = Vector::point(runway.ends[0].latitude, runway.ends[0].longitude)?;
        let b = Vector::point(runway.ends[1].latitude, runway.ends[1].longitude)?;
        let cross = a.cross(b);
        let magnitude = cross.dot(cross).sqrt();
        let length = magnitude.atan2(a.dot(b)) * EARTH_RADIUS_M;
        if !length.is_finite()
            || !(1.0..=MAX_LENGTH_M).contains(&length)
            || !runway.width_m.is_finite()
            || !(1.0..=MAX_WIDTH_M).contains(&runway.width_m)
            || runway.ends.iter().any(|e| {
                !e.displaced_threshold_m.is_finite()
                    || e.displaced_threshold_m < 0.0
                    || e.displaced_threshold_m > length
            })
            || runway
                .ends
                .iter()
                .map(|e| e.displaced_threshold_m)
                .sum::<f64>()
                > length
        {
            return None;
        }
        let normal = cross.scale(1.0 / magnitude);
        Some(Self {
            start: a,
            tangent: normal.cross(a),
            normal,
            length_m: length,
            half_width_m: runway.width_m / 2.0,
        })
    }
    fn contains(&self, point: Vector) -> bool {
        let across = point.dot(self.normal).clamp(-1.0, 1.0).asin() * EARTH_RADIUS_M;
        let along = point.dot(self.tangent).atan2(point.dot(self.start)) * EARTH_RADIUS_M;
        // Tiny numerical tolerance, not a configurable operational runway margin.
        across.abs() <= self.half_width_m + 1e-6 && along >= -1e-6 && along <= self.length_m + 1e-6
    }
}

pub struct EffectiveAirport {
    pub airport: Airport,
    pub source: String,
}
struct IndexedRunway {
    airport: usize,
    runway: usize,
    start_latitude: f64,
    footprint: Footprint,
}
pub struct AirportIndex {
    airports: Vec<EffectiveAirport>,
    runways: Vec<IndexedRunway>,
}
pub struct RunwayMatch<'a> {
    pub airport: &'a EffectiveAirport,
    pub runway: &'a Runway,
}

impl AirportIndex {
    pub fn resolve_landing(
        &self,
        planned: &str,
        latitude: f64,
        longitude: f64,
        radius_nm: f64,
    ) -> Result<crate::navdata::LandingAirportResolution, String> {
        use crate::navdata::{LandingAirportCandidate, LandingAirportResolution};
        let point = Vector::point(latitude, longitude).ok_or("Invalid landing coordinates")?;
        if !radius_nm.is_finite() || radius_nm < 0.0 {
            return Err("Invalid airport search radius".into());
        }
        let mut candidates = Vec::new();
        for entry in &self.airports {
            let airport = &entry.airport;
            let Some(icao) = &airport.icao else {
                continue;
            };
            let Some((lat, lon)) = airport.datum_latitude.zip(airport.datum_longitude) else {
                continue;
            };
            let Some(reference) = Vector::point(lat, lon) else {
                continue;
            };
            let cross = point.cross(reference);
            let distance_nm =
                cross.dot(cross).sqrt().atan2(point.dot(reference)) * EARTH_RADIUS_M / 1852.0;
            candidates.push(LandingAirportCandidate {
                icao: icao.to_uppercase(),
                name: Some(airport.name.clone()),
                distance_nm,
            });
        }
        let planned_code = planned.trim().to_uppercase();
        let planned_matches: Vec<_> = candidates
            .iter()
            .filter(|c| c.icao == planned_code)
            .collect();
        if self
            .airports
            .iter()
            .filter(|a| {
                a.airport
                    .icao
                    .as_ref()
                    .is_some_and(|c| c.eq_ignore_ascii_case(&planned_code))
            })
            .count()
            > 1
        {
            return Err("Ambiguous planned ICAO in X-Plane scenery".into());
        }
        let planned_airport = planned_matches.first().map(|c| (*c).clone());
        let nearest = candidates
            .iter()
            .filter(|c| c.distance_nm <= radius_nm)
            .min_by(|a, b| a.distance_nm.total_cmp(&b.distance_nm));
        if let Some(nearest) = nearest {
            if self
                .airports
                .iter()
                .filter(|a| {
                    a.airport
                        .icao
                        .as_ref()
                        .is_some_and(|c| c.eq_ignore_ascii_case(&nearest.icao))
                })
                .count()
                > 1
            {
                return Err("Ambiguous landing ICAO in X-Plane scenery".into());
            }
        }
        Ok(LandingAirportResolution {
            planned_airport,
            nearest_airport: nearest.cloned(),
        })
    }

    /// Only classify positions close to a loaded land runway. Absence of nearby
    /// geometry is unknown, never proof of an off-runway position worldwide.
    pub fn runway_membership(&self, latitude: f64, longitude: f64) -> Option<bool> {
        let point = Vector::point(latitude, longitude)?;
        const VICINITY_M: f64 = 2000.0;
        let margin = ((MAX_LENGTH_M + MAX_WIDTH_M + VICINITY_M) / EARTH_RADIUS_M).to_degrees();
        let from = self
            .runways
            .partition_point(|r| r.start_latitude < latitude - margin);
        let to = self
            .runways
            .partition_point(|r| r.start_latitude <= latitude + margin);
        let mut nearby = false;
        for runway in &self.runways[from..to] {
            let f = &runway.footprint;
            if f.contains(point) {
                return Some(true);
            }
            let across = point.dot(f.normal).clamp(-1.0, 1.0).asin().abs() * EARTH_RADIUS_M;
            let along = point.dot(f.tangent).atan2(point.dot(f.start)) * EARTH_RADIUS_M;
            let beyond_end = if along < 0.0 {
                -along
            } else {
                (along - f.length_m).max(0.0)
            };
            let beyond_side = (across - f.half_width_m).max(0.0);
            nearby |= beyond_end.hypot(beyond_side) <= VICINITY_M;
        }
        nearby.then_some(false)
    }

    pub fn airports(&self) -> &[EffectiveAirport] {
        &self.airports
    }

    /// Callers provide files from highest to lowest scenery priority.
    /// The entire airport wins, even if the winning definition has no land runways.
    pub fn from_priority(
        files: impl IntoIterator<Item = (String, AirportFile)>,
    ) -> io::Result<Self> {
        let mut result = Self {
            airports: Vec::new(),
            runways: Vec::new(),
        };
        let mut ids = HashSet::new();
        for (source, file) in files {
            for airport in file.airports {
                if !ids.insert(airport.id.clone()) {
                    continue;
                }
                let airport_index = result.airports.len();
                for (runway_index, runway) in airport.runways.iter().enumerate() {
                    let footprint = Footprint::new(runway).ok_or_else(|| {
                        io::Error::new(
                            io::ErrorKind::InvalidData,
                            format!("Invalid runway geometry in {} ({source})", airport.id),
                        )
                    })?;
                    result.runways.push(IndexedRunway {
                        airport: airport_index,
                        runway: runway_index,
                        start_latitude: runway.ends[0].latitude,
                        footprint,
                    });
                }
                result.airports.push(EffectiveAirport {
                    airport,
                    source: source.clone(),
                });
            }
        }
        result
            .runways
            .sort_by(|a, b| a.start_latitude.total_cmp(&b.start_latitude));
        Ok(result)
    }

    /// None means invalid coordinates; Some(empty) means no matching loaded runway.
    /// Neither result establishes a ground surface type or database completeness.
    pub fn runways_at(&self, latitude: f64, longitude: f64) -> Option<Vec<RunwayMatch<'_>>> {
        let point = Vector::point(latitude, longitude)?;
        let margin = ((MAX_LENGTH_M + MAX_WIDTH_M) / EARTH_RADIUS_M).to_degrees();
        let from = self
            .runways
            .partition_point(|r| r.start_latitude < latitude - margin);
        let to = self
            .runways
            .partition_point(|r| r.start_latitude <= latitude + margin);
        Some(
            self.runways[from..to]
                .iter()
                .filter(|r| r.footprint.contains(point))
                .map(|r| {
                    let airport = &self.airports[r.airport];
                    RunwayMatch {
                        airport,
                        runway: &airport.airport.runways[r.runway],
                    }
                })
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::super::airports::parse;
    use super::*;
    fn file(id: &str, lon_a: f64, lon_b: f64) -> AirportFile {
        let body = format!("I\n1200 synthetic\n1 0 0 0 {id} Test\n100 40 1 0 0.25 0 2 1 09 0 {lon_a} 100 50 2 0 0 1 27 0 {lon_b} 100 50 2 0 0 1\n99\n");
        parse(body.as_bytes()).unwrap()
    }

    #[test]
    fn pavement_contains_displaced_threshold_area_but_not_blast_pad_or_sides() {
        let index =
            AirportIndex::from_priority([("test".into(), file("TEST", 0.0, 0.02))]).unwrap();
        for (lat, lon, inside) in [
            (0.0, 0.0, true),
            (0.0, 0.0001, true),
            (0.0, 0.01, true),
            (0.0, 0.02, true),
            (0.0, -0.0001, false),
            (0.0, 0.0201, false),
            (0.0003, 0.01, false),
        ] {
            assert_eq!(
                !index.runways_at(lat, lon).unwrap().is_empty(),
                inside,
                "{lat},{lon}"
            );
        }
        assert!(index.runways_at(f64::NAN, 0.0).is_none());
        assert!(index.runways_at(0.0, 181.0).is_none());
    }

    #[test]
    fn antimeridian_and_reversed_endpoints_have_identical_footprints() {
        for (a, b) in [(179.99, -179.99), (-179.99, 179.99)] {
            let index = AirportIndex::from_priority([("test".into(), file("TEST", a, b))]).unwrap();
            assert_eq!(index.runways_at(0.0, 180.0).unwrap().len(), 1);
            assert_eq!(index.runways_at(0.0, -180.0).unwrap().len(), 1);
            assert!(index.runways_at(0.0, 0.0).unwrap().is_empty());
        }
    }

    #[test]
    fn higher_priority_replaces_whole_airport_including_empty_definitions() {
        let mut high = file("TEST", 0.0, 0.02);
        high.airports[0].runways.clear();
        let index = AirportIndex::from_priority([
            ("custom".into(), high),
            ("default".into(), file("TEST", 0.0, 0.02)),
        ])
        .unwrap();
        assert_eq!(index.airports.len(), 1);
        assert_eq!(index.airports[0].source, "custom");
        assert!(index.runways_at(0.0, 0.01).unwrap().is_empty());
        let moved = AirportIndex::from_priority([
            ("custom".into(), file("TEST", 1.0, 1.02)),
            ("default".into(), file("TEST", 0.0, 0.02)),
        ])
        .unwrap();
        assert!(moved.runways_at(0.0, 0.01).unwrap().is_empty());
        let hits = moved.runways_at(0.0, 1.01).unwrap();
        assert_eq!(hits[0].airport.source, "custom");
        assert_eq!(hits[0].runway.surface_code, 1);
    }

    #[test]
    fn invalid_geometry_cannot_produce_a_partially_trusted_index() {
        assert!(AirportIndex::from_priority([("bad".into(), file("TEST", 0.0, 10.0))]).is_err());
        let mut bad = file("TEST", 0.0, 0.02);
        bad.airports[0].runways[0].ends[0].displaced_threshold_m = 9999.0;
        assert!(AirportIndex::from_priority([("bad".into(), bad)]).is_err());
    }

    #[test]
    fn off_runway_is_only_known_in_the_vicinity_of_loaded_geometry() {
        let index =
            AirportIndex::from_priority([("test".into(), file("TEST", 0.0, 0.02))]).unwrap();
        assert_eq!(index.runway_membership(0.0, 0.01), Some(true));
        assert_eq!(index.runway_membership(0.001, 0.01), Some(false));
        assert_eq!(index.runway_membership(10.0, 0.01), None);
        assert_eq!(index.runway_membership(f64::NAN, 0.0), None);
    }
}
