use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tauri::Manager;

const STATIC_INDEX_SCHEMA_VERSION: u32 = 1;
const VATSIM_STATUS_URL: &str = "https://status.vatsim.net/status.json";
const VATSIM_DATA_FALLBACK_URL: &str = "https://data.vatsim.net/v3/vatsim-data.json";
const VATSPY_BOUNDARIES_URL: &str =
    "https://raw.githubusercontent.com/vatsimnetwork/vatspy-data-project/master/Boundaries.geojson";
const VATSPY_DAT_URL: &str =
    "https://raw.githubusercontent.com/vatsimnetwork/vatspy-data-project/master/VATSpy.dat";
const HTTP_TIMEOUT_SECONDS: u64 = 24;
const EARTH_RADIUS_METERS: f64 = 6_371_008.8;
const NM_TO_METERS: f64 = 1_852.0;
const TERMINAL_ESTIMATED_RADIUS_SCALE: f64 = 0.5;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimStaticIndex {
    schema_version: u32,
    refreshed_at: String,
    boundaries: Vec<VatsimBoundary>,
    airports: Vec<VatsimStaticAirport>,
    names: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimBoundary {
    id: String,
    name: Option<String>,
    region: Option<String>,
    division: Option<String>,
    oceanic: bool,
    label_latitude: Option<f64>,
    label_longitude: Option<f64>,
    bbox: [f64; 4],
    geometry: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimStaticAirport {
    icao: String,
    iata: Option<String>,
    name: String,
    latitude: f64,
    longitude: f64,
    fir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimSnapshot {
    status: VatsimSnapshotStatus,
    controllers: Vec<VatsimControllerSummary>,
    sectors: Vec<VatsimActiveSector>,
    stations: Vec<VatsimStation>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimSnapshotStatus {
    static_refreshed_at: Option<String>,
    live_updated_at: Option<String>,
    live_cache_refreshed_at: Option<String>,
    connected_clients: Option<u64>,
    unique_users: Option<u64>,
    sector_facility_counts: BTreeMap<String, usize>,
    station_facility_counts: BTreeMap<String, usize>,
    unmatched_terminal_callsigns: Vec<String>,
    estimated_terminal_callsigns: Vec<String>,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimControllerSummary {
    callsign: String,
    controller_name: Option<String>,
    facility: String,
    frequency: Option<String>,
    cid: Option<u64>,
    rating: Option<i64>,
    server: Option<String>,
    visual_range_nm: Option<i64>,
    logon_time: Option<String>,
    last_updated: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimActiveSector {
    id: String,
    name: Option<String>,
    callsign: String,
    controller_name: Option<String>,
    facility: String,
    frequency: Option<String>,
    visual_range_nm: Option<i64>,
    label_latitude: Option<f64>,
    label_longitude: Option<f64>,
    bbox: [f64; 4],
    geometry: Value,
    oceanic: bool,
    coverage_source: Option<String>,
    logon_time: Option<String>,
    last_updated: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VatsimStation {
    callsign: String,
    controller_name: Option<String>,
    facility: String,
    frequency: Option<String>,
    airport_icao: Option<String>,
    airport_name: Option<String>,
    latitude: f64,
    longitude: f64,
    radius_nm: f64,
    visual_range_nm: Option<i64>,
    text_atis: Vec<String>,
    logon_time: Option<String>,
    last_updated: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LiveCachePayload {
    refreshed_at: Option<String>,
    data: VatsimLiveData,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct VatsimLiveData {
    #[serde(default)]
    general: VatsimLiveGeneral,
    #[serde(default)]
    controllers: Vec<VatsimControllerRaw>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct VatsimLiveGeneral {
    version: Option<u64>,
    reload: Option<u64>,
    update: Option<String>,
    update_timestamp: Option<String>,
    connected_clients: Option<u64>,
    unique_users: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct VatsimControllerRaw {
    cid: Option<u64>,
    name: Option<String>,
    #[serde(default)]
    callsign: String,
    frequency: Option<String>,
    facility: Option<i64>,
    rating: Option<i64>,
    server: Option<String>,
    visual_range: Option<i64>,
    #[serde(default)]
    text_atis: Vec<String>,
    last_updated: Option<String>,
    logon_time: Option<String>,
}

#[derive(Debug, Clone)]
struct LiveDataWithMeta {
    payload: VatsimLiveData,
    cache_refreshed_at: Option<String>,
}

#[derive(Debug, Clone, Copy)]
struct BBox {
    min_lon: f64,
    min_lat: f64,
    max_lon: f64,
    max_lat: f64,
}

impl BBox {
    fn empty() -> Self {
        Self {
            min_lon: f64::INFINITY,
            min_lat: f64::INFINITY,
            max_lon: f64::NEG_INFINITY,
            max_lat: f64::NEG_INFINITY,
        }
    }

    fn push(&mut self, lon: f64, lat: f64) {
        if !lon.is_finite() || !lat.is_finite() {
            return;
        }
        self.min_lon = self.min_lon.min(lon);
        self.min_lat = self.min_lat.min(lat);
        self.max_lon = self.max_lon.max(lon);
        self.max_lat = self.max_lat.max(lat);
    }

    fn to_array(self) -> Option<[f64; 4]> {
        if !self.min_lon.is_finite()
            || !self.min_lat.is_finite()
            || !self.max_lon.is_finite()
            || !self.max_lat.is_finite()
        {
            return None;
        }
        Some([self.min_lon, self.min_lat, self.max_lon, self.max_lat])
    }
}

pub fn spawn_startup_refresh(app_handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Err(err) = refresh_static_index(&app_handle).await {
            eprintln!("[vatsim] startup static sector refresh failed: {err}");
        }
        if let Err(err) = refresh_live_cache(&app_handle).await {
            eprintln!("[vatsim] startup live data refresh failed: {err}");
        }
    });
}

#[tauri::command]
pub async fn vatsim_get_snapshot(app_handle: tauri::AppHandle) -> Result<VatsimSnapshot, String> {
    let mut warnings = Vec::new();
    let static_index = match load_static_index(&app_handle) {
        Ok(index) => index,
        Err(load_error) => match refresh_static_index(&app_handle).await {
            Ok(index) => index,
            Err(refresh_error) => {
                warnings.push(format!(
                    "静态扇区索引不可用：{load_error}; 刷新失败：{refresh_error}"
                ));
                VatsimStaticIndex {
                    schema_version: STATIC_INDEX_SCHEMA_VERSION,
                    refreshed_at: Utc::now().to_rfc3339(),
                    boundaries: Vec::new(),
                    airports: Vec::new(),
                    names: BTreeMap::new(),
                }
            }
        },
    };

    let live = match fetch_live_data(&app_handle).await {
        Ok(live) => live,
        Err(fetch_error) => match load_live_cache(&app_handle) {
            Ok(cache) => {
                warnings.push(format!("实时数据刷新失败，已使用缓存：{fetch_error}"));
                cache
            }
            Err(cache_error) => {
                warnings.push(format!(
                    "实时数据不可用：{fetch_error}; 缓存读取失败：{cache_error}"
                ));
                LiveDataWithMeta {
                    payload: VatsimLiveData::default(),
                    cache_refreshed_at: None,
                }
            }
        },
    };

    Ok(build_snapshot(static_index, live, warnings))
}

#[tauri::command]
pub async fn vatsim_refresh_cache(app_handle: tauri::AppHandle) -> Result<(), String> {
    refresh_static_index(&app_handle).await?;
    refresh_live_cache(&app_handle).await?;
    Ok(())
}

async fn refresh_static_index(app_handle: &tauri::AppHandle) -> Result<VatsimStaticIndex, String> {
    let client = http_client()?;
    let boundaries_raw = fetch_text(&client, VATSPY_BOUNDARIES_URL).await?;
    let vatspy_raw = fetch_text(&client, VATSPY_DAT_URL).await?;
    let index = build_static_index(&boundaries_raw, &vatspy_raw)?;
    if let Err(err) = write_json(static_index_path(app_handle)?, &index) {
        eprintln!("[vatsim] static index cache write failed: {err}");
    }
    Ok(index)
}

async fn refresh_live_cache(app_handle: &tauri::AppHandle) -> Result<LiveDataWithMeta, String> {
    fetch_live_data(app_handle).await
}

async fn fetch_live_data(app_handle: &tauri::AppHandle) -> Result<LiveDataWithMeta, String> {
    let client = http_client()?;
    let live_url = fetch_vatsim_live_url(&client).await.unwrap_or_else(|err| {
        eprintln!("[vatsim] status endpoint failed, using fallback data URL: {err}");
        VATSIM_DATA_FALLBACK_URL.to_string()
    });
    let raw = fetch_text(&client, &live_url).await?;
    let payload = serde_json::from_str::<VatsimLiveData>(&raw)
        .map_err(|err| format!("Failed to parse VATSIM live data: {err}"))?;
    let refreshed_at = Utc::now().to_rfc3339();
    let cache = LiveCachePayload {
        refreshed_at: Some(refreshed_at.clone()),
        data: payload.clone(),
    };
    if let Err(err) = write_json(live_cache_path(app_handle)?, &cache) {
        eprintln!("[vatsim] live cache write failed: {err}");
    }
    Ok(LiveDataWithMeta {
        payload,
        cache_refreshed_at: Some(refreshed_at),
    })
}

async fn fetch_vatsim_live_url(client: &reqwest::Client) -> Result<String, String> {
    let raw = fetch_text(client, VATSIM_STATUS_URL).await?;
    let value = serde_json::from_str::<Value>(&raw)
        .map_err(|err| format!("Failed to parse VATSIM status payload: {err}"))?;
    value
        .get("data")
        .and_then(|data| data.get("v3"))
        .and_then(|entry| match entry {
            Value::Array(items) => items.first().and_then(Value::as_str),
            Value::String(url) => Some(url.as_str()),
            _ => None,
        })
        .map(|url| url.trim().to_string())
        .filter(|url| !url.is_empty())
        .ok_or_else(|| "VATSIM status payload did not include a data.v3 URL".to_string())
}

fn load_static_index(app_handle: &tauri::AppHandle) -> Result<VatsimStaticIndex, String> {
    let path = static_index_path(app_handle)?;
    let raw = fs::read_to_string(&path)
        .map_err(|err| format!("Failed to read VATSIM static index: {err}"))?;
    let index = serde_json::from_str::<VatsimStaticIndex>(&raw)
        .map_err(|err| format!("Failed to parse VATSIM static index: {err}"))?;
    if index.schema_version != STATIC_INDEX_SCHEMA_VERSION {
        return Err(format!(
            "VATSIM static index schema mismatch: {}",
            index.schema_version
        ));
    }
    Ok(index)
}

fn load_live_cache(app_handle: &tauri::AppHandle) -> Result<LiveDataWithMeta, String> {
    let path = live_cache_path(app_handle)?;
    let raw = fs::read_to_string(&path)
        .map_err(|err| format!("Failed to read VATSIM live cache: {err}"))?;
    let cache = serde_json::from_str::<LiveCachePayload>(&raw)
        .map_err(|err| format!("Failed to parse VATSIM live cache: {err}"))?;
    Ok(LiveDataWithMeta {
        payload: cache.data,
        cache_refreshed_at: cache.refreshed_at,
    })
}

fn build_static_index(boundaries_raw: &str, vatspy_raw: &str) -> Result<VatsimStaticIndex, String> {
    let (airports, names) = parse_vatspy_dat(vatspy_raw);
    let value = serde_json::from_str::<Value>(boundaries_raw)
        .map_err(|err| format!("Failed to parse VATSpy boundaries: {err}"))?;
    let mut boundaries = Vec::new();
    let features = value
        .get("features")
        .and_then(Value::as_array)
        .ok_or_else(|| "VATSpy boundaries payload is missing features".to_string())?;

    for feature in features {
        let Some(properties) = feature.get("properties").and_then(Value::as_object) else {
            continue;
        };
        let Some(geometry) = feature.get("geometry") else {
            continue;
        };
        let id = properties
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_uppercase();
        if id.is_empty() {
            continue;
        }
        let Some(bbox) = geometry_bbox(geometry) else {
            continue;
        };
        let name = names.get(&id).cloned();
        boundaries.push(VatsimBoundary {
            id,
            name,
            region: value_string(properties.get("region")),
            division: value_string(properties.get("division")),
            oceanic: value_bool(properties.get("oceanic")),
            label_latitude: value_f64(properties.get("label_lat")),
            label_longitude: value_f64(properties.get("label_lon")),
            bbox,
            geometry: geometry.clone(),
        });
    }

    boundaries.sort_by(|a, b| a.id.cmp(&b.id));

    Ok(VatsimStaticIndex {
        schema_version: STATIC_INDEX_SCHEMA_VERSION,
        refreshed_at: Utc::now().to_rfc3339(),
        boundaries,
        airports,
        names,
    })
}

fn parse_vatspy_dat(raw: &str) -> (Vec<VatsimStaticAirport>, BTreeMap<String, String>) {
    let mut section = String::new();
    let mut airports = Vec::new();
    let mut names = BTreeMap::new();

    for raw_line in raw.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with(';') || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line.trim_matches(&['[', ']'][..]).to_string();
            continue;
        }

        let fields: Vec<&str> = line.split('|').map(str::trim).collect();
        match section.as_str() {
            "Airports" => {
                if fields.len() < 4 {
                    continue;
                }
                let icao = fields[0].trim().to_uppercase();
                let name = fields[1].trim().to_string();
                let Some(latitude) = fields.get(2).and_then(|value| value.parse::<f64>().ok())
                else {
                    continue;
                };
                let Some(longitude) = fields.get(3).and_then(|value| value.parse::<f64>().ok())
                else {
                    continue;
                };
                if icao.len() != 4 || name.is_empty() {
                    continue;
                }
                let iata = fields
                    .get(4)
                    .map(|value| value.trim().to_uppercase())
                    .filter(|value| !value.is_empty());
                let fir = fields
                    .get(5)
                    .map(|value| value.trim().to_uppercase())
                    .filter(|value| !value.is_empty());
                let is_pseudo = fields
                    .get(6)
                    .map(|value| {
                        matches!(value.to_ascii_lowercase().as_str(), "1" | "true" | "yes")
                    })
                    .unwrap_or(false);
                if is_pseudo {
                    continue;
                }
                airports.push(VatsimStaticAirport {
                    icao,
                    iata,
                    name,
                    latitude,
                    longitude,
                    fir,
                });
            }
            "FIRs" | "UIRs" => {
                if fields.len() < 2 {
                    continue;
                }
                let id = fields[0].trim().to_uppercase();
                let name = fields[1].trim().to_string();
                if id.is_empty() || name.is_empty() {
                    continue;
                }
                names.insert(id, name.clone());
                for alias in fields.iter().skip(2) {
                    let alias = alias.trim().to_uppercase();
                    if alias.is_empty() {
                        continue;
                    }
                    names.entry(alias).or_insert_with(|| name.clone());
                }
            }
            _ => {}
        }
    }

    airports.sort_by(|a, b| a.icao.cmp(&b.icao));
    (airports, names)
}

fn build_snapshot(
    index: VatsimStaticIndex,
    live: LiveDataWithMeta,
    warnings: Vec<String>,
) -> VatsimSnapshot {
    let boundary_by_id = index
        .boundaries
        .iter()
        .map(|boundary| (boundary.id.clone(), boundary))
        .collect::<BTreeMap<_, _>>();
    let airports_by_icao = index
        .airports
        .iter()
        .map(|airport| (airport.icao.clone(), airport))
        .collect::<BTreeMap<_, _>>();
    let airports_by_iata = index
        .airports
        .iter()
        .filter_map(|airport| airport.iata.as_ref().map(|iata| (iata.clone(), airport)))
        .collect::<BTreeMap<_, _>>();

    let mut controllers = Vec::new();
    let mut sectors = Vec::new();
    let mut stations = Vec::new();
    let mut sector_keys = BTreeSet::new();
    let mut station_keys = BTreeSet::new();
    let mut unmatched_terminal_callsigns = Vec::new();
    let mut estimated_terminal_callsigns = Vec::new();
    let mut warnings = warnings;

    for controller in &live.payload.controllers {
        let callsign = controller.callsign.trim().to_uppercase();
        if callsign.is_empty() {
            continue;
        }
        let facility = classify_facility(&callsign, controller.facility);
        if facility == "OBS" || facility == "UNKNOWN" {
            continue;
        }

        if facility != "ATIS" {
            controllers.push(controller_summary(controller, &facility));
        }

        if matches!(facility.as_str(), "CTR" | "FSS" | "APP" | "DEP") {
            if let Some(boundary) = find_boundary_for_controller(
                &callsign,
                &boundary_by_id,
                &airports_by_icao,
                &airports_by_iata,
                &facility,
            ) {
                let key = format!("{}:{}", callsign, boundary.id);
                if sector_keys.insert(key) {
                    let center = bbox_center(boundary.bbox);
                    sectors.push(VatsimActiveSector {
                        id: boundary.id.clone(),
                        name: boundary
                            .name
                            .clone()
                            .or_else(|| index.names.get(&boundary.id).cloned()),
                        callsign: callsign.clone(),
                        controller_name: clean_option_string(controller.name.as_deref()),
                        facility: facility.clone(),
                        frequency: clean_option_string(controller.frequency.as_deref()),
                        visual_range_nm: controller.visual_range,
                        label_latitude: boundary
                            .label_latitude
                            .or_else(|| center.map(|center| center.0)),
                        label_longitude: boundary
                            .label_longitude
                            .or_else(|| center.map(|center| center.1)),
                        bbox: boundary.bbox,
                        geometry: boundary.geometry.clone(),
                        oceanic: boundary.oceanic,
                        coverage_source: Some("vatspy_boundary".to_string()),
                        logon_time: controller.logon_time.clone(),
                        last_updated: controller.last_updated.clone(),
                    });
                }
            } else if matches!(facility.as_str(), "APP" | "DEP") {
                if let Some(airport) =
                    find_airport_for_controller(&callsign, &airports_by_icao, &airports_by_iata)
                {
                    let key = format!("{}:{}:range", callsign, airport.icao);
                    if sector_keys.insert(key) {
                        let radius_nm = station_radius_nm(&facility, controller.visual_range)
                            * TERMINAL_ESTIMATED_RADIUS_SCALE;
                        let (geometry, bbox) = circle_sector_geometry(
                            airport.latitude,
                            airport.longitude,
                            radius_nm,
                            72,
                        );
                        sectors.push(VatsimActiveSector {
                            id: format!("{}-RANGE", callsign),
                            name: Some(format!("{} estimated terminal range", airport.name)),
                            callsign: callsign.clone(),
                            controller_name: clean_option_string(controller.name.as_deref()),
                            facility: facility.clone(),
                            frequency: clean_option_string(controller.frequency.as_deref()),
                            visual_range_nm: Some(radius_nm.round() as i64),
                            label_latitude: Some(airport.latitude),
                            label_longitude: Some(airport.longitude),
                            bbox,
                            geometry,
                            oceanic: false,
                            coverage_source: Some("visual_range_circle".to_string()),
                            logon_time: controller.logon_time.clone(),
                            last_updated: controller.last_updated.clone(),
                        });
                        estimated_terminal_callsigns.push(callsign.clone());
                    }
                } else {
                    unmatched_terminal_callsigns.push(callsign.clone());
                }
            }
            continue;
        }

        if !matches!(facility.as_str(), "TWR" | "GND" | "DEL" | "ATIS") {
            continue;
        }

        if let Some(airport) =
            find_airport_for_controller(&callsign, &airports_by_icao, &airports_by_iata)
        {
            let key = format!("{}:{}", callsign, airport.icao);
            if station_keys.insert(key) {
                stations.push(VatsimStation {
                    callsign,
                    controller_name: clean_option_string(controller.name.as_deref()),
                    facility: facility.clone(),
                    frequency: clean_option_string(controller.frequency.as_deref()),
                    airport_icao: Some(airport.icao.clone()),
                    airport_name: Some(airport.name.clone()),
                    latitude: airport.latitude,
                    longitude: airport.longitude,
                    radius_nm: station_radius_nm(&facility, controller.visual_range),
                    visual_range_nm: controller.visual_range,
                    text_atis: controller.text_atis.clone(),
                    logon_time: controller.logon_time.clone(),
                    last_updated: controller.last_updated.clone(),
                });
            }
        }
    }

    sectors.sort_by(|a, b| a.callsign.cmp(&b.callsign));
    stations.sort_by(|a, b| a.callsign.cmp(&b.callsign));
    unmatched_terminal_callsigns.sort();
    estimated_terminal_callsigns.sort();

    if !unmatched_terminal_callsigns.is_empty() {
        warnings.push(format!(
            "VATSIM APP/DEP boundary unmatched: {} ({})",
            unmatched_terminal_callsigns.len(),
            summarize_callsigns(&unmatched_terminal_callsigns)
        ));
    }

    let sector_facility_counts = sector_facility_counts(&sectors);
    let station_facility_counts = station_facility_counts(&stations);

    VatsimSnapshot {
        status: VatsimSnapshotStatus {
            static_refreshed_at: Some(index.refreshed_at),
            live_updated_at: live
                .payload
                .general
                .update_timestamp
                .clone()
                .or_else(|| live.payload.general.update.clone()),
            live_cache_refreshed_at: live.cache_refreshed_at,
            connected_clients: live.payload.general.connected_clients,
            unique_users: live.payload.general.unique_users,
            sector_facility_counts,
            station_facility_counts,
            unmatched_terminal_callsigns,
            estimated_terminal_callsigns,
            warnings,
        },
        controllers,
        sectors,
        stations,
    }
}

fn controller_summary(controller: &VatsimControllerRaw, facility: &str) -> VatsimControllerSummary {
    VatsimControllerSummary {
        callsign: controller.callsign.trim().to_uppercase(),
        controller_name: clean_option_string(controller.name.as_deref()),
        facility: facility.to_string(),
        frequency: clean_option_string(controller.frequency.as_deref()),
        cid: controller.cid,
        rating: controller.rating,
        server: clean_option_string(controller.server.as_deref()),
        visual_range_nm: controller.visual_range,
        logon_time: controller.logon_time.clone(),
        last_updated: controller.last_updated.clone(),
    }
}

fn find_boundary_for_controller<'a>(
    callsign: &str,
    boundary_by_id: &BTreeMap<String, &'a VatsimBoundary>,
    airports_by_icao: &BTreeMap<String, &'a VatsimStaticAirport>,
    airports_by_iata: &BTreeMap<String, &'a VatsimStaticAirport>,
    facility: &str,
) -> Option<&'a VatsimBoundary> {
    let is_terminal = matches!(facility, "APP" | "DEP");
    let include_airport_fir = matches!(facility, "CTR" | "FSS");
    let prefix = callsign_prefix(callsign);
    let mut candidates = if is_terminal {
        terminal_sector_key_candidates(callsign, facility)
    } else {
        sector_key_candidates(&prefix)
    };

    if include_airport_fir {
        if let Some(airport) = find_airport_by_key(&prefix, airports_by_icao, airports_by_iata) {
            if let Some(fir) = &airport.fir {
                candidates.extend(sector_key_candidates(fir));
            }
        }
    }

    for candidate in &candidates {
        if let Some(boundary) = boundary_by_id.get(candidate) {
            if !boundary_allowed_for_facility(boundary, facility) {
                continue;
            }
            return Some(*boundary);
        }
    }

    let flat_candidates = candidates
        .iter()
        .map(|candidate| flat_sector_key(candidate))
        .filter(|candidate| candidate.len() >= 3)
        .collect::<Vec<_>>();

    let mut best: Option<&VatsimBoundary> = None;
    for boundary in boundary_by_id.values() {
        if !boundary_allowed_for_facility(boundary, facility) {
            continue;
        }
        let boundary_flat = flat_sector_key(&boundary.id);
        if boundary_flat.len() < 3 {
            continue;
        }
        let matched = flat_candidates.iter().any(|candidate| {
            candidate == &boundary_flat
                || (candidate.len() >= 4 && boundary_flat.starts_with(candidate))
                || (boundary_flat.len() >= 4 && candidate.starts_with(&boundary_flat))
        });
        if !matched {
            continue;
        }
        if best
            .map(|current| boundary.id.len() > current.id.len())
            .unwrap_or(true)
        {
            best = Some(*boundary);
        }
    }
    best
}

fn boundary_allowed_for_facility(boundary: &VatsimBoundary, facility: &str) -> bool {
    if !matches!(facility, "APP" | "DEP") {
        return true;
    }
    is_terminal_boundary(boundary)
}

fn is_terminal_boundary(boundary: &VatsimBoundary) -> bool {
    let mut text = boundary.id.to_uppercase();
    if let Some(name) = &boundary.name {
        text.push(' ');
        text.push_str(&name.to_uppercase());
    }

    let has_terminal_signal = [
        "APP",
        "APPROACH",
        "DEP",
        "DEPARTURE",
        "TMA",
        "TERMINAL",
        "TRACON",
    ]
    .iter()
    .any(|token| text.contains(token));
    if has_terminal_signal {
        return true;
    }

    !["ACC", "FIR", "UIR", "CONTROL", "CENTER", "CENTRE"]
        .iter()
        .any(|token| text.contains(token))
}

fn sector_facility_counts(sectors: &[VatsimActiveSector]) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    for sector in sectors {
        *counts.entry(sector.facility.clone()).or_insert(0) += 1;
    }
    counts
}

fn station_facility_counts(stations: &[VatsimStation]) -> BTreeMap<String, usize> {
    let mut counts = BTreeMap::new();
    for station in stations {
        *counts.entry(station.facility.clone()).or_insert(0) += 1;
    }
    counts
}

fn summarize_callsigns(callsigns: &[String]) -> String {
    const MAX_CALLSIGNS: usize = 12;
    let mut summary = callsigns
        .iter()
        .take(MAX_CALLSIGNS)
        .cloned()
        .collect::<Vec<_>>()
        .join(", ");
    if callsigns.len() > MAX_CALLSIGNS {
        summary.push_str(&format!(", +{}", callsigns.len() - MAX_CALLSIGNS));
    }
    summary
}

fn find_airport_for_controller<'a>(
    callsign: &str,
    airports_by_icao: &BTreeMap<String, &'a VatsimStaticAirport>,
    airports_by_iata: &BTreeMap<String, &'a VatsimStaticAirport>,
) -> Option<&'a VatsimStaticAirport> {
    let prefix = callsign_prefix(callsign);
    find_airport_by_key(&prefix, airports_by_icao, airports_by_iata)
}

fn find_airport_by_key<'a>(
    key: &str,
    airports_by_icao: &BTreeMap<String, &'a VatsimStaticAirport>,
    airports_by_iata: &BTreeMap<String, &'a VatsimStaticAirport>,
) -> Option<&'a VatsimStaticAirport> {
    let normalized = key.trim().to_uppercase();
    if normalized.is_empty() {
        return None;
    }
    if let Some(airport) = airports_by_icao.get(&normalized) {
        return Some(*airport);
    }
    if let Some(airport) = airports_by_iata.get(&normalized) {
        return Some(*airport);
    }
    normalized.split('_').find_map(|part| {
        airports_by_icao
            .get(part)
            .copied()
            .or_else(|| airports_by_iata.get(part).copied())
    })
}

