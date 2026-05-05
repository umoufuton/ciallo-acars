import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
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
import { apiRequest, ApiError } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useDispatchStore, type DispatchFlightOption, type DispatchProcedureSelection, type DispatchedFlight, type NetworkMode } from '@/stores/dispatch';
import { useFlightStore, type FlightData, type FlightEvent, type PositionReport } from '@/stores/flight';
import { usePreferencesStore } from '@/stores/preferences';
import { useSimConnectStore } from '@/stores/simconnect';
import { cn } from '@/lib/utils';
import { createJourneyEteState, estimateJourneyRemainingSeconds } from '@/lib/journey-ete';
import type { AirlineMembershipContext, PublicPilot } from '@/types/auth';
import 'leaflet/dist/leaflet.css';
import '@maptiler/sdk/dist/maptiler-sdk.css';

const PIREP_FOCUS_STORAGE_KEY = 'ciallo_pirep_focus_id';
const ACARS_SUMMARY_STATE_KEY = 'ciallo_acars_summary_state';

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
  status?: string | null;
  dispatch_scope?: string | null;
  airline_id?: number | string | null;
  airline_membership_id?: number | string | null;
  departure_icao?: string | null;
  arrival_icao?: string | null;
  flight_number?: string | null;
  callsign?: string | null;
  operator_code?: string | null;
  route_id?: number | string | null;
  fleet_id?: number | string | null;
  aircraft_id?: number | string | null;
  account_aircraft_id?: number | string | null;
  aircraft_type?: string | null;
  registration?: string | null;
  dispatch_payload?: unknown;
  created_at?: string | null;
  updated_at?: string | null;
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
  operator_code?: string | null;
  altitude?: string | number | null;
  cost_index?: number | string | null;
  departure_time?: string | null;
  arrival_time?: string | null;
  flight_length?: string | null;
  flight_distance_nm?: number | null;
  routing?: string | null;
  route?: string | null;
  flight_route?: string | null;
  route_text?: string | null;
  fleet_source_ids?: Array<number | string> | null;
  available_fleet_ids?: Array<number | string> | null;
  fleet_ids?: Array<number | string> | null;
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
  fleet_source_fleet_id?: number | string | null;
  fleet_name?: string | null;
  fleet_type_code?: string | null;
};

type AirlineAircraftApiResponse = {
  data?: AirlineAircraftApiRecord[] | null;
  count?: number | null;
};

type RouteFleetTypeApiRecord = {
  type_code?: string | null;
  display_name?: string | null;
  source_fleet_ids?: Array<number | string> | null;
};

type RouteFleetTypesApiResponse = {
  data?: RouteFleetTypeApiRecord[] | null;
  count?: number | null;
};

type PirepsListApiResponse = {
  data?: unknown[] | null;
} & Record<string, unknown>;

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
  sourceFleetId: number | null;
  fleetName: string | null;
  fleetTypeCode: string | null;
};

type VccaFleetTypeOption = {
  typeCode: string;
  fleetName: string | null;
  sourceFleetIds: number[];
  aircraftCountHint: number;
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
  updatedAt: number | null;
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
  routes: RouteApiRecord[];
};

type NavdataRoutePoint = {
  ident: string;
  kind: string;
  lat: number;
  lon: number;
};

type NavdataRouteSegment = {
  kind: string;
  name?: string | null;
  from: string;
  to: string;
  points: NavdataRoutePoint[];
};

type NavdataResolvedRoute = {
  ok: boolean;
  source: 'navigraph' | 'msfs_stock' | 'third_party' | 'none';
  cycle?: string | null;
  points: NavdataRoutePoint[];
  segments: NavdataRouteSegment[];
  warnings: Array<{
    code: string;
    token?: string | null;
    message: string;
  }>;
};

type NavdataStructuredRoutePayload = {
  departure: string;
  arrival: string;
  route?: string | null;
  sid?: DispatchProcedureSelection | null;
  star?: DispatchProcedureSelection | null;
  approach?: DispatchProcedureSelection | null;
};

type NavdataProcedureVariant = {
  variantKey: string;
  transitionName?: string | null;
  runwayIdent?: string | null;
  routeKind: string;
  pointCount: number;
  firstFix?: string | null;
  lastFix?: string | null;
  minDistanceNm?: number | null;
};

type NavdataProcedureSummary = {
  name: string;
  procedureType: 'SID' | 'STAR' | 'APPROACH' | string;
  variants: NavdataProcedureVariant[];
};

type NavdataProcedureListResult = {
  airportIcao: string;
  procedureType: string;
  procedures: NavdataProcedureSummary[];
  debug?: {
    databasePath: string;
    schemaVersion?: string | null;
    airportFound: boolean;
    airportLat?: number | null;
    airportLon?: number | null;
    totalPoints: number;
    totalVariants: number;
    typePoints: number;
    typeVariants: number;
    typeUnownedPoints: number;
    strictPointsBeforeBackfill: number;
    strictVariantsBeforeBackfill: number;
    strictPointsAfterBackfill: number;
    strictVariantsAfterBackfill: number;
    strictProcedureNamesAfterBackfill: number;
    returnedProcedures: number;
    returnedVariants: number;
    ownershipTop: Array<{
      airportIcao?: string | null;
      variants: number;
      points: number;
    }>;
    nearestVariants: Array<{
      procedureName: string;
      variantKey: string;
      currentAirportIcao?: string | null;
      transitionName?: string | null;
      runwayIdent?: string | null;
      firstFix?: string | null;
      lastFix?: string | null;
      pointCount: number;
      minDistanceNm: number;
    }>;
  };
};

type NavdataRunwaySummary = {
  ident: string;
  lat?: number | null;
  lon?: number | null;
  heading?: number | null;
  lengthFt?: number | null;
  source?: string | null;
};

type NavdataRunwayListResult = {
  airportIcao: string;
  runways: NavdataRunwaySummary[];
  warnings: string[];
};

type ProcedureCatalogState = {
  airportIcao: string | null;
  loading: boolean;
  runways: NavdataRunwaySummary[];
  sids: NavdataProcedureSummary[];
  stars: NavdataProcedureSummary[];
  approaches: NavdataProcedureSummary[];
  warnings: string[];
  error: string | null;
};

type NavdataRouteOverlayState = {
  status: 'idle' | 'resolving' | 'resolved' | 'error';
  key: string | null;
  resolved: NavdataResolvedRoute | null;
  error: string | null;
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
  updatedAt: null,
};

const METAR_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

const EMPTY_PROCEDURE_CATALOG: ProcedureCatalogState = {
  airportIcao: null,
  loading: false,
  runways: [],
  sids: [],
  stars: [],
  approaches: [],
  warnings: [],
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

function eventTime(value: string | null | undefined) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function toNumeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function computeAirborneSeconds(events: FlightEvent[]): number | null {
  const sorted = [...events]
    .filter((event) => eventTime(event.timestamp) != null)
    .sort((a, b) => (eventTime(a.timestamp) ?? 0) - (eventTime(b.timestamp) ?? 0));

  const liftoff = sorted.find((event) => event.kind === 'LIFTOFF');
  if (!liftoff) return null;
  const liftoffMs = eventTime(liftoff.timestamp);
  if (liftoffMs == null) return null;

  const touchdown = sorted.find(
    (event) => event.kind === 'TOUCHDOWN' && (eventTime(event.timestamp) ?? -1) >= liftoffMs
  );
  const touchdownMs = eventTime(touchdown?.timestamp);
  if (touchdownMs == null || touchdownMs < liftoffMs) return null;

  return Math.round((touchdownMs - liftoffMs) / 1000);
}

function computeBlockSeconds(events: FlightEvent[]): number | null {
  const sorted = [...events]
    .filter((event) => eventTime(event.timestamp) != null)
    .sort((a, b) => (eventTime(a.timestamp) ?? 0) - (eventTime(b.timestamp) ?? 0));

  const engineStart = sorted.find((event) => event.kind === 'ENGINE_START');
  if (!engineStart) return null;
  const engineStartMs = eventTime(engineStart.timestamp);
  if (engineStartMs == null) return null;

  const touchdown = sorted.find((event) => event.kind === 'TOUCHDOWN');
  const touchdownMs = eventTime(touchdown?.timestamp);
  if (touchdownMs == null) return null;

  const shutdownAfterTouchdown = sorted
    .filter((event) => event.kind === 'ENGINE_SHUTDOWN' && (eventTime(event.timestamp) ?? -1) >= touchdownMs)
    .pop();
  const shutdownMs = eventTime(shutdownAfterTouchdown?.timestamp);
  if (shutdownMs == null || shutdownMs < engineStartMs) return null;

  return Math.round((shutdownMs - engineStartMs) / 1000);
}

function formatVamsysTimestamp(input: string | null | undefined): string | null {
  if (!input) return null;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function pickPrimaryLandingRate(events: FlightEvent[], fallbackLandingVs: number | null): number | null {
  const touchdown = [...events]
    .filter((event) => event.kind === 'TOUCHDOWN' && eventTime(event.timestamp) != null)
    .sort((a, b) => (eventTime(a.timestamp) ?? 0) - (eventTime(b.timestamp) ?? 0))[0];

  if (touchdown) {
    const value = toNumeric(touchdown.payload.vertical_speed_fpm);
    if (value != null) return Math.round(value);
  }

  if (typeof fallbackLandingVs === 'number' && Number.isFinite(fallbackLandingVs)) {
    return Math.round(fallbackLandingVs);
  }

  return null;
}

function buildVamsysPirepDataFromEvents(
  flightData: FlightData,
  events: FlightEvent[],
  selectedRegistration: string | null
) {
  const takeoffs = events
    .filter((event) => event.kind === 'LIFTOFF')
    .map((event) => ({ time: formatVamsysTimestamp(event.timestamp) }))
    .filter((row): row is { time: string } => Boolean(row.time));

  const touchdowns = events
    .filter((event) => event.kind === 'TOUCHDOWN')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      rate: event.payload.vertical_speed_fpm != null ? String(Math.round(Number(event.payload.vertical_speed_fpm))) : '',
      pitch: event.payload.pitch_degrees != null ? String(Math.round(Number(event.payload.pitch_degrees))) : '',
      speed: event.payload.ground_speed_kts != null ? String(Math.round(Number(event.payload.ground_speed_kts))) : '',
      gear: 'down',
    }))
    .filter((row): row is { time: string; rate: string; pitch: string; speed: string; gear: string } => Boolean(row.time));

  const landings = events
    .filter((event) => event.kind === 'LANDED')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      fuel: event.payload.fuel_remaining_lbs != null ? String(Math.round(Number(event.payload.fuel_remaining_lbs))) : '',
      fuel_unit: 'lbs',
    }))
    .filter((row): row is { time: string; fuel: string; fuel_unit: string } => Boolean(row.time));

  const engines = events
    .filter((event) => event.kind === 'ENGINE_START' || event.kind === 'ENGINE_SHUTDOWN')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      engine: event.payload.engine_index != null ? String(event.payload.engine_index) : '',
      status: event.kind === 'ENGINE_START' ? 'on' : 'off',
    }))
    .filter((row): row is { time: string; engine: string; status: string } => Boolean(row.time));

  const pauses = events
    .filter((event) => event.kind === 'PAUSE' || event.kind === 'UNPAUSE')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      action: event.kind === 'PAUSE' ? 'paused' : 'unpaused',
    }))
    .filter((row): row is { time: string; action: string } => Boolean(row.time));

  const flapChanges = events
    .filter((event) => event.kind === 'FLAPS_CHANGED')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      level: event.payload.flaps_index != null ? String(event.payload.flaps_index) : '',
    }))
    .filter((row): row is { time: string; level: string } => Boolean(row.time));

  const baseTime = formatVamsysTimestamp(flightData.scheduled_off || new Date().toISOString());
  const simulators = baseTime
    ? [{ time: baseTime, simulator: flightData.environment.simulator || '' }]
    : [];
  const aircrafts = baseTime
    ? [
        {
          time: baseTime,
          name: flightData.environment.aircraft_title || flightData.environment.aircraft_type || selectedRegistration || flightData.aircraft_icao || '',
        },
      ]
    : [];

  return {
    takeoffs,
    touchdowns,
    landings,
    engines,
    pauses,
    flap_changes: flapChanges,
    simulators,
    aircrafts,
    scores: [] as Array<{ name: string; points: number }>,
    bonus_scores: [] as Array<{ name: string; points: number }>,
  };
}

function resolvePirepFlightDistance(flightData: FlightData, dispatch: DispatchedFlight | null) {
  const reportedDistance = toNumber(flightData.distance, Number.NaN);
  if (Number.isFinite(reportedDistance) && reportedDistance > 1) {
    return Math.round(reportedDistance);
  }

  const reports = flightData.position_reports ?? [];
  let trackDistanceNm = 0;
  let previous: { lat: number; lon: number } | null = null;
  for (const report of reports) {
    const latitude = toNumber(report.latitude, Number.NaN);
    const longitude = toNumber(report.longitude, Number.NaN);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const current = { lat: latitude, lon: longitude };
    if (previous) trackDistanceNm += haversineDistanceNm(previous, current);
    previous = current;
  }
  if (trackDistanceNm > 1) return Math.round(trackDistanceNm);

  const dispatchDistance = toNumber(dispatch?.distanceNm, Number.NaN);
  if (Number.isFinite(dispatchDistance) && dispatchDistance > 0) {
    return Math.round(dispatchDistance);
  }

  return Number.isFinite(reportedDistance) && reportedDistance > 0 ? Math.round(reportedDistance) : null;
}

function buildVamsysPirepPayload(params: {
  flightData: FlightData;
  events: FlightEvent[];
  pilot: PublicPilot | null;
  dispatch: DispatchedFlight | null;
}) {
  const { flightData, events, pilot, dispatch } = params;
  const callsign = dispatch?.selectedFlight.callsign || flightData.flight_number || null;
  const flightNumber = flightData.flight_number || dispatch?.selectedFlight.flightNumber || null;
  const departureIcao = (flightData.departure_icao || dispatch?.departureIcao || '').toUpperCase() || null;
  const arrivalIcao = (flightData.arrival_icao || dispatch?.arrivalIcao || '').toUpperCase() || null;
  const selectedRegistration = dispatch?.selectedRegistration || null;
  const aircraftType = dispatch?.selectedAircraftType || flightData.environment.aircraft_type || flightData.aircraft_icao || null;
  const plannedRoute = dispatch?.route?.trim() || null;
  const airborneSeconds = computeAirborneSeconds(events);
  const blockSeconds = computeBlockSeconds(events);
  const primaryLandingRate = pickPrimaryLandingRate(events, flightData.landing_vs);
  const nowIso = new Date().toISOString();
  const flightScope = dispatch ? dispatchScopeFor(dispatch) : 'OFFLINE';
  const flightDistance = resolvePirepFlightDistance(flightData, dispatch);

  return {
    id: null,
    source_system: 'client',
    flight_scope: flightScope,
    client_flight_id: flightData.id,
    airline_id: flightScope === 'AIRLINE' ? dispatch?.airlineId ?? pilot?.airline_id ?? null : pilot?.airline_id ?? null,
    airline_membership_id: flightScope === 'AIRLINE' ? dispatch?.airlineMembershipId ?? null : null,
    pilot_id: pilot?.source_pilot_id ?? pilot?.id ?? null,
    user_id: pilot?.user_id ?? null,
    username: pilot?.username ?? null,
    booking_id: dispatch?.dispatchId ?? null,
    route_id: dispatch?.routeId ?? null,
    departure_airport_id: null,
    arrival_airport_id: null,
    aircraft_id: dispatch?.aircraftId ?? null,
    fleet_id: dispatch?.fleetId ?? null,
    livery_id: null,
    callsign,
    flight_number: flightNumber,
    status: 'accepted',
    type: dispatch ? 'scheduled' : 'manual',
    need_reply: false,
    route: plannedRoute,
    pilot_route: plannedRoute,
    landing_rate: primaryLandingRate,
    landing_g: flightData.landing_g ?? null,
    flight_distance: flightDistance,
    flight_distance_nm: flightDistance,
    flight_length: airborneSeconds,
    block_length: blockSeconds,
    credited_time: blockSeconds,
    fuel_used: Number.isFinite(flightData.fuel_used) ? Math.round(flightData.fuel_used) : null,
    points: 0,
    bonus_sum: 0,
    booking_type: dispatch ? 'scheduled' : 'manual',
    network: dispatch?.network ?? 'Offline',
    internal_note: null,
    simulator_version: flightData.environment.simulator_version || flightData.environment.simulator || null,
    acars_version: 'CialloACARS',
    departure_icao: departureIcao,
    arrival_icao: arrivalIcao,
    departure_airport: departureIcao ? { icao: departureIcao } : null,
    arrival_airport: arrivalIcao ? { icao: arrivalIcao } : null,
    aircraft_type: aircraftType,
    registration: selectedRegistration,
    aircraft: {
      registration: selectedRegistration,
      icao: aircraftType,
      name: flightData.environment.aircraft_title || null,
    },
    off_blocks_time: formatVamsysTimestamp(flightData.actual_off),
    departure_time: formatVamsysTimestamp(flightData.actual_off),
    landing_time: formatVamsysTimestamp(flightData.actual_on),
    on_blocks_time: formatVamsysTimestamp(flightData.actual_in),
    created_at: formatVamsysTimestamp(flightData.actual_in || flightData.actual_on || nowIso),
    updated_at: formatVamsysTimestamp(nowIso),
    position_reports: flightData.position_reports ?? [],
    events: flightData.events ?? events ?? [],
    log: (flightData.events ?? events ?? []).map((event) => ({
      kind: event.kind,
      description: event.description,
      timestamp: event.timestamp,
      payload: event.payload,
    })),
    pirep_data: buildVamsysPirepDataFromEvents(flightData, events, selectedRegistration),
    dispatch_id: dispatch?.dispatchId ?? null,
  };
}

function pickLatestPirepTimestamp(rows: unknown[]): number | null {
  const keys = ['on_blocks_time', 'actual_in', 'actual_on', 'submitted_at', 'source_created_at', 'created_at'];
  let latest: number | null = null;
  for (const row of rows) {
    const records = collectNestedRecords(row);
    if (records.length === 0) continue;
    const timestamp = pickNestedString(records, keys);
    const ms = eventTime(timestamp);
    if (ms == null) continue;
    if (latest == null || ms > latest) latest = ms;
  }
  return latest;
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

function haversineDistanceNm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const earthRadiusNm = 3440.065;
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const haversine =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusNm * Math.asin(Math.min(1, Math.sqrt(haversine)));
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

function unwrapRouteCoordinates(points: Array<[number, number]>) {
  const unwrapped: Array<[number, number]> = [];
  let previousLon: number | null = null;
  for (const [lat, sourceLon] of points) {
    let lon = sourceLon;
    if (previousLon != null) {
      while (lon - previousLon > 180) lon -= 360;
      while (lon - previousLon < -180) lon += 360;
    }
    unwrapped.push([lat, lon]);
    previousLon = lon;
  }
  return unwrapped;
}

function navdataPointsToCoordinates(points: NavdataRoutePoint[]) {
  return unwrapRouteCoordinates(
    points
      .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon))
      .map((point) => [point.lat, point.lon] as [number, number])
  );
}

function airportToRouteCoordinate(airport: Pick<SelectedAirport, 'latitude' | 'longitude'> | null | undefined) {
  const lat = airport?.latitude;
  const lon = airport?.longitude;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return [lat, lon] as [number, number];
}

function routeCoordinateDistanceNm(a: [number, number], b: [number, number]) {
  return haversineDistanceNm({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });
}

function routeTokensForRecommendation(routeText: string | null | undefined, departureIcao?: string | null, arrivalIcao?: string | null) {
  const dep = normalizeIcao(departureIcao);
  const arr = normalizeIcao(arrivalIcao);
  return (routeText ?? '')
    .toUpperCase()
    .split(/\s+/)
    .map((token) => normalizeRouteTokenForNavdata(token))
    .filter((token) => token && token !== 'DCT' && token !== 'DIRECT' && token !== dep && token !== arr);
}

function normalizeRouteTokenForNavdata(token: string) {
  return token.trim().toUpperCase().replace(/\/.*$/, '').replace(/[^A-Z0-9]/g, '');
}

function procedureSelectionFromVariant(procedure: NavdataProcedureSummary, variant?: NavdataProcedureVariant | null): DispatchProcedureSelection {
  return {
    name: procedure.name.toUpperCase(),
    transitionName: variant?.transitionName ?? null,
    runwayIdent: variant?.runwayIdent ?? null,
    variantKey: variant?.variantKey ?? null,
  };
}

function procedureSelectionFromProcedure(procedure: NavdataProcedureSummary, runway?: string | null): DispatchProcedureSelection {
  const normalizedRunway = normalizeRunwayText(runway);
  const matchingVariant = normalizedRunway
    ? procedure.variants.find((variant) => normalizeRunwayText(variant.runwayIdent) === normalizedRunway)
    : null;
  const fallbackVariant = procedure.variants[0] ?? null;
  return {
    name: procedure.name.toUpperCase(),
    transitionName: null,
    runwayIdent: matchingVariant?.runwayIdent ?? fallbackVariant?.runwayIdent ?? normalizedRunway ?? null,
    variantKey: null,
  };
}

