//! Read-only apt.dat import primitives. Not yet wired to surface classification.
//! Row 100 endpoints describe pavement ends, not displaced landing thresholds.
use std::io::{self, BufRead, Read};

#[derive(Debug, Clone, PartialEq)]
pub struct RunwayEnd {
    pub designator: String,
    pub latitude: f64,
    pub longitude: f64,
    pub displaced_threshold_m: f64,
    pub blast_pad_m: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Runway {
    pub width_m: f64,
    /// Native apt.dat code, never a SimConnect surface enum.
    pub surface_code: u32,
    pub ends: [RunwayEnd; 2],
}

#[derive(Debug, Clone, PartialEq)]
pub struct Airport {
    /// Scenery replacement key, distinct from ICAO.
    pub id: String,
    pub icao: Option<String>,
    pub name: String,
    pub elevation_ft: f64,
    pub datum_latitude: Option<f64>,
    pub datum_longitude: Option<f64>,
    pub kind: u32,
    pub runways: Vec<Runway>,
}

#[derive(Debug)]
pub struct AirportFile {
    pub version: u32,
    pub airports: Vec<Airport>,
}

fn invalid(line: usize, message: &str) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        format!("apt.dat line {line}: {message}"),
    )
}

fn number(fields: &[&str], index: usize, low: f64, high: f64, line: usize) -> io::Result<f64> {
    fields
        .get(index)
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite() && (low..=high).contains(n))
        .ok_or_else(|| invalid(line, "invalid numeric field"))
}

fn end(fields: &[&str], index: usize, line: usize) -> io::Result<RunwayEnd> {
    let designator = fields
        .get(index)
        .filter(|s| (2..=3).contains(&s.len()))
        .ok_or_else(|| invalid(line, "invalid runway designator"))?;
    Ok(RunwayEnd {
        designator: designator.to_string(),
        latitude: number(fields, index + 1, -90.0, 90.0, line)?,
        longitude: number(fields, index + 2, -180.0, 180.0, line)?,
        displaced_threshold_m: number(fields, index + 3, 0.0, 100_000.0, line)?,
        blast_pad_m: number(fields, index + 4, 0.0, 100_000.0, line)?,
    })
}

