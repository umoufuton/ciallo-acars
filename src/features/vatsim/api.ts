import { invoke } from '@tauri-apps/api/core';
import type {
  VatsimActiveSector,
  VatsimControllerSummary,
  VatsimGeoJsonGeometry,
  VatsimSnapshot,
  VatsimStation,
} from '@/features/vatsim/types';

const VATSIM_STATUS_URL = 'https://status.vatsim.net/status.json';
const VATSIM_DATA_FALLBACK_URL = 'https://data.vatsim.net/v3/vatsim-data.json';
const VATSPY_BOUNDARIES_URL = 'https://raw.githubusercontent.com/vatsimnetwork/vatspy-data-project/master/Boundaries.geojson';
const VATSPY_DAT_URL = 'https://raw.githubusercontent.com/vatsimnetwork/vatspy-data-project/master/VATSpy.dat';
const VATSIM_STATIC_CACHE_KEY = 'ciallo:vatsim-static-index:v1';
const VATSIM_STATIC_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const EARTH_RADIUS_METERS = 6_371_008.8;
const NM_TO_METERS = 1852;
const TERMINAL_ESTIMATED_RADIUS_SCALE = 0.5;

type VatsimStaticBoundary = {
  id: string;
  name: string | null;
  region: string | null;
  division: string | null;
  oceanic: boolean;
  labelLatitude: number | null;
  labelLongitude: number | null;
  bbox: [number, number, number, number];
  geometry: VatsimGeoJsonGeometry;
};

type VatsimStaticAirport = {
  icao: string;
  iata: string | null;
  name: string;
  latitude: number;
  longitude: number;
  fir: string | null;
};

type VatsimStaticIndex = {
  refreshedAt: string;
  boundaries: VatsimStaticBoundary[];
  airports: VatsimStaticAirport[];
  names: Record<string, string>;
};

type VatsimLivePayload = {
  general?: {
    update?: string | null;
    update_timestamp?: string | null;
    connected_clients?: number | null;
    unique_users?: number | null;
  } | null;
  controllers?: VatsimControllerRaw[] | null;
};

type VatsimControllerRaw = {
  cid?: number | null;
  name?: string | null;
  callsign?: string | null;
  frequency?: string | null;
  facility?: number | null;
  rating?: number | null;
  server?: string | null;
  visual_range?: number | null;
  text_atis?: string[] | null;
  last_updated?: string | null;
  logon_time?: string | null;
};

type VatspyFeature = {
  properties?: Record<string, unknown>;
  geometry?: VatsimGeoJsonGeometry;
};

type VatspyBoundariesPayload = {
  features?: VatspyFeature[];
};

export async function fetchVatsimSnapshot() {
  try {
    const snapshot = await invoke<VatsimSnapshot>('vatsim_get_snapshot');
    const warnings = snapshot.status.warnings ?? [];
    const drawableCount = snapshot.sectors.length + snapshot.stations.length;
    if ((snapshot.controllers.length > 0 && drawableCount > 0) || warnings.length === 0) {
      return snapshot;
    }
    console.warn('[vatsim] Tauri snapshot was incomplete, using web fallback', warnings);
  } catch (error) {
    console.warn('[vatsim] Tauri snapshot failed, using web fallback', error);
  }
  return fetchVatsimSnapshotViaWeb();
}

export async function refreshVatsimCache() {
  try {
    await invoke<void>('vatsim_refresh_cache');
  } catch {
    await fetchVatsimStaticIndex(true);
  }
}

async function fetchVatsimSnapshotViaWeb(): Promise<VatsimSnapshot> {
  const [staticIndex, live] = await Promise.all([
    fetchVatsimStaticIndex(false).catch((error) => {
      console.warn('[vatsim] static web fallback failed', error);
      return emptyStaticIndex();
    }),
    fetchVatsimLiveDataViaWeb(),
  ]);

  return buildSnapshot(staticIndex, live, ['使用浏览器直连 VATSIM fallback']);
}

async function fetchVatsimLiveDataViaWeb(): Promise<VatsimLivePayload> {
  const liveUrl = await fetchVatsimLiveUrl().catch(() => VATSIM_DATA_FALLBACK_URL);
  const response = await fetch(liveUrl, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`VATSIM live data HTTP ${response.status}`);
  return response.json() as Promise<VatsimLivePayload>;
}