fn callsign_prefix(callsign: &str) -> String {
    let normalized = callsign.trim().to_uppercase();
    let mut parts = normalized.split('_').collect::<Vec<_>>();
    if let Some(last) = parts.last() {
        if matches!(
            *last,
            "DEL" | "GND" | "TWR" | "APP" | "DEP" | "CTR" | "FSS" | "ATIS"
        ) {
            parts.pop();
        }
    }
    parts.join("_")
}

fn sector_key_candidates(value: &str) -> BTreeSet<String> {
    let normalized = value.trim().to_uppercase();
    let mut candidates = BTreeSet::new();
    if normalized.is_empty() {
        return candidates;
    }
    candidates.insert(normalized.clone());
    candidates.insert(normalized.replace('_', "-"));
    candidates.insert(normalized.replace('-', "_"));
    candidates.insert(normalized.replace(['_', '-'], ""));
    let parts = normalized
        .split('_')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>();
    for index in (1..=parts.len()).rev() {
        let joined = parts[..index].join("_");
        candidates.insert(joined.clone());
        candidates.insert(joined.replace('_', "-"));
        candidates.insert(joined.replace('_', ""));
    }
    candidates
}

fn terminal_sector_key_candidates(callsign: &str, facility: &str) -> BTreeSet<String> {
    let normalized = callsign.trim().to_uppercase();
    let prefix = callsign_prefix(&normalized);
    let mut candidates = sector_key_candidates(&normalized);
    candidates.extend(sector_key_candidates(&prefix));

    for suffix in [facility, "APP", "DEP", "TMA", "TRACON", "TERMINAL"] {
        if suffix.is_empty() {
            continue;
        }
        candidates.extend(sector_key_candidates(&format!("{prefix}_{suffix}")));
        candidates.extend(sector_key_candidates(&format!("{prefix}-{suffix}")));
        candidates.insert(format!("{prefix}{suffix}"));
    }

    candidates
}