function procedureSelectionLabel(selection: DispatchProcedureSelection | null | undefined) {
  if (!selection?.name) return '';
  return `${selection.name}${selection.transitionName ? ` via ${selection.transitionName}` : ''}`;
}

function procedureBundleLabel(params: {
  side: 'departure' | 'arrival';
  runway?: string | null;
  procedure?: DispatchProcedureSelection | null;
  approach?: DispatchProcedureSelection | null;
}) {
  const runway = params.runway ? `RWY ${params.runway}` : 'RWY --';
  const procedure = procedureSelectionLabel(params.procedure) || (params.side === 'departure' ? 'SID --' : 'STAR --');
  if (params.side === 'departure') return `${runway} / ${procedure}`;
  const approach = params.approach?.name ? ` / ${params.approach.name}` : '';
  return `${runway} / ${procedure}${approach}`;
}

function findRecommendedProcedure(
  procedures: NavdataProcedureSummary[],
  routeText: string | null | undefined,
  role: 'sid' | 'star',
  departureIcao?: string | null,
  arrivalIcao?: string | null,
) {
  const tokens = routeTokensForRecommendation(routeText, departureIcao, arrivalIcao);
  const anchor = role === 'sid' ? tokens[0] : tokens[tokens.length - 1];
  let best: { procedure: NavdataProcedureSummary; variant: NavdataProcedureVariant; score: number } | null = null;

  for (const procedure of procedures) {
    for (const variant of procedure.variants) {
      let score = variant.minDistanceNm ?? 999;
      if (anchor) {
        const transition = normalizeRouteTokenForNavdata(variant.transitionName ?? '');
        const first = normalizeRouteTokenForNavdata(variant.firstFix ?? '');
        const last = normalizeRouteTokenForNavdata(variant.lastFix ?? '');
        if (transition === anchor) score -= 500;
        if (role === 'sid' && last === anchor) score -= 260;
        if (role === 'sid' && first === anchor) score -= 80;
        if (role === 'star' && first === anchor) score -= 260;
        if (role === 'star' && last === anchor) score -= 80;
        if (procedure.name.toUpperCase() === anchor) score -= 40;
      }
      score += Math.max(0, 12 - variant.pointCount) * 0.1;
      if (!best || score < best.score) best = { procedure, variant, score };
    }
  }

  return best;
}

function findRecommendedApproach(procedures: NavdataProcedureSummary[], arrivalRunway?: string | null) {
  const runway = normalizeRunwayText(arrivalRunway);
  if (!runway) return null;
  const runwayDigits = runway.replace(/^0/, '');
  const runwayPattern = new RegExp(`(?:ILS|RNAV|RNP|LOC|VOR).*0?${runwayDigits}$|0?${runwayDigits}$`, 'i');
  return (
    procedures.find((procedure) => procedure.variants.some((variant) => normalizeRunwayText(variant.runwayIdent) === runway)) ??
    procedures.find((procedure) => runwayPattern.test(procedure.name)) ??
    procedures.find((procedure) => procedure.name.toUpperCase().includes(runway)) ??
    procedures.find((procedure) => /^(ILS|RNAV|RNP|LOC|VOR)/i.test(procedure.name)) ??
    null
  );
}

function routeBodyForStructuredResolver(
  routeText: string | null | undefined,
  departureIcao?: string | null,
  arrivalIcao?: string | null,
  sid?: DispatchProcedureSelection | null,
  star?: DispatchProcedureSelection | null
) {
  const dep = normalizeIcao(departureIcao);
  const arr = normalizeIcao(arrivalIcao);
  const tokens = (routeText ?? '')
    .toUpperCase()
    .split(/\s+/)
    .map((token) => normalizeRouteTokenForNavdata(token))
    .filter(Boolean);
  while (tokens[0] === dep) tokens.shift();
  while (tokens[tokens.length - 1] === arr) tokens.pop();
  for (const token of [sid?.name, sid?.transitionName].map((value) => normalizeRouteTokenForNavdata(value ?? '')).filter(Boolean)) {
    if (tokens[0] === token) tokens.shift();
  }
  for (const token of [star?.name, star?.transitionName].map((value) => normalizeRouteTokenForNavdata(value ?? '')).filter(Boolean)) {
    if (tokens[tokens.length - 1] === token) tokens.pop();
  }
  return tokens.join(' ');
}

function navdataStructuredPayloadFromDispatch(dispatch: DispatchedFlight | null | undefined, routeText?: string | null): NavdataStructuredRoutePayload | null {
  if (!dispatch) return null;
  const departure = normalizeIcao(dispatch.departureIcao);
  const arrival = normalizeIcao(dispatch.arrivalIcao);
  if (departure.length !== 4 || arrival.length !== 4 || departure === arrival) return null;
  const sid = dispatch.departureSid
    ? {
        ...dispatch.departureSid,
        runwayIdent: dispatch.departureSid.runwayIdent ?? null,
      }
    : null;
  const star = dispatch.arrivalStar
    ? {
        ...dispatch.arrivalStar,
        runwayIdent: dispatch.arrivalStar.runwayIdent ?? null,
      }
    : null;
  return {
    departure,
    arrival,
    route: routeBodyForStructuredResolver(routeText ?? dispatch.route, departure, arrival, sid, star),
    sid,
    star,
    approach: dispatch.arrivalApproach ?? null,
  };
}

function navdataStructuredRouteKey(dispatch: DispatchedFlight | null | undefined, routeText?: string | null) {
  const payload = navdataStructuredPayloadFromDispatch(dispatch, routeText);
  return payload ? JSON.stringify(payload) : null;
}

function procedureSelectionFromResolvedSegment(
  segment: NavdataRouteSegment | null | undefined,
  catalog: NavdataProcedureSummary[],
  role: 'sid' | 'star'
): DispatchProcedureSelection | null {
  const name = normalizeRouteTokenForNavdata(segment?.name ?? '');
  if (!segment || !name) return null;
  const procedure = catalog.find((item) => normalizeRouteTokenForNavdata(item.name) === name) ?? null;
  const anchorPoint = role === 'sid' ? segment.points[segment.points.length - 1] : segment.points[0];
  const transitionName = normalizeRouteTokenForNavdata(anchorPoint?.ident ?? '');
  if (procedure) {
    const variant =
      procedure.variants.find((item) => normalizeRouteTokenForNavdata(item.transitionName ?? '') === transitionName) ??
      procedure.variants.find((item) =>
        role === 'sid'
          ? normalizeRouteTokenForNavdata(item.lastFix ?? '') === transitionName
          : normalizeRouteTokenForNavdata(item.firstFix ?? '') === transitionName
      ) ??
      procedure.variants[0] ??
      null;
    return procedureSelectionFromVariant(procedure, variant);
  }

  return {
    name,
    transitionName: transitionName || null,
    runwayIdent: null,
    variantKey: null,
  };
}

function procedureSelectionsFromResolvedRoute(
  resolved: NavdataResolvedRoute,
  departureProcedures: ProcedureCatalogState,
  arrivalProcedures: ProcedureCatalogState
): Partial<DispatchedFlight> {
  const sidSegment = resolved.segments.find((segment) => segment.kind.toUpperCase() === 'SID') ?? null;
  const starSegment = [...resolved.segments].reverse().find((segment) => segment.kind.toUpperCase() === 'STAR') ?? null;
  const departureSid = procedureSelectionFromResolvedSegment(sidSegment, departureProcedures.sids, 'sid');
  const arrivalStar = procedureSelectionFromResolvedSegment(starSegment, arrivalProcedures.stars, 'star');
  const patch: Partial<DispatchedFlight> = {};
  if (departureSid) {
    patch.departureSid = departureSid;
    if (departureSid.runwayIdent) patch.departureRunway = departureSid.runwayIdent;
  }
  if (arrivalStar) {
    patch.arrivalStar = arrivalStar;
    if (arrivalStar.runwayIdent) patch.arrivalRunway = arrivalStar.runwayIdent;
  }
  return patch;
}

function fillMissingProcedureSelections(
  current: DispatchedFlight,
  inferredPatch: Partial<DispatchedFlight>
): Partial<DispatchedFlight> {
  const patch: Partial<DispatchedFlight> = {};
  if (!current.departureSid && inferredPatch.departureSid) {
    patch.departureSid = inferredPatch.departureSid;
    if (!current.departureRunway && inferredPatch.departureRunway) {
      patch.departureRunway = inferredPatch.departureRunway;
    }
  }
  if (!current.arrivalStar && inferredPatch.arrivalStar) {
    patch.arrivalStar = inferredPatch.arrivalStar;
    if (!current.arrivalRunway && inferredPatch.arrivalRunway) {
      patch.arrivalRunway = inferredPatch.arrivalRunway;
    }
  }
  return patch;
}