async function fetchVatsimLiveUrl() {
  const response = await fetch(VATSIM_STATUS_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`VATSIM status HTTP ${response.status}`);
  const payload = (await response.json()) as { data?: { v3?: string[] | string } };
  const entry = payload.data?.v3;
  const url = Array.isArray(entry) ? entry[0] : entry;
  if (!url?.trim()) throw new Error('VATSIM status did not include data.v3');
  return url.trim();
}

async function fetchVatsimStaticIndex(forceRefresh: boolean): Promise<VatsimStaticIndex> {
  const cached = readCachedStaticIndex();
  if (!forceRefresh && cached && Date.now() - Date.parse(cached.refreshedAt) < VATSIM_STATIC_CACHE_MAX_AGE_MS) {
    return cached;
  }

  const [boundariesResponse, datResponse] = await Promise.all([
    fetch(VATSPY_BOUNDARIES_URL, { headers: { Accept: 'application/json' } }),
    fetch(VATSPY_DAT_URL, { headers: { Accept: 'text/plain' } }),
  ]);
  if (!boundariesResponse.ok) throw new Error(`VATSpy boundaries HTTP ${boundariesResponse.status}`);
  if (!datResponse.ok) throw new Error(`VATSpy.dat HTTP ${datResponse.status}`);

  const [boundaries, dat] = await Promise.all([
    boundariesResponse.json() as Promise<VatspyBoundariesPayload>,
    datResponse.text(),
  ]);
  const index = buildStaticIndex(boundaries, dat);
  cacheStaticIndex(index);
  return index;
}

function buildStaticIndex(boundariesPayload: VatspyBoundariesPayload, vatspyDat: string): VatsimStaticIndex {
  const { airports, names } = parseVatspyDat(vatspyDat);
  const boundaries: VatsimStaticBoundary[] = [];

  for (const feature of boundariesPayload.features ?? []) {
    const id = stringValue(feature.properties?.id)?.toUpperCase();
    const geometry = feature.geometry;
    if (!id || !geometry) continue;
    const bbox = geometryBbox(geometry);
    if (!bbox) continue;
    boundaries.push({
      id,
      name: names[id] ?? null,
      region: stringValue(feature.properties?.region),
      division: stringValue(feature.properties?.division),
      oceanic: booleanValue(feature.properties?.oceanic),
      labelLatitude: numberValue(feature.properties?.label_lat),
      labelLongitude: numberValue(feature.properties?.label_lon),
      bbox,
      geometry,
    });
  }

  return {
    refreshedAt: new Date().toISOString(),
    boundaries: boundaries.sort((a, b) => a.id.localeCompare(b.id)),
    airports,
    names,
  };
}

function parseVatspyDat(raw: string) {
  let section = '';
  const airports: VatsimStaticAirport[] = [];
  const names: Record<string, string> = {};

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1);
      continue;
    }

    const fields = line.split('|').map((field) => field.trim());
    if (section === 'Airports') {
      const icao = fields[0]?.toUpperCase();
      const name = fields[1] ?? '';
      const latitude = Number(fields[2]);
      const longitude = Number(fields[3]);
      const isPseudo = ['1', 'true', 'yes'].includes((fields[6] ?? '').toLowerCase());
      if (!icao || icao.length !== 4 || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude) || isPseudo) {
        continue;
      }
      airports.push({
        icao,
        iata: fields[4]?.trim() ? fields[4].trim().toUpperCase() : null,
        name,
        latitude,
        longitude,
        fir: fields[5]?.trim() ? fields[5].trim().toUpperCase() : null,
      });
    }

    if (section === 'FIRs' || section === 'UIRs') {
      const id = fields[0]?.toUpperCase();
      const name = fields[1];
      if (!id || !name) continue;
      names[id] = name;
      for (const alias of fields.slice(2)) {
        const key = alias.trim().toUpperCase();
        if (key && !names[key]) names[key] = name;
      }
    }
  }

  airports.sort((a, b) => a.icao.localeCompare(b.icao));
  return { airports, names };
}

