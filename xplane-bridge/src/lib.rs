mod datarefs;
mod sdk;
mod transport;

use ciallo_simulator_protocol::{Snapshot, PROTOCOL_VERSION};
use sdk::{CreateFlightLoop, DataRef, Handle, Sdk};
use std::{
    cell::RefCell,
    ffi::c_char,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, SyncSender, TrySendError},
        Arc,
    },
    thread::JoinHandle,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

struct Plugin {
    sdk: Sdk,
    refs: Vec<DataRef>,
    flight_loop: Handle,
    tx: Option<SyncSender<transport::QueuedSnapshot>>,
    stopping: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
    started: Instant,
    last_sample: Option<Instant>,
    session: String,
    sequence: u64,
    generation: u64,
    crash_count: u64,
    discontinuities: u64,
    version: i32,
    installation_path: Option<String>,
}

// SDK handles never leave the host callback thread. The worker receives owned snapshots.
thread_local! { static PLUGIN: RefCell<Option<Plugin>> = const { RefCell::new(None) }; }

impl Plugin {
    fn enable(&mut self) -> Result<(), String> {
        if self.worker.is_some() {
            return Ok(());
        }
        self.refs = datarefs::DATAREFS
            .iter()
            .filter_map(|name| self.sdk.find(name))
            .collect();
        let (tx, rx) = mpsc::sync_channel(256);
        self.stopping = Arc::new(AtomicBool::new(false));
        self.worker = Some(transport::start(rx, self.stopping.clone()).map_err(|e| e.to_string())?);
        self.tx = Some(tx);
        self.session = format!("{}-{}", std::process::id(), unix_ms());
        self.started = Instant::now();
        self.sequence = 0;
        self.last_sample = None;
        let mut config = CreateFlightLoop {
            size: std::mem::size_of::<CreateFlightLoop>() as i32,
            phase: 1,
            callback: sample_loop,
            refcon: std::ptr::null_mut(),
        };
        self.flight_loop = unsafe { (self.sdk.create_loop)(&mut config) };
        if self.flight_loop.is_null() {
            self.disable();
            return Err("Flight loop creation failed".into());
        }
        unsafe {
            (self.sdk.schedule_loop)(self.flight_loop, -1.0, 1);
        }
        self.sdk.log(&format!(
            "Enabled XP {} with {} readable datarefs",
            self.version,
            self.refs.len()
        ));
        Ok(())
    }

    fn disable(&mut self) {
        if !self.flight_loop.is_null() {
            unsafe {
                (self.sdk.destroy_loop)(self.flight_loop);
            }
            self.flight_loop = std::ptr::null_mut();
        }
        self.stopping.store(true, Ordering::Release);
        self.tx.take();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }

    fn sample(&mut self) -> Result<(), &'static str> {
        let now = Instant::now();
        if self
            .last_sample
            .is_some_and(|t| now.duration_since(t) < Duration::from_millis(15))
        {
            return Ok(());
        }
        self.last_sample = Some(now);
        self.sequence += 1;
        let values = self
            .refs
            .iter()
            .filter_map(|r| self.sdk.read(r).map(|v| (r.name.to_string(), v)))
            .collect();
        let snapshot = Snapshot {
            protocol: PROTOCOL_VERSION,
            session: self.session.clone(),
            sequence: self.sequence,
            aircraft_generation: self.generation,
            captured_unix_ms: unix_ms(),
            monotonic_us: self.started.elapsed().as_micros() as u64,
            simulator_version: self.version,
            plugin_version: env!("CARGO_PKG_VERSION").into(),
            installation_path: self.installation_path.clone(),
            crash_count: self.crash_count,
            discontinuity_count: self.discontinuities,
            values,
        };
        // A full queue drops this frame; sequence numbers expose the gap to the client.
        if let Some(tx) = self.tx.as_ref() {
            if let Err(TrySendError::Disconnected(_)) =
                tx.try_send(transport::QueuedSnapshot::new(snapshot))
            {
                return Err("Telemetry worker disconnected; disable and enable the plugin to retry");
            }
        }
        Ok(())
    }

    fn stop_failed_sampling(&mut self, reason: &str) {
        // Do not destroy a flight loop from within its own callback or wait for
        // socket writes here. Disable/Stop still owns loop destruction and join.
        self.stopping.store(true, Ordering::Release);
        self.tx.take();
        self.sdk.log(reason);
    }
}

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

