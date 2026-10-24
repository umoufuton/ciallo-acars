use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};
use tauri::Manager;

const NAVDATA_SCHEMA_VERSION: &str = "11";
const MAX_PARSE_FILE_BYTES: u64 = 80 * 1024 * 1024;
const MAX_UNSUPPORTED_DCT_DISTANCE_NM: f64 = 2_200.0;
const NAVDATA_SQLITE_BUSY_TIMEOUT_MS: u64 = 250;

static NAVDATA_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum NavdataSourceKind {
    Navigraph,
    MsfsStock,
    ThirdParty,
    None,
}

impl NavdataSourceKind {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Navigraph => "navigraph",
            Self::MsfsStock => "msfs_stock",
            Self::ThirdParty => "third_party",
            Self::None => "none",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataPackage {
    path: String,
    folder_name: String,
    title: Option<String>,
    creator: Option<String>,
    source: NavdataSourceKind,
    cycle: Option<String>,
    fingerprint: Option<String>,
    manifest_path: Option<String>,
    layout_path: Option<String>,
    supported_files: usize,
    unsupported_files: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataStatus {
    available: bool,
    source: NavdataSourceKind,
    cycle: Option<String>,
    packages_path: Option<String>,
    indexed_at: Option<String>,
    database_path: String,
    source_package: Option<String>,
    source_package_fingerprint: Option<String>,
    schema_version: Option<String>,
    airports: usize,
    waypoints: usize,
    navaids: usize,
    airways: usize,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataScanResult {
    packages_paths: Vec<String>,
    selected_packages_path: Option<String>,
    packages: Vec<NavdataPackage>,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NavdataIndexCounts {
    airports: usize,
    waypoints: usize,
    navaids: usize,
    airways: usize,
    runways: usize,
    parsed_files: usize,
    unsupported_files: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataIndexResult {
    ok: bool,
    source: NavdataSourceKind,
    cycle: Option<String>,
    packages_path: Option<String>,
    source_package: Option<String>,
    source_package_fingerprint: Option<String>,
    database_path: String,
    indexed_at: String,
    counts: NavdataIndexCounts,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataDeleteIndexResult {
    deleted: bool,
    database_path: String,
    removed_files: Vec<String>,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixResult {
    ident: String,
    kind: String,
    region: Option<String>,
    name: Option<String>,
    lat: f64,
    lon: f64,
    source: Option<String>,
    cycle: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LandingAirportCandidate {
    pub icao: String,
    pub name: Option<String>,
    pub distance_nm: f64,
}

#[derive(Debug, Clone)]
pub struct LandingAirportResolution {
    pub planned_airport: Option<LandingAirportCandidate>,
    pub nearest_airport: Option<LandingAirportCandidate>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedRoutePoint {
    ident: String,
    kind: String,
    lat: f64,
    lon: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedRouteSegment {
    kind: String,
    name: Option<String>,
    from: String,
    to: String,
    points: Vec<ResolvedRoutePoint>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RouteWarning {
    code: String,
    token: Option<String>,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedRoute {
    ok: bool,
    source: NavdataSourceKind,
    cycle: Option<String>,
    points: Vec<ResolvedRoutePoint>,
    segments: Vec<ResolvedRouteSegment>,
    warnings: Vec<RouteWarning>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataProcedureVariantSummary {
    variant_key: String,
    transition_name: Option<String>,
    runway_ident: Option<String>,
    route_kind: String,
    point_count: usize,
    first_fix: Option<String>,
    last_fix: Option<String>,
    min_distance_nm: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataProcedureSummary {
    airport_icao: Option<String>,
    name: String,
    procedure_type: String,
    variants: Vec<NavdataProcedureVariantSummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataProcedureListResult {
    airport_icao: String,
    procedure_type: String,
    procedures: Vec<NavdataProcedureSummary>,
    debug: NavdataProcedureListDebug,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataProcedureAirportCount {
    airport_icao: Option<String>,
    variants: usize,
    points: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataProcedureListDebug {
    database_path: String,
    schema_version: Option<String>,
    airport_found: bool,
    airport_lat: Option<f64>,
    airport_lon: Option<f64>,
    total_points: usize,
    total_variants: usize,
    type_points: usize,
    type_variants: usize,
    type_unowned_points: usize,
    strict_points_before_backfill: usize,
    strict_variants_before_backfill: usize,
    strict_points_after_backfill: usize,
    strict_variants_after_backfill: usize,
    strict_procedure_names_after_backfill: usize,
    returned_procedures: usize,
    returned_variants: usize,
    ownership_top: Vec<NavdataProcedureAirportCount>,
    nearest_variants: Vec<NavdataProcedureNearestVariantDebug>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataProcedureNearestVariantDebug {
    procedure_name: String,
    variant_key: String,
    current_airport_icao: Option<String>,
    transition_name: Option<String>,
    runway_ident: Option<String>,
    first_fix: Option<String>,
    last_fix: Option<String>,
    point_count: usize,
    min_distance_nm: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataRunwaySummary {
    ident: String,
    lat: Option<f64>,
    lon: Option<f64>,
    heading: Option<f64>,
    length_ft: Option<f64>,
    source: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataRunwayListResult {
    airport_icao: String,
    runways: Vec<NavdataRunwaySummary>,
    warnings: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataProcedureSelection {
    name: String,
    transition_name: Option<String>,
    runway_ident: Option<String>,
    variant_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NavdataStructuredRoutePayload {
    departure: String,
    arrival: String,
    route: Option<String>,
    sid: Option<NavdataProcedureSelection>,
    star: Option<NavdataProcedureSelection>,
    approach: Option<NavdataProcedureSelection>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AirwayDebugEdge {
    from: String,
    to: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AirwayDebugResult {
    name: String,
    edge_count: usize,
    related_edges: Vec<AirwayDebugEdge>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcedureDebugPoint {
    sequence: i64,
    fix_ident: String,
    resolved: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcedureDebugVariant {
    variant_key: String,
    transition_name: Option<String>,
    runway_ident: Option<String>,
    route_kind: String,
    point_count: usize,
    points: Vec<ProcedureDebugPoint>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcedureDebugResult {
    name: String,
    procedure_type: Option<String>,
    point_count: usize,
    points: Vec<ProcedureDebugPoint>,
    variants: Vec<ProcedureDebugVariant>,
}

#[derive(Debug, Clone)]
struct ParsedAirport {
    icao: String,
    name: Option<String>,
    lat: f64,
    lon: f64,
}

#[derive(Debug, Clone)]
struct ParsedRunway {
    airport_icao: String,
    ident: String,
    lat: Option<f64>,
    lon: Option<f64>,
    heading: Option<f64>,
    length_ft: Option<f64>,
}

#[derive(Debug, Clone)]
struct ParsedWaypoint {
    ident: String,
    region: Option<String>,
    lat: f64,
    lon: f64,
    kind: String,
}

#[derive(Debug, Clone)]
struct ParsedNavaid {
    ident: String,
    name: Option<String>,
    kind: String,
    frequency: Option<String>,
    lat: f64,
    lon: f64,
}

#[derive(Debug, Clone)]
struct ParsedAirwayPoint {
    name: String,
    sequence: i64,
    fix_ident: String,
    fix_region: Option<String>,
    lat: f64,
    lon: f64,
}

#[derive(Debug, Clone)]
struct ParsedAirwayEdge {
    name: String,
    from_ident: String,
    to_ident: String,
    from_lat: f64,
    from_lon: f64,
}

#[derive(Debug, Clone)]
struct ParsedProcedurePoint {
    airport_icao: Option<String>,
    name: String,
    procedure_type: String,
    variant_key: String,
    transition_name: Option<String>,
    runway_ident: Option<String>,
    route_kind: String,
    sequence: i64,
    fix_ident: String,
}

#[derive(Debug, Clone)]
struct ProcedureVariant {
    variant_key: String,
    transition_name: Option<String>,
    runway_ident: Option<String>,
    route_kind: String,
    points: Vec<ResolvedRoutePoint>,
}

#[derive(Debug, Clone)]
struct AirportCoord {
    icao: String,
    lat: f64,
    lon: f64,
}

struct ProcedureOwnershipContext {
    airports: Vec<AirportCoord>,
    fix_candidates: HashMap<String, Vec<ResolvedRoutePoint>>,
}

#[derive(Debug, Default)]
struct ParsedFileData {
    airports: Vec<ParsedAirport>,
    runways: Vec<ParsedRunway>,
    waypoints: Vec<ParsedWaypoint>,
    navaids: Vec<ParsedNavaid>,
    airways: Vec<ParsedAirwayPoint>,
    airway_edges: Vec<ParsedAirwayEdge>,
    procedure_points: Vec<ParsedProcedurePoint>,
    parsed: bool,
    unsupported_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackendAirportMapRecord {
    icao: Option<String>,
    name: Option<String>,
    lat: Option<f64>,
    lon: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct BackendAirportMapResponse {
    data: Vec<BackendAirportMapRecord>,
}

#[tauri::command]
pub fn navdata_status(app_handle: tauri::AppHandle) -> Result<NavdataStatus, String> {
    let db_path = navdata_db_path(&app_handle)?;
    let Ok(_status_guard) = navdata_write_lock().try_lock() else {
        return Ok(navdata_unavailable_status(
            &db_path,
            "Navdata index is currently being built. Status will refresh after the build completes.",
        ));
    };

    if !db_path.exists() {
        return Ok(navdata_unavailable_status(
            &db_path,
            "Navdata index has not been built yet.",
        ));
    }

    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;

    let source = meta_get(&conn, "source")
        .ok()
        .flatten()
        .map(|value| source_kind_from_str(&value))
        .unwrap_or(NavdataSourceKind::None);
    let cycle = meta_get(&conn, "cycle").ok().flatten();
    let packages_path = meta_get(&conn, "packages_path").ok().flatten();
    let indexed_at = meta_get(&conn, "indexed_at").ok().flatten();
    let source_package = meta_get(&conn, "source_package").ok().flatten();
    let source_package_fingerprint = meta_get(&conn, "source_package_fingerprint").ok().flatten();
    let schema_version = meta_get(&conn, "schema_version").ok().flatten();
    let airports = count_table(&conn, "airports")?;
    let waypoints = count_table(&conn, "waypoints")?;
    let navaids = count_table(&conn, "navaids")?;
    let airways = count_table(&conn, "airways")?
        + count_table(&conn, "airway_edges").unwrap_or(0)
        + count_table(&conn, "procedure_points").unwrap_or(0);
    let mut warnings = Vec::new();
    if let Some(warning) = navdata_schema_warning(&conn).ok().flatten() {
        warnings.push(warning);
    }
    if source != NavdataSourceKind::None && airports == 0 {
        warnings.push(
            "No airport rows are indexed. Backend airport cache may be required.".to_string(),
        );
    }
    if source != NavdataSourceKind::None && waypoints + navaids == 0 {
        warnings.push(
            "No waypoint or navaid rows are indexed. This AIRAC package may use a newer BGL waypoint format."
                .to_string(),
        );
    }

    Ok(NavdataStatus {
        available: airports + waypoints + navaids + airways > 0,
        source,
        cycle,
        packages_path,
        indexed_at,
        database_path: db_path.display().to_string(),
        source_package,
        source_package_fingerprint,
        schema_version,
        airports,
        waypoints,
        navaids,
        airways,
        warnings,
    })
}

#[tauri::command]
pub fn navdata_delete_index(
    app_handle: tauri::AppHandle,
) -> Result<NavdataDeleteIndexResult, String> {
    let _write_guard = navdata_write_lock()
        .lock()
        .map_err(|_| "Navdata write lock is poisoned.".to_string())?;
    let db_path = navdata_db_path(&app_handle)?;
    let mut removed_files = Vec::new();
    let mut warnings = Vec::new();

    for path in [
        db_path.clone(),
        db_path.with_file_name(format!(
            "{}-wal",
            db_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("navdata.sqlite")
        )),
        db_path.with_file_name(format!(
            "{}-shm",
            db_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("navdata.sqlite")
        )),
    ] {
        if !path.exists() {
            continue;
        }

        match fs::remove_file(&path) {
            Ok(()) => removed_files.push(path.display().to_string()),
            Err(err) => warnings.push(format!("Failed to remove {}: {err}", path.display())),
        }
    }

    if !warnings.is_empty() {
        return Err(warnings.join("; "));
    }

    Ok(NavdataDeleteIndexResult {
        deleted: !removed_files.is_empty(),
        database_path: db_path.display().to_string(),
        removed_files,
        warnings,
    })
}

#[tauri::command]
pub fn navdata_scan() -> Result<NavdataScanResult, String> {
    let mut warnings = Vec::new();
    let discovered = discover_packages_locations();

    if discovered.paths.is_empty() {
        warnings.push("No MSFS Packages path was discovered from UserCfg.opt.".to_string());
    }

    let mut packages = Vec::new();
    for direct_package in &discovered.direct_navdata_packages {
        if let Some(package) = inspect_package(direct_package, "Community", &mut warnings) {
            packages.push(package);
        }
    }

    if packages.is_empty() {
        for packages_path in &discovered.paths {
            packages.extend(scan_packages_path(packages_path, &mut warnings));
        }
    }

    packages.sort_by(compare_packages);
    let selected_packages_path = packages
        .first()
        .and_then(|package| package_path_root(&PathBuf::from(&package.path)))
        .map(|path| path.display().to_string());

    Ok(NavdataScanResult {
        packages_paths: discovered
            .paths
            .into_iter()
            .map(|path| path.display().to_string())
            .collect(),
        selected_packages_path,
        packages,
        warnings,
    })
}

#[tauri::command]
pub async fn navdata_rebuild_index(
    app_handle: tauri::AppHandle,
    packages_path: Option<String>,
) -> Result<NavdataIndexResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        navdata_rebuild_index_inner(app_handle, packages_path)
    })
    .await
    .map_err(|err| format!("Navdata index worker failed: {err}"))?
}

fn navdata_rebuild_index_inner(
    app_handle: tauri::AppHandle,
    packages_path: Option<String>,
) -> Result<NavdataIndexResult, String> {
    let _write_guard = navdata_write_lock()
        .lock()
        .map_err(|_| "Navdata write lock is poisoned.".to_string())?;
    let mut warnings = Vec::new();
    let db_path = navdata_db_path(&app_handle)?;
    if let Some(parent) = db_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create navdata directory: {err}"))?;
    }

    let mut packages = if let Some(path) = packages_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let path = PathBuf::from(path);
        if path
            .file_name()
            .map(|name| name.to_string_lossy().to_lowercase().contains("navigraph"))
            .unwrap_or(false)
        {
            inspect_package(&path, "Community", &mut warnings)
                .into_iter()
                .collect()
        } else {
            scan_packages_path(&path, &mut warnings)
        }
    } else {
        navdata_scan()?.packages
    };

    packages.sort_by(compare_packages);
    let selected = packages.first().cloned();

    let mut conn = open_navdata_connection(&db_path)?;
    let tx = conn
        .transaction()
        .map_err(|err| format!("Failed to start navdata rebuild transaction: {err}"))?;
    rebuild_schema(&tx).map_err(|err| format!("Failed to rebuild navdata schema: {err}"))?;

    let indexed_at = Utc::now().to_rfc3339();
    let mut counts = NavdataIndexCounts::default();

    let (source, cycle, source_package, source_package_fingerprint, packages_path_value) =
        if let Some(package) = selected {
            let package_path = PathBuf::from(&package.path);
            let packages_to_index = packages_for_indexing(&package, &packages);

            for index_package in &packages_to_index {
                let index_package_path = PathBuf::from(&index_package.path);
                let files = collect_candidate_navdata_files(&index_package_path, &mut warnings);
                let index_cycle = index_package.cycle.as_deref().or(package.cycle.as_deref());

                for file in files {
                    let data = parse_navdata_file(&file, &mut warnings);
                    if data.parsed {
                        counts.parsed_files += 1;
                    } else {
                        counts.unsupported_files += 1;
                        if let Some(reason) = data.unsupported_reason {
                            let is_expected_bgl_skip =
                                reason.contains("contains no first-pass supported BGL records");
                            let is_metadata_json_skip = reason.contains("json parser skipped file");
                            if !is_expected_bgl_skip && !is_metadata_json_skip {
                                warnings.push(format!("{}: {reason}", file.display()));
                            }
                        }
                        continue;
                    }

                    insert_parsed_data(&tx, &data, &index_package.source, index_cycle)?;
                    counts.airports += data.airports.len();
                    counts.runways += data.runways.len();
                    counts.waypoints += data.waypoints.len();
                    counts.navaids += data.navaids.len();
                    counts.airways += data.airways.len() + data.airway_edges.len();
                    counts.airways += data.procedure_points.len();
                }
            }

            if let Some(packages_root) = package_path_root(&package_path) {
                let stock_airport_files =
                    collect_stock_airport_bgl_files(&packages_root, &mut warnings);
                for file in stock_airport_files {
                    let data = parse_navdata_file(&file, &mut warnings);
                    if data.runways.is_empty() && data.airports.is_empty() {
                        continue;
                    }

                    insert_parsed_data(&tx, &data, &NavdataSourceKind::MsfsStock, None)?;
                    counts.parsed_files += 1;
                    counts.airports += data.airports.len();
                    counts.runways += data.runways.len();
                }
            }

            if counts.parsed_files == 0 && counts.unsupported_files > 0 {
                warnings.push(format!(
                "The selected navdata package appears to be BGL-only ({} unsupported files). BGL decoding is not implemented yet.",
                counts.unsupported_files
            ));
            }

            (
                package.source.clone(),
                package.cycle.clone(),
                Some(package.path.clone()),
                package.fingerprint.clone(),
                package_path_root(&package_path).map(|path| path.display().to_string()),
            )
        } else {
            warnings.push("No candidate navdata package was found.".to_string());
            (NavdataSourceKind::None, None, None, None, None)
        };

    meta_set(&tx, "schema_version", NAVDATA_SCHEMA_VERSION)?;
    meta_set(&tx, "source", source.as_str())?;
    meta_set(&tx, "indexed_at", &indexed_at)?;
    if let Some(cycle) = &cycle {
        meta_set(&tx, "cycle", cycle)?;
    }
    if let Some(packages_path) = &packages_path_value {
        meta_set(&tx, "packages_path", packages_path)?;
    }
    if let Some(source_package) = &source_package {
        meta_set(&tx, "source_package", source_package)?;
    }
    if let Some(source_package_fingerprint) = &source_package_fingerprint {
        meta_set(
            &tx,
            "source_package_fingerprint",
            source_package_fingerprint,
        )?;
    }

    let final_counts = NavdataIndexCounts {
        airports: count_table(&tx, "airports")?,
        waypoints: count_table(&tx, "waypoints")?,
        navaids: count_table(&tx, "navaids")?,
        airways: count_table(&tx, "airways")?
            + count_table(&tx, "airway_edges").unwrap_or(0)
            + count_table(&tx, "procedure_points").unwrap_or(0),
        runways: count_table(&tx, "runways")?,
        parsed_files: counts.parsed_files,
        unsupported_files: counts.unsupported_files,
    };
    if source != NavdataSourceKind::None && final_counts.airports == 0 {
        warnings.push(
            "No airport rows were indexed from local navdata. Backend airport cache may be required."
                .to_string(),
        );
    }
    if source != NavdataSourceKind::None && final_counts.waypoints + final_counts.navaids == 0 {
        warnings.push(
            "No waypoint or navaid rows were indexed from local navdata. This AIRAC package may use a newer BGL waypoint format."
                .to_string(),
        );
    }

    if source == NavdataSourceKind::Navigraph && final_counts.waypoints == 0 {
        return Err(
            "Navigraph update produced no valid waypoint rows; the previous local index was preserved."
                .to_string(),
        );
    }

    tx.commit()
        .map_err(|err| format!("Failed to commit navdata index: {err}"))?;

    Ok(NavdataIndexResult {
        ok: source != NavdataSourceKind::None,
        source,
        cycle,
        packages_path: packages_path_value,
        source_package,
        source_package_fingerprint,
        database_path: db_path.display().to_string(),
        indexed_at,
        counts: final_counts,
        warnings,
    })
}

#[tauri::command]
pub fn navdata_search_fix(
    app_handle: tauri::AppHandle,
    query: String,
    limit: Option<u32>,
) -> Result<Vec<FixResult>, String> {
    let normalized = query.trim().to_uppercase();
    if normalized.is_empty() {
        return Ok(Vec::new());
    }

    let db_path = navdata_db_path(&app_handle)?;
    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;

    let limit = limit.unwrap_or(20).clamp(1, 100);
    let pattern = format!("{normalized}%");
    let mut results = Vec::new();

    {
        let mut stmt = conn
            .prepare(
                "
                SELECT icao, name, lat, lon, source, cycle
                FROM airports
                WHERE icao LIKE ?1
                ORDER BY icao ASC
                LIMIT ?2
                ",
            )
            .map_err(|err| format!("Failed to prepare airport search: {err}"))?;
        let rows = stmt
            .query_map(params![pattern, limit], |row| {
                Ok(FixResult {
                    ident: row.get(0)?,
                    kind: "AIRPORT".to_string(),
                    region: None,
                    name: row.get(1)?,
                    lat: row.get(2)?,
                    lon: row.get(3)?,
                    source: row.get(4)?,
                    cycle: row.get(5)?,
                })
            })
            .map_err(|err| format!("Failed to search airports: {err}"))?;
        for row in rows {
            results.push(row.map_err(|err| format!("Failed to read airport search row: {err}"))?);
        }
    }

    if results.len() < limit as usize {
        let remaining = limit as i64 - results.len() as i64;
        let mut stmt = conn
            .prepare(
                "
                SELECT ident, region, type, lat, lon, source, cycle
                FROM waypoints
                WHERE ident LIKE ?1
                ORDER BY ident ASC, region ASC
                LIMIT ?2
                ",
            )
            .map_err(|err| format!("Failed to prepare waypoint search: {err}"))?;
        let rows = stmt
            .query_map(params![format!("{normalized}%"), remaining], |row| {
                Ok(FixResult {
                    ident: row.get(0)?,
                    kind: row.get(2)?,
                    region: row.get(1)?,
                    name: None,
                    lat: row.get(3)?,
                    lon: row.get(4)?,
                    source: row.get(5)?,
                    cycle: row.get(6)?,
                })
            })
            .map_err(|err| format!("Failed to search waypoints: {err}"))?;
        for row in rows {
            results.push(row.map_err(|err| format!("Failed to read waypoint search row: {err}"))?);
        }
    }

    if results.len() < limit as usize {
        let remaining = limit as i64 - results.len() as i64;
        let mut stmt = conn
            .prepare(
                "
                SELECT ident, name, type, frequency, lat, lon, source, cycle
                FROM navaids
                WHERE ident LIKE ?1
                ORDER BY ident ASC
                LIMIT ?2
                ",
            )
            .map_err(|err| format!("Failed to prepare navaid search: {err}"))?;
        let rows = stmt
            .query_map(params![format!("{normalized}%"), remaining], |row| {
                let kind: String = row.get(2)?;
                Ok(FixResult {
                    ident: row.get(0)?,
                    kind,
                    region: None,
                    name: row.get(1)?,
                    lat: row.get(4)?,
                    lon: row.get(5)?,
                    source: row.get(6)?,
                    cycle: row.get(7)?,
                })
            })
            .map_err(|err| format!("Failed to search navaids: {err}"))?;
        for row in rows {
            results.push(row.map_err(|err| format!("Failed to read navaid search row: {err}"))?);
        }
    }

    Ok(results)
}

pub fn navdata_resolve_landing_airport(
    app_handle: &tauri::AppHandle,
    planned_arrival_icao: &str,
    landing_lat: f64,
    landing_lon: f64,
    nearest_search_radius_nm: f64,
) -> Result<LandingAirportResolution, String> {
    if !landing_lat.is_finite()
        || !landing_lon.is_finite()
        || !nearest_search_radius_nm.is_finite()
        || nearest_search_radius_nm <= 0.0
    {
        return Ok(LandingAirportResolution {
            planned_airport: None,
            nearest_airport: None,
        });
    }

    let db_path = navdata_db_path(app_handle)?;
    if !db_path.exists() {
        return Ok(LandingAirportResolution {
            planned_airport: None,
            nearest_airport: None,
        });
    }

    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;

    let planned_icao = normalize_route_token(planned_arrival_icao);
    let planned_airport = if planned_icao.is_empty() {
        None
    } else {
        landing_airport_by_icao(&conn, &planned_icao, landing_lat, landing_lon)?
    };
    let nearest_airport = nearest_landing_airport(
        &conn,
        landing_lat,
        landing_lon,
        nearest_search_radius_nm,
        planned_airport
            .as_ref()
            .map(|airport| airport.icao.as_str()),
    )?;

    Ok(LandingAirportResolution {
        planned_airport,
        nearest_airport,
    })
}

fn landing_airport_by_icao(
    conn: &Connection,
    icao: &str,
    landing_lat: f64,
    landing_lon: f64,
) -> Result<Option<LandingAirportCandidate>, String> {
    conn.query_row(
        "SELECT icao, name, lat, lon FROM airports WHERE icao = ?1",
        params![icao],
        |row| {
            let lat = row.get::<_, f64>(2)?;
            let lon = row.get::<_, f64>(3)?;
            Ok(LandingAirportCandidate {
                icao: row.get(0)?,
                name: row.get(1)?,
                distance_nm: haversine_nm(landing_lat, landing_lon, lat, lon),
            })
        },
    )
    .optional()
    .map_err(|err| format!("Failed to lookup landing destination airport {icao}: {err}"))
}

fn nearest_landing_airport(
    conn: &Connection,
    landing_lat: f64,
    landing_lon: f64,
    radius_nm: f64,
    exclude_icao: Option<&str>,
) -> Result<Option<LandingAirportCandidate>, String> {
    let bounds = landing_airport_search_bounds(landing_lat, landing_lon, radius_nm);
    let mut candidates = Vec::new();

    let mut push_rows = |sql: &str, values: &[f64]| -> Result<(), String> {
        let mut stmt = conn
            .prepare(sql)
            .map_err(|err| format!("Failed to prepare nearest landing airport query: {err}"))?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(values.iter()), |row| {
                let lat = row.get::<_, f64>(2)?;
                let lon = row.get::<_, f64>(3)?;
                Ok(LandingAirportCandidate {
                    icao: row.get(0)?,
                    name: row.get(1)?,
                    distance_nm: haversine_nm(landing_lat, landing_lon, lat, lon),
                })
            })
            .map_err(|err| format!("Failed to query nearest landing airports: {err}"))?;

        for row in rows {
            let candidate =
                row.map_err(|err| format!("Failed to read nearest landing airport row: {err}"))?;
            if exclude_icao.is_some_and(|icao| candidate.icao.eq_ignore_ascii_case(icao)) {
                continue;
            }
            if candidate.distance_nm <= radius_nm {
                candidates.push(candidate);
            }
        }

        Ok(())
    };

    match bounds.lon {
        LandingLongitudeBounds::All => {
            push_rows(
                "SELECT icao, name, lat, lon FROM airports WHERE lat BETWEEN ?1 AND ?2",
                &[bounds.min_lat, bounds.max_lat],
            )?;
        }
        LandingLongitudeBounds::Range { min_lon, max_lon } => {
            push_rows(
                "SELECT icao, name, lat, lon FROM airports WHERE lat BETWEEN ?1 AND ?2 AND lon BETWEEN ?3 AND ?4",
                &[bounds.min_lat, bounds.max_lat, min_lon, max_lon],
            )?;
        }
        LandingLongitudeBounds::Wrapped {
            west_min_lon,
            east_max_lon,
        } => {
            push_rows(
                "SELECT icao, name, lat, lon FROM airports WHERE lat BETWEEN ?1 AND ?2 AND (lon >= ?3 OR lon <= ?4)",
                &[bounds.min_lat, bounds.max_lat, west_min_lon, east_max_lon],
            )?;
        }
    }

    candidates.sort_by(|a, b| {
        a.distance_nm
            .partial_cmp(&b.distance_nm)
            .unwrap_or(Ordering::Equal)
    });
    Ok(candidates.into_iter().next())
}

struct LandingAirportSearchBounds {
    min_lat: f64,
    max_lat: f64,
    lon: LandingLongitudeBounds,
}

enum LandingLongitudeBounds {
    All,
    Range {
        min_lon: f64,
        max_lon: f64,
    },
    Wrapped {
        west_min_lon: f64,
        east_max_lon: f64,
    },
}

fn landing_airport_search_bounds(
    landing_lat: f64,
    landing_lon: f64,
    radius_nm: f64,
) -> LandingAirportSearchBounds {
    let lat_delta = radius_nm / 60.0;
    let min_lat = (landing_lat - lat_delta).max(-90.0);
    let max_lat = (landing_lat + lat_delta).min(90.0);
    let cos_lat = landing_lat.to_radians().cos().abs().max(0.01);
    let lon_delta = (radius_nm / (60.0 * cos_lat)).min(180.0);

    let lon = if lon_delta >= 180.0 {
        LandingLongitudeBounds::All
    } else {
        let mut min_lon = landing_lon - lon_delta;
        let mut max_lon = landing_lon + lon_delta;
        if min_lon < -180.0 {
            min_lon += 360.0;
            LandingLongitudeBounds::Wrapped {
                west_min_lon: min_lon,
                east_max_lon: max_lon,
            }
        } else if max_lon > 180.0 {
            max_lon -= 360.0;
            LandingLongitudeBounds::Wrapped {
                west_min_lon: min_lon,
                east_max_lon: max_lon,
            }
        } else {
            LandingLongitudeBounds::Range { min_lon, max_lon }
        }
    };

    LandingAirportSearchBounds {
        min_lat,
        max_lat,
        lon,
    }
}

#[tauri::command]
pub fn navdata_debug_airway(
    app_handle: tauri::AppHandle,
    airway: String,
    fixes: Option<Vec<String>>,
) -> Result<AirwayDebugResult, String> {
    let name = airway.trim().to_uppercase();
    let db_path = navdata_db_path(&app_handle)?;
    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;

    let edge_count = conn
        .query_row(
            "SELECT COUNT(*) FROM airway_edges WHERE name = ?1",
            params![name],
            |row| row.get::<_, i64>(0),
        )
        .unwrap_or(0) as usize;

    let normalized_fixes = fixes
        .unwrap_or_default()
        .into_iter()
        .map(|value| value.trim().to_uppercase())
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    let mut related_edges = Vec::new();

    if normalized_fixes.is_empty() {
        let mut stmt = conn
            .prepare(
                "
                SELECT from_ident, to_ident
                FROM airway_edges
                WHERE name = ?1
                LIMIT 50
                ",
            )
            .map_err(|err| format!("Failed to prepare airway debug query: {err}"))?;
        let rows = stmt
            .query_map(params![name], |row| {
                Ok(AirwayDebugEdge {
                    from: row.get(0)?,
                    to: row.get(1)?,
                })
            })
            .map_err(|err| format!("Failed to query airway debug rows: {err}"))?;
        for row in rows {
            related_edges
                .push(row.map_err(|err| format!("Failed to read airway debug row: {err}"))?);
        }
    } else {
        let mut stmt = conn
            .prepare(
                "
                SELECT from_ident, to_ident
                FROM airway_edges
                WHERE name = ?1
                LIMIT 2000
                ",
            )
            .map_err(|err| format!("Failed to prepare airway debug query: {err}"))?;
        let rows = stmt
            .query_map(params![name], |row| {
                Ok(AirwayDebugEdge {
                    from: row.get(0)?,
                    to: row.get(1)?,
                })
            })
            .map_err(|err| format!("Failed to query airway debug rows: {err}"))?;
        for row in rows {
            let edge = row.map_err(|err| format!("Failed to read airway debug row: {err}"))?;
            if normalized_fixes
                .iter()
                .any(|fix| fix == &edge.from || fix == &edge.to)
            {
                related_edges.push(edge);
            }
        }
    }

    Ok(AirwayDebugResult {
        name,
        edge_count,
        related_edges,
    })
}

#[tauri::command]
pub fn navdata_debug_procedure(
    app_handle: tauri::AppHandle,
    procedure: String,
) -> Result<ProcedureDebugResult, String> {
    let name = procedure.trim().to_uppercase();
    let db_path = navdata_db_path(&app_handle)?;
    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;

    let procedure_type = conn
        .query_row(
            "
            SELECT type
            FROM procedures
            WHERE name = ?1
            ORDER BY CASE type WHEN 'SID' THEN 0 WHEN 'STAR' THEN 1 ELSE 2 END
            LIMIT 1
            ",
            params![name],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|err| format!("Failed to query procedure {name}: {err}"))?;

    let mut points = Vec::new();
    let mut variants = Vec::new();
    if let Some(kind) = &procedure_type {
        let mut stmt = conn
            .prepare(
                "
                SELECT variant_key,
                       transition_name,
                       runway_ident,
                       route_kind,
                       sequence,
                       fix_ident
                FROM procedure_points
                WHERE procedure_name = ?1
                  AND procedure_type = ?2
                ORDER BY variant_key ASC, sequence ASC, id ASC
                LIMIT 80
                ",
            )
            .map_err(|err| format!("Failed to prepare procedure debug query: {err}"))?;
        let rows = stmt
            .query_map(params![name, kind], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, String>(5)?,
                ))
            })
            .map_err(|err| format!("Failed to query procedure debug rows: {err}"))?;
        let mut variant_points: BTreeMap<String, ProcedureDebugVariant> = BTreeMap::new();
        for row in rows {
            let (variant_key, transition_name, runway_ident, route_kind, sequence, fix_ident) =
                row.map_err(|err| format!("Failed to read procedure debug row: {err}"))?;
            let resolved = find_fix(&conn, &fix_ident)?.is_some();
            let point = ProcedureDebugPoint {
                sequence,
                fix_ident: fix_ident.clone(),
                resolved,
            };
            points.push(point.clone());
            let entry = variant_points
                .entry(variant_key.clone())
                .or_insert_with(|| ProcedureDebugVariant {
                    variant_key,
                    transition_name,
                    runway_ident,
                    route_kind,
                    point_count: 0,
                    points: Vec::new(),
                });
            entry.points.push(point);
            entry.point_count = entry.points.len();
        }
        variants = variant_points.into_values().collect();
    }

    Ok(ProcedureDebugResult {
        name,
        procedure_type,
        point_count: points.len(),
        points,
        variants,
    })
}

#[tauri::command]
pub async fn navdata_list_procedures(
    app_handle: tauri::AppHandle,
    airport_icao: String,
    procedure_type: String,
) -> Result<NavdataProcedureListResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        navdata_list_procedures_inner(app_handle, airport_icao, procedure_type)
    })
    .await
    .map_err(|err| format!("Navdata procedure list worker failed: {err}"))?
}

fn navdata_list_procedures_inner(
    app_handle: tauri::AppHandle,
    airport_icao: String,
    procedure_type: String,
) -> Result<NavdataProcedureListResult, String> {
    let db_path = navdata_db_path(&app_handle)?;
    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;
    ensure_navdata_schema_current_for_procedures(&conn)?;

    let airport_icao = normalize_route_token(&airport_icao);
    let procedure_type = procedure_type.trim().to_uppercase();
    if !matches!(procedure_type.as_str(), "SID" | "STAR" | "APPROACH") {
        return Err("procedureType must be SID, STAR, or APPROACH".to_string());
    }

    let strict_points_at_start =
        count_procedure_points_for_airport(&conn, &airport_icao, &procedure_type)?;
    let strict_variants_at_start =
        count_procedure_variants_for_airport(&conn, &airport_icao, &procedure_type)?;
    find_fix(&conn, &airport_icao)?.ok_or_else(|| {
        format!("Airport {airport_icao} was not found in the local navdata index.")
    })?;

    let strict_points_before_backfill =
        count_procedure_points_for_airport(&conn, &airport_icao, &procedure_type)?;
    let strict_variants_before_backfill =
        count_procedure_variants_for_airport(&conn, &airport_icao, &procedure_type)?;
    let names = procedure_names_for_airport(&conn, &airport_icao, &procedure_type)?;
    if names.is_empty() {
        backfill_procedure_airport_ownership_for_airport(&conn, &airport_icao, &procedure_type)?;
    }
    let strict_points_after_backfill =
        count_procedure_points_for_airport(&conn, &airport_icao, &procedure_type)?;
    let strict_variants_after_backfill =
        count_procedure_variants_for_airport(&conn, &airport_icao, &procedure_type)?;

    let procedures = load_procedure_summaries_for_airport(&conn, &airport_icao, &procedure_type)?;
    let returned_variants = procedures
        .iter()
        .map(|procedure| procedure.variants.len())
        .sum::<usize>();

    let debug = collect_procedure_list_debug(
        &conn,
        &db_path,
        &airport_icao,
        &procedure_type,
        None,
        strict_points_before_backfill,
        strict_variants_before_backfill,
        strict_points_after_backfill,
        strict_variants_after_backfill,
        procedures.len(),
        returned_variants,
        false,
    )?;
    println!(
        "[navdata] list_procedures done airport={} type={} returned_procedures={} returned_variants={} strict_points={}->{} strict_variants={}->{}",
        airport_icao,
        procedure_type,
        debug.returned_procedures,
        debug.returned_variants,
        strict_points_at_start,
        debug.strict_points_after_backfill,
        strict_variants_at_start,
        debug.strict_variants_after_backfill
    );

    Ok(NavdataProcedureListResult {
        airport_icao,
        procedure_type,
        procedures,
        debug,
    })
}

#[tauri::command]
pub fn navdata_list_runways(
    app_handle: tauri::AppHandle,
    airport_icao: String,
) -> Result<NavdataRunwayListResult, String> {
    let db_path = navdata_db_path(&app_handle)?;
    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;

    let airport_icao = normalize_route_token(&airport_icao);
    let mut stmt = conn
        .prepare(
            "
            SELECT ident, lat, lon, heading, length_ft, source
            FROM runways
            WHERE airport_icao = ?1
            ORDER BY ident ASC
            ",
        )
        .map_err(|err| format!("Failed to prepare runway list query: {err}"))?;
    let rows = stmt
        .query_map(params![airport_icao], |row| {
            Ok(NavdataRunwaySummary {
                ident: row.get(0)?,
                lat: row.get(1)?,
                lon: row.get(2)?,
                heading: row.get(3)?,
                length_ft: row.get(4)?,
                source: row.get(5)?,
            })
        })
        .map_err(|err| format!("Failed to query runways: {err}"))?;

    let mut runways = Vec::new();
    for row in rows {
        runways.push(row.map_err(|err| format!("Failed to read runway row: {err}"))?);
    }

    let warnings = if runways.is_empty() {
        vec![
            "No runway rows are indexed for this airport yet. The local API is stable, but BGL runway decoding still needs a parser pass.".to_string(),
        ]
    } else {
        Vec::new()
    };

    Ok(NavdataRunwayListResult {
        airport_icao,
        runways,
        warnings,
    })
}

#[tauri::command]
pub fn navdata_resolve_route(
    app_handle: tauri::AppHandle,
    route: String,
) -> Result<ResolvedRoute, String> {
    let db_path = navdata_db_path(&app_handle)?;
    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;

    let source = meta_get(&conn, "source")
        .ok()
        .flatten()
        .map(|value| source_kind_from_str(&value))
        .unwrap_or(NavdataSourceKind::None);
    let cycle = meta_get(&conn, "cycle").ok().flatten();

    let tokens = route
        .split_whitespace()
        .map(normalize_route_token)
        .filter(|token| !token.is_empty())
        .collect::<Vec<_>>();

    let mut warnings = Vec::new();
    if tokens.is_empty() {
        warnings.push(RouteWarning {
            code: "EMPTY_ROUTE".to_string(),
            token: None,
            message: "Route string is empty.".to_string(),
        });
        return Ok(ResolvedRoute {
            ok: false,
            source,
            cycle,
            points: Vec::new(),
            segments: Vec::new(),
            warnings,
        });
    }

    let mut resolved_points = Vec::new();
    let mut segments = Vec::new();
    let mut idx = 0usize;
    let mut last_fix: Option<ResolvedRoutePoint> = None;

    while idx < tokens.len() {
        let token = &tokens[idx];
        if token == "DCT" || token == "DIRECT" {
            idx += 1;
            continue;
        }

        if let Some(point) = parse_route_coordinate_point(token) {
            if let Some(previous) = &last_fix {
                if previous.ident != point.ident {
                    segments.push(ResolvedRouteSegment {
                        kind: "DCT".to_string(),
                        name: None,
                        from: previous.ident.clone(),
                        to: point.ident.clone(),
                        points: vec![previous.clone(), point.clone()],
                    });
                }
            }
            append_point(&mut resolved_points, &point);
            last_fix = Some(point);
            idx += 1;
            continue;
        }

        if let Some(mut procedure_points) =
            resolve_procedure_segment(&conn, token, last_fix.as_ref(), tokens.get(idx + 1))?
        {
            let procedure_type = procedure_points
                .first()
                .map(|point| point.kind.clone())
                .unwrap_or_else(|| "PROCEDURE".to_string());
            let from_ident = procedure_points
                .first()
                .map(|point| point.ident.clone())
                .unwrap_or_else(|| token.clone());
            let mut to_ident = procedure_points
                .last()
                .map(|point| point.ident.clone())
                .unwrap_or_else(|| token.clone());

            let mut consumed_next = false;
            if let Some(next_token) = tokens.get(idx + 1) {
                if let Some(next_point) = find_fix(&conn, next_token)? {
                    let has_next = procedure_points
                        .iter()
                        .any(|point| point.ident == next_point.ident);
                    if procedure_type == "STAR" || has_next {
                        if procedure_points.last().map(|point| point.ident.as_str())
                            != Some(next_point.ident.as_str())
                        {
                            procedure_points.push(next_point.clone());
                        }
                        to_ident = next_point.ident;
                        consumed_next = true;
                    }
                }
            }

            for point in &procedure_points {
                append_point(&mut resolved_points, point);
            }
            last_fix = procedure_points.last().cloned();
            segments.push(ResolvedRouteSegment {
                kind: procedure_type,
                name: Some(token.clone()),
                from: from_ident,
                to: to_ident,
                points: procedure_points,
            });
            idx += if consumed_next { 2 } else { 1 };
            continue;
        }

        if is_airway_token(token) {
            if let (Some(from), Some(to_token)) = (last_fix.clone(), tokens.get(idx + 1)) {
                if let Some(to) = find_fix_with_context(&conn, to_token, Some(&from), None, None)? {
                    if is_unsupported_dct_jump(&from, &to) {
                        warnings.push(fix_too_far_for_dct(to_token, &from, &to));
                        idx += 2;
                        continue;
                    }
                    match resolve_airway_segment(&conn, token, &from.ident, &to.ident)? {
                        Some(mut airway_points) => {
                            if airway_points.first().map(|p| p.ident.as_str())
                                != Some(from.ident.as_str())
                            {
                                airway_points.insert(0, from.clone());
                            }
                            if airway_points.last().map(|p| p.ident.as_str())
                                != Some(to.ident.as_str())
                            {
                                airway_points.push(to.clone());
                            }
                            let segment_last =
                                airway_points.last().cloned().unwrap_or_else(|| to.clone());
                            for point in &airway_points {
                                append_point(&mut resolved_points, point);
                            }
                            segments.push(ResolvedRouteSegment {
                                kind: "AIRWAY".to_string(),
                                name: Some(token.clone()),
                                from: from.ident.clone(),
                                to: to.ident.clone(),
                                points: airway_points,
                            });
                            last_fix = Some(segment_last);
                        }
                        None => {
                            warnings.push(RouteWarning {
                                code: "AIRWAY_SEGMENT_NOT_FOUND".to_string(),
                                token: Some(token.clone()),
                                message: format!(
                                    "Could not resolve {token} from {} to {}.",
                                    from.ident, to.ident
                                ),
                            });
                            append_point(&mut resolved_points, &to);
                            segments.push(ResolvedRouteSegment {
                                kind: "DCT".to_string(),
                                name: None,
                                from: from.ident.clone(),
                                to: to.ident.clone(),
                                points: vec![from.clone(), to.clone()],
                            });
                            last_fix = Some(to);
                        }
                    }
                    idx += 2;
                    continue;
                }
            }

            warnings.push(RouteWarning {
                code: "AIRWAY_WITHOUT_BOUNDARIES".to_string(),
                token: Some(token.clone()),
                message: "Airway token is missing a previous or next fix.".to_string(),
            });
            idx += 1;
            continue;
        }

        let next_token_is_indexed_procedure = idx + 2 < tokens.len()
            && is_airway_token(&tokens[idx + 1])
            && procedure_exists(&conn, &tokens[idx + 1])?;
        if idx + 2 < tokens.len()
            && is_airway_token(&tokens[idx + 1])
            && !next_token_is_indexed_procedure
        {
            let airway_name = tokens[idx + 1].clone();
            let from = match find_fix_with_context(&conn, token, last_fix.as_ref(), None, None)? {
                Some(point) => point,
                None => {
                    warnings.push(fix_not_found(token));
                    idx += 1;
                    continue;
                }
            };
            if let Some(previous) = &last_fix {
                if is_unsupported_dct_jump(previous, &from) {
                    warnings.push(fix_too_far_for_dct(token, previous, &from));
                    idx += 1;
                    continue;
                }
            }
            let to_token = tokens[idx + 2].clone();
            let to = match find_fix_with_context(&conn, &to_token, Some(&from), None, None)? {
                Some(point) => point,
                None => {
                    warnings.push(fix_not_found(&to_token));
                    idx += 3;
                    continue;
                }
            };
            if is_unsupported_dct_jump(&from, &to) {
                warnings.push(fix_too_far_for_dct(&to_token, &from, &to));
                idx += 3;
                continue;
            }
            if let Some(previous) = &last_fix {
                if previous.ident != from.ident
                    || (previous.lat - from.lat).abs() >= f64::EPSILON
                    || (previous.lon - from.lon).abs() >= f64::EPSILON
                {
                    segments.push(ResolvedRouteSegment {
                        kind: "DCT".to_string(),
                        name: None,
                        from: previous.ident.clone(),
                        to: from.ident.clone(),
                        points: vec![previous.clone(), from.clone()],
                    });
                }
            }
            append_point(&mut resolved_points, &from);
            match resolve_airway_segment(&conn, &airway_name, &from.ident, &to.ident)? {
                Some(mut airway_points) => {
                    if airway_points.first().map(|p| p.ident.as_str()) != Some(from.ident.as_str())
                    {
                        airway_points.insert(0, from.clone());
                    }
                    if airway_points.last().map(|p| p.ident.as_str()) != Some(to.ident.as_str()) {
                        airway_points.push(to.clone());
                    }
                    let segment_last = airway_points.last().cloned().unwrap_or_else(|| to.clone());
                    for point in &airway_points {
                        append_point(&mut resolved_points, point);
                    }
                    segments.push(ResolvedRouteSegment {
                        kind: "AIRWAY".to_string(),
                        name: Some(airway_name),
                        from: from.ident.clone(),
                        to: to.ident.clone(),
                        points: airway_points,
                    });
                    last_fix = Some(segment_last);
                }
                None => {
                    warnings.push(RouteWarning {
                        code: "AIRWAY_SEGMENT_NOT_FOUND".to_string(),
                        token: Some(airway_name.clone()),
                        message: format!(
                            "Could not resolve {airway_name} from {} to {}.",
                            from.ident, to.ident
                        ),
                    });
                    append_point(&mut resolved_points, &to);
                    segments.push(ResolvedRouteSegment {
                        kind: "DCT".to_string(),
                        name: None,
                        from: from.ident.clone(),
                        to: to.ident.clone(),
                        points: vec![from.clone(), to.clone()],
                    });
                    last_fix = Some(to);
                }
            }
            idx += 3;
            continue;
        }

        match find_fix_with_context(&conn, token, last_fix.as_ref(), None, None)? {
            Some(point) => {
                if let Some(previous) = &last_fix {
                    if is_unsupported_dct_jump(previous, &point) {
                        warnings.push(fix_too_far_for_dct(token, previous, &point));
                        idx += 1;
                        continue;
                    }
                    if previous.ident != point.ident {
                        segments.push(ResolvedRouteSegment {
                            kind: "DCT".to_string(),
                            name: None,
                            from: previous.ident.clone(),
                            to: point.ident.clone(),
                            points: vec![previous.clone(), point.clone()],
                        });
                    }
                }
                append_point(&mut resolved_points, &point);
                last_fix = Some(point);
            }
            None => warnings.push(fix_not_found(token)),
        }
        idx += 1;
    }

    Ok(ResolvedRoute {
        ok: !resolved_points.is_empty(),
        source,
        cycle,
        points: resolved_points,
        segments,
        warnings,
    })
}

#[tauri::command]
pub fn navdata_resolve_structured_route(
    app_handle: tauri::AppHandle,
    payload: NavdataStructuredRoutePayload,
) -> Result<ResolvedRoute, String> {
    let db_path = navdata_db_path(&app_handle)?;
    let mut route_parts = Vec::new();
    let departure = normalize_route_token(&payload.departure);
    let arrival = normalize_route_token(&payload.arrival);

    if !departure.is_empty() {
        route_parts.push(departure.clone());
    }

    if let Some(sid) = payload.sid.as_ref() {
        push_procedure_selection_as_route_tokens(&mut route_parts, sid, true);
    }

    let mut body_tokens = payload
        .route
        .as_deref()
        .unwrap_or_default()
        .split_whitespace()
        .map(normalize_route_token)
        .filter(|token| !token.is_empty())
        .collect::<Vec<_>>();
    strip_structured_route_boundary_tokens(
        &mut body_tokens,
        payload.sid.as_ref(),
        payload.star.as_ref(),
        payload.approach.as_ref(),
    );

    for token in body_tokens {
        push_unique_adjacent(&mut route_parts, token);
    }

    if let Some(star) = payload.star.as_ref() {
        push_procedure_selection_as_route_tokens(&mut route_parts, star, false);
    }

    if !arrival.is_empty() {
        push_unique_adjacent(&mut route_parts, arrival.clone());
    }

    let mut result = navdata_resolve_route(app_handle, route_parts.join(" "))?;
    let conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;
    if payload.sid.is_some() || payload.star.is_some() || payload.approach.is_some() {
        ensure_navdata_schema_current_for_procedures(&conn)?;
    }

    if payload.sid.is_some() || payload.star.is_some() || payload.approach.is_some() {
        force_selected_procedure_segments(
            &conn,
            &mut result,
            payload.sid.as_ref(),
            departure.as_str(),
            payload.star.as_ref(),
            arrival.as_str(),
            payload.approach.as_ref(),
        )?;
    }

    if let Some(approach) = payload.approach.as_ref() {
        append_selected_approach_segment(&conn, &mut result, approach, arrival.as_str())?;
    }

    Ok(result)
}

#[tauri::command]
pub async fn navdata_prefetch_backend_airports(
    app_handle: tauri::AppHandle,
) -> Result<usize, String> {
    let airports = match fetch_backend_airport_map_index().await {
        Ok(airports) => airports,
        Err(backend_error) => {
            let mut airports = fetch_ourairports_airports().await.map_err(|ourairports_error| {
                format!(
                    "Backend airport map-index failed: {backend_error}; OurAirports fallback failed: {ourairports_error}"
                )
            })?;
            airports.sort_by(|a, b| a.icao.cmp(&b.icao));
            airports
        }
    };

    let db_path = navdata_db_path(&app_handle)?;
    let _write_guard = navdata_write_lock()
        .lock()
        .map_err(|_| "Navdata write lock is poisoned.".to_string())?;
    let mut conn = open_navdata_connection(&db_path)?;
    ensure_schema(&conn).map_err(|err| format!("Failed to verify navdata schema: {err}"))?;
    let tx = conn
        .transaction()
        .map_err(|err| format!("Failed to start airport cache transaction: {err}"))?;

    let mut count = 0usize;
    for airport in airports {
        let Some(icao) = airport
            .icao
            .map(|value| value.trim().to_uppercase())
            .filter(|value| !value.is_empty())
        else {
            continue;
        };
        let Some((lat, lon)) = airport.lat.zip(airport.lon) else {
            continue;
        };
        tx.execute(
            "
            INSERT INTO airports (icao, name, lat, lon, source, cycle)
            VALUES (?1, ?2, ?3, ?4, 'backend', NULL)
            ON CONFLICT(icao) DO UPDATE SET
              name = COALESCE(excluded.name, airports.name),
              lat = excluded.lat,
              lon = excluded.lon,
              source = excluded.source
            ",
            params![icao, airport.name, lat, lon],
        )
        .map_err(|err| format!("Failed to cache backend airport: {err}"))?;
        count += 1;
    }

    tx.commit()
        .map_err(|err| format!("Failed to commit backend airport cache: {err}"))?;
    Ok(count)
}

async fn fetch_backend_airport_map_index() -> Result<Vec<BackendAirportMapRecord>, String> {
    let client = reqwest::Client::new();
    let insecure_client = reqwest::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .map_err(|err| format!("Failed to create fallback HTTP client: {err}"))?;
    let urls = backend_airport_map_index_urls();
    let mut errors = Vec::new();

    for url in urls {
        match client.get(&url).send().await {
            Ok(response) if response.status().is_success() => {
                return response
                    .json::<BackendAirportMapResponse>()
                    .await
                    .map(|payload| payload.data)
                    .map_err(|err| format!("{url} parse failed: {err}"));
            }
            Ok(response) => errors.push(format!("{url} -> {}", response.status())),
            Err(err) => errors.push(format!("{url} -> {err}")),
        }

        match insecure_client.get(&url).send().await {
            Ok(response) if response.status().is_success() => {
                return response
                    .json::<BackendAirportMapResponse>()
                    .await
                    .map(|payload| payload.data)
                    .map_err(|err| format!("{url} insecure parse failed: {err}"));
            }
            Ok(response) => errors.push(format!("{url} insecure -> {}", response.status())),
            Err(err) => errors.push(format!("{url} insecure -> {err}")),
        }
    }

    Err(format!(
        "Backend airport map-index request failed. Attempts: {}",
        errors.join(" | ")
    ))
}

async fn fetch_ourairports_airports() -> Result<Vec<BackendAirportMapRecord>, String> {
    let urls = [
        "https://davidmegginson.github.io/ourairports-data/airports.csv",
        "https://ourairports.com/data/airports.csv",
    ];
    let client = reqwest::Client::new();
    let mut errors = Vec::new();

    for url in urls {
        match client.get(url).send().await {
            Ok(response) if response.status().is_success() => {
                let csv = response
                    .text()
                    .await
                    .map_err(|err| format!("Failed to read OurAirports response: {err}"))?;
                return parse_ourairports_airports_csv(&csv);
            }
            Ok(response) => errors.push(format!("{url} -> {}", response.status())),
            Err(err) => errors.push(format!("{url} -> {err}")),
        }
    }

    Err(errors.join(" | "))
}

fn parse_ourairports_airports_csv(raw: &str) -> Result<Vec<BackendAirportMapRecord>, String> {
    let mut lines = raw.lines().filter(|line| !line.trim().is_empty());
    let header = lines
        .next()
        .ok_or_else(|| "OurAirports airports.csv is empty".to_string())?
        .split(',')
        .map(normalize_header)
        .collect::<Vec<_>>();

    let find_index = |name: &str| header.iter().position(|candidate| candidate == name);
    let ident_idx =
        find_index("ident").ok_or_else(|| "OurAirports airports.csv missing ident".to_string())?;
    let icao_idx = find_index("icao_code");
    let gps_idx = find_index("gps_code");
    let name_idx = find_index("name");
    let lat_idx = find_index("latitude_deg")
        .ok_or_else(|| "OurAirports airports.csv missing latitude_deg".to_string())?;
    let lon_idx = find_index("longitude_deg")
        .ok_or_else(|| "OurAirports airports.csv missing longitude_deg".to_string())?;

    let mut airports = Vec::new();
    for line in lines {
        let fields = split_csv_line(line);
        let get = |idx: Option<usize>| -> Option<String> {
            idx.and_then(|value| fields.get(value))
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        };
        let code = get(icao_idx)
            .or_else(|| get(gps_idx))
            .or_else(|| fields.get(ident_idx).map(|value| value.trim().to_string()))
            .map(|value| value.to_uppercase())
            .filter(|value| value.len() == 4 && value.chars().all(|ch| ch.is_ascii_alphanumeric()));
        let Some(code) = code else {
            continue;
        };
        let lat = fields
            .get(lat_idx)
            .and_then(|value| value.trim().parse::<f64>().ok());
        let lon = fields
            .get(lon_idx)
            .and_then(|value| value.trim().parse::<f64>().ok());
        let Some((lat, lon)) = lat.zip(lon) else {
            continue;
        };
        airports.push(BackendAirportMapRecord {
            icao: Some(code),
            name: get(name_idx),
            lat: Some(lat),
            lon: Some(lon),
        });
    }

    Ok(airports)
}

fn backend_airport_map_index_urls() -> Vec<String> {
    let primary = format!("{}/airports/map-index", crate::backend_api_base_url());
    let mut urls = vec![primary];
    for base in [
        "http://api.virtualcca.org/api",
        "http://47.98.212.205/api",
        "https://47.98.212.205/api",
    ] {
        let url = format!("{base}/airports/map-index");
        if !urls.iter().any(|existing| existing == &url) {
            urls.push(url);
        }
    }
    urls
}

fn navdata_db_path(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut path = app_handle
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app data directory: {err}"))?;
    path.push("navdata");
    path.push("navdata.sqlite");
    Ok(path)
}

fn navdata_unavailable_status(db_path: &Path, warning: &str) -> NavdataStatus {
    NavdataStatus {
        available: false,
        source: NavdataSourceKind::None,
        cycle: None,
        packages_path: None,
        indexed_at: None,
        database_path: db_path.display().to_string(),
        source_package: None,
        source_package_fingerprint: None,
        schema_version: None,
        airports: 0,
        waypoints: 0,
        navaids: 0,
        airways: 0,
        warnings: vec![warning.to_string()],
    }
}

fn open_navdata_connection(db_path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(db_path)
        .map_err(|err| format!("Failed to open navdata database: {err}"))?;
    conn.busy_timeout(Duration::from_millis(NAVDATA_SQLITE_BUSY_TIMEOUT_MS))
        .map_err(|err| format!("Failed to configure navdata database lock timeout: {err}"))?;
    Ok(conn)
}

fn navdata_write_lock() -> &'static Mutex<()> {
    NAVDATA_WRITE_LOCK.get_or_init(|| Mutex::new(()))
}

#[derive(Debug, Default)]
struct DiscoveredPackagesLocations {
    paths: Vec<PathBuf>,
    direct_navdata_packages: Vec<PathBuf>,
}

fn discover_packages_locations() -> DiscoveredPackagesLocations {
    let mut paths = BTreeSet::new();
    let mut direct_navdata_packages = BTreeSet::new();
    for user_cfg in user_cfg_candidates() {
        if let Ok(raw) = fs::read_to_string(&user_cfg) {
            if let Some(installed_path) = parse_installed_packages_path(&raw) {
                if installed_path.exists() {
                    paths.insert(installed_path.clone());
                    for candidate in direct_navigraph_package_candidates(&installed_path) {
                        if candidate.exists() {
                            direct_navdata_packages.insert(candidate);
                        }
                    }
                }
            }
        }
    }
    DiscoveredPackagesLocations {
        paths: paths.into_iter().collect(),
        direct_navdata_packages: direct_navdata_packages.into_iter().collect(),
    }
}

fn user_cfg_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(local_app_data) = env::var_os("LOCALAPPDATA") {
        let base = PathBuf::from(local_app_data);
        candidates.push(
            base.join("Packages")
                .join("Microsoft.FlightSimulator_8wekyb3d8bbwe")
                .join("LocalCache")
                .join("UserCfg.opt"),
        );
        candidates.push(
            base.join("Packages")
                .join("Microsoft.Limitless_8wekyb3d8bbwe")
                .join("LocalCache")
                .join("UserCfg.opt"),
        );
    }
    if let Some(app_data) = env::var_os("APPDATA") {
        let base = PathBuf::from(app_data);
        candidates.push(base.join("Microsoft Flight Simulator").join("UserCfg.opt"));
        candidates.push(
            base.join("Microsoft Flight Simulator 2024")
                .join("UserCfg.opt"),
        );
    }
    candidates
}

fn parse_installed_packages_path(raw: &str) -> Option<PathBuf> {
    for line in raw.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with("InstalledPackagesPath") {
            continue;
        }
        let rest = trimmed.trim_start_matches("InstalledPackagesPath").trim();
        let path = rest.trim_matches('"').trim();
        if !path.is_empty() {
            return Some(PathBuf::from(path));
        }
    }
    None
}

fn direct_navigraph_package_candidates(installed_path: &Path) -> Vec<PathBuf> {
    let mut roots = vec![installed_path.to_path_buf()];
    let folder_name = installed_path
        .file_name()
        .map(|name| name.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    if !is_navigraph_package_folder(&folder_name) {
        roots.push(installed_path.join("Community"));
        roots.push(installed_path.join("Community2020"));
        roots.push(installed_path.join("Community2024"));
    }

    let package_names = [
        "navigraph-nav-jepp",
        "navigraph-nav-base",
        "navigraph-navdata",
        "navigraph-navdata-base",
        "navigraph-navdata-airports",
    ];
    let mut candidates = Vec::new();
    for root in roots {
        let root_name = root
            .file_name()
            .map(|name| name.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if is_navigraph_package_folder(&root_name) {
            candidates.push(root);
            continue;
        }
        for package_name in package_names {
            candidates.push(root.join(package_name));
        }
    }
    candidates.sort();
    candidates.dedup();
    candidates
}

fn is_navigraph_package_folder(folder_name: &str) -> bool {
    folder_name.contains("navigraph-nav-base")
        || folder_name.contains("navigraph-nav-jepp")
        || folder_name.contains("navigraph-navdata")
}

fn scan_packages_path(packages_path: &Path, warnings: &mut Vec<String>) -> Vec<NavdataPackage> {
    let mut packages = Vec::new();
    let scan_folders = if packages_path
        .file_name()
        .map(|name| name.to_string_lossy().eq_ignore_ascii_case("Community"))
        .unwrap_or(false)
    {
        vec![
            PathBuf::from(""),
            PathBuf::from("Community"),
            PathBuf::from("Community2020"),
            PathBuf::from("Community2024"),
            PathBuf::from("Official"),
            PathBuf::from("Official").join("OneStore"),
            PathBuf::from("Official").join("Steam"),
            PathBuf::from("Official2020"),
            PathBuf::from("Official2024"),
            PathBuf::from("StreamedPackages"),
        ]
    } else {
        vec![
            PathBuf::from(""),
            PathBuf::from("Community"),
            PathBuf::from("Community2020"),
            PathBuf::from("Community2024"),
            PathBuf::from("Official"),
            PathBuf::from("Official").join("OneStore"),
            PathBuf::from("Official").join("Steam"),
            PathBuf::from("Official2020"),
            PathBuf::from("Official2024"),
            PathBuf::from("StreamedPackages"),
        ]
    };

    for folder in scan_folders {
        let dir = if folder.as_os_str().is_empty() {
            packages_path.to_path_buf()
        } else {
            packages_path.join(&folder)
        };
        if !dir.exists() {
            continue;
        }
        let read_dir = match fs::read_dir(&dir) {
            Ok(value) => value,
            Err(err) => {
                warnings.push(format!("Failed to read {}: {err}", dir.display()));
                continue;
            }
        };
        for entry in read_dir.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let parent_label = folder.to_string_lossy();
            let parent_label = if parent_label.is_empty() {
                "Community"
            } else {
                parent_label.as_ref()
            };
            if let Some(package) = inspect_package(&path, parent_label, warnings) {
                packages.push(package);
            }
        }
    }
    packages
}

fn inspect_package(
    path: &Path,
    parent_folder: &str,
    warnings: &mut Vec<String>,
) -> Option<NavdataPackage> {
    let folder_name = path.file_name()?.to_string_lossy().to_string();
    let manifest_path = path.join("manifest.json");
    let layout_path = path.join("layout.json");
    let manifest = if manifest_path.exists() {
        match fs::read_to_string(&manifest_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        {
            Some(value) => Some(value),
            None => {
                warnings.push(format!(
                    "Failed to parse manifest: {}",
                    manifest_path.display()
                ));
                None
            }
        }
    } else {
        None
    };

    let title = manifest
        .as_ref()
        .and_then(|value| get_json_string_any(value, &["title", "package_version", "name"]));
    let creator = manifest
        .as_ref()
        .and_then(|value| get_json_string_any(value, &["creator", "manufacturer"]));
    let cycle = detect_cycle(path, manifest.as_ref());
    let haystack = format!(
        "{} {} {} {}",
        folder_name,
        title.as_deref().unwrap_or_default(),
        creator.as_deref().unwrap_or_default(),
        path.display()
    )
    .to_lowercase();

    let source = if haystack.contains("navigraph") {
        NavdataSourceKind::Navigraph
    } else if parent_folder.to_lowercase().contains("official") {
        NavdataSourceKind::MsfsStock
    } else if looks_like_navdata_package(&haystack, path) {
        NavdataSourceKind::ThirdParty
    } else {
        return None;
    };

    let (supported_files, unsupported_files) = count_shallow_navdata_hints(path);

    Some(NavdataPackage {
        path: path.display().to_string(),
        folder_name,
        title,
        creator,
        source,
        cycle,
        fingerprint: package_fingerprint(path),
        manifest_path: manifest_path
            .exists()
            .then(|| manifest_path.display().to_string()),
        layout_path: layout_path
            .exists()
            .then(|| layout_path.display().to_string()),
        supported_files,
        unsupported_files,
    })
}

fn count_shallow_navdata_hints(path: &Path) -> (usize, usize) {
    let mut supported_files = 0usize;
    let mut unsupported_files = 0usize;

    let Ok(read_dir) = fs::read_dir(path) else {
        return (supported_files, unsupported_files);
    };

    for entry in read_dir.flatten() {
        let child = entry.path();
        if child.is_dir() {
            let folder_name = child
                .file_name()
                .map(|value| value.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if folder_name.contains("navdata") || folder_name.contains("navigation") {
                unsupported_files += 1;
            }
            continue;
        }

        if is_candidate_navdata_file(&child) {
            if is_supported_navdata_file(&child) {
                supported_files += 1;
            } else {
                unsupported_files += 1;
            }
        }
    }

    (supported_files, unsupported_files)
}

fn looks_like_navdata_package(haystack: &str, path: &Path) -> bool {
    haystack.contains("navdata")
        || haystack.contains("navigation")
        || path.join("earth_fix.dat").exists()
        || path.join("earth_nav.dat").exists()
        || path.join("earth_awy.dat").exists()
}

fn detect_cycle(path: &Path, manifest: Option<&Value>) -> Option<String> {
    if let Some(value) = manifest {
        if let Some(cycle) = get_json_string_any(
            value,
            &[
                "cycle",
                "airac_cycle",
                "navdata_cycle",
                "title",
                "release_notes",
            ],
        ) {
            if let Some(extracted) = extract_cycle(&cycle) {
                return Some(extracted);
            }
        }
        if let Some(version) = get_json_string_any(value, &["package_version", "version"]) {
            if let Some(extracted) = extract_cycle(&version) {
                return Some(extracted);
            }
        }
    }
    if let Some(cycle) = detect_cycle_sidecar(path) {
        return Some(cycle);
    }
    extract_cycle(&path.display().to_string())
}

fn detect_cycle_sidecar(path: &Path) -> Option<String> {
    let mut candidates = vec![
        path.join("ContentInfo")
            .join("navigraph-navdata")
            .join("cycle.json"),
        path.join("ContentInfo")
            .join("navigraph-navdata-base")
            .join("cycle.json"),
    ];
    collect_named_files(path, "cycle.json", 4, &mut candidates);

    candidates.sort();
    candidates.dedup();
    for candidate in candidates {
        let Ok(raw) = fs::read_to_string(candidate) else {
            continue;
        };
        if let Ok(value) = serde_json::from_str::<Value>(&raw) {
            if let Some(cycle) = get_json_string_any(&value, &["Cycle", "cycle", "airac_cycle"]) {
                if let Some(extracted) = extract_cycle(&cycle) {
                    return Some(extracted);
                }
            }
        }
        if let Some(extracted) = extract_cycle(&raw) {
            return Some(extracted);
        }
    }
    None
}

fn collect_named_files(dir: &Path, file_name: &str, depth: usize, files: &mut Vec<PathBuf>) {
    if depth == 0 {
        return;
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_named_files(&path, file_name, depth - 1, files);
        } else if path
            .file_name()
            .map(|name| name.to_string_lossy().eq_ignore_ascii_case(file_name))
            .unwrap_or(false)
        {
            files.push(path);
        }
    }
}

fn extract_cycle(value: &str) -> Option<String> {
    value
        .chars()
        .collect::<Vec<_>>()
        .windows(4)
        .filter(|window| window.iter().all(|ch| ch.is_ascii_digit()))
        .find_map(|window| {
            let candidate = window.iter().collect::<String>();
            is_airac_cycle(&candidate).then_some(candidate)
        })
}

fn is_airac_cycle(value: &str) -> bool {
    if value.len() != 4 || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return false;
    }

    let year = value[0..2].parse::<u8>().unwrap_or(0);
    let cycle = value[2..4].parse::<u8>().unwrap_or(0);
    (20..=39).contains(&year) && (1..=13).contains(&cycle)
}

fn package_fingerprint(path: &Path) -> Option<String> {
    let mut files = Vec::new();
    collect_package_fingerprint_files(path, 0, &mut files);
    // Navigraph splits one logical AIRAC installation across base and jepp
    // packages. Hash both siblings so an in-place update of either half is
    // observable even when the selected package path and cycle stay the same.
    if is_navigraph_package_folder(
        &path
            .file_name()
            .map(|name| name.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
    ) {
        if let Some(parent) = path.parent() {
            for sibling_name in ["navigraph-nav-base", "navigraph-nav-jepp"] {
                let sibling = parent.join(sibling_name);
                if sibling != path && sibling.is_dir() {
                    collect_package_fingerprint_files(&sibling, 0, &mut files);
                }
            }
        }
    }
    files.sort();
    files.dedup();

    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    hash_fingerprint_part(&mut hash, "navdata-package-v1");
    hash_fingerprint_part(
        &mut hash,
        &path
            .file_name()
            .map(|name| name.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
    );

    let mut hashed_files = 0usize;
    for file in files {
        let Ok(metadata) = fs::metadata(&file) else {
            continue;
        };
        let relative = file
            .strip_prefix(path)
            .unwrap_or(&file)
            .to_string_lossy()
            .replace('\\', "/")
            .to_lowercase();
        hash_fingerprint_part(&mut hash, &relative);
        hash_fingerprint_part(&mut hash, &metadata.len().to_string());
        hash_fingerprint_part(&mut hash, &metadata_modified_nanos(&metadata).to_string());
        hashed_files += 1;
    }

    (hashed_files > 0).then(|| format!("{hash:016x}"))
}

fn collect_package_fingerprint_files(dir: &Path, depth: usize, files: &mut Vec<PathBuf>) {
    if depth > 8 {
        return;
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };

    for entry in read_dir.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_package_fingerprint_files(&path, depth + 1, files);
        } else if is_candidate_navdata_file(&path) {
            files.push(path);
        }
    }
}

fn metadata_modified_nanos(metadata: &fs::Metadata) -> u128 {
    metadata
        .modified()
        .ok()
        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0)
}

fn hash_fingerprint_part(hash: &mut u64, value: &str) {
    for byte in value.as_bytes() {
        *hash ^= *byte as u64;
        *hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    *hash ^= 0xff;
    *hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
}

fn compare_packages(a: &NavdataPackage, b: &NavdataPackage) -> Ordering {
    source_priority(&a.source)
        .cmp(&source_priority(&b.source))
        .then_with(|| b.cycle.cmp(&a.cycle))
        .then_with(|| b.supported_files.cmp(&a.supported_files))
        .then_with(|| a.folder_name.cmp(&b.folder_name))
}

fn packages_for_indexing(
    selected: &NavdataPackage,
    packages: &[NavdataPackage],
) -> Vec<NavdataPackage> {
    if selected.source != NavdataSourceKind::Navigraph {
        return vec![selected.clone()];
    }

    let selected_path = PathBuf::from(&selected.path);
    let selected_root = package_path_root(&selected_path);
    let mut related = packages
        .iter()
        .filter(|package| package.source == NavdataSourceKind::Navigraph)
        .filter(|package| {
            let package_path = PathBuf::from(&package.path);
            package_path_root(&package_path) == selected_root
                || package_path.parent() == selected_path.parent()
        })
        .cloned()
        .collect::<Vec<_>>();

    if !related.iter().any(|package| package.path == selected.path) {
        related.push(selected.clone());
    }
    related.sort_by(compare_packages);
    related.dedup_by(|a, b| a.path == b.path);
    related
}

fn source_priority(source: &NavdataSourceKind) -> u8 {
    match source {
        NavdataSourceKind::Navigraph => 0,
        NavdataSourceKind::ThirdParty => 1,
        NavdataSourceKind::MsfsStock => 2,
        NavdataSourceKind::None => 9,
    }
}

fn package_path_root(package_path: &Path) -> Option<PathBuf> {
    let mut current = package_path.parent()?;
    if current
        .file_name()
        .map(|name| name.to_string_lossy().eq_ignore_ascii_case("OneStore"))
        .unwrap_or(false)
        || current
            .file_name()
            .map(|name| name.to_string_lossy().eq_ignore_ascii_case("Steam"))
            .unwrap_or(false)
    {
        current = current.parent()?;
    }
    if current
        .file_name()
        .map(|name| name.to_string_lossy().eq_ignore_ascii_case("Official"))
        .unwrap_or(false)
        || current
            .file_name()
            .map(|name| name.to_string_lossy().eq_ignore_ascii_case("Community"))
            .unwrap_or(false)
    {
        return current.parent().map(Path::to_path_buf);
    }
    None
}

fn collect_candidate_navdata_files(root: &Path, warnings: &mut Vec<String>) -> Vec<PathBuf> {
    let mut files = Vec::new();
    collect_candidate_navdata_files_inner(root, 0, &mut files, warnings);
    files.sort();
    files
}

fn collect_stock_airport_bgl_files(
    packages_root: &Path,
    warnings: &mut Vec<String>,
) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for official_root in [
        packages_root.join("Official").join("OneStore"),
        packages_root.join("Official").join("Steam"),
        packages_root.join("Official2020"),
        packages_root.join("Official2024"),
        packages_root.join("StreamedPackages"),
    ] {
        for generic_airports in [
            official_root
                .join("fs-base-genericairports")
                .join("scenery"),
            official_root.join("fs-base").join("scenery"),
        ] {
            if generic_airports.exists() {
                roots.push(generic_airports);
            }
        }
    }

    let mut files = Vec::new();
    for root in roots {
        collect_apx_bgl_files_inner(&root, 0, &mut files, warnings);
    }
    files.sort();
    files.dedup();
    files
}

fn collect_apx_bgl_files_inner(
    dir: &Path,
    depth: usize,
    files: &mut Vec<PathBuf>,
    warnings: &mut Vec<String>,
) {
    if depth > 5 {
        return;
    }

    let read_dir = match fs::read_dir(dir) {
        Ok(value) => value,
        Err(err) => {
            warnings.push(format!(
                "Failed to read stock airport directory {}: {err}",
                dir.display()
            ));
            return;
        }
    };

    for entry in read_dir.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_apx_bgl_files_inner(&path, depth + 1, files, warnings);
        } else {
            let file_name = path
                .file_name()
                .map(|value| value.to_string_lossy().to_uppercase())
                .unwrap_or_default();
            if file_name.starts_with("APX") && file_name.ends_with(".BGL") {
                files.push(path);
            }
        }
    }
}

fn collect_candidate_navdata_files_inner(
    dir: &Path,
    depth: usize,
    files: &mut Vec<PathBuf>,
    warnings: &mut Vec<String>,
) {
    if depth > 8 {
        return;
    }
    let read_dir = match fs::read_dir(dir) {
        Ok(value) => value,
        Err(err) => {
            warnings.push(format!("Failed to read {}: {err}", dir.display()));
            return;
        }
    };
    for entry in read_dir.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_candidate_navdata_files_inner(&path, depth + 1, files, warnings);
        } else if is_candidate_navdata_file(&path) {
            files.push(path);
        }
    }
}

fn is_candidate_navdata_file(path: &Path) -> bool {
    let file_name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    file_name.contains("airport")
        || file_name.contains("waypoint")
        || file_name.contains("fix")
        || file_name.contains("navaid")
        || file_name.contains("nav")
        || file_name.contains("awy")
        || file_name.contains("airway")
        || matches!(
            ext.as_str(),
            "dat" | "csv" | "json" | "sqlite" | "sqlite3" | "db" | "bgl"
        )
}

fn is_supported_navdata_file(path: &Path) -> bool {
    let file_name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    matches!(ext.as_str(), "csv" | "json")
        || matches!(
            file_name.as_str(),
            "earth_fix.dat" | "earth_nav.dat" | "earth_awy.dat"
        )
}

fn parse_navdata_file(path: &Path, warnings: &mut Vec<String>) -> ParsedFileData {
    let metadata = match fs::metadata(path) {
        Ok(value) => value,
        Err(err) => {
            return ParsedFileData {
                unsupported_reason: Some(format!("metadata unavailable: {err}")),
                ..Default::default()
            };
        }
    };
    if metadata.len() > MAX_PARSE_FILE_BYTES {
        return ParsedFileData {
            unsupported_reason: Some("file is too large for first-pass parser".to_string()),
            ..Default::default()
        };
    }

    let file_name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    if ext == "bgl" {
        return parse_bgl_navdata(path, &raw_bytes(path), warnings);
    }

    let raw = match fs::read_to_string(path) {
        Ok(value) => value,
        Err(err) => {
            return ParsedFileData {
                unsupported_reason: Some(format!("not a readable text navdata file: {err}")),
                ..Default::default()
            };
        }
    };

    if ext == "json" {
        return parse_json_navdata(&raw).unwrap_or_else(|err| ParsedFileData {
            unsupported_reason: Some(format!("json parser skipped file: {err}")),
            ..Default::default()
        });
    }

    if ext == "csv" {
        return parse_csv_navdata(&raw, &file_name);
    }

    if file_name == "earth_fix.dat" {
        return parse_earth_fix_dat(&raw);
    }
    if file_name == "earth_nav.dat" {
        return parse_earth_nav_dat(&raw);
    }
    if file_name == "earth_awy.dat" {
        return parse_earth_awy_dat(&raw, warnings);
    }

    ParsedFileData {
        unsupported_reason: Some(
            "candidate file does not match a supported first-pass parser".to_string(),
        ),
        ..Default::default()
    }
}

fn raw_bytes(path: &Path) -> Vec<u8> {
    fs::read(path).unwrap_or_default()
}

fn parse_bgl_navdata(path: &Path, bytes: &[u8], _warnings: &mut Vec<String>) -> ParsedFileData {
    if bytes.len() < 0x38 {
        return ParsedFileData {
            unsupported_reason: Some("BGL file is too small".to_string()),
            ..Default::default()
        };
    }

    let section_count = read_u32(bytes, 0x14).unwrap_or(0) as usize;
    if section_count == 0 || section_count > 512 {
        return ParsedFileData {
            unsupported_reason: Some("BGL section table is missing or unsupported".to_string()),
            ..Default::default()
        };
    }

    let mut data = ParsedFileData::default();
    let mut seen_waypoints = BTreeSet::new();

    for section_index in 0..section_count {
        let section_offset = 0x38 + section_index * 20;
        let Some(section_type) = read_u32(bytes, section_offset) else {
            continue;
        };
        let subsection_count = read_u32(bytes, section_offset + 8).unwrap_or(0) as usize;
        let subsection_table_offset = read_u32(bytes, section_offset + 12).unwrap_or(0) as usize;
        let subsection_table_size = read_u32(bytes, section_offset + 16).unwrap_or(0) as usize;

        if subsection_count == 0 || subsection_count > 200_000 {
            continue;
        }
        if subsection_table_offset >= bytes.len()
            || subsection_table_offset + subsection_table_size > bytes.len()
            || subsection_table_size < subsection_count.saturating_mul(16)
        {
            continue;
        }

        if section_type == 0x22 {
            parse_bgl_waypoint_section(
                bytes,
                subsection_table_offset,
                subsection_count,
                &mut data,
                &mut seen_waypoints,
            );
        } else if section_type == 0x03 {
            parse_bgl_airport_section(bytes, subsection_table_offset, subsection_count, &mut data);
        }
    }

    data.parsed = !data.waypoints.is_empty()
        || !data.airports.is_empty()
        || !data.runways.is_empty()
        || !data.navaids.is_empty()
        || !data.airways.is_empty()
        || !data.airway_edges.is_empty()
        || !data.procedure_points.is_empty();

    if !data.parsed {
        let file_name = path
            .file_name()
            .map(|value| value.to_string_lossy())
            .unwrap_or_default();
        data.unsupported_reason = Some(format!(
            "{file_name} contains no first-pass supported BGL records"
        ));
    }

    data
}

fn parse_bgl_waypoint_section(
    bytes: &[u8],
    subsection_table_offset: usize,
    subsection_count: usize,
    data: &mut ParsedFileData,
    seen_waypoints: &mut BTreeSet<(String, Option<String>)>,
) {
    for subsection_index in 0..subsection_count {
        let ptr_offset = subsection_table_offset + subsection_index * 16;
        let record_count = read_u32(bytes, ptr_offset + 4).unwrap_or(0) as usize;
        let record_offset = read_u32(bytes, ptr_offset + 8).unwrap_or(0) as usize;
        let record_size = read_u32(bytes, ptr_offset + 12).unwrap_or(0) as usize;
        if record_count == 0
            || record_offset >= bytes.len()
            || record_offset + record_size > bytes.len()
        {
            continue;
        }

        let subsection_end = record_offset + record_size;
        let mut cursor = record_offset;
        let mut safety_count = 0usize;
        while cursor + 0x1c <= subsection_end
            && safety_count < record_count.saturating_mul(8).max(8)
        {
            safety_count += 1;
            let Some(record_type) = read_u16(bytes, cursor) else {
                break;
            };
            let size = read_u32(bytes, cursor + 2).unwrap_or(0) as usize;
            if size < 0x1c || cursor + size > subsection_end {
                break;
            }

            if matches!(record_type, 0x22 | 0x0108) {
                if let Some(waypoint) = parse_bgl_waypoint_record(bytes, cursor, record_type) {
                    if record_type == 0x22 {
                        data.airway_edges.extend(parse_bgl_waypoint_airway_edges(
                            bytes,
                            cursor,
                            size,
                            &waypoint.ident,
                            waypoint.lat,
                            waypoint.lon,
                        ));
                    } else {
                        data.airway_edges
                            .extend(parse_bgl_msfs2024_waypoint_airway_edges(
                                bytes,
                                cursor,
                                size,
                                &waypoint.ident,
                                waypoint.lat,
                                waypoint.lon,
                            ));
                    }
                    let key = (waypoint.ident.clone(), waypoint.region.clone());
                    if seen_waypoints.insert(key) {
                        data.waypoints.push(waypoint);
                    }
                }
            }

            cursor += size;
        }
    }
}

fn parse_bgl_airport_section(
    bytes: &[u8],
    subsection_table_offset: usize,
    subsection_count: usize,
    data: &mut ParsedFileData,
) {
    let mut seen_airports = BTreeSet::new();
    let mut seen_runways = BTreeSet::new();

    for subsection_index in 0..subsection_count {
        let ptr_offset = subsection_table_offset + subsection_index * 16;
        let record_count = read_u32(bytes, ptr_offset + 4).unwrap_or(0) as usize;
        let record_offset = read_u32(bytes, ptr_offset + 8).unwrap_or(0) as usize;
        let record_size = read_u32(bytes, ptr_offset + 12).unwrap_or(0) as usize;
        if record_count == 0
            || record_offset >= bytes.len()
            || record_offset + record_size > bytes.len()
        {
            continue;
        }

        let subsection_end = record_offset + record_size;
        let mut cursor = record_offset;
        let mut safety_count = 0usize;
        while cursor + 0x44 <= subsection_end
            && safety_count < record_count.saturating_mul(8).max(8)
        {
            safety_count += 1;
            let Some(record_type) = read_u16(bytes, cursor) else {
                break;
            };
            let size = read_u32(bytes, cursor + 2).unwrap_or(0) as usize;
            if size < 0x44 || cursor + size > subsection_end {
                break;
            }

            if matches!(record_type, 0x56 | 0x113) {
                if let Some(airport) = parse_bgl_airport_record(bytes, cursor, size) {
                    let airport_icao = airport.icao.clone();
                    if seen_airports.insert(airport_icao.clone()) {
                        data.airports.push(airport);
                    }

                    for runway in parse_bgl_runways_for_airport(bytes, cursor, size, &airport_icao)
                    {
                        let key = (runway.airport_icao.clone(), runway.ident.clone());
                        if seen_runways.insert(key) {
                            data.runways.push(runway);
                        }
                    }

                    let procedure_points = parse_bgl_airport_procedures(
                        bytes,
                        cursor,
                        size,
                        record_type,
                        &airport_icao,
                    );
                    for runway_ident in procedure_points
                        .iter()
                        .filter_map(|point| point.runway_ident.as_ref())
                    {
                        let key = (airport_icao.clone(), runway_ident.clone());
                        if seen_runways.insert(key) {
                            data.runways.push(ParsedRunway {
                                airport_icao: airport_icao.clone(),
                                ident: runway_ident.clone(),
                                lat: None,
                                lon: None,
                                heading: None,
                                length_ft: None,
                            });
                        }
                    }
                    data.procedure_points.extend(procedure_points);
                }
            }

            cursor += size;
        }
    }
}

fn parse_bgl_airport_record(bytes: &[u8], offset: usize, size: usize) -> Option<ParsedAirport> {
    let lon_raw = read_u32(bytes, offset + 12)?;
    let lat_raw = read_u32(bytes, offset + 16)?;
    let lat = decode_bgl_latitude(lat_raw);
    let lon = decode_bgl_longitude(lon_raw);
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return None;
    }

    let record = bytes.get(offset..offset + size)?;
    let ascii = record
        .iter()
        .map(|value| {
            if value.is_ascii_alphanumeric() || matches!(*value, b'.' | b':' | b'_' | b'-' | b' ') {
                *value as char
            } else {
                '.'
            }
        })
        .collect::<String>()
        .to_uppercase();
    let icao = extract_airport_icao_from_ascii(&ascii)?;
    let name = extract_airport_name_from_ascii(&ascii, &icao);

    Some(ParsedAirport {
        icao,
        name,
        lat,
        lon,
    })
}

fn extract_airport_icao_from_ascii(ascii: &str) -> Option<String> {
    for marker in ["AIRPORT", "AIRPORTLR.", "AIRPORTEK."] {
        let mut search_start = 0usize;
        while let Some(relative_idx) = ascii[search_start..].find(marker) {
            let idx = search_start + relative_idx + marker.len();
            let tail = &ascii[idx..ascii.len().min(idx + 32)];
            for part in tail.split('.') {
                let candidate = part.trim();
                if candidate.len() == 4 && candidate.chars().all(|ch| ch.is_ascii_alphanumeric()) {
                    return Some(candidate.to_string());
                }
            }
            search_start = idx;
        }
    }
    None
}

fn extract_airport_name_from_ascii(ascii: &str, icao: &str) -> Option<String> {
    let marker = format!(".{icao}.NAME");
    let marker_idx = ascii.find(&marker)?;
    let after_marker = marker_idx + marker.len();
    let tail = ascii.get(after_marker..ascii.len().min(after_marker + 160))?;
    let words = tail
        .split('.')
        .flat_map(|part| part.split('\0'))
        .map(str::trim)
        .filter(|part| part.len() >= 4)
        .filter(|part| {
            part.chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, ' ' | '-' | '\'' | '&'))
        })
        .find(|part| !part.contains("AIRPORT") && part != &icao)?;
    Some(words.to_string())
}

fn parse_bgl_runways_for_airport(
    bytes: &[u8],
    airport_offset: usize,
    airport_size: usize,
    airport_icao: &str,
) -> Vec<ParsedRunway> {
    let mut runways = Vec::new();
    let end = airport_offset + airport_size;
    let mut cursor = airport_offset
        + if bytes.get(airport_offset..airport_offset + 2) == Some(&0x0113u16.to_le_bytes()) {
            0x5c
        } else {
            0x44
        };
    while cursor + 0x34 <= end {
        let Some(record_type) = read_u16(bytes, cursor) else {
            break;
        };
        let size = read_u32(bytes, cursor + 2).unwrap_or(0) as usize;
        if size < 8 || cursor + size > end {
            cursor += 1;
            continue;
        }

        if record_type == 0xCE {
            if let Some(mut parsed) = parse_bgl_runway_record(bytes, cursor, size, airport_icao) {
                runways.append(&mut parsed);
            }
        }

        cursor += size;
    }

    runways
}

fn parse_bgl_runway_record(
    bytes: &[u8],
    offset: usize,
    size: usize,
    airport_icao: &str,
) -> Option<Vec<ParsedRunway>> {
    if size < 0x34 {
        return None;
    }

    let primary_number = *bytes.get(offset + 8)?;
    let primary_designator = *bytes.get(offset + 9)?;
    let secondary_number = *bytes.get(offset + 10)?;
    let secondary_designator = *bytes.get(offset + 11)?;
    let lon_raw = read_u32(bytes, offset + 20)?;
    let lat_raw = read_u32(bytes, offset + 24)?;
    let lat = decode_bgl_latitude(lat_raw);
    let lon = decode_bgl_longitude(lon_raw);
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return None;
    }

    let length_m = read_f32(bytes, offset + 32)
        .filter(|value| (50.0..=7000.0).contains(value))
        .map(|value| value as f64);
    let heading = read_f32(bytes, offset + 40)
        .filter(|value| (0.0..=360.0).contains(value))
        .map(|value| ((value as f64) * 10.0).round() / 10.0);
    let length_ft = length_m.map(|value| (value * 3.28084).round());

    let mut runways = Vec::new();
    if let Some(ident) = format_runway_ident(primary_number, primary_designator) {
        runways.push(ParsedRunway {
            airport_icao: airport_icao.to_string(),
            ident,
            lat: Some(lat),
            lon: Some(lon),
            heading,
            length_ft,
        });
    }
    if let Some(ident) = format_runway_ident(secondary_number, secondary_designator) {
        let reciprocal_heading = heading.map(|value| {
            let mut reciprocal = value + 180.0;
            if reciprocal >= 360.0 {
                reciprocal -= 360.0;
            }
            (reciprocal * 10.0).round() / 10.0
        });
        runways.push(ParsedRunway {
            airport_icao: airport_icao.to_string(),
            ident,
            lat: Some(lat),
            lon: Some(lon),
            heading: reciprocal_heading,
            length_ft,
        });
    }

    if runways.is_empty() {
        None
    } else {
        Some(runways)
    }
}

fn format_runway_ident(number: u8, designator: u8) -> Option<String> {
    if !(1..=36).contains(&number) {
        return None;
    }

    let suffix = match designator {
        0 => "",
        1 => "L",
        2 => "R",
        3 => "C",
        4 => "W",
        _ => "",
    };
    Some(format!("{number:02}{suffix}"))
}

fn parse_bgl_waypoint_record(
    bytes: &[u8],
    offset: usize,
    record_type: u16,
) -> Option<ParsedWaypoint> {
    let lon_raw = read_u32(bytes, offset + 8)?;
    let lat_raw = read_u32(bytes, offset + 12)?;
    let (ident, region_raw) = if record_type == 0x0108 {
        // MSFS 2024 widened waypoint identifiers to an eight-character,
        // 64-bit base-38 value and shifted it by six bits.
        (
            decode_bgl_icao_long(read_u64(bytes, offset + 20)?)?,
            read_u32(bytes, offset + 28).unwrap_or(0),
        )
    } else {
        (
            decode_bgl_icao(read_u32(bytes, offset + 20)? >> 5)?,
            read_u32(bytes, offset + 24).unwrap_or(0),
        )
    };
    if ident.len() < 2 || ident.len() > 8 {
        return None;
    }

    let region_code = region_raw & 0x7ff;
    let region = decode_bgl_icao(region_code).filter(|value| !value.is_empty());
    let lat = decode_bgl_latitude(lat_raw);
    let lon = decode_bgl_longitude(lon_raw);
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return None;
    }

    Some(ParsedWaypoint {
        ident,
        region,
        lat,
        lon,
        kind: "WAYPOINT".to_string(),
    })
}

fn parse_bgl_waypoint_airway_edges(
    bytes: &[u8],
    record_offset: usize,
    record_size: usize,
    current_ident: &str,
    current_lat: f64,
    current_lon: f64,
) -> Vec<ParsedAirwayEdge> {
    let mut edges = Vec::new();
    let mut cursor = record_offset + 0x1c;
    let end = record_offset + record_size;

    while cursor + 0x21 <= end {
        let airway_kind = bytes.get(cursor).copied().unwrap_or(0);
        let Some(name) = read_fixed_ascii(bytes, cursor + 1, 8) else {
            break;
        };

        if !looks_like_airway_name(&name) || !matches!(airway_kind, 1..=8) {
            cursor += 1;
            continue;
        }

        let mut advanced = false;
        for candidate_offset in [cursor + 9, cursor + 21] {
            if let Some(encoded) = read_u32(bytes, candidate_offset) {
                if let Some(neighbor) = decode_bgl_icao(encoded >> 5) {
                    if looks_like_fix_ident(&neighbor) && neighbor != current_ident {
                        edges.push(ParsedAirwayEdge {
                            name: name.clone(),
                            from_ident: current_ident.to_string(),
                            to_ident: neighbor,
                            from_lat: current_lat,
                            from_lon: current_lon,
                        });
                    }
                }
            }
        }

        for step in [0x21usize, 0x20usize, 0x24usize, 0x1cusize] {
            if cursor + step >= end {
                continue;
            }
            let next_kind = bytes[cursor + step];
            let next_name = read_fixed_ascii(bytes, cursor + step + 1, 8);
            if next_name.as_deref().is_some_and(looks_like_airway_name)
                && matches!(next_kind, 1..=8)
            {
                cursor += step;
                advanced = true;
                break;
            }
        }

        if !advanced {
            break;
        }
    }

    dedupe_airway_edges(edges)
}

fn parse_bgl_msfs2024_waypoint_airway_edges(
    bytes: &[u8],
    record_offset: usize,
    record_size: usize,
    current_ident: &str,
    current_lat: f64,
    current_lon: f64,
) -> Vec<ParsedAirwayEdge> {
    let airway_count = bytes.get(record_offset + 7).copied().unwrap_or(0) as usize;
    let end = record_offset.saturating_add(record_size).min(bytes.len());
    let mut cursor = record_offset + 36;
    let mut edges = Vec::new();

    for _ in 0..airway_count {
        // MSFS 2024: kind byte, 8-byte name, then next and previous
        // waypoint structures of 20 bytes each.
        if cursor + 49 > end {
            break;
        }
        let airway_kind = bytes[cursor];
        let Some(name) = read_fixed_ascii(bytes, cursor + 1, 8) else {
            break;
        };
        if matches!(airway_kind, 1..=3) && looks_like_airway_name(&name) {
            for neighbor_offset in [cursor + 9, cursor + 29] {
                if let Some(neighbor) = read_u64(bytes, neighbor_offset)
                    .and_then(decode_bgl_icao_long)
                    .filter(|ident| looks_like_fix_ident(ident) && ident != current_ident)
                {
                    edges.push(ParsedAirwayEdge {
                        name: name.clone(),
                        from_ident: current_ident.to_string(),
                        to_ident: neighbor,
                        from_lat: current_lat,
                        from_lon: current_lon,
                    });
                }
            }
        }
        cursor += 49;
    }

    dedupe_airway_edges(edges)
}

fn dedupe_airway_edges(edges: Vec<ParsedAirwayEdge>) -> Vec<ParsedAirwayEdge> {
    let mut seen = BTreeSet::new();
    let mut deduped = Vec::new();
    for edge in edges {
        let key = (
            edge.name.clone(),
            edge.from_ident.clone(),
            edge.to_ident.clone(),
        );
        if seen.insert(key) {
            deduped.push(edge);
        }
    }
    deduped
}

#[derive(Debug, Clone)]
struct BglProcedureBranch {
    name: Option<String>,
    runway: Option<String>,
    route_kind: String,
    fixes: Vec<String>,
}

fn parse_bgl_airport_procedures(
    bytes: &[u8],
    airport_offset: usize,
    airport_size: usize,
    airport_record_type: u16,
    airport_icao: &str,
) -> Vec<ParsedProcedurePoint> {
    let end = airport_offset.saturating_add(airport_size).min(bytes.len());
    let mut cursor = airport_offset
        + if airport_record_type == 0x0113 {
            0x5c
        } else {
            0x44
        };
    let mut points = Vec::new();

    while cursor + 6 <= end {
        let Some(record_type) = read_u16(bytes, cursor) else {
            break;
        };
        let size = read_u32(bytes, cursor + 2).unwrap_or(0) as usize;
        if size < 6 || cursor + size > end {
            break;
        }
        match record_type {
            0x0042 | 0x0048 => points.extend(parse_bgl_msfs2024_sid_star(
                bytes,
                cursor,
                size,
                airport_icao,
                record_type,
            )),
            0x0111 => points.extend(parse_bgl_msfs2024_approach(
                bytes,
                cursor,
                size,
                airport_icao,
            )),
            _ => {}
        }
        cursor += size;
    }

    dedupe_procedure_points(points)
}

fn parse_bgl_msfs2024_sid_star(
    bytes: &[u8],
    offset: usize,
    size: usize,
    airport_icao: &str,
    record_type: u16,
) -> Vec<ParsedProcedurePoint> {
    if size < 20 {
        return Vec::new();
    }
    let procedure_type = if record_type == 0x0042 { "SID" } else { "STAR" };
    let Some(name) =
        read_fixed_ascii(bytes, offset + 12, 8).filter(|value| looks_like_procedure_name(value))
    else {
        return Vec::new();
    };
    let end = offset.saturating_add(size).min(bytes.len());
    let mut cursor = offset + 20;
    let mut common = Vec::new();
    let mut runways = Vec::new();
    let mut transitions = Vec::new();

    while cursor + 6 <= end {
        let child_type = read_u16(bytes, cursor).unwrap_or(0);
        let child_size = read_u32(bytes, cursor + 2).unwrap_or(0) as usize;
        if child_size < 6 || cursor + child_size > end {
            break;
        }
        match child_type {
            0x010e => common = parse_bgl_msfs2024_leg_container(bytes, cursor, child_size),
            0x0116 | 0x0046 => {
                let header_size = if child_type == 0x0116 { 24 } else { 12 };
                let runway_number = bytes.get(cursor + 7).copied().unwrap_or(0);
                let designator = bytes.get(cursor + 8).copied().unwrap_or(0) & 0x7;
                let runway = format_runway_ident(runway_number, designator);
                let fixes = parse_nested_msfs2024_leg_container(
                    bytes,
                    cursor + header_size,
                    cursor + child_size,
                );
                if runway.is_some() || !fixes.is_empty() {
                    runways.push(BglProcedureBranch {
                        name: None,
                        runway,
                        route_kind: "RUNWAY".to_string(),
                        fixes,
                    });
                }
            }
            0x004a => {
                let fixes =
                    parse_nested_msfs2024_leg_container(bytes, cursor + 16, cursor + child_size);
                let stored_name = read_fixed_ascii(bytes, cursor + 8, 8)
                    .filter(|value| looks_like_fix_ident(value));
                let transition_name = stored_name.or_else(|| {
                    if procedure_type == "SID" {
                        fixes.last().cloned()
                    } else {
                        fixes.first().cloned()
                    }
                });
                if transition_name.is_some() || !fixes.is_empty() {
                    transitions.push(BglProcedureBranch {
                        name: transition_name,
                        runway: None,
                        route_kind: "ENROUTE".to_string(),
                        fixes,
                    });
                }
            }
            _ => {}
        }
        cursor += child_size;
    }

    if runways.is_empty() {
        runways.push(BglProcedureBranch {
            name: None,
            runway: None,
            route_kind: "COMMON".to_string(),
            fixes: Vec::new(),
        });
    }
    if transitions.is_empty() {
        transitions.push(BglProcedureBranch {
            name: None,
            runway: None,
            route_kind: "COMMON".to_string(),
            fixes: Vec::new(),
        });
    }

    let mut points = Vec::new();
    for (runway_index, runway) in runways.iter().enumerate() {
        for (transition_index, transition) in transitions.iter().enumerate() {
            let mut fixes = Vec::new();
            if procedure_type == "SID" {
                fixes.extend(runway.fixes.clone());
                fixes.extend(common.clone());
                fixes.extend(transition.fixes.clone());
            } else {
                fixes.extend(transition.fixes.clone());
                fixes.extend(common.clone());
                fixes.extend(runway.fixes.clone());
            }
            fixes.dedup();
            let variant_key = format!("R{runway_index:03}-T{transition_index:03}");
            let effective_transition_name = transition.name.clone().or_else(|| {
                if procedure_type == "SID" {
                    fixes.last().cloned()
                } else {
                    fixes.first().cloned()
                }
            });
            points.extend(procedure_points_from_fixes(
                airport_icao,
                &name,
                procedure_type,
                &variant_key,
                effective_transition_name,
                runway.runway.clone(),
                if runway.runway.is_some() {
                    runway.route_kind.clone()
                } else {
                    transition.route_kind.clone()
                },
                fixes,
            ));
        }
    }
    points
}

fn parse_bgl_msfs2024_approach(
    bytes: &[u8],
    offset: usize,
    size: usize,
    airport_icao: &str,
) -> Vec<ParsedProcedurePoint> {
    if size < 44 {
        return Vec::new();
    }
    let suffix = bytes.get(offset + 6).copied().unwrap_or(0) as char;
    let runway_number = bytes.get(offset + 7).copied().unwrap_or(0);
    let type_flags = bytes.get(offset + 8).copied().unwrap_or(0);
    let approach_kind = match type_flags & 0x0f {
        1 => "GPS",
        2 => "VOR",
        3 => "NDB",
        4 => "ILS",
        5 => "LOC",
        6 => "SDF",
        7 => "LDA",
        8 => "VORDME",
        9 => "NDBDME",
        10 => "RNAV",
        11 => "LOCB",
        _ => "APP",
    };
    let runway = format_runway_ident(runway_number, (type_flags >> 4) & 0x7);
    let mut name = format!("{approach_kind}{}", runway.as_deref().unwrap_or(""));
    if suffix.is_ascii_alphanumeric() && suffix != '0' && !suffix.is_whitespace() {
        name.push(suffix);
    }

    let end = offset.saturating_add(size).min(bytes.len());
    let mut cursor = offset + 44;
    let mut main_fixes = Vec::new();
    let mut transitions = Vec::new();
    while cursor + 6 <= end {
        let child_type = read_u16(bytes, cursor).unwrap_or(0);
        let child_size = read_u32(bytes, cursor + 2).unwrap_or(0) as usize;
        if child_size < 6 || cursor + child_size > end {
            break;
        }
        match child_type {
            0x010a => main_fixes = parse_bgl_msfs2024_leg_container(bytes, cursor, child_size),
            0x0110 => {
                let transition_name = read_u64(bytes, cursor + 8)
                    .and_then(decode_bgl_icao_long)
                    .filter(|value| looks_like_fix_ident(value));
                let fixes =
                    parse_nested_msfs2024_leg_container(bytes, cursor + 36, cursor + child_size);
                if transition_name.is_some() || !fixes.is_empty() {
                    transitions.push((transition_name, fixes));
                }
            }
            _ => {}
        }
        cursor += child_size;
    }

    let mut points = procedure_points_from_fixes(
        airport_icao,
        &name,
        "APPROACH",
        "MAIN",
        None,
        runway.clone(),
        "APPROACH".to_string(),
        main_fixes.clone(),
    );
    for (index, (transition_name, mut fixes)) in transitions.into_iter().enumerate() {
        fixes.extend(main_fixes.clone());
        fixes.dedup();
        points.extend(procedure_points_from_fixes(
            airport_icao,
            &name,
            "APPROACH",
            &format!("VIA{index:03}"),
            transition_name,
            runway.clone(),
            "VIA".to_string(),
            fixes,
        ));
    }
    points
}

fn parse_nested_msfs2024_leg_container(bytes: &[u8], offset: usize, end: usize) -> Vec<String> {
    if offset + 6 > end {
        return Vec::new();
    }
    let size = read_u32(bytes, offset + 2).unwrap_or(0) as usize;
    if size < 8 || offset + size > end {
        return Vec::new();
    }
    parse_bgl_msfs2024_leg_container(bytes, offset, size)
}

fn parse_bgl_msfs2024_leg_container(bytes: &[u8], offset: usize, size: usize) -> Vec<String> {
    let count = read_u16(bytes, offset + 6).unwrap_or(0) as usize;
    let end = offset.saturating_add(size).min(bytes.len());
    let mut cursor = offset + 8;
    let mut fixes = Vec::new();
    for _ in 0..count {
        if cursor + 96 > end {
            break;
        }
        if let Some(fix) = read_u64(bytes, cursor + 4)
            .and_then(decode_bgl_icao_long)
            .filter(|value| looks_like_fix_ident(value))
        {
            fixes.push(fix);
        }
        cursor += 96;
    }
    fixes
}

#[allow(clippy::too_many_arguments)]
fn procedure_points_from_fixes(
    airport_icao: &str,
    name: &str,
    procedure_type: &str,
    variant_key: &str,
    transition_name: Option<String>,
    runway_ident: Option<String>,
    route_kind: String,
    fixes: Vec<String>,
) -> Vec<ParsedProcedurePoint> {
    fixes
        .into_iter()
        .enumerate()
        .map(|(sequence, fix_ident)| ParsedProcedurePoint {
            airport_icao: Some(airport_icao.to_string()),
            name: name.to_string(),
            procedure_type: procedure_type.to_string(),
            variant_key: variant_key.to_string(),
            transition_name: transition_name.clone(),
            runway_ident: runway_ident.clone(),
            route_kind: route_kind.clone(),
            sequence: sequence as i64,
            fix_ident,
        })
        .collect()
}

fn parse_bgl_procedures(bytes: &[u8]) -> Vec<ParsedProcedurePoint> {
    parse_bgl_procedures_in_range(bytes, 0, bytes.len(), None)
}

fn parse_bgl_procedures_for_airport(
    bytes: &[u8],
    airport_offset: usize,
    airport_size: usize,
    airport_icao: &str,
) -> Vec<ParsedProcedurePoint> {
    let start = airport_offset.saturating_add(0x44);
    let end = airport_offset.saturating_add(airport_size).min(bytes.len());
    parse_bgl_procedures_in_range(bytes, start, end, Some(airport_icao))
}

fn parse_bgl_procedures_in_range(
    bytes: &[u8],
    range_start: usize,
    range_end: usize,
    airport_icao: Option<&str>,
) -> Vec<ParsedProcedurePoint> {
    let mut points = Vec::new();
    let mut cursor = range_start.min(bytes.len());
    let range_end = range_end.min(bytes.len());

    while cursor + 32 <= range_end {
        let Some(record_type) = read_u16(bytes, cursor) else {
            break;
        };
        let procedure_type = match bgl_procedure_type_for_record(record_type) {
            Some(value) => value,
            None => {
                cursor += 1;
                continue;
            }
        };
        if procedure_type == "APPROACH" && airport_icao.is_none() {
            cursor += 1;
            continue;
        }

        let size = read_u32(bytes, cursor + 2).unwrap_or(0) as usize;
        if !(32..=32_000).contains(&size) || cursor + size > range_end {
            cursor += 1;
            continue;
        }

        let record_name = if procedure_type == "APPROACH" {
            read_bgl_approach_record_name(bytes, cursor, size, &[])
        } else {
            read_fixed_ascii(bytes, cursor + 12, 8).filter(|name| looks_like_procedure_name(name))
        };
        if record_name.is_none() && procedure_type != "APPROACH" {
            cursor += 1;
            continue;
        }

        let approach_final_fixes = if procedure_type == "APPROACH" {
            extract_bgl_approach_final_fixes(bytes, cursor, size)
        } else {
            Vec::new()
        };
        let mut sub_cursor = cursor + if record_type == 0xfa { 36 } else { 20 };
        let end = cursor + size;
        let mut variant_index = 0i64;
        while sub_cursor + 12 <= end {
            let sub_type = read_u16(bytes, sub_cursor).unwrap_or(0);
            let sub_size = read_u32(bytes, sub_cursor + 2).unwrap_or(0) as usize;
            if sub_size < 12 || sub_cursor + sub_size > end {
                break;
            }

            let mut leg_fixes = if procedure_type == "APPROACH" {
                extract_bgl_approach_leg_fixes(bytes, sub_cursor, sub_size, sub_type, airport_icao)
            } else if matches!(sub_type, 0xf8 | 0x46) {
                extract_bgl_procedure_leg_fixes(bytes, sub_cursor, sub_size, sub_type)
            } else {
                Vec::new()
            };
            if procedure_type == "APPROACH" && sub_type == 0x49 && !approach_final_fixes.is_empty()
            {
                append_continuation_fixes(&mut leg_fixes, &approach_final_fixes);
            }

            leg_fixes = dedupe_consecutive_strings(leg_fixes);
            if !leg_fixes.is_empty() {
                let variant_key = format!("V{variant_index:03}");
                let runway_ident = if procedure_type == "APPROACH" {
                    infer_approach_runway_ident(bytes, cursor, size, &leg_fixes)
                } else {
                    None
                };
                let name = if procedure_type == "APPROACH" {
                    read_bgl_approach_record_name(bytes, cursor, size, &leg_fixes)
                        .or_else(|| {
                            runway_ident
                                .as_ref()
                                .map(|runway| format!("APP RWY {runway}"))
                        })
                        .unwrap_or_else(|| format!("APP{:05X}", cursor % 0x100000))
                } else {
                    record_name.clone().unwrap_or_else(|| "UNKNOWN".to_string())
                };
                let transition_name = infer_procedure_transition_name(procedure_type, &leg_fixes);
                let route_kind = infer_procedure_route_kind(procedure_type, &leg_fixes);
                for (sequence, fix_ident) in leg_fixes.into_iter().enumerate() {
                    points.push(ParsedProcedurePoint {
                        airport_icao: airport_icao.map(|value| value.to_string()),
                        name: name.clone(),
                        procedure_type: procedure_type.to_string(),
                        variant_key: variant_key.clone(),
                        transition_name: transition_name.clone(),
                        runway_ident: runway_ident.clone(),
                        route_kind: route_kind.clone(),
                        sequence: sequence as i64,
                        fix_ident,
                    });
                }
                variant_index += 1;
            }

            sub_cursor += sub_size;
        }
        if procedure_type == "APPROACH" && variant_index == 0 && !approach_final_fixes.is_empty() {
            let leg_fixes = dedupe_consecutive_strings(approach_final_fixes);
            let variant_key = format!("V{variant_index:03}");
            let runway_ident = infer_approach_runway_ident(bytes, cursor, size, &leg_fixes);
            let name = read_bgl_approach_record_name(bytes, cursor, size, &leg_fixes)
                .or_else(|| {
                    runway_ident
                        .as_ref()
                        .map(|runway| format!("APP RWY {runway}"))
                })
                .unwrap_or_else(|| format!("APP{:05X}", cursor % 0x100000));
            let transition_name = infer_procedure_transition_name(procedure_type, &leg_fixes);
            let route_kind = infer_procedure_route_kind(procedure_type, &leg_fixes);
            for (sequence, fix_ident) in leg_fixes.into_iter().enumerate() {
                points.push(ParsedProcedurePoint {
                    airport_icao: airport_icao.map(|value| value.to_string()),
                    name: name.clone(),
                    procedure_type: procedure_type.to_string(),
                    variant_key: variant_key.clone(),
                    transition_name: transition_name.clone(),
                    runway_ident: runway_ident.clone(),
                    route_kind: route_kind.clone(),
                    sequence: sequence as i64,
                    fix_ident,
                });
            }
        }

        cursor += 1;
    }

    dedupe_procedure_points(points)
}

fn bgl_procedure_type_for_record(record_type: u16) -> Option<&'static str> {
    match record_type {
        0x42 => Some("SID"),
        0x48 => Some("STAR"),
        // FS BGL approach records live inside airport records. We only accept these when the
        // parser is already scoped to an airport, which keeps the heuristic leg decoding tight.
        0xfa => Some("APPROACH"),
        _ => None,
    }
}

fn extract_bgl_procedure_leg_fixes(
    bytes: &[u8],
    sub_cursor: usize,
    sub_size: usize,
    sub_type: u16,
) -> Vec<String> {
    let leg_start = sub_cursor + if sub_type == 0x46 { 24 } else { 12 };
    let sub_end = sub_cursor + sub_size;
    let mut leg_cursor = leg_start;
    let mut leg_fixes = Vec::new();
    while leg_cursor + 4 <= sub_end {
        if let Some(fix_ident) = read_bgl_encoded_fix_ident(bytes, leg_cursor) {
            leg_fixes.push(fix_ident);
        }
        leg_cursor += 72;
    }
    leg_fixes
}

fn extract_bgl_approach_leg_fixes(
    bytes: &[u8],
    sub_cursor: usize,
    sub_size: usize,
    sub_type: u16,
    airport_icao: Option<&str>,
) -> Vec<String> {
    if sub_type == 0x49 {
        return extract_bgl_approach_transition_fixes(bytes, sub_cursor, sub_size);
    }

    if matches!(sub_type, 0xf8 | 0x46) {
        return extract_bgl_procedure_leg_fixes(bytes, sub_cursor, sub_size, sub_type);
    }

    // Approach records use smaller leg subrecords than SID/STAR variants in some BGLs.
    // Parse only plausible approach child records, and only within an airport-scoped record.
    if airport_icao.is_none() || !matches!(sub_type, 0x2a | 0x2b | 0x2c | 0x2d | 0x2e | 0x30) {
        return Vec::new();
    }

    let sub_end = sub_cursor + sub_size;
    let mut fixes = Vec::new();
    for offset in (sub_cursor + 8..sub_end.saturating_sub(3)).step_by(4) {
        if let Some(fix_ident) = read_bgl_encoded_fix_ident(bytes, offset) {
            if airport_icao.is_some_and(|icao| fix_ident == icao) {
                continue;
            }
            fixes.push(fix_ident);
        }
    }
    dedupe_consecutive_strings(fixes)
}

fn extract_bgl_approach_transition_fixes(
    bytes: &[u8],
    sub_cursor: usize,
    sub_size: usize,
) -> Vec<String> {
    let sub_end = sub_cursor + sub_size;
    let mut fixes = Vec::new();
    let mut leg_cursor = sub_cursor + 40;
    while leg_cursor + 4 <= sub_end {
        if let Some(fix_ident) = read_bgl_encoded_fix_ident(bytes, leg_cursor) {
            fixes.push(fix_ident);
        }
        leg_cursor += 72;
    }
    dedupe_consecutive_strings(fixes)
}

fn extract_bgl_approach_final_fixes(bytes: &[u8], cursor: usize, size: usize) -> Vec<String> {
    let end = cursor + size;
    let mut sub_cursor = cursor + 36;
    let mut fixes = Vec::new();
    while sub_cursor + 12 <= end {
        let sub_type = read_u16(bytes, sub_cursor).unwrap_or(0);
        let sub_size = read_u32(bytes, sub_cursor + 2).unwrap_or(0) as usize;
        if sub_size < 12 || sub_cursor + sub_size > end {
            break;
        }
        if sub_type == 0xf4 {
            let sub_end = sub_cursor + sub_size;
            let mut leg_cursor = sub_cursor + 12;
            while leg_cursor + 4 <= sub_end {
                if let Some(fix_ident) = read_bgl_encoded_fix_ident(bytes, leg_cursor) {
                    fixes.push(fix_ident);
                }
                leg_cursor += 72;
            }
        }
        sub_cursor += sub_size;
    }
    dedupe_consecutive_strings(fixes)
}

fn append_continuation_fixes(base: &mut Vec<String>, continuation: &[String]) {
    if base.is_empty() {
        base.extend_from_slice(continuation);
        return;
    }
    if continuation.is_empty() {
        return;
    }

    let max_overlap = base.len().min(continuation.len());
    let overlap = (1..=max_overlap)
        .rev()
        .find(|count| base[base.len() - count..] == continuation[..*count])
        .unwrap_or(0);
    base.extend_from_slice(&continuation[overlap..]);
}

fn read_bgl_encoded_fix_ident(bytes: &[u8], offset: usize) -> Option<String> {
    let encoded = read_u32(bytes, offset)?;
    let fix_ident = decode_bgl_icao(encoded >> 5)?;
    if looks_like_fix_ident(&fix_ident) && fix_ident.chars().any(|ch| ch.is_ascii_alphabetic()) {
        Some(fix_ident)
    } else {
        None
    }
}

fn read_bgl_approach_record_name(
    bytes: &[u8],
    cursor: usize,
    size: usize,
    fixes: &[String],
) -> Option<String> {
    if let Some(name) = infer_bgl_approach_record_name(bytes, cursor, size, fixes) {
        return Some(name);
    }

    let scan_end = (cursor + size).min(cursor + 96).min(bytes.len());
    let mut candidates = Vec::new();
    for offset in cursor + 6..scan_end {
        for len in 3..=8 {
            if offset + len > scan_end {
                continue;
            }
            if let Some(value) = read_fixed_ascii(bytes, offset, len) {
                if looks_like_approach_procedure_name(&value) {
                    candidates.push(value);
                }
            }
        }
    }
    candidates.sort_by_key(|value| approach_name_sort_key(value));
    candidates.dedup();
    if let Some(candidate) = candidates.into_iter().next() {
        return Some(candidate);
    }

    let runway = infer_approach_runway_ident(bytes, cursor, size, fixes)?;
    Some(format!("APP RWY {runway}"))
}

fn infer_bgl_approach_record_name(
    bytes: &[u8],
    cursor: usize,
    size: usize,
    fixes: &[String],
) -> Option<String> {
    let runway = infer_approach_runway_ident(bytes, cursor, size, fixes)?;
    let approach_type = infer_bgl_approach_type(bytes.get(cursor + 10).copied());
    let suffix = read_u16(bytes, cursor + 6)
        .and_then(|value| char::from_u32((value & 0xff) as u32))
        .filter(|ch| ch.is_ascii_alphabetic())
        .map(|ch| ch.to_ascii_uppercase());

    let mut name = approach_type.to_string();
    if let Some(suffix) = suffix {
        name.push(' ');
        name.push(suffix);
    }
    name.push_str(" RWY ");
    name.push_str(&runway);
    Some(name)
}

fn infer_bgl_approach_type(type_byte: Option<u8>) -> &'static str {
    match type_byte {
        Some(4) => "VOR",
        Some(5) => "NDB",
        Some(6) => "RNAV",
        Some(7) => "RNP",
        _ => "ILS",
    }
}

fn looks_like_approach_procedure_name(value: &str) -> bool {
    let value = value.trim().trim_matches('\0');
    if !looks_like_procedure_name(value) {
        return false;
    }
    let upper = value.to_uppercase();
    let known_prefix = [
        "ILS", "RNAV", "RNP", "LOC", "VOR", "NDB", "GLS", "LDA", "SDF", "GPS", "TAC",
    ]
    .iter()
    .any(|prefix| upper.starts_with(prefix));
    known_prefix || extract_runway_ident_from_text(&upper).is_some()
}

fn approach_name_sort_key(value: &str) -> (usize, usize, usize) {
    let upper = value.to_uppercase();
    let type_score = if upper.starts_with("ILS") {
        0
    } else if upper.starts_with("RNAV") || upper.starts_with("RNP") {
        1
    } else if upper.starts_with("LOC") || upper.starts_with("GLS") {
        2
    } else if extract_runway_ident_from_text(&upper).is_some() {
        3
    } else {
        4
    };
    let runway_score = usize::from(extract_runway_ident_from_text(&upper).is_none());
    (type_score, runway_score, usize::MAX - upper.len())
}

fn infer_approach_runway_ident(
    bytes: &[u8],
    cursor: usize,
    size: usize,
    fixes: &[String],
) -> Option<String> {
    if let Some(runway) = infer_approach_runway_ident_from_header(bytes, cursor) {
        return Some(runway);
    }

    if let Some(runway) = infer_approach_runway_ident_from_child_records(bytes, cursor, size) {
        return Some(runway);
    }

    for fix in fixes.iter().rev() {
        if let Some(runway) = extract_runway_ident_from_text(fix) {
            return Some(runway);
        }
    }

    let scan_end = (cursor + size).min(cursor + 96).min(bytes.len());
    for offset in cursor + 6..scan_end {
        for len in 2..=8 {
            if offset + len > scan_end {
                continue;
            }
            if let Some(value) = read_fixed_ascii(bytes, offset, len) {
                if let Some(runway) = extract_runway_ident_from_text(&value) {
                    return Some(runway);
                }
            }
        }
    }
    None
}

fn infer_approach_runway_ident_from_header(bytes: &[u8], cursor: usize) -> Option<String> {
    let runway_number = bytes.get(cursor + 7).copied()?;
    if !(1..=36).contains(&runway_number) {
        return None;
    }
    let designator = match bytes.get(cursor + 8).copied().unwrap_or_default() & 0xf0 {
        0x10 => Some('L'),
        0x20 => Some('R'),
        0x30 => Some('C'),
        _ => None,
    };
    Some(match designator {
        Some(designator) => format!("{runway_number:02}{designator}"),
        None => format!("{runway_number:02}"),
    })
}

fn infer_approach_runway_ident_from_child_records(
    bytes: &[u8],
    cursor: usize,
    size: usize,
) -> Option<String> {
    let end = cursor + size;
    let mut sub_cursor = cursor + 36;
    while sub_cursor + 12 <= end {
        let sub_type = read_u16(bytes, sub_cursor).unwrap_or(0);
        let sub_size = read_u32(bytes, sub_cursor + 2).unwrap_or(0) as usize;
        if sub_size < 12 || sub_cursor + sub_size > end {
            break;
        }
        if sub_type == 0xf4 {
            for rel in [84usize, 12, 156, 228] {
                if let Some(ident) = read_bgl_encoded_fix_ident(bytes, sub_cursor + rel) {
                    if let Some(runway) = extract_runway_ident_from_text(&ident) {
                        return Some(runway);
                    }
                }
            }
        }
        sub_cursor += sub_size;
    }
    None
}

fn extract_runway_ident_from_text(value: &str) -> Option<String> {
    let upper = value.trim().trim_matches('\0').to_uppercase();
    if let Some(runway) = upper
        .strip_prefix("RWY")
        .or_else(|| upper.strip_prefix("RW"))
        .or_else(|| upper.strip_prefix("R"))
    {
        return normalize_runway_ident_candidate(runway);
    }
    for prefix in ["CI", "FI", "FD", "CF"] {
        if let Some(runway) = upper.strip_prefix(prefix) {
            if let Some(ident) = normalize_runway_ident_candidate(runway) {
                return Some(ident);
            }
        }
    }
    if upper.len() <= 3 {
        return normalize_runway_ident_candidate(&upper);
    }
    None
}

fn normalize_runway_ident_candidate(value: &str) -> Option<String> {
    let mut chars = value.chars();
    let first = chars.next()?;
    let second = chars.next()?;
    if !first.is_ascii_digit() || !second.is_ascii_digit() {
        return None;
    }
    let runway_number = format!("{first}{second}");
    let number = runway_number.parse::<u8>().ok()?;
    if !(1..=36).contains(&number) {
        return None;
    }
    let designator = chars
        .next()
        .filter(|ch| matches!(ch, 'L' | 'R' | 'C' | 'W' | 'A' | 'B'));
    Some(match designator {
        Some(ch) => format!("{runway_number}{ch}"),
        None => runway_number,
    })
}

fn dedupe_procedure_points(points: Vec<ParsedProcedurePoint>) -> Vec<ParsedProcedurePoint> {
    let mut grouped: BTreeMap<(Option<String>, String, String, String), Vec<ParsedProcedurePoint>> =
        BTreeMap::new();
    for point in points {
        grouped
            .entry((
                point.airport_icao.clone(),
                point.name.clone(),
                point.procedure_type.clone(),
                point.variant_key.clone(),
            ))
            .or_default()
            .push(point);
    }

    let mut compacted = Vec::new();
    let mut seen_variant_signatures = BTreeSet::new();
    for ((airport_icao, procedure_name, procedure_type, _variant_key), mut group) in grouped {
        group = trim_repeated_procedure_block(group);
        let sequence_signature = group
            .iter()
            .map(|point| point.fix_ident.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        let first = match group.first() {
            Some(value) => value,
            None => continue,
        };
        let signature = format!(
            "{}:{}:{}:{}:{}:{}:{}",
            airport_icao.as_deref().unwrap_or(""),
            procedure_name,
            procedure_type,
            first.transition_name.as_deref().unwrap_or(""),
            first.runway_ident.as_deref().unwrap_or(""),
            first.route_kind,
            sequence_signature
        );
        if !seen_variant_signatures.insert(signature) {
            continue;
        }
        compacted.extend(group);
    }

    let mut deduped = Vec::new();
    let mut seen = BTreeSet::new();
    for point in compacted {
        let key = (
            point.name.clone(),
            point.procedure_type.clone(),
            point.variant_key.clone(),
            point.sequence,
            point.fix_ident.clone(),
        );
        if seen.insert(key) {
            deduped.push(point);
        }
    }
    deduped
}

fn dedupe_consecutive_strings(values: Vec<String>) -> Vec<String> {
    let mut deduped = Vec::new();
    for value in values {
        if deduped.last().map(|last| last == &value).unwrap_or(false) {
            continue;
        }
        deduped.push(value);
    }
    deduped
}

fn infer_procedure_transition_name(procedure_type: &str, fixes: &[String]) -> Option<String> {
    if fixes.is_empty() {
        return None;
    }
    if procedure_type == "SID" {
        fixes.last().cloned()
    } else if procedure_type == "STAR" || procedure_type == "APPROACH" {
        fixes.first().cloned()
    } else {
        None
    }
}

fn infer_procedure_route_kind(procedure_type: &str, fixes: &[String]) -> String {
    if fixes
        .first()
        .is_some_and(|fix| looks_like_runway_transition_fix(fix))
        || fixes
            .last()
            .is_some_and(|fix| looks_like_runway_transition_fix(fix))
    {
        "RUNWAY".to_string()
    } else if procedure_type == "APPROACH" {
        "APPROACH".to_string()
    } else if procedure_type == "SID" || procedure_type == "STAR" {
        "TRANSITION".to_string()
    } else {
        "UNKNOWN".to_string()
    }
}

fn looks_like_runway_transition_fix(value: &str) -> bool {
    let value = value.trim();
    value.len() >= 4
        && value.chars().any(|ch| ch.is_ascii_digit())
        && value.chars().all(|ch| ch.is_ascii_alphanumeric())
}

fn trim_repeated_procedure_block(points: Vec<ParsedProcedurePoint>) -> Vec<ParsedProcedurePoint> {
    let len = points.len();
    if len < 4 || len % 2 != 0 {
        return points;
    }

    let half = len / 2;
    let repeated = (0..half).all(|idx| {
        points[idx].fix_ident == points[idx + half].fix_ident
            && points[idx].procedure_type == points[idx + half].procedure_type
            && points[idx].name == points[idx + half].name
    });

    if repeated {
        points.into_iter().take(half).collect()
    } else {
        points
    }
}

fn read_fixed_ascii(bytes: &[u8], offset: usize, len: usize) -> Option<String> {
    let slice = bytes.get(offset..offset + len)?;
    let end = slice
        .iter()
        .position(|value| *value == 0)
        .unwrap_or(slice.len());
    let raw = &slice[..end];
    if raw.iter().any(|value| !value.is_ascii()) {
        return None;
    }
    let text = String::from_utf8(raw.to_vec()).ok()?.trim().to_uppercase();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn looks_like_procedure_name(value: &str) -> bool {
    let value = value.trim();
    value.len() >= 3
        && value.len() <= 8
        && value.chars().any(|ch| ch.is_ascii_alphabetic())
        && value.chars().all(|ch| ch.is_ascii_alphanumeric())
}

fn looks_like_airway_name(value: &str) -> bool {
    let value = value.trim();
    value.len() >= 2
        && value.len() <= 8
        && value.chars().any(|ch| ch.is_ascii_digit())
        && value.chars().all(|ch| ch.is_ascii_alphanumeric())
}

fn looks_like_fix_ident(value: &str) -> bool {
    let value = value.trim();
    value.len() >= 2 && value.len() <= 8 && value.chars().all(|ch| ch.is_ascii_alphanumeric())
}

fn decode_bgl_icao(mut value: u32) -> Option<String> {
    if value == 0 {
        return None;
    }

    let mut chars = Vec::new();
    while value > 37 {
        let c = value % 38;
        chars.push(decode_bgl_icao_char(c)?);
        value = (value - c) / 38;
    }
    chars.push(decode_bgl_icao_char(value)?);
    chars.reverse();

    let ident = chars.into_iter().collect::<String>();
    if ident.trim().is_empty() {
        None
    } else {
        Some(ident)
    }
}

fn decode_bgl_icao_long(value: u64) -> Option<String> {
    decode_bgl_icao_base38(value >> 6, 8)
}

fn decode_bgl_icao_base38(mut value: u64, max_chars: usize) -> Option<String> {
    if value == 0 {
        return None;
    }

    let mut chars = Vec::new();
    while value > 0 && chars.len() < max_chars {
        let coded = (value % 38) as u32;
        if coded == 0 {
            break;
        }
        chars.push(decode_bgl_icao_char(coded)?);
        value = (value - coded as u64) / 38;
    }
    chars.reverse();
    let ident = chars.into_iter().collect::<String>();
    (!ident.is_empty()).then_some(ident)
}

fn decode_bgl_icao_char(value: u32) -> Option<char> {
    match value {
        0 | 1 => Some('\0'),
        2..=11 => char::from_digit(value - 2, 10),
        12..=37 => char::from_u32(('A' as u32) + value - 12),
        _ => None,
    }
}

fn decode_bgl_longitude(value: u32) -> f64 {
    value as f64 * (360.0 / (3.0 * 0x10000000u32 as f64)) - 180.0
}

fn decode_bgl_latitude(value: u32) -> f64 {
    90.0 - value as f64 * (180.0 / (2.0 * 0x10000000u32 as f64))
}

fn read_u16(bytes: &[u8], offset: usize) -> Option<u16> {
    bytes
        .get(offset..offset + 2)
        .and_then(|slice| slice.try_into().ok())
        .map(u16::from_le_bytes)
}

fn read_u32(bytes: &[u8], offset: usize) -> Option<u32> {
    bytes
        .get(offset..offset + 4)
        .and_then(|slice| slice.try_into().ok())
        .map(u32::from_le_bytes)
}

fn read_u64(bytes: &[u8], offset: usize) -> Option<u64> {
    bytes
        .get(offset..offset + 8)
        .and_then(|slice| slice.try_into().ok())
        .map(u64::from_le_bytes)
}

fn read_f32(bytes: &[u8], offset: usize) -> Option<f32> {
    bytes
        .get(offset..offset + 4)
        .and_then(|slice| slice.try_into().ok())
        .map(f32::from_le_bytes)
}

fn parse_csv_navdata(raw: &str, file_name: &str) -> ParsedFileData {
    let mut lines = raw.lines().filter(|line| !line.trim().is_empty());
    let header = match lines.next() {
        Some(value) => split_csv_line(value)
            .into_iter()
            .map(|value| normalize_header(&value))
            .collect::<Vec<_>>(),
        None => {
            return ParsedFileData {
                unsupported_reason: Some("empty csv".to_string()),
                ..Default::default()
            }
        }
    };

    let mut data = ParsedFileData::default();
    for line in lines {
        let fields = split_csv_line(line);
        let get = |names: &[&str]| -> Option<String> {
            names.iter().find_map(|name| {
                header
                    .iter()
                    .position(|candidate| candidate == name)
                    .and_then(|idx| fields.get(idx))
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty())
            })
        };
        let lat = get(&["lat", "latitude"]).and_then(|value| value.parse::<f64>().ok());
        let lon = get(&["lon", "lng", "longitude"]).and_then(|value| value.parse::<f64>().ok());
        let Some((lat, lon)) = lat.zip(lon) else {
            continue;
        };

        if file_name.contains("airport") {
            if let Some(icao) =
                get(&["icao", "airport_icao", "ident"]).map(|value| value.to_uppercase())
            {
                data.airports.push(ParsedAirport {
                    icao,
                    name: get(&["name", "airport_name"]),
                    lat,
                    lon,
                });
            }
        } else if file_name.contains("navaid") || file_name.contains("nav") {
            if let Some(ident) = get(&["ident", "id", "icao"]).map(|value| value.to_uppercase()) {
                data.navaids.push(ParsedNavaid {
                    ident,
                    name: get(&["name"]),
                    kind: get(&["type", "kind"])
                        .unwrap_or_else(|| "NAVAID".to_string())
                        .to_uppercase(),
                    frequency: get(&["frequency", "freq"]),
                    lat,
                    lon,
                });
            }
        } else if file_name.contains("awy") || file_name.contains("airway") {
            if let Some(name) = get(&["airway", "route", "name"]).map(|value| value.to_uppercase())
            {
                if let Some(fix_ident) =
                    get(&["fix", "fix_ident", "ident"]).map(|value| value.to_uppercase())
                {
                    let sequence = get(&["sequence", "seq"])
                        .and_then(|value| value.parse().ok())
                        .unwrap_or(data.airways.len() as i64);
                    data.airways.push(ParsedAirwayPoint {
                        name,
                        sequence,
                        fix_ident,
                        fix_region: get(&["region", "fix_region"]),
                        lat,
                        lon,
                    });
                }
            }
        } else if let Some(ident) = get(&["ident", "id", "fix"]).map(|value| value.to_uppercase()) {
            data.waypoints.push(ParsedWaypoint {
                ident,
                region: get(&["region", "area"]),
                lat,
                lon,
                kind: "WAYPOINT".to_string(),
            });
        }
    }

    data.parsed = !data.airports.is_empty()
        || !data.waypoints.is_empty()
        || !data.navaids.is_empty()
        || !data.airways.is_empty()
        || !data.airway_edges.is_empty();
    if !data.parsed {
        data.unsupported_reason =
            Some("csv headers were recognized but no usable navdata rows were found".to_string());
    }
    data
}

fn parse_json_navdata(raw: &str) -> Result<ParsedFileData, String> {
    let value = serde_json::from_str::<Value>(raw).map_err(|err| err.to_string())?;
    let rows = value
        .as_array()
        .cloned()
        .or_else(|| value.get("data").and_then(Value::as_array).cloned())
        .or_else(|| value.get("items").and_then(Value::as_array).cloned())
        .ok_or_else(|| "expected array, data array, or items array".to_string())?;

    let mut data = ParsedFileData::default();
    for row in rows {
        let Some(obj) = row.as_object() else {
            continue;
        };
        let lat = get_value_f64(obj, &["lat", "latitude"]);
        let lon = get_value_f64(obj, &["lon", "lng", "longitude"]);
        let Some((lat, lon)) = lat.zip(lon) else {
            continue;
        };
        let kind = get_value_string(obj, &["type", "kind", "record_type"])
            .unwrap_or_default()
            .to_uppercase();

        if let Some(icao) = get_value_string(obj, &["icao", "airport_icao"]) {
            data.airports.push(ParsedAirport {
                icao: icao.to_uppercase(),
                name: get_value_string(obj, &["name", "airport_name"]),
                lat,
                lon,
            });
        } else if kind.contains("VOR") || kind.contains("NDB") || kind.contains("DME") {
            if let Some(ident) = get_value_string(obj, &["ident", "id"]) {
                data.navaids.push(ParsedNavaid {
                    ident: ident.to_uppercase(),
                    name: get_value_string(obj, &["name"]),
                    kind: if kind.is_empty() {
                        "NAVAID".to_string()
                    } else {
                        kind
                    },
                    frequency: get_value_string(obj, &["frequency", "freq"]),
                    lat,
                    lon,
                });
            }
        } else if let Some(airway) = get_value_string(obj, &["airway", "route", "airway_name"]) {
            if let Some(fix_ident) = get_value_string(obj, &["fix", "fix_ident", "ident"]) {
                data.airways.push(ParsedAirwayPoint {
                    name: airway.to_uppercase(),
                    sequence: get_value_i64(obj, &["sequence", "seq"])
                        .unwrap_or(data.airways.len() as i64),
                    fix_ident: fix_ident.to_uppercase(),
                    fix_region: get_value_string(obj, &["region", "fix_region"]),
                    lat,
                    lon,
                });
            }
        } else if let Some(ident) = get_value_string(obj, &["ident", "id", "fix"]) {
            data.waypoints.push(ParsedWaypoint {
                ident: ident.to_uppercase(),
                region: get_value_string(obj, &["region", "area"]),
                lat,
                lon,
                kind: if kind.is_empty() {
                    "WAYPOINT".to_string()
                } else {
                    kind
                },
            });
        }
    }

    data.parsed = !data.airports.is_empty()
        || !data.waypoints.is_empty()
        || !data.navaids.is_empty()
        || !data.airways.is_empty()
        || !data.airway_edges.is_empty();
    if !data.parsed {
        return Err("no usable navdata records found".to_string());
    }
    Ok(data)
}

fn parse_earth_fix_dat(raw: &str) -> ParsedFileData {
    let mut data = ParsedFileData::default();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('I') || trimmed.starts_with("99") {
            continue;
        }
        let parts = trimmed.split_whitespace().collect::<Vec<_>>();
        if parts.len() < 3 {
            continue;
        }
        let (Ok(lat), Ok(lon)) = (parts[0].parse::<f64>(), parts[1].parse::<f64>()) else {
            continue;
        };
        data.waypoints.push(ParsedWaypoint {
            ident: parts[2].to_uppercase(),
            region: parts.get(3).map(|value| value.to_string()),
            lat,
            lon,
            kind: "WAYPOINT".to_string(),
        });
    }
    data.parsed = !data.waypoints.is_empty();
    if !data.parsed {
        data.unsupported_reason = Some("earth_fix.dat contained no waypoint rows".to_string());
    }
    data
}

fn parse_earth_nav_dat(raw: &str) -> ParsedFileData {
    let mut data = ParsedFileData::default();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('I') || trimmed.starts_with("99") {
            continue;
        }
        let parts = trimmed.split_whitespace().collect::<Vec<_>>();
        if parts.len() < 8 {
            continue;
        }
        let code = parts[0];
        let (Ok(lat), Ok(lon)) = (parts[1].parse::<f64>(), parts[2].parse::<f64>()) else {
            continue;
        };
        let kind = match code {
            "2" => "NDB",
            "3" | "12" | "13" => "VOR",
            "4" | "5" => "ILS",
            _ => continue,
        };
        data.navaids.push(ParsedNavaid {
            ident: parts.get(7).unwrap_or(&"").to_uppercase(),
            name: parts
                .get(8..)
                .map(|tail| tail.join(" "))
                .filter(|value| !value.is_empty()),
            kind: kind.to_string(),
            frequency: parts.get(4).map(|value| value.to_string()),
            lat,
            lon,
        });
    }
    data.parsed = !data.navaids.is_empty();
    if !data.parsed {
        data.unsupported_reason = Some("earth_nav.dat contained no navaid rows".to_string());
    }
    data
}

fn parse_earth_awy_dat(raw: &str, _warnings: &mut Vec<String>) -> ParsedFileData {
    let mut data = ParsedFileData::default();
    let mut sequence_by_airway: BTreeMap<String, i64> = BTreeMap::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('I') || trimmed.starts_with("99") {
            continue;
        }
        let parts = trimmed.split_whitespace().collect::<Vec<_>>();
        if parts.len() < 10 {
            continue;
        }
        let airway = parts.last().unwrap_or(&"").to_uppercase();
        if airway.is_empty() {
            continue;
        }
        let (Ok(from_lat), Ok(from_lon), Ok(to_lat), Ok(to_lon)) = (
            parts[2].parse::<f64>(),
            parts[3].parse::<f64>(),
            parts[6].parse::<f64>(),
            parts[7].parse::<f64>(),
        ) else {
            continue;
        };
        let next_seq = sequence_by_airway.entry(airway.clone()).or_insert(0);
        data.airways.push(ParsedAirwayPoint {
            name: airway.clone(),
            sequence: *next_seq,
            fix_ident: parts[0].to_uppercase(),
            fix_region: parts.get(1).map(|value| value.to_string()),
            lat: from_lat,
            lon: from_lon,
        });
        *next_seq += 1;
        data.airways.push(ParsedAirwayPoint {
            name: airway.clone(),
            sequence: *next_seq,
            fix_ident: parts[4].to_uppercase(),
            fix_region: parts.get(5).map(|value| value.to_string()),
            lat: to_lat,
            lon: to_lon,
        });
        *next_seq += 1;
    }
    data.parsed = !data.airways.is_empty();
    if !data.parsed {
        data.unsupported_reason = Some("earth_awy.dat contained no airway rows".to_string());
    }
    data
}

fn split_csv_line(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '"' if in_quotes && chars.peek() == Some(&'"') => {
                current.push('"');
                chars.next();
            }
            '"' => in_quotes = !in_quotes,
            ',' if !in_quotes => {
                fields.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    fields.push(current.trim().to_string());
    fields
}

fn normalize_header(value: &str) -> String {
    value
        .trim()
        .trim_matches('"')
        .to_lowercase()
        .replace(['-', ' '], "_")
}

fn get_json_string_any(value: &Value, keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| value.get(*key).and_then(Value::as_str))
        .map(str::to_string)
}

fn get_value_string(obj: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| obj.get(*key))
        .and_then(|value| {
            value
                .as_str()
                .map(str::to_string)
                .or_else(|| value.as_i64().map(|num| num.to_string()))
        })
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn get_value_f64(obj: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<f64> {
    keys.iter().find_map(|key| {
        obj.get(*key).and_then(|value| {
            value
                .as_f64()
                .or_else(|| value.as_str().and_then(|text| text.parse::<f64>().ok()))
        })
    })
}

fn get_value_i64(obj: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<i64> {
    keys.iter().find_map(|key| {
        obj.get(*key).and_then(|value| {
            value
                .as_i64()
                .or_else(|| value.as_str().and_then(|text| text.parse::<i64>().ok()))
        })
    })
}

fn source_kind_from_str(value: &str) -> NavdataSourceKind {
    match value {
        "navigraph" => NavdataSourceKind::Navigraph,
        "msfs_stock" => NavdataSourceKind::MsfsStock,
        "third_party" => NavdataSourceKind::ThirdParty,
        _ => NavdataSourceKind::None,
    }
}

fn rebuild_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        DROP TABLE IF EXISTS navdata_meta;
        DROP TABLE IF EXISTS airports;
        DROP TABLE IF EXISTS waypoints;
        DROP TABLE IF EXISTS navaids;
        DROP TABLE IF EXISTS airways;
        DROP TABLE IF EXISTS airway_edges;
        DROP TABLE IF EXISTS procedures;
        DROP TABLE IF EXISTS procedure_points;
        DROP TABLE IF EXISTS runways;
        ",
    )
    .map_err(|err| err.to_string())?;
    ensure_schema(conn).map_err(|err| err.to_string())
}

fn ensure_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS navdata_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS airports (
          icao TEXT PRIMARY KEY,
          name TEXT,
          lat REAL NOT NULL,
          lon REAL NOT NULL,
          source TEXT,
          cycle TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_airports_lat_lon ON airports(lat, lon);

        CREATE TABLE IF NOT EXISTS waypoints (
          id INTEGER PRIMARY KEY,
          ident TEXT NOT NULL,
          region TEXT,
          lat REAL NOT NULL,
          lon REAL NOT NULL,
          type TEXT NOT NULL,
          source TEXT NOT NULL,
          cycle TEXT,
          UNIQUE(ident, region, type, source)
        );
        CREATE INDEX IF NOT EXISTS idx_waypoints_ident ON waypoints(ident);

        CREATE TABLE IF NOT EXISTS navaids (
          id INTEGER PRIMARY KEY,
          ident TEXT NOT NULL,
          name TEXT,
          type TEXT NOT NULL,
          frequency TEXT,
          lat REAL NOT NULL,
          lon REAL NOT NULL,
          source TEXT NOT NULL,
          cycle TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_navaids_ident ON navaids(ident);

        CREATE TABLE IF NOT EXISTS airways (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          sequence INTEGER NOT NULL,
          fix_ident TEXT NOT NULL,
          fix_region TEXT,
          lat REAL NOT NULL,
          lon REAL NOT NULL,
          source TEXT NOT NULL,
          cycle TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_airways_name_sequence ON airways(name, sequence);

        CREATE TABLE IF NOT EXISTS airway_edges (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          from_ident TEXT NOT NULL,
          to_ident TEXT NOT NULL,
          from_lat REAL NOT NULL,
          from_lon REAL NOT NULL,
          source TEXT NOT NULL,
          cycle TEXT,
          UNIQUE(name, from_ident, to_ident, source)
        );
        CREATE INDEX IF NOT EXISTS idx_airway_edges_name_from ON airway_edges(name, from_ident);
        CREATE INDEX IF NOT EXISTS idx_airway_edges_name_to ON airway_edges(name, to_ident);

        CREATE TABLE IF NOT EXISTS procedures (
          id INTEGER PRIMARY KEY,
          airport_icao TEXT,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          source TEXT NOT NULL,
          cycle TEXT,
          UNIQUE(airport_icao, name, type, source)
        );
        CREATE INDEX IF NOT EXISTS idx_procedures_name ON procedures(name);
        CREATE INDEX IF NOT EXISTS idx_procedures_airport_type ON procedures(airport_icao, type, name);

        CREATE TABLE IF NOT EXISTS procedure_points (
          id INTEGER PRIMARY KEY,
          airport_icao TEXT,
          procedure_name TEXT NOT NULL,
          procedure_type TEXT NOT NULL,
          variant_key TEXT NOT NULL DEFAULT 'V000',
          transition_name TEXT,
          runway_ident TEXT,
          route_kind TEXT NOT NULL DEFAULT 'UNKNOWN',
          sequence INTEGER NOT NULL,
          fix_ident TEXT NOT NULL,
          source TEXT NOT NULL,
          cycle TEXT,
          UNIQUE(airport_icao, procedure_name, procedure_type, variant_key, sequence, fix_ident, source)
        );
        CREATE INDEX IF NOT EXISTS idx_procedure_points_name_sequence ON procedure_points(procedure_name, procedure_type, variant_key, sequence);
        CREATE INDEX IF NOT EXISTS idx_procedure_points_type_fix ON procedure_points(procedure_type, fix_ident, procedure_name);
        CREATE INDEX IF NOT EXISTS idx_procedure_points_type_name ON procedure_points(procedure_type, procedure_name);
        CREATE INDEX IF NOT EXISTS idx_procedure_points_airport_name ON procedure_points(airport_icao, procedure_type, procedure_name, variant_key, sequence);

        CREATE TABLE IF NOT EXISTS runways (
          id INTEGER PRIMARY KEY,
          airport_icao TEXT NOT NULL,
          ident TEXT NOT NULL,
          lat REAL,
          lon REAL,
          heading REAL,
          length_ft REAL,
          source TEXT,
          cycle TEXT,
          UNIQUE(airport_icao, ident, source)
        );
        CREATE INDEX IF NOT EXISTS idx_runways_airport ON runways(airport_icao, ident);
        ",
    )?;

    let _ = conn.execute("ALTER TABLE airway_edges ADD COLUMN from_lat REAL", []);
    let _ = conn.execute("ALTER TABLE airway_edges ADD COLUMN from_lon REAL", []);
    let _ = conn.execute("ALTER TABLE procedures ADD COLUMN airport_icao TEXT", []);
    let _ = conn.execute(
        "ALTER TABLE procedure_points ADD COLUMN airport_icao TEXT",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE procedure_points ADD COLUMN variant_key TEXT NOT NULL DEFAULT 'V000'",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE procedure_points ADD COLUMN transition_name TEXT",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE procedure_points ADD COLUMN runway_ident TEXT",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE procedure_points ADD COLUMN route_kind TEXT NOT NULL DEFAULT 'UNKNOWN'",
        [],
    );
    let _ = conn.execute("ALTER TABLE runways ADD COLUMN cycle TEXT", []);
    let _ = conn.execute("CREATE INDEX IF NOT EXISTS idx_procedures_airport_type ON procedures(airport_icao, type, name)", []);
    let _ = conn.execute("CREATE INDEX IF NOT EXISTS idx_procedure_points_airport_name ON procedure_points(airport_icao, procedure_type, procedure_name, variant_key, sequence)", []);

    Ok(())
}

fn insert_parsed_data(
    conn: &Connection,
    data: &ParsedFileData,
    source: &NavdataSourceKind,
    cycle: Option<&str>,
) -> Result<(), String> {
    let source = source.as_str();
    for airport in &data.airports {
        conn.execute(
            "
            INSERT INTO airports (icao, name, lat, lon, source, cycle)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(icao) DO UPDATE SET
              name = excluded.name,
              lat = excluded.lat,
              lon = excluded.lon,
              source = excluded.source,
              cycle = excluded.cycle
            ",
            params![
                airport.icao,
                airport.name,
                airport.lat,
                airport.lon,
                source,
                cycle
            ],
        )
        .map_err(|err| format!("Failed to insert airport {}: {err}", airport.icao))?;
    }
    for runway in &data.runways {
        conn.execute(
            "
            INSERT INTO runways (airport_icao, ident, lat, lon, heading, length_ft, source, cycle)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(airport_icao, ident, source) DO UPDATE SET
              lat = COALESCE(excluded.lat, runways.lat),
              lon = COALESCE(excluded.lon, runways.lon),
              heading = COALESCE(excluded.heading, runways.heading),
              length_ft = COALESCE(excluded.length_ft, runways.length_ft),
              cycle = COALESCE(excluded.cycle, runways.cycle)
            ",
            params![
                runway.airport_icao,
                runway.ident,
                runway.lat,
                runway.lon,
                runway.heading,
                runway.length_ft,
                source,
                cycle
            ],
        )
        .map_err(|err| {
            format!(
                "Failed to insert runway {} {}: {err}",
                runway.airport_icao, runway.ident
            )
        })?;
    }
    for waypoint in &data.waypoints {
        conn.execute(
            "
            INSERT OR IGNORE INTO waypoints (ident, region, lat, lon, type, source, cycle)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ",
            params![
                waypoint.ident,
                waypoint.region,
                waypoint.lat,
                waypoint.lon,
                waypoint.kind,
                source,
                cycle
            ],
        )
        .map_err(|err| format!("Failed to insert waypoint {}: {err}", waypoint.ident))?;
    }
    for navaid in &data.navaids {
        conn.execute(
            "
            INSERT INTO navaids (ident, name, type, frequency, lat, lon, source, cycle)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ",
            params![
                navaid.ident,
                navaid.name,
                navaid.kind,
                navaid.frequency,
                navaid.lat,
                navaid.lon,
                source,
                cycle
            ],
        )
        .map_err(|err| format!("Failed to insert navaid {}: {err}", navaid.ident))?;
    }
    for airway in &data.airways {
        conn.execute(
            "
            INSERT INTO airways (name, sequence, fix_ident, fix_region, lat, lon, source, cycle)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ",
            params![
                airway.name,
                airway.sequence,
                airway.fix_ident,
                airway.fix_region,
                airway.lat,
                airway.lon,
                source,
                cycle
            ],
        )
        .map_err(|err| format!("Failed to insert airway {}: {err}", airway.name))?;
    }
    for edge in &data.airway_edges {
        conn.execute(
            "
            INSERT OR IGNORE INTO airway_edges (name, from_ident, to_ident, from_lat, from_lon, source, cycle)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ",
            params![edge.name, edge.from_ident, edge.to_ident, edge.from_lat, edge.from_lon, source, cycle],
        )
        .map_err(|err| format!("Failed to insert airway edge {} {}->{}: {err}", edge.name, edge.from_ident, edge.to_ident))?;
    }
    let procedure_points = assign_procedure_airports_for_points(conn, &data.procedure_points)?;
    for point in &procedure_points {
        conn.execute(
            "
            INSERT OR IGNORE INTO procedures (airport_icao, name, type, source, cycle)
            VALUES (?1, ?2, ?3, ?4, ?5)
            ",
            params![
                point.airport_icao,
                point.name,
                point.procedure_type,
                source,
                cycle
            ],
        )
        .map_err(|err| format!("Failed to insert procedure {}: {err}", point.name))?;
        conn.execute(
            "
            INSERT OR IGNORE INTO procedure_points (
              airport_icao,
              procedure_name,
              procedure_type,
              variant_key,
              transition_name,
              runway_ident,
              route_kind,
              sequence,
              fix_ident,
              source,
              cycle
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            ",
            params![
                point.airport_icao,
                point.name,
                point.procedure_type,
                point.variant_key,
                point.transition_name,
                point.runway_ident,
                point.route_kind,
                point.sequence,
                point.fix_ident,
                source,
                cycle
            ],
        )
        .map_err(|err| {
            format!(
                "Failed to insert procedure point {} {}: {err}",
                point.name, point.fix_ident
            )
        })?;
    }
    Ok(())
}

fn assign_procedure_airports_for_points(
    conn: &Connection,
    points: &[ParsedProcedurePoint],
) -> Result<Vec<ParsedProcedurePoint>, String> {
    if points.is_empty() {
        return Ok(Vec::new());
    }

    let mut assigned = points.to_vec();
    let mut context = ProcedureOwnershipContext {
        airports: load_airport_coords(conn)?,
        fix_candidates: HashMap::new(),
    };
    let mut variants: BTreeMap<(String, String, String), Vec<usize>> = BTreeMap::new();
    for (idx, point) in assigned.iter().enumerate() {
        variants
            .entry((
                point.name.clone(),
                point.procedure_type.clone(),
                point.variant_key.clone(),
            ))
            .or_default()
            .push(idx);
    }

    for ((_, procedure_type, _), indexes) in variants {
        if indexes.iter().any(|idx| {
            assigned[*idx]
                .airport_icao
                .as_deref()
                .is_some_and(|value| !value.is_empty())
        }) {
            continue;
        }

        let fixes = indexes
            .iter()
            .map(|idx| assigned[*idx].fix_ident.clone())
            .collect::<Vec<_>>();
        if let Some(airport_icao) =
            infer_airport_icao_for_procedure_variant(conn, &mut context, &procedure_type, &fixes)?
        {
            for idx in indexes {
                assigned[idx].airport_icao = Some(airport_icao.clone());
            }
        }
    }

    Ok(assigned)
}

fn backfill_procedure_airport_ownership_for_airport(
    conn: &Connection,
    airport_icao: &str,
    procedure_type: &str,
) -> Result<(), String> {
    let airport_icao = normalize_route_token(airport_icao);
    let procedure_type = procedure_type.trim().to_uppercase();
    if airport_icao.is_empty() || !matches!(procedure_type.as_str(), "SID" | "STAR" | "APPROACH") {
        return Ok(());
    }

    let Some(airport) = find_fix(conn, &airport_icao)? else {
        return Ok(());
    };
    let max_distance_nm = match procedure_type.as_str() {
        "SID" => 180.0,
        "STAR" => 260.0,
        "APPROACH" => 80.0,
        _ => 220.0,
    };
    let nearest = nearest_procedure_variants_to_airport(conn, &airport, &procedure_type, 256)?;
    for candidate in nearest {
        if candidate.min_distance_nm > max_distance_nm {
            continue;
        }

        conn.execute(
            "
            UPDATE procedure_points
            SET airport_icao = ?1
            WHERE procedure_name = ?2
              AND procedure_type = ?3
              AND variant_key = ?4
            ",
            params![
                airport_icao,
                candidate.procedure_name,
                procedure_type,
                candidate.variant_key
            ],
        )
        .map_err(|err| {
            format!(
                "Failed to update airport-specific procedure point owner {}: {err}",
                candidate.procedure_name
            )
        })?;

        conn.execute(
            "
            UPDATE procedures
            SET airport_icao = ?1
            WHERE name = ?2
              AND type = ?3
            ",
            params![airport_icao, candidate.procedure_name, procedure_type],
        )
        .map_err(|err| {
            format!(
                "Failed to update airport-specific procedure owner {}: {err}",
                candidate.procedure_name
            )
        })?;
    }

    Ok(())
}

fn load_airport_coords(conn: &Connection) -> Result<Vec<AirportCoord>, String> {
    let mut stmt = conn
        .prepare("SELECT icao, lat, lon FROM airports")
        .map_err(|err| format!("Failed to prepare airport coordinate query: {err}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(AirportCoord {
                icao: row.get(0)?,
                lat: row.get(1)?,
                lon: row.get(2)?,
            })
        })
        .map_err(|err| format!("Failed to query airport coordinates: {err}"))?;

    let mut airports = Vec::new();
    for row in rows {
        airports.push(row.map_err(|err| format!("Failed to read airport coordinate row: {err}"))?);
    }
    Ok(airports)
}

fn infer_airport_icao_for_procedure_variant(
    conn: &Connection,
    context: &mut ProcedureOwnershipContext,
    procedure_type: &str,
    fixes: &[String],
) -> Result<Option<String>, String> {
    if fixes.is_empty() {
        return Ok(None);
    }

    let relevant_fixes = match procedure_type {
        "SID" => fixes.iter().take(4).collect::<Vec<_>>(),
        "STAR" => fixes.iter().rev().take(4).collect::<Vec<_>>(),
        "APPROACH" => fixes.iter().rev().take(4).collect::<Vec<_>>(),
        _ => fixes.iter().take(4).collect::<Vec<_>>(),
    };
    let max_distance_nm = match procedure_type {
        "SID" => 120.0,
        "STAR" => 180.0,
        "APPROACH" => 60.0,
        _ => 150.0,
    };

    let mut best: Option<(f64, String)> = None;
    for ident in relevant_fixes {
        for point in find_fix_candidates_cached(conn, context, ident)? {
            if let Some((distance, airport_icao)) =
                nearest_airport_to_point_cached(context, &point, max_distance_nm)
            {
                if best
                    .as_ref()
                    .map(|(best_distance, _)| distance < *best_distance)
                    .unwrap_or(true)
                {
                    best = Some((distance, airport_icao));
                }
            }
        }
    }

    Ok(best.map(|(_, airport_icao)| airport_icao))
}

fn find_fix_candidates_cached(
    conn: &Connection,
    context: &mut ProcedureOwnershipContext,
    ident: &str,
) -> Result<Vec<ResolvedRoutePoint>, String> {
    let ident = ident.trim().to_uppercase();
    if ident.is_empty() {
        return Ok(Vec::new());
    }
    if let Some(candidates) = context.fix_candidates.get(&ident) {
        return Ok(candidates.clone());
    }

    let candidates = find_fix_candidates(conn, &ident)?;
    context.fix_candidates.insert(ident, candidates.clone());
    Ok(candidates)
}

fn nearest_airport_to_point_cached(
    context: &ProcedureOwnershipContext,
    point: &ResolvedRoutePoint,
    max_distance_nm: f64,
) -> Option<(f64, String)> {
    let mut best: Option<(f64, String)> = None;
    for airport in &context.airports {
        let distance = haversine_nm(point.lat, point.lon, airport.lat, airport.lon);
        if distance <= max_distance_nm
            && best
                .as_ref()
                .map(|(best_distance, _)| distance < *best_distance)
                .unwrap_or(true)
        {
            best = Some((distance, airport.icao.clone()));
        }
    }
    best
}

fn meta_get(conn: &Connection, key: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT value FROM navdata_meta WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
}

fn navdata_schema_warning(conn: &Connection) -> Result<Option<String>, String> {
    let indexed_procedures = count_table(conn, "procedure_points").unwrap_or(0);
    if indexed_procedures == 0 {
        return Ok(None);
    }

    let schema_version = meta_get(conn, "schema_version")
        .map_err(|err| format!("Failed to read navdata schema version: {err}"))?;
    if schema_version.as_deref() == Some(NAVDATA_SCHEMA_VERSION) {
        return Ok(None);
    }

    let found = schema_version.unwrap_or_else(|| "unknown".to_string());
    Ok(Some(format!(
        "Navdata index schema is {found}; schema {NAVDATA_SCHEMA_VERSION} is required for strict airport-owned procedures. Please rebuild the local navdata index."
    )))
}

fn ensure_navdata_schema_current_for_procedures(conn: &Connection) -> Result<(), String> {
    if let Some(warning) = navdata_schema_warning(conn)? {
        return Err(warning);
    }
    Ok(())
}

fn meta_set(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "
        INSERT INTO navdata_meta (key, value)
        VALUES (?1, ?2)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        ",
        params![key, value],
    )
    .map_err(|err| format!("Failed to set navdata meta {key}: {err}"))?;
    Ok(())
}

