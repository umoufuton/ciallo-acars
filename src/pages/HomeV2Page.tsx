import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  CircleDot,
  Map,
  MapPin,
  Pencil,
  Plane,
  Radio,
  Search,
  Send,
  Trash2,
  UserRound,
  Wind,
  X,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useDispatchStore, type DispatchFlightOption, type DispatchedFlight, type NetworkMode } from '@/stores/dispatch';
import { useFlightStore } from '@/stores/flight';
import { usePreferencesStore } from '@/stores/preferences';
import { useSimConnectStore } from '@/stores/simconnect';
import { cn } from '@/lib/utils';
import 'leaflet/dist/leaflet.css';
import '@maptiler/sdk/dist/maptiler-sdk.css';

type LeafletModule = typeof import('leaflet');

type DispatchCurrentApi = {
  current_airport_icao?: string | null;
  dispatch?: DispatchApiRecord | null;
  data?: {
    current_airport_icao?: string | null;
    dispatch?: DispatchApiRecord | null;
  } | null;
};

type DispatchDeleteApi = {
  ok?: boolean;
  current_airport_icao?: string | null;
  data?: {
    current_airport_icao?: string | null;
  } | null;
};

type DispatchApiRecord = {
  id: number;
  departure_icao?: string | null;
  arrival_icao?: string | null;
  flight_number?: string | null;
  callsign?: string | null;
  operator_code?: string | null;
  route_id?: number | null;
  aircraft_type?: string | null;
  registration?: string | null;
  dispatch_payload?: unknown;
  created_at?: string | null;
};

type Notice = {
  id: string;
  title: string;
  body: string;
  tag: string;
  time: string;
};

type RainViewerFrame = {
  time?: number;
  path?: string;
};

type RainViewerPayload = {
  host?: string;
  radar?: {
    past?: RainViewerFrame[];
    nowcast?: RainViewerFrame[];
  };
};

type AirportMapApiRecord = {
  icao?: string | null;
  iata?: string | null;
  icao_code?: string | null;
  iata_code?: string | null;
  name?: string | null;
  lat?: number | string | null;
  lon?: number | string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  base?: boolean | null;
  is_base?: boolean | null;
  category?: string | null;
  updated_at?: string | null;
};

type AirportMapApiResponse = {
  data?: AirportMapApiRecord[] | null;
};

type AirportSearchApiRecord = {
  id?: number | string | null;
  icao_code?: string | null;
  iata_code?: string | null;
  name?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  category?: string | null;
  is_base?: boolean | null;
  country_iso2?: string | null;
  country_name?: string | null;
};

type AirportSearchApiResponse = {
  data?: AirportSearchApiRecord[] | null;
  count?: number | null;
};

type RouteApiRecord = {
  id?: string | number | null;
  source_route_id?: string | number | null;
  departure_airport_code?: string | null;
  arrival_airport_code?: string | null;
  callsign?: string | null;
  flight_number?: string | null;
  flight_length?: string | null;
  flight_distance_nm?: number | null;
};

type RoutesApiResponse = {
  data?: RouteApiRecord[] | null;
};

type AccountAircraftApiRecord = {
  id?: number | string | null;
  registration?: string | null;
  aircraft_type_icao?: string | null;
  nickname?: string | null;
  source_type?: string | null;
  source_aircraft_id?: number | string | null;
  source_aircraft_external_id?: number | string | null;
  source_aircraft_registration?: string | null;
  is_active?: boolean | null;
};

type AccountAircraftApiResponse = {
  data?: AccountAircraftApiRecord[] | AccountAircraftApiRecord | null;
  count?: number | null;
  ok?: boolean;
};

type AirlineAircraftApiRecord = {
  id?: number | string | null;
  source_aircraft_id?: number | string | null;
  name?: string | null;
  registration?: string | null;
  selcal?: string | null;
  passengers?: number | null;
  fleet_id?: number | string | null;
  source_fleet_id?: number | string | null;
  fleet_name?: string | null;
  fleet_type_code?: string | null;
};

type AirlineAircraftApiResponse = {
  data?: AirlineAircraftApiRecord[] | null;
  count?: number | null;
};

type AccountAircraftItem = {
  id: number;
  registration: string;
  aircraftTypeIcao: string;
  nickname: string | null;
  sourceType: string | null;
  sourceAircraftId: string | null;
  sourceAircraftExternalId: string | null;
  sourceAircraftRegistration: string | null;
};

type AirlineAircraftItem = {
  id: string;
  sourceAircraftId: string | null;
  name: string;
  registration: string;
  selcal: string | null;
  passengers: number | null;
  fleetName: string | null;
  fleetTypeCode: string | null;
};

type SimbriefImportData = {
  generatedAtMs: number;
  departureIcao: string;
  arrivalIcao: string;
  departureRunway: string;
  arrivalRunway: string;
  aircraftType: string;
  registration: string;
  route: string;
  flightLevel: string;
  costIndex: string;
  flightNumber: string;
  callsign: string;
  operator: string;
  estimatedTime: string;
  plannedDepartureTime: string;
  plannedArrivalTime: string;
  passengers: number;
  cargoKg: number;
  fuelKg: number;
  zfwKg: number;
  towKg: number;
};

type AirportMapPoint = {
  icao: string;
  iata: string | null;
  name: string | null;
  latitude: number;
  longitude: number;
  isBase: boolean;
  category: string | null;
};

type SelectedAirport = {
  icao: string;
  iata: string | null;
  name: string;
  latitude: number | null;
  longitude: number | null;
  category: string | null;
  countryName: string | null;
  isBase: boolean;
};

type AirportMetarStatus = {
  loading: boolean;
  raw: string | null;
  summary: string | null;
  error: string | null;
};

type MetarHighlight = {
  label: string;
  value: string;
};

type AirportPickerRole = 'departure' | 'arrival';

type RouteAvailability = {
  status: 'idle' | 'checking' | 'available' | 'empty' | 'error';
  departureIcao: string | null;
  arrivalIcao: string | null;
  routeCount: number;
};

type ApiProxyResponse = {
  status: number;
  body: string;
};

const EMPTY_AIRPORT_METAR: AirportMetarStatus = {
  loading: false,
  raw: null,
  summary: null,
  error: null,
};

const NOTICES: Notice[] = [
  {
    id: 'ops-001',
    title: '华东区域运行提示',
    body: '晚高峰时段建议预留额外滑行与放行时间。',
    tag: 'OPS',
    time: 'Today',
  },
  {
    id: 'fleet-001',
    title: '宽体机队排班更新',
    body: 'A359 与 B77W 长程任务注册号将动态调整。',
    tag: 'FLEET',
    time: 'Apr 28',
  },
  {
    id: 'event-001',
    title: '周末活动窗口开放',
    body: '香港方向预计有更完整管制覆盖。',
    tag: 'EVENT',
    time: 'Apr 27',
  },
  {
    id: 'training-001',
    title: '新人签派训练建议',
    body: '推荐优先选择两小时以内主干航线。',
    tag: 'TRAIN',
    time: 'Apr 26',
  },
];

const WEATHER_MAX_SUPPORTED_ZOOM = 6;
const AIRPORT_MAP_INDEX_CACHE_KEY = 'ciallo_airport_map_index_v1';
const AIRPORT_MAP_INDEX_ETAG_KEY = 'ciallo_airport_map_index_etag_v1';
const BASE_TILE_CARTO_URL = 'https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png';
const HOME_MAPTILER_KEY = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim() ?? '';
const HOME_MAP_MIN_ZOOM = 3;
const HOME_MAP_MAX_ZOOM = 8;
const HOME_MAP_MAX_BOUNDS: [[number, number], [number, number]] = [
  [-85.05112878, -540],
  [85.05112878, 540],
];
const EMPTY_MAPTILER_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [],
};

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const raw = value.trim();
  if (!(raw.startsWith('{') || raw.startsWith('['))) return value;
  try {
    return JSON.parse(raw);
  } catch {
    return value;
  }
}

function collectNestedRecords(raw: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const queue: unknown[] = [raw];
  const seen = new Set<unknown>();

  while (queue.length > 0) {
    const next = queue.shift();
    if (!next || seen.has(next)) continue;
    seen.add(next);

    const parsed = parseMaybeJson(next);
    if (Array.isArray(parsed)) {
      for (const item of parsed) queue.push(item);
      continue;
    }

    const rec = toRecord(parsed);
    if (Object.keys(rec).length === 0) continue;
    out.push(rec);

    for (const item of Object.values(rec)) {
      if (item && (typeof item === 'object' || typeof item === 'string')) queue.push(item);
    }
  }

  return out;
}

function pickNestedString(records: Array<Record<string, unknown>>, keys: string[]) {
  for (const rec of records) {
    for (const key of keys) {
      const value = rec[key];
      if (typeof value === 'string' && value.trim().length > 0) return value.trim();
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
  }
  return null;
}

function pickNestedNumber(records: Array<Record<string, unknown>>, keys: string[]): number | null {
  for (const rec of records) {
    for (const key of keys) {
      const value = rec[key];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
  }
  return null;
}

function formatDurationFromSeconds(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function resolveRainViewerLatestTile(payload: unknown): { url: string | null; frameTime: number | null } {
  const root = (payload && typeof payload === 'object' ? (payload as RainViewerPayload) : {}) as RainViewerPayload;
  const host = (typeof root.host === 'string' && root.host.trim().length > 0
    ? root.host.trim()
    : 'https://tilecache.rainviewer.com'
  ).replace(/\/+$/, '');

  const frames = [...(root.radar?.past ?? []), ...(root.radar?.nowcast ?? [])]
    .filter((frame) => typeof frame?.path === 'string' && frame.path.length > 0)
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));

  const latest = frames[frames.length - 1];
  if (!latest?.path) return { url: null, frameTime: null };
  const framePath = latest.path.startsWith('/') ? latest.path : `/${latest.path}`;
  return {
    url: `${host}${framePath}/256/{z}/{x}/{y}/2/1_1.png`,
    frameTime: typeof latest.time === 'number' ? latest.time * 1000 : null,
  };
}

function airportLayerGridSizeForZoom(zoom: number) {
  if (zoom <= 3) return 118;
  if (zoom <= 4) return 92;
  if (zoom <= 5) return 70;
  if (zoom <= 6) return 52;
  if (zoom <= 7) return 36;
  return 0;
}

function airportLayerMaxCountForZoom(zoom: number) {
  if (zoom <= 3) return 90;
  if (zoom <= 4) return 150;
  if (zoom <= 5) return 260;
  if (zoom <= 6) return 420;
  return 900;
}

function leafletZoomToMapTilerZoom(leafletZoom: number) {
  return leafletZoom - 1;
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function toDegrees(value: number) {
  return (value * 180) / Math.PI;
}

function distanceNmBetweenAirports(
  departure: Pick<SelectedAirport, 'latitude' | 'longitude'>,
  arrival: Pick<SelectedAirport, 'latitude' | 'longitude'>
) {
  const depLat = departure.latitude;
  const depLon = departure.longitude;
  const arrLat = arrival.latitude;
  const arrLon = arrival.longitude;
  if (depLat == null || depLon == null || arrLat == null || arrLon == null) return 0;
  if (![depLat, depLon, arrLat, arrLon].every(Number.isFinite)) return 0;
  const phi1 = toRadians(depLat);
  const phi2 = toRadians(arrLat);
  const deltaPhi = toRadians(arrLat - depLat);
  const deltaLambda = toRadians(arrLon - depLon);
  const haversine =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
  const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
  return Math.round(distanceKm / 1.852);
}

function buildGreatCirclePoints(
  departure: Pick<SelectedAirport, 'latitude' | 'longitude'>,
  arrival: Pick<SelectedAirport, 'latitude' | 'longitude'>,
  segments = 96
) {
  const depLat = departure.latitude;
  const depLon = departure.longitude;
  const arrLat = arrival.latitude;
  const arrLon = arrival.longitude;
  if (depLat == null || depLon == null || arrLat == null || arrLon == null) return [];
  if (![depLat, depLon, arrLat, arrLon].every(Number.isFinite)) return [];

  const phi1 = toRadians(depLat);
  const lambda1 = toRadians(depLon);
  const phi2 = toRadians(arrLat);
  const lambda2 = toRadians(arrLon);
  const delta =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((phi2 - phi1) / 2) ** 2 +
          Math.cos(phi1) * Math.cos(phi2) * Math.sin((lambda2 - lambda1) / 2) ** 2
      )
    );

  if (!Number.isFinite(delta) || delta < 0.000001) return [[depLat, depLon] as [number, number]];

  const points: Array<[number, number]> = [];
  const sinDelta = Math.sin(delta);
  let previousLon: number | null = null;
  for (let index = 0; index <= segments; index += 1) {
    const fraction = index / segments;
    const a = Math.sin((1 - fraction) * delta) / sinDelta;
    const b = Math.sin(fraction * delta) / sinDelta;
    const x = a * Math.cos(phi1) * Math.cos(lambda1) + b * Math.cos(phi2) * Math.cos(lambda2);
    const y = a * Math.cos(phi1) * Math.sin(lambda1) + b * Math.cos(phi2) * Math.sin(lambda2);
    const z = a * Math.sin(phi1) + b * Math.sin(phi2);
    const lat = toDegrees(Math.atan2(z, Math.sqrt(x * x + y * y)));
    let lon = ((toDegrees(Math.atan2(y, x)) + 540) % 360) - 180;
    if (previousLon != null) {
      while (lon - previousLon > 180) lon -= 360;
      while (lon - previousLon < -180) lon += 360;
    }
    points.push([lat, lon]);
    previousLon = lon;
  }
  return points;
}