function buildSnapshot(staticIndex: VatsimStaticIndex, live: VatsimLivePayload, warnings: string[]): VatsimSnapshot {
  const boundariesById = new Map(staticIndex.boundaries.map((boundary) => [boundary.id, boundary]));
  const airportsByIcao = new Map(staticIndex.airports.map((airport) => [airport.icao, airport]));
  const airportsByIata = new Map(
    staticIndex.airports.flatMap((airport) => (airport.iata ? [[airport.iata, airport] as const] : [])),
  );

  const controllers: VatsimControllerSummary[] = [];
  const sectors: VatsimActiveSector[] = [];
  const stations: VatsimStation[] = [];
  const sectorKeys = new Set<string>();
  const stationKeys = new Set<string>();
  const unmatchedTerminalCallsigns: string[] = [];
  const estimatedTerminalCallsigns: string[] = [];

  for (const controller of live.controllers ?? []) {
    const callsign = controller.callsign?.trim().toUpperCase();
    if (!callsign) continue;
    const facility = classifyFacility(callsign, controller.facility);
    if (facility === 'OBS' || facility === 'UNKNOWN') continue;

    if (facility !== 'ATIS') controllers.push(controllerSummary(controller, callsign, facility));

    if (facility === 'CTR' || facility === 'FSS' || facility === 'APP' || facility === 'DEP') {
      const boundary = findBoundaryForController(
        callsign,
        boundariesById,
        airportsByIcao,
        airportsByIata,
        facility,
      );
      if (boundary) {
        const key = `${callsign}:${boundary.id}`;
        if (sectorKeys.has(key)) continue;
        sectorKeys.add(key);
        const center = bboxCenter(boundary.bbox);
        sectors.push({
          id: boundary.id,
          name: boundary.name ?? staticIndex.names[boundary.id] ?? null,
          callsign,
          controllerName: cleanString(controller.name),
          facility,
          frequency: cleanString(controller.frequency),
          visualRangeNm: finiteNumber(controller.visual_range),
          labelLatitude: boundary.labelLatitude ?? center?.[0] ?? null,
          labelLongitude: boundary.labelLongitude ?? center?.[1] ?? null,
          bbox: boundary.bbox,
          geometry: boundary.geometry,
          oceanic: boundary.oceanic,
          coverageSource: 'vatspy_boundary',
          logonTime: cleanString(controller.logon_time),
          lastUpdated: cleanString(controller.last_updated),
        });
      } else if (facility === 'APP' || facility === 'DEP') {
        const airport = findAirportForController(callsign, airportsByIcao, airportsByIata);
        if (airport) {
          const key = `${callsign}:${airport.icao}:range`;
          if (sectorKeys.has(key)) continue;
          sectorKeys.add(key);
          const radiusNm = stationRadiusNm(facility, finiteNumber(controller.visual_range)) * TERMINAL_ESTIMATED_RADIUS_SCALE;
          const { geometry, bbox } = circleSectorGeometry(airport.latitude, airport.longitude, radiusNm);
          sectors.push({
            id: `${callsign}-RANGE`,
            name: `${airport.name} estimated terminal range`,
            callsign,
            controllerName: cleanString(controller.name),
            facility,
            frequency: cleanString(controller.frequency),
            visualRangeNm: Math.round(radiusNm),
            labelLatitude: airport.latitude,
            labelLongitude: airport.longitude,
            bbox,
            geometry,
            oceanic: false,
            coverageSource: 'visual_range_circle',
            logonTime: cleanString(controller.logon_time),
            lastUpdated: cleanString(controller.last_updated),
          });
          estimatedTerminalCallsigns.push(callsign);
        } else {
          unmatchedTerminalCallsigns.push(callsign);
        }
      }
      continue;
    }

    if (facility !== 'TWR' && facility !== 'GND' && facility !== 'DEL' && facility !== 'ATIS') continue;

    const airport = findAirportForController(callsign, airportsByIcao, airportsByIata);
    if (!airport) continue;
    const key = `${callsign}:${airport.icao}`;
    if (stationKeys.has(key)) continue;
    stationKeys.add(key);
    stations.push({
      callsign,
      controllerName: cleanString(controller.name),
      facility,
      frequency: cleanString(controller.frequency),
      airportIcao: airport.icao,
      airportName: airport.name,
      latitude: airport.latitude,
      longitude: airport.longitude,
      radiusNm: stationRadiusNm(facility, finiteNumber(controller.visual_range)),
      visualRangeNm: finiteNumber(controller.visual_range),
      textAtis: controller.text_atis ?? [],
      logonTime: cleanString(controller.logon_time),
      lastUpdated: cleanString(controller.last_updated),
    });
  }

  unmatchedTerminalCallsigns.sort((a, b) => a.localeCompare(b));
  estimatedTerminalCallsigns.sort((a, b) => a.localeCompare(b));
  const nextWarnings = [...warnings];
  if (unmatchedTerminalCallsigns.length > 0) {
    nextWarnings.push(
      `VATSIM APP/DEP boundary unmatched: ${unmatchedTerminalCallsigns.length} (${summarizeCallsigns(unmatchedTerminalCallsigns)})`,
    );
  }

  const sortedSectors = sectors.sort((a, b) => a.callsign.localeCompare(b.callsign));
  const sortedStations = stations.sort((a, b) => a.callsign.localeCompare(b.callsign));

  return {
    status: {
      staticRefreshedAt: staticIndex.refreshedAt,
      liveUpdatedAt: live.general?.update_timestamp ?? live.general?.update ?? null,
      liveCacheRefreshedAt: new Date().toISOString(),
      connectedClients: finiteNumber(live.general?.connected_clients),
      uniqueUsers: finiteNumber(live.general?.unique_users),
      sectorFacilityCounts: facilityCounts(sortedSectors),
      stationFacilityCounts: facilityCounts(sortedStations),
      unmatchedTerminalCallsigns,
      estimatedTerminalCallsigns,
      warnings: nextWarnings,
    },
    controllers: controllers.sort((a, b) => a.callsign.localeCompare(b.callsign)),
    sectors: sortedSectors,
    stations: sortedStations,
  };
}