fn flat_sector_key(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .collect::<String>()
        .to_uppercase()
}

fn classify_facility(callsign: &str, facility: Option<i64>) -> String {
    if let Some(suffix) = callsign.trim().to_uppercase().rsplit('_').next() {
        if matches!(
            suffix,
            "DEL" | "GND" | "TWR" | "APP" | "DEP" | "CTR" | "FSS" | "ATIS"
        ) {
            return suffix.to_string();
        }
    }

    match facility.unwrap_or_default() {
        1 => "DEL",
        2 => "GND",
        3 => "TWR",
        4 => "APP",
        5 => "CTR",
        _ => "UNKNOWN",
    }
    .to_string()
}

fn station_radius_nm(facility: &str, visual_range: Option<i64>) -> f64 {
    let default = match facility {
        "APP" | "DEP" => 70.0,
        "TWR" => 18.0,
        "GND" => 6.0,
        "DEL" => 4.0,
        _ => 12.0,
    };
    visual_range
        .filter(|range| *range > 0)
        .map(|range| (range as f64).clamp(3.0, 120.0))
        .unwrap_or(default)
}

fn bbox_center(bbox: [f64; 4]) -> Option<(f64, f64)> {
    if bbox.iter().all(|value| value.is_finite()) {
        Some(((bbox[1] + bbox[3]) / 2.0, (bbox[0] + bbox[2]) / 2.0))
    } else {
        None
    }
}

