use ciallo_simulator_protocol::{write_snapshot, Snapshot, DEFAULT_PORT};
use std::{
    io,
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, RecvTimeoutError},
        Arc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

// Retain short bursts, but never drain seconds of old flight data as live data.
const MAX_QUEUE_AGE: Duration = Duration::from_millis(250);

pub struct QueuedSnapshot {
    snapshot: Snapshot,
    queued_at: Instant,
}

impl QueuedSnapshot {
    pub fn new(snapshot: Snapshot) -> Self {
        Self {
            snapshot,
            queued_at: Instant::now(),
        }
    }

    fn into_fresh(self, now: Instant) -> Option<Snapshot> {
        (now.saturating_duration_since(self.queued_at) <= MAX_QUEUE_AGE).then_some(self.snapshot)
    }
}

pub fn start(
    receiver: Receiver<QueuedSnapshot>,
    stopping: Arc<AtomicBool>,
) -> io::Result<JoinHandle<()>> {
    // Binding happens once during enable; no SDK access or socket work in the flight loop.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, DEFAULT_PORT))?;
    start_on(listener, receiver, stopping)
}

fn start_on(
    listener: TcpListener,
    receiver: Receiver<QueuedSnapshot>,
    stopping: Arc<AtomicBool>,
) -> io::Result<JoinHandle<()>> {
    listener.set_nonblocking(true)?;
    thread::Builder::new()
        .name("ciallo-xplane-ipc".into())
        .spawn(move || {
            let mut client: Option<TcpStream> = None;
            while !stopping.load(Ordering::Acquire) {
                if client.is_none() {
                    if let Ok((stream, peer)) = listener.accept() {
                        if peer.ip().is_loopback() {
                            let configured = stream
                                .set_write_timeout(Some(Duration::from_millis(200)))
                                .is_ok()
                                && stream.set_nodelay(true).is_ok();
                            if configured {
                                client = Some(stream);
                            }
                        }
                    }
                }
                match receiver.recv_timeout(Duration::from_millis(50)) {
                    Ok(queued) => {
                        if stopping.load(Ordering::Acquire) {
                            break;
                        }
                        let Some(snapshot) = queued.into_fresh(Instant::now()) else {
                            // Preserve producer sequence numbers so the desktop sees the gap.
                            continue;
                        };
                        if let Some(stream) = client.as_mut() {
                            // After a partial write discard the connection, never restart its frame.
                            if write_snapshot(stream, &snapshot).is_err() {
                                client = None;
                            }
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn snapshot(sequence: u64) -> Snapshot {
        Snapshot {
            protocol: ciallo_simulator_protocol::PROTOCOL_VERSION,
            session: "queue-test".into(),
            sequence,
            aircraft_generation: 1,
            captured_unix_ms: 1,
            monotonic_us: sequence * 20000,
            simulator_version: 12000,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        }
    }

    #[test]
    fn stopping_sampler_closes_connected_stream_and_releases_listener() {
        use std::io::Read;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let mut client = TcpStream::connect(address).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let (tx, rx) = mpsc::sync_channel(4);
        tx.send(QueuedSnapshot::new(snapshot(1))).unwrap();
        let stopping = Arc::new(AtomicBool::new(false));
        let worker = start_on(listener, rx, stopping.clone()).unwrap();
        assert_eq!(ciallo_simulator_protocol::read_snapshot(&mut client).unwrap().sequence, 1);

        // Same shutdown signals used when sampling fails: no host-thread join.
        stopping.store(true, Ordering::Release);
        drop(tx);
        assert_eq!(client.read(&mut [0u8; 1]).unwrap(), 0);
        worker.join().unwrap();
        assert!(TcpListener::bind(address).is_ok());
    }

    #[test]
    fn queue_age_uses_monotonic_time_without_rewriting_capture_or_sequence() {
        let now = Instant::now();
        let queued = QueuedSnapshot {
            snapshot: snapshot(8),
            queued_at: now,
        };
        let original = queued.snapshot.clone();
        assert_eq!(queued.into_fresh(now + MAX_QUEUE_AGE), Some(original));
        let stale = QueuedSnapshot {
            snapshot: snapshot(9),
            queued_at: now,
        };
        assert!(stale
            .into_fresh(now + MAX_QUEUE_AGE + Duration::from_nanos(1))
            .is_none());
    }

    #[test]
    fn loopback_skips_expired_backlog_and_delivers_new_sequence() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        // Connect before spawning the worker so the stale queue is processed with a client.
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let (tx, rx) = mpsc::sync_channel(256);
        let old = Instant::now() - Duration::from_secs(2);
        for sequence in 1..=64 {
            tx.send(QueuedSnapshot {
                snapshot: snapshot(sequence),
                queued_at: old,
            })
            .unwrap();
        }
        tx.send(QueuedSnapshot::new(snapshot(65))).unwrap();
        let stopping = Arc::new(AtomicBool::new(false));
        let worker = start_on(listener, rx, stopping.clone()).unwrap();
        let received = ciallo_simulator_protocol::read_snapshot(&mut client);
        stopping.store(true, Ordering::Release);
        worker.join().unwrap();
        assert_eq!(received.unwrap(), snapshot(65));
    }
    #[test]
    fn idle_worker_shuts_down_before_plugin_unload() {
        let (_tx, rx) = mpsc::sync_channel(4);
        let stopping = Arc::new(AtomicBool::new(false));
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let worker = start_on(listener, rx, stopping.clone()).unwrap();
        stopping.store(true, Ordering::Release);
        worker.join().unwrap();
        // The listener is released before the worker is joined.
        assert!(TcpListener::bind(address).is_ok());
    }

    #[test]
    fn transmits_valid_snapshot_over_loopback() {
        use ciallo_simulator_protocol::{read_snapshot, PROTOCOL_VERSION};
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let (tx, rx) = mpsc::sync_channel(4);
        let stopping = Arc::new(AtomicBool::new(false));
        let worker = start_on(listener, rx, stopping.clone()).unwrap();
        let mut client = TcpStream::connect(address).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let sample = Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "socket-test".into(),
            sequence: 4,
            aircraft_generation: 1,
            captured_unix_ms: 1,
            monotonic_us: 20,
            simulator_version: 12000,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        };
        // The worker may already be waiting on the receiver before accept sees this client.
        // Send periodically until the connection has received a sample.
        let sending = std::thread::spawn(move || {
            for _ in 0..5 {
                let _ = tx.send(QueuedSnapshot::new(sample.clone()));
                std::thread::sleep(Duration::from_millis(60));
            }
            sample
        });
        let received = read_snapshot(&mut client);
        let sent = sending.join().unwrap();
        stopping.store(true, Ordering::Release);
        worker.join().unwrap();
        assert_eq!(received.unwrap(), sent);
    }
}