fn count_table(conn: &Connection, table: &str) -> Result<usize, String> {
    let sql = format!("SELECT COUNT(*) FROM {table}");
    conn.query_row(&sql, [], |row| row.get::<_, i64>(0))
        .map(|value| value as usize)
        .map_err(|err| format!("Failed to count {table}: {err}"))
}

fn find_fix(conn: &Connection, ident: &str) -> Result<Option<ResolvedRoutePoint>, String> {
    let ident = ident.trim().to_uppercase();
    if ident.is_empty() {
        return Ok(None);
    }
    if let Some(point) = parse_route_coordinate_point(&ident) {
        return Ok(Some(point));
    }

    if let Some(point) = conn
        .query_row(
            "SELECT icao, lat, lon FROM airports WHERE icao = ?1",
            params![ident],
            |row| {
                Ok(ResolvedRoutePoint {
                    ident: row.get(0)?,
                    kind: "AIRPORT".to_string(),
                    lat: row.get(1)?,
                    lon: row.get(2)?,
                })
            },
        )
        .optional()
        .map_err(|err| format!("Failed to lookup airport fix {ident}: {err}"))?
    {
        return Ok(Some(point));
    }

    if let Some(point) = conn
        .query_row(
            "SELECT ident, type, lat, lon FROM waypoints WHERE ident = ?1 ORDER BY region IS NULL ASC LIMIT 1",
            params![ident],
            |row| {
                Ok(ResolvedRoutePoint {
                    ident: row.get(0)?,
                    kind: row.get(1)?,
                    lat: row.get(2)?,
                    lon: row.get(3)?,
                })
            },
        )
        .optional()
        .map_err(|err| format!("Failed to lookup waypoint fix {ident}: {err}"))?
    {
        return Ok(Some(point));
    }

    conn.query_row(
        "SELECT ident, type, lat, lon FROM navaids WHERE ident = ?1 LIMIT 1",
        params![ident],
        |row| {
            Ok(ResolvedRoutePoint {
                ident: row.get(0)?,
                kind: row.get(1)?,
                lat: row.get(2)?,
                lon: row.get(3)?,
            })
        },
    )
    .optional()
    .map_err(|err| format!("Failed to lookup navaid fix {ident}: {err}"))
}

