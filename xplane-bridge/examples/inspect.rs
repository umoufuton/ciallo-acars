//! Read-only inspection of the real bridge. No simulator commands are sent.
use ciallo_simulator_protocol::{encode, read_snapshot, StreamContinuity, DEFAULT_PORT};
use std::{
    fs::OpenOptions,
    io::{self, Write},
    net::{Ipv4Addr, TcpStream},
    path::PathBuf,
    time::Duration,
};

#[path = "../src/datarefs.rs"]
mod datarefs;

fn options(args: impl IntoIterator<Item = String>) -> Result<(usize, Option<PathBuf>), String> {
    let mut args = args.into_iter();
    let mut frames = None;
    let mut output = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--frames" if frames.is_none() => {
                let count = args.next().and_then(|s| s.parse::<usize>().ok())
                    .filter(|count| (1..=100_000).contains(count))
                    .ok_or("--frames requires a number from 1 to 100000")?;
                frames = Some(count);
            }
            "--output" if output.is_none() => {
                output = Some(PathBuf::from(args.next().filter(|s| !s.is_empty() && !s.starts_with("--"))
                    .ok_or("--output requires a new JSONL file path")?));
            }
            _ => return Err(format!("Unknown or repeated option: {arg}")),
        }
    }
    Ok((frames.unwrap_or(120), output))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args == ["--help"] {
        println!("inspect [--frames 1..100000] [--output NEW_FILE.jsonl]\nReads local telemetry only. Stop ACARS monitoring first; the plugin accepts one client.\nCapture files contain raw telemetry, aircraft identity, coordinates and the installation path.");
        return Ok(());
    }
    let (frames, output) = options(args).map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e))?;
    let mut socket = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, DEFAULT_PORT).into(), Duration::from_secs(2))?;
    socket.set_read_timeout(Some(Duration::from_secs(5)))?;
    // Never overwrite an existing flight capture. On failure, completed lines
    // remain usable; no success summary is printed for a partial capture.
    let mut output = output.map(|path| OpenOptions::new().write(true).create_new(true).open(path)).transpose()?;
    let mut continuity = StreamContinuity::default();
    for index in 0..frames {
        let frame = read_snapshot(&mut socket)?;
        let state = continuity.observe(&frame)?;
        if index == 0 {
            println!("protocol={} plugin={} session={} aircraft_generation={}",
                frame.protocol, frame.plugin_version, frame.session, frame.aircraft_generation);
            let missing: Vec<_> = datarefs::DATAREFS.iter().filter(|name| !frame.values.contains_key(**name)).copied().collect();
            println!("Absent datarefs in first snapshot (some are version-specific): {}", missing.join(", "));
        }
        if let Some(output) = output.as_mut() {
            let encoded = encode(&frame)?;
            output.write_all(&encoded[4..])?;
            output.write_all(b"\n")?;
            output.flush()?;
        }
        println!(
            "XP {} seq={} continuity={:?} fields={} lat={:?} lon={:?} on_ground={:?}",
            frame.simulator_version,
            frame.sequence,
            state,
            frame.values.len(),
            frame.number("sim/flightmodel/position/latitude"),
            frame.number("sim/flightmodel/position/longitude"),
            frame.number("sim/flightmodel/failures/onground_any")
        );
    }
    println!("Completed {frames} snapshots. This checks telemetry transport, not event accuracy or aircraft compatibility.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn capture_options_are_bounded_and_cannot_silently_replace_an_output_path() {
        let parse = |args: &[&str]| options(args.iter().map(|s| s.to_string()));
        assert_eq!(parse(&[]).unwrap(), (120, None));
        assert_eq!(parse(&["--output", "flight samples.jsonl", "--frames", "600"]).unwrap(),
            (600, Some(PathBuf::from("flight samples.jsonl"))));
        for args in [vec!["--frames", "0"], vec!["--frames", "100001"], vec!["--frames"],
            vec!["--output", "--frames", "2"], vec!["--output", "a", "--output", "b"]] {
            assert!(parse(&args).is_err());
        }
    }
}
