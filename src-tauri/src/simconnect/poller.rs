use crate::flight::tracker::FlightTracker;
use crate::models::aircraft_data::AircraftData;
use parking_lot::Mutex;
use simconnect::{DispatchResult, SimConnector};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc;
use tokio::time::{interval, Duration};

#[repr(C)]
struct AircraftState {
    latitude: f64,
    radio_altitude: f64,
    longitude: f64,
    altitude: f64,
    indicated_airspeed: f64,
    ground_speed: f64,
    heading: f64,
    vertical_speed: f64,
    bank_angle: f64,
    pitch_angle: f64,
    fuel_on_board: f64,
    flaps_index: f64,
    on_ground: f64,
    engine1_n1: f64,
    engine2_n1: f64,
    engine3_n1: f64,
    engine4_n1: f64,
    engine_count: f64,
    landing_lights: f64,
    strobe_lights: f64,
    beacon_lights: f64,
    gear_down: f64,
    spoilers_armed: f64,
    spoilers_handle_position: f64,
    spoilers_left_position: f64,
    spoilers_right_position: f64,
    reverse_nozzle_1: f64,
    reverse_nozzle_2: f64,
    reverse_nozzle_3: f64,
    reverse_nozzle_4: f64,
    sim_rate: f64,
    g_force: f64,
    is_slew_active: f64,
}

const EVENT_ID_PAUSE_EX1: u32 = 100;
const EVENT_ID_CRASHED: u32 = 101;

pub async fn run_simconnect_loop(
    app_handle: AppHandle,
    mut command_rx: mpsc::UnboundedReceiver<crate::SimConnectCommand>,
    is_connected: Arc<Mutex<bool>>,
    command_tx: Arc<Mutex<Option<mpsc::UnboundedSender<crate::SimConnectCommand>>>>,
    flight_tracker: Arc<Mutex<Option<FlightTracker>>>,
) {
    let mut conn: Option<SimConnector> = None;
    let mut interval_timer = interval(Duration::from_millis(100));

    loop {
        tokio::select! {
            _ = interval_timer.tick() => {
                if let Some(ref mut connector) = conn {
                    match connector.get_next_message() {
                        Ok(DispatchResult::SimObjectData(data)) => {
                            if data.dwDefineID == 0 {
                                unsafe {
                                    let ptr = std::ptr::addr_of!(data.dwData) as *const AircraftState;
                                    let s = std::ptr::read_unaligned(ptr);

                                    let timestamp = SystemTime::now()
                                        .duration_since(UNIX_EPOCH)
                                        .unwrap()
                                        .as_millis() as u64;

                                    let engine_count = s.engine_count.clamp(0.0, 4.0) as u8;
                                    let engine_n1 = [s.engine1_n1, s.engine2_n1, s.engine3_n1, s.engine4_n1];
                                    let engines_running = engine_n1[..engine_count as usize]
                                        .iter()
                                        .filter(|&&n1| n1 > 10.0)
                                        .count() as u8;

                                    let aircraft_data = AircraftData {
                                        latitude: s.latitude,
                                        longitude: s.longitude,
                                        altitude: s.altitude,
                                        radio_altitude: s.radio_altitude,
                                        indicated_airspeed: s.indicated_airspeed,
                                        ground_speed: s.ground_speed,
                                        heading: s.heading,
                                        vertical_speed: s.vertical_speed,
                                        bank_angle: s.bank_angle,
                                        pitch_angle: s.pitch_angle,
                                        fuel_on_board: s.fuel_on_board,
                                        flaps_index: s.flaps_index as i32,
                                        on_ground: s.on_ground != 0.0,
                                        engine_count,
                                        engines_running,
                                        engine_n1,
                                        landing_lights: s.landing_lights != 0.0,
                                        strobe_lights: s.strobe_lights != 0.0,
                                        beacon_lights: s.beacon_lights != 0.0,
                                        gear_down: s.gear_down != 0.0,
                                        spoilers_armed: s.spoilers_armed != 0.0,
                                        spoilers_handle_position: s.spoilers_handle_position,
                                        spoilers_left_position: s.spoilers_left_position,
                                        spoilers_right_position: s.spoilers_right_position,
                                        reverse_nozzle_percent: [
                                            s.reverse_nozzle_1,
                                            s.reverse_nozzle_2,
                                            s.reverse_nozzle_3,
                                            s.reverse_nozzle_4,
                                        ],
                                        sim_rate: s.sim_rate,
                                        g_force: s.g_force,
                                        is_slew_active: s.is_slew_active != 0.0,
                                        timestamp,
                                    };

                                    let events = {
                                        let mut tracker = flight_tracker.lock();
                                        if let Some(ref mut t) = *tracker {
                                            t.update(&aircraft_data)
                                        } else {
                                            vec![]
                                        }
                                    };

                                    for event in events {
                                        let _ = app_handle.emit("flight-event", &event);
                                    }

                                    let _ = app_handle.emit("aircraft-data", &aircraft_data);
                                }
                            }
                        }
                        Ok(DispatchResult::Event(event)) => {
                            let emitted = {
                                let mut tracker = flight_tracker.lock();
                                if let Some(ref mut t) = *tracker {
                                    match event.uEventID {
                                        EVENT_ID_PAUSE_EX1 => t.handle_pause_state(event.dwData),
                                        EVENT_ID_CRASHED => Some(t.handle_crash()),
                                        _ => None,
                                    }
                                } else {
                                    None
                                }
                            };

                            if let Some(event) = emitted {
                                let _ = app_handle.emit("flight-event", &event);
                            }
                        }
                        Ok(DispatchResult::Quit(_)) => {
                            let _ = app_handle.emit("simconnect-error", "SimConnect disconnected");
                            *is_connected.lock() = false;
                            conn = None;
                        }
                        Ok(DispatchResult::Exception(ex)) => {
                            let _ = app_handle.emit("simconnect-error", format!("SimConnect exception: {:?}", ex));
                        }
                        Err(_) => {}
                        _ => {}
                    }
                }
            }
            cmd = command_rx.recv() => {
                match cmd {
                    Some(crate::SimConnectCommand::Connect) => {
                        if conn.is_none() {
                            let mut new_conn = SimConnector::new();
                            if new_conn.connect("CIALLO ACARS") {
                                register_data_definitions(&mut new_conn);
                                new_conn.subscribe_to_system_event(EVENT_ID_PAUSE_EX1, "Pause_EX1");
                                new_conn.subscribe_to_system_event(EVENT_ID_CRASHED, "Crashed");
                                new_conn.request_data_on_sim_object(0, 0, 0,
                                    simconnect::SIMCONNECT_PERIOD_SIMCONNECT_PERIOD_SECOND, 0, 0, 0, 0);
                                conn = Some(new_conn);
                                *is_connected.lock() = true;
                                let _ = app_handle.emit("simconnect-connected", true);
                            } else {
                                let _ = app_handle.emit("simconnect-error", "Failed to connect to SimConnect");
                            }
                        }
                    }
                    Some(crate::SimConnectCommand::Disconnect) => {
                        conn = None;
                        *is_connected.lock() = false;
                        *command_tx.lock() = None;
                        let _ = app_handle.emit("simconnect-error", "SimConnect disconnected");
                        break;
                    }
                    None => break,
                }
            }
        }
    }
}

