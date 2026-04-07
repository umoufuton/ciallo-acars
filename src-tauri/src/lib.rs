mod models;
mod simconnect;
mod flight;

use parking_lot::Mutex;
use std::sync::Arc;
use tokio::sync::mpsc;
use flight::tracker::FlightTracker;
use models::flight::NetworkType;
use ::simconnect::SimConnector;

#[derive(Clone)]
pub(crate) enum SimConnectCommand {
    Connect,
    Disconnect,
}

pub(crate) struct AppState {
    pub command_tx: Arc<Mutex<Option<mpsc::UnboundedSender<SimConnectCommand>>>>,
    pub is_connected: Arc<Mutex<bool>>,
    pub flight_tracker: Arc<Mutex<Option<FlightTracker>>>,
}

#[tauri::command]
async fn connect_simconnect(
    state: tauri::State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let tx_guard = state.command_tx.lock();
    if tx_guard.is_some() {
        return Err("Already connected or connecting".to_string());
    }
    drop(tx_guard);

    let (tx, rx) = mpsc::unbounded_channel();
    *state.command_tx.lock() = Some(tx.clone());

    let is_connected = state.is_connected.clone();
    let command_tx = state.command_tx.clone();
    let flight_tracker = state.flight_tracker.clone();

    std::thread::spawn(move || {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async move {
            simconnect::poller::run_simconnect_loop(
                app_handle, rx, is_connected, command_tx, flight_tracker,
            ).await;
        });
    });

    if let Some(tx) = state.command_tx.lock().as_ref() {
        let _ = tx.send(SimConnectCommand::Connect);
    }

    Ok(())
}

#[tauri::command]
fn disconnect_simconnect(state: tauri::State<'_, AppState>) -> Result<(), String> {
    if let Some(tx) = state.command_tx.lock().as_ref() {
        let _ = tx.send(SimConnectCommand::Disconnect);
    }
    Ok(())
}

#[tauri::command]
fn get_connection_status(state: tauri::State<'_, AppState>) -> bool {
    *state.is_connected.lock()
}

#[tauri::command]
fn start_flight(
    state: tauri::State<'_, AppState>,
    flight_number: String,
    departure_icao: String,
    arrival_icao: String,
    planned_cruise_altitude: f64,
    eta_iso: Option<String>,
) -> Result<String, String> {
    if !*state.is_connected.lock() {
        return Err("Not connected to SimConnect".to_string());
    }
    if state.flight_tracker.lock().is_some() {
        return Err("A flight is already in progress".to_string());
    }

    let eta = eta_iso
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok())
        .map(|dt| dt.with_timezone(&chrono::Utc));

    // Open a temporary SimConnector to read static aircraft strings.
    let environment = {
        let mut tmp = SimConnector::new();
        if tmp.connect("CIALLO ACARS - Info") {
            simconnect::aircraft_info::build_sim_environment(&mut tmp)
        } else {
            models::flight::SimEnvironment::default()
        }
    };

    // Use the aircraft type from SimConnect environment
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
    *state.flight_tracker.lock() = Some(new_tracker);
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
    tracker.as_ref().and_then(|t| serde_json::to_value(&t.flight).ok())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState {
        command_tx: Arc::new(Mutex::new(None)),
        is_connected: Arc::new(Mutex::new(false)),
        flight_tracker: Arc::new(Mutex::new(None)),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            connect_simconnect,
            disconnect_simconnect,
            get_connection_status,
            start_flight,
            stop_flight,
            get_flight_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
