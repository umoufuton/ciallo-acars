mod flight;
mod models;
mod navdata;
mod simconnect;
mod simulator;
#[cfg(test)]
mod simulator_session_tests;
mod vatsim;

use flight::tracker::FlightTracker;
use models::flight::{NetworkType, SimEnvironment};
use models::flight_event::{EventKind, EventPayload, FlightEvent};
use models::flight_phase::FlightPhase;
use parking_lot::Mutex;
use reqwest::Method;
use reqwest::Response;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::error::Error as StdError;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

const DEFAULT_BACKEND_API_BASE_URL: &str = "https://api.virtualcca.org/api";
const LOGIN_WINDOW_WIDTH: f64 = 1440.0;
const LOGIN_WINDOW_HEIGHT: f64 = 900.0;

fn normalize_backend_api_base_url(value: &str) -> Option<String> {
    let normalized = value.trim().trim_end_matches('/').to_string();
    if normalized.is_empty() {
        return None;
    }

    if normalized.ends_with("/api") {
        Some(normalized)
    } else {
        Some(format!("{normalized}/api"))
    }
}

fn backend_api_base_url() -> String {
    std::env::var("CIALLO_API_BASE_URL")
        .ok()
        .and_then(|value| normalize_backend_api_base_url(&value))
        .or_else(|| {
            std::env::var("VITE_API_BASE_URL")
                .ok()
                .and_then(|value| normalize_backend_api_base_url(&value))
        })
        .unwrap_or_else(|| DEFAULT_BACKEND_API_BASE_URL.to_string())
}

#[tauri::command]
fn get_backend_api_base_url() -> String {
    backend_api_base_url()
}

#[tauri::command]
fn debug_log(label: String, payload: serde_json::Value) {
    println!("[{label}] {payload}");
}

#[tauri::command]
fn set_window_auth_mode(window: tauri::Window, authenticated: bool) -> Result<(), String> {
    if authenticated {
        window
            .set_resizable(true)
            .map_err(|err| format!("Failed to enable window resizing: {err}"))?;
        window
            .set_maximizable(true)
            .map_err(|err| format!("Failed to enable window maximizing: {err}"))?;
        return Ok(());
    }

    if window.is_maximized().unwrap_or(false) {
        window
            .unmaximize()
            .map_err(|err| format!("Failed to unmaximize login window: {err}"))?;
    }

    window
        .set_resizable(false)
        .map_err(|err| format!("Failed to disable login window resizing: {err}"))?;
    window
        .set_maximizable(false)
        .map_err(|err| format!("Failed to disable login window maximizing: {err}"))?;
    window
        .set_size(tauri::LogicalSize::new(
            LOGIN_WINDOW_WIDTH,
            LOGIN_WINDOW_HEIGHT,
        ))
        .map_err(|err| format!("Failed to restore login window size: {err}"))?;
    window
        .center()
        .map_err(|err| format!("Failed to center login window: {err}"))?;

    Ok(())
}

#[derive(Clone)]
pub(crate) enum SimulatorCommand {
    Connect,
    Disconnect,
}

pub(crate) struct AppState {
    // Acquire before any simulator/tracker locks when publishing a transition
    // or starting a flight. Never hold it across await or worker shutdown.
    pub simulator_transition: Arc<Mutex<()>>,
    pub monitor_worker: tokio::sync::Mutex<simulator::worker::Worker<SimulatorCommand>>,
    pub xplane_monitor: Arc<Mutex<simulator::xplane_monitor::XPlaneMonitor>>,
    pub monitoring: Arc<Mutex<Option<simulator::xplane_monitor::MonitoringState>>>,
    pub is_connected: Arc<Mutex<bool>>,
    pub sim_environment: Arc<Mutex<Option<SimEnvironment>>>,
    pub flight_tracker: Arc<Mutex<Option<FlightTracker>>>,
}

#[derive(Debug, Clone, Copy)]
struct LandingNotificationMetrics {
    vertical_speed_fpm: f64,
    g_force: f64,
    pitch_degrees: f64,
    flaps_index: Option<i32>,
    ground_speed_kts: f64,
}

fn show_acars_notification(app_handle: &tauri::AppHandle, title: &str, body: &str) {
    if let Err(err) = app_handle
        .notification()
        .builder()
        .title(title)
        .body(body)
        .show()
    {
        eprintln!("Failed to show ACARS notification: {err}");
    }
}

