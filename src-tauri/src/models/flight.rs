use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    flight_event::FlightEvent, flight_phase::FlightPhase, position_report::PositionReport,
};

/// Static metadata about the sim environment, captured once at flight start.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SimEnvironment {
    /// e.g. "Microsoft Flight Simulator 2020", "X-Plane 12"
    pub simulator: String,

    /// Simulator version string, e.g. "1.37.10.0"
    pub simulator_version: String,

    /// ICAO aircraft type code, e.g. "A320"
    pub aircraft_type: String,

    /// Full aircraft title as reported by the sim, e.g. "Airbus A320neo FlyByWire"
    pub aircraft_title: String,

    /// Livery / paint name if available, e.g. "Air China B-1085"
    pub livery: Option<String>,

    /// Add-on / developer name, e.g. "FlyByWire Simulations"
    pub addon_name: Option<String>,

    /// OS name + version, e.g. "Windows 11 Pro 23H2"
    pub os: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Flight {
    pub id: Uuid,
    pub bid_id: Option<String>,
    pub flight_number: String,
    pub departure_icao: String,
    pub arrival_icao: String,
    pub aircraft_icao: String,
    pub network: NetworkType,

    /// Sim environment captured at flight start.
    pub environment: SimEnvironment,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monitoring_evidence: Option<MonitoringEvidence>,

    // Times
    pub scheduled_off: DateTime<Utc>,
    pub actual_off: Option<DateTime<Utc>>,
    pub actual_on: Option<DateTime<Utc>>,
    pub actual_in: Option<DateTime<Utc>>,

    // Flight data summary
    pub phase: FlightPhase,
    pub fuel_used: f64,
    pub distance: f64,
    pub max_altitude: f64,
    pub cruise_altitude: f64,
    pub planned_cruise_altitude: f64,

    // Landing quality
    pub landing_vs: Option<f64>,
    pub landing_g: Option<f64>,

    // Complete trajectory
    pub position_reports: Vec<PositionReport>,
    pub events: Vec<FlightEvent>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum NetworkType {
    Vatsim,
    Ivao,
    Offline,
}

impl Flight {
    pub fn new(
        flight_number: String,
        departure_icao: String,
        arrival_icao: String,
        aircraft_icao: String,
        network: NetworkType,
        scheduled_off: DateTime<Utc>,
        planned_cruise_altitude: f64,
    ) -> Self {
        Self {
            id: Uuid::new_v4(),
            bid_id: None,
            flight_number,
            departure_icao,
            arrival_icao,
            aircraft_icao,
            network,
            environment: SimEnvironment::default(),
            monitoring_evidence: None,
            scheduled_off,
            actual_off: None,
            actual_on: None,
            actual_in: None,
            phase: FlightPhase::Preflight,
            fuel_used: 0.0,
            distance: 0.0,
            max_altitude: 0.0,
            cruise_altitude: 0.0,
            planned_cruise_altitude,
            landing_vs: None,
            landing_g: None,
            position_reports: Vec::new(),
            events: Vec::new(),
        }
    }
}

/// Bounded cumulative evidence; recovery must not erase earlier missing coverage.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonitoringEvidence {
    pub source: String,
    pub first_observed_at: DateTime<Utc>,
    pub last_observed_at: DateTime<Utc>,
    pub observed_frames: u64,
    pub usable_frames: u64,
    pub suspended_frames: u64,
    pub discontinuities: u64,
    /// Transport closures observed without requiring a subsequent telemetry frame.
    #[serde(default)]
    pub connection_interruptions: u64,
    pub complete_event_coverage: bool,
    pub partial_events: Vec<super::flight_event::EventKind>,
    pub unavailable_events: Vec<super::flight_event::EventKind>,
}

impl MonitoringEvidence {
    pub fn new(source: &str, now: DateTime<Utc>) -> Self {
        Self { source: source.into(), first_observed_at: now, last_observed_at: now,
            observed_frames: 0, usable_frames: 0, suspended_frames: 0, discontinuities: 0,
            connection_interruptions: 0,
            complete_event_coverage: true, partial_events: Vec::new(), unavailable_events: Vec::new() }
    }
}
