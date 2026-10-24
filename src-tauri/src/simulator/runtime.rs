//! One owner chooses and runs simulator transports. Workers never overlap.
use super::{
    monitor,
    profiles::Profiles,
    session::Source,
    xplane::{BridgeConnection, BridgeFrame},
    xplane_monitor::{MonitoringState, XPlaneMonitor},
};
use crate::{flight::tracker::FlightTracker, models::flight::SimEnvironment, SimulatorCommand};
use parking_lot::Mutex;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;

struct Context {
    transition: Arc<Mutex<()>>,
    app: AppHandle,
    connected: Arc<Mutex<bool>>,
    environment: Arc<Mutex<Option<SimEnvironment>>>,
    tracker: Arc<Mutex<Option<FlightTracker>>>,
    xplane: Arc<Mutex<XPlaneMonitor>>,
    monitoring: Arc<Mutex<Option<MonitoringState>>>,
    profiles: Profiles,
}

fn flight_source(tracker: &Option<FlightTracker>) -> Option<Source> {
    tracker.as_ref().and_then(|tracker| Source::of(&tracker.flight.environment))
}

async fn probe_xplane() -> Option<(BridgeConnection, BridgeFrame)> {
    // A listening TCP port alone is insufficient; require a valid plugin frame.
    tokio::time::timeout(Duration::from_millis(750), async {
        let mut bridge = BridgeConnection::connect().await.ok()?;
        let frame = bridge.next().await.ok()?;
        Some((bridge, frame))
    })
    .await
    .ok()
    .flatten()
}

pub async fn run(
    app: AppHandle,
    mut commands: mpsc::UnboundedReceiver<SimulatorCommand>,
    connected: Arc<Mutex<bool>>,
    environment: Arc<Mutex<Option<SimEnvironment>>>,
    tracker: Arc<Mutex<Option<FlightTracker>>>,
    xplane: Arc<Mutex<XPlaneMonitor>>,
    monitoring: Arc<Mutex<Option<MonitoringState>>>,
    transition: Arc<Mutex<()>>,
) {
    // Keep one immutable set for this worker, including transport reconnects.
    let profiles = app
        .path()
        .app_config_dir()
        .map_err(|error| std::io::Error::other(error.to_string()))
        .and_then(|directory| Profiles::load(&directory.join("xplane-aircraft-profiles.json")))
        .unwrap_or_else(|error| {
            eprintln!("X-Plane aircraft profiles unavailable: {error}");
            Profiles::default()
        });
    let context = Context {
        transition,
        app,
        connected,
        environment,
        tracker,
        xplane,
        monitoring,
        profiles,
    };
    let mut pending_xplane = None;
    let mut scenery = super::scenery_cache::SceneryCache::default();
    loop {
        let pinned = flight_source(&context.tracker.lock());
        let candidate = if pinned == Some(Source::Msfs) {
            None
        } else if pending_xplane.is_some() {
            pending_xplane.take()
        } else {
            probe_xplane().await
        };
        if let Some((bridge, first)) = candidate {
            let stopped = run_xplane(&context, &mut commands, bridge, first, &mut scenery).await;
            clear_connection(&context);
            if stopped {
                break;
            }
        } else if pinned != Some(Source::XPlane) {
            match run_msfs(&context, &mut commands).await {
                MsfsExit::Stopped => break,
                MsfsExit::XPlane(bridge, first) => {
                    pending_xplane = Some((bridge, first));
                    continue;
                }
            }
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(1)) => {},
            command = commands.recv() => {
                if !matches!(command, Some(SimulatorCommand::Connect)) { break; }
            }
        }
    }
    clear_connection(&context);
}

fn clear_connection(context: &Context) {
    let _transition = context.transition.lock();
    *context.monitoring.lock() = None;
    *context.connected.lock() = false;
    *context.environment.lock() = None;
    {
        let mut tracker = context.tracker.lock();
        context.xplane.lock().connection_lost(tracker.as_mut());
        if let Some(tracker) = tracker.as_mut() {
            tracker.disconnect_telemetry();
        }
    }
    let _ = context
        .app
        .emit("simulator-error", "Simulator connection ended");
}