function controllerSummary(controller: VatsimControllerRaw, callsign: string, facility: string): VatsimControllerSummary {
  return {
    callsign,
    controllerName: cleanString(controller.name),
    facility,
    frequency: cleanString(controller.frequency),
    cid: finiteNumber(controller.cid),
    rating: finiteNumber(controller.rating),
    server: cleanString(controller.server),
    visualRangeNm: finiteNumber(controller.visual_range),
    logonTime: cleanString(controller.logon_time),
    lastUpdated: cleanString(controller.last_updated),
  };
}

function findBoundaryForController(
  callsign: string,
  boundariesById: Map<string, VatsimStaticBoundary>,
  airportsByIcao: Map<string, VatsimStaticAirport>,
  airportsByIata: Map<string, VatsimStaticAirport>,
  facility: string,
) {
  const isTerminal = facility === 'APP' || facility === 'DEP';
  const includeAirportFir = facility === 'CTR' || facility === 'FSS';
  const prefix = callsignPrefix(callsign);
  const candidates = isTerminal ? terminalSectorKeyCandidates(callsign, facility) : sectorKeyCandidates(prefix);
  if (includeAirportFir) {
    const airport = findAirportByKey(prefix, airportsByIcao, airportsByIata);
    if (airport?.fir) {
      for (const candidate of sectorKeyCandidates(airport.fir)) candidates.add(candidate);
    }
  }

  for (const candidate of candidates) {
    const boundary = boundariesById.get(candidate);
    if (boundary && boundaryAllowedForFacility(boundary, facility)) return boundary;
  }

  const flatCandidates = [...candidates].map(flatSectorKey).filter((candidate) => candidate.length >= 3);
  let best: VatsimStaticBoundary | null = null;
  for (const boundary of boundariesById.values()) {
    if (!boundaryAllowedForFacility(boundary, facility)) continue;
    const flatBoundary = flatSectorKey(boundary.id);
    if (flatBoundary.length < 3) continue;
    const matched = flatCandidates.some(
      (candidate) =>
        candidate === flatBoundary ||
        (candidate.length >= 4 && flatBoundary.startsWith(candidate)) ||
        (flatBoundary.length >= 4 && candidate.startsWith(flatBoundary)),
    );
    if (matched && (!best || boundary.id.length > best.id.length)) best = boundary;
  }
  return best;
}

function boundaryAllowedForFacility(boundary: VatsimStaticBoundary, facility: string) {
  if (facility !== 'APP' && facility !== 'DEP') return true;
  return isTerminalBoundary(boundary);
}

