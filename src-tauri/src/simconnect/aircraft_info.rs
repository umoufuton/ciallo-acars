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

#[derive(Debug, Clone, Default)]
struct SimApplicationInfo {
    name: String,
    version: String,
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
fn read_aircraft_strings(conn: &mut SimConnector) -> (String, String, Option<SimApplicationInfo>) {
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
    let mut app_info = None;

    // Drain the message queue until we have both responses
    for attempt in 0..200 {
        match conn.get_next_message() {
            Ok(DispatchResult::Open(open)) => {
                app_info = Some(sim_application_info_from_open(open));
            }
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
        if got_title && got_type && (app_info.is_some() || attempt >= 20) {
            break;
        }
    }

    (title, atc_model, app_info)
}

/// Build a `SimEnvironment` using SimConnect data + OS information.
pub fn build_sim_environment(conn: &mut SimConnector) -> SimEnvironment {
    let (aircraft_title, aircraft_type, app_info) = read_aircraft_strings(conn);

    // Try to extract an addon name from the title.
    // Many addon aircraft follow the pattern "Aircraft Name - Developer Name"
    // or include parenthetical hints. This is best-effort.
    let addon_name = extract_addon_name(&aircraft_title);
    let app_info = app_info.unwrap_or_default();

    SimEnvironment {
        simulator: normalize_simulator_name(&app_info.name),
        simulator_version: app_info.version,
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

fn sim_application_info_from_open(open: &simconnect::SIMCONNECT_RECV_OPEN) -> SimApplicationInfo {
    SimApplicationInfo {
        name: c_char_array_to_string(&open.szApplicationName),
        version: format_version_parts([
            open.dwApplicationVersionMajor,
            open.dwApplicationVersionMinor,
            open.dwApplicationBuildMajor,
            open.dwApplicationBuildMinor,
        ])
        .unwrap_or_default(),
    }
}

fn c_char_array_to_string(value: &[std::os::raw::c_char]) -> String {
    let bytes: Vec<u8> = value
        .iter()
        .take_while(|&&byte| byte != 0)
        .map(|&byte| byte as u8)
        .collect();
    String::from_utf8_lossy(&bytes).trim().to_string()
}

fn format_version_parts(parts: [u32; 4]) -> Option<String> {
    if parts.iter().all(|part| *part == 0) {
        return None;
    }

    Some(format!(
        "{}.{}.{}.{}",
        parts[0], parts[1], parts[2], parts[3]
    ))
}

fn normalize_simulator_name(application_name: &str) -> String {
    let name = application_name.trim();
    if name.is_empty() {
        return "Microsoft Flight Simulator".to_string();
    }

    match name.to_ascii_lowercase().as_str() {
        "microsoft flight simulator" | "microsoft flight simulator 2020" => {
            "Microsoft Flight Simulator".to_string()
        }
        "microsoft flight simulator 2024" => "Microsoft Flight Simulator 2024".to_string(),
        _ => name.to_string(),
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

    let read_value = |value_name: &str| -> Option<String> {
        Command::new("reg")
            .args(["query", base_key, "/v", value_name])
            .output()
            .ok()
            .and_then(|out| parse_reg_query_value(&out.stdout, value_name))
    };

    let product_name = read_value("ProductName");
    let edition_id = read_value("EditionID");
    let display_version = read_value("DisplayVersion").or_else(|| read_value("ReleaseId"));
    let build = read_value("CurrentBuildNumber")
        .or_else(|| read_value("CurrentBuild"))
        .and_then(|value| parse_windows_number(&value));
    let ubr = read_value("UBR").and_then(|value| parse_windows_number(&value));

    let product_name = normalize_windows_product_name(product_name, edition_id.as_deref(), build);
    let mut parts = vec![product_name];

    if let Some(version) = display_version.filter(|value| !value.trim().is_empty()) {
        parts.push(version);
    }

    if let Some(build) = build {
        let build_text = match ubr {
            Some(ubr) => format!("build {build}.{ubr}"),
            None => format!("build {build}"),
        };
        parts.push(build_text);
    }

    Some(parts.join(" "))
}

#[cfg(target_os = "windows")]
fn parse_reg_query_value(stdout: &[u8], value_name: &str) -> Option<String> {
    let text = String::from_utf8_lossy(stdout);
    text.lines().find_map(|line| {
        let trimmed = line.trim();
        if !trimmed
            .to_ascii_lowercase()
            .starts_with(&value_name.to_ascii_lowercase())
        {
            return None;
        }

        let mut columns = trimmed.split_whitespace();
        let name = columns.next()?;
        if !name.eq_ignore_ascii_case(value_name) {
            return None;
        }

        let _registry_type = columns.next()?;
        let value = columns.collect::<Vec<_>>().join(" ");
        if value.trim().is_empty() {
            None
        } else {
            Some(value.trim().to_string())
        }
    })
}

#[cfg(target_os = "windows")]
fn parse_windows_number(value: &str) -> Option<u32> {
    let trimmed = value.trim();
    if let Some(hex) = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
    {
        u32::from_str_radix(hex, 16).ok()
    } else {
        trimmed.parse::<u32>().ok()
    }
}

#[cfg(target_os = "windows")]
fn normalize_windows_product_name(
    product_name: Option<String>,
    edition_id: Option<&str>,
    build: Option<u32>,
) -> String {
    let is_windows_11 = build.is_some_and(|value| value >= 22_000);
    let edition = edition_id.and_then(windows_edition_display_name);
    let mut name = product_name
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| match (is_windows_11, edition) {
            (true, Some(edition)) => format!("Windows 11 {edition}"),
            (true, None) => "Windows 11".to_string(),
            (false, Some(edition)) => format!("Windows {edition}"),
            (false, None) => "Windows".to_string(),
        });

    if is_windows_11 {
        name = name.replacen("Windows 10", "Windows 11", 1);
    }

    name
}

#[cfg(target_os = "windows")]
fn windows_edition_display_name(edition_id: &str) -> Option<&'static str> {
    match edition_id.trim().to_ascii_lowercase().as_str() {
        "core" | "corecountry" | "coren" | "coresinglelanguage" => Some("Home"),
        "professional" | "professionaln" | "professionalworkstation" => Some("Pro"),
        "enterprise" | "enterprisen" | "enterpriseg" => Some("Enterprise"),
        "education" | "educationn" => Some("Education"),
        "serverstandard" => Some("Server Standard"),
        "serverdatacenter" => Some("Server Datacenter"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_simconnect_application_version() {
        assert_eq!(
            format_version_parts([1, 37, 10, 0]).as_deref(),
            Some("1.37.10.0")
        );
        assert_eq!(format_version_parts([0, 0, 0, 0]), None);
    }

    #[test]
    fn normalizes_blank_simulator_name() {
        assert_eq!(
            normalize_simulator_name(""),
            "Microsoft Flight Simulator".to_string()
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn treats_windows_11_build_as_windows_11() {
        assert_eq!(
            normalize_windows_product_name(
                Some("Windows 10 Pro".to_string()),
                Some("Professional"),
                Some(22_631),
            ),
            "Windows 11 Pro"
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn parses_registry_values() {
        let output = b"HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\r\n    UBR    REG_DWORD    0x694\r\n";
        assert_eq!(
            parse_reg_query_value(output, "UBR").as_deref(),
            Some("0x694")
        );
        assert_eq!(parse_windows_number("0x694"), Some(1684));
    }
}
