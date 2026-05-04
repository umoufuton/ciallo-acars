use simconnect::{DispatchResult, SimConnector};

use crate::models::flight::SimEnvironment;

// Define IDs for the two string requests (must not collide with poller's ID 0)
const DEFINE_AIRCRAFT_TITLE: u32 = 10;
const DEFINE_AIRCRAFT_TYPE: u32 = 11;

/// 256-byte buffer matching SimConnect STRING256 layout.
#[repr(C)]
struct Str256 {
    data: [u8; 256],
}

impl Str256 {
    fn to_string_lossy(&self) -> String {
        let end = self.data.iter().position(|&b| b == 0).unwrap_or(256);
        String::from_utf8_lossy(&self.data[..end])
            .trim()
            .to_string()
    }
}

/// Perform a synchronous one-shot query for aircraft string variables.
/// Blocks briefly (pumps the message loop until both responses arrive or
/// a timeout of ~200 iterations × 5 ms ≈ 1 s is reached).
pub fn read_aircraft_strings(conn: &mut SimConnector) -> (String, String) {
    let str256 = simconnect::SIMCONNECT_DATATYPE_SIMCONNECT_DATATYPE_STRING256;

    // Register separate define IDs for each string variable
    conn.add_data_definition(DEFINE_AIRCRAFT_TITLE, "TITLE", "", str256, u32::MAX, 0.0);
    conn.add_data_definition(DEFINE_AIRCRAFT_TYPE, "ATC MODEL", "", str256, u32::MAX, 0.0);

    // Request once (SIMCONNECT_PERIOD_ONCE = 0 triggers a single delivery)
    conn.request_data_on_sim_object(
        DEFINE_AIRCRAFT_TITLE,
        DEFINE_AIRCRAFT_TITLE,
        0,
        simconnect::SIMCONNECT_PERIOD_SIMCONNECT_PERIOD_ONCE,
        0,
        0,
        0,
        0,
    );
    conn.request_data_on_sim_object(
        DEFINE_AIRCRAFT_TYPE,
        DEFINE_AIRCRAFT_TYPE,
        0,
        simconnect::SIMCONNECT_PERIOD_SIMCONNECT_PERIOD_ONCE,
        0,
        0,
        0,
        0,
    );

    let mut title = String::new();
    let mut atc_model = String::new();
    let mut got_title = false;
    let mut got_type = false;

    // Drain the message queue until we have both responses
    for _ in 0..200 {
        match conn.get_next_message() {
            Ok(DispatchResult::SimObjectData(data)) => unsafe {
                let ptr = std::ptr::addr_of!(data.dwData) as *const Str256;
                let s = std::ptr::read_unaligned(ptr).to_string_lossy();

                if data.dwDefineID == DEFINE_AIRCRAFT_TITLE {
                    title = s;
                    got_title = true;
                } else if data.dwDefineID == DEFINE_AIRCRAFT_TYPE {
                    atc_model = s;
                    got_type = true;
                }
            },
            Err(_) => {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            _ => {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }
        if got_title && got_type {
            break;
        }
    }

    (title, atc_model)
}

/// Build a `SimEnvironment` using SimConnect data + OS information.
pub fn build_sim_environment(conn: &mut SimConnector) -> SimEnvironment {
    let (aircraft_title, aircraft_type) = read_aircraft_strings(conn);

    // Try to extract an addon name from the title.
    // Many addon aircraft follow the pattern "Aircraft Name - Developer Name"
    // or include parenthetical hints. This is best-effort.
    let addon_name = extract_addon_name(&aircraft_title);

    SimEnvironment {
        simulator: "Microsoft Flight Simulator".to_string(),
        simulator_version: String::new(), // populated later from SimConnect version if available
        aircraft_type,
        aircraft_title: aircraft_title.clone(),
        livery: None, // SimConnect doesn't expose livery name; filled from UI or addon SDK
        addon_name,
        os: os_info(),
    }
}

fn extract_addon_name(title: &str) -> Option<String> {
    // "FlyByWire A32NX" → "FlyByWire Simulations" not reliably detectable;
    // return the raw title prefix as a best-effort hint.
    // A richer implementation can use a static lookup table.
    if title.contains("FlyByWire") {
        Some("FlyByWire Simulations".to_string())
    } else if title.contains("PMDG") {
        Some("PMDG Simulations".to_string())
    } else if title.contains("Fenix") {
        Some("Fenix Simulations".to_string())
    } else if title.contains("iniSimulations") || title.contains("iniBuilds") {
        Some("iniBuilds".to_string())
    } else if title.contains("Aerosoft") {
        Some("Aerosoft".to_string())
    } else if title.contains("Leonardo") {
        Some("Leonardo".to_string())
    } else {
        None
    }
}

fn os_info() -> String {
    // Use the OS crate if added; for now detect Windows via cfg and read the
    // registry ProductName, falling back to a static string.
    #[cfg(target_os = "windows")]
    {
        read_windows_version().unwrap_or_else(|| "Windows (unknown version)".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::consts::OS.to_string()
    }
}

#[cfg(target_os = "windows")]
fn read_windows_version() -> Option<String> {
    use std::process::Command;

    let base_key = r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion";

    // Read ProductName
    let product_name = Command::new("reg")
        .args(["query", base_key, "/v", "ProductName"])
        .output()
        .ok()
        .and_then(|out| {
            let text = String::from_utf8_lossy(&out.stdout);
            text.lines()
                .find(|l| l.contains("ProductName"))
                .and_then(|l| l.split("REG_SZ").nth(1))
                .map(|s| s.trim().to_string())
        })?;

    // Read DisplayVersion (e.g. "23H2") or CurrentBuild
    let version_suffix = Command::new("reg")
        .args(["query", base_key, "/v", "DisplayVersion"])
        .output()
        .ok()
        .and_then(|out| {
            let text = String::from_utf8_lossy(&out.stdout);
            text.lines()
                .find(|l| l.contains("DisplayVersion"))
                .and_then(|l| l.split("REG_SZ").nth(1))
                .map(|s| s.trim().to_string())
        });

    match version_suffix {
        Some(v) => Some(format!("{} {}", product_name, v)),
        None => Some(product_name),
    }
}