pub(crate) fn notify_acars_monitoring_started(app_handle: &tauri::AppHandle) {
    show_acars_notification(
        app_handle,
        "飞行记录已开始",
        "CIALLO正在后台记录飞行日志，祝您飞行愉快~",
    );
}

pub(crate) fn notify_acars_landed(
    app_handle: &tauri::AppHandle,
    arrival_icao: &str,
    events: &[FlightEvent],
    landed_event: &FlightEvent,
) {
    let landing_distance_m = landed_distance_m(landed_event).unwrap_or(0.0);
    let metrics = match events.iter().find(|event| event.kind == EventKind::Touchdown) {
        Some(primary) => touchdown_metrics(primary),
        None => events.iter().rev().find_map(touchdown_metrics),
    };
    let title = format!("已到达{}", arrival_icao.trim().to_uppercase());
    let body = match metrics {
        Some(metrics) => format!(
            "着陆数据：接地率 {:+.0} fpm、G值 {:.2} G、pitch {:.1}°、襟翼 {}、GS {:.0} kt、着陆距离 {:.0} m",
            metrics.vertical_speed_fpm,
            metrics.g_force,
            metrics.pitch_degrees,
            metrics.flaps_index.map(|index| index.to_string()).unwrap_or_else(|| "未知".into()),
            metrics.ground_speed_kts,
            landing_distance_m,
        ),
        None => format!(
            "着陆数据：接地率 未知、G值 未知、pitch 未知、襟翼 未知、GS 未知、着陆距离 {:.0} m",
            landing_distance_m,
        ),
    };

    show_acars_notification(app_handle, &title, &body);
}

fn landed_distance_m(event: &FlightEvent) -> Option<f64> {
    match &event.payload {
        EventPayload::Landed {
            landing_distance_m, ..
        } => Some(*landing_distance_m),
        _ => None,
    }
}