fn register_data_definitions(conn: &mut SimConnector) {
    let f64 = simconnect::SIMCONNECT_DATATYPE_SIMCONNECT_DATATYPE_FLOAT64;

    // Order must exactly match AircraftState field order
    conn.add_data_definition(0, "PLANE LATITUDE",              "Degrees",          f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "RADIO HEIGHT",                "Feet",             f64, u32::MAX, 1.0);
    conn.add_data_definition(0, "PLANE LONGITUDE",             "Degrees",          f64, u32::MAX, 0.0);
    // Use indicated altitude (baro-corrected cockpit altitude) for ACARS logic,
    // so phase detection aligns with what pilots see on instruments.
    conn.add_data_definition(0, "INDICATED ALTITUDE",          "Feet",             f64, u32::MAX, 1.0);
    conn.add_data_definition(0, "AIRSPEED INDICATED",          "Knots",            f64, u32::MAX, 0.1);
    conn.add_data_definition(0, "GROUND VELOCITY",             "Knots",            f64, u32::MAX, 0.1);
    conn.add_data_definition(0, "PLANE HEADING DEGREES TRUE",  "Degrees",          f64, u32::MAX, 0.1);
    conn.add_data_definition(0, "VERTICAL SPEED",              "Feet per minute",  f64, u32::MAX, 1.0);
    conn.add_data_definition(0, "PLANE BANK DEGREES",          "Degrees",          f64, u32::MAX, 0.1);
    conn.add_data_definition(0, "PLANE PITCH DEGREES",         "Degrees",          f64, u32::MAX, 0.1);
    conn.add_data_definition(0, "FUEL TOTAL QUANTITY WEIGHT",  "Pounds",           f64, u32::MAX, 1.0);
    conn.add_data_definition(0, "FLAPS HANDLE INDEX",          "Number",           f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "SIM ON GROUND",               "Bool",             f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "ENG N1 RPM:1",                "Percent",          f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "ENG N1 RPM:2",                "Percent",          f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "ENG N1 RPM:3",                "Percent",          f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "ENG N1 RPM:4",                "Percent",          f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "NUMBER OF ENGINES",           "Number",           f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "LIGHT LANDING",               "Bool",             f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "LIGHT STROBE",                "Bool",             f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "LIGHT BEACON",                "Bool",             f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "GEAR HANDLE POSITION",        "Bool",             f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "SPOILERS ARMED",              "Bool",             f64, u32::MAX, 0.0);
    conn.add_data_definition(0, "SPOILERS HANDLE POSITION",    "Percent Over 100", f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "SPOILERS LEFT POSITION",      "Percent Over 100", f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "SPOILERS RIGHT POSITION",     "Percent Over 100", f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "TURB ENG REVERSE NOZZLE PERCENT:1", "Percent",    f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "TURB ENG REVERSE NOZZLE PERCENT:2", "Percent",    f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "TURB ENG REVERSE NOZZLE PERCENT:3", "Percent",    f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "TURB ENG REVERSE NOZZLE PERCENT:4", "Percent",    f64, u32::MAX, 0.5);
    conn.add_data_definition(0, "SIMULATION RATE",             "Number",           f64, u32::MAX, 0.01);
    conn.add_data_definition(0, "G FORCE",                     "GForce",           f64, u32::MAX, 0.01);
    conn.add_data_definition(0, "IS SLEW ACTIVE",              "Bool",             f64, u32::MAX, 0.0);
}