fn find_fix_with_context(
    conn: &Connection,
    ident: &str,
    reference: Option<&ResolvedRoutePoint>,
    airport_reference: Option<&ResolvedRoutePoint>,
    max_airport_distance_nm: Option<f64>,
) -> Result<Option<ResolvedRoutePoint>, String> {
    let ident = ident.trim().to_uppercase();
    if ident.is_empty() {
        return Ok(None);
    }
    let effective_reference = match (reference, airport_reference) {
        (Some(reference), Some(airport))
            if haversine_nm(reference.lat, reference.lon, airport.lat, airport.lon) > 700.0 =>
        {
            None
        }
        (Some(reference), _) => Some(reference),
        _ => None,
    };
    if airport_reference.is_none() {
        if let Some(reference) = effective_reference {
            if ident == reference.ident {
                return Ok(Some(reference.clone()));
            }
        }
    }

    let mut candidates = find_fix_candidates(conn, &ident)?;
    if candidates.is_empty() {
        return Ok(None);
    }
    if let (Some(airport), Some(max_distance_nm)) = (airport_reference, max_airport_distance_nm) {
        candidates.retain(|point| {
            haversine_nm(airport.lat, airport.lon, point.lat, point.lon) <= max_distance_nm
        });
        if candidates.is_empty() {
            return Ok(None);
        }
    }
    if candidates.len() == 1 {
        return Ok(candidates.pop());
    }

    candidates.sort_by(|a, b| {
        let score = |point: &ResolvedRoutePoint| {
            let continuity = effective_reference
                .map(|reference| haversine_nm(reference.lat, reference.lon, point.lat, point.lon))
                .unwrap_or(0.0);
            let airport_bias = airport_reference
                .map(|airport| haversine_nm(airport.lat, airport.lon, point.lat, point.lon))
                .unwrap_or(0.0);

            if effective_reference.is_some() && airport_reference.is_some() {
                continuity * 0.65 + airport_bias
            } else if effective_reference.is_some() {
                continuity
            } else {
                airport_bias
            }
        };
        score(a).partial_cmp(&score(b)).unwrap_or(Ordering::Equal)
    });

    Ok(candidates.into_iter().next())
}

