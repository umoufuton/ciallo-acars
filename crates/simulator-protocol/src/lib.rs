//! Versioned, read-only telemetry transport shared by the desktop and X-Plane plugin.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{self, Read, Write};

pub const PROTOCOL_VERSION: u32 = 1;
pub const DEFAULT_PORT: u16 = 49079;
pub const MAX_FRAME_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Continuity {
    Initial,
    Continuous,
    Duplicate,
    Gap,
    SessionChanged,
    AircraftChanged,
    Reset,
}

#[derive(Default)]
pub struct StreamContinuity {
    previous: Option<StreamPosition>,
}

struct StreamPosition {
    session: String,
    sequence: u64,
    generation: u64,
    time: u64,
    resets: u64,
    crashes: u64,
}

impl StreamContinuity {
    /// No comparison uses wall time or simulation rate: paused and accelerated frames
    /// still advance the plugin's monotonic clock and transport sequence.
    pub fn observe(&mut self, snapshot: &Snapshot) -> io::Result<Continuity> {
        snapshot.validate()?;
        let result = match self.previous.as_ref() {
            None => Continuity::Initial,
            Some(previous) if previous.session != snapshot.session => {
                Continuity::SessionChanged
            }
            Some(previous) if snapshot.sequence <= previous.sequence => {
                return Ok(Continuity::Duplicate)
            }
            Some(previous) if snapshot.aircraft_generation < previous.generation
                || snapshot.discontinuity_count < previous.resets
                || snapshot.crash_count < previous.crashes => {
                return Err(invalid("simulator lifecycle counter regressed within a session"))
            }
            Some(previous) if previous.generation != snapshot.aircraft_generation => {
                Continuity::AircraftChanged
            }
            Some(previous) if previous.resets != snapshot.discontinuity_count => {
                Continuity::Reset
            }
            Some(previous) if snapshot.monotonic_us <= previous.time => Continuity::Reset,
            Some(previous)
                if snapshot.sequence != previous.sequence.saturating_add(1)
                    || snapshot.monotonic_us.saturating_sub(previous.time) > 500_000 =>
            {
                Continuity::Gap
            }
            _ => Continuity::Continuous,
        };
        self.previous = Some(StreamPosition {
            session: snapshot.session.clone(),
            sequence: snapshot.sequence,
            generation: snapshot.aircraft_generation,
            time: snapshot.monotonic_us,
            resets: snapshot.discontinuity_count,
            crashes: snapshot.crash_count,
        });
        Ok(result)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "snake_case")]
pub enum DataValue {
    Number(f64),
    Array(Vec<f64>),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Snapshot {
    pub protocol: u32,
    pub session: String,
    pub sequence: u64,
    pub aircraft_generation: u64,
    pub captured_unix_ms: u64,
    pub monotonic_us: u64,
    pub simulator_version: i32,
    pub plugin_version: String,
    /// Optional for protocol-1 senders predating installation identity.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installation_path: Option<String>,
    /// Increasing counters survive queue drops; consumers baseline them on connection.
    pub crash_count: u64,
    pub discontinuity_count: u64,
    /// Missing/type-mismatched datarefs are absent, never silently replaced by zero.
    pub values: BTreeMap<String, DataValue>,
}

impl Snapshot {
    pub fn number(&self, name: &str) -> Option<f64> {
        match self.values.get(name)? {
            DataValue::Number(value) if value.is_finite() => Some(*value),
            _ => None,
        }
    }

