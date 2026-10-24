use super::*;
use simulator::xplane_monitor::MonitoringState;
use std::{sync::{mpsc, Barrier}, thread, time::Duration};

fn state() -> Arc<AppState> {
    Arc::new(AppState {
        simulator_transition: Arc::new(Mutex::new(())),
        monitor_worker: tokio::sync::Mutex::new(simulator::worker::Worker::default()),
        xplane_monitor: Arc::new(Mutex::new(simulator::xplane_monitor::XPlaneMonitor::default())),
        monitoring: Arc::new(Mutex::new(Some(MonitoringState::Ready))),
        is_connected: Arc::new(Mutex::new(true)),
        sim_environment: Arc::new(Mutex::new(Some(SimEnvironment {
            simulator: "Microsoft Flight Simulator 2024".into(),
            aircraft_type: "OLD".into(), ..Default::default()
        }))),
        flight_tracker: Arc::new(Mutex::new(None)),
    })
}

fn begin(state: &AppState) -> Result<String, String> {
    begin_flight(state, "CCA1".into(), "ZBAA".into(), "ZSPD".into(), 35000.0, None)
}

#[test]
fn start_waits_for_complete_source_transition_before_capturing_identity() {
    let state = state();
    let transition = state.simulator_transition.lock();
    // Hold a deliberately incomplete publication, as a producer may do while
    // replacing its connection, environment and monitoring state.
    *state.is_connected.lock() = false;
    *state.sim_environment.lock() = None;
    let (attempt_tx, attempt_rx) = mpsc::channel();
    let (result_tx, result_rx) = mpsc::channel();
    let worker_state = state.clone();
    let worker = thread::spawn(move || {
        attempt_tx.send(()).unwrap();
        result_tx.send(begin(&worker_state)).unwrap();
    });
    attempt_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(matches!(result_rx.recv_timeout(Duration::from_millis(100)), Err(mpsc::RecvTimeoutError::Timeout)));
    *state.sim_environment.lock() = Some(SimEnvironment {
        simulator: "X-Plane 12".into(), aircraft_type: "NEW".into(), ..Default::default()
    });
    *state.monitoring.lock() = Some(MonitoringState::Ready);
    *state.is_connected.lock() = true;
    drop(transition);
    let id = result_rx.recv_timeout(Duration::from_secs(2)).unwrap().unwrap();
    worker.join().unwrap();
    let tracker = state.flight_tracker.lock();
    let flight = &tracker.as_ref().unwrap().flight;
    assert_eq!(flight.id.to_string(), id);
    assert_eq!(flight.environment.simulator, "X-Plane 12");
    assert_eq!(flight.aircraft_icao, "NEW");
}

#[test]
fn simultaneous_starts_keep_exactly_one_flight_and_return_its_id() {
    let state = state();
    let barrier = Arc::new(Barrier::new(3));
    let workers: Vec<_> = (0..2).map(|_| {
        let state = state.clone();
        let barrier = barrier.clone();
        thread::spawn(move || { barrier.wait(); begin(&state) })
    }).collect();
    barrier.wait();
    let results: Vec<_> = workers.into_iter().map(|w| w.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(results.iter().filter(|r| r.as_ref().err().is_some_and(|message| message == "A flight is already in progress")).count(), 1);
    let id = results.into_iter().find_map(Result::ok).unwrap();
    assert_eq!(state.flight_tracker.lock().as_ref().unwrap().flight_id().to_string(), id);
}