fn find_fix_candidates(conn: &Connection, ident: &str) -> Result<Vec<ResolvedRoutePoint>, String> {
    let ident = ident.trim().to_uppercase();
    if ident.is_empty() {
        return Ok(Vec::new());
    }
    if let Some(point) = parse_route_coordinate_point(&ident) {
        return Ok(vec![point]);
    }

    let mut candidates = Vec::new();
    let mut airport_stmt = conn
        .prepare("SELECT icao, lat, lon FROM airports WHERE icao = ?1")
        .map_err(|err| format!("Failed to prepare airport candidate lookup {ident}: {err}"))?;
    let airport_rows = airport_stmt
        .query_map(params![ident], |row| {
            Ok(ResolvedRoutePoint {
                ident: row.get(0)?,
                kind: "AIRPORT".to_string(),
                lat: row.get(1)?,
                lon: row.get(2)?,
            })
        })
        .map_err(|err| format!("Failed to query airport candidates {ident}: {err}"))?;
    for row in airport_rows {
        candidates
            .push(row.map_err(|err| format!("Failed to read airport candidate {ident}: {err}"))?);
    }

    let mut waypoint_stmt = conn
        .prepare("SELECT ident, type, lat, lon FROM waypoints WHERE ident = ?1")
        .map_err(|err| format!("Failed to prepare waypoint candidate lookup {ident}: {err}"))?;
    let waypoint_rows = waypoint_stmt
        .query_map(params![ident], |row| {
            Ok(ResolvedRoutePoint {
                ident: row.get(0)?,
                kind: row.get(1)?,
                lat: row.get(2)?,
                lon: row.get(3)?,
            })
        })
        .map_err(|err| format!("Failed to query waypoint candidates {ident}: {err}"))?;
    for row in waypoint_rows {
        candidates
            .push(row.map_err(|err| format!("Failed to read waypoint candidate {ident}: {err}"))?);
    }

    let mut navaid_stmt = conn
        .prepare("SELECT ident, type, lat, lon FROM navaids WHERE ident = ?1")
        .map_err(|err| format!("Failed to prepare navaid candidate lookup {ident}: {err}"))?;
    let navaid_rows = navaid_stmt
        .query_map(params![ident], |row| {
            Ok(ResolvedRoutePoint {
                ident: row.get(0)?,
                kind: row.get(1)?,
                lat: row.get(2)?,
                lon: row.get(3)?,
            })
        })
        .map_err(|err| format!("Failed to query navaid candidates {ident}: {err}"))?;
    for row in navaid_rows {
        candidates
            .push(row.map_err(|err| format!("Failed to read navaid candidate {ident}: {err}"))?);
    }

    Ok(candidates)
}