fn touchdown_metrics(event: &FlightEvent) -> Option<LandingNotificationMetrics> {
    match &event.payload {
        EventPayload::Touchdown {
            vertical_speed_fpm,
            g_force,
            pitch_degrees,
            flaps_index,
            ground_speed_kts,
            landing_rate_estimate,
            ..
        }
        | EventPayload::Bounce {
            vertical_speed_fpm,
            g_force,
            pitch_degrees,
            flaps_index,
            ground_speed_kts,
            landing_rate_estimate,
            ..
        } if landing_rate_estimate.sample_count > 0
            && vertical_speed_fpm.is_finite()
            && !landing_rate_estimate.source.starts_with("pending_") => Some(LandingNotificationMetrics {
            vertical_speed_fpm: *vertical_speed_fpm,
            g_force: *g_force,
            pitch_degrees: *pitch_degrees,
            flaps_index: *flaps_index,
            ground_speed_kts: *ground_speed_kts,
        }),
        _ => None,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AirportLookupData {
    icao_code: String,
    iata_code: Option<String>,
    name: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct AirportLookupResponse {
    data: Option<AirportLookupData>,
}

#[derive(Debug, Deserialize)]
struct AirportSearchResponse {
    data: Vec<AirportSearchRecord>,
}

#[derive(Debug, Deserialize)]
struct AirportSearchRecord {
    id: i64,
    icao_code: String,
    iata_code: Option<String>,
    name: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
    source_airport_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RouteBaseInfo {
    departure_icao: String,
    arrival_icao: String,
    operators: Vec<String>,
    estimated_time: String,
    distance_nm: u32,
    aircraft_types: Vec<String>,
    flight_options: Vec<RouteFlightOption>,
}

#[derive(Debug, Deserialize)]
struct RoutesResponse {
    data: Vec<RouteRecord>,
}

#[derive(Debug, Deserialize)]
struct RouteRecord {
    id: String,
    source_route_id: Option<String>,
    departure_airport_code: String,
    arrival_airport_code: String,
    callsign: Option<String>,
    flight_number: Option<String>,
    flight_length: Option<String>,
    flight_distance_nm: Option<u32>,
    fleet_source_ids: Option<Vec<i64>>,
    available_fleet_ids: Option<Vec<i64>>,
    fleet_ids: Option<Vec<i64>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RouteFlightOption {
    id: String,
    flight_number: String,
    operator: String,
    callsign: String,
    fleet_source_ids: Vec<i64>,
    aircraft_types: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct FleetLookupResponse {
    data: Option<FleetLookupData>,
}

#[derive(Debug, Deserialize)]
struct FleetLookupData {
    type_code: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AircraftLookupItem {
    registration: String,
    name: String,
    selcal: Option<String>,
    passengers: Option<i32>,
    source_fleet_id: Option<i64>,
    fleet_name: Option<String>,
    fleet_type_code: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AircraftSearchResponse {
    data: Vec<AircraftSearchRecord>,
}

#[derive(Debug, Deserialize)]
struct AircraftSearchRecord {
    registration: String,
    name: String,
    selcal: Option<String>,
    passengers: Option<i32>,
    source_fleet_id: Option<i64>,
    fleet_name: Option<String>,
    fleet_type_code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiProxyResponse {
    status: u16,
    body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BinaryProbeResponse {
    status: u16,
    content_type: Option<String>,
    content_length: Option<u64>,
    first_bytes_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PreferencesStorePayload {
    #[serde(default)]
    time_mode_by_user: BTreeMap<String, String>,
    #[serde(default)]
    simbrief_username_by_user: BTreeMap<String, String>,
}

fn preferences_store_path(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut path = app_handle
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app data directory: {err}"))?;
    path.push("preferences.json");
    Ok(path)
}

#[tauri::command]
fn load_preferences_store(
    app_handle: tauri::AppHandle,
) -> Result<Option<PreferencesStorePayload>, String> {
    let path = preferences_store_path(&app_handle)?;
    if !path.exists() {
        return Ok(None);
    }

    let raw = fs::read_to_string(&path)
        .map_err(|err| format!("Failed to read preferences store: {err}"))?;
    let payload = serde_json::from_str::<PreferencesStorePayload>(&raw)
        .map_err(|err| format!("Failed to parse preferences store: {err}"))?;
    Ok(Some(payload))
}

#[tauri::command]
fn save_preferences_store(
    app_handle: tauri::AppHandle,
    payload: PreferencesStorePayload,
) -> Result<(), String> {
    let path = preferences_store_path(&app_handle)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create preferences directory: {err}"))?;
    }

    let raw = serde_json::to_string_pretty(&payload)
        .map_err(|err| format!("Failed to serialize preferences store: {err}"))?;
    fs::write(path, raw).map_err(|err| format!("Failed to write preferences store: {err}"))?;
    Ok(())
}

fn format_reqwest_error(err: &reqwest::Error) -> String {
    let mut tags = Vec::new();
    if err.is_builder() {
        tags.push("builder");
    }
    if err.is_connect() {
        tags.push("connect");
    }
    if err.is_timeout() {
        tags.push("timeout");
    }
    if err.is_request() {
        tags.push("request");
    }
    if err.is_body() {
        tags.push("body");
    }
    if err.is_decode() {
        tags.push("decode");
    }
    if err.is_redirect() {
        tags.push("redirect");
    }
    if err.is_status() {
        tags.push("status");
    }

    let mut source_chain = Vec::new();
    let mut source = err.source();
    let mut depth = 0usize;
    while let Some(next) = source {
        source_chain.push(format!("#{depth}: {next}"));
        source = next.source();
        depth += 1;
        if depth >= 8 {
            break;
        }
    }

    let tags_text = if tags.is_empty() {
        "none".to_string()
    } else {
        tags.join(",")
    };
    let source_text = if source_chain.is_empty() {
        "none".to_string()
    } else {
        source_chain.join(" | ")
    };

    format!(
        "display={err}; debug={err:?}; kind=[{tags_text}]; url={:?}; sources={source_text}",
        err.url()
    )
}

fn extract_operator_code(route: &RouteRecord) -> Option<String> {
    let from_callsign = route
        .callsign
        .as_deref()
        .map(|value| {
            value
                .chars()
                .take_while(|ch| ch.is_ascii_alphabetic())
                .take(3)
                .collect::<String>()
                .to_uppercase()
        })
        .filter(|value| !value.is_empty());

    if from_callsign.is_some() {
        return from_callsign;
    }

    route
        .flight_number
        .as_deref()
        .map(|value| {
            value
                .chars()
                .take_while(|ch| ch.is_ascii_alphabetic())
                .take(3)
                .collect::<String>()
                .to_uppercase()
        })
        .filter(|value| !value.is_empty())
}

fn extract_route_fleet_ids(route: &RouteRecord) -> Vec<i64> {
    route
        .fleet_source_ids
        .clone()
        .or_else(|| route.available_fleet_ids.clone())
        .or_else(|| route.fleet_ids.clone())
        .unwrap_or_default()
}

// Legacy IPC names remain aliases; both sources use the simulator commands.
#[tauri::command]
async fn connect_simconnect(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    connect_simulator(state, app_handle).await
}

#[tauri::command]
async fn disconnect_simconnect(state: tauri::State<'_, AppState>) -> Result<(), String> {
    disconnect_simulator(state).await
}

#[tauri::command]
async fn connect_simulator(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let mut worker = state.monitor_worker.lock().await;
    worker.reap().await?;
    if worker.send(SimulatorCommand::Connect) {
        return Ok(());
    }
    // The receiver may have closed between reap and send. Wait for all old
    // cleanup before a new worker can touch the shared simulator state.
    worker.reap().await?;
    {
        let _transition = state.simulator_transition.lock();
        *state.is_connected.lock() = false;
    }

    let is_connected = state.is_connected.clone();
    let sim_environment = state.sim_environment.clone();
    let flight_tracker = state.flight_tracker.clone();
    let xplane_monitor = state.xplane_monitor.clone();
    let monitoring = state.monitoring.clone();
    let simulator_transition = state.simulator_transition.clone();

    worker.start(move |rx| {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async move {
            simulator::runtime::run(
                app_handle,
                rx,
                is_connected,
                sim_environment,
                flight_tracker,
                xplane_monitor,
                monitoring,
                simulator_transition,
            )
            .await;
        });
    })?;

    if !worker.send(SimulatorCommand::Connect) {
        return Err("Simulator monitor stopped before connecting".into());
    }

    Ok(())
}

#[tauri::command]
async fn disconnect_simulator(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let mut worker = state.monitor_worker.lock().await;
    let result = worker.stop(SimulatorCommand::Disconnect).await;
    let _transition = state.simulator_transition.lock();
    *state.is_connected.lock() = false;
    *state.sim_environment.lock() = None;
    result
}

#[tauri::command]
fn get_connection_status(state: tauri::State<'_, AppState>) -> bool {
    *state.is_connected.lock()
}

#[derive(Serialize)]
struct SimulatorStatus {
    scenery: Option<simulator::scenery_cache::SceneryStatus>,
    connected: bool,
    environment: Option<SimEnvironment>,
    monitoring: Option<simulator::xplane_monitor::MonitoringState>,
    coverage: Option<simulator::coverage::Coverage>,
}

#[tauri::command]
fn get_simulator_status(state: tauri::State<'_, AppState>) -> SimulatorStatus {
    let _transition = state.simulator_transition.lock();
    let environment = state.sim_environment.lock().clone();
    let coverage = if environment.as_ref().is_some_and(|e| e.simulator.starts_with("X-Plane")) {
        state.xplane_monitor.lock().coverage.clone()
    } else { None };
    SimulatorStatus {
        scenery: if environment.as_ref().is_some_and(|e| e.simulator.starts_with("X-Plane")) {
            Some(state.xplane_monitor.lock().scenery_status.clone())
        } else { None },
        connected: *state.is_connected.lock(),
        environment,
        coverage,
        monitoring: state.monitoring.lock().clone(),
    }
}

#[tauri::command]
fn start_flight(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
    flight_number: String,
    departure_icao: String,
    arrival_icao: String,
    planned_cruise_altitude: f64,
    eta_iso: Option<String>,
) -> Result<String, String> {
    let id = begin_flight(&state, flight_number, departure_icao, arrival_icao, planned_cruise_altitude, eta_iso)?;
    notify_acars_monitoring_started(&app_handle);
    Ok(id)
}

fn begin_flight(
    state: &AppState,
    flight_number: String,
    departure_icao: String,
    arrival_icao: String,
    planned_cruise_altitude: f64,
    eta_iso: Option<String>,
) -> Result<String, String> {
    let transition = state.simulator_transition.lock();
    let connected = *state.is_connected.lock();
    let monitoring = state.monitoring.lock().clone();
    let environment = state.sim_environment.lock().clone();
    let environment = simulator::session::start_environment(connected, monitoring.as_ref(), environment)?;

    let eta = eta_iso
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok())
        .map(|dt| dt.with_timezone(&chrono::Utc));

    // Use the aircraft type from the connected simulator environment.
    let aircraft_icao = if environment.aircraft_type.is_empty() {
        "UNKN".to_string()
    } else {
        environment.aircraft_type.clone()
    };

    let mut new_tracker = FlightTracker::new(
        flight_number,
        departure_icao,
        arrival_icao,
        aircraft_icao,
        NetworkType::Offline,
        None,
        eta,
        planned_cruise_altitude,
    );
    new_tracker.flight.environment = environment;

    let id = new_tracker.flight_id().to_string();
    {
        let mut tracker = state.flight_tracker.lock();
        if tracker.is_some() {
            return Err("A flight is already in progress".to_string());
        }
        *tracker = Some(new_tracker);
    }
    drop(transition);
    Ok(id)
}

#[tauri::command]
fn stop_flight(state: tauri::State<'_, AppState>) -> Result<serde_json::Value, String> {
    let mut tracker = state.flight_tracker.lock();
    match tracker.take() {
        Some(t) => Ok(serde_json::to_value(&t.flight).map_err(|e| e.to_string())?),
        None => Err("No flight in progress".to_string()),
    }
}

#[tauri::command]
fn get_flight_status(state: tauri::State<'_, AppState>) -> Option<serde_json::Value> {
    let tracker = state.flight_tracker.lock();
    tracker
        .as_ref()
        .and_then(|t| serde_json::to_value(&t.flight).ok())
}

#[tauri::command]
fn debug_force_arriving(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    let mut tracker = state.flight_tracker.lock();
    let tracker = tracker
        .as_mut()
        .ok_or_else(|| "No flight in progress".to_string())?;
    let from = tracker.flight.phase;
    let to = FlightPhase::Arriving;
    let now = chrono::Utc::now();

    tracker.flight.phase = to;
    tracker.flight.actual_in = Some(now);

    let event = FlightEvent::new(
        EventKind::PhaseChange,
        "Engines shut down; aircraft on stand.",
        now,
        EventPayload::PhaseChange { from, to },
    );
    tracker.flight.events.push(event.clone());
    let _ = app_handle.emit("flight-event", &event);

    serde_json::to_value(&tracker.flight).map_err(|err| err.to_string())
}

#[tauri::command]
fn debug_force_cruising(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    let mut tracker = state.flight_tracker.lock();
    let tracker = tracker
        .as_mut()
        .ok_or_else(|| "No flight in progress".to_string())?;

    let event = tracker.force_cruising();
    let _ = app_handle.emit("flight-event", &event);

    serde_json::to_value(&tracker.flight).map_err(|err| err.to_string())
}

#[tauri::command]
fn update_planned_cruise_altitude(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
    planned_cruise_altitude: f64,
) -> Result<serde_json::Value, String> {
    let mut tracker = state.flight_tracker.lock();
    let tracker = tracker
        .as_mut()
        .ok_or_else(|| "No flight in progress".to_string())?;

    if tracker.flight.planned_cruise_altitude.is_finite()
        && (tracker.flight.planned_cruise_altitude - planned_cruise_altitude).abs() < 1.0
    {
        return serde_json::to_value(&tracker.flight).map_err(|err| err.to_string());
    }

    let event = tracker.update_planned_cruise_altitude(planned_cruise_altitude)?;
    let _ = app_handle.emit("flight-event", &event);

    serde_json::to_value(&tracker.flight).map_err(|err| err.to_string())
}

#[tauri::command]
async fn lookup_airport(code: String) -> Result<Option<AirportLookupData>, String> {
    let url = format!(
        "{}/airports/{}",
        backend_api_base_url(),
        code.trim().to_uppercase()
    );
    let client = reqwest::Client::new();
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|err| format!("Airport service request failed: {err}"))?;

    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }

    if !response.status().is_success() {
        return Err(format!("Airport service returned {}", response.status()));
    }

    let payload: AirportLookupResponse = response
        .json()
        .await
        .map_err(|err| format!("Airport service response parse failed: {err}"))?;

    Ok(payload.data)
}

#[tauri::command]
async fn lookup_airport_by_location_id(
    location_id: i64,
) -> Result<Option<AirportLookupData>, String> {
    let client = reqwest::Client::new();
    let api_base = backend_api_base_url();
    let response = client
        .get(format!("{api_base}/airports"))
        .query(&[("q", location_id.to_string()), ("limit", "200".to_string())])
        .send()
        .await
        .map_err(|err| format!("Airport service request failed: {err}"))?;

    if !response.status().is_success() {
        return Err(format!("Airport service returned {}", response.status()));
    }

    let payload: AirportSearchResponse = response
        .json()
        .await
        .map_err(|err| format!("Airport service response parse failed: {err}"))?;

    let exact_match = payload
        .data
        .iter()
        .find(|airport| airport.id == location_id || airport.source_airport_id == Some(location_id))
        .or_else(|| payload.data.first());

    Ok(exact_match.map(|airport| AirportLookupData {
        icao_code: airport.icao_code.clone(),
        iata_code: airport.iata_code.clone(),
        name: airport.name.clone(),
        latitude: airport.latitude,
        longitude: airport.longitude,
    }))
}

#[tauri::command]
async fn lookup_route_base_info(
    departure: String,
    arrival: String,
) -> Result<Option<RouteBaseInfo>, String> {
    let departure = departure.trim().to_uppercase();
    let arrival = arrival.trim().to_uppercase();
    let client = reqwest::Client::new();
    let api_base = backend_api_base_url();

    let response = client
        .get(format!("{api_base}/routes"))
        .query(&[
            ("departure", departure.as_str()),
            ("arrival", arrival.as_str()),
            ("hidden", "false"),
            ("limit", "100"),
        ])
        .send()
        .await
        .map_err(|err| format!("Route service request failed: {err}"))?;

    if !response.status().is_success() {
        return Err(format!("Route service returned {}", response.status()));
    }

    let payload: RoutesResponse = response
        .json()
        .await
        .map_err(|err| format!("Route service response parse failed: {err}"))?;

    let matching_routes: Vec<RouteRecord> = payload
        .data
        .into_iter()
        .filter(|route| {
            route
                .departure_airport_code
                .eq_ignore_ascii_case(&departure)
                && route.arrival_airport_code.eq_ignore_ascii_case(&arrival)
        })
        .collect();

    if matching_routes.is_empty() {
        return Ok(None);
    }

    let mut operators = BTreeSet::new();
    let mut all_fleet_source_ids = BTreeSet::new();
    let mut estimated_time = None;
    let mut distance_nm = None;

    for route in &matching_routes {
        let operator = extract_operator_code(route).unwrap_or_else(|| "UNK".to_string());
        operators.insert(operator);

        if estimated_time.is_none() {
            estimated_time = route.flight_length.clone();
        }

        if distance_nm.is_none() {
            distance_nm = route.flight_distance_nm;
        }

        for id in extract_route_fleet_ids(route) {
            all_fleet_source_ids.insert(id);
        }
    }

    let mut fleet_type_map = BTreeMap::new();
    let mut aircraft_types = BTreeSet::new();
    for fleet_source_id in all_fleet_source_ids {
        let fleet_response = client
            .get(format!("{api_base}/fleets/{fleet_source_id}"))
            .send()
            .await
            .map_err(|err| format!("Fleet service request failed: {err}"))?;

        if !fleet_response.status().is_success() {
            continue;
        }

        let fleet_payload: FleetLookupResponse = fleet_response
            .json()
            .await
            .map_err(|err| format!("Fleet service response parse failed: {err}"))?;

        if let Some(fleet) = fleet_payload.data {
            if !fleet.type_code.trim().is_empty() {
                let type_code = fleet.type_code.trim().to_uppercase();
                aircraft_types.insert(type_code.clone());
                fleet_type_map.insert(fleet_source_id, type_code);
            }
        }
    }

    let mut flight_options = Vec::new();

    for route in &matching_routes {
        let operator = extract_operator_code(route).unwrap_or_else(|| "UNK".to_string());
        let flight_number = route.flight_number.clone().unwrap_or_else(|| {
            route
                .callsign
                .clone()
                .unwrap_or_else(|| format!("{operator}{}", route.id))
        });
        let callsign = route
            .callsign
            .clone()
            .unwrap_or_else(|| flight_number.clone());
        let fleet_source_ids = extract_route_fleet_ids(route);
        let route_aircraft_types = fleet_source_ids
            .iter()
            .filter_map(|id| fleet_type_map.get(id).cloned())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();

        flight_options.push(RouteFlightOption {
            id: route
                .source_route_id
                .clone()
                .unwrap_or_else(|| route.id.clone()),
            flight_number,
            operator,
            callsign,
            fleet_source_ids,
            aircraft_types: route_aircraft_types,
        });
    }

    Ok(Some(RouteBaseInfo {
        departure_icao: departure,
        arrival_icao: arrival,
        operators: operators.into_iter().collect(),
        estimated_time: estimated_time.unwrap_or_else(|| "00:00".to_string()),
        distance_nm: distance_nm.unwrap_or(0),
        aircraft_types: aircraft_types.into_iter().collect(),
        flight_options,
    }))
}

#[tauri::command]
async fn lookup_aircraft_by_type(type_code: String) -> Result<Vec<AircraftLookupItem>, String> {
    let type_code = type_code.trim().to_uppercase();
    let client = reqwest::Client::new();
    let api_base = backend_api_base_url();

    let response = client
        .get(format!("{api_base}/aircraft"))
        .query(&[("typeCode", type_code.as_str()), ("limit", "200")])
        .send()
        .await
        .map_err(|err| format!("Aircraft service request failed: {err}"))?;

    if !response.status().is_success() {
        return Err(format!("Aircraft service returned {}", response.status()));
    }

    let payload: AircraftSearchResponse = response
        .json()
        .await
        .map_err(|err| format!("Aircraft service response parse failed: {err}"))?;

    Ok(payload
        .data
        .into_iter()
        .map(|aircraft| AircraftLookupItem {
            registration: aircraft.registration,
            name: aircraft.name,
            selcal: aircraft.selcal,
            passengers: aircraft.passengers,
            source_fleet_id: aircraft.source_fleet_id,
            fleet_name: aircraft.fleet_name,
            fleet_type_code: aircraft.fleet_type_code,
        })
        .collect())
}

#[tauri::command]
async fn lookup_aircraft_by_fleet_sources(
    source_fleet_ids: Vec<i64>,
    type_code: Option<String>,
) -> Result<Vec<AircraftLookupItem>, String> {
    let client = reqwest::Client::new();
    let api_base = backend_api_base_url();
    let normalized_type_code = type_code.map(|value| value.trim().to_uppercase());
    let mut aircraft_by_registration = BTreeMap::new();

    for source_fleet_id in source_fleet_ids.into_iter().collect::<BTreeSet<_>>() {
        let response = client
            .get(format!("{api_base}/aircraft"))
            .query(&[
                ("sourceFleetId", source_fleet_id.to_string()),
                ("limit", "200".to_string()),
            ])
            .send()
            .await
            .map_err(|err| format!("Aircraft service request failed: {err}"))?;

        if !response.status().is_success() {
            continue;
        }

        let payload: AircraftSearchResponse = response
            .json()
            .await
            .map_err(|err| format!("Aircraft service response parse failed: {err}"))?;

        for aircraft in payload.data {
            if let Some(expected_type_code) = &normalized_type_code {
                let aircraft_type = aircraft
                    .fleet_type_code
                    .as_deref()
                    .unwrap_or_default()
                    .trim()
                    .to_uppercase();
                if aircraft_type != *expected_type_code {
                    continue;
                }
            }

            aircraft_by_registration
                .entry(aircraft.registration.clone())
                .or_insert_with(|| AircraftLookupItem {
                    registration: aircraft.registration,
                    name: aircraft.name,
                    selcal: aircraft.selcal,
                    passengers: aircraft.passengers,
                    source_fleet_id: aircraft.source_fleet_id,
                    fleet_name: aircraft.fleet_name,
                    fleet_type_code: aircraft.fleet_type_code,
                });
        }
    }

    Ok(aircraft_by_registration.into_values().collect())
}

#[tauri::command]
async fn api_request(
    method: String,
    url: String,
    headers: Option<BTreeMap<String, String>>,
    body: Option<String>,
) -> Result<ApiProxyResponse, String> {
    let method = Method::from_bytes(method.trim().as_bytes())
        .map_err(|err| format!("Invalid HTTP method: {err}"))?;

    async fn send_once(
        client: &reqwest::Client,
        method: &Method,
        url: &str,
        headers: &Option<BTreeMap<String, String>>,
        body: &Option<String>,
    ) -> Result<Response, reqwest::Error> {
        let mut request = client.request(method.clone(), url);

        if let Some(headers_map) = headers {
            for (key, value) in headers_map {
                request = request.header(key, value);
            }
        }

        if let Some(payload) = body {
            request = request.body(payload.clone());
        }

        request.send().await
    }

    let default_client = reqwest::Client::builder()
        .build()
        .map_err(|err| format!("Failed to create HTTP client: {err}"))?;

    let response = match send_once(&default_client, &method, &url, &headers, &body).await {
        Ok(response) => response,
        Err(primary_error) => {
            let insecure_client = reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                .build()
                .map_err(|builder_error| {
                    format!(
                        "API request failed: {primary_error}; fallback client build failed: {builder_error}"
                    )
                })?;

            send_once(&insecure_client, &method, &url, &headers, &body)
                .await
                .map_err(|fallback_error| {
                    format!(
                        "API request failed: {}; fallback request failed: {}; method={}; url={url}",
                        format_reqwest_error(&primary_error),
                        format_reqwest_error(&fallback_error),
                        method
                    )
                })?
        }
    };

    let status = response.status().as_u16();
    let body = response
        .text()
        .await
        .map_err(|err| format!("Failed to read response body: {err}"))?;

    Ok(ApiProxyResponse { status, body })
}

#[tauri::command]
async fn probe_binary_url(
    method: String,
    url: String,
    headers: Option<BTreeMap<String, String>>,
) -> Result<BinaryProbeResponse, String> {
    let method = Method::from_bytes(method.trim().as_bytes())
        .map_err(|err| format!("Invalid HTTP method: {err}"))?;

    async fn send_once(
        client: &reqwest::Client,
        method: &Method,
        url: &str,
        headers: &Option<BTreeMap<String, String>>,
    ) -> Result<Response, reqwest::Error> {
        let mut request = client.request(method.clone(), url);

        if let Some(headers_map) = headers {
            for (key, value) in headers_map {
                request = request.header(key, value);
            }
        }

        request.send().await
    }

    let default_client = reqwest::Client::builder()
        .build()
        .map_err(|err| format!("Failed to create HTTP client: {err}"))?;

    let response = match send_once(&default_client, &method, &url, &headers).await {
        Ok(response) => response,
        Err(primary_error) => {
            let insecure_client = reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                .build()
                .map_err(|builder_error| {
                    format!(
                        "Binary probe failed: {primary_error}; fallback client build failed: {builder_error}"
                    )
                })?;

            send_once(&insecure_client, &method, &url, &headers)
                .await
                .map_err(|fallback_error| {
                    format!(
                        "Binary probe failed: {}; fallback request failed: {}; method={}; url={url}",
                        format_reqwest_error(&primary_error),
                        format_reqwest_error(&fallback_error),
                        method
                    )
                })?
        }
    };

    let status = response.status().as_u16();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_string());
    let content_length = response.content_length();
    let bytes = response
        .bytes()
        .await
        .map_err(|err| format!("Failed to read binary response body: {err}"))?;

    let first_bytes_hex = bytes
        .iter()
        .take(16)
        .map(|value| format!("{value:02X}"))
        .collect::<Vec<_>>()
        .join(" ");

    Ok(BinaryProbeResponse {
        status,
        content_type,
        content_length,
        first_bytes_hex,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState {
        simulator_transition: Arc::new(Mutex::new(())),
        monitor_worker: tokio::sync::Mutex::new(simulator::worker::Worker::default()),
        xplane_monitor: Arc::new(Mutex::new(simulator::xplane_monitor::XPlaneMonitor::default())),
        monitoring: Arc::new(Mutex::new(None)),
        is_connected: Arc::new(Mutex::new(false)),
        sim_environment: Arc::new(Mutex::new(None)),
        flight_tracker: Arc::new(Mutex::new(None)),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(app_state)
        .setup(|app| {
            vatsim::spawn_startup_refresh(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            connect_simulator,
            disconnect_simulator,
            connect_simconnect,
            disconnect_simconnect,
            get_connection_status,
            get_simulator_status,
            start_flight,
            stop_flight,
            get_flight_status,
            debug_force_arriving,
            debug_force_cruising,
            update_planned_cruise_altitude,
            lookup_airport,
            lookup_airport_by_location_id,
            lookup_route_base_info,
            lookup_aircraft_by_type,
            lookup_aircraft_by_fleet_sources,
            get_backend_api_base_url,
            debug_log,
            set_window_auth_mode,
            api_request,
            probe_binary_url,
            load_preferences_store,
            save_preferences_store,
            navdata::navdata_status,
            navdata::navdata_scan,
            navdata::navdata_rebuild_index,
            navdata::navdata_delete_index,
            navdata::navdata_prefetch_backend_airports,
            navdata::navdata_search_fix,
            navdata::navdata_debug_airway,
            navdata::navdata_debug_procedure,
            navdata::navdata_list_procedures,
            navdata::navdata_list_runways,
            navdata::navdata_resolve_route,
            navdata::navdata_resolve_structured_route,
            vatsim::vatsim_get_snapshot,
            vatsim::vatsim_refresh_cache,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