function shiftCoordinates(points: Array<[number, number]>, longitudeOffset: number) {
  return points.map(([lat, lon]) => [lat, lon + longitudeOffset] as [number, number]);
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function normalizeAirportMapRecords(records: AirportMapApiRecord[] | null | undefined): AirportMapPoint[] {
  if (!Array.isArray(records)) return [];
  const airports: AirportMapPoint[] = [];
  const seen = new Set<string>();

  for (const record of records) {
    const icaoSource = record.icao ?? record.icao_code;
    const iataSource = record.iata ?? record.iata_code;
    const icao = typeof icaoSource === 'string' ? icaoSource.trim().toUpperCase() : '';
    if (icao.length !== 4 || seen.has(icao)) continue;
    const latitude = toNumber(record.lat ?? record.latitude, Number.NaN);
    const longitude = toNumber(record.lon ?? record.longitude, Number.NaN);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    seen.add(icao);
    airports.push({
      icao,
      iata: typeof iataSource === 'string' && iataSource.trim() ? iataSource.trim().toUpperCase() : null,
      name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : null,
      latitude,
      longitude,
      isBase: record.base === true || record.is_base === true,
      category: typeof record.category === 'string' && record.category.trim() ? record.category.trim() : null,
    });
  }

  return airports;
}

function createAirportChartIcon(L: LeafletModule, airport: AirportMapPoint) {
  return L.divIcon({
    className: 'airport-chart-marker-shell',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<span class="airport-chart-marker${airport.isBase ? ' is-base' : ''}" aria-hidden="true"><span class="airport-chart-marker-runway"></span></span>`,
  });
}

function airportDisplayPriority(airport: AirportMapPoint) {
  let score = airport.isBase ? 120 : 0;
  if (airport.category === 'large_airport') score += 40;
  else if (airport.category === 'medium_airport') score += 24;
  if (airport.iata) score += 18;
  if (airport.name) score += 8;
  if (airport.icao.startsWith('Z')) score += 3;
  return score;
}

function pickVisibleAirportPoints(
  airports: AirportMapPoint[],
  map: import('leaflet').Map,
  L: LeafletModule,
  zoom: number
) {
  const bounds = map.getBounds().pad(0.12);
  const inView = airports.filter((airport) => bounds.contains(L.latLng(airport.latitude, airport.longitude)));
  const maxCount = airportLayerMaxCountForZoom(zoom);
  const gridSize = airportLayerGridSizeForZoom(zoom);

  if (gridSize <= 0) {
    return inView.sort((left, right) => airportDisplayPriority(right) - airportDisplayPriority(left)).slice(0, maxCount);
  }

  const cells = new globalThis.Map<string, AirportMapPoint>();
  for (const airport of inView) {
    const point = map.latLngToContainerPoint([airport.latitude, airport.longitude]);
    const key = `${Math.floor(point.x / gridSize)}:${Math.floor(point.y / gridSize)}`;
    const current = cells.get(key);
    if (!current || airportDisplayPriority(airport) > airportDisplayPriority(current)) {
      cells.set(key, airport);
    }
  }

  return Array.from(cells.values())
    .sort((left, right) => airportDisplayPriority(right) - airportDisplayPriority(left))
    .slice(0, maxCount);
}

function readCachedAirportMapIndex(): { data: AirportMapApiRecord[]; etag: string | null } | null {
  try {
    const raw = localStorage.getItem(AIRPORT_MAP_INDEX_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AirportMapApiResponse;
    if (!Array.isArray(parsed.data)) return null;
    return {
      data: parsed.data,
      etag: localStorage.getItem(AIRPORT_MAP_INDEX_ETAG_KEY),
    };
  } catch {
    return null;
  }
}

async function fetchAirportMapIndex(): Promise<AirportMapPoint[]> {
  const cached = readCachedAirportMapIndex();
  try {
    const payload = await apiRequest<AirportMapApiResponse>('/api/airports/map-index', { method: 'GET' });
    try {
      localStorage.setItem(AIRPORT_MAP_INDEX_CACHE_KEY, JSON.stringify(payload));
    } catch {
      // Cache is best-effort.
    }
    return normalizeAirportMapRecords(payload.data);
  } catch (error) {
    if (cached) return normalizeAirportMapRecords(cached.data);
    throw error;
  }
}

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  const parsed = toNumber(value, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function toSelectedAirport(record: AirportSearchApiRecord): SelectedAirport | null {
  const icao = normalizeIcao(record.icao_code);
  if (icao.length !== 4) return null;
  const iata = typeof record.iata_code === 'string' && record.iata_code.trim() ? record.iata_code.trim().toUpperCase() : null;
  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : icao;
  return {
    icao,
    iata,
    name,
    latitude: toNullableNumber(record.latitude),
    longitude: toNullableNumber(record.longitude),
    category: typeof record.category === 'string' && record.category.trim() ? record.category.trim() : null,
    countryName: typeof record.country_name === 'string' && record.country_name.trim() ? record.country_name.trim() : null,
    isBase: record.is_base === true,
  };
}

function selectedAirportFromMapPoint(airport: AirportMapPoint): SelectedAirport {
  return {
    icao: airport.icao,
    iata: airport.iata,
    name: airport.name ?? airport.icao,
    latitude: airport.latitude,
    longitude: airport.longitude,
    category: airport.category,
    countryName: null,
    isBase: airport.isBase,
  };
}

function normalizeAccountAircraft(record: AccountAircraftApiRecord): AccountAircraftItem | null {
  const id = toNumber(record.id, Number.NaN);
  const registration = typeof record.registration === 'string' ? record.registration.trim().toUpperCase() : '';
  const aircraftTypeIcao = typeof record.aircraft_type_icao === 'string' ? record.aircraft_type_icao.trim().toUpperCase() : '';
  if (!Number.isFinite(id) || !registration || !aircraftTypeIcao) return null;
  return {
    id,
    registration,
    aircraftTypeIcao,
    nickname: typeof record.nickname === 'string' && record.nickname.trim() ? record.nickname.trim() : null,
    sourceType: typeof record.source_type === 'string' && record.source_type.trim() ? record.source_type.trim() : null,
    sourceAircraftId: record.source_aircraft_id == null ? null : String(record.source_aircraft_id),
    sourceAircraftExternalId: record.source_aircraft_external_id == null ? null : String(record.source_aircraft_external_id),
    sourceAircraftRegistration:
      typeof record.source_aircraft_registration === 'string' && record.source_aircraft_registration.trim()
        ? record.source_aircraft_registration.trim().toUpperCase()
        : null,
  };
}

function normalizeAccountAircraftPayload(payload: AccountAircraftApiResponse): AccountAircraftItem[] {
  const data = payload.data;
  const records = Array.isArray(data) ? data : data ? [data] : [];
  return records
    .map(normalizeAccountAircraft)
    .filter((aircraft): aircraft is AccountAircraftItem => aircraft != null);
}

function normalizeAirlineAircraft(record: AirlineAircraftApiRecord): AirlineAircraftItem | null {
  const registration = typeof record.registration === 'string' ? record.registration.trim().toUpperCase() : '';
  if (!registration) return null;
  const id = record.id == null ? record.source_aircraft_id : record.id;
  const sourceAircraftId = record.source_aircraft_id == null ? null : String(record.source_aircraft_id);
  return {
    id: id == null ? registration : String(id),
    sourceAircraftId,
    name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : registration,
    registration,
    selcal: typeof record.selcal === 'string' && record.selcal.trim() ? record.selcal.trim().toUpperCase() : null,
    passengers: typeof record.passengers === 'number' && Number.isFinite(record.passengers) ? record.passengers : null,
    fleetName: typeof record.fleet_name === 'string' && record.fleet_name.trim() ? record.fleet_name.trim() : null,
    fleetTypeCode: typeof record.fleet_type_code === 'string' && record.fleet_type_code.trim() ? record.fleet_type_code.trim().toUpperCase() : null,
  };
}

function normalizeAirlineAircraftPayload(payload: AirlineAircraftApiResponse): AirlineAircraftItem[] {
  return (payload.data ?? [])
    .map(normalizeAirlineAircraft)
    .filter((aircraft): aircraft is AirlineAircraftItem => aircraft != null);
}

function accountAircraftSourceKeys(aircraft: AccountAircraftItem) {
  return [aircraft.sourceAircraftId, aircraft.sourceAircraftExternalId].filter((value): value is string => Boolean(value));
}

async function searchAirports(query: string, signal?: AbortSignal): Promise<SelectedAirport[]> {
  const q = query.trim();
  const params = new URLSearchParams({ limit: '20' });
  if (q) params.set('q', q);
  const response = await apiRequest<AirportSearchApiResponse>(`/api/airports?${params.toString()}`, {
    method: 'GET',
    signal,
  });
  return (response.data ?? [])
    .map(toSelectedAirport)
    .filter((airport): airport is SelectedAirport => airport != null);
}

async function fetchRouteAvailability(departure: string, arrival: string, signal?: AbortSignal): Promise<number> {
  const dep = normalizeIcao(departure);
  const arr = normalizeIcao(arrival);
  if (dep.length !== 4 || arr.length !== 4) return 0;

  const params = new URLSearchParams({
    departure: dep,
    arrival: arr,
    hidden: 'false',
    limit: '20',
  });
  const response = await apiRequest<RoutesApiResponse>(`/api/routes?${params.toString()}`, {
    method: 'GET',
    signal,
  });
  return (response.data ?? []).filter((route) => {
    const routeDep = normalizeIcao(route.departure_airport_code);
    const routeArr = normalizeIcao(route.arrival_airport_code);
    return routeDep === dep && routeArr === arr;
  }).length;
}

function isTauriRuntime() {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

async function requestTextFromUrl(url: string): Promise<string> {
  const headers = { Accept: 'text/plain,*/*' };
  try {
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } catch (error) {
    if (!isTauriRuntime()) throw error;

    const proxy = await invoke<ApiProxyResponse>('api_request', {
      method: 'GET',
      url,
      headers,
      body: null,
    });

    if (proxy.status < 200 || proxy.status >= 300) {
      throw new Error(`HTTP ${proxy.status}: ${proxy.body || 'Request failed'}`);
    }

    return proxy.body;
  }
}

async function requestJsonFromUrl<T>(url: string): Promise<T> {
  const headers = { Accept: 'application/json' };
  try {
    const response = await fetch(url, { method: 'GET', headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${text || 'Request failed'}`);
    return JSON.parse(text) as T;
  } catch (error) {
    if (!isTauriRuntime()) throw error;

    const proxy = await invoke<ApiProxyResponse>('api_request', {
      method: 'GET',
      url,
      headers,
      body: null,
    });

    if (proxy.status < 200 || proxy.status >= 300) {
      throw new Error(`HTTP ${proxy.status}: ${proxy.body || 'Request failed'}`);
    }

    return JSON.parse(proxy.body) as T;
  }
}

function normalizeAircraftType(value: string | null | undefined) {
  return value?.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || '';
}

function normalizeOperatorCode(value: string | null | undefined) {
  return (
    value
      ?.trim()
      .toUpperCase()
      .split('')
      .filter((char) => char >= 'A' && char <= 'Z')
      .slice(0, 3)
      .join('') || ''
  );
}

function normalizeFlightNumberWithOperator(value: string | null | undefined, operator: string) {
  const raw = value?.trim().toUpperCase().replace(/\s+/g, '') || '';
  if (!raw) return '';
  if (/^[A-Z]{2,3}\d+[A-Z]?$/.test(raw)) return raw;
  const suffix = raw.replace(/^[A-Z]+/, '');
  const code = normalizeOperatorCode(operator);
  return code && suffix ? `${code}${suffix}` : raw;
}

function normalizeRunwayText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase() || '';
  if (!raw) return '';
  return raw.replace(/^RWY\s*/i, '').replace(/^RUNWAY\s*/i, '');
}

function normalizeFlightLevelText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase().replace(/\s+/g, '') || '';
  if (!raw) return '';
  const digits = raw.startsWith('FL') ? raw.slice(2).trim() : raw;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return raw;
  return parsed <= 600 ? `FL${parsed}` : `FL${Math.round(parsed / 100)}`;
}