fn find_runway_endpoint_fix(
    conn: &Connection,
    airport_icao: &str,
    ident: &str,
) -> Result<Option<ResolvedRoutePoint>, String> {
    let token = ident.trim().to_uppercase();
    if !token.starts_with("RW") {
        return Ok(None);
    }
    let Some(runway_ident) = extract_runway_ident_from_text(&token) else {
        return Ok(None);
    };

    conn.query_row(
        "
        SELECT ident, lat, lon, heading, length_ft
        FROM runways
        WHERE airport_icao = ?1
          AND ident = ?2
          AND lat IS NOT NULL
          AND lon IS NOT NULL
        ORDER BY source = 'navigraph' DESC, source = 'msfs_stock' DESC
        LIMIT 1
        ",
        params![airport_icao, runway_ident],
        |row| {
            let runway: String = row.get(0)?;
            let lat: f64 = row.get(1)?;
            let lon: f64 = row.get(2)?;
            let heading: Option<f64> = row.get(3)?;
            let length_ft: Option<f64> = row.get(4)?;
            let (lat, lon) = match heading.zip(length_ft) {
                Some((heading, length_ft)) if length_ft > 0.0 => project_point_nm(
                    lat,
                    lon,
                    (heading + 180.0).rem_euclid(360.0),
                    length_ft / 6076.12 / 2.0,
                ),
                _ => (lat, lon),
            };
            Ok(ResolvedRoutePoint {
                ident: format!("RW{runway}"),
                kind: "RUNWAY".to_string(),
                lat,
                lon,
            })
        },
    )
    .optional()
    .map_err(|err| format!("Failed to lookup runway fix {airport_icao} {token}: {err}"))
}