unsafe extern "C" fn sample_loop(_: f32, _: f32, _: i32, _: Handle) -> f32 {
    let result = catch_unwind(AssertUnwindSafe(|| {
        PLUGIN.with(|state| {
            if let Some(plugin) = state.borrow_mut().as_mut() {
                plugin.sample()
            } else {
                Err("Plugin state unavailable")
            }
        })
    }));
    let reason = match result {
        Ok(Ok(())) => return -1.0,
        Ok(Err(reason)) => reason,
        Err(_) => "Sampling panicked; disable and enable the plugin to retry",
    };
    // Keep the failure path inside the FFI unwind boundary as well. The first
    // borrow has unwound before we try to stop transmission and report failure.
    let _ = catch_unwind(AssertUnwindSafe(|| {
        PLUGIN.with(|state| {
            if let Ok(mut state) = state.try_borrow_mut() {
                if let Some(plugin) = state.as_mut() {
                    plugin.stop_failed_sampling(reason);
                }
            }
        });
    }));
    0.0
}

unsafe fn output_string(output: *mut c_char, text: &[u8]) {
    if !output.is_null() {
        std::ptr::copy_nonoverlapping(text.as_ptr().cast(), output, text.len());
    }
}

/// # Safety
/// Called by X-Plane with three writable buffers of at least 256 bytes.
#[no_mangle]
pub unsafe extern "C" fn XPluginStart(
    name: *mut c_char,
    signature: *mut c_char,
    description: *mut c_char,
) -> i32 {
    catch_unwind(AssertUnwindSafe(|| {
        output_string(name, b"CialloBridge\0");
        output_string(signature, b"org.ciallo.acars.bridge\0");
        output_string(description, b"Read-only flight telemetry for CialloACARS\0");
        let Ok(sdk) = Sdk::load() else {
            return 0;
        };
        let (mut version, mut sdk_version, mut host) = (0, 0, 0);
        (sdk.versions)(&mut version, &mut sdk_version, &mut host);
        if !(11000..13000).contains(&version) {
            sdk.log("X-Plane 11 or 12 is required");
            return 0;
        }
        PLUGIN.with(|state| {
            let installation_path = sdk.installation_path();
            *state.borrow_mut() = Some(Plugin {
                sdk,
                refs: Vec::new(),
                flight_loop: std::ptr::null_mut(),
                tx: None,
                stopping: Arc::new(AtomicBool::new(false)),
                worker: None,
                started: Instant::now(),
                last_sample: None,
                session: String::new(),
                sequence: 0,
                generation: 0,
                crash_count: 0,
                discontinuities: 0,
                version,
                installation_path,
            })
        });
        1
    }))
    .unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn XPluginEnable() -> i32 {
    catch_unwind(AssertUnwindSafe(|| {
        PLUGIN.with(|state| {
            let mut state = state.borrow_mut();
            let Some(plugin) = state.as_mut() else {
                return 0;
            };
            match plugin.enable() {
                Ok(()) => 1,
                Err(error) => {
                    plugin.sdk.log(&error);
                    0
                }
            }
        })
    }))
    .unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn XPluginDisable() {
    let _ = catch_unwind(AssertUnwindSafe(|| {
        PLUGIN.with(|state| {
            if let Some(plugin) = state.borrow_mut().as_mut() {
                plugin.disable();
            }
        })
    }));
}

#[no_mangle]
pub extern "C" fn XPluginStop() {
    XPluginDisable();
    let _ = catch_unwind(AssertUnwindSafe(|| {
        PLUGIN.with(|state| {
            state.borrow_mut().take();
        })
    }));
}

#[no_mangle]
pub extern "C" fn XPluginReceiveMessage(sender: i32, message: i32, parameter: Handle) {
    if sender != 0 {
        return;
    } // Only trust lifecycle messages from X-Plane itself.
    let _ = catch_unwind(AssertUnwindSafe(|| {
        PLUGIN.with(|state| {
            if let Some(plugin) = state.borrow_mut().as_mut() {
                match message {
                    101 => plugin.crash_count += 1,
                    102 if parameter.is_null() => {
                        plugin.generation += 1;
                        plugin.refs = datarefs::DATAREFS
                            .iter()
                            .filter_map(|name| plugin.sdk.find(name))
                            .collect();
                    }
                    103 => plugin.discontinuities += 1,
                    _ => {}
                }
            }
        })
    }));
}