function isTerminalBoundary(boundary: VatsimStaticBoundary) {
  const text = `${boundary.id} ${boundary.name ?? ''}`.toUpperCase();
  const hasTerminalSignal = ['APP', 'APPROACH', 'DEP', 'DEPARTURE', 'TMA', 'TERMINAL', 'TRACON'].some((token) =>
    text.includes(token),
  );
  if (hasTerminalSignal) return true;
  return !['ACC', 'FIR', 'UIR', 'CONTROL', 'CENTER', 'CENTRE'].some((token) => text.includes(token));
}

function facilityCounts(items: Array<{ facility: string }>) {
  return items.reduce<Record<string, number>>((counts, item) => {
    counts[item.facility] = (counts[item.facility] ?? 0) + 1;
    return counts;
  }, {});
}

function summarizeCallsigns(callsigns: string[]) {
  const visible = callsigns.slice(0, 12).join(', ');
  return callsigns.length > 12 ? `${visible}, +${callsigns.length - 12}` : visible;
}

function circleSectorGeometry(latitude: number, longitude: number, radiusNm: number, segments = 72) {
  const ring: number[][] = [];
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (let index = 0; index < Math.max(24, segments); index += 1) {
    const bearing = (index / Math.max(24, segments)) * Math.PI * 2;
    const [pointLatitude, pointLongitude] = destinationPoint(latitude, longitude, radiusNm, bearing);
    minLon = Math.min(minLon, pointLongitude);
    minLat = Math.min(minLat, pointLatitude);
    maxLon = Math.max(maxLon, pointLongitude);
    maxLat = Math.max(maxLat, pointLatitude);
    ring.push([pointLongitude, pointLatitude]);
  }

  if (ring.length > 0) ring.push([...ring[0]]);

  return {
    geometry: { type: 'Polygon', coordinates: [ring] } satisfies VatsimGeoJsonGeometry,
    bbox: [
      Number.isFinite(minLon) ? minLon : longitude,
      Number.isFinite(minLat) ? minLat : latitude,
      Number.isFinite(maxLon) ? maxLon : longitude,
      Number.isFinite(maxLat) ? maxLat : latitude,
    ] as [number, number, number, number],
  };
}

function destinationPoint(latitude: number, longitude: number, radiusNm: number, bearing: number): [number, number] {
  const angularDistance = (radiusNm * NM_TO_METERS) / EARTH_RADIUS_METERS;
  const lat1 = latitude * Math.PI / 180;
  const lon1 = longitude * Math.PI / 180;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinDistance = Math.sin(angularDistance);
  const cosDistance = Math.cos(angularDistance);
  const lat2 = Math.asin(sinLat1 * cosDistance + cosLat1 * sinDistance * Math.cos(bearing));
  const lon2 = lon1 + Math.atan2(
    Math.sin(bearing) * sinDistance * cosLat1,
    cosDistance - sinLat1 * Math.sin(lat2),
  );
  const normalizedLongitude = ((((lon2 * 180 / Math.PI) + 540) % 360) + 360) % 360 - 180;
  return [Math.max(-90, Math.min(90, lat2 * 180 / Math.PI)), normalizedLongitude];
}

function findAirportForController(
  callsign: string,
  airportsByIcao: Map<string, VatsimStaticAirport>,
  airportsByIata: Map<string, VatsimStaticAirport>,
) {
  return findAirportByKey(callsignPrefix(callsign), airportsByIcao, airportsByIata);
}

function findAirportByKey(
  key: string,
  airportsByIcao: Map<string, VatsimStaticAirport>,
  airportsByIata: Map<string, VatsimStaticAirport>,
) {
  const normalized = key.trim().toUpperCase();
  if (!normalized) return null;
  const exact = airportsByIcao.get(normalized) ?? airportsByIata.get(normalized);
  if (exact) return exact;
  for (const part of normalized.split('_')) {
    const airport = airportsByIcao.get(part) ?? airportsByIata.get(part);
    if (airport) return airport;
  }
  return null;
}

function callsignPrefix(callsign: string) {
  const parts = callsign.trim().toUpperCase().split('_');
  const suffix = parts[parts.length - 1];
  if (suffix && ['DEL', 'GND', 'TWR', 'APP', 'DEP', 'CTR', 'FSS', 'ATIS'].includes(suffix)) {
    parts.pop();
  }
  return parts.join('_');
}