fn resolve_airway_segment(
    conn: &Connection,
    airway_name: &str,
    from: &str,
    to: &str,
) -> Result<Option<Vec<ResolvedRoutePoint>>, String> {
    if let Some(points) = resolve_airway_graph_segment(conn, airway_name, from, to)? {
        return Ok(Some(points));
    }

    if let Some(points) = resolve_direct_airway_edge(conn, from, to)? {
        return Ok(Some(points));
    }

    let mut stmt = conn
        .prepare(
            "
            SELECT fix_ident, lat, lon
            FROM airways
            WHERE name = ?1
            ORDER BY sequence ASC, id ASC
            ",
        )
        .map_err(|err| format!("Failed to prepare airway query: {err}"))?;
    let rows = stmt
        .query_map(params![airway_name], |row| {
            Ok(ResolvedRoutePoint {
                ident: row.get(0)?,
                kind: "WAYPOINT".to_string(),
                lat: row.get(1)?,
                lon: row.get(2)?,
            })
        })
        .map_err(|err| format!("Failed to query airway {airway_name}: {err}"))?;

    let mut points = Vec::new();
    for row in rows {
        points.push(row.map_err(|err| format!("Failed to read airway row: {err}"))?);
    }
    if points.is_empty() {
        return Ok(None);
    }

    let from_idx = points.iter().position(|point| point.ident == from);
    let to_idx = points.iter().position(|point| point.ident == to);
    let Some((from_idx, to_idx)) = from_idx.zip(to_idx) else {
        return Ok(None);
    };

    if from_idx <= to_idx {
        Ok(Some(points[from_idx..=to_idx].to_vec()))
    } else {
        let mut segment = points[to_idx..=from_idx].to_vec();
        segment.reverse();
        Ok(Some(segment))
    }
}