fn circle_sector_geometry(
    latitude: f64,
    longitude: f64,
    radius_nm: f64,
    segments: usize,
) -> (Value, [f64; 4]) {
    let segment_count = segments.max(24);
    let mut ring = Vec::with_capacity(segment_count + 1);
    let mut bbox = BBox::empty();

    for index in 0..segment_count {
        let bearing = (index as f64 / segment_count as f64) * std::f64::consts::TAU;
        let (point_latitude, point_longitude) =
            destination_point(latitude, longitude, radius_nm, bearing);
        bbox.push(point_longitude, point_latitude);
        ring.push(vec![point_longitude, point_latitude]);
    }

    if let Some(first) = ring.first().cloned() {
        ring.push(first);
    }

    (
        serde_json::json!({
            "type": "Polygon",
            "coordinates": [ring],
        }),
        bbox.to_array()
            .unwrap_or([longitude, latitude, longitude, latitude]),
    )
}

fn destination_point(latitude: f64, longitude: f64, radius_nm: f64, bearing: f64) -> (f64, f64) {
    let angular_distance = (radius_nm * NM_TO_METERS) / EARTH_RADIUS_METERS;
    let lat1 = latitude.to_radians();
    let lon1 = longitude.to_radians();
    let sin_lat1 = lat1.sin();
    let cos_lat1 = lat1.cos();
    let sin_distance = angular_distance.sin();
    let cos_distance = angular_distance.cos();

    let lat2 = (sin_lat1 * cos_distance + cos_lat1 * sin_distance * bearing.cos()).asin();
    let lon2 = lon1
        + (bearing.sin() * sin_distance * cos_lat1).atan2(cos_distance - sin_lat1 * lat2.sin());

    let normalized_longitude = (lon2.to_degrees() + 540.0).rem_euclid(360.0) - 180.0;
    (lat2.to_degrees().clamp(-90.0, 90.0), normalized_longitude)
}