function sectorKeyCandidates(value: string) {
  const normalized = value.trim().toUpperCase();
  const candidates = new Set<string>();
  if (!normalized) return candidates;
  candidates.add(normalized);
  candidates.add(normalized.replace(/_/g, '-'));
  candidates.add(normalized.replace(/-/g, '_'));
  candidates.add(normalized.replace(/[_-]/g, ''));
  const parts = normalized.split('_').filter(Boolean);
  for (let index = parts.length; index >= 1; index -= 1) {
    const joined = parts.slice(0, index).join('_');
    candidates.add(joined);
    candidates.add(joined.replace(/_/g, '-'));
    candidates.add(joined.replace(/_/g, ''));
  }
  return candidates;
}

function terminalSectorKeyCandidates(callsign: string, facility: string) {
  const normalized = callsign.trim().toUpperCase();
  const prefix = callsignPrefix(normalized);
  const candidates = sectorKeyCandidates(normalized);
  for (const candidate of sectorKeyCandidates(prefix)) candidates.add(candidate);

  for (const suffix of [facility, 'APP', 'DEP', 'TMA', 'TRACON', 'TERMINAL']) {
    if (!suffix) continue;
    for (const candidate of sectorKeyCandidates(`${prefix}_${suffix}`)) candidates.add(candidate);
    for (const candidate of sectorKeyCandidates(`${prefix}-${suffix}`)) candidates.add(candidate);
    candidates.add(`${prefix}${suffix}`);
  }

  return candidates;
}

function flatSectorKey(value: string) {
  return value.replace(/[^a-z0-9]/gi, '').toUpperCase();
}

function classifyFacility(callsign: string, facility: number | null | undefined) {
  const suffix = callsign.trim().toUpperCase().split('_').pop();
  if (suffix && ['DEL', 'GND', 'TWR', 'APP', 'DEP', 'CTR', 'FSS', 'ATIS'].includes(suffix)) return suffix;
  switch (facility) {
    case 1:
      return 'DEL';
    case 2:
      return 'GND';
    case 3:
      return 'TWR';
    case 4:
      return 'APP';
    case 5:
      return 'CTR';
    default:
      return 'UNKNOWN';
  }
}

function stationRadiusNm(facility: string, visualRange: number | null) {
  if (visualRange != null && visualRange > 0) return Math.max(3, Math.min(120, visualRange));
  if (facility === 'APP' || facility === 'DEP') return 70;
  if (facility === 'TWR') return 18;
  if (facility === 'GND') return 6;
  if (facility === 'DEL') return 4;
  return 12;
}

function geometryBbox(geometry: VatsimGeoJsonGeometry): [number, number, number, number] | null {
  const points: Array<[number, number]> = [];
  visitCoordinates(geometry.coordinates, points);
  if (points.length === 0) return null;
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const [lon, lat] of points) {
    minLon = Math.min(minLon, lon);
    minLat = Math.min(minLat, lat);
    maxLon = Math.max(maxLon, lon);
    maxLat = Math.max(maxLat, lat);
  }
  return [minLon, minLat, maxLon, maxLat];
}

function visitCoordinates(value: unknown, points: Array<[number, number]>) {
  if (!Array.isArray(value)) return;
  if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    points.push([value[0], value[1]]);
    return;
  }
  for (const child of value) visitCoordinates(child, points);
}

function bboxCenter(bbox: [number, number, number, number]): [number, number] | null {
  return bbox.every(Number.isFinite) ? [(bbox[1] + bbox[3]) / 2, (bbox[0] + bbox[2]) / 2] : null;
}

function readCachedStaticIndex() {
  try {
    const raw = localStorage.getItem(VATSIM_STATIC_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VatsimStaticIndex;
    if (!Array.isArray(parsed.boundaries) || !Array.isArray(parsed.airports) || !parsed.refreshedAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function cacheStaticIndex(index: VatsimStaticIndex) {
  try {
    localStorage.setItem(VATSIM_STATIC_CACHE_KEY, JSON.stringify(index));
  } catch {
    // Best effort only.
  }
}

function emptyStaticIndex(): VatsimStaticIndex {
  return { refreshedAt: new Date().toISOString(), boundaries: [], airports: [], names: {} };
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function cleanString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function finiteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function booleanValue(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return ['1', 'true', 'yes'].includes(value.toLowerCase());
  return false;
}