function resolvedRouteHasDrawablePath(route: NavdataResolvedRoute | null | undefined) {
  if (!route?.ok) return false;
  if (route.segments.some((segment) => navdataPointsToCoordinates(segment.points).length > 1)) return true;
  return navdataPointsToCoordinates(route.points).length > 1;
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

function createLiveAircraftIcon(L: LeafletModule, heading: number) {
  const normalizedHeading = Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : 0;
  return L.divIcon({
    className: 'home-acars-aircraft-marker-shell',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `
      <span class="home-acars-aircraft-marker" aria-hidden="true">
        <svg class="home-acars-aircraft-icon" viewBox="0 0 24 24" style="transform: rotate(${normalizedHeading}deg)">
          <path d="M12 2.75 14.35 10.05 21 13.25v2.05l-6.5-.9-1.55 6.1h-1.9l-1.55-6.1-6.5.9v-2.05l6.65-3.2L12 2.75Z" />
        </svg>
      </span>
    `,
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
    sourceFleetId: toNullableNumber(record.fleet_source_fleet_id ?? record.source_fleet_id),
    fleetName: typeof record.fleet_name === 'string' && record.fleet_name.trim() ? record.fleet_name.trim() : null,
    fleetTypeCode: typeof record.fleet_type_code === 'string' && record.fleet_type_code.trim() ? record.fleet_type_code.trim().toUpperCase() : null,
  };
}

function normalizeAirlineAircraftPayload(payload: AirlineAircraftApiResponse): AirlineAircraftItem[] {
  return (payload.data ?? [])
    .map(normalizeAirlineAircraft)
    .filter((aircraft): aircraft is AirlineAircraftItem => aircraft != null);
}

function normalizeRouteFleetTypePayload(payload: RouteFleetTypesApiResponse): VccaFleetTypeOption[] {
  return (payload.data ?? [])
    .map((record) => {
      const typeCode = typeof record.type_code === 'string' ? record.type_code.trim().toUpperCase() : '';
      const sourceFleetIds = Array.from(
        new Set(
          (record.source_fleet_ids ?? [])
            .map((value) => (typeof value === 'number' ? value : Number(value)))
            .filter((value) => Number.isFinite(value))
        )
      );
      if (!typeCode || sourceFleetIds.length === 0) return null;
      return {
        typeCode,
        fleetName: typeof record.display_name === 'string' && record.display_name.trim() ? record.display_name.trim() : null,
        sourceFleetIds,
        aircraftCountHint: sourceFleetIds.length,
      };
    })
    .filter((type): type is VccaFleetTypeOption => type != null);
}

function accountAircraftSourceKeys(aircraft: AccountAircraftItem) {
  return [aircraft.sourceAircraftId, aircraft.sourceAircraftExternalId].filter((value): value is string => Boolean(value));
}

function normalizeRouteFleetIds(route: RouteApiRecord | null | undefined) {
  const values = route?.fleet_source_ids ?? route?.available_fleet_ids ?? route?.fleet_ids ?? [];
  return Array.from(
    new Set(
      values
        .map((value) => (typeof value === 'number' ? value : Number(value)))
        .filter((value) => Number.isFinite(value))
    )
  );
}

function routeKey(route: RouteApiRecord | null | undefined) {
  return String(route?.id ?? route?.source_route_id ?? route?.callsign ?? route?.flight_number ?? '');
}

function routeFlightNumber(route: RouteApiRecord | null | undefined) {
  const callsign = typeof route?.callsign === 'string' ? route.callsign.trim().toUpperCase() : '';
  const flightNumber = typeof route?.flight_number === 'string' ? route.flight_number.trim().toUpperCase() : '';
  if (flightNumber) return flightNumber;
  if (callsign) return callsign;
  return 'VCCA';
}

function routeOperatorCode(route: RouteApiRecord | null | undefined) {
  return normalizeOperatorCode(route?.callsign) || normalizeOperatorCode(route?.operator_code) || normalizeOperatorCode(route?.flight_number) || 'CCA';
}

function routeCallsign(route: RouteApiRecord | null | undefined) {
  const callsign = typeof route?.callsign === 'string' ? route.callsign.trim().toUpperCase() : '';
  if (callsign) return callsign;
  const flightNumber = routeFlightNumber(route);
  const operator = routeOperatorCode(route);
  return flightNumber.startsWith(operator) ? flightNumber : `${operator}${flightNumber.replace(/\D/g, '') || '0000'}`;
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

async function fetchRouteCandidates(departure: string, arrival: string, signal?: AbortSignal): Promise<RouteApiRecord[]> {
  const dep = normalizeIcao(departure);
  const arr = normalizeIcao(arrival);
  if (dep.length !== 4 || arr.length !== 4) return [];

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
  });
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

function routeFlightLevel(route: RouteApiRecord | null | undefined) {
  if (route?.altitude == null) return '';
  return normalizeFlightLevelText(String(route.altitude));
}

function routeCostIndex(route: RouteApiRecord | null | undefined) {
  const value = route?.cost_index;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function routeRoutingText(route: RouteApiRecord | null | undefined) {
  return route?.routing?.trim() || route?.route?.trim() || route?.flight_route?.trim() || route?.route_text?.trim() || '';
}

function routeScheduleTime(value: string | null | undefined) {
  const raw = value?.trim() || '';
  if (!raw) return '';
  const hhmm = raw.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;
  const compact = raw.match(/^(\d{2})(\d{2})Z?$/i);
  if (compact) return `${compact[1]}:${compact[2]}`;
  return raw;
}

function parseFlightLevelToFeet(value: string | null | undefined) {
  const normalized = normalizeFlightLevelText(value);
  const digits = normalized.startsWith('FL') ? normalized.slice(2) : normalized;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 35000;
  return parsed <= 600 ? parsed * 100 : parsed;
}

function formatUnknownError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function terminalDebugLog(label: string, payload: Record<string, unknown>) {
  console.info(`[${label}]`, payload);
  if (!isTauriRuntime()) return;
  void invoke('debug_log', { label, payload }).catch(() => undefined);
}

function distanceKmBetween(lat1: number, lon1: number, lat2: number, lon2: number) {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const deltaPhi = toRadians(lat2 - lat1);
  const deltaLambda = toRadians(lon2 - lon1);
  const haversine =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function missingVccaDispatchFields(dispatch: DispatchedFlight | null) {
  if (!dispatch || dispatch.localDispatchSource !== 'vcca') return [];
  const missing: string[] = [];
  const callsign = dispatch.selectedFlight.callsign || dispatch.selectedFlight.flightNumber;
  if (!callsign.trim()) missing.push('航班号');
  if (!dispatch.selectedAircraftType || dispatch.selectedAircraftType === 'TBD' || dispatch.selectedAircraftType === 'UNK') missing.push('机型');
  if (!dispatch.selectedRegistration || dispatch.selectedRegistration === '--') missing.push('飞机');
  return missing;
}

const PHASE_LABELS: Record<string, string> = {
  Preflight: '飞行前',
  PREFLIGHT: '飞行前',
  PushingBack: '推出',
  PUSHING_BACK: '推出',
  TaxiingOut: '滑出',
  TAXIING_OUT: '滑出',
  TakingOff: '起飞',
  TAKING_OFF: '起飞',
  Climbing: '爬升',
  CLIMBING: '爬升',
  Cruising: '巡航',
  CRUISING: '巡航',
  Descending: '下降',
  DESCENDING: '下降',
  Approaching: '进近',
  APPROACHING: '进近',
  TaxiingIn: '滑入',
  TAXIING_IN: '滑入',
  Arriving: '到达',
  ARRIVING: '到达',
};

function isArrivingPhase(phase: string | null | undefined) {
  return phase === 'Arriving' || phase === 'ARRIVING' || phase === 'ARRIVED';
}

function readAcarsSummaryState(flightId: string | null | undefined) {
  if (!flightId) return null;
  try {
    const raw = sessionStorage.getItem(ACARS_SUMMARY_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { flightId?: string; deadlineAt?: number; cancelled?: boolean };
    if (parsed.flightId !== flightId) return null;
    return {
      deadlineAt: typeof parsed.deadlineAt === 'number' ? parsed.deadlineAt : null,
      cancelled: parsed.cancelled === true,
    };
  } catch {
    return null;
  }
}

function writeAcarsSummaryState(flightId: string | null | undefined, state: { deadlineAt: number | null; cancelled: boolean }) {
  if (!flightId) return;
  try {
    sessionStorage.setItem(
      ACARS_SUMMARY_STATE_KEY,
      JSON.stringify({
        flightId,
        deadlineAt: state.deadlineAt,
        cancelled: state.cancelled,
      })
    );
  } catch {
    // ignore session storage failures
  }
}

function clearAcarsSummaryState() {
  try {
    sessionStorage.removeItem(ACARS_SUMMARY_STATE_KEY);
  } catch {
    // ignore session storage failures
  }
}

function eventTone(kind: string) {
  if (kind === 'METADATA') return { dot: 'bg-violet-300', label: 'Metadata' };
  if (kind === 'PHASE_CHANGE') return { dot: 'bg-sky-400', label: '阶段切换' };
  if (kind === 'LIFTOFF') return { dot: 'bg-cyan-300', label: '离地' };
  if (kind === 'TOUCHDOWN') return { dot: 'bg-emerald-400', label: '接地' };
  if (kind === 'LANDED') return { dot: 'bg-emerald-500', label: '落地' };
  if (kind === 'ENGINE_START') return { dot: 'bg-lime-400', label: '引擎启动' };
  if (kind === 'ENGINE_SHUTDOWN') return { dot: 'bg-neutral-400', label: '引擎关闭' };
  if (kind === 'GEAR_DOWN') return { dot: 'bg-sky-300', label: '起落架放下' };
  if (kind === 'GEAR_UP') return { dot: 'bg-sky-300', label: '起落架收起' };
  if (kind === 'FLAPS_CHANGED') return { dot: 'bg-cyan-300', label: '襟翼变化' };
  if (kind === 'CRASH') return { dot: 'bg-rose-500', label: '异常' };
  return { dot: 'bg-white/30', label: kind };
}

function formatEventTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

function formatMetarUpdatedAt(timestamp: number | null | undefined) {
  if (!timestamp) return 'Updated --:--';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Updated --:--';
  return `Updated ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

function eventKey(event: FlightEvent) {
  return `${event.timestamp}-${event.kind}-${event.description}`;
}

function parseDurationTextToSeconds(value: string | null | undefined) {
  const raw = value?.trim();
  if (!raw) return null;
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? 0);
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function formatDurationCompact(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const rounded = Math.round(seconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  if (hours <= 0) return `${String(minutes).padStart(2, '0')}m`;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatFlightLevel(altitude?: number) {
  if (altitude == null || !Number.isFinite(altitude) || altitude <= 0) return 'FL---';
  return `FL${String(Math.round(altitude / 100)).padStart(3, '0')}`;
}

function altitudeTrackColor(altitude: number, minAltitude: number, maxAltitude: number) {
  const range = Math.max(maxAltitude - minAltitude, 1);
  const ratio = Math.min(1, Math.max(0, (altitude - minAltitude) / range));
  const hue = 190 + ratio * 120;
  return `hsl(${hue}, 84%, 62%)`;
}

function formatHeading(heading?: number) {
  if (heading == null || !Number.isFinite(heading)) return '---°';
  return `${String(Math.round(heading)).padStart(3, '0')}°`;
}

function formatVerticalSpeed(verticalSpeed?: number) {
  if (verticalSpeed == null || !Number.isFinite(verticalSpeed)) return '--- fpm';
  const rounded = Math.round(verticalSpeed);
  return `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US')} fpm`;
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

function selectedAirportFromPayload(value: unknown): SelectedAirport | undefined {
  const record = toRecord(value);
  const icao = normalizeIcao(record.icao as string | null | undefined);
  if (icao.length !== 4) return undefined;
  const iata = typeof record.iata === 'string' && record.iata.trim() ? record.iata.trim().toUpperCase() : null;
  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : icao;
  return {
    icao,
    iata,
    name,
    latitude: toNullableNumber(record.latitude),
    longitude: toNullableNumber(record.longitude),
    category: typeof record.category === 'string' && record.category.trim() ? record.category.trim() : null,
    countryName: typeof record.countryName === 'string' && record.countryName.trim() ? record.countryName.trim() : null,
    isBase: record.isBase === true,
  };
}

function toDispatchedFlight(record: DispatchApiRecord): DispatchedFlight {
  const payload = toRecord(record.dispatch_payload);
  const form = toRecord(payload.form);
  const selected = toRecord(form.selectedFlight ?? payload.selectedFlight);
  const operator = String(record.operator_code || selected.operator || 'CCA');
  const flightNumber = String(record.flight_number || selected.flightNumber || record.callsign || 'UNKNOWN');
  const callsign = String(record.callsign || selected.callsign || `${operator}${flightNumber.replace(/\D/g, '')}`);
  const routeId = toNullableNumber(record.route_id);
  const fleetSourceIds = Array.isArray(selected.fleetSourceIds)
    ? selected.fleetSourceIds.map((value) => toNullableNumber(value)).filter((value): value is number => value != null)
    : [];
  const aircraftTypes = Array.isArray(form.aircraftTypes)
    ? form.aircraftTypes.map((value) => String(value)).filter(Boolean)
    : [];
  const selectedFlight: DispatchFlightOption = {
    id: String(record.route_id ?? selected.id ?? record.id),
    flightNumber,
    operator,
    callsign,
    fleetSourceIds,
    aircraftTypes,
  };
  const dispatchScope = typeof record.dispatch_scope === 'string' && record.dispatch_scope.trim() ? record.dispatch_scope.trim().toUpperCase() : undefined;
  const localDispatchSource = dispatchScope === 'AIRLINE' ? 'vcca' : dispatchScope === 'OFFLINE' ? 'quick' : undefined;

  return {
    id: String(record.id),
    dispatchId: record.id,
    dispatchStatus: typeof record.status === 'string' && record.status.trim() ? record.status.trim().toUpperCase() : undefined,
    dispatchScope,
    localOnly: true,
    localDispatchSource,
    vccaRouteId: record.route_id == null ? undefined : String(record.route_id),
    vccaFleetSourceIds: fleetSourceIds,
    airlineId: toNullableNumber(record.airline_id),
    airlineMembershipId: toNullableNumber(record.airline_membership_id),
    routeId,
    fleetId: toNullableNumber(record.fleet_id),
    aircraftId: toNullableNumber(record.aircraft_id),
    accountAircraftId: toNullableNumber(record.account_aircraft_id) ?? undefined,
    localDepartureAirport: selectedAirportFromPayload(form.localDepartureAirport),
    localArrivalAirport: selectedAirportFromPayload(form.localArrivalAirport),
    localPlannedDepartureTime: typeof form.localPlannedDepartureTime === 'string' ? form.localPlannedDepartureTime : '',
    localPlannedArrivalTime: typeof form.localPlannedArrivalTime === 'string' ? form.localPlannedArrivalTime : '',
    localZfwKg: toNumber(form.localZfwKg, 0),
    localFuelKg: toNumber(form.localFuelKg, 0),
    localTakeoffWeightKg: toNumber(form.localTakeoffWeightKg, 0),
    createdAt: record.created_at || new Date().toISOString(),
    departureIcao: normalizeIcao(record.departure_icao) || '----',
    arrivalIcao: normalizeIcao(record.arrival_icao) || '----',
    departureRunway: typeof form.departureRunway === 'string' ? form.departureRunway : '',
    arrivalRunway: typeof form.arrivalRunway === 'string' ? form.arrivalRunway : '',
    departureSid: (form.departureSid as DispatchProcedureSelection | null | undefined) ?? null,
    arrivalStar: (form.arrivalStar as DispatchProcedureSelection | null | undefined) ?? null,
    arrivalApproach: (form.arrivalApproach as DispatchProcedureSelection | null | undefined) ?? null,
    operators: Array.isArray(form.operators) ? form.operators.map((value) => String(value)).filter(Boolean) : [operator],
    estimatedTime: String(form.estimatedTime || payload.estimatedTime || '00:00'),
    distanceNm: toNumber(form.distanceNm ?? payload.distanceNm, 0),
    aircraftTypes: aircraftTypes.length ? aircraftTypes : [String(record.aircraft_type || form.selectedAircraftType || 'UNK')],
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
    localDispatchSource: 'quick',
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
    departureSid: null,
    arrivalStar: null,
    arrivalApproach: null,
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

function createLocalVccaDispatch(params: {
  departureAirport: SelectedAirport;
  arrivalAirport: SelectedAirport;
  route: RouteApiRecord;
  membership?: AirlineMembershipContext | null;
}): DispatchedFlight {
  const { departureAirport, arrivalAirport, route, membership } = params;
  const dep = departureAirport.icao;
  const arr = arrivalAirport.icao;
  const routeId = String(route.id ?? route.source_route_id ?? `vcca-${dep}-${arr}-${Date.now()}`);
  const routeNumberId = toNullableNumber(route.id);
  const fleetSourceIds = normalizeRouteFleetIds(route);
  const callsign = routeCallsign(route);
  const operator = normalizeOperatorCode(callsign) || 'CCA';
  const costIndex = routeCostIndex(route);
  const flightLevel = routeFlightLevel(route);
  const selectedFlight: DispatchFlightOption = {
    id: routeId,
    flightNumber: '',
    operator,
    callsign: '',
    fleetSourceIds,
    aircraftTypes: [],
  };

  return {
    id: `local-vcca-${routeId}-${Date.now()}`,
    localOnly: true,
    localDispatchSource: 'vcca',
    dispatchStatus: 'DRAFT',
    dispatchScope: 'AIRLINE',
    vccaRouteId: routeId,
    vccaFleetSourceIds: fleetSourceIds,
    airlineId: membership?.airline_id ?? null,
    airlineMembershipId: membership?.id ?? null,
    routeId: routeNumberId,
    fleetId: null,
    aircraftId: null,
    localDepartureAirport: departureAirport,
    localArrivalAirport: arrivalAirport,
    localPlannedDepartureTime: routeScheduleTime(route.departure_time),
    localPlannedArrivalTime: routeScheduleTime(route.arrival_time),
    localZfwKg: 0,
    localFuelKg: 0,
    localTakeoffWeightKg: 0,
    createdAt: new Date().toISOString(),
    departureIcao: dep,
    arrivalIcao: arr,
    departureRunway: '',
    arrivalRunway: '',
    departureSid: null,
    arrivalStar: null,
    arrivalApproach: null,
    operators: [operator],
    estimatedTime: route.flight_length || '00:00',
    distanceNm: route.flight_distance_nm ?? distanceNmBetweenAirports(departureAirport, arrivalAirport),
    aircraftTypes: [],
    selectedFlight,
    selectedAircraftType: 'TBD',
    selectedRegistration: '--',
    costIndex: costIndex ?? 0,
    flightLevel: flightLevel || 'FL350',
    route: routeRoutingText(route),
    passengerCount: 0,
    bagPassengerCount: 0,
    payloadKg: 0,
    network: 'Offline',
  };
}

function pickAirlineMembership(memberships: AirlineMembershipContext[], operator?: string | null) {
  const wanted = typeof operator === 'string' ? operator.trim().toUpperCase() : '';
  const active = memberships.filter((membership) => membership.status !== 'inactive' && membership.airline_id);
  if (wanted) {
    const matched = active.find((membership) => membership.airline?.code?.trim().toUpperCase() === wanted);
    if (matched) return matched;
  }
  return active[0] ?? memberships[0] ?? null;
}

function dispatchScopeFor(flight: DispatchedFlight) {
  const explicit = typeof flight.dispatchScope === 'string' && flight.dispatchScope.trim() ? flight.dispatchScope.trim().toUpperCase() : '';
  if (explicit) return explicit;
  return flight.localDispatchSource === 'vcca' ? 'AIRLINE' : 'OFFLINE';
}

function selectedAirportPayload(airport: SelectedAirport | undefined) {
  if (!airport) return null;
  return {
    icao: airport.icao,
    iata: airport.iata,
    name: airport.name,
    latitude: airport.latitude,
    longitude: airport.longitude,
    category: airport.category,
    countryName: airport.countryName,
    isBase: airport.isBase,
  };
}

function dispatchFormPayload(flight: DispatchedFlight) {
  return {
    localDepartureAirport: selectedAirportPayload(flight.localDepartureAirport),
    localArrivalAirport: selectedAirportPayload(flight.localArrivalAirport),
    localPlannedDepartureTime: flight.localPlannedDepartureTime ?? '',
    localPlannedArrivalTime: flight.localPlannedArrivalTime ?? '',
    localZfwKg: flight.localZfwKg ?? 0,
    localFuelKg: flight.localFuelKg ?? 0,
    localTakeoffWeightKg: flight.localTakeoffWeightKg ?? 0,
    departureRunway: flight.departureRunway ?? '',
    arrivalRunway: flight.arrivalRunway ?? '',
    departureSid: flight.departureSid ?? null,
    arrivalStar: flight.arrivalStar ?? null,
    arrivalApproach: flight.arrivalApproach ?? null,
    operators: flight.operators,
    estimatedTime: flight.estimatedTime,
    distanceNm: flight.distanceNm,
    aircraftTypes: flight.aircraftTypes,
    selectedFlight: flight.selectedFlight,
    selectedAircraftType: flight.selectedAircraftType,
    selectedRegistration: flight.selectedRegistration,
    costIndex: flight.costIndex,
    flightLevel: flight.flightLevel,
    route: flight.route,
    passengerCount: flight.passengerCount,
    bagPassengerCount: flight.bagPassengerCount,
    payloadKg: flight.payloadKg,
    network: flight.network,
  };
}

function dispatchMutationBody(flight: DispatchedFlight, overrides: Record<string, unknown> = {}) {
  const scope = dispatchScopeFor(flight);
  const selectedFlight = flight.selectedFlight;
  const body: Record<string, unknown> = {
    dispatch_scope: scope,
    airline_id: scope === 'AIRLINE' ? flight.airlineId ?? null : null,
    airline_membership_id: scope === 'AIRLINE' ? flight.airlineMembershipId ?? null : null,
    account_aircraft_id: flight.accountAircraftId ?? null,
    departure_icao: flight.departureIcao,
    arrival_icao: flight.arrivalIcao,
    flight_number: selectedFlight.flightNumber || selectedFlight.callsign || null,
    callsign: selectedFlight.callsign || selectedFlight.flightNumber || null,
    operator_code: selectedFlight.operator || flight.operators[0] || null,
    route_id: flight.routeId ?? toNullableNumber(flight.vccaRouteId) ?? null,
    fleet_id: flight.fleetId ?? null,
    aircraft_id: flight.aircraftId ?? null,
    aircraft_type: flight.selectedAircraftType && !['TBD', 'UNK'].includes(flight.selectedAircraftType) ? flight.selectedAircraftType : null,
    registration: flight.selectedRegistration && flight.selectedRegistration !== '--' ? flight.selectedRegistration : null,
    route: flight.route,
    procedures: {
      sid: flight.departureSid ?? null,
      star: flight.arrivalStar ?? null,
      approach: flight.arrivalApproach ?? null,
    },
    form: dispatchFormPayload(flight),
    status: flight.dispatchStatus ?? 'DRAFT',
  };
  if (flight.dispatchId != null) body.dispatch_id = flight.dispatchId;
  return { ...body, ...overrides };
}

function dispatchDeleteEndpoint(flight: DispatchedFlight | null) {
  if (!flight) return '/api/dispatch/current';
  const params = new URLSearchParams({ scope: dispatchScopeFor(flight) });
  if (flight.airlineMembershipId != null) params.set('airlineMembershipId', String(flight.airlineMembershipId));
  return `/api/dispatch/current?${params.toString()}`;
}

function isLockedDispatchIdentityPatch(patch: Partial<DispatchedFlight>) {
  return (
    patch.selectedFlight != null ||
    patch.selectedAircraftType != null ||
    patch.selectedRegistration != null ||
    patch.accountAircraftId != null ||
    patch.aircraftId != null ||
    patch.fleetId != null ||
    patch.routeId != null ||
    patch.vccaRouteId != null ||
    patch.vccaFleetSourceIds != null
  );
}

function isPlaceholderAircraftType(value: string | null | undefined) {
  const normalized = value?.trim().toUpperCase() ?? '';
  return !normalized || normalized === 'TBD' || normalized === 'UNK';
}

function isPlaceholderRegistration(value: string | null | undefined) {
  const normalized = value?.trim().toUpperCase() ?? '';
  return !normalized || normalized === '--';
}

function mergeRemoteDispatch(local: DispatchedFlight, remote: DispatchApiRecord | null | undefined): DispatchedFlight {
  if (!remote) return local;
  const remoteFlight = toDispatchedFlight(remote);
  return {
    ...local,
    ...remoteFlight,
    selectedAircraftType:
      isPlaceholderAircraftType(remoteFlight.selectedAircraftType) && !isPlaceholderAircraftType(local.selectedAircraftType)
        ? local.selectedAircraftType
        : remoteFlight.selectedAircraftType,
    selectedRegistration:
      isPlaceholderRegistration(remoteFlight.selectedRegistration) && !isPlaceholderRegistration(local.selectedRegistration)
        ? local.selectedRegistration
        : remoteFlight.selectedRegistration,
    aircraftId: remoteFlight.aircraftId ?? local.aircraftId,
    fleetId: remoteFlight.fleetId ?? local.fleetId,
    accountAircraftId: remoteFlight.accountAircraftId ?? local.accountAircraftId,
    localDepartureAirport: local.localDepartureAirport,
    localArrivalAirport: local.localArrivalAirport,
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
  resolvedRoute,
  trackPoints = [],
  liveAircraft,
  acarsActive = false,
  onAirportPick,
}: {
  className?: string;
  simconnectStatus: string;
  departureAirport?: SelectedAirport | null;
  arrivalAirport?: SelectedAirport | null;
  resolvedRoute?: NavdataResolvedRoute | null;
  trackPoints?: PositionReport[];
  liveAircraft?: { latitude: number; longitude: number; heading?: number } | null;
  acarsActive?: boolean;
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
  const [routePointInfoEnabled, setRoutePointInfoEnabled] = useState(true);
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
      const routePointPane = map.createPane('home-route-point-overlay');
      routePointPane.style.zIndex = '545';
      const airportPane = map.createPane('home-airport-overlay');
      airportPane.style.zIndex = '560';

      L.tileLayer(BASE_TILE_CARTO_URL, {
        opacity: 1,
        minZoom: HOME_MAP_MIN_ZOOM,
        maxZoom: 20,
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

    const group = L.layerGroup();
    let endpointPoints: Array<[number, number]> = [];
    const drawLineCopies = (
      points: Array<[number, number]>,
      options: {
        color: string;
        opacity: number;
        weight: number;
        dashArray?: string;
        glowColor?: string;
        glowOpacity?: number;
      }
    ) => {
      if (points.length <= 1) return;
      const unwrapped = unwrapRouteCoordinates(points);
      for (const longitudeOffset of [-360, 0, 360]) {
        const line = shiftCoordinates(unwrapped, longitudeOffset);
        if (options.glowOpacity) {
          L.polyline(line, {
            pane: 'home-route-overlay',
            color: options.glowColor ?? options.color,
            weight: options.weight + 4,
            opacity: options.glowOpacity,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }
        L.polyline(line, {
          pane: 'home-route-overlay',
          color: options.color,
          weight: options.weight,
          opacity: options.opacity,
          dashArray: options.dashArray,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
      }
    };
    const routePointTooltip = (point: NavdataRoutePoint, segment?: NavdataRouteSegment, index?: number) => {
      const depKm =
        departureAirport.latitude != null && departureAirport.longitude != null
          ? distanceKmBetween(point.lat, point.lon, departureAirport.latitude, departureAirport.longitude)
          : null;
      const arrKm =
        arrivalAirport.latitude != null && arrivalAirport.longitude != null
          ? distanceKmBetween(point.lat, point.lon, arrivalAirport.latitude, arrivalAirport.longitude)
          : null;
      const depLabel = depKm == null ? '--' : `${Math.round(depKm / 1.852).toLocaleString('en-US')}nm`;
      const arrLabel = arrKm == null ? '--' : `${Math.round(arrKm / 1.852).toLocaleString('en-US')}nm`;
      const segmentTitle = segment ? `${segment.kind}${segment.name ? ` · ${segment.name}` : ''}` : 'ROUTE';
      return `
        <div class="navdata-route-tooltip">
          <div class="navdata-route-tooltip__head">
            <b>${escapeHtml(point.ident || 'FIX')}</b>
            <span>${escapeHtml(point.kind || 'POINT')}</span>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>Segment</span>
            <b>${escapeHtml(segmentTitle)}</b>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>Index</span>
            <b>${index == null ? '--' : String(index + 1)}</b>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>Position</span>
            <b>${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}</b>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>DEP / ARR</span>
            <b>${depLabel} / ${arrLabel}</b>
          </div>
        </div>
      `;
    };
    const drawRoutePointHoverCopies = (points: NavdataRoutePoint[], segment?: NavdataRouteSegment) => {
      const cleanPoints = points.filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));
      for (const longitudeOffset of [-360, 0, 360]) {
        cleanPoints.forEach((point, index) => {
          const marker = L.circleMarker([point.lat, point.lon + longitudeOffset], {
            pane: 'home-route-point-overlay',
            radius: 4,
            color: '#FFE0DA',
            weight: 1,
            fillColor: '#FF746D',
            fillOpacity: 0.18,
            opacity: 0.42,
            interactive: true,
          });
          marker.bindTooltip(routePointTooltip(point, segment, index), {
            className: 'navdata-route-point-tooltip',
            direction: 'top',
            offset: [0, -8],
            opacity: 1,
            sticky: true,
          });
          marker.addTo(group);
        });
      }
    };

    if (resolvedRouteHasDrawablePath(resolvedRoute)) {
      for (const segment of resolvedRoute?.segments ?? []) {
        const segmentPoints = navdataPointsToCoordinates(segment.points);
        if (segmentPoints.length <= 1) continue;
        const isAirway = segment.kind.toUpperCase() === 'AIRWAY';
        drawLineCopies(segmentPoints, {
          color: isAirway ? '#FF746D' : '#F2B6AF',
          opacity: isAirway ? 0.88 : 0.62,
          weight: isAirway ? 2.1 : 1.5,
          glowColor: '#FFE4DF',
          glowOpacity: isAirway ? 0.08 : 0.045,
        });
        if (routePointInfoEnabled) {
          drawRoutePointHoverCopies(segment.points, segment);
        }
      }

      const resolvedPoints = navdataPointsToCoordinates(resolvedRoute?.points ?? []);
      const departureCoordinate = airportToRouteCoordinate(departureAirport);
      const arrivalCoordinate = airportToRouteCoordinate(arrivalAirport);
      const firstResolvedPoint = resolvedPoints[0] ?? null;
      const lastResolvedPoint = resolvedPoints[resolvedPoints.length - 1] ?? null;

      if (
        departureCoordinate &&
        firstResolvedPoint &&
        routeCoordinateDistanceNm(departureCoordinate, firstResolvedPoint) > 0.25
      ) {
        drawLineCopies([departureCoordinate, firstResolvedPoint], {
          color: '#F2B6AF',
          opacity: 0.58,
          weight: 1.6,
          glowColor: '#FFE4DF',
          glowOpacity: 0.045,
        });
      }

      if (
        arrivalCoordinate &&
        lastResolvedPoint &&
        routeCoordinateDistanceNm(lastResolvedPoint, arrivalCoordinate) > 0.25
      ) {
        drawLineCopies([lastResolvedPoint, arrivalCoordinate], {
          color: '#F2B6AF',
          opacity: 0.58,
          weight: 1.6,
          glowColor: '#FFE4DF',
          glowOpacity: 0.045,
        });
      }

      if (resolvedPoints.length > 1 && (resolvedRoute?.segments ?? []).length === 0) {
        drawLineCopies(resolvedPoints, {
          color: '#FF746D',
          opacity: 0.86,
          weight: 2,
          glowColor: '#FFE4DF',
          glowOpacity: 0.08,
        });
        if (routePointInfoEnabled) {
          drawRoutePointHoverCopies(resolvedRoute?.points ?? []);
        }
      }
      endpointPoints =
        departureCoordinate && arrivalCoordinate
          ? [departureCoordinate, arrivalCoordinate]
          : resolvedPoints.length > 1
            ? [resolvedPoints[0], resolvedPoints[resolvedPoints.length - 1]]
            : [];
    } else {
      const points = buildGreatCirclePoints(departureAirport, arrivalAirport);
      if (points.length <= 1) return;
      drawLineCopies(points, {
        color: '#FF6B63',
        opacity: 0.82,
        weight: 2,
        glowColor: '#FFE4DF',
        glowOpacity: 0.08,
      });
      endpointPoints = [points[0], points[points.length - 1]];
    }

    for (const longitudeOffset of [-360, 0, 360]) {
      for (const [lat, lon] of endpointPoints) {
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
  }, [arrivalAirport, departureAirport, mapReadyTick, resolvedRoute, routePointInfoEnabled]);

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

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!L || !map || !group) return;
    group.clearLayers();
    if (!acarsActive) return;

    const validPoints = trackPoints.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
    if (validPoints.length > 1) {
      const altitudes = validPoints.map((point) => toNumber(point.altitude, 0));
      const minAltitude = Math.min(...altitudes);
      const maxAltitude = Math.max(...altitudes);
      for (const longitudeOffset of [-360, 0, 360]) {
        for (let index = 1; index < validPoints.length; index += 1) {
          const previous = validPoints[index - 1];
          const current = validPoints[index];
          const segmentAltitude = (toNumber(previous.altitude, 0) + toNumber(current.altitude, 0)) / 2;
          const segmentColor = altitudeTrackColor(segmentAltitude, minAltitude, maxAltitude);
          const segmentLatLngs = [
            [previous.latitude, previous.longitude + longitudeOffset],
            [current.latitude, current.longitude + longitudeOffset],
          ] as [number, number][];

          L.polyline(segmentLatLngs, {
            pane: 'home-route-overlay',
            color: segmentColor,
            weight: 7,
            opacity: 0.1,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
          L.polyline(segmentLatLngs, {
            pane: 'home-route-overlay',
            color: segmentColor,
            weight: 3.2,
            opacity: 0.92,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }
      }
    }

    const latest = liveAircraft && Number.isFinite(liveAircraft.latitude) && Number.isFinite(liveAircraft.longitude)
      ? liveAircraft
      : validPoints[validPoints.length - 1];
    if (!latest) return;
    const latestHeading = toNumber(latest.heading, 0);
    for (const longitudeOffset of [-360, 0, 360]) {
      const marker = L.marker([latest.latitude, latest.longitude + longitudeOffset], {
        pane: 'home-route-overlay',
        icon: createLiveAircraftIcon(L, latestHeading),
        interactive: false,
        keyboard: false,
        zIndexOffset: 900,
      }).addTo(group);
      marker.bindTooltip(`ACARS · ${formatHeading(latestHeading)}`, {
        className: 'airport-chart-tooltip',
        direction: 'top',
        offset: [0, -12],
        opacity: 1,
      });
    }
  }, [acarsActive, liveAircraft, mapReadyTick, trackPoints]);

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
          onClick={() => setRoutePointInfoEnabled((value) => !value)}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            routePointInfoEnabled ? 'border-rose-200/25 bg-rose-200/10 text-rose-100' : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
          title="航迹航点信息"
        >
          <CircleDot className="h-3 w-3" />
          {routePointInfoEnabled ? '航点 ON' : '航点 OFF'}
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
          {labelsEnabled ? '地图标注 ON' : '地图标注 OFF'}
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

function AcarsDockLog({
  events,
  phase,
  onCancelFlight,
  expanded,
  onToggleExpanded,
}: {
  events: FlightEvent[];
  phase: string;
  onCancelFlight: () => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const latestEvents = useMemo(() => [...events].slice(-3).reverse(), [events]);
  const displayEvents = useMemo(() => (expanded ? [...events].reverse() : latestEvents), [events, expanded, latestEvents]);
  const phaseLabel = PHASE_LABELS[phase] ?? phase;
  return (
    <div
      className={cn(
        'grid h-full min-w-0 items-stretch gap-3 transition-[grid-template-columns] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        expanded ? 'grid-cols-[0px_minmax(0,1fr)] gap-0' : 'grid-cols-[168px_minmax(0,1fr)]'
      )}
    >
      <div
        className={cn(
          'flex min-w-0 flex-col overflow-hidden border-r border-white/[0.07] pr-3 transition-[opacity,transform,filter,border-color,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
          expanded ? 'pointer-events-none -translate-x-2 border-transparent pr-0 opacity-0 blur-[1px]' : 'translate-x-0 opacity-100 blur-0'
        )}
      >
        <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">ACARS Phase</div>
        <div className="mt-1.5 truncate font-mono text-[18px] leading-none text-[#FEFEFE]">{phaseLabel}</div>
        <div className="mt-2 font-mono text-[9px] uppercase tracking-[0.12em] text-[#8A8A8A]">{events.length} log entries</div>
        <div className="mt-auto grid gap-1.5">
          <button
            type="button"
            onClick={onCancelFlight}
            className="inline-flex h-7 items-center justify-center rounded-[5px] border border-rose-300/24 bg-rose-300/[0.075] font-mono text-[8px] uppercase tracking-[0.12em] text-rose-100/90 transition-colors hover:border-rose-300/40 hover:bg-rose-300/12"
          >
            Cancel Flight
          </button>
        </div>
      </div>
      <div className="group/log relative min-w-0 overflow-hidden py-0.5">
        <button
          type="button"
          onClick={onToggleExpanded}
          className={cn(
            'absolute right-1 top-0 z-10 inline-flex h-7 items-center justify-center gap-1.5 rounded-[5px] border border-white/[0.09] bg-black/55 px-2 font-mono text-[8px] uppercase tracking-[0.12em] text-[#d8dee8] shadow-[0_8px_18px_rgba(0,0,0,0.28)] backdrop-blur-md transition-[opacity,transform,background-color,border-color,color] duration-200 hover:border-cyan-200/22 hover:bg-cyan-200/[0.08] hover:text-cyan-100',
            expanded ? 'opacity-100' : 'translate-y-1 opacity-0 group-hover/log:translate-y-0 group-hover/log:opacity-100 focus-visible:translate-y-0 focus-visible:opacity-100'
          )}
        >
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          {expanded ? 'Collapse' : 'Expand'}
        </button>
        {displayEvents.length === 0 ? (
          <div className="flex h-full items-center rounded-[7px] border border-white/[0.06] bg-white/[0.025] px-3 font-mono text-[10px] text-[#858585]">
            Waiting for ACARS event stream...
          </div>
        ) : (
          <div
            className={cn(
              'h-full min-w-0 transition-[padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
              expanded ? 'overflow-y-auto pr-1 pt-8 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]' : 'grid content-center gap-1'
            )}
          >
            <div className={cn(expanded ? 'relative space-y-1.5 pl-4' : 'grid gap-1')}>
              {expanded ? <div className="absolute bottom-1 left-[4px] top-1 w-px bg-gradient-to-b from-white/0 via-white/[0.12] to-white/0" /> : null}
            {displayEvents.map((event) => {
              const tone = eventTone(event.kind);
              return (
                <div
                  key={eventKey(event)}
                  className={cn(
                    'relative grid min-w-0 items-center gap-2 rounded-[6px] border border-white/[0.045] bg-white/[0.022] px-2 py-1 transition-[background-color,border-color,padding] duration-300',
                    expanded ? 'grid-cols-[76px_116px_minmax(0,1fr)] items-start bg-black/24 px-3 py-2' : 'grid-cols-[68px_92px_minmax(0,1fr)]'
                  )}
                >
                  {expanded ? <span className={cn('absolute -left-[17px] top-3 h-2 w-2 rounded-full ring-4 ring-[#101010]', tone.dot)} /> : null}
                  <span className="font-mono text-[9px] text-[#7f8794]">{formatEventTime(event.timestamp)}</span>
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.08em] text-[#b8c0cc]">
                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', tone.dot)} />
                    <span className="truncate">{tone.label}</span>
                  </span>
                  <span className={cn('font-mono text-[10px] text-[#d8dee8]', expanded ? 'min-w-0 whitespace-pre-wrap break-words leading-4' : 'truncate')}>
                    {event.description}
                  </span>
                </div>
              );
            })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function HomeJourneyProgress({
  visible,
  departureIcao,
  arrivalIcao,
  progress,
  remainingDistanceNm,
  remainingSeconds,
  telemetry,
  dockShifted,
}: {
  visible: boolean;
  departureIcao: string;
  arrivalIcao: string;
  progress: number;
  remainingDistanceNm: number | null;
  remainingSeconds: number | null;
  telemetry: {
    flightLevel: string;
    groundSpeed: string;
    heading: string;
    verticalSpeed: string;
  };
  dockShifted: boolean;
}) {
  const safeProgress = Math.min(1, Math.max(0, progress));
  const markerLeft = `${3 + safeProgress * 94}%`;
  const progressLabel = `${Math.round(safeProgress * 100)}%`;
  return (
    <section
      className={cn(
        'pointer-events-none absolute bottom-[154px] right-5 z-[500] px-1.5 py-1 transition-[left,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        dockShifted ? 'left-[350px]' : 'left-5',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0'
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[9px] uppercase tracking-[0.2em] text-[#8b95a5] [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">Journey Progress</div>
          <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#e5e7eb] [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">
            <span>{departureIcao || '----'}</span>
            <span className="text-[#6f7784]">→</span>
            <span>{arrivalIcao || '----'}</span>
            <span className="rounded-full border border-cyan-300/16 bg-cyan-300/10 px-1.5 py-0.5 text-[9px] text-cyan-100/90">{progressLabel}</span>
          </div>
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-2 text-right [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">
          <div>
            <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f7784]">Remaining</div>
            <div className="mt-0.5 font-mono text-[12px] text-[#e5e7eb]">{remainingDistanceNm == null ? '--' : Math.max(0, Math.round(remainingDistanceNm)).toLocaleString('zh-CN')} nm</div>
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f7784]">ETE</div>
            <div className="mt-0.5 font-mono text-[12px] text-[#e5e7eb]">{formatDurationCompact(remainingSeconds)}</div>
          </div>
        </div>
      </div>

      <div className="relative mt-1.5 h-6">
          <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-white/[0.12]" />
          <div className="absolute left-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-cyan-300/55 via-teal-200/90 to-emerald-200/80 transition-[width] duration-500 ease-out" style={{ width: markerLeft }} />
          <div className="absolute left-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-cyan-200/45 bg-[#0f1418]" />
          <div className="absolute right-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-emerald-200/45 bg-[#0f1418]" />
          <div className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-100/40 bg-cyan-200/20 shadow-[0_0_18px_rgba(103,232,249,0.42)] transition-[left] duration-500 ease-out" style={{ left: markerLeft }}>
            <span className="absolute inset-1 rounded-full bg-cyan-100/90 shadow-[0_0_14px_rgba(207,250,254,0.75)]" />
            <span className="absolute inset-[-7px] animate-ping rounded-full border border-cyan-200/20" />
          </div>
          <div className="pointer-events-none absolute top-[0px] h-[22px] w-16 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(103,232,249,0.14),rgba(103,232,249,0)_66%)] blur-sm transition-[left] duration-500 ease-out" style={{ left: markerLeft }} />
      </div>

      <div className="mt-1.5 grid grid-cols-4 gap-2 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
        {[
          ['Level', telemetry.flightLevel],
          ['GS', telemetry.groundSpeed],
          ['HDG', telemetry.heading],
          ['VS', telemetry.verticalSpeed],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <div className="text-[8px] uppercase tracking-[0.18em] text-[#707b8b]">{label}</div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-[#dfe7f2]">{value}</div>
          </div>
        ))}
      </div>
    </section>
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
    <section className="pointer-events-auto rounded-[10px] bg-[rgba(16,16,16,0.78)] p-3 shadow-[0_14px_34px_rgba(0,0,0,0.46),inset_0_0_0_1px_rgba(255,255,255,0.13)] backdrop-blur-xl">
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
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  icon?: 'edit' | 'pax';
  disabled?: boolean;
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
        disabled={disabled}
        className="h-7 w-full min-w-0 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 pl-7 font-mono text-[10px] text-white outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors placeholder:text-[#665f64] hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus:border-[#FF8A84]/55 focus:bg-[#FF6363]/[0.08] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#8b95a4]"
      />
    </div>
  );
}

function HudTextarea({
  value,
  onChange,
  onBlur,
  placeholder,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur?: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);

  useLayoutEffect(() => {
    const selection = selectionRef.current;
    const node = textareaRef.current;
    if (!selection || !node || document.activeElement !== node) return;
    const max = node.value.length;
    node.setSelectionRange(Math.min(selection.start, max), Math.min(selection.end, max));
    selectionRef.current = null;
  }, [value]);

  return (
    <div className="group relative min-w-0">
      <Pencil className="pointer-events-none absolute left-2 top-2 h-3 w-3 text-[#FF9C96]/70 transition-colors group-focus-within:text-[#ffd0ca]" />
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => {
          selectionRef.current = {
            start: event.currentTarget.selectionStart,
            end: event.currentTarget.selectionEnd,
          };
          onChange(event.currentTarget.value);
        }}
        onBlur={(event) => onBlur?.(event.currentTarget.value)}
        placeholder={placeholder ?? '可稍后填写'}
        rows={3}
        disabled={disabled}
        className="min-h-[70px] w-full min-w-0 resize-y rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 py-2 pl-7 font-mono text-[10px] leading-4 text-white outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors placeholder:text-[#665f64] hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus:border-[#FF8A84]/55 focus:bg-[#FF6363]/[0.08] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#8b95a4]"
      />
    </div>
  );
}

function FlightLevelInput({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const digits = normalizeFlightLevelText(value).replace(/^FL/, '').replace(/\D/g, '');
  return (
    <div className="group grid h-7 min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/30 hover:bg-[#FF6363]/[0.065] focus-within:border-[#FF8A84]/55 focus-within:bg-[#FF6363]/[0.08]">
      <span className="flex h-full items-center border-r border-white/[0.07] px-2 text-[#FFB0AA]">FL</span>
      <input
        inputMode="numeric"
        value={digits}
        disabled={disabled}
        onChange={(event) => {
          const nextDigits = event.target.value.replace(/\D/g, '').slice(0, 3);
          onChange(nextDigits ? normalizeFlightLevelText(`FL${nextDigits}`) : 'FL');
        }}
        placeholder="350"
        className="h-full min-w-0 bg-transparent px-2 font-mono text-[10px] text-white outline-none placeholder:text-[#665f64] disabled:cursor-not-allowed disabled:text-[#8b95a4]"
      />
    </div>
  );
}

function AircraftSelectButton({
  value,
  onClick,
  disabled = false,
  requiredMissing = false,
  placeholder = '选择飞机',
}: {
  value: string;
  onClick: () => void;
  disabled?: boolean;
  requiredMissing?: boolean;
  placeholder?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'group grid h-7 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/34 hover:bg-[#FF6363]/[0.07] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025]',
        requiredMissing && !disabled && 'animate-pulse border-[#FF8A84]/55 bg-[#FF6363]/[0.085] shadow-[0_0_18px_rgba(255,99,99,0.22),inset_0_0_0_1px_rgba(255,255,255,0.04)]'
      )}
    >
      <Plane className="h-3 w-3 text-[#FF9C96]/75 transition-colors group-hover:text-[#ffd0ca]" />
      <span className={cn('truncate text-left', value ? 'text-white' : 'text-[#665f64]')}>{value || placeholder}</span>
      <Search className="h-3 w-3 text-[#7f8794]" />
    </button>
  );
}

function VccaFlightSelectButton({
  value,
  onClick,
  disabled = false,
  requiredMissing = false,
}: {
  value: string;
  onClick: () => void;
  disabled?: boolean;
  requiredMissing?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'group grid h-7 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[6px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2 font-mono text-[10px] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/34 hover:bg-[#FF6363]/[0.07] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025]',
        requiredMissing && !disabled && 'animate-pulse border-[#FF8A84]/55 bg-[#FF6363]/[0.085] shadow-[0_0_18px_rgba(255,99,99,0.22),inset_0_0_0_1px_rgba(255,255,255,0.04)]'
      )}
    >
      <Radio className="h-3 w-3 text-[#FF9C96]/75 transition-colors group-hover:text-[#ffd0ca]" />
      <span className={cn('truncate text-left', value ? 'text-white' : 'text-[#665f64]')}>{value || '选择航班号'}</span>
      <Search className="h-3 w-3 text-[#7f8794]" />
    </button>
  );
}

function ProcedureSelectButton({
  label,
  value,
  onClick,
  disabled = false,
}: {
  label: string;
  value: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="group grid h-9 w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border border-[#FF6363]/18 bg-[#FF6363]/[0.045] px-2.5 font-mono text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.025)] transition-colors hover:border-[#FF6363]/34 hover:bg-[#FF6363]/[0.07] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-white/[0.025]"
    >
      <MapPin className="h-3 w-3 text-[#FF9C96]/75 transition-colors group-hover:text-[#ffd0ca]" />
      <span className="min-w-0 text-left">
        <span className="block text-[8px] uppercase tracking-[0.13em] text-[#8b95a4]">{label}</span>
        <span className={cn('mt-0.5 block truncate text-[10px]', value ? 'text-white' : 'text-[#665f64]')}>{value || '选择程序'}</span>
      </span>
      <Search className="h-3 w-3 text-[#7f8794]" />
    </button>
  );
}

function VccaFlightSelectorOverlay({
  open,
  routes,
  selectedFlight,
  onSelectRoute,
  onClose,
}: {
  open: boolean;
  routes: RouteApiRecord[];
  selectedFlight: DispatchFlightOption | undefined;
  onSelectRoute: (route: RouteApiRecord) => void;
  onClose: () => void;
}) {
  const selectedOperator = normalizeOperatorCode(selectedFlight?.operator) || normalizeOperatorCode(selectedFlight?.callsign) || 'CCA';
  const operatorOptions = useMemo(() => Array.from(new Set(routes.map(routeOperatorCode))).sort(), [routes]);
  const [activeOperator, setActiveOperator] = useState(selectedOperator);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const nextOperator = operatorOptions.includes(selectedOperator) ? selectedOperator : operatorOptions[0] ?? selectedOperator;
    setActiveOperator(nextOperator);
    setQuery('');
  }, [open, operatorOptions, selectedOperator]);

  if (!open) return null;

  const visibleOperators = operatorOptions.length ? operatorOptions : [activeOperator];
  const normalizedQuery = query.trim().toUpperCase();
  const routeOptions = routes
    .filter((route) => routeOperatorCode(route) === activeOperator)
    .filter((route) => {
      if (!normalizedQuery) return true;
      return [routeCallsign(route), routeFlightNumber(route), route.departure_airport_code ?? '', route.arrival_airport_code ?? ''].some((item) =>
        item.toUpperCase().includes(normalizedQuery)
      );
    });
  const selectedKey = routeKey(routes.find((route) => routeCallsign(route) === selectedFlight?.callsign || routeFlightNumber(route) === selectedFlight?.flightNumber));

  return (
    <section className="pointer-events-auto absolute left-[326px] top-[132px] z-[1350] w-[420px] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
      <div className="border-b border-white/[0.07] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">vCCA Flight</div>
            <div className="mt-1 text-[13px] font-medium text-white">选择虚航航班号</div>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
            Close
          </button>
        </div>
      </div>
      <div className="grid min-h-[340px] grid-cols-[104px_minmax(0,1fr)]">
        <div className="border-r border-white/[0.07] bg-black/20 p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">Airline</div>
          <div className="space-y-1">
            {visibleOperators.map((operator) => {
              const count = routes.filter((route) => routeOperatorCode(route) === operator).length;
              return (
                <button
                  key={operator}
                  type="button"
                  onClick={() => setActiveOperator(operator)}
                  className={cn(
                    'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border px-2 py-2 text-left transition-colors',
                    operator === activeOperator ? 'border-[#FF6363]/34 bg-[#FF6363]/10 text-white' : 'border-white/[0.06] bg-white/[0.02] text-[#9aa3af] hover:border-[#FF6363]/22 hover:bg-[#FF6363]/[0.05]'
                  )}
                >
                  <span className="font-mono text-[10px]">{operator}</span>
                  <span className="font-mono text-[8px] text-[#69707d]">{count}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="min-w-0 p-3">
          <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
            <Search className="h-3 w-3 text-[#7f8794]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value.toUpperCase())}
              className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
              placeholder="搜索航班号 / 航线"
            />
          </label>
          <div className="mt-2.5 max-h-[280px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {routeOptions.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">当前虚航下没有匹配航班。</div> : null}
            {routeOptions.map((route) => {
              const callsign = routeCallsign(route);
              const commercialNumber = routeFlightNumber(route);
              const selected = selectedKey === routeKey(route);
              return (
                <button
                  key={routeKey(route)}
                  type="button"
                  onClick={() => {
                    onSelectRoute(route);
                    onClose();
                  }}
                  className={cn(
                    'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                    selected ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-[11px] text-white">{callsign}</span>
                    <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">
                      {commercialNumber !== callsign ? `${commercialNumber} · ` : ''}
                      {normalizeIcao(route.departure_airport_code)} → {normalizeIcao(route.arrival_airport_code)}
                    </span>
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">Select</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

function ProcedureSelectorOverlay({
  open,
  side,
  catalog,
  routeText,
  departureIcao,
  arrivalIcao,
  runway,
  procedure,
  approach,
  onPatch,
  onClose,
}: {
  open: boolean;
  side: 'departure' | 'arrival';
  catalog: ProcedureCatalogState;
  routeText: string;
  departureIcao: string;
  arrivalIcao: string;
  runway: string;
  procedure: DispatchProcedureSelection | null;
  approach?: DispatchProcedureSelection | null;
  onPatch: (patch: Partial<DispatchedFlight>) => void;
  onClose: () => void;
}) {
  const procedures = side === 'departure' ? catalog.sids : catalog.stars;
  const procedureRole = side === 'departure' ? 'sid' : 'star';
  const activeProcedure = procedures.find((item) => item.name === procedure?.name) ?? procedures[0] ?? null;
  const transitionOptions = activeProcedure
    ? activeProcedure.variants.map((variant) => ({
        key: `${activeProcedure.name}::${variant.variantKey}`,
        label: variant.transitionName ?? variant.variantKey,
        selection: procedureSelectionFromVariant(activeProcedure, variant),
      }))
    : [];
  const selectedTransitionKey = procedure?.name ? `${procedure.name}::${procedure.variantKey ?? ''}` : '';
  const normalizedArrivalRunway = normalizeRunwayText(runway);
  const approachOptions = catalog.approaches
    .filter((item) => {
      if (!normalizedArrivalRunway) return true;
      return item.variants.some((variant) => normalizeRunwayText(variant.runwayIdent) === normalizedArrivalRunway);
    })
    .map((item) => ({
      key: item.name,
      label: item.name,
      selection: procedureSelectionFromProcedure(item, runway),
      variants: item.variants.filter((variant) => !normalizedArrivalRunway || normalizeRunwayText(variant.runwayIdent) === normalizedArrivalRunway),
    }));
  const selectedApproachKey = approach?.name ? approach.name : '';

  if (!open) return null;

  const applyProcedure = (nextProcedure: NavdataProcedureSummary | null) => {
    if (!nextProcedure) {
      onPatch(side === 'departure' ? { departureSid: null } : { arrivalStar: null });
      return;
    }
    const recommended = findRecommendedProcedure([nextProcedure], routeText, procedureRole, departureIcao, arrivalIcao);
    const selection = procedureSelectionFromVariant(nextProcedure, recommended?.variant ?? nextProcedure.variants[0] ?? null);
    onPatch(
      side === 'departure'
        ? { departureSid: selection, departureRunway: selection.runwayIdent ?? runway }
        : { arrivalStar: selection, arrivalRunway: selection.runwayIdent ?? runway }
    );
  };

  const applyTransition = (selection: DispatchProcedureSelection | null) => {
    onPatch(
      side === 'departure'
        ? { departureSid: selection, departureRunway: selection?.runwayIdent ?? runway }
        : { arrivalStar: selection, arrivalRunway: selection?.runwayIdent ?? runway }
    );
  };

  const applyRunway = (ident: string) => {
    if (side === 'departure') {
      onPatch({ departureRunway: ident });
      return;
    }
    const recommendedApproach = findRecommendedApproach(catalog.approaches, ident);
    onPatch({
      arrivalRunway: ident,
      arrivalApproach: recommendedApproach ? procedureSelectionFromProcedure(recommendedApproach, ident) : null,
    });
  };

  return (
    <section className="pointer-events-auto absolute left-[326px] top-[132px] z-[1350] w-[560px] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
      <div className="border-b border-white/[0.07] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">{side === 'departure' ? 'Departure Procedure' : 'Arrival Procedure'}</div>
            <div className="mt-1 text-[13px] font-medium text-white">{side === 'departure' ? '选择离场跑道与 SID' : '选择进场跑道、STAR 与进近'}</div>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
            Close
          </button>
        </div>
      </div>

      <div className={cn('grid min-h-[360px]', side === 'departure' ? 'grid-cols-[108px_minmax(0,1fr)_150px]' : 'grid-cols-[96px_minmax(0,1fr)_132px_132px]')}>
        <div className="border-r border-white/[0.07] bg-black/20 p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">Runway</div>
          <div className="max-h-[314px] space-y-1 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {catalog.loading ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">Loading...</div> : null}
            {!catalog.loading && catalog.runways.length === 0 ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">No runway</div> : null}
            {catalog.runways.map((item) => (
              <button
                key={item.ident}
                type="button"
                onClick={() => applyRunway(item.ident)}
                className={cn(
                  'grid w-full grid-cols-[minmax(0,1fr)] rounded-[7px] border px-2 py-2 text-left transition-colors',
                  runway === item.ident ? 'border-[#FF6363]/34 bg-[#FF6363]/10 text-white' : 'border-white/[0.06] bg-white/[0.02] text-[#9aa3af] hover:border-[#FF6363]/22 hover:bg-[#FF6363]/[0.05]'
                )}
              >
                <span className="font-mono text-[10px]">{item.ident}</span>
                <span className="mt-0.5 font-mono text-[8px] text-[#69707d]">{item.heading != null ? `${Math.round(item.heading)}°` : '--'}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 border-r border-white/[0.07] p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">{side === 'departure' ? 'SID' : 'STAR'}</div>
          <div className="max-h-[314px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {catalog.loading ? <div className="py-10 text-center text-[11px] text-[#7f8794]">Loading procedures...</div> : null}
            {!catalog.loading && procedures.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">No procedure</div> : null}
            {procedures.map((item) => {
              const recommended = findRecommendedProcedure([item], routeText, procedureRole, departureIcao, arrivalIcao);
              return (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => applyProcedure(item)}
                  className={cn(
                    'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                    procedure?.name === item.name ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-[11px] text-white">{item.name}</span>
                    <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">
                      {recommended?.variant.transitionName ? `via ${recommended.variant.transitionName}` : `${item.variants.length} variants`}
                    </span>
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">{recommended ? 'Rec' : 'Select'}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0 border-r border-white/[0.07] p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">Transition</div>
          <div className="max-h-[314px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {!activeProcedure ? <div className="py-10 text-center text-[11px] text-[#7f8794]">Select procedure</div> : null}
            {transitionOptions.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => applyTransition(option.selection)}
                className={cn(
                  'grid w-full min-w-0 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                  selectedTransitionKey === option.key ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                )}
              >
                <span className="truncate font-mono text-[10px] text-white">{option.label}</span>
                <span className="mt-0.5 truncate text-[8px] text-[#7f8794]">{option.selection.runwayIdent ? `RWY ${option.selection.runwayIdent}` : 'Common'}</span>
              </button>
            ))}
          </div>
        </div>

        {side === 'arrival' ? (
          <div className="min-w-0 p-2">
            <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">Approach</div>
            <div className="max-h-[314px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
              {!runway ? <div className="py-10 text-center text-[11px] text-[#7f8794]">Select runway first</div> : null}
              {runway && !catalog.loading && approachOptions.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">No approach</div> : null}
              {runway
                ? approachOptions.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => onPatch({ arrivalApproach: option.selection })}
                      className={cn(
                        'grid w-full min-w-0 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                        selectedApproachKey === option.key ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                      )}
                    >
                      <span className="truncate font-mono text-[10px] text-white">{option.selection.name}</span>
                      <span className="mt-0.5 truncate text-[8px] text-[#7f8794]">
                        {option.selection.runwayIdent ? `RWY ${option.selection.runwayIdent}` : 'Procedure'} · {option.variants.length || 1} variants
                      </span>
                    </button>
                  ))
                : null}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function WeatherHudBlock({ label, icao, metar }: { label: string; icao: string; metar: AirportMetarStatus }) {
  const highlights = extractMetarHighlights(metar.raw);
  const updatedLabel = metar.loading && metar.updatedAt == null ? 'Updating...' : formatMetarUpdatedAt(metar.updatedAt);
  return (
    <div className="rounded-[9px] border border-white/[0.09] bg-black/35 px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{label}</span>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[8px] uppercase tracking-[0.12em] text-[#697383]">{updatedLabel}</span>
          <span className="font-mono text-[10px] text-[#e5e7eb]">{icao}</span>
        </span>
      </div>
      <div className="mb-2 rounded-[7px] bg-white/[0.03] px-2 py-1.5 font-mono text-[9px] leading-4 text-[#b9c4d3]">
        {metar.loading && !metar.raw ? 'METAR LOADING' : metar.raw ?? metar.error ?? 'METAR PENDING'}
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
  mode = 'personal',
  selectedAircraftId,
  selectedAircraftType,
  selectedRegistration,
  vccaRouteIdentifier,
  vccaOperatorCode,
  vccaCallsign,
  onSelect,
  onSelectVcca,
  onClose,
}: {
  open: boolean;
  mode?: 'personal' | 'vcca';
  selectedAircraftId?: number;
  selectedAircraftType?: string;
  selectedRegistration: string;
  vccaRouteIdentifier?: string | null;
  vccaOperatorCode?: string | null;
  vccaCallsign?: string | null;
  onSelect: (aircraft: AccountAircraftItem) => void;
  onSelectVcca?: (aircraft: AirlineAircraftItem) => void;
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
  const [vccaFleetTypes, setVccaFleetTypes] = useState<VccaFleetTypeOption[]>([]);
  const [vccaFleetTypesLoading, setVccaFleetTypesLoading] = useState(false);
  const [selectedVccaType, setSelectedVccaType] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const vccaRouteKey = vccaRouteIdentifier?.trim() ?? '';
  const vccaOperatorKey = normalizeOperatorCode(vccaOperatorCode) || normalizeOperatorCode(vccaCallsign);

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
    if (!open || mode !== 'personal') return;
    void loadAccountAircraft('');
  }, [loadAccountAircraft, mode, open]);

  useEffect(() => {
    if (!open || mode !== 'personal') return;
    const timeout = window.setTimeout(() => void loadAccountAircraft(query), 220);
    return () => window.clearTimeout(timeout);
  }, [loadAccountAircraft, mode, open, query]);

  useEffect(() => {
    if (!open || (mode === 'personal' && !createOpen)) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setAirlineLoading(true);
      setAirlineError(null);
      try {
        const q = importQuery.trim().toUpperCase();
        const selectedType = selectedVccaType?.trim().toUpperCase() || '';
        if (mode === 'vcca' && selectedType && vccaRouteKey) {
          const params = new URLSearchParams({ typeCode: selectedType, limit: '200' });
          if (vccaOperatorKey) params.set('operatorCode', vccaOperatorKey);
          if (q) params.set('q', q);
          const payload = await apiRequest<AirlineAircraftApiResponse>(
            `/api/routes/${encodeURIComponent(vccaRouteKey)}/aircraft-options?${params.toString()}`,
            {
              method: 'GET',
              signal: controller.signal,
            }
          );
          terminalDebugLog('home-v2:vcca-aircraft-options', {
            route: vccaRouteKey,
            operatorCode: vccaOperatorKey,
            typeCode: selectedType,
            query: q || null,
            count: payload.count ?? payload.data?.length ?? 0,
            debug: (payload as Record<string, unknown>).debug ?? null,
          });
          setAirlineAircraft(normalizeAirlineAircraftPayload(payload));
        } else if (mode === 'vcca') {
          setAirlineAircraft([]);
        } else {
          const params = new URLSearchParams({ limit: '50' });
          if (q) params.set('q', q);
          const payload = await apiRequest<AirlineAircraftApiResponse>(`/api/aircraft?${params.toString()}`, {
            method: 'GET',
            signal: controller.signal,
          });
          setAirlineAircraft(normalizeAirlineAircraftPayload(payload));
        }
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
  }, [createOpen, importQuery, mode, open, selectedVccaType, vccaOperatorKey, vccaRouteKey]);

  useEffect(() => {
    if (!open || mode !== 'vcca') return;
    const identifier = vccaRouteKey;
    if (!identifier) {
      setVccaFleetTypes([]);
      setSelectedVccaType(null);
      setAirlineAircraft([]);
      return;
    }
    const controller = new AbortController();
    const run = async () => {
      setVccaFleetTypesLoading(true);
      setAirlineError(null);
      try {
        const params = new URLSearchParams();
        if (vccaOperatorKey) params.set('operatorCode', vccaOperatorKey);
        const suffix = params.toString() ? `?${params.toString()}` : '';
        const payload = await apiRequest<RouteFleetTypesApiResponse>(`/api/routes/${encodeURIComponent(identifier)}/fleet-types${suffix}`, {
          method: 'GET',
          signal: controller.signal,
        });
          terminalDebugLog('home-v2:vcca-fleet-types', {
            route: identifier,
            operatorCode: vccaOperatorKey || null,
            count: payload.count ?? payload.data?.length ?? 0,
          debug: (payload as Record<string, unknown>).debug ?? null,
        });
        const nextTypes = normalizeRouteFleetTypePayload(payload);
        setVccaFleetTypes(nextTypes);
        setSelectedVccaType((current) => (current && nextTypes.some((type) => type.typeCode === current) ? current : nextTypes[0]?.typeCode ?? null));
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setVccaFleetTypes([]);
        setSelectedVccaType(null);
        setAirlineError(error instanceof Error ? error.message : '机型列表加载失败');
      } finally {
        setVccaFleetTypesLoading(false);
      }
    };
    void run();
    return () => controller.abort();
  }, [mode, open, vccaOperatorKey, vccaRouteKey]);

  const resetCreateFlow = useCallback(() => {
    setCreateOpen(false);
    setManualRegistration('');
    setManualType('');
    setManualError(null);
    setImportQuery('');
    setImportError(null);
    setAirlineError(null);
    setImportingId(null);
    setSelectedVccaType(null);
    setAirlineAircraft([]);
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

  if (mode === 'vcca') {
    return (
      <section className="pointer-events-auto absolute left-[326px] top-[132px] z-[1350] w-[430px] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
        <div className="border-b border-white/[0.07] px-3.5 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">vCCA Fleet</div>
              <div className="mt-1 text-[13px] font-medium text-white">选择机型与执飞飞机</div>
            </div>
            <button type="button" onClick={closeSelector} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
              Close
            </button>
          </div>
        </div>
        <div className="grid min-h-[382px] grid-cols-[132px_minmax(0,1fr)]">
          <div className="border-r border-white/[0.07] bg-black/20 p-2">
            <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">Aircraft Type</div>
            <div className="max-h-[330px] space-y-1 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
              {vccaFleetTypesLoading ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">Loading...</div> : null}
              {!vccaFleetTypesLoading && vccaFleetTypes.length === 0 ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">无可用机型</div> : null}
              {!vccaFleetTypesLoading
                ? vccaFleetTypes.map((type) => (
                    <button
                      key={type.typeCode}
                      type="button"
                      onClick={() => {
                        setSelectedVccaType(type.typeCode);
                        setImportQuery('');
                      }}
                      className={cn(
                        'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border px-2 py-2 text-left transition-colors',
                        selectedVccaType === type.typeCode ? 'border-[#FF6363]/34 bg-[#FF6363]/10 text-white' : 'border-white/[0.06] bg-white/[0.02] text-[#9aa3af] hover:border-[#FF6363]/22 hover:bg-[#FF6363]/[0.05]'
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[10px]">{type.typeCode}</span>
                        <span className="mt-0.5 block truncate text-[8px] text-[#69707d]">{type.fleetName ?? 'vCCA fleet'}</span>
                      </span>
                      <span className="font-mono text-[8px] text-[#69707d]">{type.sourceFleetIds.length}</span>
                    </button>
                  ))
                : null}
            </div>
          </div>
          <div className="min-w-0 p-3">
            <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
              <Search className="h-3 w-3 text-[#7f8794]" />
              <input
                value={importQuery}
                onChange={(event) => setImportQuery(event.target.value.toUpperCase())}
                className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
                placeholder={selectedVccaType ? `搜索 ${selectedVccaType} 注册号 / SELCAL` : '先选择机型'}
                disabled={!selectedVccaType}
              />
            </label>
            <div className="mt-2 rounded-[7px] border border-[#FF6363]/12 bg-[#FF6363]/[0.035] px-2.5 py-2 text-[9px] leading-3 text-[#aab3c2]">
              先选机型，再加载该机型下的可用飞机。选择后不会导入到个人资产库。
            </div>
            <div className="mt-2.5 max-h-[286px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
              {airlineLoading ? <div className="py-10 text-center text-[11px] text-[#7f8794]">正在加载 {selectedVccaType ?? ''} 飞机...</div> : null}
              {!airlineLoading && airlineError ? <div className="py-6 text-center text-[11px] text-rose-200/80">{airlineError}</div> : null}
              {!airlineLoading && !airlineError && !selectedVccaType ? <div className="py-10 text-center text-[11px] text-[#7f8794]">请选择一个机型。</div> : null}
              {!airlineLoading && !airlineError && selectedVccaType && airlineAircraft.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">该机型下没有可用飞机。</div> : null}
              {!airlineLoading && !airlineError
                ? airlineAircraft.map((aircraft) => (
                    <button
                      key={`${aircraft.id}-${aircraft.registration}`}
                      type="button"
                      disabled={!aircraft.fleetTypeCode}
                      onClick={() => {
                        onSelectVcca?.(aircraft);
                        closeSelector();
                      }}
                      className={cn(
                        'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed',
                        selectedRegistration === aircraft.registration || selectedAircraftType === aircraft.fleetTypeCode
                          ? 'border-[#FF6363]/34 bg-[#FF6363]/10'
                          : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[11px] text-white">{aircraft.registration}</span>
                        <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">{aircraft.fleetTypeCode ?? 'TYPE --'} · {aircraft.name}</span>
                      </span>
                      <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">Select</span>
                    </button>
                  ))
                : null}
            </div>
          </div>
        </div>
      </section>
    );
  }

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
  departureProcedures,
  arrivalProcedures,
  locked,
  missingRequiredFields,
  simbriefImporting,
  onImportSimbrief,
  onUpdateDispatch,
  onRouteCommit,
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
  departureProcedures: ProcedureCatalogState;
  arrivalProcedures: ProcedureCatalogState;
  locked: boolean;
  missingRequiredFields: string[];
  simbriefImporting: boolean;
  onImportSimbrief: () => void;
  onUpdateDispatch: (patch: Partial<DispatchedFlight>) => void;
  onRouteCommit: (routeText?: string, patch?: Partial<DispatchedFlight>) => void;
  onCollapse: () => void;
  onExpand: () => void;
}) {
  const [aircraftPickerOpen, setAircraftPickerOpen] = useState(false);
  const [flightPickerOpen, setFlightPickerOpen] = useState(false);
  const [departureProcedurePickerOpen, setDepartureProcedurePickerOpen] = useState(false);
  const [arrivalProcedurePickerOpen, setArrivalProcedurePickerOpen] = useState(false);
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
  const departureRunway = dispatch?.departureRunway ?? '';
  const arrivalRunway = dispatch?.arrivalRunway ?? '';
  const departureSid = dispatch?.departureSid ?? null;
  const arrivalStar = dispatch?.arrivalStar ?? null;
  const arrivalApproach = dispatch?.arrivalApproach ?? null;
  const isVccaDispatch = dispatch?.localDispatchSource === 'vcca';
  const hasSelectedFlightNumber = Boolean((selectedFlight?.callsign || selectedFlight?.flightNumber || '').trim());
  const aircraftSelectionEnabled = !isVccaDispatch || hasSelectedFlightNumber;
  const missingFlightNumber = missingRequiredFields.includes('航班号');
  const missingAircraft = missingRequiredFields.includes('机型') || missingRequiredFields.includes('飞机');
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
  const handleSelectVccaRoute = (route: RouteApiRecord) => {
    if (!dispatch || !selectedFlight) return;
    const operator = routeOperatorCode(route);
    const callsign = routeCallsign(route);
    const fleetSourceIds = normalizeRouteFleetIds(route);
    const costIndex = routeCostIndex(route);
    const flightLevel = routeFlightLevel(route);
    const nextRouteText = routeRoutingText(route) || dispatch.route;
    const patch: Partial<DispatchedFlight> = {
      vccaRouteId: routeKey(route),
      vccaFleetSourceIds: fleetSourceIds,
      routeId: toNullableNumber(route.id),
      selectedFlight: {
        ...selectedFlight,
        id: routeKey(route),
        flightNumber: callsign,
        operator,
        callsign,
        fleetSourceIds,
      },
      operators: [operator],
      estimatedTime: route.flight_length || dispatch.estimatedTime,
      distanceNm: route.flight_distance_nm ?? dispatch.distanceNm,
      costIndex: costIndex ?? dispatch.costIndex,
      flightLevel: flightLevel || dispatch.flightLevel,
      route: nextRouteText,
      localPlannedDepartureTime: routeScheduleTime(route.departure_time) || dispatch.localPlannedDepartureTime,
      localPlannedArrivalTime: routeScheduleTime(route.arrival_time) || dispatch.localPlannedArrivalTime,
      selectedAircraftType: fleetSourceIds.length ? 'TBD' : dispatch.selectedAircraftType,
      selectedRegistration: fleetSourceIds.length ? '--' : dispatch.selectedRegistration,
      accountAircraftId: fleetSourceIds.length ? undefined : dispatch.accountAircraftId,
      aircraftId: fleetSourceIds.length ? null : dispatch.aircraftId,
      fleetId: fleetSourceIds.length ? null : dispatch.fleetId,
    };
    onUpdateDispatch(patch);
    onRouteCommit(nextRouteText, patch);
  };

  const applyDispatchPatch = (patch: Partial<DispatchedFlight>) => {
    onUpdateDispatch(patch);
    onRouteCommit(undefined, patch);
  };
  const departureProcedureLabel = procedureBundleLabel({
    side: 'departure',
    runway: departureRunway,
    procedure: departureSid,
  });
  const arrivalProcedureLabel = procedureBundleLabel({
    side: 'arrival',
    runway: arrivalRunway,
    procedure: arrivalStar,
    approach: arrivalApproach,
  });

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
                  <div className="rounded-[9px] border border-white/[0.09] bg-black/35 px-2.5 py-2.5">
                    <div className="mb-2 rounded-[7px] border border-[#FF6363]/14 bg-[#FF6363]/[0.035] px-2 py-1.5 text-[9px] leading-3 text-[#aab3c2]">
                      带铅笔的字段可随时补填，不影响开始执飞。
                    </div>
                    <div className="grid gap-2">
                      <label className="grid gap-1">
                        {isVccaDispatch && selectedFlight && routeAvailability.routes.length > 0 ? <SelectableFieldLabel>Flight Number</SelectableFieldLabel> : <EditableFieldLabel>Flight Number</EditableFieldLabel>}
                        {isVccaDispatch && selectedFlight && routeAvailability.routes.length > 0 ? (
                          <VccaFlightSelectButton
                            value={selectedFlight.callsign || selectedFlight.flightNumber}
                            disabled={locked}
                            requiredMissing={missingFlightNumber}
                            onClick={() => {
                              if (locked) return;
                              setAircraftPickerOpen(false);
                              setDepartureProcedurePickerOpen(false);
                              setArrivalProcedurePickerOpen(false);
                              setFlightPickerOpen(true);
                            }}
                          />
                        ) : (
                          <HudInput
                            value={flightNumber}
                            placeholder="QUICK"
                            disabled={locked}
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
                        )}
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="grid gap-1">
                          <EditableFieldLabel>STD</EditableFieldLabel>
                          <HudInput value={plannedDeparture} type="time" disabled={false} onChange={(value) => onUpdateDispatch({ localPlannedDepartureTime: value })} />
                        </label>
                        <label className="grid gap-1">
                          <EditableFieldLabel>STA</EditableFieldLabel>
                          <HudInput value={plannedArrival} type="time" disabled={false} onChange={(value) => onUpdateDispatch({ localPlannedArrivalTime: value })} />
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
                  <div className="rounded-[9px] border border-white/[0.09] bg-black/35 px-2.5 py-2.5">
                    <div className="grid gap-2">
                      <label className="grid gap-1">
                        <SelectableFieldLabel>Aircraft</SelectableFieldLabel>
                        <AircraftSelectButton
                          value={aircraftSelection}
                          disabled={locked || !aircraftSelectionEnabled}
                          requiredMissing={missingAircraft && aircraftSelectionEnabled}
                          placeholder={aircraftSelectionEnabled ? '选择飞机' : '先选择航班号'}
                          onClick={() => {
                            if (locked || !aircraftSelectionEnabled) return;
                            setFlightPickerOpen(false);
                            setDepartureProcedurePickerOpen(false);
                            setArrivalProcedurePickerOpen(false);
                            setAircraftPickerOpen(true);
                          }}
                        />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>Route</EditableFieldLabel>
                        <HudTextarea
                          value={routeText}
                          disabled={false}
                          placeholder={`${dep} DCT ${arr}`}
                          onChange={(value) => onUpdateDispatch({ route: value.toUpperCase() })}
                          onBlur={(value) => onRouteCommit(value)}
                        />
                      </label>
                      <div className="grid gap-2">
                        <label className="grid gap-1">
                          <SelectableFieldLabel>Departure Procedure</SelectableFieldLabel>
                          <ProcedureSelectButton
                            label="DEP RWY / SID / TRANS"
                            value={departureProcedureLabel}
                            disabled={false}
                            onClick={() => {
                              setAircraftPickerOpen(false);
                              setFlightPickerOpen(false);
                              setArrivalProcedurePickerOpen(false);
                              setDepartureProcedurePickerOpen(true);
                            }}
                          />
                        </label>
                        <label className="grid gap-1">
                          <SelectableFieldLabel>Arrival Procedure</SelectableFieldLabel>
                          <ProcedureSelectButton
                            label="ARR RWY / STAR / APP"
                            value={arrivalProcedureLabel}
                            disabled={false}
                            onClick={() => {
                              setAircraftPickerOpen(false);
                              setFlightPickerOpen(false);
                              setDepartureProcedurePickerOpen(false);
                              setArrivalProcedurePickerOpen(true);
                            }}
                          />
                        </label>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <label className="grid gap-1">
                        <EditableFieldLabel>Cruise</EditableFieldLabel>
                        <FlightLevelInput value={cruiseLevel} disabled={false} onChange={(value) => onUpdateDispatch({ flightLevel: value })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>Cost Index</EditableFieldLabel>
                        <HudInput value={costIndex} disabled={false} onChange={(value) => onUpdateDispatch({ costIndex: Number(value) || 0 })} />
                      </label>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <label className="grid gap-1">
                        <EditableFieldLabel>PAX</EditableFieldLabel>
                        <HudInput value={passengerCount} icon="pax" disabled={false} onChange={(value) => onUpdateDispatch({ passengerCount: Number(value) || 0 })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>ZFW KG</EditableFieldLabel>
                        <HudInput value={zfwKg} disabled={false} onChange={(value) => onUpdateDispatch({ localZfwKg: Number(value) || 0 })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>FUEL KG</EditableFieldLabel>
                        <HudInput value={fuelKg} disabled={false} onChange={(value) => onUpdateDispatch({ localFuelKg: Number(value) || 0 })} />
                      </label>
                      <label className="grid gap-1">
                        <EditableFieldLabel>TOW KG</EditableFieldLabel>
                        <HudInput value={takeoffWeightKg} disabled={false} onChange={(value) => onUpdateDispatch({ localTakeoffWeightKg: Number(value) || 0 })} />
                      </label>
                    </div>
                  </div>
                </HomeMapDataPanel>

                <HomeMapDataPanel title="Weather">
                  <div className="space-y-2">
                    <WeatherHudBlock label="Departure" icao={dep} metar={departureMetar} />
                    <WeatherHudBlock label="Arrival" icao={arr} metar={arrivalMetar} />
                    <div className="flex items-center justify-between rounded-[8px] border border-white/[0.09] bg-black/35 px-2.5 py-1.5 text-[10px]">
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
          open={aircraftPickerOpen && !collapsed && !locked && aircraftSelectionEnabled}
          mode={isVccaDispatch ? 'vcca' : 'personal'}
          selectedAircraftId={dispatch?.accountAircraftId}
          selectedAircraftType={aircraftType}
          selectedRegistration={registration}
          vccaRouteIdentifier={dispatch?.vccaRouteId ?? dispatch?.selectedFlight.id ?? null}
          vccaOperatorCode={dispatch?.selectedFlight.operator ?? null}
          vccaCallsign={dispatch?.selectedFlight.callsign ?? dispatch?.selectedFlight.flightNumber ?? null}
          onSelect={(aircraft) => {
            onUpdateDispatch({
              accountAircraftId: aircraft.id,
              selectedAircraftType: aircraft.aircraftTypeIcao,
              selectedRegistration: aircraft.registration,
            });
          }}
          onSelectVcca={(aircraft) => {
            onUpdateDispatch({
              accountAircraftId: undefined,
              aircraftId: toNullableNumber(aircraft.sourceAircraftId ?? aircraft.id),
              fleetId: aircraft.sourceFleetId,
              selectedAircraftType: aircraft.fleetTypeCode ?? aircraftType,
              selectedRegistration: aircraft.registration,
            });
          }}
          onClose={() => setAircraftPickerOpen(false)}
        />
        <VccaFlightSelectorOverlay
          open={flightPickerOpen && !collapsed && isVccaDispatch && !locked}
          routes={routeAvailability.routes}
          selectedFlight={selectedFlight}
          onSelectRoute={handleSelectVccaRoute}
          onClose={() => setFlightPickerOpen(false)}
        />
        <ProcedureSelectorOverlay
          open={departureProcedurePickerOpen && !collapsed}
          side="departure"
          catalog={departureProcedures}
          routeText={routeText}
          departureIcao={dep}
          arrivalIcao={arr}
          runway={departureRunway}
          procedure={departureSid}
          onPatch={applyDispatchPatch}
          onClose={() => setDepartureProcedurePickerOpen(false)}
        />
        <ProcedureSelectorOverlay
          open={arrivalProcedurePickerOpen && !collapsed}
          side="arrival"
          catalog={arrivalProcedures}
          routeText={routeText}
          departureIcao={dep}
          arrivalIcao={arr}
          runway={arrivalRunway}
          procedure={arrivalStar}
          approach={arrivalApproach}
          onPatch={applyDispatchPatch}
          onClose={() => setArrivalProcedurePickerOpen(false)}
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
  activeDistance,
  acarsEvents,
  acarsPhase,
  statusText,
  shouldUseWaitingText,
  confirmingDelete,
  routeAvailability,
  quickDispatchHudOpen,
  quickDispatchHudCollapsed,
  acarsLogExpanded,
  onOpenAirportSearch,
  onClearAirport,
  onPrimaryAction,
  onSecondaryAction,
  onVccaDispatch,
  onCancelFlight,
  onToggleAcarsLog,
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
  activeDistance: string;
  acarsEvents: FlightEvent[];
  acarsPhase: string;
  statusText: string;
  shouldUseWaitingText: boolean;
  confirmingDelete: boolean;
  routeAvailability: RouteAvailability;
  quickDispatchHudOpen: boolean;
  quickDispatchHudCollapsed: boolean;
  acarsLogExpanded: boolean;
  onOpenAirportSearch: (role: AirportPickerRole) => void;
  onClearAirport: (role: AirportPickerRole) => void;
  onPrimaryAction: () => void;
  onSecondaryAction: () => void;
  onVccaDispatch: () => void;
  onCancelFlight: () => void;
  onToggleAcarsLog: () => void;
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
          : 'Flight Standby';
  const primaryLabel = mode === 'preflight' ? 'Review Dispatch' : mode === 'route-draft' ? 'Continue Dispatch' : 'Create Dispatch';
  const secondaryLabel = mode === 'preflight' ? 'Full Edit' : 'Full Dispatch';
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
        'absolute bottom-5 right-5 z-[500] overflow-hidden rounded-[8px] border border-[#2A2B2B]/90 px-4 py-3.5 shadow-[0_18px_54px_rgba(0,0,0,0.38)] backdrop-blur-md transition-[left,height,background-color,border-color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
        quickDispatchHudOpen && !quickDispatchHudCollapsed ? 'left-[350px]' : 'left-5',
        mode === 'active-flight' && acarsLogExpanded ? 'h-[min(560px,calc(100vh-128px))]' : 'h-[120px]',
        mode === 'active-flight'
          ? 'bg-[radial-gradient(circle_at_72%_18%,rgba(255,99,99,0.13),transparent_30%),linear-gradient(135deg,rgba(17,17,17,0.82),rgba(10,10,10,0.72))]'
          : mode === 'preflight'
            ? 'bg-[linear-gradient(135deg,rgba(255,99,99,0.08),rgba(10,10,10,0.72))]'
            : 'bg-[linear-gradient(135deg,rgba(18,18,18,0.8),rgba(10,10,10,0.68))]'
      )}
    >
      <div
        className={cn(
          'grid h-full min-w-0 items-stretch gap-4',
          mode === 'active-flight' && acarsLogExpanded
            ? 'grid-cols-[0px_minmax(0,1fr)] gap-0'
            : mode === 'active-flight'
              ? 'grid-cols-[248px_minmax(0,1fr)]'
              : 'grid-cols-[minmax(248px,0.48fr)_minmax(420px,1.5fr)_auto]'
        )}
      >
        <div
          className={cn(
            'grid min-w-0 grid-rows-[auto_auto] content-center gap-2.5 overflow-hidden border-r border-white/[0.07] pr-4 transition-[opacity,transform,filter,border-color,padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
            mode === 'active-flight' && acarsLogExpanded
              ? 'pointer-events-none -translate-x-2 border-transparent pr-0 opacity-0 blur-[1px]'
              : 'translate-x-0 opacity-100 blur-0'
          )}
        >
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
            <AcarsDockLog
              events={acarsEvents}
              phase={acarsPhase}
              onCancelFlight={onCancelFlight}
              expanded={acarsLogExpanded}
              onToggleExpanded={onToggleAcarsLog}
            />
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

        {mode !== 'active-flight' ? (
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
        ) : null}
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
  const memberships = useAuthStore((state) => state.memberships);
  const simbriefUsername = usePreferencesStore((state) => state.simbriefUsername);
  const dispatch = useDispatchStore((state) => state.dispatchedFlight);
  const acarsActivated = useDispatchStore((state) => state.acarsActivated);
  const setDispatch = useDispatchStore((state) => state.setDispatch);
  const clearDispatch = useDispatchStore((state) => state.clearDispatch);
  const setCurrentAirportIcao = useDispatchStore((state) => state.setCurrentAirportIcao);
  const activateAcars = useDispatchStore((state) => state.activateAcars);
  const resetAcars = useDispatchStore((state) => state.resetAcars);
  const simconnectStatus = useSimConnectStore((state) => state.status);
  const aircraftData = useSimConnectStore((state) => state.aircraftData);
  const isTracking = useFlightStore((state) => state.isTracking);
  const startFlight = useFlightStore((state) => state.startFlight);
  const stopFlight = useFlightStore((state) => state.stopFlight);
  const clearSession = useFlightStore((state) => state.clearSession);
  const refreshStatus = useFlightStore((state) => state.refreshStatus);
  const events = useFlightStore((state) => state.events);
  const flightData = useFlightStore((state) => state.flightData);
  const initialSummaryState = readAcarsSummaryState(flightData?.id);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingFlightCancel, setConfirmingFlightCancel] = useState(false);
  const [departure, setDeparture] = useState('');
  const [arrival, setArrival] = useState('');
  const [departureAirport, setDepartureAirport] = useState<SelectedAirport | null>(null);
  const [arrivalAirport, setArrivalAirport] = useState<SelectedAirport | null>(null);
  const [departureMetar, setDepartureMetar] = useState<AirportMetarStatus>(EMPTY_AIRPORT_METAR);
  const [arrivalMetar, setArrivalMetar] = useState<AirportMetarStatus>(EMPTY_AIRPORT_METAR);
  const metarRequestSeqRef = useRef<Record<AirportPickerRole, number>>({ departure: 0, arrival: 0 });
  const journeyEteStateRef = useRef(createJourneyEteState());
  const [airportSearchRole, setAirportSearchRole] = useState<AirportPickerRole | null>(null);
  const [airportSearchQuery, setAirportSearchQuery] = useState('');
  const [airportSearchResults, setAirportSearchResults] = useState<SelectedAirport[]>([]);
  const [airportSearchLoading, setAirportSearchLoading] = useState(false);
  const [airportSearchError, setAirportSearchError] = useState<string | null>(null);
  const [quickDispatchHudOpen, setQuickDispatchHudOpen] = useState(false);
  const [quickDispatchHudCollapsed, setQuickDispatchHudCollapsed] = useState(false);
  const [quickDispatchPreflight, setQuickDispatchPreflight] = useState(false);
  const [acarsLogExpanded, setAcarsLogExpanded] = useState(false);
  const [acarsStarting, setAcarsStarting] = useState(false);
  const [acarsStartNotice, setAcarsStartNotice] = useState<{ title: string; body: string } | null>(null);
  const [showAcarsSummary, setShowAcarsSummary] = useState(() => Boolean(flightData && !isTracking));
  const [uploadingPirep, setUploadingPirep] = useState(false);
  const [uploadMessage, setUploadMessage] = useState('');
  const [uploadSuccessModalOpen, setUploadSuccessModalOpen] = useState(false);
  const [uploadedPirepId, setUploadedPirepId] = useState<string | null>(null);
  const [autoUploadCountdown, setAutoUploadCountdown] = useState(() =>
    initialSummaryState?.deadlineAt ? Math.max(0, Math.ceil((initialSummaryState.deadlineAt - Date.now()) / 1000)) : 60
  );
  const [autoUploadCancelled, setAutoUploadCancelled] = useState(() => initialSummaryState?.cancelled ?? false);
  const [simbriefImporting, setSimbriefImporting] = useState(false);
  const [simbriefNotice, setSimbriefNotice] = useState<{ title: string; body: string } | null>(null);
  const [lastFlightTimestampMs, setLastFlightTimestampMs] = useState<number | null>(null);
  const missingRequiredNoticeKeyRef = useRef<string | null>(null);
  const dispatchPatchTimerRef = useRef<number | null>(null);
  const autoStopInFlightRef = useRef(false);
  const [routeAvailability, setRouteAvailability] = useState<RouteAvailability>({
    status: 'idle',
    departureIcao: null,
    arrivalIcao: null,
    routeCount: 0,
    routes: [],
  });
  const [routeOverlay, setRouteOverlay] = useState<NavdataRouteOverlayState>({
    status: 'idle',
    key: null,
    resolved: null,
    error: null,
  });
  const [departureProcedures, setDepartureProcedures] = useState<ProcedureCatalogState>(EMPTY_PROCEDURE_CATALOG);
  const [arrivalProcedures, setArrivalProcedures] = useState<ProcedureCatalogState>(EMPTY_PROCEDURE_CATALOG);
  const routeOverlayCacheRef = useRef<globalThis.Map<string, NavdataResolvedRoute>>(new globalThis.Map());
  const routeOverlayRequestRef = useRef(0);

  useEffect(() => {
    return () => {
      if (dispatchPatchTimerRef.current != null) window.clearTimeout(dispatchPatchTimerRef.current);
    };
  }, []);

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
    if (!token) {
      setLastFlightTimestampMs(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        const response = await apiRequest<PirepsListApiResponse>('/api/pireps?limit=200', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        const root = toRecord(response);
        const rows = Array.isArray(root.data) ? root.data : [];
        const latestTimestamp = pickLatestPirepTimestamp(rows);
        if (!cancelled) setLastFlightTimestampMs(latestTimestamp);
      } catch {
        if (!cancelled) setLastFlightTimestampMs(null);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [token]);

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

  useEffect(() => {
    if (!dispatch?.localOnly || !dispatch.route) {
      setRouteOverlay((current) => (current.status === 'idle' ? current : { status: 'idle', key: null, resolved: null, error: null }));
      return;
    }

    const key = navdataStructuredRouteKey(dispatch);
    if (!key || routeOverlay.key === key) return;
    if (routeOverlay.status === 'resolving') return;
    const cached = routeOverlayCacheRef.current.get(key);
    if (cached) {
      setRouteOverlay({ status: 'resolved', key, resolved: cached, error: null });
    }
  }, [dispatch, routeOverlay.key, routeOverlay.status]);

  useEffect(() => {
    const icao = normalizeIcao(dispatch?.departureIcao);
    if (!dispatch?.localOnly || icao.length !== 4) {
      setDepartureProcedures(EMPTY_PROCEDURE_CATALOG);
      return undefined;
    }

    let cancelled = false;
    setDepartureProcedures((current) => ({
      ...current,
      airportIcao: icao,
      loading: true,
      error: null,
    }));

    void Promise.allSettled([
      invoke<NavdataRunwayListResult>('navdata_list_runways', { airportIcao: icao }),
      invoke<NavdataProcedureListResult>('navdata_list_procedures', { airportIcao: icao, procedureType: 'SID' }),
    ])
      .then(([runwaysResult, sidsResult]) => {
        if (cancelled) return;
        const runways = runwaysResult.status === 'fulfilled' ? runwaysResult.value : null;
        const sids = sidsResult.status === 'fulfilled' ? sidsResult.value : null;
        console.info('[navdata] departure procedures debug', sids?.debug ?? sidsResult);
        setDepartureProcedures({
          airportIcao: icao,
          loading: false,
          runways: runways?.runways ?? [],
          sids: sids?.procedures ?? [],
          stars: [],
          approaches: [],
          warnings: runways?.warnings ?? [],
          error: sidsResult.status === 'rejected' ? String(sidsResult.reason) : null,
        });
      })
      .catch((error) => {
        if (cancelled) return;
        setDepartureProcedures({
          ...EMPTY_PROCEDURE_CATALOG,
          airportIcao: icao,
          error: error instanceof Error ? error.message : String(error),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [dispatch?.departureIcao, dispatch?.localOnly]);

  useEffect(() => {
    const icao = normalizeIcao(dispatch?.arrivalIcao);
    if (!dispatch?.localOnly || icao.length !== 4) {
      setArrivalProcedures(EMPTY_PROCEDURE_CATALOG);
      return undefined;
    }

    let cancelled = false;
    setArrivalProcedures((current) => ({
      ...current,
      airportIcao: icao,
      loading: true,
      error: null,
    }));

    void Promise.allSettled([
      invoke<NavdataRunwayListResult>('navdata_list_runways', { airportIcao: icao }),
      invoke<NavdataProcedureListResult>('navdata_list_procedures', { airportIcao: icao, procedureType: 'STAR' }),
      invoke<NavdataProcedureListResult>('navdata_list_procedures', { airportIcao: icao, procedureType: 'APPROACH' }),
    ])
      .then(([runwaysResult, starsResult, approachesResult]) => {
        if (cancelled) return;
        const runways = runwaysResult.status === 'fulfilled' ? runwaysResult.value : null;
        const stars = starsResult.status === 'fulfilled' ? starsResult.value : null;
        const approaches = approachesResult.status === 'fulfilled' ? approachesResult.value : null;
        console.info('[navdata] arrival STAR debug', stars?.debug ?? starsResult);
        console.info('[navdata] arrival APPROACH debug', approaches?.debug ?? approachesResult);
        setArrivalProcedures({
          airportIcao: icao,
          loading: false,
          runways: runways?.runways ?? [],
          sids: [],
          stars: stars?.procedures ?? [],
          approaches: approaches?.procedures ?? [],
          warnings: runways?.warnings ?? [],
          error: starsResult.status === 'rejected' ? String(starsResult.reason) : null,
        });
      })
      .catch((error) => {
        if (cancelled) return;
        setArrivalProcedures({
          ...EMPTY_PROCEDURE_CATALOG,
          airportIcao: icao,
          error: error instanceof Error ? error.message : String(error),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [dispatch?.arrivalIcao, dispatch?.localOnly]);

  const acarsPhase = flightData?.phase ?? (acarsActivated ? 'Preflight' : 'Standby');
  const journeyProgress = useMemo(() => {
    const totalDistance =
      typeof dispatch?.distanceNm === 'number' && dispatch.distanceNm > 0
        ? dispatch.distanceNm
        : departureAirport && arrivalAirport
          ? distanceNmBetweenAirports(departureAirport, arrivalAirport)
          : typeof flightData?.distance === 'number' && flightData.distance > 0
            ? flightData.distance
            : null;
    const latestPoint = flightData?.position_reports?.length
      ? flightData.position_reports[flightData.position_reports.length - 1]
      : null;
    const currentPosition =
      aircraftData && Number.isFinite(aircraftData.latitude) && Number.isFinite(aircraftData.longitude)
        ? { lat: aircraftData.latitude, lon: aircraftData.longitude }
        : latestPoint && Number.isFinite(latestPoint.latitude) && Number.isFinite(latestPoint.longitude)
          ? { lat: latestPoint.latitude, lon: latestPoint.longitude }
          : null;
    const arrivalPosition =
      arrivalAirport?.latitude != null &&
      arrivalAirport.longitude != null &&
      Number.isFinite(arrivalAirport.latitude) &&
      Number.isFinite(arrivalAirport.longitude)
        ? { lat: arrivalAirport.latitude, lon: arrivalAirport.longitude }
        : dispatch?.localArrivalAirport?.latitude != null &&
            dispatch.localArrivalAirport.longitude != null &&
            Number.isFinite(dispatch.localArrivalAirport.latitude) &&
            Number.isFinite(dispatch.localArrivalAirport.longitude)
          ? { lat: dispatch.localArrivalAirport.latitude, lon: dispatch.localArrivalAirport.longitude }
          : null;
    const flownDistance = Math.max(0, flightData?.distance ?? 0);
    const realtimeRemainingDistanceNm =
      totalDistance && currentPosition && arrivalPosition
        ? Math.min(totalDistance, haversineDistanceNm(currentPosition, arrivalPosition))
        : null;
    const remainingDistanceNm =
      realtimeRemainingDistanceNm ??
      (totalDistance == null ? null : Math.max(0, totalDistance - flownDistance));
    const progressValue =
      totalDistance && remainingDistanceNm != null
        ? Math.min(1, Math.max(0, 1 - remainingDistanceNm / totalDistance))
        : 0;
    const scheduledSeconds = parseDurationTextToSeconds(dispatch?.estimatedTime);
    const latestPointTimeMs =
      typeof latestPoint?.timestamp === 'string'
        ? new Date(latestPoint.timestamp).getTime()
        : null;
    const timestampMs =
      typeof aircraftData?.timestamp === 'number' && Number.isFinite(aircraftData.timestamp)
        ? aircraftData.timestamp
        : latestPointTimeMs != null && Number.isFinite(latestPointTimeMs)
          ? latestPointTimeMs
          : Date.now();
    const routeKey = `${dispatch?.departureIcao ?? departureAirport?.icao ?? flightData?.departure_icao ?? '----'}-${dispatch?.arrivalIcao ?? arrivalAirport?.icao ?? flightData?.arrival_icao ?? '----'}-${Math.round(totalDistance ?? 0)}`;
    const remainingSeconds = estimateJourneyRemainingSeconds(
      {
        phase: acarsPhase,
        routeKey,
        totalDistanceNm: totalDistance,
        remainingDistanceNm,
        scheduledSeconds,
        timestampMs,
      },
      journeyEteStateRef.current,
    );
    return {
      progress: progressValue,
      remainingDistanceNm,
      remainingSeconds,
    };
  }, [
    aircraftData,
    arrivalAirport,
    departureAirport,
    dispatch?.distanceNm,
    dispatch?.estimatedTime,
    dispatch?.arrivalIcao,
    dispatch?.departureIcao,
    dispatch?.localArrivalAirport,
    flightData?.arrival_icao,
    flightData?.distance,
    flightData?.departure_icao,
    flightData?.position_reports,
    acarsPhase,
  ]);
  const routeProgress = Math.round(Math.min(1, Math.max(0, journeyProgress.progress)) * 100);
  const latestPositionReport = flightData?.position_reports?.length
    ? flightData.position_reports[flightData.position_reports.length - 1]
    : null;
  const journeyTelemetry = useMemo(() => {
    const altitude = aircraftData?.altitude ?? latestPositionReport?.altitude;
    const groundSpeed = aircraftData?.ground_speed ?? latestPositionReport?.ground_speed;
    const heading = aircraftData?.heading ?? latestPositionReport?.heading;
    const verticalSpeed = aircraftData?.vertical_speed ?? latestPositionReport?.vertical_speed;

    return {
      flightLevel: formatFlightLevel(altitude),
      groundSpeed: groundSpeed == null || !Number.isFinite(groundSpeed) ? '--- kt' : `${Math.max(0, Math.round(groundSpeed)).toLocaleString('en-US')} kt`,
      heading: formatHeading(heading),
      verticalSpeed: formatVerticalSpeed(verticalSpeed),
    };
  }, [
    aircraftData?.altitude,
    aircraftData?.ground_speed,
    aircraftData?.heading,
    aircraftData?.vertical_speed,
    latestPositionReport?.altitude,
    latestPositionReport?.ground_speed,
    latestPositionReport?.heading,
    latestPositionReport?.vertical_speed,
  ]);

  const welcomeName = pilot?.name || pilot?.username || 'Pilot';
  const currentAirport = pilot?.current_airport_icao || pilot?.location_airport_icao || '----';
  const profileStats = [
    { label: 'Flights', value: '—', hint: '超越 --%', tone: 'blue' as const },
    { label: 'Hours', value: formatDurationFromSeconds(0), hint: '0天0小时', tone: 'blue' as const },
    { label: 'Distance', value: '—', hint: '绕地球0圈', tone: 'blue' as const },
    { label: 'Avg LDG', value: '--', hint: '--', tone: 'blue' as const },
  ];
  const lastFlightSince = useMemo(() => {
    if (lastFlightTimestampMs == null) return '还未执飞过航班';
    const diff = Date.now() - lastFlightTimestampMs;
    if (!Number.isFinite(diff) || diff < 0) return '刚刚';
    const dayMs = 24 * 60 * 60 * 1000;
    if (diff < dayMs) {
      const hours = Math.max(1, Math.floor(diff / (60 * 60 * 1000)));
      return `${hours}小时前`;
    }
    const days = Math.max(1, Math.floor(diff / dayMs));
    return `${days}天前`;
  }, [lastFlightTimestampMs]);
  const markerLeft = `${3 + routeProgress * 0.94}%`;
  const activeDistance = dispatch?.distanceNm ? `${Math.round(dispatch.distanceNm).toLocaleString('en-US')} nm` : '-- nm';
  const simconnectReady = simconnectStatus === 'connected';
  const simconnectLabel = simconnectReady ? 'CONNECTED' : 'DISCONNECTED';
  const localQuickDispatchActive = Boolean(dispatch?.localOnly) || quickDispatchPreflight;
  const dispatchLocked = Boolean(acarsActivated || isTracking);
  const activeRouteOverlayKey = navdataStructuredRouteKey(dispatch);
  const activeResolvedRoute =
    routeOverlay.status === 'resolved' && routeOverlay.key === activeRouteOverlayKey && resolvedRouteHasDrawablePath(routeOverlay.resolved)
      ? routeOverlay.resolved
      : null;

  useEffect(() => {
    if (!acarsActivated && !isTracking) {
      setAcarsLogExpanded(false);
    }
  }, [acarsActivated, isTracking]);

  const vccaMissingFields = useMemo(() => missingVccaDispatchFields(dispatch), [dispatch]);
  const acarsEntryState = useMemo(() => {
    if (!dispatch) return { canStart: false, hint: '先创建一个签派航班。', reason: 'no_dispatch' as const };
    if (dispatchLocked) return { canStart: false, hint: 'ACARS 已进入执飞流程，签派信息已锁定。', reason: 'locked' as const };
    if (vccaMissingFields.length > 0) {
      return { canStart: false, hint: `请先补全 ${vccaMissingFields.join('、')}。`, reason: 'missing_required' as const };
    }
    if (!simconnectReady) return { canStart: false, hint: '等待 SimConnect 连接。', reason: 'simconnect' as const };
    if (!aircraftData) return { canStart: false, hint: '等待飞机数据流。', reason: 'no_data' as const };
    const depLat = departureAirport?.latitude ?? dispatch.localDepartureAirport?.latitude ?? null;
    const depLon = departureAirport?.longitude ?? dispatch.localDepartureAirport?.longitude ?? null;
    if (depLat == null || depLon == null || !Number.isFinite(depLat) || !Number.isFinite(depLon)) {
      return { canStart: false, hint: '起飞机场坐标不可用，暂时不能进入 ACARS。', reason: 'coord_unavailable' as const };
    }
    if (!Number.isFinite(aircraftData.latitude) || !Number.isFinite(aircraftData.longitude)) {
      return { canStart: false, hint: '未获取到游戏坐标。', reason: 'no_position' as const };
    }
    const distanceKm = distanceKmBetween(aircraftData.latitude, aircraftData.longitude, depLat, depLon);
    if (distanceKm > 8) return { canStart: false, hint: `当前位置距离起飞机场约 ${distanceKm.toFixed(1)} km。`, reason: 'out_of_range' as const };
    if (aircraftData.ground_speed > 1.8) return { canStart: false, hint: '飞机正在移动。', reason: 'moving' as const };
    if (!aircraftData.on_ground || aircraftData.radio_altitude > 50) return { canStart: false, hint: '飞机不在地面。', reason: 'airborne' as const };
    if (aircraftData.engines_running > 0) return { canStart: false, hint: '发动机已运转。', reason: 'engines_on' as const };
    return { canStart: true, hint: '条件满足，正在进入 ACARS Preflight。', reason: 'ready' as const };
  }, [acarsActivated, aircraftData, departureAirport?.latitude, departureAirport?.longitude, dispatch, dispatchLocked, isTracking, simconnectReady, vccaMissingFields]);
  const statusText = isTracking
    ? '正在执行航班，ACARS 正在记录飞行数据。'
    : acarsActivated
      ? 'ACARS Preflight 已建立，签派信息已锁定。'
    : localQuickDispatchActive
      ? acarsEntryState.hint || '等待您泊入机位...'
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
        routes: [],
      });
      return undefined;
    }

    const controller = new AbortController();
    setRouteAvailability({
      status: 'checking',
      departureIcao: dep,
      arrivalIcao: arr,
      routeCount: 0,
      routes: [],
    });

    fetchRouteCandidates(dep, arr, controller.signal)
      .then((routes) => {
        if (controller.signal.aborted) return;
        setRouteAvailability({
          status: routes.length > 0 ? 'available' : 'empty',
          departureIcao: dep,
          arrivalIcao: arr,
          routeCount: routes.length,
          routes,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRouteAvailability({
          status: 'error',
          departureIcao: dep,
          arrivalIcao: arr,
          routeCount: 0,
          routes: [],
        });
      });

    return () => controller.abort();
  }, [arrivalAirport?.icao, departureAirport?.icao]);

  const loadMetarForAirport = useCallback((role: AirportPickerRole, airport: SelectedAirport) => {
    const setMetar = role === 'departure' ? setDepartureMetar : setArrivalMetar;
    const requestId = metarRequestSeqRef.current[role] + 1;
    metarRequestSeqRef.current[role] = requestId;
    setMetar((current) => ({ ...current, loading: true, error: null }));
    void fetchMetarByIcao(airport.icao)
      .then((raw) => {
        if (metarRequestSeqRef.current[role] !== requestId) return;
        setMetar({
          loading: false,
          raw,
          summary: summarizeMetar(raw),
          error: raw ? null : 'METAR unavailable',
          updatedAt: Date.now(),
        });
      })
      .catch((error) => {
        if (metarRequestSeqRef.current[role] !== requestId) return;
        setMetar((current) => ({
          loading: false,
          raw: current.raw,
          summary: current.summary,
          error: error instanceof Error ? error.message : 'METAR 查询失败',
          updatedAt: current.updatedAt,
        }));
      });
  }, []);

  useEffect(() => {
    if (!departureAirport) {
      metarRequestSeqRef.current.departure += 1;
      setDepartureMetar(EMPTY_AIRPORT_METAR);
      return;
    }
    loadMetarForAirport('departure', departureAirport);
    const timer = window.setInterval(() => {
      loadMetarForAirport('departure', departureAirport);
    }, METAR_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [departureAirport, loadMetarForAirport]);

  useEffect(() => {
    if (!arrivalAirport) {
      metarRequestSeqRef.current.arrival += 1;
      setArrivalMetar(EMPTY_AIRPORT_METAR);
      return;
    }
    loadMetarForAirport('arrival', arrivalAirport);
    const timer = window.setInterval(() => {
      loadMetarForAirport('arrival', arrivalAirport);
    }, METAR_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [arrivalAirport, loadMetarForAirport]);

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
    setRouteOverlay({ status: 'idle', key: null, resolved: null, error: null });
    setQuickDispatchPreflight(false);
  }, [airportSearchRole]);

  const resolveRouteOverlay = useCallback(async (routeText?: string, dispatchOverride?: DispatchedFlight | null) => {
    const sourceDispatch = dispatchOverride ?? useDispatchStore.getState().dispatchedFlight;
    const payload = navdataStructuredPayloadFromDispatch(sourceDispatch, routeText);
    const key = payload ? JSON.stringify(payload) : null;
    if (!key || !payload) {
      setRouteOverlay({ status: 'idle', key: null, resolved: null, error: null });
      return;
    }

    const cached = routeOverlayCacheRef.current.get(key);
    if (cached) {
      setRouteOverlay({ status: 'resolved', key, resolved: cached, error: null });
      const inferredPatch = procedureSelectionsFromResolvedRoute(cached, departureProcedures, arrivalProcedures);
      if (Object.keys(inferredPatch).length > 0 && !useDispatchStore.getState().acarsActivated && !useFlightStore.getState().isTracking) {
        const current = useDispatchStore.getState().dispatchedFlight;
        if (current?.localOnly && sourceDispatch?.id === current.id) {
          const missingPatch = fillMissingProcedureSelections(current, inferredPatch);
          if (Object.keys(missingPatch).length > 0) {
            const patchedDispatch = { ...current, ...missingPatch };
            setDispatch(patchedDispatch);
            if (token && patchedDispatch.dispatchId && patchedDispatch.dispatchStatus !== 'IN_PROGRESS') {
              void apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
                method: 'PATCH',
                headers: { Authorization: `Bearer ${token}` },
                body: dispatchMutationBody(patchedDispatch, {
                  status: patchedDispatch.dispatchStatus ?? 'DRAFT',
                  replace_dispatch_payload: true,
                }),
              }).catch(() => undefined);
            }
          }
        }
      }
      return;
    }

    const requestId = routeOverlayRequestRef.current + 1;
    routeOverlayRequestRef.current = requestId;
    setRouteOverlay({ status: 'resolving', key, resolved: null, error: null });

    try {
      const resolved = await invoke<NavdataResolvedRoute>('navdata_resolve_structured_route', { payload });
      routeOverlayCacheRef.current.set(key, resolved);
      if (routeOverlayRequestRef.current === requestId) {
        setRouteOverlay({ status: 'resolved', key, resolved, error: null });
        const inferredPatch = procedureSelectionsFromResolvedRoute(resolved, departureProcedures, arrivalProcedures);
        if (Object.keys(inferredPatch).length > 0 && !useDispatchStore.getState().acarsActivated && !useFlightStore.getState().isTracking) {
          const current = useDispatchStore.getState().dispatchedFlight;
          if (current?.localOnly && sourceDispatch?.id === current.id) {
            const missingPatch = fillMissingProcedureSelections(current, inferredPatch);
            const currentSidKey = JSON.stringify(current.departureSid ?? null);
            const nextSidKey = JSON.stringify(missingPatch.departureSid ?? current.departureSid ?? null);
            const currentStarKey = JSON.stringify(current.arrivalStar ?? null);
            const nextStarKey = JSON.stringify(missingPatch.arrivalStar ?? current.arrivalStar ?? null);
            const hasChanged =
              currentSidKey !== nextSidKey ||
              currentStarKey !== nextStarKey ||
              (missingPatch.departureRunway != null && missingPatch.departureRunway !== current.departureRunway) ||
              (missingPatch.arrivalRunway != null && missingPatch.arrivalRunway !== current.arrivalRunway);
            if (hasChanged) {
              const patchedDispatch = {
                ...current,
                ...missingPatch,
              };
              setDispatch(patchedDispatch);
              if (token && patchedDispatch.dispatchId && patchedDispatch.dispatchStatus !== 'IN_PROGRESS') {
                void apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
                  method: 'PATCH',
                  headers: { Authorization: `Bearer ${token}` },
                  body: dispatchMutationBody(patchedDispatch, {
                    status: patchedDispatch.dispatchStatus ?? 'DRAFT',
                    replace_dispatch_payload: true,
                  }),
                }).catch(() => undefined);
              }
            }
          }
        }
      }
    } catch (error) {
      if (routeOverlayRequestRef.current === requestId) {
        setRouteOverlay({
          status: 'error',
          key,
          resolved: null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }, [arrivalProcedures, departureProcedures, setDispatch, token]);

  useEffect(() => {
    if (!dispatch?.localOnly || !dispatch.route) return;
    const key = navdataStructuredRouteKey(dispatch);
    if (!key || routeOverlay.key === key || routeOverlay.status === 'resolving') return;
    void resolveRouteOverlay(undefined, dispatch);
  }, [
    dispatch?.arrivalApproach,
    dispatch?.arrivalIcao,
    dispatch?.arrivalRunway,
    dispatch?.arrivalStar,
    dispatch?.departureIcao,
    dispatch?.departureRunway,
    dispatch?.departureSid,
    dispatch?.localOnly,
    dispatch?.route,
    dispatch,
    resolveRouteOverlay,
    routeOverlay.key,
    routeOverlay.status,
  ]);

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
    void resolveRouteOverlay(nextDispatch.route, nextDispatch);
  }, [arrivalAirport, departureAirport, resolveRouteOverlay, routeAvailability, setCurrentAirportIcao, setDispatch]);

  const handleVccaDispatch = useCallback(() => {
    if (!departureAirport || !arrivalAirport) return;
    const route = routeAvailability.routes[0];
    if (!route) return;
    const membership = pickAirlineMembership(memberships, routeOperatorCode(route));
    const nextDispatch = createLocalVccaDispatch({
      departureAirport,
      arrivalAirport,
      route,
      membership,
    });
    setDispatch(nextDispatch);
    setCurrentAirportIcao(nextDispatch.departureIcao);
    setQuickDispatchPreflight(true);
    setQuickDispatchHudOpen(true);
    setQuickDispatchHudCollapsed(false);
    setAirportSearchRole(null);
    void resolveRouteOverlay(nextDispatch.route, nextDispatch);
    if (!token) return;
    void (async () => {
      try {
        const response = await apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: dispatchMutationBody(nextDispatch, { status: 'DRAFT' }),
        });
        const current = unwrapDispatch(response);
        if (current.currentAirportIcao) setCurrentAirportIcao(current.currentAirportIcao);
        setDispatch(mergeRemoteDispatch(nextDispatch, current.dispatch));
      } catch (error) {
        setAcarsStartNotice({
          title: '签派草稿未同步',
          body: `本地已进入 Preflight，但服务端签派创建失败：${formatUnknownError(error)}`,
        });
      }
    })();
  }, [arrivalAirport, departureAirport, memberships, resolveRouteOverlay, routeAvailability.routes, setCurrentAirportIcao, setDispatch, token]);

  const handleUpdateLocalDispatch = useCallback((patch: Partial<DispatchedFlight>) => {
    const current = useDispatchStore.getState().dispatchedFlight;
    if (!current?.localOnly) return;
    const sessionLocked = useDispatchStore.getState().acarsActivated || useFlightStore.getState().isTracking || current.dispatchStatus === 'IN_PROGRESS';
    if (sessionLocked && isLockedDispatchIdentityPatch(patch)) return;
    const nextDispatch = {
      ...current,
      ...patch,
    };
    setDispatch(nextDispatch);
    if (!token || !nextDispatch.dispatchId || sessionLocked || nextDispatch.dispatchStatus === 'IN_PROGRESS') return;
    if (dispatchPatchTimerRef.current != null) window.clearTimeout(dispatchPatchTimerRef.current);
    dispatchPatchTimerRef.current = window.setTimeout(() => {
      dispatchPatchTimerRef.current = null;
      void (async () => {
        try {
          const response = await apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${token}` },
            body: dispatchMutationBody(nextDispatch, {
              status: nextDispatch.dispatchStatus ?? 'DRAFT',
              replace_dispatch_payload: true,
            }),
          });
          const current = unwrapDispatch(response);
          if (current.currentAirportIcao) setCurrentAirportIcao(current.currentAirportIcao);
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            setAcarsStartNotice({
              title: '签派已锁定',
              body: '这条签派已经进入执飞流程，服务端不再接受草稿修改。',
            });
          }
        }
      })();
    }, 450);
  }, [setCurrentAirportIcao, setDispatch, token]);

  useEffect(() => {
    if (!dispatch || !acarsEntryState.canStart || acarsStarting || acarsActivated || isTracking) return;

    setAcarsStarting(true);
    void (async () => {
      try {
        let lockedDispatch = dispatch;
        if (token && dispatch.dispatchId && dispatch.dispatchStatus !== 'IN_PROGRESS') {
          if (dispatchPatchTimerRef.current != null) {
            window.clearTimeout(dispatchPatchTimerRef.current);
            dispatchPatchTimerRef.current = null;
          }
          await apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${token}` },
            body: dispatchMutationBody(dispatch, {
              status: dispatch.dispatchStatus ?? 'DRAFT',
              replace_dispatch_payload: true,
            }),
          });
          const response = await apiRequest<DispatchCurrentApi>('/api/dispatch/current/lock', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: {
              dispatch_id: dispatch.dispatchId,
              dispatch_scope: dispatchScopeFor(dispatch),
              airline_membership_id: dispatch.airlineMembershipId ?? null,
            },
          });
          const current = unwrapDispatch(response);
          lockedDispatch = mergeRemoteDispatch(dispatch, current.dispatch);
          setDispatch(lockedDispatch);
        }
        await startFlight({
          flightNumber: lockedDispatch.selectedFlight.callsign || lockedDispatch.selectedFlight.flightNumber,
          departureIcao: lockedDispatch.departureIcao,
          arrivalIcao: lockedDispatch.arrivalIcao,
          plannedCruiseAltitude: parseFlightLevelToFeet(lockedDispatch.flightLevel),
        });
        activateAcars();
      } catch (error) {
        setAcarsStartNotice({
          title: '无法进入 ACARS',
          body: `执飞会话初始化失败：${formatUnknownError(error)}`,
        });
      } finally {
        setAcarsStarting(false);
      }
    })();
  }, [acarsActivated, acarsEntryState.canStart, acarsStarting, activateAcars, dispatch, isTracking, setDispatch, startFlight, token]);

  useEffect(() => {
    if (!dispatch || acarsEntryState.reason !== 'missing_required') return;
    if (!simconnectReady || !aircraftData) return;
    if (vccaMissingFields.length === 0 || missingRequiredNoticeKeyRef.current === 'shown') return;
    missingRequiredNoticeKeyRef.current = 'shown';
    setAcarsStartNotice({
      title: '签派信息未完成',
      body: `${acarsEntryState.hint}补全后才能进入 ACARS Preflight。`,
    });
  }, [acarsEntryState.hint, acarsEntryState.reason, aircraftData, dispatch, simconnectReady, vccaMissingFields]);

  useEffect(() => {
    if (!dispatch) {
      missingRequiredNoticeKeyRef.current = null;
    }
  }, [dispatch]);

  useEffect(() => {
    if (!acarsActivated && !isTracking && !flightData) return;
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [acarsActivated, flightData, isTracking, refreshStatus]);

  useEffect(() => {
    if (!isTracking || !flightData) return;
    if (autoStopInFlightRef.current) return;
    if (!isArrivingPhase(flightData.phase) && !isArrivingPhase(acarsPhase)) return;

    autoStopInFlightRef.current = true;
    void (async () => {
      try {
        const stoppedData = await stopFlight();
        if (stoppedData) {
          const deadlineAt = Date.now() + 60_000;
          writeAcarsSummaryState(stoppedData.id, { deadlineAt, cancelled: false });
          setShowAcarsSummary(true);
          setAutoUploadCountdown(60);
          setAutoUploadCancelled(false);
          setUploadMessage('');
        }
      } finally {
        autoStopInFlightRef.current = false;
      }
    })();
  }, [acarsPhase, flightData, isTracking, stopFlight]);

  const handleUploadPirep = useCallback(async () => {
    if (!flightData) {
      setUploadMessage('没有可上传的飞行日志。');
      return;
    }
    if (!token) {
      setUploadMessage('未登录，无法上传 PIREP。');
      return;
    }

    setUploadingPirep(true);
    setUploadMessage('');
    try {
      const pirepPayload = buildVamsysPirepPayload({
        flightData,
        events,
        pilot,
        dispatch,
      });

      const postPirep = async (body: unknown) =>
        apiRequest<{
          ok?: boolean;
          pirep?: { id?: string | number };
          current_airport_icao?: string | null;
        }>('/api/pireps', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body,
        });

      let response;
      try {
        response = await postPirep({ data: pirepPayload });
      } catch (error) {
        if (error instanceof ApiError && [400, 404, 405, 415, 422].includes(error.status)) {
          response = await postPirep(pirepPayload);
        } else {
          throw error;
        }
      }

      const nextId = response?.pirep?.id;
      setUploadedPirepId(nextId == null ? null : String(nextId));
      clearAcarsSummaryState();
      clearDispatch();
      resetAcars();
      setQuickDispatchPreflight(false);
      setQuickDispatchHudOpen(false);
      setQuickDispatchHudCollapsed(false);
      setRouteOverlay({ status: 'idle', key: null, resolved: null, error: null });
      if (response.current_airport_icao) {
        setCurrentAirportIcao(response.current_airport_icao);
      }
      setUploadSuccessModalOpen(true);
      setUploadMessage('');
    } catch (error) {
      const detail = (() => {
        if (error instanceof ApiError) return `${error.message} (HTTP ${error.status})`;
        if (error instanceof Error) {
          const firstStackLine = error.stack?.split('\n')[0]?.trim();
          return firstStackLine ? `${error.message} | ${firstStackLine}` : error.message;
        }
        try {
          const json = JSON.stringify(error);
          if (json && json !== '{}') return json;
        } catch {
          // ignore stringify failures
        }
        return String(error);
      })();

      console.error('PIREP upload failed', {
        error,
        dispatchId: dispatch?.dispatchId ?? null,
        flightNumber: flightData.flight_number ?? dispatch?.selectedFlight.flightNumber ?? null,
        departure: flightData.departure_icao ?? dispatch?.departureIcao ?? null,
        arrival: flightData.arrival_icao ?? dispatch?.arrivalIcao ?? null,
      });
      setUploadMessage(`PIREP 上传失败：${detail}`);
    } finally {
      setUploadingPirep(false);
    }
  }, [clearDispatch, dispatch, events, flightData, pilot, resetAcars, setCurrentAirportIcao, token]);

  const handleCancelAutoUpload = useCallback(() => {
    setAutoUploadCancelled(true);
    writeAcarsSummaryState(flightData?.id, { deadlineAt: null, cancelled: true });
  }, [flightData?.id]);

  const handleCloseUploadSuccessModal = useCallback(() => {
    setUploadSuccessModalOpen(false);
    clearAcarsSummaryState();
    clearSession();
    if (uploadedPirepId) {
      try {
        localStorage.setItem(PIREP_FOCUS_STORAGE_KEY, uploadedPirepId);
      } catch {
        // ignore storage failures
      }
    }
    navigate('/pireps');
  }, [clearSession, navigate, uploadedPirepId]);

  const summaryVisible = !!flightData && !isTracking && showAcarsSummary;

  useEffect(() => {
    if (!flightData || isTracking || showAcarsSummary) return;
    setShowAcarsSummary(true);
    const stored = readAcarsSummaryState(flightData.id);
    if (stored?.cancelled) {
      setAutoUploadCancelled(true);
      return;
    }
    if (stored?.deadlineAt) {
      setAutoUploadCountdown(Math.max(0, Math.ceil((stored.deadlineAt - Date.now()) / 1000)));
    }
  }, [flightData, isTracking, showAcarsSummary]);

  useEffect(() => {
    if (!summaryVisible || autoUploadCancelled || uploadingPirep || uploadSuccessModalOpen) return;
    if (autoUploadCountdown <= 0) return;
    const timer = window.setTimeout(() => {
      setAutoUploadCountdown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoUploadCancelled, autoUploadCountdown, summaryVisible, uploadSuccessModalOpen, uploadingPirep]);

  useEffect(() => {
    if (!summaryVisible || autoUploadCancelled || uploadingPirep || uploadSuccessModalOpen) return;
    if (autoUploadCountdown !== 0) return;
    setAutoUploadCountdown(-1);
    void handleUploadPirep();
  }, [autoUploadCancelled, autoUploadCountdown, handleUploadPirep, summaryVisible, uploadSuccessModalOpen, uploadingPirep]);

  useEffect(() => {
    if (!uploadSuccessModalOpen) return;
    const timer = window.setTimeout(handleCloseUploadSuccessModal, 1200);
    return () => window.clearTimeout(timer);
  }, [handleCloseUploadSuccessModal, uploadSuccessModalOpen]);

  const handleImportSimbrief = useCallback(async () => {
    const current = useDispatchStore.getState().dispatchedFlight;
    if (!current?.localOnly) return;
    const sessionLocked = useDispatchStore.getState().acarsActivated || useFlightStore.getState().isTracking || current.dispatchStatus === 'IN_PROGRESS';
    const preserveIdentity = sessionLocked || current.localDispatchSource === 'vcca';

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
      const nextDispatch = {
        ...current,
        departureRunway: imported.departureRunway || current.departureRunway,
        arrivalRunway: imported.arrivalRunway || current.arrivalRunway,
        estimatedTime: imported.estimatedTime || current.estimatedTime,
        selectedFlight: preserveIdentity
          ? selectedFlight
          : {
              ...selectedFlight,
              flightNumber: nextFlightNumber,
              callsign: imported.callsign || nextFlightNumber || selectedFlight.callsign,
              operator: imported.operator || selectedFlight.operator,
            },
        selectedAircraftType: preserveIdentity ? current.selectedAircraftType : imported.aircraftType || current.selectedAircraftType,
        selectedRegistration: preserveIdentity ? current.selectedRegistration : imported.registration || current.selectedRegistration,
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
      };
      setDispatch(nextDispatch);
      void resolveRouteOverlay(nextDispatch.route, nextDispatch);
      if (token && nextDispatch.dispatchId && !sessionLocked && nextDispatch.dispatchStatus !== 'IN_PROGRESS') {
        void apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
          body: dispatchMutationBody(nextDispatch, {
            status: nextDispatch.dispatchStatus ?? 'DRAFT',
            replace_dispatch_payload: true,
          }),
        }).catch(() => {
          // SimBrief import stays local if the draft sync is temporarily unavailable.
        });
      }
    } catch (error) {
      setSimbriefNotice({
        title: 'SimBrief 导入失败',
        body: error instanceof Error ? error.message : '暂时无法获取 SimBrief 签派单。',
      });
    } finally {
      setSimbriefImporting(false);
    }
  }, [resolveRouteOverlay, setDispatch, simbriefUsername, token]);

  const handleDeleteDispatch = async () => {
    setConfirmingDelete(false);
    const currentDispatch = useDispatchStore.getState().dispatchedFlight;
    clearDispatch();
    setQuickDispatchPreflight(false);
    setQuickDispatchHudOpen(false);
    setQuickDispatchHudCollapsed(false);
    setRouteOverlay({ status: 'idle', key: null, resolved: null, error: null });
    if (!token || !currentDispatch?.dispatchId) return;
    try {
      const response = await apiRequest<DispatchDeleteApi>(dispatchDeleteEndpoint(currentDispatch), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const nextAirport = normalizeIcao(response.current_airport_icao ?? response.data?.current_airport_icao);
      if (nextAirport) setCurrentAirportIcao(nextAirport);
  } catch {
      // Keep the dashboard responsive even if the remote cleanup is unavailable.
    }
  };

  const handleConfirmCancelFlight = async () => {
    setConfirmingFlightCancel(false);
    const currentDispatch = useDispatchStore.getState().dispatchedFlight;
    try {
      if (useFlightStore.getState().isTracking) {
        await stopFlight();
      }
    } catch {
      // Even if backend stop fails, return the local workspace to an undispatched state.
    }
    clearSession();
    resetAcars();
    clearDispatch();
    clearAcarsSummaryState();
    setQuickDispatchPreflight(false);
    setQuickDispatchHudOpen(false);
    setQuickDispatchHudCollapsed(false);
    setConfirmingDelete(false);
    setShowAcarsSummary(false);
    setUploadMessage('');
    setUploadSuccessModalOpen(false);
    setUploadedPirepId(null);
    setAutoUploadCancelled(false);
    setAutoUploadCountdown(60);
    setRouteOverlay({ status: 'idle', key: null, resolved: null, error: null });
    if (token && currentDispatch?.dispatchId) {
      try {
        await apiRequest<DispatchDeleteApi>(dispatchDeleteEndpoint(currentDispatch), {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Remote cancellation is best-effort after the local flight workspace has been closed.
      }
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
        resolvedRoute={activeResolvedRoute}
        trackPoints={flightData?.position_reports ?? []}
        liveAircraft={aircraftData}
        acarsActive={acarsActivated || isTracking}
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
        departureProcedures={departureProcedures}
        arrivalProcedures={arrivalProcedures}
        locked={dispatchLocked}
        missingRequiredFields={vccaMissingFields}
        simbriefImporting={simbriefImporting}
        onImportSimbrief={() => void handleImportSimbrief()}
        onUpdateDispatch={handleUpdateLocalDispatch}
        onRouteCommit={(routeText, patch) => {
          const current = useDispatchStore.getState().dispatchedFlight;
          void resolveRouteOverlay(routeText, current && patch ? { ...current, ...patch } : current);
        }}
        onCollapse={() => setQuickDispatchHudCollapsed(true)}
        onExpand={() => setQuickDispatchHudCollapsed(false)}
      />

      <HomeJourneyProgress
        visible={Boolean(acarsActivated || isTracking || flightData)}
        departureIcao={(flightData?.departure_icao || dispatch?.departureIcao || departure || '----').toUpperCase()}
        arrivalIcao={(flightData?.arrival_icao || dispatch?.arrivalIcao || arrival || '----').toUpperCase()}
        progress={journeyProgress.progress}
        remainingDistanceNm={journeyProgress.remainingDistanceNm}
        remainingSeconds={journeyProgress.remainingSeconds}
        telemetry={journeyTelemetry}
        dockShifted={quickDispatchHudOpen && !quickDispatchHudCollapsed}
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
        isTracking={isTracking || acarsActivated}
        activeDistance={activeDistance}
        acarsEvents={events}
        acarsPhase={acarsPhase}
        statusText={statusText}
        shouldUseWaitingText={shouldUseWaitingText}
        confirmingDelete={confirmingDelete}
        routeAvailability={routeAvailability}
        quickDispatchHudOpen={quickDispatchHudOpen}
        quickDispatchHudCollapsed={quickDispatchHudCollapsed}
        acarsLogExpanded={acarsLogExpanded}
        onOpenAirportSearch={openAirportSearch}
        onClearAirport={handleClearAirport}
        onPrimaryAction={() => setQuickDispatchHudOpen(true)}
        onSecondaryAction={dispatch || isTracking ? () => setQuickDispatchHudOpen(true) : handleQuickDispatch}
        onVccaDispatch={handleVccaDispatch}
        onCancelFlight={() => setConfirmingFlightCancel(true)}
        onToggleAcarsLog={() => setAcarsLogExpanded((value) => !value)}
        onDeleteDispatch={() => void handleDeleteDispatch()}
        onStartDelete={() => setConfirmingDelete(true)}
        onCancelDelete={() => setConfirmingDelete(false)}
      />

      {summaryVisible ? (
        <div className="pointer-events-none absolute bottom-[270px] right-5 z-[1500] flex justify-end">
          <section className="pointer-events-auto w-[min(460px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-white/[0.1] bg-[#101010]/92 shadow-[0_20px_58px_rgba(0,0,0,0.52),inset_0_0_0_1px_rgba(255,255,255,0.05)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#7f8794]">Flight Arrived</div>
                <div className={cn('mt-1 text-[12px] leading-5', !autoUploadCancelled && !uploadingPirep && autoUploadCountdown >= 0 ? 'codex-waiting-text' : 'text-[#d8dee8]')}>
                  {autoUploadCancelled
                    ? '已暂停自动上传，当前飞行报告保留在本地会话中。'
                    : uploadingPirep
                      ? '正在自动上传 PIREP...'
                      : autoUploadCountdown >= 0
                        ? `将于 ${autoUploadCountdown}s 后自动上传 PIREP 并跳转到报告页。`
                        : '自动上传已触发，正在等待服务器响应...'}
                </div>
                {uploadMessage ? <div className="mt-1 break-all font-mono text-[10px] leading-4 text-rose-100/85">{uploadMessage}</div> : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {!autoUploadCancelled && !uploadingPirep ? (
                  <button
                    type="button"
                    onClick={handleCancelAutoUpload}
                    className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#cdd5e1] hover:bg-white/[0.05]"
                  >
                    Hold
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={uploadingPirep}
                  onClick={() => void handleUploadPirep()}
                  className="rounded-[6px] border border-rose-300/30 bg-rose-300/10 px-3 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-rose-100 hover:bg-rose-300/16 disabled:cursor-wait disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#7f8794]"
                >
                  Upload Now
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {uploadSuccessModalOpen ? (
        <div className="absolute inset-0 z-[1750] flex items-center justify-center bg-black/30 px-6">
          <section className="w-[min(360px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-emerald-200/16 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
            <div className="border-b border-white/[0.07] px-4 py-3">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-emerald-100/70">PIREP Submitted</div>
              <div className="mt-1 text-[14px] font-medium text-white">飞行报告已上传</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">正在跳转到报告页查看本次航班。</div>
            <div className="flex justify-end border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={handleCloseUploadSuccessModal}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
              >
                Open
              </button>
            </div>
          </section>
        </div>
      ) : null}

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

      {confirmingFlightCancel ? (
        <div className="absolute inset-0 z-[1700] flex items-center justify-center bg-black/32 px-6">
          <section className="w-[min(420px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
            <div className="border-b border-white/[0.07] px-4 py-3">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">Cancel Flight</div>
              <div className="mt-1 text-[14px] font-medium text-white">确认退出当前 ACARS 会话？</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">
              这会停止当前飞行记录，清空本地 ACARS 会话和签派任务，并回到未签派状态。
            </div>
            <div className="flex justify-end gap-2 border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={() => setConfirmingFlightCancel(false)}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmCancelFlight()}
                className="rounded-[6px] border border-rose-300/30 bg-rose-300/10 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-rose-100 hover:bg-rose-300/16"
              >
                Cancel Flight
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {acarsStartNotice ? (
        <div className="absolute inset-0 z-[1700] flex items-center justify-center bg-black/28 px-6">
          <section className="w-[min(420px,calc(100vw-48px))] overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/95 shadow-[0_22px_70px_rgba(0,0,0,0.52)] backdrop-blur-xl">
            <div className="border-b border-white/[0.07] px-4 py-3">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">ACARS</div>
              <div className="mt-1 text-[14px] font-medium text-white">{acarsStartNotice.title}</div>
            </div>
            <div className="px-4 py-3 text-[12px] leading-5 text-[#b8c1ce]">{acarsStartNotice.body}</div>
            <div className="flex justify-end border-t border-white/[0.07] px-4 py-3">
              <button
                type="button"
                onClick={() => setAcarsStartNotice(null)}
                className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] text-[#d8dee8] hover:bg-white/[0.05]"
              >
                OK
              </button>
            </div>
          </section>
        </div>
      ) : null}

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
                        onClick={() => navigate('/')}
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
