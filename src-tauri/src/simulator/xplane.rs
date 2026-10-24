//! Read-only bridge transport. A connected socket is not yet a monitor-ready aircraft.
use super::{
    clock::{CaptureClock, CaptureTime, FreshnessGuard},
    landing::{LandingObservation, LandingObserver},
    normalize::{normalize, XPlaneMeasurements},
};
use ciallo_simulator_protocol::{
    decode_body, Continuity, Snapshot, StreamContinuity, DEFAULT_PORT, MAX_FRAME_BYTES,
};
use std::{
    io,
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};
use tokio::{io::AsyncReadExt, net::TcpStream, time::timeout};

pub struct BridgeConnection {
    stream: TcpStream,
    continuity: StreamContinuity,
    failed: bool,
    landing: LandingObserver,
    clock: CaptureClock,
    freshness: FreshnessGuard,
}

pub struct BridgeFrame {
    pub captured: CaptureTime,
    pub snapshot: Snapshot,
    pub continuity: Continuity,
    pub measurements: XPlaneMeasurements,
    pub landing: Option<LandingObservation>,
}

impl BridgeConnection {
    pub async fn connect() -> io::Result<Self> {
        Self::connect_to(SocketAddr::from((Ipv4Addr::LOCALHOST, DEFAULT_PORT))).await
    }

    pub(crate) async fn connect_to(address: SocketAddr) -> io::Result<Self> {
        if !address.ip().is_loopback() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Only local simulator connections are supported",
            ));
        }
        let stream = timeout(Duration::from_millis(500), TcpStream::connect(address))
            .await
            .map_err(|_| {
                io::Error::new(io::ErrorKind::TimedOut, "Simulator connection timed out")
            })??;
        stream.set_nodelay(true)?;
        Ok(Self {
            stream,
            continuity: StreamContinuity::default(),
            failed: false,
            landing: LandingObserver::default(),
            clock: CaptureClock::default(),
            freshness: FreshnessGuard::default(),
        })
    }

    pub async fn next(&mut self) -> io::Result<BridgeFrame> {
        if self.failed {
            return Err(io::Error::new(
                io::ErrorKind::NotConnected,
                "Simulator stream requires reconnection",
            ));
        }
        // Leave poisoned on error OR cancellation. A partially-read TCP frame must never
        // be resumed as a new header if the caller drops this future in tokio::select!.
        self.failed = true;
        let snapshot = timeout(Duration::from_secs(5), async {
            let mut header = [0u8; 4];
            self.stream.read_exact(&mut header).await?;
            let length = u32::from_be_bytes(header) as usize;
            if length == 0 || length > MAX_FRAME_BYTES {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Invalid simulator frame size",
                ));
            }
            let mut body = vec![0; length];
            self.stream.read_exact(&mut body).await?;
            decode_body(&body)
        })
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "Simulator telemetry stopped"))??;
        let continuity = self.continuity.observe(&snapshot)?;
        self.freshness.check(&snapshot, continuity, chrono::Utc::now(), std::time::Instant::now())?;
        let captured = self.clock.observe(&snapshot, continuity)?;
        let mut measurements = normalize(&snapshot)?;
        measurements.captured_unix_ms = u64::try_from(captured.utc.timestamp_millis())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "Invalid capture timestamp"))?;
        let landing = self
            .landing
            .observe(snapshot.sequence, continuity, &measurements);
        self.failed = false;
        Ok(BridgeFrame {
            captured,
            snapshot,
            continuity,
            measurements,
            landing,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ciallo_simulator_protocol::{encode, PROTOCOL_VERSION};
    use tokio::{io::AsyncWriteExt, net::TcpListener};

    fn snapshot(sequence: u64) -> Snapshot {
        Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "desktop-transport-test".into(),
            sequence,
            aircraft_generation: 1,
            captured_unix_ms: chrono::Utc::now().timestamp_millis() as u64,
            monotonic_us: sequence * 20_000,
            simulator_version: 11550,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: Default::default(),
        }
    }

    #[tokio::test]
    async fn desktop_accepts_plugin_frames_and_reports_sequence_gaps() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let mut bridge = BridgeConnection::connect_to(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (mut server, _) = listener.accept().await.unwrap();
        let sending = tokio::spawn(async move {
            for sequence in [1, 2, 4] {
                for bytes in encode(&snapshot(sequence)).unwrap().chunks(7) {
                    server.write_all(bytes).await.unwrap();
                }
            }
        });
        let first = bridge.next().await.unwrap();
        assert_eq!(first.snapshot.simulator_version, 11550);
        assert_eq!(first.continuity, Continuity::Initial);
        assert_eq!(
            bridge.next().await.unwrap().continuity,
            Continuity::Continuous
        );
        assert_eq!(bridge.next().await.unwrap().continuity, Continuity::Gap);
        sending.await.unwrap();
    }

    #[tokio::test]
    async fn cancelled_partial_frame_requires_reconnection() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let mut bridge = BridgeConnection::connect_to(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (mut server, _) = listener.accept().await.unwrap();
        server.write_all(&[0, 0]).await.unwrap();
        assert!(timeout(Duration::from_millis(30), bridge.next())
            .await
            .is_err());
        assert_eq!(
            bridge.next().await.err().unwrap().kind(),
            io::ErrorKind::NotConnected
        );
    }

    #[tokio::test]
    async fn buffered_old_frame_is_rejected_and_connection_cannot_resume() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let mut bridge = BridgeConnection::connect_to(listener.local_addr().unwrap()).await.unwrap();
        let (mut server, _) = listener.accept().await.unwrap();
        let mut old = snapshot(1);
        old.captured_unix_ms -= 10_000;
        server.write_all(&encode(&old).unwrap()).await.unwrap();
        assert_eq!(bridge.next().await.err().unwrap().kind(), io::ErrorKind::InvalidData);
        assert_eq!(bridge.next().await.err().unwrap().kind(), io::ErrorKind::NotConnected);
    }

    #[tokio::test]
    async fn oversized_frame_is_rejected_before_allocation() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let mut bridge = BridgeConnection::connect_to(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (mut server, _) = listener.accept().await.unwrap();
        server.write_all(&u32::MAX.to_be_bytes()).await.unwrap();
        assert_eq!(
            bridge.next().await.err().unwrap().kind(),
            io::ErrorKind::InvalidData
        );
        assert_eq!(
            bridge.next().await.err().unwrap().kind(),
            io::ErrorKind::NotConnected
        );
    }
}