fn resolve_procedure_segment(
    conn: &Connection,
    procedure_name: &str,
    previous: Option<&ResolvedRoutePoint>,
    next_token: Option<&String>,
) -> Result<Option<Vec<ResolvedRoutePoint>>, String> {
    let procedure_type = match conn
        .query_row(
            "
            SELECT type
            FROM procedures
            WHERE name = ?1
            ORDER BY CASE type WHEN 'SID' THEN 0 WHEN 'STAR' THEN 1 ELSE 2 END
            LIMIT 1
            ",
            params![procedure_name],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|err| format!("Failed to lookup procedure {procedure_name}: {err}"))?
    {
        Some(value) => value,
        None => return Ok(None),
    };

    let variants = load_procedure_variants(conn, procedure_name, &procedure_type, None, previous)?;
    let Some(selected) = select_procedure_variant(conn, variants, previous, next_token)? else {
        return Ok(None);
    };
    let mut points = selected.points;
    if points.is_empty() {
        return Ok(None);
    }
    points = trim_repeated_resolved_points(points);

    if let Some(previous) = previous {
        if let Some(start_idx) = points
            .iter()
            .position(|point| point.ident == previous.ident)
        {
            points = points[start_idx..].to_vec();
        } else if procedure_type == "STAR" || procedure_type == "APPROACH" {
            let mut with_previous = vec![previous.clone()];
            with_previous.extend(points);
            points = with_previous;
        }
    }

    if let Some(next_token) = next_token {
        let next_ident = normalize_route_token(next_token);
        if let Some(end_idx) = points.iter().position(|point| point.ident == next_ident) {
            points.truncate(end_idx + 1);
        }
    }

    if points.len() >= 2 {
        Ok(Some(points))
    } else {
        Ok(None)
    }
}

fn force_selected_procedure_segments(
    conn: &Connection,
    route: &mut ResolvedRoute,
    sid: Option<&NavdataProcedureSelection>,
    departure_icao: &str,
    star: Option<&NavdataProcedureSelection>,
    arrival_icao: &str,
    approach: Option<&NavdataProcedureSelection>,
) -> Result<(), String> {
    let mut previous: Option<ResolvedRoutePoint> = None;
    for idx in 0..route.segments.len() {
        let segment_kind = route.segments[idx].kind.clone();
        let selection = match segment_kind.as_str() {
            "SID" => sid,
            "STAR" => star,
            "APPROACH" => approach,
            _ => None,
        };

        if let Some(selection) = selection {
            let selected_name = normalize_route_token(&selection.name);
            let segment_name = route.segments[idx]
                .name
                .as_deref()
                .map(normalize_route_token)
                .unwrap_or_default();

            if selected_name == segment_name {
                let next_hint = route
                    .segments
                    .get(idx + 1)
                    .and_then(|segment| segment.points.first())
                    .map(|point| point.ident.clone());
                if let Some(points) = resolve_selected_procedure_segment(
                    conn,
                    selection,
                    &segment_kind,
                    match segment_kind.as_str() {
                        "SID" => Some(departure_icao),
                        "STAR" | "APPROACH" => Some(arrival_icao),
                        _ => None,
                    },
                    previous.as_ref(),
                    next_hint.as_ref(),
                )? {
                    if let (Some(first), Some(last)) = (points.first(), points.last()) {
                        route.segments[idx].from = first.ident.clone();
                        route.segments[idx].to = last.ident.clone();
                        route.segments[idx].points = points;
                    }
                }
            }
        }

        previous = route.segments[idx].points.last().cloned();
    }

    let mut rebuilt_points = Vec::new();
    for segment in &route.segments {
        for point in &segment.points {
            append_point(&mut rebuilt_points, point);
        }
    }
    route.points = rebuilt_points;
    route.ok = !route.points.is_empty();
    Ok(())
}

fn append_selected_approach_segment(
    conn: &Connection,
    route: &mut ResolvedRoute,
    approach: &NavdataProcedureSelection,
    arrival_icao: &str,
) -> Result<(), String> {
    let selected_name = normalize_route_token(&approach.name);
    if selected_name.is_empty()
        || route.segments.iter().any(|segment| {
            segment.kind == "APPROACH"
                && segment
                    .name
                    .as_deref()
                    .map(normalize_route_token)
                    .is_some_and(|name| name == selected_name)
        })
    {
        return Ok(());
    }

    let previous = route
        .segments
        .last()
        .and_then(|segment| segment.points.last())
        .or_else(|| route.points.last())
        .cloned();
    let Some(points) = resolve_selected_procedure_segment(
        conn,
        approach,
        "APPROACH",
        Some(arrival_icao),
        previous.as_ref(),
        None,
    )?
    else {
        return Ok(());
    };
    let (Some(first), Some(last)) = (points.first(), points.last()) else {
        return Ok(());
    };

    route.segments.push(ResolvedRouteSegment {
        kind: "APPROACH".to_string(),
        name: Some(selected_name),
        from: first.ident.clone(),
        to: last.ident.clone(),
        points,
    });

    let mut rebuilt_points = Vec::new();
    for segment in &route.segments {
        for point in &segment.points {
            append_point(&mut rebuilt_points, point);
        }
    }
    route.points = rebuilt_points;
    route.ok = !route.points.is_empty();
    Ok(())
}

fn procedure_names_for_airport(
    conn: &Connection,
    airport_icao: &str,
    procedure_type: &str,
) -> Result<Vec<String>, String> {
    let mut names = BTreeSet::new();
    let mut stmt = conn
        .prepare(
            "
            SELECT DISTINCT procedure_name
            FROM procedure_points
            WHERE airport_icao = ?1
              AND procedure_type = ?2
            ORDER BY procedure_name ASC
            ",
        )
        .map_err(|err| format!("Failed to prepare airport procedure query: {err}"))?;
    let rows = stmt
        .query_map(params![airport_icao, procedure_type], |row| {
            row.get::<_, String>(0)
        })
        .map_err(|err| format!("Failed to query airport procedures: {err}"))?;
    for row in rows {
        names.insert(row.map_err(|err| format!("Failed to read airport procedure name: {err}"))?);
    }

    Ok(names.into_iter().collect())
}

fn load_procedure_summaries_for_airport(
    conn: &Connection,
    airport_icao: &str,
    procedure_type: &str,
) -> Result<Vec<NavdataProcedureSummary>, String> {
    let mut stmt = conn
        .prepare(
            "
            SELECT procedure_name,
                   variant_key,
                   transition_name,
                   runway_ident,
                   route_kind,
                   sequence,
                   fix_ident
            FROM procedure_points
            WHERE airport_icao = ?1
              AND procedure_type = ?2
            ORDER BY procedure_name ASC, variant_key ASC, sequence ASC, id ASC
            ",
        )
        .map_err(|err| format!("Failed to prepare airport procedure summary query: {err}"))?;
    let rows = stmt
        .query_map(params![airport_icao, procedure_type], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, String>(6)?,
            ))
        })
        .map_err(|err| format!("Failed to query airport procedure summaries: {err}"))?;

    let mut grouped: BTreeMap<String, BTreeMap<String, NavdataProcedureVariantSummary>> =
        BTreeMap::new();
    for row in rows {
        let (
            procedure_name,
            variant_key,
            transition_name,
            runway_ident,
            route_kind,
            _sequence,
            fix_ident,
        ) = row.map_err(|err| format!("Failed to read airport procedure summary row: {err}"))?;
        let variant = grouped
            .entry(procedure_name)
            .or_default()
            .entry(variant_key.clone())
            .or_insert_with(|| NavdataProcedureVariantSummary {
                variant_key,
                transition_name,
                runway_ident,
                route_kind,
                point_count: 0,
                first_fix: None,
                last_fix: None,
                min_distance_nm: None,
            });

        if variant.first_fix.is_none() {
            variant.first_fix = Some(fix_ident.clone());
        }
        variant.last_fix = Some(fix_ident.clone());
        variant.point_count += 1;
    }

    let mut procedures = Vec::new();
    for (name, variants) in grouped {
        let mut variants = variants.into_values().collect::<Vec<_>>();
        if procedure_type == "SID" || procedure_type == "STAR" {
            for variant in &mut variants {
                if variant.transition_name.is_none() {
                    variant.transition_name = if procedure_type == "SID" {
                        variant.last_fix.clone()
                    } else {
                        variant.first_fix.clone()
                    };
                }
            }
        }
        variants.sort_by(|a, b| {
            a.min_distance_nm
                .partial_cmp(&b.min_distance_nm)
                .unwrap_or(Ordering::Equal)
                .then_with(|| a.variant_key.cmp(&b.variant_key))
        });
        variants = dedupe_procedure_variant_summaries(variants);
        procedures.push(NavdataProcedureSummary {
            airport_icao: Some(airport_icao.to_string()),
            name,
            procedure_type: procedure_type.to_string(),
            variants,
        });
    }

    Ok(procedures)
}

fn dedupe_procedure_variant_summaries(
    variants: Vec<NavdataProcedureVariantSummary>,
) -> Vec<NavdataProcedureVariantSummary> {
    let mut deduped = Vec::new();
    let mut seen = BTreeSet::new();
    for variant in variants {
        let key = format!(
            "{}:{}:{}:{}:{}:{}",
            variant.transition_name.as_deref().unwrap_or(""),
            variant.runway_ident.as_deref().unwrap_or(""),
            variant.route_kind,
            variant.first_fix.as_deref().unwrap_or(""),
            variant.last_fix.as_deref().unwrap_or(""),
            variant.point_count
        );
        if seen.insert(key) {
            deduped.push(variant);
        }
    }
    deduped
}

fn collect_procedure_list_debug(
    conn: &Connection,
    db_path: &Path,
    airport_icao: &str,
    procedure_type: &str,
    airport: Option<&ResolvedRoutePoint>,
    strict_points_before_backfill: usize,
    strict_variants_before_backfill: usize,
    strict_points_after_backfill: usize,
    strict_variants_after_backfill: usize,
    returned_procedures: usize,
    returned_variants: usize,
    include_nearest: bool,
) -> Result<NavdataProcedureListDebug, String> {
    Ok(NavdataProcedureListDebug {
        database_path: db_path.display().to_string(),
        schema_version: meta_get(conn, "schema_version")
            .map_err(|err| format!("Failed to read navdata schema version: {err}"))?,
        airport_found: airport.is_some(),
        airport_lat: airport.map(|point| point.lat),
        airport_lon: airport.map(|point| point.lon),
        total_points: count_table(conn, "procedure_points").unwrap_or(0),
        total_variants: 0,
        type_points: count_procedure_points_for_type(conn, procedure_type)?,
        type_variants: count_procedure_variants_for_type(conn, procedure_type)?,
        type_unowned_points: count_unowned_procedure_points_for_type(conn, procedure_type)?,
        strict_points_before_backfill,
        strict_variants_before_backfill,
        strict_points_after_backfill,
        strict_variants_after_backfill,
        strict_procedure_names_after_backfill: procedure_names_for_airport(
            conn,
            airport_icao,
            procedure_type,
        )?
        .len(),
        returned_procedures,
        returned_variants,
        ownership_top: Vec::new(),
        nearest_variants: match (include_nearest, airport) {
            (false, _) => Vec::new(),
            (true, Some(airport)) => {
                nearest_procedure_variants_to_airport(conn, airport, procedure_type, 16)?
            }
            (true, None) => Vec::new(),
        },
    })
}

fn count_procedure_points_for_type(
    conn: &Connection,
    procedure_type: &str,
) -> Result<usize, String> {
    conn.query_row(
        "SELECT COUNT(*) FROM procedure_points WHERE procedure_type = ?1",
        params![procedure_type],
        |row| row.get::<_, i64>(0),
    )
    .map(|value| value as usize)
    .map_err(|err| format!("Failed to count procedure points for {procedure_type}: {err}"))
}

fn count_procedure_variants_for_type(
    conn: &Connection,
    procedure_type: &str,
) -> Result<usize, String> {
    conn.query_row(
        "
        SELECT COUNT(*)
        FROM (
          SELECT airport_icao, procedure_name, variant_key
          FROM procedure_points
          WHERE procedure_type = ?1
          GROUP BY airport_icao, procedure_name, variant_key
        )
        ",
        params![procedure_type],
        |row| row.get::<_, i64>(0),
    )
    .map(|value| value as usize)
    .map_err(|err| format!("Failed to count procedure variants for {procedure_type}: {err}"))
}

fn count_unowned_procedure_points_for_type(
    conn: &Connection,
    procedure_type: &str,
) -> Result<usize, String> {
    conn.query_row(
        "SELECT COUNT(*) FROM procedure_points WHERE procedure_type = ?1 AND airport_icao IS NULL",
        params![procedure_type],
        |row| row.get::<_, i64>(0),
    )
    .map(|value| value as usize)
    .map_err(|err| format!("Failed to count unowned procedure points for {procedure_type}: {err}"))
}

fn count_procedure_points_for_airport(
    conn: &Connection,
    airport_icao: &str,
    procedure_type: &str,
) -> Result<usize, String> {
    conn.query_row(
        "SELECT COUNT(*) FROM procedure_points WHERE airport_icao = ?1 AND procedure_type = ?2",
        params![airport_icao, procedure_type],
        |row| row.get::<_, i64>(0),
    )
    .map(|value| value as usize)
    .map_err(|err| {
        format!(
            "Failed to count airport procedure points for {airport_icao} {procedure_type}: {err}"
        )
    })
}

fn count_procedure_variants_for_airport(
    conn: &Connection,
    airport_icao: &str,
    procedure_type: &str,
) -> Result<usize, String> {
    conn.query_row(
        "
        SELECT COUNT(*)
        FROM (
          SELECT procedure_name, variant_key
          FROM procedure_points
          WHERE airport_icao = ?1
            AND procedure_type = ?2
          GROUP BY procedure_name, variant_key
        )
        ",
        params![airport_icao, procedure_type],
        |row| row.get::<_, i64>(0),
    )
    .map(|value| value as usize)
    .map_err(|err| {
        format!(
            "Failed to count airport procedure variants for {airport_icao} {procedure_type}: {err}"
        )
    })
}

fn nearest_procedure_variants_to_airport(
    conn: &Connection,
    airport: &ResolvedRoutePoint,
    procedure_type: &str,
    limit: usize,
) -> Result<Vec<NavdataProcedureNearestVariantDebug>, String> {
    #[derive(Debug, Clone)]
    struct Candidate {
        procedure_name: String,
        variant_key: String,
        current_airport_icao: Option<String>,
        transition_name: Option<String>,
        runway_ident: Option<String>,
        first_fix: Option<String>,
        last_fix: Option<String>,
        point_count: usize,
        min_distance_nm: f64,
    }

    let mut stmt = conn
        .prepare(
            "
            SELECT airport_icao,
                   procedure_name,
                   variant_key,
                   transition_name,
                   runway_ident,
                   sequence,
                   fix_ident
            FROM procedure_points
            WHERE procedure_type = ?1
            ORDER BY procedure_name ASC, variant_key ASC, sequence ASC, id ASC
            ",
        )
        .map_err(|err| format!("Failed to prepare nearest procedure debug query: {err}"))?;
    let rows = stmt
        .query_map(params![procedure_type], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, String>(6)?,
            ))
        })
        .map_err(|err| format!("Failed to query nearest procedure debug rows: {err}"))?;

    let mut context = ProcedureOwnershipContext {
        airports: Vec::new(),
        fix_candidates: HashMap::new(),
    };
    let mut variants: BTreeMap<(String, String), Candidate> = BTreeMap::new();
    for row in rows {
        let (
            current_airport_icao,
            procedure_name,
            variant_key,
            transition_name,
            runway_ident,
            _sequence,
            fix_ident,
        ) = row.map_err(|err| format!("Failed to read nearest procedure debug row: {err}"))?;
        let entry = variants
            .entry((procedure_name.clone(), variant_key.clone()))
            .or_insert_with(|| Candidate {
                procedure_name,
                variant_key,
                current_airport_icao,
                transition_name,
                runway_ident,
                first_fix: None,
                last_fix: None,
                point_count: 0,
                min_distance_nm: f64::INFINITY,
            });

        if entry.first_fix.is_none() {
            entry.first_fix = Some(fix_ident.clone());
        }
        entry.last_fix = Some(fix_ident.clone());
        entry.point_count += 1;

        for point in find_fix_candidates_cached(conn, &mut context, &fix_ident)? {
            let distance = haversine_nm(airport.lat, airport.lon, point.lat, point.lon);
            if distance < entry.min_distance_nm {
                entry.min_distance_nm = distance;
            }
        }
    }

    let mut values = variants
        .into_values()
        .filter(|candidate| candidate.min_distance_nm.is_finite())
        .collect::<Vec<_>>();
    values.sort_by(|a, b| {
        a.min_distance_nm
            .partial_cmp(&b.min_distance_nm)
            .unwrap_or(Ordering::Equal)
            .then_with(|| a.procedure_name.cmp(&b.procedure_name))
            .then_with(|| a.variant_key.cmp(&b.variant_key))
    });

    Ok(values
        .into_iter()
        .take(limit)
        .map(|candidate| NavdataProcedureNearestVariantDebug {
            procedure_name: candidate.procedure_name,
            variant_key: candidate.variant_key,
            current_airport_icao: candidate.current_airport_icao,
            transition_name: candidate.transition_name,
            runway_ident: candidate.runway_ident,
            first_fix: candidate.first_fix,
            last_fix: candidate.last_fix,
            point_count: candidate.point_count,
            min_distance_nm: (candidate.min_distance_nm * 10.0).round() / 10.0,
        })
        .collect())
}

fn resolve_selected_procedure_segment(
    conn: &Connection,
    selection: &NavdataProcedureSelection,
    procedure_type: &str,
    airport_icao: Option<&str>,
    previous: Option<&ResolvedRoutePoint>,
    next_token: Option<&String>,
) -> Result<Option<Vec<ResolvedRoutePoint>>, String> {
    let procedure_name = normalize_route_token(&selection.name);
    let airport_icao = airport_icao
        .map(normalize_route_token)
        .filter(|value| !value.is_empty());
    let mut variants = load_procedure_variants(
        conn,
        &procedure_name,
        procedure_type,
        airport_icao.as_deref(),
        previous,
    )?;
    variants.retain(|variant| procedure_variant_matches_selection(variant, selection));

    let Some(selected) = select_procedure_variant(conn, variants, previous, next_token)? else {
        return Ok(None);
    };
    let mut points = trim_repeated_resolved_points(selected.points);
    if points.is_empty() {
        return Ok(None);
    }

    if let Some(previous) = previous {
        if let Some(start_idx) = points
            .iter()
            .position(|point| point.ident == previous.ident)
        {
            points = points[start_idx..].to_vec();
        } else if procedure_type == "STAR" || procedure_type == "APPROACH" {
            let mut with_previous = vec![previous.clone()];
            with_previous.extend(points);
            points = with_previous;
        }
    }

    if let Some(next_token) = next_token {
        let next_ident = normalize_route_token(next_token);
        if let Some(end_idx) = points.iter().position(|point| point.ident == next_ident) {
            points.truncate(end_idx + 1);
        }
    }

    if points.len() >= 2 {
        Ok(Some(points))
    } else {
        Ok(None)
    }
}

fn procedure_variant_matches_selection(
    variant: &ProcedureVariant,
    selection: &NavdataProcedureSelection,
) -> bool {
    if let Some(expected) = selection
        .variant_key
        .as_deref()
        .map(normalize_route_token)
        .filter(|value| !value.is_empty())
    {
        if normalize_route_token(&variant.variant_key) != expected {
            return false;
        }
    }

    if let Some(expected) = selection
        .transition_name
        .as_deref()
        .map(normalize_route_token)
        .filter(|value| !value.is_empty())
    {
        let transition_matches = variant
            .transition_name
            .as_deref()
            .map(normalize_route_token)
            .is_some_and(|value| value == expected);
        let point_matches = variant.points.iter().any(|point| point.ident == expected);
        if !transition_matches && !point_matches {
            return false;
        }
    }

    if let Some(expected) = selection
        .runway_ident
        .as_deref()
        .map(normalize_route_token)
        .filter(|value| !value.is_empty())
    {
        let runway_matches = variant
            .runway_ident
            .as_deref()
            .map(normalize_route_token)
            .is_some_and(|value| value == expected);
        if !runway_matches {
            return false;
        }
    }

    true
}