    pub fn validate(&self) -> io::Result<()> {
        if self.protocol != PROTOCOL_VERSION {
            return Err(invalid("incompatible simulator protocol"));
        }
        if !(11000..13000).contains(&self.simulator_version)
            || self.session.is_empty()
            || self.session.len() > 128
            || self.plugin_version.len() > 64
            || self.values.len() > 256
        {
            return Err(invalid("invalid simulator identity or field count"));
        }
        for (key, value) in &self.values {
            if key.len() > 256 || !key.starts_with("sim/") {
                return Err(invalid("invalid dataref name"));
            }
            let valid = match value {
                DataValue::Number(number) => number.is_finite(),
                DataValue::Array(values) => {
                    values.len() <= 64 && values.iter().all(|v| v.is_finite())
                }
                DataValue::Text(value) => value.len() <= 1024,
            };
            if !valid {
                return Err(invalid("invalid dataref value"));
            }
        }
        if self.installation_path.as_ref().is_some_and(|path|
            path.is_empty() || path.len() > 4096 || path.chars().any(char::is_control)) {
            return Err(invalid("invalid installation path"));
        }
        Ok(())
    }
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

pub fn encode(snapshot: &Snapshot) -> io::Result<Vec<u8>> {
    snapshot.validate()?;
    let body = serde_json::to_vec(snapshot).map_err(|e| invalid(&e.to_string()))?;
    if body.len() > MAX_FRAME_BYTES {
        return Err(invalid("simulator frame too large"));
    }
    let mut frame = Vec::with_capacity(body.len() + 4);
    frame.extend_from_slice(&(body.len() as u32).to_be_bytes());
    frame.extend_from_slice(&body);
    Ok(frame)
}

pub fn write_snapshot(writer: &mut impl Write, snapshot: &Snapshot) -> io::Result<()> {
    writer.write_all(&encode(snapshot)?)
}

pub fn decode_body(body: &[u8]) -> io::Result<Snapshot> {
    if body.is_empty() || body.len() > MAX_FRAME_BYTES {
        return Err(invalid("invalid frame size"));
    }
    let snapshot: Snapshot = serde_json::from_slice(body).map_err(|e| invalid(&e.to_string()))?;
    snapshot.validate()?;
    Ok(snapshot)
}

pub fn read_snapshot(reader: &mut impl Read) -> io::Result<Snapshot> {
    let mut header = [0; 4];
    reader.read_exact(&mut header)?;
    let length = u32::from_be_bytes(header) as usize;
    if length == 0 || length > MAX_FRAME_BYTES {
        return Err(invalid("invalid frame size"));
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    decode_body(&body)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installation_identity_is_optional_and_preserves_utf8_without_accepting_control_bytes() {
        let original = sample();
        let legacy = serde_json::to_vec(&original).unwrap();
        assert!(!String::from_utf8_lossy(&legacy).contains("installation_path"));
        assert_eq!(decode_body(&legacy).unwrap().installation_path, None);
        let mut current = original;
        current.installation_path = Some("F:/模拟器/X-Plane 12/".into());
        assert_eq!(decode_body(&serde_json::to_vec(&current).unwrap()).unwrap(), current);
        for path in [String::new(), "F:/XP\0/".into(), "a".repeat(4097)] {
            current.installation_path = Some(path);
            assert!(encode(&current).is_err());
        }
    }
    fn sample() -> Snapshot {
        Snapshot {
            protocol: PROTOCOL_VERSION,
            session: "test-session".into(),
            sequence: 1,
            aircraft_generation: 0,
            captured_unix_ms: 1000,
            monotonic_us: 123,
            simulator_version: 11550,
            plugin_version: "0.1.0".into(),
            installation_path: None,
            crash_count: 0,
            discontinuity_count: 0,
            values: BTreeMap::from([(
                "sim/flightmodel/position/latitude".into(),
                DataValue::Number(31.1234567890123),
            )]),
        }
    }
    #[test]
    fn framing_handles_fragmentation_and_multiple_messages_without_precision_loss() {
        struct Fragments(std::io::Cursor<Vec<u8>>);
        impl Read for Fragments {
            fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
                let count = output.len().min(3);
                self.0.read(&mut output[..count])
            }
        }
        let frame = encode(&sample()).unwrap();
        let mut reader = Fragments(std::io::Cursor::new([frame.clone(), frame].concat()));
        assert_eq!(read_snapshot(&mut reader).unwrap(), sample());
        assert_eq!(read_snapshot(&mut reader).unwrap(), sample());
    }
    #[test]
    fn rejects_unbounded_allocations_and_truncated_frames() {
        assert!(read_snapshot(&mut &u32::MAX.to_be_bytes()[..]).is_err());
        let frame = encode(&sample()).unwrap();
        assert!(read_snapshot(&mut &frame[..frame.len() - 1]).is_err());
    }
    #[test]
    fn rejects_wrong_protocol_and_nonfinite_values() {
        let mut s = sample();
        s.protocol += 1;
        assert!(encode(&s).is_err());
        s.protocol = PROTOCOL_VERSION;
        s.values
            .insert("sim/bad".into(), DataValue::Number(f64::NAN));
        assert!(encode(&s).is_err());
    }
    #[test]
    fn missing_value_is_not_zero() {
        assert_eq!(sample().number("sim/missing"), None);
    }

    #[test]
    fn tracks_drops_reloads_duplicates_and_session_changes() {
        let mut stream = StreamContinuity::default();
        let mut s = sample();
        assert_eq!(stream.observe(&s).unwrap(), Continuity::Initial);
        s.sequence += 1;
        s.monotonic_us += 16_000;
        assert_eq!(stream.observe(&s).unwrap(), Continuity::Continuous);
        assert_eq!(stream.observe(&s).unwrap(), Continuity::Duplicate);
        s.sequence += 2;
        s.monotonic_us += 32_000;
        assert_eq!(stream.observe(&s).unwrap(), Continuity::Gap);
        s.aircraft_generation += 1;
        s.sequence += 1;
        s.monotonic_us += 16_000;
        assert_eq!(stream.observe(&s).unwrap(), Continuity::AircraftChanged);
        s.session = "new-session".into();
        s.sequence = 1;
        assert_eq!(stream.observe(&s).unwrap(), Continuity::SessionChanged);
        s.discontinuity_count += 1;
        s.sequence += 1;
        s.monotonic_us += 16_000;
        assert_eq!(stream.observe(&s).unwrap(), Continuity::Reset);
    }

    #[test]
    fn reports_long_sample_stalls_even_without_sequence_loss() {
        let mut stream = StreamContinuity::default();
        let mut s = sample();
        stream.observe(&s).unwrap();
        s.sequence += 1;
        s.monotonic_us += 800_000;
        assert_eq!(stream.observe(&s).unwrap(), Continuity::Gap);
    }

    #[test]
    fn lifecycle_regression_is_rejected_without_changing_last_accepted_position() {
        let mut s = sample();
        s.aircraft_generation = 2;
        s.discontinuity_count = 3;
        s.crash_count = 4;
        let mut stream = StreamContinuity::default();
        stream.observe(&s).unwrap();
        let mut next = s.clone();
        next.sequence += 1;
        next.monotonic_us += 16_000;
        for field in 0..3 {
            let mut bad = next.clone();
            match field { 0 => bad.aircraft_generation -= 1, 1 => bad.discontinuity_count -= 1, _ => bad.crash_count -= 1 }
            assert!(stream.observe(&bad).is_err());
        }
        assert_eq!(stream.observe(&next).unwrap(), Continuity::Continuous);
        // A replayed older packet cannot restore an obsolete aircraft or reset count.
        s.aircraft_generation = 0;
        s.discontinuity_count = 0;
        s.crash_count = 0;
        assert_eq!(stream.observe(&s).unwrap(), Continuity::Duplicate);
        next.sequence += 1;
        next.monotonic_us += 16_000;
        assert_eq!(stream.observe(&next).unwrap(), Continuity::Continuous);
        s.session = "new-process".into();
        assert_eq!(stream.observe(&s).unwrap(), Continuity::SessionChanged);
    }
}