pub fn parse(mut reader: impl BufRead) -> io::Result<AirportFile> {
    let mut result = AirportFile {
        version: 0,
        airports: Vec::new(),
    };
    let mut current: Option<Airport> = None;
    let mut seen_ids = std::collections::HashSet::new();
    let mut stage = 0;
    let mut line_number = 0;
    let mut buffer = String::new();
    loop {
        buffer.clear();
        // Bound even unrecognized scenery rows; a missing newline cannot allocate the file.
        let count = reader.by_ref().take(65_537).read_line(&mut buffer)?;
        line_number += 1;
        if count == 0 {
            return Err(invalid(line_number, "missing end-of-file row 99"));
        }
        if count > 65_536 {
            return Err(invalid(line_number, "row exceeds 64 KiB"));
        }
        let row = buffer.trim().trim_start_matches('\u{feff}');
        if row.is_empty() {
            continue;
        }
        let fields: Vec<_> = row.split_whitespace().collect();
        if stage == 0 {
            if row != "I" && row != "A" {
                return Err(invalid(line_number, "invalid platform header"));
            }
            stage = 1;
            continue;
        }
        if stage == 1 {
            result.version = fields[0]
                .parse()
                .map_err(|_| invalid(line_number, "invalid version"))?;
            if ![850, 1000, 1050, 1100, 1130, 1200].contains(&result.version) {
                return Err(invalid(line_number, "unsupported format version"));
            }
            stage = 2;
            continue;
        }
        let code: u32 = fields[0]
            .parse()
            .map_err(|_| invalid(line_number, "invalid row code"))?;
        match code {
            1 | 16 | 17 => {
                if fields.len() < 6 {
                    return Err(invalid(line_number, "truncated airport header"));
                }
                if let Some(airport) = current.take() {
                    result.airports.push(airport);
                }
                let id = fields[4];
                if id.is_empty() || id.len() > 7 || !seen_ids.insert(id.to_string()) {
                    return Err(invalid(line_number, "invalid or duplicate airport ID"));
                }
                if seen_ids.len() > 100_000 {
                    return Err(invalid(line_number, "airport limit exceeded"));
                }
                current = Some(Airport {
                    id: id.to_string(),
                    icao: None,
                    datum_latitude: None,
                    datum_longitude: None,
                    name: fields[5..].join(" "),
                    kind: code,
                    elevation_ft: number(&fields, 1, -2000.0, 40_000.0, line_number)?,
                    runways: Vec::new(),
                });
            }
            100 => {
                let airport = current
                    .as_mut()
                    .ok_or_else(|| invalid(line_number, "runway before airport"))?;
                if fields.len() != 26 {
                    return Err(invalid(line_number, "invalid land runway field count"));
                }
                let a = end(&fields, 8, line_number)?;
                let b = end(&fields, 17, line_number)?;
                if a.designator == b.designator
                    || (a.latitude == b.latitude && a.longitude == b.longitude)
                {
                    return Err(invalid(line_number, "degenerate runway"));
                }
                if airport.runways.len() >= 256 {
                    return Err(invalid(line_number, "runway limit exceeded"));
                }
                airport.runways.push(Runway {
                    width_m: number(&fields, 1, 1.0, 2000.0, line_number)?,
                    surface_code: fields[2]
                        .parse()
                        .map_err(|_| invalid(line_number, "invalid surface code"))?,
                    ends: [a, b],
                });
            }
            1302 if matches!(fields.get(1), Some(&"datum_lat") | Some(&"datum_lon")) => {
                let airport = current
                    .as_mut()
                    .ok_or_else(|| invalid(line_number, "metadata before airport"))?;
                if fields.len() != 3 {
                    return Err(invalid(line_number, "invalid airport datum"));
                }
                let (slot, bound) = if fields[1] == "datum_lat" {
                    (&mut airport.datum_latitude, 90.0)
                } else {
                    (&mut airport.datum_longitude, 180.0)
                };
                if slot.is_some() {
                    return Err(invalid(line_number, "duplicate airport datum"));
                }
                *slot = Some(number(&fields, 2, -bound, bound, line_number)?);
            }
            1302 if fields.get(1) == Some(&"icao_code") => {
                let airport = current
                    .as_mut()
                    .ok_or_else(|| invalid(line_number, "metadata before airport"))?;
                if fields.len() != 3 || fields[2].len() > 7 || airport.icao.is_some() {
                    return Err(invalid(line_number, "invalid or duplicate ICAO metadata"));
                }
                airport.icao = Some(fields[2].to_string());
            }
            99 => {
                if let Some(airport) = current {
                    result.airports.push(airport);
                }
                return Ok(result);
            }
            // Water runways, helipads, taxi surfaces and other rows are not land runways.
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const RUNWAY: &str =
        "100 45 1 0 0.25 0 2 1 09 30.0 120.0 150 20 2 0 0 1 27 30.0 120.03 0 30 2 0 0 1";
    fn file(version: u32, body: &str) -> String {
        format!("I\n{version} test data\n{body}\n99\n")
    }

    #[test]
    fn xp11_and_xp12_preserve_pavement_thresholds_and_distinct_airport_identifiers() {
        for version in [1100, 1130, 1200] {
            let content = file(
                version,
                &format!("1 100 0 0 XTEST Synthetic Airport\n{RUNWAY}\n1302 icao_code ZZZZ"),
            );
            let data = parse(content.as_bytes()).unwrap();
            assert_eq!(data.version, version);
            let airport = &data.airports[0];
            assert_eq!(airport.id, "XTEST");
            assert_eq!(airport.icao.as_deref(), Some("ZZZZ"));
            let runway = &airport.runways[0];
            assert_eq!(runway.width_m, 45.0);
            assert_eq!(runway.ends[0].longitude, 120.0);
            assert_eq!(runway.ends[0].displaced_threshold_m, 150.0);
            assert_eq!(runway.ends[1].blast_pad_m, 30.0);
        }
    }

    #[test]
    fn airport_boundaries_and_non_land_features_do_not_leak_runways() {
        let content = file(1200, &format!("1 0 0 0 TEST First\n{RUNWAY}\n16 0 0 0 WATER Second\n101 ignored\n17 0 0 0 HELI Third\n102 ignored"));
        let data = parse(content.as_bytes()).unwrap();
        assert_eq!(data.airports.len(), 3);
        assert!(data.airports[0].icao.is_none());
        assert!(data.airports[1].runways.is_empty());
        assert!(data.airports[2].runways.is_empty());
    }

    #[test]
    fn corrupted_geometry_and_truncated_files_fail_without_partial_results() {
        for runway in [
            RUNWAY.replace("30.0", "NaN"),
            RUNWAY.replace("120.03", "181"),
            "100 45 1".into(),
        ] {
            assert!(parse(file(1200, &format!("1 0 0 0 TEST Test\n{runway}")).as_bytes()).is_err());
        }
        assert!(parse(file(1300, "").as_bytes()).is_err());
        assert!(parse(b"I\n1200 test\n1 0 0 0 TEST Test\n".as_slice()).is_err());
        assert!(parse(file(1200, &"x".repeat(65_537)).as_bytes()).is_err());
        assert!(parse(file(1200, "1 0 0 0 TEST Test\n1 0 0 0 TEST Duplicate").as_bytes()).is_err());
    }
}