function formatMinutesAsHHMM(totalMinutes: number | null | undefined) {
  if (typeof totalMinutes !== 'number' || !Number.isFinite(totalMinutes) || totalMinutes <= 0) return '';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = Math.round(totalMinutes % 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function parseDurationToHHMM(value: string | number | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return formatMinutesAsHHMM(value > 24 * 60 ? Math.round(value / 60) : value);
  }
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  const colon = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (colon) return `${colon[1].padStart(2, '0')}:${colon[2]}`;
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) return formatMinutesAsHHMM(numeric > 24 * 60 ? Math.round(numeric / 60) : numeric);
  const text = raw.match(/(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i);
  if (text && (text[1] || text[2])) return formatMinutesAsHHMM(Number(text[1] ?? 0) * 60 + Number(text[2] ?? 0));
  return raw;
}

function parseSimbriefTimestamp(value: string | number | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1_000_000_000_000 ? value : value * 1000;
  if (typeof value === 'string' && value.trim().length > 0) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function formatTimeInputFromTimestamp(timestamp: number | null | undefined) {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function resolveSimbriefEstimatedTime(times: Record<string, unknown>, general: Record<string, unknown>, params: Record<string, unknown>, records: Array<Record<string, unknown>>) {
  const directDuration =
    parseDurationToHHMM(
      (times.est_time_enroute as string | number | undefined) ??
        (times.time_enroute as string | number | undefined) ??
        (times.sched_time as string | number | undefined) ??
        (times.block as string | number | undefined) ??
        (times.est_block as string | number | undefined) ??
        (general.est_time_enroute as string | number | undefined) ??
        (general.time_enroute as string | number | undefined) ??
        (general.sched_time as string | number | undefined) ??
        (params.steh as string | number | undefined) ??
        pickNestedString(records, ['est_time_enroute', 'time_enroute', 'sched_time', 'block', 'est_block', 'block_time', 'flight_time'])
    ) || '';
  if (directDuration) return directDuration;

  const scheduledOut =
    parseSimbriefTimestamp(
      (times.sched_out as string | number | undefined) ??
        (times.sched_off as string | number | undefined) ??
        (times.departure_time as string | number | undefined) ??
        pickNestedString(records, ['sched_out', 'sched_off', 'departure_time', 'sched_dep'])
    ) ?? null;
  const scheduledIn =
    parseSimbriefTimestamp(
      (times.sched_in as string | number | undefined) ??
        (times.sched_on as string | number | undefined) ??
        (times.arrival_time as string | number | undefined) ??
        pickNestedString(records, ['sched_in', 'sched_on', 'arrival_time', 'sched_arr'])
    ) ?? null;
  if (scheduledOut != null && scheduledIn != null && scheduledIn > scheduledOut) {
    return formatMinutesAsHHMM(Math.round((scheduledIn - scheduledOut) / 60000)) || '';
  }

  const steh = Number.parseInt(typeof params.steh === 'string' ? params.steh : String(params.steh ?? ''), 10);
  const stem = Number.parseInt(typeof params.stem === 'string' ? params.stem : String(params.stem ?? ''), 10);
  if (Number.isFinite(steh) || Number.isFinite(stem)) {
    return formatMinutesAsHHMM((Number.isFinite(steh) ? steh : 0) * 60 + (Number.isFinite(stem) ? stem : 0)) || '';
  }
  return '';
}

function maybePoundsToKg(value: number | null, explicitUnit: 'kg' | 'lb' | 'unknown' = 'unknown') {
  if (value == null || !Number.isFinite(value) || value <= 0) return 0;
  if (explicitUnit === 'lb') return Math.round(value * 0.453592);
  if (explicitUnit === 'kg') return Math.round(value);
  return Math.round(value > 250000 ? value * 0.453592 : value);
}

function extractSimbriefImportData(payload: unknown): SimbriefImportData | null {
  const root = toRecord(payload);
  const params = toRecord(root.params);
  const general = toRecord(root.general);
  const times = toRecord(root.times);
  const origin = toRecord(root.origin);
  const destination = toRecord(root.destination);
  const aircraft = toRecord(root.aircraft);
  const records = collectNestedRecords(payload);

  const departureIcao = normalizeIcao((typeof origin.icao_code === 'string' ? origin.icao_code : null) || (typeof params.orig === 'string' ? params.orig : null) || pickNestedString(records, ['orig', 'origin_icao', 'departure_icao', 'icao_code']));
  const arrivalIcao = normalizeIcao((typeof destination.icao_code === 'string' ? destination.icao_code : null) || (typeof params.dest === 'string' ? params.dest : null) || pickNestedString(records, ['dest', 'destination_icao', 'arrival_icao', 'icao_code']));
  const departureRunway = normalizeRunwayText((typeof origin.plan_rwy === 'string' ? origin.plan_rwy : null) || (typeof origin.orig_rwy === 'string' ? origin.orig_rwy : null) || (typeof params.origrwy === 'string' ? params.origrwy : null) || pickNestedString(records, ['plan_rwy', 'orig_rwy', 'origrwy', 'departure_runway']));
  const arrivalRunway = normalizeRunwayText((typeof destination.plan_rwy === 'string' ? destination.plan_rwy : null) || (typeof destination.dest_rwy === 'string' ? destination.dest_rwy : null) || (typeof params.destrwy === 'string' ? params.destrwy : null) || pickNestedString(records, ['dest_rwy', 'destrwy', 'arrival_runway']));
  const aircraftType = normalizeAircraftType((typeof aircraft.icaocode === 'string' ? aircraft.icaocode : null) || (typeof params.type === 'string' ? params.type : null) || pickNestedString(records, ['icaocode', 'aircraft_icao', 'aircraft_type', 'type']));
  const registration = (typeof aircraft.reg === 'string' && aircraft.reg.trim()) || (typeof aircraft.registration === 'string' && aircraft.registration.trim()) || (typeof params.reg === 'string' && params.reg.trim()) || pickNestedString(records, ['reg', 'registration', 'aircraft_registration']) || '';
  const route = (typeof general.route === 'string' && general.route.trim()) || (typeof params.route === 'string' && params.route.trim()) || pickNestedString(records, ['route', 'atc_route']) || '';
  const flightLevel = normalizeFlightLevelText((typeof general.initial_altitude === 'string' ? general.initial_altitude : null) || (typeof params.altn === 'string' ? params.altn : null) || pickNestedString(records, ['initial_altitude', 'altitude', 'altn']));
  const costIndex = (typeof general.costindex === 'string' && general.costindex.trim()) || (typeof params.ci === 'string' && params.ci.trim()) || pickNestedString(records, ['costindex', 'ci']) || '';
  const rawFlightNumber = (typeof general.flight_number === 'string' && general.flight_number.trim()) || (typeof params.fltnum === 'string' && params.fltnum.trim()) || pickNestedString(records, ['flight_number', 'fltnum']) || '';
  const callsign = (typeof general.atc_callsign === 'string' && general.atc_callsign.trim()) || (typeof params.callsign === 'string' && params.callsign.trim()) || pickNestedString(records, ['atc_callsign', 'callsign']) || rawFlightNumber;
  const operator = pickNestedString([general, params], ['airline', 'icao_airline']) || normalizeOperatorCode(callsign) || normalizeOperatorCode(rawFlightNumber) || 'UNK';
  const estimatedTime = resolveSimbriefEstimatedTime(times, general, params, records);
  const scheduledOut = parseSimbriefTimestamp((times.sched_out as string | number | undefined) ?? (times.sched_off as string | number | undefined) ?? pickNestedString(records, ['sched_out', 'sched_off', 'departure_time', 'sched_dep']));
  const scheduledIn = parseSimbriefTimestamp((times.sched_in as string | number | undefined) ?? (times.sched_on as string | number | undefined) ?? pickNestedString(records, ['sched_in', 'sched_on', 'arrival_time', 'sched_arr']));
  const passengers = pickNestedNumber(records, ['pax_count', 'passengers', 'pax']) ?? 0;
  const cargoKgValue = pickNestedNumber(records, ['cargo', 'cargo_kg', 'cargo_weight', 'payload_cargo']);
  const cargoLbValue = pickNestedNumber(records, ['cargo_lb', 'cargo_lbs']);
  const fuelKgValue = pickNestedNumber(records, ['fuel_plan', 'fuel_total', 'plan_ramp', 'block_fuel', 'fuel_kg']);
  const fuelLbValue = pickNestedNumber(records, ['fuel_plan_lb', 'fuel_total_lb', 'plan_ramp_lb', 'block_fuel_lb']);
  const zfwKgValue = pickNestedNumber(records, ['est_zfw', 'zfw', 'zero_fuel_weight', 'zfw_kg']);
  const zfwLbValue = pickNestedNumber(records, ['est_zfw_lb', 'zfw_lb', 'zero_fuel_weight_lb']);
  const towKgValue = pickNestedNumber(records, ['est_tow', 'tow', 'takeoff_weight', 'tow_kg']);
  const towLbValue = pickNestedNumber(records, ['est_tow_lb', 'tow_lb', 'takeoff_weight_lb']);
  const generatedAtMs = parseSimbriefTimestamp((params.time_generated as string | number | undefined) ?? (general.time_generated as string | number | undefined) ?? pickNestedString(records, ['time_generated', 'generated', 'created_at', 'fetch_time'])) ?? 0;

  if (!departureIcao || !arrivalIcao || !aircraftType || !route || generatedAtMs <= 0) return null;

  return {
    generatedAtMs,
    departureIcao,
    arrivalIcao,
    departureRunway,
    arrivalRunway,
    aircraftType,
    registration: registration.trim().toUpperCase(),
    route,
    flightLevel: flightLevel || 'FL350',
    costIndex: costIndex || '28',
    flightNumber: normalizeFlightNumberWithOperator(rawFlightNumber, operator),
    callsign,
    operator,
    estimatedTime,
    plannedDepartureTime: formatTimeInputFromTimestamp(scheduledOut),
    plannedArrivalTime: formatTimeInputFromTimestamp(scheduledIn),
    passengers,
    cargoKg: cargoKgValue ?? maybePoundsToKg(cargoLbValue, 'lb'),
    fuelKg: fuelKgValue ?? maybePoundsToKg(fuelLbValue, 'lb'),
    zfwKg: zfwKgValue != null ? maybePoundsToKg(zfwKgValue) : maybePoundsToKg(zfwLbValue, 'lb'),
    towKg: towKgValue != null ? maybePoundsToKg(towKgValue) : maybePoundsToKg(towLbValue, 'lb'),
  };
}

async function fetchLatestSimbriefOFP(username: string): Promise<SimbriefImportData | null> {
  const target = username.trim();
  if (!target) return null;
  const url = `https://www.simbrief.com/api/xml.fetcher.php?username=${encodeURIComponent(target)}&json=1`;
  const payload = await requestJsonFromUrl<unknown>(url);
  return extractSimbriefImportData(payload);
}

async function fetchMetarByIcao(icao: string): Promise<string | null> {
  const code = normalizeIcao(icao);
  if (code.length !== 4) return null;
  const text = await requestTextFromUrl(`https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(code)}`);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  return (lines.find((line) => line.toUpperCase().startsWith(code)) ?? lines[0]).replace(/\s+/g, ' ').trim();
}

function summarizeMetar(rawMetar: string | null): string | null {
  if (!rawMetar) return null;
  const tokens = rawMetar.replace(/=/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const wind = tokens.find((item) => /^(VRB|\d{3})\d{2,3}(G\d{2,3})?(KT|MPS)$/.test(item.toUpperCase()));
  const qnh = tokens.find((item) => /^Q\d{4}$/.test(item.toUpperCase())) ?? tokens.find((item) => /^A\d{4}$/.test(item.toUpperCase()));
  const visibility = tokens.find((item) => /^\d{4}$/.test(item) || /SM$/i.test(item));
  return [wind, visibility, qnh].filter(Boolean).join(' · ') || rawMetar.split(' ').slice(0, 4).join(' ');
}

function parseMetarClouds(tokens: string[]) {
  const labels: Record<string, string> = {
    FEW: '少云',
    SCT: '疏云',
    BKN: '多云',
    OVC: '阴天',
    VV: '垂直能见度',
  };
  const clouds = tokens.filter((token) => /^(FEW|SCT|BKN|OVC|VV)\d{3}/.test(token.toUpperCase()));
  if (clouds.length === 0) return null;
  return clouds
    .slice(0, 2)
    .map((token) => {
      const upper = token.toUpperCase();
      const prefix = upper.startsWith('VV') ? 'VV' : upper.slice(0, 3);
      const height = Number(upper.slice(prefix.length, prefix.length + 3)) * 100;
      return Number.isFinite(height) ? `${labels[prefix] ?? prefix} ${height.toLocaleString('zh-CN')} ft` : labels[prefix] ?? prefix;
    })
    .join(' / ');
}

function parseMetarWeather(tokens: string[]) {
  const weatherCodes: Array<[string, string]> = [
    ['TS', '雷暴'],
    ['RA', '雨'],
    ['DZ', '毛毛雨'],
    ['SN', '雪'],
    ['SH', '阵性降水'],
    ['FZ', '冻降水'],
    ['FG', '雾'],
    ['BR', '轻雾'],
    ['HZ', '霾'],
  ];
  const matched = weatherCodes
    .filter(([code]) => tokens.some((token) => token.toUpperCase().includes(code)))
    .map(([, label]) => label);
  return matched.length > 0 ? matched.slice(0, 3).join(' / ') : '无显著天气';
}

function parseMetarWind(tokens: string[]) {
  const token = tokens.find((item) => /^(VRB|\d{3})\d{2,3}(G\d{2,3})?(KT|MPS)$/.test(item.toUpperCase()));
  if (!token) return null;
  const match = token.toUpperCase().match(/^(VRB|\d{3})(\d{2,3})(G(\d{2,3}))?(KT|MPS)$/);
  if (!match) return token.toUpperCase();
  const direction = match[1] === 'VRB' ? 'VRB' : `${match[1]}°`;
  const unit = match[5] === 'MPS' ? 'm/s' : 'kt';
  const gust = match[4] ? ` G${Number(match[4])}` : '';
  return `${direction} ${Number(match[2])}${gust} ${unit}`;
}

function parseMetarQnh(tokens: string[]) {
  const qnh = tokens.find((token) => /^Q\d{4}$/.test(token.toUpperCase()));
  if (qnh) return `${qnh.slice(1)} hPa`;
  const altimeter = tokens.find((token) => /^A\d{4}$/.test(token.toUpperCase()));
  if (altimeter) return `${altimeter.slice(1)} inHg`;
  return null;
}

function parseMetarVisibility(token: string | undefined) {
  if (!token) return null;
  if (/^\d{4}$/.test(token)) return `${Number(token).toLocaleString('zh-CN')} m`;
  return token.toUpperCase();
}

function extractMetarHighlights(rawMetar: string | null, runway?: string): MetarHighlight[] {
  if (!rawMetar) {
    return [
      { label: '风', value: '--' },
      { label: '修压', value: '--' },
      { label: '天气', value: '--' },
      { label: '跑道', value: runway?.trim() ? runway.trim().toUpperCase() : '--' },
    ];
  }
  const tokens = rawMetar.replace(/=/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const visibility = parseMetarVisibility(tokens.find((token) => /^\d{4}$/.test(token) || /SM$/i.test(token)));
  const wind = parseMetarWind(tokens);
  const weather = parseMetarWeather(tokens);
  const clouds = parseMetarClouds(tokens);
  const qnh = parseMetarQnh(tokens);
  return [
    { label: '风', value: wind ?? '--' },
    { label: '修压', value: qnh ?? '--' },
    { label: '天气', value: weather ?? '--' },
    { label: '云量', value: clouds ?? '--' },
    { label: '能见度', value: visibility ?? '--' },
    { label: '跑道', value: runway?.trim() ? runway.trim().toUpperCase() : '--' },
  ];
}

function unwrapDispatch(response: DispatchCurrentApi) {
  return {
    currentAirportIcao: normalizeIcao(response.current_airport_icao ?? response.data?.current_airport_icao),
    dispatch: response.dispatch ?? response.data?.dispatch ?? null,
  };
}

function toDispatchedFlight(record: DispatchApiRecord): DispatchedFlight {
  const payload = toRecord(record.dispatch_payload);
  const form = toRecord(payload.form);
  const selected = toRecord(form.selectedFlight ?? payload.selectedFlight);
  const operator = String(record.operator_code || selected.operator || 'CCA');
  const flightNumber = String(record.flight_number || selected.flightNumber || record.callsign || 'UNKNOWN');
  const callsign = String(record.callsign || selected.callsign || `${operator}${flightNumber.replace(/\D/g, '')}`);
  const selectedFlight: DispatchFlightOption = {
    id: String(record.route_id ?? record.id),
    flightNumber,
    operator,
    callsign,
    fleetSourceIds: [],
    aircraftTypes: [],
  };

  return {
    id: String(record.id),
    dispatchId: record.id,
    createdAt: record.created_at || new Date().toISOString(),
    departureIcao: normalizeIcao(record.departure_icao) || '----',
    arrivalIcao: normalizeIcao(record.arrival_icao) || '----',
    departureRunway: typeof form.departureRunway === 'string' ? form.departureRunway : '',
    arrivalRunway: typeof form.arrivalRunway === 'string' ? form.arrivalRunway : '',
    operators: [operator],
    estimatedTime: String(form.estimatedTime || payload.estimatedTime || '00:00'),
    distanceNm: toNumber(form.distanceNm ?? payload.distanceNm, 0),
    aircraftTypes: [String(record.aircraft_type || form.selectedAircraftType || 'UNK')],
    selectedFlight,
    selectedAircraftType: String(record.aircraft_type || form.selectedAircraftType || 'UNK'),
    selectedRegistration: String(record.registration || form.selectedRegistration || '--'),
    costIndex: toNumber(form.costIndex, 0),
    flightLevel: String(form.flightLevel || 'FL350'),
    route: String(form.route || payload.route || ''),
    passengerCount: toNumber(form.passengerCount, 0),
    bagPassengerCount: toNumber(form.bagPassengerCount, 0),
    payloadKg: toNumber(form.payloadKg, 0),
    network: ((form.network ?? payload.network) === 'VATSIM' ? 'VATSIM' : 'Offline') as NetworkMode,
  };
}

function createLocalQuickDispatch(params: {
  departureAirport: SelectedAirport;
  arrivalAirport: SelectedAirport;
  routeAvailability: RouteAvailability;
}): DispatchedFlight {
  const { departureAirport, arrivalAirport, routeAvailability } = params;
  const dep = departureAirport.icao;
  const arr = arrivalAirport.icao;
  const routeId = `local-quick-${dep}-${arr}-${Date.now()}`;
  const distanceNm = distanceNmBetweenAirports(departureAirport, arrivalAirport);
  const selectedFlight: DispatchFlightOption = {
    id: routeId,
    flightNumber: 'QUICK',
    operator: 'CCA',
    callsign: `CCA${Math.floor(1000 + Math.random() * 9000)}`,
    fleetSourceIds: [],
    aircraftTypes: [],
  };

  return {
    id: routeId,
    localOnly: true,
    localDepartureAirport: departureAirport,
    localArrivalAirport: arrivalAirport,
    localPlannedDepartureTime: '',
    localPlannedArrivalTime: '',
    localZfwKg: 0,
    localFuelKg: 0,
    localTakeoffWeightKg: 0,
    createdAt: new Date().toISOString(),
    departureIcao: dep,
    arrivalIcao: arr,
    departureRunway: '',
    arrivalRunway: '',
    operators: ['CCA'],
    estimatedTime: '00:00',
    distanceNm,
    aircraftTypes: [],
    selectedFlight,
    selectedAircraftType: 'TBD',
    selectedRegistration: '--',
    costIndex: 0,
    flightLevel: 'TBD',
    route: routeAvailability.status === 'available' ? `${dep} DCT ${arr}` : `${dep} DCT ${arr}`,
    passengerCount: 0,
    bagPassengerCount: 0,
    payloadKg: 0,
    network: 'Offline',
  };
}

function BentoPanel({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        'min-w-0 rounded-[6px] border border-[#2A2B2B] bg-[#151515] p-4 shadow-none transition-colors hover:border-[#3a3a3a] hover:bg-[#191919]',
        className
      )}
    >
      {children}
    </section>
  );
}

function PanelLabel({ icon: Icon, children }: { icon: typeof Plane; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.12em] text-[#8A8A8A]">
      <Icon className="h-3.5 w-3.5 stroke-[1.25]" />
      <span>{children}</span>
    </div>
  );
}

function ProfileSignal({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-mono text-[8px] uppercase tracking-[0.16em] text-[#777777]">{label}</div>
      <div className="mt-1 truncate font-mono text-[12px] text-[#FEFEFE]">{value}</div>
    </div>
  );
}

function StatHint({ value, tone = 'blue' }: { value: string; tone?: 'blue' | 'cyan' | 'green' | 'rose' }) {
  return (
    <span
      className={cn(
        'mt-1 inline-flex max-w-full truncate rounded-[4px] border px-1.5 py-0.5 font-mono text-[8px] leading-none',
        tone === 'rose'
          ? 'border-rose-200/20 bg-rose-200/8 text-rose-100/85'
          : tone === 'green'
            ? 'border-emerald-200/20 bg-emerald-200/8 text-emerald-100/85'
            : tone === 'cyan'
              ? 'border-cyan-200/20 bg-cyan-200/8 text-cyan-100/85'
              : 'border-sky-200/20 bg-sky-200/8 text-sky-100/85'
      )}
    >
      {value}
    </span>
  );
}

function AirlineOperationsMap({
  className,
  simconnectStatus,
  departureAirport,
  arrivalAirport,
  onAirportPick,
}: {
  className?: string;
  simconnectStatus: string;
  departureAirport?: SelectedAirport | null;
  arrivalAirport?: SelectedAirport | null;
  onAirportPick?: (role: AirportPickerRole, airport: AirportMapPoint) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapTilerContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);
  const weatherLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const labelsLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const airportLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const routeLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const mapTilerRef = useRef<{ map: any; windLayer: any | null } | null>(null);
  const airportIndexLoadedRef = useRef(false);
  const [mapReadyTick, setMapReadyTick] = useState(0);
  const [mapZoom, setMapZoom] = useState(4);
  const [weatherEnabled, setWeatherEnabled] = useState(true);
  const [weatherTileUrl, setWeatherTileUrl] = useState<string | null>(null);
  const [weatherBlockedFromZoom, setWeatherBlockedFromZoom] = useState<number | null>(null);
  const [windRequested, setWindRequested] = useState(false);
  const [windEnabled, setWindEnabled] = useState(false);
  const [windOpacity, setWindOpacity] = useState(50);
  const [windLayerVisible, setWindLayerVisible] = useState(false);
  const [windLayerReadyTick, setWindLayerReadyTick] = useState(0);
  const [labelsEnabled, setLabelsEnabled] = useState(false);
  const [airportLayerEnabled, setAirportLayerEnabled] = useState(true);
  const [airportPoints, setAirportPoints] = useState<AirportMapPoint[]>([]);
  const [airportViewportTick, setAirportViewportTick] = useState(0);

  const syncMapTilerToLeaflet = useCallback((mapTiler = mapTilerRef.current) => {
    const map = mapRef.current;
    if (!map || !mapTiler) return;
    const center = map.getCenter();
    mapTiler.map.resize?.();
    mapTiler.map.jumpTo({
      center: [center.lng, center.lat],
      zoom: leafletZoomToMapTilerZoom(map.getZoom()),
    });
    mapTiler.map.triggerRepaint?.();
  }, []);

  const handleWindToggle = useCallback(() => {
    if (windRequested) {
      setWindRequested(false);
      setWindEnabled(false);
      return;
    }
    setWindRequested(true);
    setWindEnabled(true);
  }, [windRequested]);

  useEffect(() => {
    let disposed = false;

    void (async () => {
      const L = await import('leaflet');
      if (disposed || !containerRef.current) return;

      leafletRef.current = L;
      const map = L.map(containerRef.current, {
        zoomControl: true,
        attributionControl: false,
        worldCopyJump: true,
        preferCanvas: true,
        minZoom: HOME_MAP_MIN_ZOOM,
        maxZoom: HOME_MAP_MAX_ZOOM,
        maxBounds: HOME_MAP_MAX_BOUNDS,
        maxBoundsViscosity: 1,
      }).setView([33.5, 96.5], 4);
      map.getContainer().style.background = 'transparent';

      const weatherPane = map.createPane('home-weather-overlay');
      weatherPane.style.zIndex = '340';
      weatherPane.style.pointerEvents = 'none';
      const labelsPane = map.createPane('home-labels-overlay');
      labelsPane.style.zIndex = '430';
      labelsPane.style.pointerEvents = 'none';
      const routePane = map.createPane('home-route-overlay');
      routePane.style.zIndex = '520';
      routePane.style.pointerEvents = 'none';
      const airportPane = map.createPane('home-airport-overlay');
      airportPane.style.zIndex = '560';

      L.tileLayer(BASE_TILE_CARTO_URL, {
        opacity: 1,
        minZoom: HOME_MAP_MIN_ZOOM,
        maxZoom: HOME_MAP_MAX_ZOOM,
        subdomains: ['a', 'b', 'c'],
        updateWhenIdle: true,
        updateWhenZooming: false,
        keepBuffer: 1,
      }).addTo(map);

      mapRef.current = map;
      window.setTimeout(() => map.invalidateSize(), 120);
      setMapReadyTick((tick) => tick + 1);
      setMapZoom(map.getZoom());
      map.on('zoomend', () => {
        setMapZoom(map.getZoom());
        setAirportViewportTick((value) => value + 1);
      });
      map.on('moveend', () => setAirportViewportTick((value) => value + 1));
    })();

    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
      layerGroupRef.current = null;
      weatherLayerRef.current = null;
      labelsLayerRef.current = null;
      airportLayerRef.current = null;
      routeLayerRef.current = null;
      mapTilerRef.current?.map.remove();
      mapTilerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!weatherEnabled) return;
    let cancelled = false;
    const loadWeatherFrame = async () => {
      try {
        const response = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const resolved = resolveRainViewerLatestTile(await response.json());
        if (cancelled) return;
        setWeatherTileUrl(resolved.url);
        setWeatherBlockedFromZoom(null);
      } catch {
        if (!cancelled) setWeatherTileUrl(null);
      }
    };
    void loadWeatherFrame();
    const timer = window.setInterval(loadWeatherFrame, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [weatherEnabled]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    weatherLayerRef.current?.remove();
    weatherLayerRef.current = null;
    const runtimeMaxZoom =
      weatherBlockedFromZoom != null
        ? Math.min(WEATHER_MAX_SUPPORTED_ZOOM, weatherBlockedFromZoom - 1)
        : WEATHER_MAX_SUPPORTED_ZOOM;
    if (!weatherEnabled || !weatherTileUrl || mapZoom > runtimeMaxZoom) return;
    const layer = L.tileLayer(weatherTileUrl, {
      pane: 'home-weather-overlay',
      opacity: 0.5,
      maxNativeZoom: runtimeMaxZoom,
      maxZoom: runtimeMaxZoom,
      updateWhenIdle: true,
    });
    layer.on('tileerror', () => {
      const currentZoom = map.getZoom();
      setWeatherBlockedFromZoom((prev) => (prev == null ? currentZoom : Math.min(prev, currentZoom)));
    });
    layer.addTo(map);
    weatherLayerRef.current = layer;
  }, [weatherEnabled, weatherTileUrl, mapReadyTick, mapZoom, weatherBlockedFromZoom]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    labelsLayerRef.current?.remove();
    labelsLayerRef.current = null;
    if (!labelsEnabled) return;
    const layer = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}.png', {
      pane: 'home-labels-overlay',
      opacity: 0.5,
      maxZoom: 20,
      subdomains: ['a', 'b', 'c'],
    });
    layer.addTo(map);
    labelsLayerRef.current = layer;
  }, [labelsEnabled, mapReadyTick]);

  useEffect(() => {
    if (!airportLayerEnabled || !mapReadyTick || airportIndexLoadedRef.current) return;
    let cancelled = false;
    const loadAirportIndex = async () => {
      try {
        const points = await fetchAirportMapIndex();
        if (cancelled) return;
        airportIndexLoadedRef.current = true;
        setAirportPoints(points);
      } catch {
        if (!cancelled) setAirportPoints([]);
      }
    };
    void loadAirportIndex();
    return () => {
      cancelled = true;
    };
  }, [airportLayerEnabled, mapReadyTick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    airportLayerRef.current?.remove();
    airportLayerRef.current = null;
    if (!airportLayerEnabled || airportPoints.length === 0) return;

    const group = L.layerGroup();
    const visibleAirports = pickVisibleAirportPoints(airportPoints, map, L, map.getZoom());
    for (const airport of visibleAirports) {
      const marker = L.marker([airport.latitude, airport.longitude], {
        pane: 'home-airport-overlay',
        icon: createAirportChartIcon(L, airport),
        keyboard: false,
        title: airport.icao,
      });
      const title = airport.name ? escapeHtml(airport.name) : 'Airport';
      const subtitle = airport.iata ? `${escapeHtml(airport.icao)} / ${escapeHtml(airport.iata)}` : escapeHtml(airport.icao);
      marker.bindTooltip(`<div class="airport-tooltip-grid"><b>${subtitle}</b><span>${title}</span></div>`, {
        className: 'airport-chart-tooltip',
        direction: 'top',
        offset: [0, -8],
        opacity: 1,
      });
      marker.on('click', () => {
        if (!onAirportPick) return;
        const menu = document.createElement('div');
        menu.className = 'airport-action-menu';
        menu.innerHTML = `
          <div class="airport-action-menu__header">
            <span class="airport-action-menu__icao">${subtitle}</span>
            <span class="airport-action-menu__name">${title}</span>
          </div>
          <div class="airport-action-menu__actions">
            <button type="button" data-role="departure">设置为起飞机场</button>
            <button type="button" data-role="arrival">设置为落地机场</button>
          </div>
        `;
        const popup = L.popup({
          closeButton: false,
          className: 'airport-action-popup',
          offset: [0, -6],
        })
          .setLatLng([airport.latitude, airport.longitude])
          .setContent(menu);
        menu.querySelectorAll<HTMLButtonElement>('button[data-role]').forEach((button) => {
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const role = button.dataset.role === 'arrival' ? 'arrival' : 'departure';
            onAirportPick(role, airport);
            map.closePopup(popup);
          });
        });
        popup.openOn(map);
      });
      marker.addTo(group);
    }
    group.addTo(map);
    airportLayerRef.current = group;
    return () => {
      group.remove();
      if (airportLayerRef.current === group) airportLayerRef.current = null;
    };
  }, [airportLayerEnabled, airportPoints, airportViewportTick, mapReadyTick, mapZoom, onAirportPick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    routeLayerRef.current?.remove();
    routeLayerRef.current = null;
    if (!departureAirport || !arrivalAirport) return;

    const points = buildGreatCirclePoints(departureAirport, arrivalAirport);
    if (points.length <= 1) return;

    const group = L.layerGroup();
    for (const longitudeOffset of [-360, 0, 360]) {
      const line = shiftCoordinates(points, longitudeOffset);
      L.polyline(line, {
        pane: 'home-route-overlay',
        color: '#FF6B63',
        weight: 2,
        opacity: 0.82,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);
      L.polyline(line, {
        pane: 'home-route-overlay',
        color: '#FFE4DF',
        weight: 6,
        opacity: 0.08,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(group);
    }

    for (const longitudeOffset of [-360, 0, 360]) {
      for (const [lat, lon] of [points[0], points[points.length - 1]]) {
        L.circleMarker([lat, lon + longitudeOffset], {
          pane: 'home-route-overlay',
          radius: 4.5,
          color: '#FFD8D2',
          weight: 1,
          fillColor: '#FF6B63',
          fillOpacity: 0.7,
          opacity: 0.88,
          interactive: false,
        }).addTo(group);
      }
    }

    group.addTo(map);
    routeLayerRef.current = group;
    return () => {
      group.remove();
      if (routeLayerRef.current === group) routeLayerRef.current = null;
    };
  }, [arrivalAirport, departureAirport, mapReadyTick]);

  useEffect(() => {
    if (!windEnabled) {
      mapTilerRef.current?.windLayer?.animate(0);
      mapTilerRef.current?.windLayer?.setOpacity?.(0);
      mapTilerRef.current?.map.remove();
      mapTilerRef.current = null;
      setWindLayerVisible(false);
      return;
    }
    const map = mapRef.current;
    const container = mapTilerContainerRef.current;
    if (!map || !container) return;
    let cancelled = false;
    const initWind = async () => {
      if (!HOME_MAPTILER_KEY) return;
      try {
        const [maptilersdk, maptilerweather] = await Promise.all([import('@maptiler/sdk'), import('@maptiler/weather')]);
        if (cancelled) return;
        maptilersdk.config.apiKey = HOME_MAPTILER_KEY;
        if (!mapTilerRef.current) {
          const center = map.getCenter();
          const mtMap = new maptilersdk.Map({
            container,
            style: EMPTY_MAPTILER_STYLE,
            center: [center.lng, center.lat],
            zoom: leafletZoomToMapTilerZoom(map.getZoom()),
            projection: 'mercator',
            pitch: 0,
            bearing: 0,
            interactive: false,
            fadeDuration: 0,
          });
          mapTilerRef.current = { map: mtMap, windLayer: null };
        }
        const finalizeWindLayer = () => {
          if (cancelled || !mapTilerRef.current?.windLayer) return;
          syncMapTilerToLeaflet(mapTilerRef.current);
          mapTilerRef.current.windLayer.setOpacity?.(windOpacity / 100);
          mapTilerRef.current.windLayer.animate?.(1);
          window.requestAnimationFrame(() => {
            if (cancelled) return;
            syncMapTilerToLeaflet(mapTilerRef.current);
            mapTilerRef.current?.windLayer?.animate?.(1);
            setWindLayerVisible(true);
            setWindLayerReadyTick((value) => value + 1);
          });
        };
        const attachWindLayer = () => {
          if (cancelled || !mapTilerRef.current || mapTilerRef.current.windLayer) return;
          const windLayer = new maptilerweather.WindLayer({
            opacity: windOpacity / 100,
            color: [201, 230, 255, 204],
            fastColor: [126, 245, 255, 235],
            density: 1.8,
            size: 1.35,
            speed: 0.0012,
            fadeFactor: 0.08,
          });
          mapTilerRef.current.map.addLayer(windLayer);
          mapTilerRef.current.windLayer = windLayer;
          finalizeWindLayer();
        };
        if (!mapTilerRef.current.windLayer) {
          if (!mapTilerRef.current.map.loaded()) {
            mapTilerRef.current.map.once('load', attachWindLayer);
            return;
          }
          attachWindLayer();
          return;
        }
        finalizeWindLayer();
      } catch {
        if (!cancelled) setWindLayerVisible(false);
      }
    };
    void initWind();
    return () => {
      cancelled = true;
    };
  }, [windEnabled, windOpacity, mapReadyTick, syncMapTilerToLeaflet]);

  useEffect(() => {
    const map = mapRef.current;
    const mapTiler = mapTilerRef.current;
    if (!windEnabled || !map || !mapTiler) return;
    let rafId: number | null = null;
    const syncView = () => {
      if (rafId != null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncMapTilerToLeaflet(mapTiler);
      });
    };
    map.on('move', syncView);
    map.on('zoom', syncView);
    map.on('moveend', syncView);
    map.on('zoomend', syncView);
    syncView();
    return () => {
      if (rafId != null) window.cancelAnimationFrame(rafId);
      map.off('move', syncView);
      map.off('zoom', syncView);
      map.off('moveend', syncView);
      map.off('zoomend', syncView);
    };
  }, [mapReadyTick, syncMapTilerToLeaflet, windEnabled, windLayerReadyTick]);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false, animate: false });
      mapTilerRef.current?.map.resize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    layerGroupRef.current?.remove();
    layerGroupRef.current = L.layerGroup().addTo(map);
  }, [mapReadyTick]);

  return (
    <div className={cn('relative mt-4 min-h-0 flex-1 overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A]', className)}>
      <div
        ref={mapTilerContainerRef}
        className={cn(
          'maptiler-wind-overlay pointer-events-none absolute inset-0 z-[320] transition-opacity duration-150 ease-out',
          windLayerVisible ? 'opacity-100' : 'opacity-0'
        )}
      />
      <div ref={containerRef} className="absolute inset-0 z-[260] h-full w-full" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_48%_42%,rgba(255,99,99,0.09),transparent_34%)]" />
      <div className="absolute right-3 top-3 z-[1200] flex max-w-[calc(100%-6rem)] items-center gap-2 rounded-[8px] border border-white/[0.12] bg-black/50 px-2 py-1.5 text-[10px] text-[#d4dbe8] backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setWeatherEnabled((value) => !value)}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            weatherEnabled ? 'border-sky-300/25 bg-sky-300/12 text-sky-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
        >
          <CloudRain className="h-3 w-3" />
          {weatherEnabled ? '降水 ON' : '降水 OFF'}
        </button>
        <span className="h-3.5 w-px bg-white/[0.14]" />
        <button
          type="button"
          onClick={handleWindToggle}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            windRequested ? 'border-teal-300/25 bg-teal-300/12 text-teal-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
        >
          <Wind className="h-3 w-3" />
          {windRequested ? '高空风 ON' : '高空风 OFF'}
        </button>
        {windRequested ? (
          <>
            <input
              type="range"
              min={20}
              max={85}
              value={windOpacity}
              onChange={(event) => setWindOpacity(Number(event.target.value))}
              className="h-3 w-18 accent-teal-300"
              title="高空风图层透明度"
            />
            <span className="font-mono text-[9px] text-[#9eb3cb]">{Math.round(windOpacity)}%</span>
          </>
        ) : null}
        <span className="h-3.5 w-px bg-white/[0.14]" />
        <button
          type="button"
          onClick={() => setAirportLayerEnabled((value) => !value)}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            airportLayerEnabled ? 'border-amber-200/25 bg-amber-200/10 text-amber-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
        >
          <Radio className="h-3 w-3" />
          {airportLayerEnabled ? '机场 ON' : '机场 OFF'}
        </button>
        <span className="h-3.5 w-px bg-white/[0.14]" />
        <button
          type="button"
          onClick={() => setLabelsEnabled((value) => !value)}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            labelsEnabled ? 'border-cyan-300/25 bg-cyan-300/12 text-cyan-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
        >
          <MapPin className="h-3 w-3" />
          {labelsEnabled ? '城市标注 ON' : '城市标注 OFF'}
        </button>
      </div>
      <div className="pointer-events-none absolute right-3 top-[3.85rem] z-[1200] flex items-center gap-2 rounded-[8px] border border-white/[0.08] bg-black/45 px-2 py-1 text-[9px] text-[#cbd5e1] backdrop-blur-sm">
        <span
          className={cn(
            'h-1.5 w-1.5 rounded-full',
            simconnectStatus === 'connected'
              ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.55)]'
              : simconnectStatus === 'connecting'
                ? 'bg-amber-300 shadow-[0_0_10px_rgba(252,211,77,0.45)]'
                : 'bg-white/30'
          )}
        />
        <span className="uppercase tracking-[0.14em] text-[#7f8794]">SimConnect</span>
        <span className="font-mono text-[#d9e2ef]">
          {simconnectStatus === 'connected' ? 'ONLINE' : simconnectStatus === 'connecting' ? 'CONNECTING' : 'OFFLINE'}
        </span>
      </div>
    </div>
  );
}