fn load_procedure_variants(
    conn: &Connection,
    procedure_name: &str,
    procedure_type: &str,
    airport_icao: Option<&str>,
    previous: Option<&ResolvedRoutePoint>,
) -> Result<Vec<ProcedureVariant>, String> {
    let mut stmt = conn
        .prepare(
            "
            SELECT variant_key,
                   transition_name,
                   runway_ident,
                   route_kind,
                   fix_ident
            FROM procedure_points
            WHERE procedure_name = ?1
              AND procedure_type = ?2
              AND (?3 IS NULL OR airport_icao = ?3)
            ORDER BY variant_key ASC, sequence ASC, id ASC
            ",
        )
        .map_err(|err| format!("Failed to prepare procedure query {procedure_name}: {err}"))?;
    let rows = stmt
        .query_map(
            params![procedure_name, procedure_type, airport_icao],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                ))
            },
        )
        .map_err(|err| format!("Failed to query procedure {procedure_name}: {err}"))?;

    let mut raw_variants: BTreeMap<String, (Option<String>, Option<String>, String, Vec<String>)> =
        BTreeMap::new();
    for row in rows {
        let (variant_key, transition_name, runway_ident, route_kind, fix_ident) =
            row.map_err(|err| format!("Failed to read procedure row: {err}"))?;
        let entry = raw_variants.entry(variant_key).or_insert((
            transition_name,
            runway_ident,
            route_kind,
            Vec::new(),
        ));
        if entry
            .3
            .last()
            .map(|last| last == &fix_ident)
            .unwrap_or(false)
        {
            continue;
        }
        entry.3.push(fix_ident);
    }

    let mut variants = Vec::new();
    let airport_reference = match airport_icao {
        Some(icao) => find_fix(conn, icao)?,
        None => None,
    };
    let max_procedure_fix_distance_nm = match procedure_type {
        "SID" => Some(450.0),
        "STAR" => Some(550.0),
        "APPROACH" => Some(120.0),
        _ => airport_reference.as_ref().map(|_| 550.0),
    };
    for (variant_key, (transition_name, runway_ident, route_kind, fixes)) in raw_variants {
        let mut points = Vec::new();
        let mut reference = previous.cloned().or_else(|| airport_reference.clone());
        for ident in fixes {
            let mut point = find_fix_with_context(
                conn,
                &ident,
                reference.as_ref(),
                airport_reference.as_ref(),
                max_procedure_fix_distance_nm,
            )?;
            if point.is_none() {
                if let Some(icao) = airport_icao {
                    point = find_runway_endpoint_fix(conn, icao, &ident)?;
                }
            }
            if let Some(mut point) = point {
                point.kind = procedure_type.to_string();
                append_point(&mut points, &point);
                reference = Some(point);
            }
        }
        points = trim_repeated_resolved_points(points);
        if points.len() >= 2 {
            variants.push(ProcedureVariant {
                variant_key,
                transition_name,
                runway_ident,
                route_kind,
                points,
            });
        }
    }

    Ok(variants)
}

fn select_procedure_variant(
    conn: &Connection,
    variants: Vec<ProcedureVariant>,
    previous: Option<&ResolvedRoutePoint>,
    next_token: Option<&String>,
) -> Result<Option<ProcedureVariant>, String> {
    if variants.is_empty() {
        return Ok(None);
    }

    let next_point = match next_token {
        Some(token) => find_fix(conn, token)?,
        None => None,
    };

    let mut scored = variants
        .into_iter()
        .map(|variant| {
            let mut score = 0.0;
            if let Some(previous) = previous {
                if let Some(idx) = variant
                    .points
                    .iter()
                    .position(|point| point.ident == previous.ident)
                {
                    score -= 800.0;
                    score += idx as f64;
                } else if let Some(first) = variant.points.first() {
                    score += haversine_nm(previous.lat, previous.lon, first.lat, first.lon);
                }

                if variant
                    .transition_name
                    .as_deref()
                    .is_some_and(|transition| transition == previous.ident)
                {
                    score -= 250.0;
                }
            }

            if let Some(next_point) = next_point.as_ref() {
                if let Some(idx) = variant
                    .points
                    .iter()
                    .position(|point| point.ident == next_point.ident)
                {
                    score -= 700.0;
                    score += (variant.points.len().saturating_sub(idx)) as f64 * 0.1;
                } else if let Some(last) = variant.points.last() {
                    score +=
                        haversine_nm(last.lat, last.lon, next_point.lat, next_point.lon) * 0.35;
                }

                if variant
                    .runway_ident
                    .as_deref()
                    .is_some_and(|runway| runway == next_point.ident)
                {
                    score -= 120.0;
                }
            }

            if variant.route_kind == "UNKNOWN" {
                score += 5.0;
            }
            if variant.variant_key == "V000" {
                score -= 0.1;
            }
            score += variant.points.len() as f64 * 0.01;
            (score, variant)
        })
        .collect::<Vec<_>>();

    scored.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(Ordering::Equal));
    Ok(scored.into_iter().next().map(|(_, variant)| variant))
}

fn trim_repeated_resolved_points(points: Vec<ResolvedRoutePoint>) -> Vec<ResolvedRoutePoint> {
    let len = points.len();
    if len < 4 || len % 2 != 0 {
        return points;
    }

    let half = len / 2;
    let repeated = (0..half).all(|idx| {
        points[idx].ident == points[idx + half].ident
            && (points[idx].lat - points[idx + half].lat).abs() < 0.000001
            && (points[idx].lon - points[idx + half].lon).abs() < 0.000001
    });

    if repeated {
        points.into_iter().take(half).collect()
    } else {
        points
    }
}

fn procedure_exists(conn: &Connection, procedure_name: &str) -> Result<bool, String> {
    conn.query_row(
        "
        SELECT 1
        FROM procedures
        WHERE name = ?1
        LIMIT 1
        ",
        params![procedure_name],
        |_| Ok(()),
    )
    .optional()
    .map(|value| value.is_some())
    .map_err(|err| format!("Failed to lookup procedure {procedure_name}: {err}"))
}

fn resolve_direct_airway_edge(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<Option<Vec<ResolvedRoutePoint>>, String> {
    let mut stmt = match conn.prepare(
        "
        SELECT from_ident, to_ident, from_lat, from_lon
        FROM airway_edges
        WHERE (from_ident = ?1 AND to_ident = ?2)
           OR (from_ident = ?2 AND to_ident = ?1)
        LIMIT 2
        ",
    ) {
        Ok(stmt) => stmt,
        Err(_) => return Ok(None),
    };
    let rows = stmt
        .query_map(params![from, to], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<f64>>(2)?,
                row.get::<_, Option<f64>>(3)?,
            ))
        })
        .map_err(|err| format!("Failed to query direct airway edge {from}->{to}: {err}"))?;

    let mut points_by_ident = BTreeMap::new();
    let mut found_connection = false;
    for row in rows {
        let (from_ident, to_ident, from_lat, from_lon) =
            row.map_err(|err| format!("Failed to read direct airway edge row: {err}"))?;
        if (from_ident == from && to_ident == to) || (from_ident == to && to_ident == from) {
            found_connection = true;
        }
        if let Some((lat, lon)) = from_lat.zip(from_lon) {
            points_by_ident.insert(
                from_ident.clone(),
                ResolvedRoutePoint {
                    ident: from_ident,
                    kind: "WAYPOINT".to_string(),
                    lat,
                    lon,
                },
            );
        }
    }

    if !found_connection {
        return Ok(None);
    }

    let from_point = match points_by_ident.get(from).cloned() {
        Some(point) => point,
        None => match find_fix(conn, from)? {
            Some(point) => point,
            None => return Ok(None),
        },
    };
    let to_point = match points_by_ident.get(to).cloned() {
        Some(point) => point,
        None => match find_fix(conn, to)? {
            Some(point) => point,
            None => return Ok(None),
        },
    };

    Ok(Some(vec![from_point, to_point]))
}

fn resolve_airway_graph_segment(
    conn: &Connection,
    airway_name: &str,
    from: &str,
    to: &str,
) -> Result<Option<Vec<ResolvedRoutePoint>>, String> {
    use std::collections::BTreeMap as Map;

    #[derive(Debug, Clone)]
    struct GraphEdge {
        to: String,
    }

    let mut adjacency: Map<String, Vec<GraphEdge>> = Map::new();
    let mut point_by_ident: Map<String, ResolvedRoutePoint> = Map::new();
    let mut stmt = match conn.prepare(
        "
        SELECT from_ident, to_ident, from_lat, from_lon
        FROM airway_edges
        WHERE name = ?1
        ",
    ) {
        Ok(stmt) => stmt,
        Err(_) => return Ok(None),
    };
    let rows = stmt
        .query_map(params![airway_name], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<f64>>(2)?,
                row.get::<_, Option<f64>>(3)?,
            ))
        })
        .map_err(|err| format!("Failed to query airway edge {airway_name}: {err}"))?;

    for row in rows {
        let (from_ident, to_ident, from_lat, from_lon) =
            row.map_err(|err| format!("Failed to read airway edge row: {err}"))?;
        if let Some((lat, lon)) = from_lat.zip(from_lon) {
            point_by_ident
                .entry(from_ident.clone())
                .or_insert(ResolvedRoutePoint {
                    ident: from_ident.clone(),
                    kind: "WAYPOINT".to_string(),
                    lat,
                    lon,
                });
        }
        adjacency
            .entry(from_ident)
            .or_default()
            .push(GraphEdge { to: to_ident });
    }

    if !adjacency.contains_key(from) || !adjacency.contains_key(to) {
        return Ok(None);
    }

    let mut distance: Map<String, f64> = Map::new();
    let mut previous: Map<String, Option<String>> = Map::new();
    let mut open = vec![from.to_string()];
    distance.insert(from.to_string(), 0.0);
    previous.insert(from.to_string(), None);

    while !open.is_empty() {
        open.sort_by(|a, b| {
            let da = distance.get(a).copied().unwrap_or(f64::INFINITY);
            let db = distance.get(b).copied().unwrap_or(f64::INFINITY);
            db.partial_cmp(&da).unwrap_or(std::cmp::Ordering::Equal)
        });
        let current = open.pop().unwrap();
        if current == to {
            break;
        }
        let current_point = match point_by_ident.get(&current).cloned() {
            Some(point) => point,
            None => match find_fix(conn, &current)? {
                Some(point) => point,
                None => continue,
            },
        };
        let current_distance = distance.get(&current).copied().unwrap_or(f64::INFINITY);

        for edge in adjacency.get(&current).cloned().unwrap_or_default() {
            let next = edge.to;
            let next_point = match point_by_ident.get(&next).cloned() {
                Some(point) => point,
                None => match find_fix(conn, &next)? {
                    Some(point) => point,
                    None => continue,
                },
            };
            let segment_distance = haversine_nm(
                current_point.lat,
                current_point.lon,
                next_point.lat,
                next_point.lon,
            );
            if segment_distance > 900.0 {
                continue;
            }
            let next_distance = current_distance + segment_distance;
            if next_distance >= distance.get(&next).copied().unwrap_or(f64::INFINITY) {
                continue;
            }
            previous.insert(next.clone(), Some(current.clone()));
            distance.insert(next.clone(), next_distance);
            if !open.iter().any(|item| item == &next) {
                open.push(next);
            }
        }
    }

    if !previous.contains_key(to) {
        return Ok(None);
    }

    let mut idents = Vec::new();
    let mut current = to.to_string();
    idents.push(current.clone());
    while let Some(Some(prev)) = previous.get(&current) {
        current = prev.clone();
        idents.push(current.clone());
    }
    idents.reverse();

    let mut points = Vec::new();
    for ident in idents {
        if let Some(point) = point_by_ident.get(&ident).cloned() {
            points.push(point);
        } else if let Some(point) = find_fix(conn, &ident)? {
            points.push(point);
        }
    }

    if points.len() >= 2 {
        Ok(Some(points))
    } else {
        Ok(None)
    }
}

fn haversine_nm(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let radius_nm = 3440.065_f64;
    let d_lat = (lat2 - lat1).to_radians();
    let d_lon = (lon2 - lon1).to_radians();
    let lat1 = lat1.to_radians();
    let lat2 = lat2.to_radians();
    let a = (d_lat / 2.0).sin().powi(2) + lat1.cos() * lat2.cos() * (d_lon / 2.0).sin().powi(2);
    let c = 2.0 * a.sqrt().atan2((1.0 - a).sqrt());
    radius_nm * c
}

fn project_point_nm(lat: f64, lon: f64, bearing_deg: f64, distance_nm: f64) -> (f64, f64) {
    let radius_nm = 3440.065_f64;
    let angular_distance = distance_nm / radius_nm;
    let bearing = bearing_deg.to_radians();
    let lat1 = lat.to_radians();
    let lon1 = lon.to_radians();
    let lat2 = (lat1.sin() * angular_distance.cos()
        + lat1.cos() * angular_distance.sin() * bearing.cos())
    .asin();
    let lon2 = lon1
        + (bearing.sin() * angular_distance.sin() * lat1.cos())
            .atan2(angular_distance.cos() - lat1.sin() * lat2.sin());
    let lon2 = (lon2.to_degrees() + 540.0).rem_euclid(360.0) - 180.0;
    (lat2.to_degrees(), lon2)
}

fn append_point(points: &mut Vec<ResolvedRoutePoint>, point: &ResolvedRoutePoint) {
    if points
        .last()
        .map(|last| {
            last.ident == point.ident
                && (last.lat - point.lat).abs() < f64::EPSILON
                && (last.lon - point.lon).abs() < f64::EPSILON
        })
        .unwrap_or(false)
    {
        return;
    }
    points.push(point.clone());
}

fn push_unique_adjacent(parts: &mut Vec<String>, token: String) {
    if parts.last().map(|last| last == &token).unwrap_or(false) {
        return;
    }
    parts.push(token);
}

fn strip_structured_route_boundary_tokens(
    route_tokens: &mut Vec<String>,
    sid: Option<&NavdataProcedureSelection>,
    star: Option<&NavdataProcedureSelection>,
    approach: Option<&NavdataProcedureSelection>,
) {
    if let Some(sid) = sid {
        for token in [
            Some(normalize_route_token(&sid.name)),
            sid.transition_name.as_deref().map(normalize_route_token),
        ]
        .into_iter()
        .flatten()
        .filter(|token| !token.is_empty())
        {
            if route_tokens
                .first()
                .map(|first| first == &token)
                .unwrap_or(false)
            {
                route_tokens.remove(0);
            }
        }
    }

    if let Some(star) = star {
        for token in [
            Some(normalize_route_token(&star.name)),
            star.transition_name.as_deref().map(normalize_route_token),
        ]
        .into_iter()
        .flatten()
        .filter(|token| !token.is_empty())
        {
            if route_tokens
                .last()
                .map(|last| last == &token)
                .unwrap_or(false)
            {
                route_tokens.pop();
            }
        }
    }

    if let Some(approach) = approach {
        for token in [
            Some(normalize_route_token(&approach.name)),
            approach
                .transition_name
                .as_deref()
                .map(normalize_route_token),
        ]
        .into_iter()
        .flatten()
        .filter(|token| !token.is_empty())
        {
            if route_tokens
                .last()
                .map(|last| last == &token)
                .unwrap_or(false)
            {
                route_tokens.pop();
            }
        }
    }
}

fn push_procedure_selection_as_route_tokens(
    parts: &mut Vec<String>,
    selection: &NavdataProcedureSelection,
    is_sid: bool,
) {
    let name = normalize_route_token(&selection.name);
    let transition = selection
        .transition_name
        .as_deref()
        .map(normalize_route_token)
        .filter(|token| !token.is_empty());

    // Existing route syntax is DEP SID TRANSITION for departures, and TRANSITION STAR ARR for arrivals.
    // variantKey/runwayIdent are carried in the API shape for the next parser pass; they do not have
    // stable runway ownership in the current first-pass BGL index yet.
    if is_sid {
        if !name.is_empty() {
            push_unique_adjacent(parts, name);
        }
        if let Some(transition) = transition {
            push_unique_adjacent(parts, transition);
        }
    } else {
        if let Some(transition) = transition {
            push_unique_adjacent(parts, transition);
        }
        if !name.is_empty() {
            push_unique_adjacent(parts, name);
        }
    }
}

fn normalize_route_token(token: &str) -> String {
    let token = token.trim().to_uppercase();
    let token = token.split('/').next().unwrap_or(&token).trim();
    token.to_string()
}

fn parse_route_coordinate_point(token: &str) -> Option<ResolvedRoutePoint> {
    let ident = normalize_route_token(token);
    if ident.len() < 5 || !ident.chars().all(|ch| ch.is_ascii_alphanumeric()) {
        return None;
    }

    if let Some(ns_index) = ident.find(|ch| matches!(ch, 'N' | 'S')) {
        if ns_index > 0 {
            let ns = ident.as_bytes().get(ns_index).copied()? as char;
            let rest = &ident[ns_index + 1..];
            if let Some(ew_offset) = rest.find(|ch| matches!(ch, 'E' | 'W')) {
                let ew_index = ns_index + 1 + ew_offset;
                if ew_index + 1 != ident.len() {
                    return None;
                }
                let lat = parse_coordinate_component(&ident[..ns_index], 2, ns)?;
                let lon = parse_coordinate_component(
                    &ident[ns_index + 1..ew_index],
                    3,
                    ident.as_bytes().get(ew_index).copied()? as char,
                )?;
                return coordinate_point(ident, lat, lon);
            }
        }
    }

    let first = ident.chars().next()?;
    if matches!(first, 'N' | 'S') {
        let rest = &ident[1..];
        if let Some(ew_offset) = rest.find(|ch| matches!(ch, 'E' | 'W')) {
            let ew_index = 1 + ew_offset;
            let lat = parse_coordinate_component(&ident[1..ew_index], 2, first)?;
            let lon = parse_coordinate_component(
                &ident[ew_index + 1..],
                3,
                ident.as_bytes().get(ew_index).copied()? as char,
            )?;
            return coordinate_point(ident, lat, lon);
        }
    }

    None
}

fn parse_coordinate_component(value: &str, degree_digits: usize, hemisphere: char) -> Option<f64> {
    if value.len() != degree_digits
        && value.len() != degree_digits + 2
        && value.len() != degree_digits + 4
        || !value.chars().all(|ch| ch.is_ascii_digit())
    {
        return None;
    }

    let degrees = value.get(..degree_digits)?.parse::<f64>().ok()?;
    let minutes = if value.len() >= degree_digits + 2 {
        value
            .get(degree_digits..degree_digits + 2)?
            .parse::<f64>()
            .ok()?
    } else {
        0.0
    };
    let seconds = if value.len() >= degree_digits + 4 {
        value
            .get(degree_digits + 2..degree_digits + 4)?
            .parse::<f64>()
            .ok()?
    } else {
        0.0
    };
    if minutes >= 60.0 || seconds >= 60.0 {
        return None;
    }

    let limit = if matches!(hemisphere, 'N' | 'S') {
        90.0
    } else {
        180.0
    };
    let coordinate = degrees + minutes / 60.0 + seconds / 3600.0;
    if coordinate > limit {
        return None;
    }
    Some(if matches!(hemisphere, 'S' | 'W') {
        -coordinate
    } else {
        coordinate
    })
}

fn coordinate_point(ident: String, lat: f64, lon: f64) -> Option<ResolvedRoutePoint> {
    if lat.abs() > 90.0 || lon.abs() > 180.0 {
        return None;
    }
    Some(ResolvedRoutePoint {
        ident,
        kind: "COORDINATE".to_string(),
        lat,
        lon,
    })
}

fn is_airway_token(token: &str) -> bool {
    let token = token.trim();
    token.len() >= 2
        && token.len() <= 8
        && token.chars().any(|ch| ch.is_ascii_digit())
        && token.chars().all(|ch| ch.is_ascii_alphanumeric())
}

fn fix_not_found(token: &str) -> RouteWarning {
    RouteWarning {
        code: "FIX_NOT_FOUND".to_string(),
        token: Some(token.to_string()),
        message: format!("Fix {token} was not found in the local navdata index."),
    }
}

fn fix_too_far_for_dct(
    token: &str,
    previous: &ResolvedRoutePoint,
    point: &ResolvedRoutePoint,
) -> RouteWarning {
    RouteWarning {
        code: "FIX_TOO_FAR_FOR_DCT".to_string(),
        token: Some(token.to_string()),
        message: format!(
            "Skipped {token}: resolved candidate is {:.0}nm from {}, and no airway/procedure segment supports that jump.",
            haversine_nm(previous.lat, previous.lon, point.lat, point.lon),
            previous.ident
        ),
    }
}

fn is_unsupported_dct_jump(previous: &ResolvedRoutePoint, point: &ResolvedRoutePoint) -> bool {
    if previous.ident == point.ident || point.kind == "AIRPORT" || point.kind == "COORDINATE" {
        return false;
    }
    haversine_nm(previous.lat, previous.lon, point.lat, point.lon) > MAX_UNSUPPORTED_DCT_DISTANCE_NM
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_close(actual: f64, expected: f64) {
        assert!(
            (actual - expected).abs() < 0.000_001,
            "expected {expected}, got {actual}"
        );
    }

    #[test]
    fn decodes_msfs2024_long_icao() {
        assert_eq!(
            decode_bgl_icao_long(0x0000_0001_0385_7545),
            Some("ULTIN".to_string())
        );
    }

    #[test]
    #[ignore = "requires CIALLO_NAVDATA_TEST_BGL to point to a local Navigraph BGL"]
    fn parses_external_msfs2024_procedure_fixture() {
        let path = env::var("CIALLO_NAVDATA_TEST_BGL").expect("CIALLO_NAVDATA_TEST_BGL");
        let bytes = fs::read(&path).expect("read external BGL fixture");
        let data = parse_bgl_navdata(Path::new(&path), &bytes, &mut Vec::new());
        assert!(!data.airports.is_empty(), "fixture should contain airports");
        assert!(
            !data.runways.is_empty(),
            "fixture should expose runway choices"
        );
        assert!(
            !data.procedure_points.is_empty(),
            "fixture should contain procedure variants"
        );
        assert!(
            data.procedure_points
                .iter()
                .any(|point| point.transition_name.is_some()),
            "fixture should contain TRANS/VIA variants"
        );
    }

    #[test]
    fn extracts_airac_cycle_from_navdata_text() {
        assert_eq!(
            extract_cycle("Navigraph AIRAC cycle 2606"),
            Some("2606".to_string())
        );
        assert_eq!(
            extract_cycle("package_version 1.0.2504"),
            Some("2504".to_string())
        );
        assert_eq!(
            extract_cycle("Microsoft Flight Simulator 2024 Navigraph AIRAC 2606"),
            Some("2606".to_string())
        );
    }

    #[test]
    fn rejects_simulator_years_as_airac_cycles() {
        assert_eq!(extract_cycle("Microsoft Flight Simulator 2024"), None);
        assert_eq!(extract_cycle("release 2020 edition"), None);
    }

    #[test]
    fn parses_msfs2024_airport_record_type() {
        let mut bytes = vec![0u8; 192];
        let record_offset = 32usize;
        let record_size = 128u32;
        bytes[4..8].copy_from_slice(&1u32.to_le_bytes());
        bytes[8..12].copy_from_slice(&(record_offset as u32).to_le_bytes());
        bytes[12..16].copy_from_slice(&record_size.to_le_bytes());
        bytes[record_offset..record_offset + 2].copy_from_slice(&0x113u16.to_le_bytes());
        bytes[record_offset + 2..record_offset + 6].copy_from_slice(&record_size.to_le_bytes());
        bytes[record_offset + 12..record_offset + 16]
            .copy_from_slice(&0x2821_81efu32.to_le_bytes());
        bytes[record_offset + 16..record_offset + 20]
            .copy_from_slice(&0x0a4c_88d8u32.to_le_bytes());
        let marker = b"TT:AIRPORTLR.ZBAA.name";
        bytes[record_offset + 72..record_offset + 72 + marker.len()].copy_from_slice(marker);

        let mut data = ParsedFileData::default();
        parse_bgl_airport_section(&bytes, 0, 1, &mut data);

        assert_eq!(data.airports.len(), 1);
        assert_eq!(data.airports[0].icao, "ZBAA");
    }

    #[test]
    fn scans_nested_msfs2024_community_navdata_package() {
        let root = env::temp_dir().join(format!("ciallo-navdata-scan-{}", uuid::Uuid::new_v4()));
        let installed_path = root.join("Community");
        let base_path = installed_path.join("Community").join("navigraph-nav-base");
        let package_path = installed_path.join("Community").join("navigraph-nav-jepp");
        fs::create_dir_all(base_path.join("ContentInfo").join("navigraph-navdata"))
            .expect("create nested base cycle info");
        fs::write(
            base_path.join("manifest.json"),
            r#"{"title":"AIRAC Cycle Base","creator":"Navigraph"}"#,
        )
        .expect("write base manifest");
        fs::write(base_path.join("layout.json"), "[]").expect("write base layout");
        fs::write(
            base_path
                .join("ContentInfo")
                .join("navigraph-navdata")
                .join("cycle.json"),
            r#"{"Cycle":"2606","Revision":3}"#,
        )
        .expect("write base cycle");
        fs::create_dir_all(&package_path).expect("create nested navdata package");
        fs::write(
            package_path.join("manifest.json"),
            r#"{"title":"AIRAC Cycle 2606 rev.3","creator":"Navigraph"}"#,
        )
        .expect("write manifest");
        fs::write(package_path.join("layout.json"), "[]").expect("write layout");

        let mut warnings = Vec::new();
        let packages = scan_packages_path(&installed_path, &mut warnings);
        let package = packages
            .iter()
            .find(|package| package.path == package_path.display().to_string())
            .expect("nested Navigraph package");
        let base = packages
            .iter()
            .find(|package| package.path == base_path.display().to_string())
            .expect("nested Navigraph base package");

        assert_eq!(package.source, NavdataSourceKind::Navigraph);
        assert_eq!(package.cycle.as_deref(), Some("2606"));
        assert_eq!(base.cycle.as_deref(), Some("2606"));

        let related = packages_for_indexing(package, &packages);
        let related_paths = related
            .iter()
            .map(|package| package.path.as_str())
            .collect::<Vec<_>>();
        assert!(related_paths.contains(&base.path.as_str()));
        assert!(related_paths.contains(&package.path.as_str()));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn parses_compact_oceanic_coordinates() {
        let point = parse_route_coordinate_point("5530N02000W").expect("coordinate");
        assert_eq!(point.ident, "5530N02000W");
        assert_eq!(point.kind, "COORDINATE");
        assert_close(point.lat, 55.5);
        assert_close(point.lon, -20.0);
    }

    #[test]
    fn parses_short_oceanic_coordinates_that_look_like_airways() {
        let point = parse_route_coordinate_point("56N030W").expect("coordinate");
        assert_eq!(point.ident, "56N030W");
        assert_close(point.lat, 56.0);
        assert_close(point.lon, -30.0);
        assert!(is_airway_token("56N030W"));
    }

    #[test]
    fn parses_hemisphere_prefix_coordinates() {
        let point = parse_route_coordinate_point("N5530W02000").expect("coordinate");
        assert_eq!(point.ident, "N5530W02000");
        assert_close(point.lat, 55.5);
        assert_close(point.lon, -20.0);
    }

    #[test]
    fn rejects_invalid_coordinates() {
        assert!(parse_route_coordinate_point("9160N02000W").is_none());
        assert!(parse_route_coordinate_point("5530N18100W").is_none());
        assert!(parse_route_coordinate_point("ABC123").is_none());
    }

    #[test]
    fn nearest_landing_airport_excludes_planned_destination() {
        let conn = Connection::open_in_memory().expect("in-memory navdata");
        ensure_schema(&conn).expect("schema");

        conn.execute(
            "INSERT INTO airports (icao, name, lat, lon, source) VALUES (?1, ?2, ?3, ?4, ?5)",
            params!["ZSPD", "Shanghai Pudong", 31.143, 121.805, "test"],
        )
        .expect("insert planned");
        conn.execute(
            "INSERT INTO airports (icao, name, lat, lon, source) VALUES (?1, ?2, ?3, ?4, ?5)",
            params!["ZSNJ", "Nanjing Lukou", 31.742, 118.862, "test"],
        )
        .expect("insert alternate");

        let planned = landing_airport_by_icao(&conn, "ZSPD", 31.742, 118.862)
            .expect("planned lookup")
            .expect("planned airport");
        assert!(planned.distance_nm > 5.0);

        let nearest = nearest_landing_airport(&conn, 31.742, 118.862, 15.0, Some("ZSPD"))
            .expect("nearest lookup")
            .expect("nearest airport");
        assert_eq!(nearest.icao, "ZSNJ");
        assert!(nearest.distance_nm < 0.1);
    }
}