enum MsfsExit {
    Stopped,
    XPlane(BridgeConnection, BridgeFrame),
}

async fn run_msfs(
    context: &Context,
    commands: &mut mpsc::UnboundedReceiver<SimulatorCommand>,
) -> MsfsExit {
    let (tx, rx) = mpsc::unbounded_channel();
    let poller = crate::simconnect::poller::run_simconnect_loop(
        context.app.clone(),
        rx,
        context.connected.clone(),
        context.environment.clone(),
        context.tracker.clone(),
        context.monitoring.clone(),
        context.transition.clone(),
    );
    tokio::pin!(poller);
    let _ = tx.send(SimulatorCommand::Connect);
    let mut retry = tokio::time::interval(Duration::from_secs(2));
    loop {
        tokio::select! {
            _ = &mut poller => return MsfsExit::Stopped,
            command = commands.recv() => match command {
                Some(SimulatorCommand::Connect) => { let _ = tx.send(SimulatorCommand::Connect); },
                _ => {
                    let _ = tx.send(SimulatorCommand::Disconnect);
                    poller.await;
                    return MsfsExit::Stopped;
                }
            },
            _ = retry.tick() => {
                let can_switch = !*context.connected.lock() && context.tracker.lock().is_none();
                if can_switch {
                    if let Some((bridge, frame)) = probe_xplane().await {
                        let _ = tx.send(SimulatorCommand::Disconnect);
                        poller.await; // All old state cleanup finishes before X-Plane can publish.
                        return MsfsExit::XPlane(bridge, frame);
                    }
                }
                if !*context.connected.lock() { let _ = tx.send(SimulatorCommand::Connect); }
            }
        }
    }
}

async fn run_xplane(
    context: &Context,
    commands: &mut mpsc::UnboundedReceiver<SimulatorCommand>,
    mut bridge: BridgeConnection,
    first: BridgeFrame,
    scenery: &mut super::scenery_cache::SceneryCache,
) -> bool {
    let mut frame = first;
    let mut last_ui = None::<Instant>;
    let mut previous_state = None;
    loop {
        context
            .profiles
            .apply(frame.snapshot.simulator_version, &mut frame.measurements);
        frame.measurements.runway_membership = frame.measurements.latitude.zip(frame.measurements.longitude)
            .and_then(|(lat, lon)| scenery.runway_membership(&frame.snapshot, lat, lon));
        frame.measurements.airport_data_loaded = scenery.index_for(&frame.snapshot).is_some();
        let output = {
            let _transition = context.transition.lock();
            let output = {
                let mut tracker = context.tracker.lock();
                context.xplane.lock().process(&frame, tracker.as_mut())
            };
            if output.state != MonitoringState::Duplicate {
                *context.monitoring.lock() = Some(output.state.clone());
                // Metadata is useful even when required aircraft measurements are missing.
                // Do not replace an active flight's source with a rejected instance.
                if output.state != MonitoringState::DifferentInstance {
                    *context.environment.lock() = Some(frame.measurements.environment.clone());
                }
                if previous_state.as_ref() != Some(&output.state) {
                    let _ = context.app.emit("simulator-monitor-state", &output.state);
                }
                let was_connected = *context.connected.lock();
                let ready = output.state == MonitoringState::Ready
                    || output.state == MonitoringState::Paused && was_connected;
                *context.connected.lock() = ready;
                if ready {
                    *context.environment.lock() = Some(frame.measurements.environment.clone());
                    if !was_connected {
                        let _ = context
                            .app
                            .emit("simulator-environment", &frame.measurements.environment);
                        let _ = context.app.emit("simulator-connected", true);
                    }
                } else if was_connected {
                    let _ = context
                        .app
                        .emit("simulator-error", "Simulator monitoring is suspended");
                }
                previous_state = Some(output.state.clone());
            }
            output
        };
        if output.state == MonitoringState::DifferentInstance {
            context.xplane.lock().scenery_status = super::scenery_cache::SceneryStatus::Unavailable;
        } else if output.state != MonitoringState::Duplicate {
            scenery.update(&frame.snapshot).await;
            context.xplane.lock().scenery_status = scenery.status.clone();
        }
        let mut has_events = false;
        for batch in output.batches {
            let result = monitor::publish_with_airports(&context.app, &context.tracker, batch,
                monitor::AirportSource::XPlane(scenery.index_for(&frame.snapshot)));
            has_events |= result.has_events;
            if let Some(error) = result.diversion_error {
                eprintln!("Simulator landing airport resolution: {error}");
            }
        }
        if let Some(data) = output.aircraft {
            if has_events || last_ui.is_none_or(|last| last.elapsed() >= Duration::from_millis(200))
            {
                let _ = context.app.emit("aircraft-data", &data);
                last_ui = Some(Instant::now());
            }
        }
        frame = match read_frame_or_stop(&mut bridge, commands).await {
            Ok(Some(frame)) => frame,
            Ok(None) => return true,
            Err(error) => {
                let _ = context
                    .app
                    .emit("simulator-error", format!("Simulator telemetry: {error}"));
                return false;
            }
        };
    }
}