type MissionDockMode = 'explore' | 'route-draft' | 'preflight' | 'active-flight';

function MissionDockMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="font-mono text-[8px] uppercase tracking-[0.16em] text-[#6f7784]">{label}</div>
      <div className="mt-0.5 truncate font-mono text-[10px] text-[#dfe7f2]">{value}</div>
    </div>
  );
}

function MissionDockButton({
  children,
  onClick,
  variant = 'secondary',
  disabled = false,
}: {
  children: React.ReactNode;
  onClick: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[5px] border px-3 font-mono text-[8px] uppercase tracking-[0.12em] transition-colors active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100',
        disabled
          ? 'border-white/[0.05] bg-white/[0.015] text-[#555] opacity-70'
          : variant === 'primary'
            ? 'border-[#FF6363]/40 bg-[#FF6363]/12 text-[#FEFEFE] hover:border-[#FF6363]/60 hover:bg-[#FF6363]/18'
            : 'border-white/[0.08] bg-white/[0.025] text-[#DADADA] hover:border-white/[0.14] hover:bg-white/[0.05]'
      )}
    >
      {children}
    </button>
  );
}

function HomeMapDataPanel({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="pointer-events-auto rounded-[10px] bg-[rgba(16,16,16,0.56)] p-3 shadow-[0_10px_26px_rgba(0,0,0,0.36),inset_0_0_0_1px_rgba(255,255,255,0.12)] backdrop-blur-xl">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[9px] uppercase tracking-[0.24em] text-[#6b7280]">{title}</div>
        {action}
      </div>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function HudInfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 text-[10px]">
      <span className="shrink-0 text-[#7a7a7a]">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-[10px] text-white">{value}</span>
    </div>
  );
}

function EditableFieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex items-center justify-between gap-2 text-[8px] uppercase tracking-[0.16em] text-[#8b95a4]">
      <span>{children}</span>
      <span className="rounded-full border border-[#FF6363]/20 bg-[#FF6363]/8 px-1.5 py-0.5 font-mono text-[7px] tracking-[0.08em] text-[#ffb0aa]">EDIT</span>
    </span>
  );
}

function SelectableFieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex items-center justify-between gap-2 text-[8px] uppercase tracking-[0.16em] text-[#8b95a4]">
      <span>{children}</span>
      <span className="rounded-full border border-sky-200/15 bg-sky-200/[0.06] px-1.5 py-0.5 font-mono text-[7px] tracking-[0.08em] text-[#a9c7df]">SELECT</span>
    </span>
  );
}

function HudInput({
  value,
  onChange,
  placeholder,
  type = 'text',
  icon = 'edit',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  icon?: 'edit' | 'pax';
}) {
  const Icon = icon === 'pax' ? UserRound : Pencil;
  return (
    <div className="group relative min-w-0">
      <Icon className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#FF9C96]/70 transition-colors group-focus-within:text-[#ffd0ca]" />
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? '可稍后填写'}
        className="h-7 w-full min-w-0 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 pl-7 font-mono text-[10px] text-white outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors placeholder:text-[#665f64] hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus:border-[#FF8A84]/55 focus:bg-[#FF6363]/[0.08]"
      />
    </div>
  );
}

function HudTextarea({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="group relative min-w-0">
      <Pencil className="pointer-events-none absolute left-2 top-2 h-3 w-3 text-[#FF9C96]/70 transition-colors group-focus-within:text-[#ffd0ca]" />
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder ?? '可稍后填写'}
        rows={3}
        className="min-h-[70px] w-full min-w-0 resize-y rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 py-2 pl-7 font-mono text-[10px] leading-4 text-white outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors placeholder:text-[#665f64] hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus:border-[#FF8A84]/55 focus:bg-[#FF6363]/[0.08]"
      />
    </div>
  );
}

function FlightLevelInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const digits = normalizeFlightLevelText(value).replace(/^FL/, '').replace(/\D/g, '');
  return (
    <div className="group grid h-7 min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus-within:border-[#FF8A84]/55 focus-within:bg-[#FF6363]/[0.08]">
      <span className="flex h-full items-center border-r border-white/[0.07] px-2 text-[#FFB0AA]">FL</span>
      <input
        inputMode="numeric"
        value={digits}
        onChange={(event) => {
          const nextDigits = event.target.value.replace(/\D/g, '').slice(0, 3);
          onChange(nextDigits ? normalizeFlightLevelText(`FL${nextDigits}`) : 'FL');
        }}
        placeholder="350"
        className="h-full min-w-0 bg-transparent px-2 font-mono text-[10px] text-white outline-none placeholder:text-[#665f64]"
      />
    </div>
  );
}