fn geometry_bbox(geometry: &Value) -> Option<[f64; 4]> {
    let coordinates = geometry.get("coordinates")?;
    let mut bbox = BBox::empty();
    visit_coordinates(coordinates, &mut bbox);
    bbox.to_array()
}

fn visit_coordinates(value: &Value, bbox: &mut BBox) {
    let Some(items) = value.as_array() else {
        return;
    };
    if items.len() >= 2 && items[0].as_f64().is_some() && items[1].as_f64().is_some() {
        bbox.push(
            items[0].as_f64().unwrap_or_default(),
            items[1].as_f64().unwrap_or_default(),
        );
        return;
    }
    for item in items {
        visit_coordinates(item, bbox);
    }
}

fn value_string(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

fn clean_option_string(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

fn value_f64(value: Option<&Value>) -> Option<f64> {
    match value {
        Some(Value::Number(number)) => number.as_f64(),
        Some(Value::String(text)) => text.trim().parse::<f64>().ok(),
        _ => None,
    }
    .filter(|value| value.is_finite())
}

fn value_bool(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(value)) => *value,
        Some(Value::Number(number)) => number.as_i64().unwrap_or_default() != 0,
        Some(Value::String(text)) => {
            matches!(text.to_ascii_lowercase().as_str(), "1" | "true" | "yes")
        }
        _ => false,
    }
}

fn cache_dir(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut path = app_handle
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app data directory: {err}"))?;
    path.push("vatsim");
    Ok(path)
}

fn static_index_path(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut path = cache_dir(app_handle)?;
    path.push("static-sector-index.json");
    Ok(path)
}

fn live_cache_path(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut path = cache_dir(app_handle)?;
    path.push("live-data-cache.json");
    Ok(path)
}

fn write_json<T: Serialize>(path: PathBuf, payload: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create VATSIM cache directory: {err}"))?;
    }
    let raw = serde_json::to_string(payload)
        .map_err(|err| format!("Failed to serialize VATSIM cache payload: {err}"))?;
    fs::write(path, raw).map_err(|err| format!("Failed to write VATSIM cache file: {err}"))?;
    Ok(())
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("CialloACARS/0.4 VATSIM map layer")
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECONDS))
        .build()
        .map_err(|err| format!("Failed to create VATSIM HTTP client: {err}"))
}

async fn fetch_text(client: &reqwest::Client, url: &str) -> Result<String, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|err| format!("Failed to fetch {url}: {err}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("Failed to fetch {url}: HTTP {status}"));
    }
    response
        .text()
        .await
        .map_err(|err| format!("Failed to read response body from {url}: {err}"))
}