async fn read_frame_or_stop(
    bridge: &mut BridgeConnection,
    commands: &mut mpsc::UnboundedReceiver<SimulatorCommand>,
) -> std::io::Result<Option<BridgeFrame>> {
    // Connect requests must not cancel a partially consumed frame.
    let next = bridge.next();
    tokio::pin!(next);
    loop {
        tokio::select! {
            result = &mut next => return result.map(Some),
            command = commands.recv() => {
                if !matches!(command, Some(SimulatorCommand::Connect)) { return Ok(None); }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ciallo_simulator_protocol::{encode, Snapshot, PROTOCOL_VERSION};
    use tokio::{io::AsyncWriteExt, net::TcpListener};

    #[tokio::test]
    async fn connect_requests_during_fragmented_frames_do_not_cancel_the_read() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut bridge = BridgeConnection::connect_to(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (mut server, _) = listener.accept().await.unwrap();
        let snapshot = Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "runtime-test".into(),
            sequence: 1,
            aircraft_generation: 1,
            captured_unix_ms: chrono::Utc::now().timestamp_millis() as u64,
            monotonic_us: 20000,
            simulator_version: 12000,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        };
        let bytes = encode(&snapshot).unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let sender = tokio::spawn(async move {
            for part in bytes.chunks(7) {
                server.write_all(part).await.unwrap();
                tx.send(SimulatorCommand::Connect).unwrap();
                tokio::task::yield_now().await;
            }
            // Keep command and TCP connections open until the completed frame is read.
            (server, tx)
        });
        let result = read_frame_or_stop(&mut bridge, &mut rx)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(result.snapshot, snapshot);
        let (_server, tx) = sender.await.unwrap();
        tx.send(SimulatorCommand::Disconnect).unwrap();
        assert!(read_frame_or_stop(&mut bridge, &mut rx)
            .await
            .unwrap()
            .is_none());
    }

    #[test]
    fn active_flight_source_prevents_cross_simulator_fallback() {
        use crate::models::flight::NetworkType;
        let mut flight = FlightTracker::new(
            "CCA1".into(),
            "ZBAA".into(),
            "ZSPD".into(),
            "A320".into(),
            NetworkType::Offline,
            None,
            None,
            35000.0,
        );
        flight.flight.environment.simulator = "X-Plane 12".into();
        assert!(flight_source(&Some(flight)) == Some(Source::XPlane));
        assert!(flight_source(&None).is_none());
    }
}