function AircraftSelectButton({
  value,
  onClick,
}: {
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group grid h-7 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/34 hover:bg-[#FF6363]/[0.07]"
    >
      <Plane className="h-3 w-3 text-[#FF9C96]/75 transition-colors group-hover:text-[#ffd0ca]" />
      <span className={cn('truncate text-left', value ? 'text-white' : 'text-[#665f64]')}>{value || '选择飞机'}</span>
      <Search className="h-3 w-3 text-[#7f8794]" />
    </button>
  );
}

function WeatherHudBlock({ label, icao, metar }: { label: string; icao: string; metar: AirportMetarStatus }) {
  const highlights = extractMetarHighlights(metar.raw);
  return (
    <div className="rounded-[9px] border border-white/[0.08] bg-black/20 px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{label}</span>
        <span className="font-mono text-[10px] text-[#e5e7eb]">{icao}</span>
      </div>
      <div className="mb-2 rounded-[7px] bg-white/[0.03] px-2 py-1.5 font-mono text-[9px] leading-4 text-[#b9c4d3]">
        {metar.loading ? 'METAR LOADING' : metar.raw ?? metar.error ?? 'METAR PENDING'}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {highlights.map((item) => (
          <div key={`${label}-${item.label}`} className="rounded-[7px] bg-white/[0.035] px-2 py-1 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
            <div className="text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">{item.label}</div>
            <div className="mt-0.5 truncate text-[9px] text-[#d9e2ef]" title={item.value}>
              {item.value}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AircraftSelectorOverlay({
  open,
  selectedAircraftId,
  selectedRegistration,
  onSelect,
  onClose,
}: {
  open: boolean;
  selectedAircraftId?: number;
  selectedRegistration: string;
  onSelect: (aircraft: AccountAircraftItem) => void;
  onClose: () => void;
}) {
  const token = useAuthStore((state) => state.token);
  const authHeaders = useMemo(() => (token ? { Authorization: `Bearer ${token}` } : undefined), [token]);
  const [createOpen, setCreateOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [accountAircraft, setAccountAircraft] = useState<AccountAircraftItem[]>([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [manualRegistration, setManualRegistration] = useState('');
  const [manualType, setManualType] = useState('');
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [importQuery, setImportQuery] = useState('');
  const [airlineAircraft, setAirlineAircraft] = useState<AirlineAircraftItem[]>([]);
  const [airlineLoading, setAirlineLoading] = useState(false);
  const [airlineError, setAirlineError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);

  const loadAccountAircraft = useCallback(async (search = query) => {
    if (!token) {
      setAccountAircraft([]);
      setAccountError('请先登录后选择个人飞机');
      return;
    }
    setAccountLoading(true);
    setAccountError(null);
    try {
      const params = new URLSearchParams({ limit: '200' });
      if (search.trim()) params.set('q', search.trim());
      const payload = await apiRequest<AccountAircraftApiResponse>(`/api/me/aircraft?${params.toString()}`, {
        method: 'GET',
        headers: authHeaders,
      });
      setAccountAircraft(normalizeAccountAircraftPayload(payload));
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : '个人飞机加载失败');
    } finally {
      setAccountLoading(false);
    }
  }, [authHeaders, query, token]);

  useEffect(() => {
    if (!open) return;
    void loadAccountAircraft('');
  }, [loadAccountAircraft, open]);

  useEffect(() => {
    if (!open) return;
    const timeout = window.setTimeout(() => void loadAccountAircraft(query), 220);
    return () => window.clearTimeout(timeout);
  }, [loadAccountAircraft, open, query]);

  useEffect(() => {
    if (!open || !createOpen) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setAirlineLoading(true);
      setAirlineError(null);
      try {
        const params = new URLSearchParams({ limit: '50' });
        if (importQuery.trim()) params.set('q', importQuery.trim());
        const payload = await apiRequest<AirlineAircraftApiResponse>(`/api/aircraft?${params.toString()}`, {
          method: 'GET',
          signal: controller.signal,
        });
        setAirlineAircraft(normalizeAirlineAircraftPayload(payload));
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setAirlineError(error instanceof Error ? error.message : '虚航机队加载失败');
      } finally {
        setAirlineLoading(false);
      }
    }, 220);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [createOpen, importQuery, open]);

  const resetCreateFlow = useCallback(() => {
    setCreateOpen(false);
    setManualRegistration('');
    setManualType('');
    setManualError(null);
    setImportQuery('');
    setImportError(null);
    setAirlineError(null);
    setImportingId(null);
  }, []);

  const closeSelector = useCallback(() => {
    resetCreateFlow();
    onClose();
  }, [onClose, resetCreateFlow]);

  if (!open) return null;

  const importedSourceKeys = new Set(accountAircraft.flatMap(accountAircraftSourceKeys));
  const importedRegistrations = new Set(accountAircraft.map((aircraft) => aircraft.registration));

  const handleCreateManual = async () => {
    const registration = manualRegistration.trim().toUpperCase();
    const aircraftTypeIcao = manualType.trim().toUpperCase();
    if (!registration || !aircraftTypeIcao || !token) return;
    setManualSaving(true);
    setManualError(null);
    try {
      const payload = await apiRequest<AccountAircraftApiResponse>('/api/me/aircraft', {
        method: 'POST',
        headers: authHeaders,
        body: { registration, aircraft_type_icao: aircraftTypeIcao },
      });
      const created = normalizeAccountAircraftPayload(payload)[0];
      if (created) {
        setManualRegistration('');
        setManualType('');
        setAccountAircraft((current) => [created, ...current.filter((aircraft) => aircraft.id !== created.id)]);
        onSelect(created);
        closeSelector();
      } else {
        await loadAccountAircraft('');
      }
    } catch (error) {
      setManualError(error instanceof Error ? error.message : '创建飞机失败');
    } finally {
      setManualSaving(false);
    }
  };

  const handleImport = async (aircraft: AirlineAircraftItem) => {
    if (!token) return;
    const sourceAircraftId = aircraft.sourceAircraftId ? Number(aircraft.sourceAircraftId) : null;
    const internalAircraftId = Number(aircraft.id);
    const importBody =
      sourceAircraftId != null && Number.isFinite(sourceAircraftId)
        ? { source_aircraft_id: sourceAircraftId, source_airline_id: 265 }
        : Number.isFinite(internalAircraftId)
          ? { aircraft_id: internalAircraftId, source_airline_id: 265 }
          : null;
    if (!importBody) {
      setImportError('这架飞机缺少可导入的源 ID');
      return;
    }
    setImportingId(aircraft.id);
    setImportError(null);
    try {
      const payload = await apiRequest<AccountAircraftApiResponse>('/api/me/aircraft/import', {
        method: 'POST',
        headers: authHeaders,
        body: importBody,
      });
      const imported = normalizeAccountAircraftPayload(payload)[0];
      if (imported) {
        setAccountAircraft((current) => [imported, ...current.filter((item) => item.id !== imported.id)]);
        onSelect(imported);
        closeSelector();
      } else {
        await loadAccountAircraft('');
      }
    } catch (error) {
      setImportError(error instanceof Error ? error.message : '导入飞机失败');
      await loadAccountAircraft('');
    } finally {
      setImportingId(null);
    }
  };

  return (
    <section className="pointer-events-auto absolute left-[326px] top-[132px] z-[1350] w-[380px] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
      <div className="border-b border-white/[0.07] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">Aircraft Asset</div>
            <div className="mt-1 text-[13px] font-medium text-white">{createOpen ? '快速创建飞机' : '选择飞机'}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {createOpen ? (
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
                Back
              </button>
            ) : null}
            <button type="button" onClick={closeSelector} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
              Close
            </button>
          </div>
        </div>
      </div>

      {!createOpen ? (
        <div className="p-3">
          <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
            <Search className="h-3 w-3 text-[#7f8794]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value.toUpperCase())}
              className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
              placeholder="搜索注册号 / 机型"
            />
          </label>

          <div className="mt-2.5 max-h-[192px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {accountLoading ? <div className="py-8 text-center text-[11px] text-[#7f8794]">正在加载个人飞机...</div> : null}
            {!accountLoading && accountError ? <div className="py-8 text-center text-[11px] text-rose-200/80">{accountError}</div> : null}
            {!accountLoading && !accountError && accountAircraft.length === 0 ? (
              <div className="py-8 text-center text-[11px] text-[#7f8794]">
                还没有个人飞机，可以
                <button type="button" onClick={() => setCreateOpen(true)} className="mx-1 text-rose-100 underline decoration-[#FF6363]/45 underline-offset-4 hover:text-white">
                  快速创建
                </button>
                。
              </div>
            ) : null}
            {!accountLoading && !accountError
              ? accountAircraft.map((aircraft) => (
                  <button
                    key={aircraft.id}
                    type="button"
                    onClick={() => {
                      onSelect(aircraft);
                      closeSelector();
                    }}
                    className={cn(
                      'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                      selectedAircraftId === aircraft.id || selectedRegistration === aircraft.registration
                        ? 'border-[#FF6363]/34 bg-[#FF6363]/10'
                        : 'border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.05]'
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-[11px] text-white">{aircraft.registration}</span>
                      <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">{aircraft.aircraftTypeIcao}{aircraft.nickname ? ` · ${aircraft.nickname}` : ''}</span>
                    </span>
                    <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">{aircraft.sourceType === 'airline_import' ? 'Imported' : 'Manual'}</span>
                  </button>
                ))
              : null}
          </div>
          {accountAircraft.length > 0 ? (
            <button type="button" onClick={() => setCreateOpen(true)} className="mt-3 h-8 w-full rounded-[6px] border border-white/[0.08] bg-white/[0.025] font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] transition-colors hover:border-[#FF6363]/25 hover:bg-[#FF6363]/[0.06] hover:text-white">
              Quick Create
            </button>
          ) : null}
        </div>
      ) : (
        <div className="p-3">
          <div className="rounded-[8px] border border-white/[0.08] bg-black/20 p-2.5">
            <div className="font-mono text-[8px] uppercase tracking-[0.16em] text-[#7f8794]">Manual Aircraft</div>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)_84px_auto] gap-1.5">
              <input value={manualRegistration} onChange={(event) => setManualRegistration(event.target.value.toUpperCase())} className="h-8 min-w-0 rounded-[6px] border border-white/[0.08] bg-black/24 px-2 font-mono text-[10px] text-white outline-none focus:border-[#FF6363]/45" placeholder="B-308M" />
              <input value={manualType} onChange={(event) => setManualType(event.target.value.toUpperCase())} className="h-8 min-w-0 rounded-[6px] border border-white/[0.08] bg-black/24 px-2 font-mono text-[10px] text-white outline-none focus:border-[#FF6363]/45" placeholder="B738" />
              <button type="button" disabled={manualSaving || !manualRegistration.trim() || !manualType.trim()} onClick={() => void handleCreateManual()} className="h-8 rounded-[6px] border border-[#FF6363]/30 bg-[#FF6363]/10 px-2 font-mono text-[8px] uppercase tracking-[0.1em] text-rose-100 transition-colors hover:bg-[#FF6363]/16 disabled:cursor-not-allowed disabled:border-white/[0.06] disabled:bg-white/[0.02] disabled:text-[#565f6b]">
                Create
              </button>
            </div>
            {manualError ? <div className="mt-2 text-[9px] text-rose-200/80">{manualError}</div> : null}
          </div>

          <div className="mt-3 font-mono text-[8px] uppercase tracking-[0.16em] text-[#7f8794]">Or Import From Fleet</div>
          <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
            <Search className="h-3 w-3 text-[#7f8794]" />
            <input
              value={importQuery}
              onChange={(event) => setImportQuery(event.target.value.toUpperCase())}
              className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
              placeholder="搜索虚航注册号 / 机型 / SELCAL"
            />
          </label>
          <div className="mt-2.5 max-h-[300px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {airlineLoading ? <div className="py-10 text-center text-[11px] text-[#7f8794]">正在加载虚航机队...</div> : null}
            {!airlineLoading && airlineError ? <div className="py-6 text-center text-[11px] text-rose-200/80">{airlineError}</div> : null}
            {!airlineLoading && !airlineError && importError ? <div className="rounded-[7px] border border-rose-300/18 bg-rose-300/[0.06] px-2.5 py-2 text-[10px] text-rose-100/85">{importError}</div> : null}
            {!airlineLoading && !airlineError && airlineAircraft.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">没有匹配到虚航飞机。</div> : null}
            {!airlineLoading && !airlineError
              ? airlineAircraft.map((aircraft) => {
                  const sourceKeys = [aircraft.id, aircraft.sourceAircraftId].filter((value): value is string => Boolean(value));
                  const alreadyImported =
                    sourceKeys.some((key) => importedSourceKeys.has(key)) || importedRegistrations.has(aircraft.registration);
                  return (
                    <button
                      key={`${aircraft.id}-${aircraft.registration}`}
                      type="button"
                      disabled={alreadyImported || importingId === aircraft.id || !aircraft.fleetTypeCode}
                      onClick={() => void handleImport(aircraft)}
                      className={cn(
                        'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed',
                        alreadyImported
                          ? 'border-white/[0.05] bg-white/[0.015] opacity-55'
                          : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[11px] text-white">{aircraft.registration}</span>
                        <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">{aircraft.fleetTypeCode ?? 'TYPE --'} · {aircraft.name}</span>
                      </span>
                      <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">
                        {alreadyImported ? 'Imported' : importingId === aircraft.id ? 'Importing' : 'Import'}
                      </span>
                    </button>
                  );
                })
              : null}
          </div>
        </div>
      )}
    </section>
  );
}

function QuickDispatchHud({
  open,
  collapsed,
  dispatch,
  departureAirport,
  arrivalAirport,
  departureMetar,
  arrivalMetar,
  routeAvailability,
  simbriefImporting,
  onImportSimbrief,
  onUpdateDispatch,
  onCollapse,
  onExpand,
}: {
  open: boolean;
  collapsed: boolean;
  dispatch: DispatchedFlight | null;
  departureAirport: SelectedAirport | null;
  arrivalAirport: SelectedAirport | null;
  departureMetar: AirportMetarStatus;
  arrivalMetar: AirportMetarStatus;
  routeAvailability: RouteAvailability;
  simbriefImporting: boolean;
  onImportSimbrief: () => void;
  onUpdateDispatch: (patch: Partial<DispatchedFlight>) => void;
  onCollapse: () => void;
  onExpand: () => void;
}) {
  const [aircraftPickerOpen, setAircraftPickerOpen] = useState(false);
  if (!open) return null;
  const dep = departureAirport?.icao ?? '----';
  const arr = arrivalAirport?.icao ?? '----';
  const distanceLabel = dispatch?.distanceNm ? `${Math.round(dispatch.distanceNm).toLocaleString('zh-CN')} nm` : '-- nm';
  const estimatedTime = dispatch?.estimatedTime || '--:--';
  const selectedFlight = dispatch?.selectedFlight;
  const flightNumber = selectedFlight?.flightNumber ?? '';
  const plannedDeparture = dispatch?.localPlannedDepartureTime ?? '';
  const plannedArrival = dispatch?.localPlannedArrivalTime ?? '';
  const passengerCount = String(dispatch?.passengerCount || '');
  const zfwKg = String(dispatch?.localZfwKg || '');
  const fuelKg = String(dispatch?.localFuelKg || '');
  const takeoffWeightKg = String(dispatch?.localTakeoffWeightKg || '');
  const aircraftType = dispatch?.selectedAircraftType ?? '';
  const registration = dispatch?.selectedRegistration ?? '';
  const aircraftSelection = [aircraftType, registration].filter((item) => item && item !== '--').join(' / ');
  const routeText = dispatch?.route ?? '';
  const cruiseLevel = dispatch?.flightLevel ?? '';
  const costIndex = String(dispatch?.costIndex ?? '');
  const routeLabel =
    routeAvailability.status === 'checking'
      ? 'CHECKING'
      : routeAvailability.status === 'available'
        ? `${routeAvailability.routeCount} vCCA ROUTE${routeAvailability.routeCount > 1 ? 'S' : ''}`
        : routeAvailability.status === 'empty'
          ? 'NO vCCA ROUTE'
          : routeAvailability.status === 'error'
            ? 'ROUTE SERVICE ERROR'
            : 'SELECT AIRPORTS';
  const routeTone =
    routeAvailability.status === 'available'
      ? 'border-[#FF6363]/30 bg-[#FF6363]/12 text-rose-100'
      : routeAvailability.status === 'checking'
        ? 'border-amber-200/25 bg-amber-200/10 text-amber-100'
        : 'border-white/[0.08] bg-white/[0.025] text-[#8A94A3]';

  return (
    <div className="pointer-events-none absolute inset-0 z-[1250] p-4">
      <div
        className="relative grid h-full min-h-0 transition-[grid-template-columns,column-gap] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          gridTemplateColumns: collapsed ? '0px minmax(0,1fr)' : '310px minmax(0,1fr)',
          columnGap: collapsed ? '0px' : '0.625rem',
        }}
      >
        <div className="relative min-h-0 overflow-visible rounded-[12px] bg-transparent">
          <div
            className="group relative h-full min-h-0 overflow-visible rounded-[12px] bg-transparent will-change-transform"
            style={{
              width: 310,
              opacity: collapsed ? 0 : 1,
              filter: collapsed ? 'blur(1px)' : 'blur(0px)',
              pointerEvents: collapsed ? 'none' : 'auto',
              transform: collapsed ? 'translate3d(-328px,0,0)' : 'translate3d(0,0,0)',
              transition:
                'transform 520ms cubic-bezier(0.22,1,0.36,1), opacity 260ms ease-out, filter 520ms cubic-bezier(0.22,1,0.36,1)',
            }}
          >
            <button
              type="button"
              onClick={onCollapse}
              className="pointer-events-auto absolute -right-3 top-1/2 z-[1300] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-black/55 text-[#dce6f3] opacity-0 shadow-[0_10px_24px_rgba(0,0,0,0.36)] backdrop-blur-md transition-[opacity,transform,background-color] duration-200 ease-out hover:bg-white/[0.08] group-hover:translate-x-0.5 group-hover:opacity-100 focus-visible:opacity-100"
              title="收起快速签派"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <div className="h-full min-h-0 overflow-hidden rounded-[12px]">
              <div className="h-full min-h-0 space-y-2.5 overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
                <HomeMapDataPanel
                  title="Flight Info"
                  action={
                    <button
                      type="button"
                      onClick={onImportSimbrief}
                      disabled={simbriefImporting}
                      className="pointer-events-auto rounded-[7px] border border-[#FF6363]/24 bg-[#FF6363]/8 px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] text-rose-100 transition-colors hover:bg-[#FF6363]/14 disabled:cursor-wait disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#7f8794]"
                    >
                      {simbriefImporting ? 'Importing...' : 'Import from SimBrief'}
                    </button>
                  }
                >
                  <div className="rounded-[9px] border border-white/[0.08] bg-black/20 px-2.5 py-2.5">
                    <div className="mb-2 rounded-[7px] border border-[#FF6363]/14 bg-[#FF6363]/[0.035] px-2 py-1.5 text-[9px] leading-3 text-[#aab3c2]">
                      带铅笔的字段可随时补填，不影响开始执飞。
                    </div>
                    <div className="grid gap-2">
                      <label className="grid gap-1">
                        <EditableFieldLabel>Flight Number</EditableFieldLabel>
                        <HudInput
                          value={flightNumber}
                          placeholder="QUICK"
                          onChange={(value) => {
                            if (!dispatch || !selectedFlight) return;
                            onUpdateDispatch({
                              selectedFlight: {
                                ...selectedFlight,
                                flightNumber: value.toUpperCase(),
                                callsign: value.toUpperCase() || selectedFlight.callsign,
                              },
                            });
                          }}
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="grid gap-1">
                          <EditableFieldLabel>STD</EditableFieldLabel>
                          <HudInput value={plannedDeparture} type="time" onChange={(value) => onUpdateDispatch({ localPlannedDepartureTime: value })} />
                        </label>
                        <label className="grid gap-1">
                          <EditableFieldLabel>STA</EditableFieldLabel>
                          <HudInput value={plannedArrival} type="time" onChange={(value) => onUpdateDispatch({ localPlannedArrivalTime: value })} />
                        </label>
                      </div>
                      <div className="grid gap-1.5">
                        <HudInfoRow label="Route" value={<>{dep} → {arr}</>} />
                        <HudInfoRow label="Departure" value={departureAirport?.name ?? '--'} />
                        <HudInfoRow label="Arrival" value={arrivalAirport?.name ?? '--'} />
                        <HudInfoRow label="Distance" value={distanceLabel} />
                        <HudInfoRow label="ETE" value={estimatedTime} />
                      </div>
                    </div>
                  </div>
                </HomeMapDataPanel>

                <HomeMapDataPanel title="Dispatch Info">
                  <div className="rounded-[9px] border border-white/[0.08] bg-black/20 px-2.5 py-2.5">
                    <div className="grid gap-2">
                      <label className="grid gap-1">
                        <SelectableFieldLabel>Aircraft</SelectableFieldLabel>
                        <AircraftSelectButton value={aircraftSelection} onClick={() => setAircraftPickerOpen(true)} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>Route</EditableFieldLabel>
                        <HudTextarea value={routeText} placeholder={`${dep} DCT ${arr}`} onChange={(value) => onUpdateDispatch({ route: value.toUpperCase() })} />
                      </label>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <label className="grid gap-1">
                        <EditableFieldLabel>Cruise</EditableFieldLabel>
                        <FlightLevelInput value={cruiseLevel} onChange={(value) => onUpdateDispatch({ flightLevel: value })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>Cost Index</EditableFieldLabel>
                        <HudInput value={costIndex} onChange={(value) => onUpdateDispatch({ costIndex: Number(value) || 0 })} />
                      </label>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <label className="grid gap-1">
                        <EditableFieldLabel>PAX</EditableFieldLabel>
                        <HudInput value={passengerCount} icon="pax" onChange={(value) => onUpdateDispatch({ passengerCount: Number(value) || 0 })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>ZFW KG</EditableFieldLabel>
                        <HudInput value={zfwKg} onChange={(value) => onUpdateDispatch({ localZfwKg: Number(value) || 0 })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>FUEL KG</EditableFieldLabel>
                        <HudInput value={fuelKg} onChange={(value) => onUpdateDispatch({ localFuelKg: Number(value) || 0 })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>TOW KG</EditableFieldLabel>
                        <HudInput value={takeoffWeightKg} onChange={(value) => onUpdateDispatch({ localTakeoffWeightKg: Number(value) || 0 })} />
                      </label>
                    </div>
                  </div>
                </HomeMapDataPanel>

                <HomeMapDataPanel title="Weather">
                  <div className="space-y-2">
                    <WeatherHudBlock label="Departure" icao={dep} metar={departureMetar} />
                    <WeatherHudBlock label="Arrival" icao={arr} metar={arrivalMetar} />
                    <div className="flex items-center justify-between rounded-[8px] border border-white/[0.08] bg-black/20 px-2.5 py-1.5 text-[10px]">
                      <span className="text-[#7a7a7a]">Route Source</span>
                      <span className={cn('rounded-full border px-1.5 py-0.5 font-mono text-[8px] uppercase', routeTone)}>{routeLabel}</span>
                    </div>
                  </div>
                </HomeMapDataPanel>
              </div>
            </div>
          </div>
        </div>
        {collapsed ? (
          <button
            type="button"
            onClick={onExpand}
            className="pointer-events-auto absolute left-0 top-1/2 z-[1300] flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-black/55 text-[#dce6f3] shadow-[0_10px_24px_rgba(0,0,0,0.36)] backdrop-blur-md transition-[transform,background-color,box-shadow] duration-200 ease-out hover:translate-x-0.5 hover:bg-white/[0.08] hover:shadow-[0_12px_28px_rgba(0,0,0,0.42)]"
            title="展开快速签派"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        ) : null}
        <AircraftSelectorOverlay
          open={aircraftPickerOpen && !collapsed}
          selectedAircraftId={dispatch?.accountAircraftId}
          selectedRegistration={registration}
          onSelect={(aircraft) => {
            onUpdateDispatch({
              accountAircraftId: aircraft.id,
              selectedAircraftType: aircraft.aircraftTypeIcao,
              selectedRegistration: aircraft.registration,
            });
          }}
          onClose={() => setAircraftPickerOpen(false)}
        />
      </div>
    </div>
  );
}

function AirportPickerField({
  label,
  airport,
  metar,
  placeholder,
  onOpen,
  onClear,
}: {
  label: string;
  airport: SelectedAirport | null;
  metar: AirportMetarStatus;
  placeholder: string;
  onOpen: () => void;
  onClear: () => void;
}) {
  const selected = airport != null;
  const code = airport?.iata ? `${airport.icao} / ${airport.iata}` : airport?.icao;
  const metarText = metar.loading ? 'METAR loading' : metar.summary ?? metar.error ?? null;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        'group flex h-[74px] min-w-0 cursor-pointer items-center gap-3 rounded-[6px] border bg-[#0A0A0A]/62 px-3 py-2 text-left transition-colors',
        selected
          ? 'border-[#FF6363]/24 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]'
          : 'border-[#2A2B2B] hover:border-white/[0.13]'
      )}
    >
      <span className="min-w-[92px] shrink-0">
        <span className="flex items-center gap-1.5">
          <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">{label}</span>
          {airport?.isBase ? <span className="rounded-full border border-amber-200/20 bg-amber-200/10 px-1.5 py-0.5 font-mono text-[7px] uppercase tracking-[0.08em] text-amber-100">Base</span> : null}
        </span>
        {selected ? (
          <span className="mt-2 block whitespace-nowrap font-mono text-[15px] leading-none text-[#FEFEFE]">{code}</span>
        ) : null}
      </span>

      <span className="h-9 w-px shrink-0 bg-white/[0.08]" />

      <span className="min-w-0 flex-1">
        {selected ? (
          <>
            <span className="block truncate text-[12px] font-medium text-[#dfe7f2]">{airport.name}</span>
            {metarText ? (
              <span className={cn('mt-1 block truncate font-mono text-[8px] uppercase tracking-[0.1em]', metar.error ? 'text-rose-200/80' : 'text-[#798292]')}>
                {metarText}
              </span>
            ) : null}
          </>
        ) : (
          <span className="block truncate text-[12px] font-medium text-[#dfe7f2]">{placeholder}</span>
        )}
      </span>
      {selected ? (
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onClear();
          }}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] border border-white/[0.07] bg-white/[0.025] text-[#7f8794] transition-colors hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-100"
          aria-label={`Clear ${label} airport`}
          title={`Clear ${label} airport`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function MissionDock({
  pilotName,
  pilotCode,
  currentAirport,
  lastFlightSince,
  departure,
  arrival,
  departureAirport,
  arrivalAirport,
  departureMetar,
  arrivalMetar,
  dispatch,
  quickDispatchPreflight,
  isTracking,
  routeProgress,
  activeDistance,
  markerLeft,
  statusText,
  shouldUseWaitingText,
  confirmingDelete,
  routeAvailability,
  quickDispatchHudOpen,
  quickDispatchHudCollapsed,
  onOpenAirportSearch,
  onClearAirport,
  onPrimaryAction,
  onSecondaryAction,
  onVccaDispatch,
  onDeleteDispatch,
  onStartDelete,
  onCancelDelete,
}: {
  pilotName: string;
  pilotCode: string;
  currentAirport: string;
  lastFlightSince: string;
  departure: string;
  arrival: string;
  departureAirport: SelectedAirport | null;
  arrivalAirport: SelectedAirport | null;
  departureMetar: AirportMetarStatus;
  arrivalMetar: AirportMetarStatus;
  dispatch: DispatchedFlight | null;
  quickDispatchPreflight: boolean;
  isTracking: boolean;
  routeProgress: number;
  activeDistance: string;
  markerLeft: string;
  statusText: string;
  shouldUseWaitingText: boolean;
  confirmingDelete: boolean;
  routeAvailability: RouteAvailability;
  quickDispatchHudOpen: boolean;
  quickDispatchHudCollapsed: boolean;
  onOpenAirportSearch: (role: AirportPickerRole) => void;
  onClearAirport: (role: AirportPickerRole) => void;
  onPrimaryAction: () => void;
  onSecondaryAction: () => void;
  onVccaDispatch: () => void;
  onDeleteDispatch: () => void;
  onStartDelete: () => void;
  onCancelDelete: () => void;
}) {
  const hasRouteDraft = departure.length > 0 || arrival.length > 0;
  const hasPreflight = Boolean(dispatch) || quickDispatchPreflight;
  const mode: MissionDockMode = isTracking ? 'active-flight' : hasPreflight ? 'preflight' : hasRouteDraft ? 'route-draft' : 'explore';
  const modeLabel =
    mode === 'active-flight'
      ? 'ACARS Recording'
      : mode === 'preflight'
        ? 'Dispatch Ready'
        : mode === 'route-draft'
          ? 'Route Draft'
          : 'Mission Standby';
  const primaryLabel =
    mode === 'active-flight' ? 'Open ACARS' : mode === 'preflight' ? 'Review Dispatch' : mode === 'route-draft' ? 'Continue Dispatch' : 'Create Dispatch';
  const secondaryLabel = mode === 'active-flight' ? 'Flight Workspace' : mode === 'preflight' ? 'Full Edit' : 'Full Dispatch';
  const isLocalQuickPreflight = quickDispatchPreflight && !isTracking;
  const title =
    mode === 'explore'
      ? '准备下一段航班'
      : mode === 'route-draft'
        ? `${departure || '----'} → ${arrival || '----'}`
        : isLocalQuickPreflight
          ? `${(dispatch?.departureIcao ?? departure) || '----'} → ${(dispatch?.arrivalIcao ?? arrival) || '----'}`
        : dispatch?.selectedFlight.callsign || dispatch?.selectedFlight.flightNumber || `${departure || '----'} → ${arrival || '----'}`;
  const statusTone =
    mode === 'active-flight'
      ? 'bg-[#FF6363] text-[#FF6363]'
      : mode === 'preflight'
        ? 'bg-[#FEFEFE] text-[#FEFEFE]'
        : mode === 'route-draft'
          ? 'bg-[#FFB86B] text-[#FFB86B]'
          : 'bg-[#777] text-[#777]';
  const greeting = getPilotGreeting();
  const initials = (pilotCode !== '----' ? pilotCode : pilotName).slice(0, 2).toUpperCase();
  const hasVccaRoute = routeAvailability.status === 'available' && routeAvailability.routeCount > 0;
  const canQuickDispatch = departureAirport != null && arrivalAirport != null;

  return (
    <section
      className={cn(
        'absolute bottom-5 right-5 z-[500] h-[120px] overflow-hidden rounded-[8px] border border-[#2A2B2B]/90 px-4 py-3.5 shadow-[0_18px_54px_rgba(0,0,0,0.38)] backdrop-blur-md transition-[left,background-color,border-color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        quickDispatchHudOpen && !quickDispatchHudCollapsed ? 'left-[350px]' : 'left-5',
        mode === 'active-flight'
          ? 'bg-[radial-gradient(circle_at_72%_18%,rgba(255,99,99,0.13),transparent_30%),linear-gradient(135deg,rgba(17,17,17,0.82),rgba(10,10,10,0.72))]'
          : mode === 'preflight'
            ? 'bg-[linear-gradient(135deg,rgba(255,99,99,0.08),rgba(10,10,10,0.72))]'
            : 'bg-[linear-gradient(135deg,rgba(18,18,18,0.8),rgba(10,10,10,0.68))]'
      )}
    >
      <div className="grid h-full min-w-0 grid-cols-[minmax(248px,0.48fr)_minmax(420px,1.5fr)_auto] items-stretch gap-4">
        <div className="grid min-w-0 grid-rows-[auto_auto] content-center gap-2.5 border-r border-white/[0.07] pr-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-[#FF6363]/22 bg-[#FF6363]/8 font-mono text-[12px] text-[#FEFEFE]">
              {initials}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <div className="truncate text-[13px] font-medium leading-none text-[#FEFEFE]">
                  {greeting}，{pilotName}
                </div>
                <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full shadow-[0_0_12px_currentColor]', statusTone)} />
              </div>
              <div className="mt-1.5 flex min-w-0 items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-[#858585]">
                <span className="truncate">{pilotCode}</span>
                <span className="h-1 w-1 shrink-0 rounded-full bg-[#444]" />
                <span className={cn('truncate', mode === 'active-flight' ? 'text-[#FF8A84]' : 'text-[#8A8A8A]')}>{modeLabel}</span>
              </div>
            </div>
          </div>

          <div className="relative h-[32px] min-w-0 overflow-hidden">
            <div
              className={cn(
                'absolute inset-x-0 top-1/2 -translate-y-1/2 transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                isLocalQuickPreflight
                  ? 'opacity-100 blur-0'
                  : 'pointer-events-none translate-y-[calc(-50%+5px)] opacity-0 blur-[1px]'
              )}
            >
              <div className="codex-preflight-wait min-w-0 truncate font-mono text-[11px] tracking-[0.06em]">
              等待您泊入机位...
              </div>
            </div>

            <div
              className={cn(
                'absolute inset-0 grid min-w-0 grid-cols-[minmax(0,72px)_minmax(0,1fr)] items-center gap-3 transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                isLocalQuickPreflight
                  ? 'pointer-events-none -translate-y-1.5 opacity-0 blur-[1px]'
                  : 'translate-y-0 opacity-100 blur-0'
              )}
            >
              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">Current</div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[#FEFEFE]">{currentAirport}</div>
              </div>

              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">Last</div>
                <div className="mt-0.5 truncate text-[11px] text-[#dfe7f2]">{lastFlightSince}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="relative min-w-0 overflow-hidden">
          {mode === 'active-flight' ? (
            <>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">Active Route</div>
                  <div className="mt-1.5 flex min-w-0 items-center gap-2">
                    <div className="truncate font-mono text-[18px] leading-none text-[#FEFEFE]">{title}</div>
                    {!title.includes('→') ? <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#FF736D]" /> : null}
                  </div>
                  <div className={cn('mt-2 text-[11px] leading-4', shouldUseWaitingText ? 'codex-waiting-text' : 'text-[#E8E8E8]')}>{statusText}</div>
                </div>
              </div>

              <div className="mt-3 min-w-0">
                  <div className="relative h-7">
                    <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-white/[0.12]" />
                    <div
                      className="absolute left-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-[#FF6363]/70 via-[#ffb1a8]/90 to-[#ffe0d8]/70 transition-[width] duration-500 ease-out"
                      style={{ width: markerLeft }}
                    />
                    <div className="absolute left-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-[#FFAAA2]/50 bg-[#111]" />
                    <div className="absolute right-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-white/25 bg-[#111]" />
                    <div
                      className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#FFD3CD]/50 bg-[#FF6363]/20 shadow-[0_0_18px_rgba(255,99,99,0.42)] transition-[left] duration-500 ease-out"
                      style={{ left: markerLeft }}
                    >
                      <span className="absolute inset-1 rounded-full bg-[#FF736D] shadow-[0_0_12px_rgba(255,99,99,0.8)]" />
                      {isTracking ? <span className="absolute inset-[-7px] animate-ping rounded-full border border-[#FF8A84]/20" /> : null}
                    </div>
                  </div>
              </div>

              <div className="mt-1 grid grid-cols-5 gap-3 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
                <MissionDockMetric label="Progress" value={`${routeProgress}%`} />
                <MissionDockMetric label="ETE" value={dispatch?.estimatedTime || '--:--'} />
                <MissionDockMetric label="Distance" value={activeDistance} />
                <MissionDockMetric label="Network" value={dispatch?.network || 'Offline'} />
                <MissionDockMetric label="Status" value={isTracking ? 'Executing' : 'Ready'} />
              </div>
            </>
          ) : (
            <>
            <div
              className={cn(
                'absolute inset-0 grid h-full min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2.5 transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                isLocalQuickPreflight
                  ? 'pointer-events-none translate-y-2 scale-[0.985] opacity-0 blur-[1px]'
                  : 'translate-y-0 scale-100 opacity-100 blur-0'
              )}
            >
              <AirportPickerField
                label="Departure"
                airport={departureAirport}
                metar={departureMetar}
                placeholder="搜索机场，或从地图选择"
                onOpen={() => onOpenAirportSearch('departure')}
                onClear={() => onClearAirport('departure')}
              />
              <ArrowRight className="h-3.5 w-3.5 text-[#FF6363]/90" />
              <AirportPickerField
                label="Arrival"
                airport={arrivalAirport}
                metar={arrivalMetar}
                placeholder="搜索机场，或从地图选择"
                onOpen={() => onOpenAirportSearch('arrival')}
                onClear={() => onClearAirport('arrival')}
              />
            </div>

            <div
              className={cn(
                'absolute inset-0 grid h-full min-w-0 grid-cols-[minmax(0,1fr)_minmax(176px,0.42fr)] items-center gap-5 transition-[opacity,transform,filter] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                isLocalQuickPreflight
                  ? 'translate-y-0 scale-100 opacity-100 blur-0'
                  : 'pointer-events-none -translate-y-2 scale-[0.985] opacity-0 blur-[1px]'
              )}
            >
              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">Preflight Route</div>
                <div className="mt-1.5 truncate font-mono text-[18px] leading-none text-[#FEFEFE]">{title}</div>
                <div className={cn('mt-1.5 truncate text-[11px] leading-none', shouldUseWaitingText ? 'codex-waiting-text' : 'text-[#E8E8E8]')}>{statusText}</div>
              </div>

              <div className="grid min-w-0 grid-cols-2 gap-3 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
                <MissionDockMetric label="Distance" value={activeDistance} />
                <MissionDockMetric label="ETE" value={dispatch?.estimatedTime || '--:--'} />
              </div>
            </div>
            </>
          )}
        </div>

        <div className="flex w-[178px] shrink-0 flex-col items-stretch justify-center gap-2 border-l border-white/[0.07] pl-4 transition-[width,opacity,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]">
          {mode === 'explore' || mode === 'route-draft' ? (
            <>
              {hasVccaRoute ? (
                <MissionDockButton onClick={onVccaDispatch} variant="primary">
                  Dispatch with vCCA
                  <ArrowRight className="h-3 w-3" />
                </MissionDockButton>
              ) : null}
              <MissionDockButton onClick={onSecondaryAction} disabled={!canQuickDispatch}>Quick Dispatch</MissionDockButton>
            </>
          ) : mode === 'preflight' && !isTracking ? (
            confirmingDelete ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onDeleteDispatch}
                  className="rounded-[5px] border border-rose-300/30 bg-rose-300/10 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-rose-100 hover:bg-rose-300/18"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-[#8A8A8A] hover:bg-white/[0.05]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onStartDelete}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-white/[0.025] font-mono text-[8px] uppercase tracking-[0.12em] text-[#8A8A8A] transition-colors hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-100"
                title="取消当前签派"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Cancel
              </button>
            )
          ) : (
            <>
              <MissionDockButton onClick={onPrimaryAction} variant="primary">
                {primaryLabel}
                <ArrowRight className="h-3 w-3" />
              </MissionDockButton>
              <MissionDockButton onClick={onSecondaryAction}>{secondaryLabel}</MissionDockButton>
            </>
          )}
          {dispatch && !isTracking && mode !== 'preflight' ? (
            confirmingDelete ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={onDeleteDispatch}
                  className="rounded-[5px] border border-rose-300/30 bg-rose-300/10 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-rose-100 hover:bg-rose-300/18"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.08em] text-[#8A8A8A] hover:bg-white/[0.05]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onStartDelete}
                className="inline-flex h-7 items-center justify-center rounded-[5px] border border-white/[0.08] bg-white/[0.025] text-[#8A8A8A] transition-colors hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-100"
                title="删除当前签派"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )
          ) : null}
        </div>
      </div>
    </section>
  );
}

function AirportSearchOverlay({
  open,
  role,
  query,
  results,
  loading,
  error,
  onQueryChange,
  onSelect,
  onClose,
}: {
  open: boolean;
  role: AirportPickerRole;
  query: string;
  results: SelectedAirport[];
  loading: boolean;
  error: string | null;
  onQueryChange: (value: string) => void;
  onSelect: (airport: SelectedAirport) => void;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div className="absolute inset-0 z-[1600]">
      <button type="button" aria-label="Close airport search" className="absolute inset-0 cursor-default bg-black/16" onClick={onClose} />
      <section className="absolute bottom-[150px] left-1/2 w-[min(620px,calc(100vw-64px))] -translate-x-1/2 overflow-hidden rounded-[8px] border border-[#2A2B2B]/95 bg-[#101010]/92 shadow-[0_22px_70px_rgba(0,0,0,0.48)] backdrop-blur-md">
        <div className="border-b border-white/[0.07] px-4 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">
                {role === 'departure' ? 'Departure Airport' : 'Arrival Airport'}
              </div>
              <div className="mt-1 text-[13px] font-medium text-[#FEFEFE]">搜索并选择机场</div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2.5 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#A0A0A0] hover:bg-white/[0.05]"
            >
              Close
            </button>
          </div>

          <label className="mt-3 grid h-10 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-[#2A2B2B] bg-[#080808]/82 px-3 transition-colors focus-within:border-[#FF6363]/50">
            <Search className="h-3.5 w-3.5 text-[#8A8A8A]" />
            <input
              autoFocus
              value={query}
              onChange={(event) => onQueryChange(event.target.value.toUpperCase())}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && results[0]) onSelect(results[0]);
                if (event.key === 'Escape') onClose();
              }}
              className="h-full min-w-0 border-0 bg-transparent p-0 font-mono text-[13px] text-[#FEFEFE] outline-none placeholder:text-[#565656]"
              placeholder="ICAO / IATA / Airport name"
            />
          </label>
        </div>

        <div className="max-h-[310px] overflow-auto p-2">
          {loading ? <div className="px-3 py-8 text-center text-[11px] text-[#858585]">正在搜索机场...</div> : null}
          {!loading && error ? <div className="px-3 py-8 text-center text-[11px] text-rose-200/80">{error}</div> : null}
          {!loading && !error && results.length === 0 ? (
            <div className="px-3 py-8 text-center text-[11px] text-[#858585]">输入 ICAO、IATA 或机场名称开始搜索。</div>
          ) : null}
          {!loading && !error
            ? results.map((airport) => (
                <button
                  key={airport.icao}
                  type="button"
                  onClick={() => onSelect(airport)}
                  className="grid w-full min-w-0 grid-cols-[78px_minmax(0,1fr)_auto] items-center gap-3 rounded-[6px] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.045]"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[14px] leading-none text-[#FEFEFE]">{airport.icao}</div>
                    <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[#858585]">{airport.iata ?? '--'}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-[#dfe7f2]">{airport.name}</div>
                    <div className="mt-1 truncate text-[10px] text-[#7f8794]">{[airport.countryName, airport.category].filter(Boolean).join(' · ') || 'Airport'}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {airport.isBase ? <span className="rounded-full border border-amber-200/20 bg-amber-200/10 px-2 py-0.5 font-mono text-[8px] uppercase text-amber-100">Base</span> : null}
                    <ArrowRight className="h-3.5 w-3.5 text-[#FF736D]" />
                  </div>
                </button>
              ))
            : null}
        </div>
      </section>
    </div>
  );
}

function getPilotGreeting() {
  const hour = new Date().getHours();
  if (hour < 5) return '夜航辛苦';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function MapAdvisory({ advisory }: { advisory: Notice }) {
  return (
    <div className="codex-float-sheen pointer-events-auto flex w-[min(520px,calc(100vw-172px))] min-w-0 items-center overflow-hidden rounded-[8px] border border-[#2A2B2B]/90 bg-[#101010]/74 px-3 py-2.5 shadow-[0_14px_44px_rgba(0,0,0,0.34)] backdrop-blur-md">
      <div className="mr-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[#FF6363]/20 bg-[#FF6363]/8">
        <span className="h-1.5 w-1.5 rounded-full bg-[#FF6363] shadow-[0_0_12px_rgba(255,99,99,0.55)]" />
      </div>
      <div key={advisory.id} className="codex-advisory-swap min-w-0 flex-1">
        <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#9A9A9A]">
          Advisory // {advisory.tag} // {advisory.time}
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[11px] text-[#FEFEFE]">{advisory.title}</span>
          <span className="h-1 w-1 shrink-0 rounded-full bg-[#444]" />
          <span className="truncate text-[11px] text-[#A0A0A0]">{advisory.body}</span>
        </div>
      </div>
    </div>
  );
}

export function HomeV2Page() {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const simbriefUsername = usePreferencesStore((state) => state.simbriefUsername);
  const dispatch = useDispatchStore((state) => state.dispatchedFlight);
  const setDispatch = useDispatchStore((state) => state.setDispatch);
  const clearDispatch = useDispatchStore((state) => state.clearDispatch);
  const setCurrentAirportIcao = useDispatchStore((state) => state.setCurrentAirportIcao);
  const simconnectStatus = useSimConnectStore((state) => state.status);
  const aircraftData = useSimConnectStore((state) => state.aircraftData);
  const isTracking = useFlightStore((state) => state.isTracking);
  const flightData = useFlightStore((state) => state.flightData);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [departure, setDeparture] = useState('');
  const [arrival, setArrival] = useState('');
  const [departureAirport, setDepartureAirport] = useState<SelectedAirport | null>(null);
  const [arrivalAirport, setArrivalAirport] = useState<SelectedAirport | null>(null);
  const [departureMetar, setDepartureMetar] = useState<AirportMetarStatus>(EMPTY_AIRPORT_METAR);
  const [arrivalMetar, setArrivalMetar] = useState<AirportMetarStatus>(EMPTY_AIRPORT_METAR);
  const [airportSearchRole, setAirportSearchRole] = useState<AirportPickerRole | null>(null);
  const [airportSearchQuery, setAirportSearchQuery] = useState('');
  const [airportSearchResults, setAirportSearchResults] = useState<SelectedAirport[]>([]);
  const [airportSearchLoading, setAirportSearchLoading] = useState(false);
  const [airportSearchError, setAirportSearchError] = useState<string | null>(null);
  const [quickDispatchHudOpen, setQuickDispatchHudOpen] = useState(false);
  const [quickDispatchHudCollapsed, setQuickDispatchHudCollapsed] = useState(false);
  const [quickDispatchPreflight, setQuickDispatchPreflight] = useState(false);
  const [simbriefImporting, setSimbriefImporting] = useState(false);
  const [simbriefNotice, setSimbriefNotice] = useState<{ title: string; body: string } | null>(null);
  const [routeAvailability, setRouteAvailability] = useState<RouteAvailability>({
    status: 'idle',
    departureIcao: null,
    arrivalIcao: null,
    routeCount: 0,
  });

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const run = async () => {
      try {
        const dispatchResponse = await apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelled) return;

        const current = unwrapDispatch(dispatchResponse);
        if (current.currentAirportIcao) setCurrentAirportIcao(current.currentAirportIcao);
        if (current.dispatch) setDispatch(toDispatchedFlight(current.dispatch));
      } catch {
        // Keep the dashboard usable even when one background source is unavailable.
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [setCurrentAirportIcao, setDispatch, token]);

  useEffect(() => {
    if (!dispatch?.localOnly) return;
    setQuickDispatchPreflight(true);
    setQuickDispatchHudOpen(true);
    setQuickDispatchHudCollapsed(false);
    if (dispatch.localDepartureAirport) {
      setDepartureAirport(dispatch.localDepartureAirport);
      setDeparture(dispatch.localDepartureAirport.icao);
    } else if (normalizeIcao(dispatch.departureIcao)) {
      setDeparture(dispatch.departureIcao);
    }
    if (dispatch.localArrivalAirport) {
      setArrivalAirport(dispatch.localArrivalAirport);
      setArrival(dispatch.localArrivalAirport.icao);
    } else if (normalizeIcao(dispatch.arrivalIcao)) {
      setArrival(dispatch.arrivalIcao);
    }
  }, [dispatch]);

  const progress = useMemo(() => {
    if (!dispatch) return 0;
    if (!isTracking || !flightData) return 0;
    const distance = Math.max(1, dispatch.distanceNm || 1);
    return Math.min(100, Math.max(0, Math.round((flightData.distance / distance) * 100)));
  }, [dispatch, flightData, isTracking]);

  const welcomeName = pilot?.name || pilot?.username || 'Pilot';
  const currentAirport = pilot?.current_airport_icao || pilot?.location_airport_icao || '----';
  const profileStats = [
    { label: 'Flights', value: '—', hint: '超越 --%', tone: 'blue' as const },
    { label: 'Hours', value: formatDurationFromSeconds(0), hint: '0天0小时', tone: 'blue' as const },
    { label: 'Distance', value: '—', hint: '绕地球0圈', tone: 'blue' as const },
    { label: 'Avg LDG', value: '--', hint: '--', tone: 'blue' as const },
  ];
  const lastFlightSince = '还未执飞';
  const routeProgress = Math.min(100, Math.max(0, progress));
  const markerLeft = `${3 + routeProgress * 0.94}%`;
  const activeDistance = dispatch?.distanceNm ? `${Math.round(dispatch.distanceNm).toLocaleString('en-US')} nm` : '-- nm';
  const simconnectReady = simconnectStatus === 'connected';
  const simconnectLabel = simconnectReady ? 'CONNECTED' : 'DISCONNECTED';
  const localQuickDispatchActive = Boolean(dispatch?.localOnly) || quickDispatchPreflight;
  const statusText = isTracking
    ? '正在执行航班，ACARS 正在记录飞行数据。'
    : localQuickDispatchActive
      ? '等待您泊入机位...'
    : !dispatch
      ? '暂无签派任务。'
      : !simconnectReady
        ? '等待 SimConnect 连接。启动模拟器后系统会自动检测。'
        : !aircraftData
          ? 'SimConnect 已连接，正在等待飞机数据流。'
          : '签派已就绪。进入模拟器冷舱/静止状态后即可开始执飞。';
  const shouldShowWaitMotion = Boolean((dispatch || quickDispatchPreflight) && !isTracking);
  const shouldUseWaitingText = isTracking || shouldShowWaitMotion;
  const dispatchState = isTracking ? 'running' : dispatch ? 'ready' : 'empty';
  const dispatchStateLabel =
    dispatchState === 'running' ? 'Flight Active' : dispatchState === 'ready' ? 'Dispatch Ready' : 'Dispatch Empty';
  const dispatchTitle =
    dispatchState === 'empty' ? 'Flight Dispatch' : dispatch?.selectedFlight.callsign || dispatch?.selectedFlight.flightNumber || 'NO-FLIGHT';
  const dispatchSubtitle =
    dispatchState === 'empty'
      ? ''
      : dispatch
        ? `${dispatch.selectedAircraftType} / ${dispatch.selectedRegistration}`
        : 'WAITING FOR DISPATCH';
  const dispatchActionLabel = dispatchState === 'running' ? 'Open ACARS' : dispatchState === 'ready' ? 'Review Dispatch' : 'Create Dispatch';
  const [advisoryIndex, setAdvisoryIndex] = useState(0);
  const activeAdvisory = NOTICES[advisoryIndex % NOTICES.length] ?? NOTICES[0];

  useEffect(() => {
    if (NOTICES.length <= 1) return undefined;
    const timer = window.setInterval(() => {
      setAdvisoryIndex((current) => (current + 1) % NOTICES.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!airportSearchRole) return undefined;
    const query = airportSearchQuery.trim();
    if (query.length < 2) {
      setAirportSearchResults([]);
      setAirportSearchLoading(false);
      setAirportSearchError(null);
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setAirportSearchLoading(true);
      setAirportSearchError(null);
      searchAirports(query, controller.signal)
        .then((airports) => {
          setAirportSearchResults(airports);
          setAirportSearchError(null);
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setAirportSearchResults([]);
          setAirportSearchError(error instanceof Error ? error.message : '机场搜索失败');
        })
        .finally(() => {
          if (!controller.signal.aborted) setAirportSearchLoading(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [airportSearchQuery, airportSearchRole]);

  useEffect(() => {
    const dep = normalizeIcao(departureAirport?.icao);
    const arr = normalizeIcao(arrivalAirport?.icao);
    if (dep.length !== 4 || arr.length !== 4 || dep === arr) {
      setRouteAvailability({
        status: 'idle',
        departureIcao: dep || null,
        arrivalIcao: arr || null,
        routeCount: 0,
      });
      return undefined;
    }

    const controller = new AbortController();
    setRouteAvailability({
      status: 'checking',
      departureIcao: dep,
      arrivalIcao: arr,
      routeCount: 0,
    });

    fetchRouteAvailability(dep, arr, controller.signal)
      .then((routeCount) => {
        if (controller.signal.aborted) return;
        setRouteAvailability({
          status: routeCount > 0 ? 'available' : 'empty',
          departureIcao: dep,
          arrivalIcao: arr,
          routeCount,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRouteAvailability({
          status: 'error',
          departureIcao: dep,
          arrivalIcao: arr,
          routeCount: 0,
        });
      });

    return () => controller.abort();
  }, [arrivalAirport?.icao, departureAirport?.icao]);

  const loadMetarForAirport = useCallback((role: AirportPickerRole, airport: SelectedAirport) => {
    const setMetar = role === 'departure' ? setDepartureMetar : setArrivalMetar;
    setMetar({ loading: true, raw: null, summary: null, error: null });
    void fetchMetarByIcao(airport.icao)
      .then((raw) => {
        setMetar({
          loading: false,
          raw,
          summary: summarizeMetar(raw),
          error: raw ? null : 'METAR unavailable',
        });
      })
      .catch((error) => {
        setMetar({
          loading: false,
          raw: null,
          summary: null,
          error: error instanceof Error ? error.message : 'METAR 查询失败',
        });
      });
  }, []);

  useEffect(() => {
    if (!departureAirport) {
      setDepartureMetar(EMPTY_AIRPORT_METAR);
      return;
    }
    if (departureMetar.loading || departureMetar.raw || departureMetar.error) return;
    loadMetarForAirport('departure', departureAirport);
  }, [departureAirport, departureMetar.error, departureMetar.loading, departureMetar.raw, loadMetarForAirport]);

  useEffect(() => {
    if (!arrivalAirport) {
      setArrivalMetar(EMPTY_AIRPORT_METAR);
      return;
    }
    if (arrivalMetar.loading || arrivalMetar.raw || arrivalMetar.error) return;
    loadMetarForAirport('arrival', arrivalAirport);
  }, [arrivalAirport, arrivalMetar.error, arrivalMetar.loading, arrivalMetar.raw, loadMetarForAirport]);

  const openAirportSearch = useCallback((role: AirportPickerRole) => {
    if (localQuickDispatchActive || dispatch) return;
    const airport = role === 'departure' ? departureAirport : arrivalAirport;
    const draft = role === 'departure' ? departure : arrival;
    setAirportSearchRole(role);
    setAirportSearchQuery(airport?.icao ?? draft ?? '');
    setAirportSearchResults([]);
    setAirportSearchError(null);
  }, [arrival, arrivalAirport, departure, departureAirport, dispatch, localQuickDispatchActive]);

  const applyAirportSelection = useCallback((role: AirportPickerRole, airport: SelectedAirport) => {
    if (localQuickDispatchActive || dispatch) return;
    if (role === 'departure') {
      setDepartureAirport(airport);
      setDeparture(airport.icao);
    } else {
      setArrivalAirport(airport);
      setArrival(airport.icao);
    }
    loadMetarForAirport(role, airport);
  }, [dispatch, loadMetarForAirport, localQuickDispatchActive]);

  const handleSelectAirport = useCallback((airport: SelectedAirport) => {
    if (!airportSearchRole) return;
    applyAirportSelection(airportSearchRole, airport);
    setAirportSearchRole(null);
  }, [airportSearchRole, applyAirportSelection]);

  const handleMapAirportPick = useCallback((role: AirportPickerRole, airport: AirportMapPoint) => {
    if (localQuickDispatchActive || dispatch) return;
    applyAirportSelection(role, selectedAirportFromMapPoint(airport));
  }, [applyAirportSelection, dispatch, localQuickDispatchActive]);

  const handleClearAirport = useCallback((role: AirportPickerRole) => {
    if (role === 'departure') {
      setDepartureAirport(null);
      setDeparture('');
      setDepartureMetar(EMPTY_AIRPORT_METAR);
    } else {
      setArrivalAirport(null);
      setArrival('');
      setArrivalMetar(EMPTY_AIRPORT_METAR);
    }
    if (airportSearchRole === role) {
      setAirportSearchRole(null);
      setAirportSearchQuery('');
      setAirportSearchResults([]);
      setAirportSearchError(null);
      setAirportSearchLoading(false);
    }
    setQuickDispatchPreflight(false);
  }, [airportSearchRole]);

  const handleQuickDispatch = useCallback(() => {
    if (!departureAirport || !arrivalAirport) {
      setQuickDispatchHudOpen(true);
      setQuickDispatchHudCollapsed(false);
      return;
    }
    const nextDispatch = createLocalQuickDispatch({
      departureAirport,
      arrivalAirport,
      routeAvailability,
    });
    setDispatch(nextDispatch);
    setCurrentAirportIcao(nextDispatch.departureIcao);
    setQuickDispatchPreflight(true);
    setQuickDispatchHudOpen(true);
    setQuickDispatchHudCollapsed(false);
    setAirportSearchRole(null);
  }, [arrivalAirport, departureAirport, routeAvailability, setCurrentAirportIcao, setDispatch]);

  const handleUpdateLocalDispatch = useCallback((patch: Partial<DispatchedFlight>) => {
    const current = useDispatchStore.getState().dispatchedFlight;
    if (!current?.localOnly) return;
    setDispatch({
      ...current,
      ...patch,
    });
  }, [setDispatch]);

  const handleImportSimbrief = useCallback(async () => {
    const current = useDispatchStore.getState().dispatchedFlight;
    if (!current?.localOnly) return;

    if (!simbriefUsername.trim()) {
      setSimbriefNotice({
        title: '需要先配置 SimBrief',
        body: '请先前往设置页填写你的 SimBrief Username，之后才能从 SimBrief 获取签派单。',
      });
      return;
    }

    setSimbriefImporting(true);
    try {
      const imported = await fetchLatestSimbriefOFP(simbriefUsername);
      if (!imported) {
        setSimbriefNotice({
          title: '未找到可用签派单',
          body: '没有从 SimBrief 返回可解析的最新 OFP，请确认该账号最近生成过签派单。',
        });
        return;
      }

      if (Date.now() - imported.generatedAtMs > 24 * 60 * 60 * 1000) {
        setSimbriefNotice({
          title: '签派单已过期',
          body: '最近一份 SimBrief OFP 已超过 24 小时，暂时不能直接导入。',
        });
        return;
      }

      const dep = normalizeIcao(current.departureIcao);
      const arr = normalizeIcao(current.arrivalIcao);
      if (imported.departureIcao !== dep || imported.arrivalIcao !== arr) {
        setSimbriefNotice({
          title: '航线不匹配',
          body: `SimBrief 最近一份签派单是 ${imported.departureIcao} → ${imported.arrivalIcao}，与当前签派的 ${dep} → ${arr} 不一致。`,
        });
        return;
      }

      const selectedFlight = current.selectedFlight;
      const nextFlightNumber = imported.flightNumber || selectedFlight.flightNumber;
      setDispatch({
        ...current,
        departureRunway: imported.departureRunway || current.departureRunway,
        arrivalRunway: imported.arrivalRunway || current.arrivalRunway,
        estimatedTime: imported.estimatedTime || current.estimatedTime,
        selectedFlight: {
          ...selectedFlight,
          flightNumber: nextFlightNumber,
          callsign: imported.callsign || nextFlightNumber || selectedFlight.callsign,
          operator: imported.operator || selectedFlight.operator,
        },
        selectedAircraftType: imported.aircraftType || current.selectedAircraftType,
        selectedRegistration: imported.registration || current.selectedRegistration,
        costIndex: Number(imported.costIndex) || current.costIndex,
        flightLevel: imported.flightLevel || current.flightLevel,
        route: imported.route || current.route,
        passengerCount: imported.passengers || current.passengerCount,
        payloadKg: imported.passengers || imported.cargoKg ? imported.passengers * 84 + imported.cargoKg : current.payloadKg,
        localPlannedDepartureTime: imported.plannedDepartureTime || current.localPlannedDepartureTime,
        localPlannedArrivalTime: imported.plannedArrivalTime || current.localPlannedArrivalTime,
        localFuelKg: imported.fuelKg || current.localFuelKg,
        localZfwKg: imported.zfwKg || current.localZfwKg,
        localTakeoffWeightKg: imported.towKg || current.localTakeoffWeightKg,
      });
    } catch (error) {
      setSimbriefNotice({
        title: 'SimBrief 导入失败',
        body: error instanceof Error ? error.message : '暂时无法获取 SimBrief 签派单。',
      });
    } finally {
      setSimbriefImporting(false);
    }
  }, [setDispatch, simbriefUsername]);

  const handleDeleteDispatch = async () => {
    setConfirmingDelete(false);
    clearDispatch();
    setQuickDispatchPreflight(false);
    setQuickDispatchHudOpen(false);
    setQuickDispatchHudCollapsed(false);
    if (!token || dispatch?.localOnly) return;
    try {
      const response = await apiRequest<DispatchDeleteApi>('/api/dispatch/current', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const nextAirport = normalizeIcao(response.current_airport_icao ?? response.data?.current_airport_icao);
      if (nextAirport) setCurrentAirportIcao(nextAirport);
  } catch {
      // Keep the dashboard responsive even if the remote cleanup is unavailable.
    }
  };

  void collectNestedRecords;
  void pickNestedString;

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-[#080808] text-[#FEFEFE]">
      <AirlineOperationsMap
        className="m-0 h-full min-h-0 rounded-none border-0"
        simconnectStatus={simconnectStatus}
        departureAirport={departureAirport}
        arrivalAirport={arrivalAirport}
        onAirportPick={localQuickDispatchActive || dispatch ? undefined : handleMapAirportPick}
      />

      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(8,8,8,0.72)_0%,rgba(8,8,8,0.26)_28%,rgba(8,8,8,0.05)_54%,rgba(8,8,8,0.36)_100%)]" />

      <div className={cn('pointer-events-none absolute left-5 top-4 z-[500] transition-opacity duration-300', quickDispatchHudOpen && !quickDispatchHudCollapsed ? 'opacity-0' : 'opacity-100')}>
        <MapAdvisory advisory={activeAdvisory} />
      </div>

      <QuickDispatchHud
        open={quickDispatchHudOpen}
        collapsed={quickDispatchHudCollapsed}
        dispatch={dispatch}
        departureAirport={departureAirport}
        arrivalAirport={arrivalAirport}
        departureMetar={departureMetar}
        arrivalMetar={arrivalMetar}
        routeAvailability={routeAvailability}
        simbriefImporting={simbriefImporting}
        onImportSimbrief={() => void handleImportSimbrief()}
        onUpdateDispatch={handleUpdateLocalDispatch}
        onCollapse={() => setQuickDispatchHudCollapsed(true)}
        onExpand={() => setQuickDispatchHudCollapsed(false)}
      />

      <MissionDock
        pilotName={welcomeName}
        pilotCode={pilot?.username || '----'}
        currentAirport={currentAirport}
        lastFlightSince={lastFlightSince}
        departure={departure}
        arrival={arrival}
        departureAirport={departureAirport}
        arrivalAirport={arrivalAirport}
        departureMetar={departureMetar}
        arrivalMetar={arrivalMetar}
        dispatch={dispatch}
        quickDispatchPreflight={localQuickDispatchActive}
        isTracking={isTracking}
        routeProgress={routeProgress}
        activeDistance={activeDistance}
        markerLeft={markerLeft}
        statusText={statusText}
        shouldUseWaitingText={shouldUseWaitingText}
        confirmingDelete={confirmingDelete}
        routeAvailability={routeAvailability}
        quickDispatchHudOpen={quickDispatchHudOpen}
        quickDispatchHudCollapsed={quickDispatchHudCollapsed}
        onOpenAirportSearch={openAirportSearch}
        onClearAirport={handleClearAirport}
        onPrimaryAction={() => navigate(isTracking ? '/acars' : '/')}
        onSecondaryAction={dispatch || isTracking ? () => navigate(isTracking ? '/acars' : '/') : handleQuickDispatch}
        onVccaDispatch={() => navigate('/')}
        onDeleteDispatch={() => void handleDeleteDispatch()}
        onStartDelete={() => setConfirmingDelete(true)}
        onCancelDelete={() => setConfirmingDelete(false)}
      />

      <AirportSearchOverlay
        open={airportSearchRole != null}
        role={airportSearchRole ?? 'departure'}
        query={airportSearchQuery}
        results={airportSearchResults}
        loading={airportSearchLoading}
        error={airportSearchError}
        onQueryChange={setAirportSearchQuery}
        onSelect={handleSelectAirport}
        onClose={() => setAirportSearchRole(null)}
      />

      {simbriefNotice ? (
        <div className="absolute inset-0 z-[1700] flex items-center justify-center bg-black/28 px-6">
          <section className="w-[min(420px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
            <div className="border-b border-white/[0.07] px-4 py-3">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">SimBrief</div>
              <div className="mt-1 text-[14px] font-medium text-white">{simbriefNotice.title}</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">{simbriefNotice.body}</div>
            <div className="flex justify-end border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={() => setSimbriefNotice(null)}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#dce6f3] hover:bg-white/[0.05]"
              >
                OK
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="relative h-full min-h-0 w-full max-w-full overflow-x-hidden overflow-y-auto bg-[#080808] px-5 py-4 text-[#FEFEFE]">
      <div className="pointer-events-none absolute inset-0 opacity-[0.035] [background-image:url('data:image/svg+xml,%3Csvg_viewBox=%220_0_200_200%22_xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cfilter_id=%22n%22%3E%3CfeTurbulence_type=%22fractalNoise%22_baseFrequency=%220.8%22_numOctaves=%224%22_stitchTiles=%22stitch%22/%3E%3C/filter%3E%3Crect_width=%22100%25%22_height=%22100%25%22_filter=%22url(%23n)%22/%3E%3C/svg%3E')]" />
      <div className="relative flex min-h-0 w-full max-w-full flex-col gap-3">
        <header className="flex min-h-[74px] min-w-0 items-end justify-between gap-3 pb-2">
          <div className="min-w-0 shrink-0">
            <h1 className="truncate text-[24px] font-semibold leading-none text-[#FEFEFE]">Welcome back, {welcomeName}</h1>
            <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.04em] text-[#777777]">System online // ready for dispatch</div>
          </div>

          <div className="codex-float-sheen ml-4 hidden w-[min(54vw,760px)] min-w-0 items-center overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[linear-gradient(90deg,rgba(255,99,99,0.06),rgba(22,22,22,0.92)_38%,rgba(10,10,10,0.76))] px-3 py-2.5 lg:flex">
            <div className="mr-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[#FF6363]/20 bg-[#FF6363]/8">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FF6363] shadow-[0_0_12px_rgba(255,99,99,0.55)]" />
            </div>
            <div key={activeAdvisory.id} className="codex-advisory-swap min-w-0 flex-1">
              <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#888888]">
                Advisory // {activeAdvisory.tag} // {activeAdvisory.time}
              </div>
              <div className="mt-1 flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-[11px] text-[#FEFEFE]">{activeAdvisory.title}</span>
                <span className="h-1 w-1 shrink-0 rounded-full bg-[#2A2B2B]" />
                <span className="truncate text-[11px] text-[#888888]">{activeAdvisory.body}</span>
              </div>
            </div>
          </div>
        </header>

        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.85fr)_minmax(300px,1fr)]">
          <div
            className={cn(
              'grid min-h-0 min-w-0 gap-3',
              dispatchState === 'empty' ? 'xl:grid-rows-[132px_150px]' : 'xl:grid-rows-[184px_150px]'
            )}
          >
            <BentoPanel
              className={cn(
                'overflow-hidden px-4 py-3.5',
                dispatchState === 'running'
                  ? 'bg-[radial-gradient(circle_at_72%_18%,rgba(255,99,99,0.11),transparent_30%),linear-gradient(135deg,rgba(255,255,255,0.035),rgba(255,255,255,0.01))] shadow-[0_0_20px_rgba(255,99,99,0.1),inset_0_1px_0_rgba(255,255,255,0.04)]'
                  : dispatchState === 'ready'
                    ? 'bg-[linear-gradient(135deg,rgba(255,99,99,0.045),rgba(255,255,255,0.012))] shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]'
                    : 'bg-[linear-gradient(135deg,rgba(255,255,255,0.028),rgba(255,255,255,0.008))]'
              )}
            >
              <div className="grid h-full min-w-0 grid-cols-[minmax(180px,0.78fr)_minmax(0,1.5fr)] gap-5">
                <div className="flex min-h-0 min-w-0 flex-col justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full shadow-[0_0_12px_currentColor]',
                          dispatchState === 'running'
                            ? 'bg-[#FF6363] text-[#FF6363]'
                            : dispatchState === 'ready'
                              ? 'bg-[#FEFEFE] text-[#FEFEFE]'
                              : 'bg-[#777] text-[#777]'
                        )}
                      />
                      <div
                        className={cn(
                          'font-mono text-[9px] uppercase tracking-[0.22em]',
                          dispatchState === 'running' ? 'text-[#FF7777]' : 'text-[#888888]'
                        )}
                      >
                        {dispatchStateLabel}
                      </div>
                    </div>

                    <div className={cn('min-w-0', dispatchState === 'empty' ? 'mt-3.5' : 'mt-3')}>
                      <div className="font-mono text-[15px] leading-none text-[#FEFEFE]">{dispatchTitle}</div>
                      {dispatchSubtitle ? (
                        <div className="mt-1.5 truncate font-mono text-[9px] uppercase tracking-[0.12em] text-[#8A8A8A]">{dispatchSubtitle}</div>
                      ) : null}
                    </div>

                    <div
                      className={cn(
                        dispatchState === 'empty' ? 'mt-2 text-[11px] leading-4' : 'mt-3 text-[11px] leading-4',
                        shouldUseWaitingText ? 'codex-waiting-text' : dispatch ? 'text-[#E8E8E8]' : 'text-[#858585]'
                      )}
                    >
                      {statusText}
                    </div>
                  </div>

                  <div className="flex min-w-0 items-center gap-2">
                    <div className="flex min-w-0 items-center gap-2 rounded-full border border-white/[0.07] bg-black/20 px-2.5 py-1 font-mono text-[8px] uppercase tracking-[0.14em] text-[#858585]">
                      <CircleDot className={cn('h-2.5 w-2.5', simconnectReady ? 'text-[#E8E8E8]' : 'text-[#777777]')} />
                      <span className="truncate">SimConnect {simconnectLabel}</span>
                    </div>
                  </div>
                </div>

                <div
                  className={cn(
                    'flex min-h-0 min-w-0 flex-col rounded-[6px] border border-white/[0.06] bg-black/15 px-4 py-3',
                    dispatchState === 'empty' ? 'justify-center' : 'justify-between'
                  )}
                >
                  {dispatchState === 'empty' ? (
                    <div className="flex min-h-0 min-w-0 items-center justify-between gap-5">
                      <div className="min-w-0">
                        <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">Next Action</div>
                        <div className="mt-2 text-[12px] font-medium text-[#FEFEFE]">创建签派并准备下一段航班。</div>
                      </div>
                      <button
                        onClick={() => navigate('/')}
                        className="shrink-0 rounded-[5px] border border-[#FF6363]/35 bg-[#FF6363]/10 px-3 py-2 font-mono text-[8px] uppercase tracking-[0.12em] text-[#FEFEFE] hover:border-[#FF6363]/55 hover:bg-[#FF6363]/14 active:scale-[0.98]"
                      >
                        {dispatchActionLabel}
                      </button>
                    </div>
                  ) : (
                    <>
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">Route</div>
                      <div className="mt-1 flex min-w-0 items-center gap-2 font-mono text-[18px] leading-none text-[#FEFEFE]">
                        <span>{dispatch?.departureIcao || '----'}</span>
                        <ArrowRight className="h-4 w-4 text-[#FF736D]" />
                        <span>{dispatch?.arrivalIcao || '----'}</span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {dispatch && !isTracking ? (
                        confirmingDelete ? (
                          <div className="flex items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.1em]">
                            <button onClick={() => void handleDeleteDispatch()} className="rounded-[5px] border border-rose-300/30 bg-rose-300/10 px-2 py-1 text-rose-100 hover:bg-rose-300/18">
                              Confirm
                            </button>
                            <button onClick={() => setConfirmingDelete(false)} className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 text-[#8A8A8A] hover:bg-white/[0.05]">
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmingDelete(true)}
                            className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] p-1.5 text-[#8A8A8A] hover:border-rose-300/25 hover:bg-rose-300/10 hover:text-rose-100"
                            title="删除当前签派"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )
                      ) : null}
                      <button
                        onClick={() => navigate(isTracking ? '/acars' : '/')}
                        className="whitespace-nowrap rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2.5 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#DADADA] hover:border-white/[0.14] hover:bg-white/[0.05] active:scale-[0.98]"
                      >
                        {dispatchActionLabel}
                      </button>
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="relative h-8">
                      <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-white/[0.12]" />
                      <div
                        className="absolute left-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-[#FF6363]/70 via-[#ffb1a8]/90 to-[#ffe0d8]/70 transition-[width] duration-500 ease-out"
                        style={{ width: markerLeft }}
                      />
                      <div className="absolute left-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-[#FFAAA2]/50 bg-[#111]" />
                      <div className="absolute right-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-white/25 bg-[#111]" />
                      <div
                        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#FFD3CD]/50 bg-[#FF6363]/20 shadow-[0_0_18px_rgba(255,99,99,0.42)] transition-[left] duration-500 ease-out"
                        style={{ left: markerLeft }}
                      >
                        <span className="absolute inset-1 rounded-full bg-[#FF736D] shadow-[0_0_12px_rgba(255,99,99,0.8)]" />
                        {isTracking ? <span className="absolute inset-[-7px] animate-ping rounded-full border border-[#FF8A84]/20" /> : null}
                      </div>
                      <div
                        className="pointer-events-none absolute top-[2px] h-[22px] w-20 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,99,99,0.16),rgba(255,99,99,0)_68%)] blur-sm transition-[left] duration-500 ease-out"
                        style={{ left: markerLeft }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-3 font-mono [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
                    {[
                      ['Progress', `${routeProgress}%`],
                      ['ETE', dispatch?.estimatedTime || '--:--'],
                      ['Distance', activeDistance],
                      ['Network', dispatch?.network || 'Offline'],
                      ['Status', isTracking ? 'Executing' : dispatch ? 'Ready' : 'Idle'],
                    ].map(([label, value]) => (
                      <div key={label} className="min-w-0">
                        <div className="text-[8px] uppercase tracking-[0.16em] text-[#6f7784]">{label}</div>
                        <div className="mt-0.5 truncate text-[10px] text-[#dfe7f2]">{value}</div>
                      </div>
                    ))}
                  </div>
                    </>
                  )}
                </div>
              </div>
            </BentoPanel>

            <BentoPanel>
              <PanelLabel icon={Send}>Quick Dispatch</PanelLabel>
              <div className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                <input
                  value={departure}
                  onChange={(event) => setDeparture(event.target.value.toUpperCase().slice(0, 4))}
                  className="h-9 min-w-0 rounded-[5px] border border-[#2A2B2B] bg-[#0A0A0A] px-3 font-mono text-[13px] text-[#FEFEFE] outline-none focus:border-[#FF6363]"
                  placeholder="ZBAA"
                />
                <ArrowRight className="h-3.5 w-3.5 text-[#FF6363]" />
                <input
                  value={arrival}
                  onChange={(event) => setArrival(event.target.value.toUpperCase().slice(0, 4))}
                  className="h-9 min-w-0 rounded-[5px] border border-[#2A2B2B] bg-[#0A0A0A] px-3 font-mono text-[13px] text-[#FEFEFE] outline-none focus:border-[#FF6363]"
                  placeholder="ZSPD"
                />
              </div>
              <button
                onClick={() => navigate('/')}
                className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-[5px] border border-[#FF6363]/40 bg-[#FF6363]/10 font-mono text-[9px] uppercase tracking-[0.08em] text-[#FEFEFE] hover:bg-[#FF6363]/15 active:scale-[0.98]"
              >
                Full dispatch flow
                <ArrowRight className="h-3 w-3" />
              </button>
            </BentoPanel>
          </div>

          <div className="grid min-h-0 min-w-0 content-start gap-3">
            <BentoPanel>
              <PanelLabel icon={UserRound}>Pilot Profile</PanelLabel>
              <div className="mt-4 grid gap-3">
                <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_72px_92px] items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] font-mono text-[16px] text-[#FEFEFE]">
                    {(pilot?.username || 'CA').slice(0, 2)}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-semibold leading-none text-[#FEFEFE]">{pilot?.name || pilot?.username || 'Unknown Pilot'}</div>
                    <div className="mt-2 font-mono text-[9px] uppercase tracking-[0.14em] text-[#888888]">{pilot?.username || '----'}</div>
                  </div>
                  <ProfileSignal label="Current" value={currentAirport} />
                  <ProfileSignal label="Last Flight" value={lastFlightSince} />
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-[#2A2B2B] pt-2.5">
                  {profileStats.map((item) => (
                    <div key={item.label} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-[5px] bg-black/12 px-2.5 py-1.5">
                      <div className="min-w-0">
                        <div className="font-mono text-[8px] uppercase tracking-[0.12em] text-[#777777]">{item.label}</div>
                        <div className="mt-1 truncate font-mono text-[14px] leading-none text-[#FEFEFE]">{item.value}</div>
                      </div>
                      <StatHint value={item.hint} tone={item.tone} />
                    </div>
                  ))}
                </div>
              </div>
            </BentoPanel>
          </div>

          <BentoPanel className="min-h-[420px] overflow-hidden xl:col-span-2">
            <div className="flex h-full flex-col">
              <div className="flex items-center justify-between">
                <PanelLabel icon={Map}>Airline Operations Map</PanelLabel>
                <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-[#888888]">Live map</div>
              </div>
              <AirlineOperationsMap simconnectStatus={simconnectStatus} />
            </div>
          </BentoPanel>
        </div>
      </div>
    </div>
  );
}
