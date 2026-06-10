import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  CircleGauge,
  Compass,
  MapPinned,
  PanelLeftOpen,
  Plane,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Timer,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import 'leaflet/dist/leaflet.css';
import { apiRequest } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import type { FlightEvent, PositionReport } from '@/stores/flight';
import { fetchAirportMapIndex } from '@/features/maps/api';
import type { AirportMapPoint } from '@/features/maps/types';
import { fetchPilotHubFlights, fetchPirepStats, fetchPirepsList } from '@/features/pireps/api';
import { PILOT_HUB_FOCUS_STORAGE_KEY, normalizePilotHubFocusId } from '@/features/pireps/pilotHubFocus';
import type { PirepStatsPayload } from '@/features/pireps/types';
import { collectNestedRecords, pickNestedNumber, pickNestedString } from '@/lib/nestedRecords';
import {
  buildGreatCirclePoints,
  distanceNmBetweenAirports,
  shiftCoordinates,
} from '@/features/maps/lib/routeGeometry';
import { formatCopy, useI18n } from '@/i18n';

type LeafletModule = typeof import('leaflet');

type PilotPirepRow = {
  id: string;
  sourceSystem: string | null;
  sourceLabel: string | null;
  sourcePirepId: string | null;
  flightScope: string | null;
  bookingType: string | null;
  network: string | null;
  routeId: string | null;
  bookingId: string | null;
  callsign: string | null;
  flightNumber: string | null;
  status: string | null;
  aircraftRegistration: string | null;
  aircraftTypeCode: string | null;
  departureAirportCode: string | null;
  arrivalAirportCode: string | null;
  flightDistanceNm: number | null;
  flightLengthSeconds: number | null;
  blockLengthSeconds: number | null;
  landingRateFpm: number | null;
  fuelUsed: number | null;
  aiScoreStatus: string | null;
  aiScore: number | null;
  sourceCreatedAt: string | null;
  createdAt: string | null;
};

type PilotRouteSummary = {
  key: string;
  departureIcao: string;
  arrivalIcao: string;
  departureAirport: AirportMapPoint;
  arrivalAirport: AirportMapPoint;
  flights: PilotPirepRow[];
  flightCount: number;
  distanceNm: number;
  totalDistanceNm: number;
  totalDurationSeconds: number;
  totalFuelUsed: number | null;
  averageLandingRate: number | null;
  latestFlight: PilotPirepRow;
  aircraftLabels: string[];
};

type HubDataSource = 'live' | 'demo';

type FlightLogScoreOperator = 'GT' | 'LT' | 'EQ';

type FlightLogFilters = {
  departure: string;
  arrival: string;
  scoreOperator: FlightLogScoreOperator;
  scoreValue: string;
  timeFrom: string;
  timeTo: string;
  landingMin: string;
  landingMax: string;
};

type PilotPirepSummary = {
  id: string | number;
  source_pirep_id?: string | number | null;
  source_system?: string | null;
  flight_scope?: string | null;
  callsign?: string | null;
  flight_number?: string | null;
  status?: string | null;
  type?: string | null;
  network?: string | null;
  aircraft_registration?: string | null;
  aircraft_type_code?: string | null;
  route?: unknown;
  pilot_route?: unknown;
  departure_airport_code?: string | null;
  arrival_airport_code?: string | null;
  flight_distance?: number | null;
  flight_length?: number | null;
  block_length?: number | null;
  fuel_used?: number | null;
  landing_rate?: number | null;
  landing_g?: number | null;
  off_blocks_time?: string | null;
  departure_time?: string | null;
  landing_time?: string | null;
  on_blocks_time?: string | null;
  source_created_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  ai_score_status?: string | null;
  ai_score?: number | null;
  ai_score_grade?: string | null;
  ai_score_summary?: string | null;
  ai_score_error?: string | null;
  ai_score_request_id?: string | null;
  ai_scored_at?: string | null;
  progression?: PirepProgressionAward | null;
};

type PirepProgressionAward = {
  status?: string | null;
  ineligible_reason?: string | null;
  effective_block_seconds?: number | string | null;
  effective_flight_seconds?: number | string | null;
  segment_type?: string | null;
  prestige_base_xp?: number | string | null;
  prestige_quality_bonus_xp?: number | string | null;
  prestige_discovery_xp?: number | string | null;
  prestige_activity_xp?: number | string | null;
  prestige_group_xp?: number | string | null;
  prestige_total_xp?: number | string | null;
  first_departure_airport?: boolean | null;
  first_arrival_airport?: boolean | null;
  first_route?: boolean | null;
  reputation_included?: boolean | null;
  reputation_excluded_reason?: string | null;
  flight_score?: number | string | null;
  rating_hours?: number | string | null;
  duration_weight?: number | string | null;
  rule_version?: string | null;
  calculated_at?: string | null;
};

type PilotPirepSummaryResponse = {
  data?: PilotPirepSummary | null;
};

type PilotPirepLogResponse = {
  data?: {
    events?: FlightEvent[] | null;
  } | null;
};

type PilotPirepTrackResponse = {
  data?: {
    position_reports?: PositionReport[] | null;
  } | null;
};

type FlightProfileChartPoint = {
  index: number;
  time: string;
  altitude: number;
  groundSpeed: number;
  verticalSpeed: number;
};

type LandingTelemetryChartPoint = {
  relativeSeconds: number;
  time: string;
  radioAltitude: number;
  verticalSpeed: number;
  gForce: number;
  pitch: number;
  groundSpeed: number;
  reversePercent: number;
  onGround: boolean;
};

type LandingEventMarker = {
  kind: 'TOUCHDOWN' | 'BOUNCE';
  relativeSeconds: number;
  label: string;
  landingRate: number | null;
  gForce: number | null;
};

type LandingAnalysis = {
  points: LandingTelemetryChartPoint[];
  landingEvents: LandingEventMarker[];
  landingRate: number | null;
  observedLandingRate: number | null;
  gForce: number | null;
  pitch: number | null;
  sampleCount: number;
  estimateSource: string | null;
};

type ScoreDetailItem = {
  label: string;
  value: string;
  note: string | null;
  tone?: 'good' | 'watch' | 'muted';
};

type ProgressionDetailGroup = {
  prestigeTotal: {
    value: string;
    unit: string;
    caption: string;
    tone?: 'good' | 'watch' | 'muted';
  };
  reputationTotal: {
    value: string;
    unit: string;
    caption: string;
    tone?: 'good' | 'watch' | 'muted';
  };
  prestige: ScoreDetailItem[];
  reputation: ScoreDetailItem[];
  meta: {
    status: string;
    calculatedAt: string | null;
  };
};

type PilotHubProgressionSummary = {
  prestige?: {
    tier?: string | null;
    subtier?: string | null;
    label?: string | null;
    xp?: number | string | null;
    next?: {
      label?: string | null;
      remainingXp?: number | string | null;
      remainingBlockSeconds?: number | string | null;
    } | null;
  } | null;
  professionalReputation?: {
    rank?: string | null;
    label?: string | null;
    score?: number | string | null;
    standing?: string | null;
    sampleFlights?: number | string | null;
    sampleHours?: number | string | null;
    demoteStrikes?: number | string | null;
  } | null;
  lifetime?: {
    acceptedFlights?: number | string | null;
    blockSeconds?: number | string | null;
  } | null;
  calculatedAt?: string | null;
};

type PilotHubProgressionApiResponse = {
  data?: {
    progression?: PilotHubProgressionSummary | null;
  } | null;
};

type PilotHubData = {
  rows: PilotPirepRow[];
  stats: PirepStatsPayload | null;
  progression: PilotHubProgressionSummary | null;
  airports: AirportMapPoint[];
  source: HubDataSource;
  warning: string | null;
};

const BASE_TILE_CARTO_URL = 'https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png';
const LABEL_TILE_CARTO_URL = 'https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}.png';
const PILOT_HUB_MAP_MIN_ZOOM = 2;
const PILOT_HUB_MAP_ZOOM_SNAP = 0.25;
const PILOT_HUB_MAP_TILE_SIZE = 256;
const PILOT_HUB_ROUTE_SEGMENTS = 48;
const PILOT_HUB_ROUTE_LONGITUDE_OFFSETS = [-360, 0, 360] as const;
const PILOT_HUB_MAP_MAX_BOUNDS: [[number, number], [number, number]] = [
  [-85.05112878, -540],
  [85.05112878, 540],
];
const PIREP_PAGE_SIZE = 100;
const PIREP_MAX_ROWS = 600;
const FLIGHT_LOG_DISCOVERY_STORAGE_KEY = 'ciallo_pilot_hub_flight_log_discovered';
const emptyFlightLogFilters: FlightLogFilters = {
  departure: '',
  arrival: '',
  scoreOperator: 'GT',
  scoreValue: '',
  timeFrom: '',
  timeTo: '',
  landingMin: '',
  landingMax: '',
};

const emptyStats: PirepStatsPayload = {
  total_flights: 0,
  accepted_flights: 0,
  rejected_flights: 0,
  total_flight_seconds: 0,
  total_block_seconds: 0,
  total_credited_seconds: 0,
  total_distance_nm: 0,
  total_fuel_used: 0,
  average_landing_rate: null,
  average_landing_g: null,
  average_distance_nm: null,
  average_flight_seconds: null,
  total_points: 0,
  total_bonus_points: 0,
  last_flight_time: null,
};

const demoAirports: AirportMapPoint[] = [
  {
    icao: 'ZBAA',
    iata: 'PEK',
    name: 'Beijing Capital',
    latitude: 40.0799,
    longitude: 116.6031,
    isBase: true,
    category: 'large_airport',
    updatedAt: null,
  },
  {
    icao: 'ZSPD',
    iata: 'PVG',
    name: 'Shanghai Pudong',
    latitude: 31.1434,
    longitude: 121.8052,
    isBase: true,
    category: 'large_airport',
    updatedAt: null,
  },
  {
    icao: 'ZGGG',
    iata: 'CAN',
    name: 'Guangzhou Baiyun',
    latitude: 23.3924,
    longitude: 113.2988,
    isBase: false,
    category: 'large_airport',
    updatedAt: null,
  },
  {
    icao: 'ZUUU',
    iata: 'CTU',
    name: 'Chengdu Shuangliu',
    latitude: 30.5785,
    longitude: 103.9471,
    isBase: false,
    category: 'large_airport',
    updatedAt: null,
  },
  {
    icao: 'VHHH',
    iata: 'HKG',
    name: 'Hong Kong Intl',
    latitude: 22.3089,
    longitude: 113.9146,
    isBase: false,
    category: 'large_airport',
    updatedAt: null,
  },
  {
    icao: 'RJTT',
    iata: 'HND',
    name: 'Tokyo Haneda',
    latitude: 35.5494,
    longitude: 139.7798,
    isBase: false,
    category: 'large_airport',
    updatedAt: null,
  },
  {
    icao: 'WSSS',
    iata: 'SIN',
    name: 'Singapore Changi',
    latitude: 1.3644,
    longitude: 103.9915,
    isBase: false,
    category: 'large_airport',
    updatedAt: null,
  },
  {
    icao: 'EGLL',
    iata: 'LHR',
    name: 'London Heathrow',
    latitude: 51.47,
    longitude: -0.4543,
    isBase: false,
    category: 'large_airport',
    updatedAt: null,
  },
];

const demoRows: PilotPirepRow[] = [
  mockPirep('101', 'CCA1201', 'B-308C', 'A359', 'ZBAA', 'ZSPD', 579, 6900, -118, 6200, '2026-04-28T12:35:00Z'),
  mockPirep('102', 'CCA1507', 'B-308C', 'A359', 'ZSPD', 'ZBAA', 579, 7080, -164, 6500, '2026-04-30T07:20:00Z'),
  mockPirep('103', 'CCA1724', 'B-209R', 'B789', 'ZBAA', 'ZGGG', 1021, 11160, -232, 9800, '2026-05-02T03:05:00Z'),
  mockPirep('104', 'CCA1795', 'B-209R', 'B789', 'ZGGG', 'ZBAA', 1021, 11020, -206, 9600, '2026-05-04T14:25:00Z'),
  mockPirep('105', 'CCA4316', 'B-32D8', 'A321', 'ZSPD', 'VHHH', 681, 7620, -312, 5400, '2026-05-07T09:15:00Z'),
  mockPirep('106', 'CCA862', 'B-32D8', 'A321', 'VHHH', 'ZSPD', 681, 7440, -188, 5200, '2026-05-09T15:40:00Z'),
  mockPirep('107', 'CCA984', 'B-2479', 'B77W', 'ZBAA', 'EGLL', 4418, 37200, -142, 61500, '2026-05-12T01:10:00Z'),
  mockPirep('108', 'CCA935', 'B-2479', 'B77W', 'EGLL', 'ZBAA', 4418, 36660, -220, 59800, '2026-05-15T18:45:00Z'),
  mockPirep('109', 'CCA403', 'B-309F', 'A359', 'ZBAA', 'RJTT', 1137, 12300, -96, 11800, '2026-05-18T04:55:00Z'),
  mockPirep('110', 'CCA404', 'B-309F', 'A359', 'RJTT', 'ZBAA', 1137, 12180, -176, 11400, '2026-05-19T13:30:00Z'),
  mockPirep('111', 'CCA975', 'B-209R', 'B789', 'ZBAA', 'WSSS', 2421, 21000, -264, 28400, '2026-05-20T02:15:00Z'),
  mockPirep('112', 'CCA4109', 'B-6208', 'A320', 'ZUUU', 'ZSPD', 895, 9240, -128, 7200, '2026-05-21T08:00:00Z'),
];

const demoStats: PirepStatsPayload = {
  ...emptyStats,
  total_flights: demoRows.length,
  accepted_flights: demoRows.length,
  rejected_flights: 0,
  total_flight_seconds: demoRows.reduce((sum, row) => sum + (row.flightLengthSeconds ?? 0), 0),
  total_block_seconds: demoRows.reduce((sum, row) => sum + (row.blockLengthSeconds ?? 0), 0),
  total_credited_seconds: demoRows.reduce((sum, row) => sum + (row.flightLengthSeconds ?? 0), 0),
  total_distance_nm: demoRows.reduce((sum, row) => sum + (row.flightDistanceNm ?? 0), 0),
  total_fuel_used: demoRows.reduce((sum, row) => sum + (row.fuelUsed ?? 0), 0),
  average_landing_rate:
    demoRows.reduce((sum, row) => sum + (row.landingRateFpm ?? 0), 0) / demoRows.length,
  average_distance_nm:
    demoRows.reduce((sum, row) => sum + (row.flightDistanceNm ?? 0), 0) / demoRows.length,
  average_flight_seconds:
    demoRows.reduce((sum, row) => sum + (row.flightLengthSeconds ?? 0), 0) / demoRows.length,
  last_flight_time: demoRows[demoRows.length - 1]?.createdAt ?? null,
};

function mockPirep(
  id: string,
  callsign: string,
  registration: string,
  aircraftType: string,
  departure: string,
  arrival: string,
  distanceNm: number,
  seconds: number,
  landingRate: number,
  fuelUsed: number,
  createdAt: string,
): PilotPirepRow {
  return {
    id,
    sourceSystem: 'ACARS',
    sourceLabel: 'VA Route',
    sourcePirepId: id,
    flightScope: 'AIRLINE',
    bookingType: 'scheduled',
    network: 'VCCA',
    routeId: id,
    bookingId: id,
    callsign,
    flightNumber: callsign,
    status: 'ACCEPTED',
    aircraftRegistration: registration,
    aircraftTypeCode: aircraftType,
    departureAirportCode: departure,
    arrivalAirportCode: arrival,
    flightDistanceNm: distanceNm,
    flightLengthSeconds: seconds,
    blockLengthSeconds: seconds + 900,
    landingRateFpm: landingRate,
    fuelUsed,
    aiScoreStatus: 'complete',
    aiScore: Math.max(72, Math.min(99, 100 - Math.round(Math.abs(landingRate) / 10))),
    sourceCreatedAt: createdAt,
    createdAt,
  };
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function readObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readString(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return null;
}

function readNumber(record: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const parsed = toFiniteNumber(record[key]);
    if (parsed != null) return parsed;
  }
  return null;
}

function readAnyString(records: Array<Record<string, unknown>>, ...keys: string[]) {
  return readString(records[0] ?? {}, ...keys) ?? pickNestedString(records, keys);
}

function readAnyNumber(records: Array<Record<string, unknown>>, ...keys: string[]) {
  return readNumber(records[0] ?? {}, ...keys) ?? pickNestedNumber(records, keys);
}

function parseDurationSeconds(value: unknown): number | null {
  const numeric = toFiniteNumber(value);
  if (numeric != null) return numeric;
  if (typeof value !== 'string') return null;

  const text = value.trim().toLowerCase();
  if (!text) return null;

  const colonParts = text.split(':').map((part) => Number(part.trim()));
  if (colonParts.length === 2 && colonParts.every(Number.isFinite)) {
    const [hours, minutes] = colonParts;
    return Math.max(0, Math.round(hours * 3600 + minutes * 60));
  }
  if (colonParts.length === 3 && colonParts.every(Number.isFinite)) {
    const [hours, minutes, seconds] = colonParts;
    return Math.max(0, Math.round(hours * 3600 + minutes * 60 + seconds));
  }

  const hours = /(\d+(?:\.\d+)?)\s*h/.exec(text)?.[1];
  const minutes = /(\d+(?:\.\d+)?)\s*m/.exec(text)?.[1];
  const seconds = /(\d+(?:\.\d+)?)\s*s/.exec(text)?.[1];
  const total =
    (hours ? Number(hours) * 3600 : 0) +
    (minutes ? Number(minutes) * 60 : 0) +
    (seconds ? Number(seconds) : 0);

  return total > 0 && Number.isFinite(total) ? Math.round(total) : null;
}

function readAnyDurationSeconds(records: Array<Record<string, unknown>>, ...keys: string[]) {
  for (const record of records) {
    for (const key of keys) {
      const parsed = parseDurationSeconds(record[key]);
      if (parsed != null) return parsed;
    }
  }
  return null;
}

function normalizeIcao(value: string | null | undefined) {
  const normalized = value?.trim().toUpperCase() ?? '';
  return normalized.length >= 3 ? normalized : null;
}

function pilotHubFocusMatches(row: PilotPirepRow, focusId: string | null | undefined) {
  const normalizedFocusId = normalizePilotHubFocusId(focusId);
  if (!normalizedFocusId) return false;
  return normalizePilotHubFocusId(row.id) === normalizedFocusId || normalizePilotHubFocusId(row.sourcePirepId) === normalizedFocusId;
}

function readStoredPilotHubFocusId() {
  try {
    return normalizePilotHubFocusId(localStorage.getItem(PILOT_HUB_FOCUS_STORAGE_KEY));
  } catch {
    return '';
  }
}

function clearStoredPilotHubFocusId() {
  try {
    localStorage.removeItem(PILOT_HUB_FOCUS_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

function normalizePirepRows(rows: unknown[]): PilotPirepRow[] {
  return rows
    .map((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
      const records = collectNestedRecords(row);
      const id = readAnyString(records, 'id', 'source_pirep_id', 'public_id') ?? `row-${index}`;
      return {
        id,
        sourceSystem: readAnyString(records, 'source_system', 'sourceSystem'),
        sourceLabel: readAnyString(records, 'source_label', 'sourceLabel'),
        sourcePirepId: readAnyString(records, 'source_pirep_id'),
        flightScope: readAnyString(records, 'flight_scope', 'flightScope'),
        bookingType: readAnyString(records, 'booking_type', 'bookingType', 'type'),
        network: readAnyString(records, 'network'),
        routeId: readAnyString(records, 'route_id', 'routeId'),
        bookingId: readAnyString(records, 'booking_id', 'bookingId', 'dispatch_id', 'dispatchId'),
        callsign: readAnyString(records, 'callsign'),
        flightNumber: readAnyString(records, 'flight_number', 'flightNumber'),
        status: readAnyString(records, 'status'),
        aircraftRegistration: readAnyString(records, 'aircraft_registration', 'aircraftRegistration', 'registration'),
        aircraftTypeCode: readAnyString(records, 'aircraft_type_code', 'aircraftTypeCode', 'aircraft_type'),
        departureAirportCode: readAnyString(records, 'departure_airport_code', 'departure_icao', 'departure'),
        arrivalAirportCode: readAnyString(records, 'arrival_airport_code', 'arrival_icao', 'arrival'),
        flightDistanceNm: readAnyNumber(records, 'flight_distance', 'flight_distance_nm', 'distance_nm', 'distanceNm', 'distance'),
        flightLengthSeconds: readAnyDurationSeconds(records, 'flight_length', 'flightLength', 'duration_seconds', 'flight_time_seconds', 'total_flight_seconds', 'flight_seconds'),
        blockLengthSeconds: readAnyDurationSeconds(records, 'block_length', 'blockLength', 'block_seconds', 'block_time_seconds'),
        landingRateFpm: readAnyNumber(records, 'landing_rate', 'landing_rate_fpm'),
        fuelUsed: readAnyNumber(records, 'fuel_used', 'fuel_used_kg', 'total_fuel_used'),
        aiScoreStatus: readAnyString(records, 'ai_score_status', 'score_status'),
        aiScore: readAnyNumber(records, 'ai_score', 'score'),
        sourceCreatedAt: readAnyString(records, 'source_created_at'),
        createdAt: readAnyString(records, 'created_at', 'submitted_at', 'arrival_time'),
      } satisfies PilotPirepRow;
    })
    .filter((row): row is PilotPirepRow => Boolean(row));
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function timestampMs(row: Pick<PilotPirepRow, 'createdAt' | 'sourceCreatedAt'>) {
  const input = row.sourceCreatedAt ?? row.createdAt;
  if (!input) return Number.NEGATIVE_INFINITY;
  const parsed = new Date(input.includes('T') ? input : input.replace(' ', 'T')).getTime();
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function parseLocalDateTimeInputToMs(input: string) {
  if (!input.trim()) return null;
  const parsed = new Date(input).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function timestampFromString(input: string | null | undefined) {
  if (!input) return Number.NEGATIVE_INFINITY;
  const parsed = new Date(input.includes('T') ? input : input.replace(' ', 'T')).getTime();
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function normalizeFlightTrack(points: PositionReport[] | null | undefined): Array<[number, number]> {
  if (!Array.isArray(points)) return [];
  return points
    .map((point) => {
      const latitude = toFiniteNumber(point.latitude);
      const longitude = toFiniteNumber(point.longitude);
      if (latitude == null || longitude == null) return null;
      if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
      return [latitude, longitude] as [number, number];
    })
    .filter((point): point is [number, number] => point != null);
}

function clampNumber(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function selectedFlightMapPadding() {
  const viewportWidth = typeof window === 'undefined' ? 1440 : window.innerWidth;
  const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight;
  const compact = viewportWidth <= 760;
  const drawerWidth = viewportWidth <= 1200 ? 540 : 600;
  const leftChrome = compact ? 24 : drawerWidth + 118;
  const topChrome = compact ? Math.max(96, viewportHeight * 0.2) : 64;
  const bottomChrome = compact ? Math.max(260, viewportHeight * 0.46) : Math.max(390, viewportHeight * 0.54);
  const minFocusWidth = compact ? 180 : 280;
  const minFocusHeight = compact ? 140 : 180;
  const rightChrome = compact ? 24 : 56;
  const leftPadding = clampNumber(leftChrome, compact ? 24 : 420, Math.max(24, viewportWidth - rightChrome - minFocusWidth));
  const bottomPadding = clampNumber(bottomChrome, compact ? 220 : 360, Math.max(120, viewportHeight - topChrome - minFocusHeight));

  return {
    paddingTopLeft: [Math.round(leftPadding), Math.round(topChrome)] as [number, number],
    paddingBottomRight: [Math.round(rightChrome), Math.round(bottomPadding)] as [number, number],
  };
}

function minZoomForMapContainer(container: HTMLElement | null) {
  const height = container?.clientHeight ?? 0;
  if (height <= 0) return PILOT_HUB_MAP_MIN_ZOOM;
  const zoomForHeight = Math.log2(height / PILOT_HUB_MAP_TILE_SIZE);
  const snappedZoom = Math.ceil(zoomForHeight / PILOT_HUB_MAP_ZOOM_SNAP) * PILOT_HUB_MAP_ZOOM_SNAP;
  return Math.max(PILOT_HUB_MAP_MIN_ZOOM, snappedZoom);
}

function applyMapViewportConstraints(map: import('leaflet').Map, container: HTMLElement | null) {
  const minZoom = minZoomForMapContainer(container);
  map.setMinZoom(minZoom);
  if (map.getZoom() < minZoom) {
    map.setZoom(minZoom, { animate: false });
  }
  map.setMaxBounds(PILOT_HUB_MAP_MAX_BOUNDS);
  map.panInsideBounds(PILOT_HUB_MAP_MAX_BOUNDS, { animate: false });
}

function formatChartTime(input: string | null | undefined) {
  const parsed = timestampFromString(input);
  if (!Number.isFinite(parsed)) return '--';
  const date = new Date(parsed);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function normalizeFlightProfile(points: PositionReport[]): FlightProfileChartPoint[] {
  return points
    .map((point, index) => {
      const latitude = toFiniteNumber(point.latitude);
      const longitude = toFiniteNumber(point.longitude);
      if (latitude == null || longitude == null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;

      return {
        index,
        time: formatChartTime(point.timestamp),
        altitude: Math.max(0, Math.round(toFiniteNumber(point.altitude) ?? 0)),
        groundSpeed: Math.max(0, Math.round(toFiniteNumber(point.ground_speed) ?? 0)),
        verticalSpeed: Math.round(toFiniteNumber(point.vertical_speed) ?? 0),
      } satisfies FlightProfileChartPoint;
    })
    .filter((point): point is FlightProfileChartPoint => point != null);
}

function landingTelemetryTimestampMs(sample: Record<string, unknown>) {
  return (
    toFiniteNumber(sample.t) ??
    toFiniteNumber(sample.timestamp_ms) ??
    toFiniteNumber(sample.timestampMs) ??
    toFiniteNumber(sample.timestamp)
  );
}

function maxTelemetryArrayPercent(value: unknown) {
  const scalar = toFiniteNumber(value);
  if (scalar != null) return scalar;
  if (!Array.isArray(value)) return 0;
  return value.reduce((max, item) => {
    const parsed = toFiniteNumber(item);
    return parsed == null ? max : Math.max(max, parsed);
  }, 0);
}

function landingTelemetryArray(payload: Record<string, unknown> | null | undefined) {
  if (!payload) return [];
  if (Array.isArray(payload.landing_telemetry)) return payload.landing_telemetry;
  if (Array.isArray(payload.landingTelemetry)) return payload.landingTelemetry;
  if (Array.isArray(payload.samples)) return payload.samples;
  return [];
}

function formatLandingRelativeTime(value: unknown, precision = 1) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '--';
  if (Math.abs(numeric) < 0.05) return 'TD';
  return `${numeric > 0 ? '+' : ''}${numeric.toFixed(precision)}s`;
}

function extractLandingAnalysis(events: FlightEvent[] | null | undefined): LandingAnalysis | null {
  const eventList = events ?? [];
  const landingEventRecords = eventList
    .map((event) => {
      const kind = event.kind?.toUpperCase();
      if (kind !== 'TOUCHDOWN' && kind !== 'BOUNCE') return null;
      const timestampMs = timestampFromString(event.timestamp);
      if (!Number.isFinite(timestampMs)) return null;
      return { event, kind, timestampMs, payload: readObject(event.payload) };
    })
    .filter(
      (
        item,
      ): item is {
        event: FlightEvent;
        kind: 'TOUCHDOWN' | 'BOUNCE';
        timestampMs: number;
        payload: Record<string, unknown> | null;
      } => item != null,
    )
    .sort((left, right) => left.timestampMs - right.timestampMs);

  const firstLandingEvent = landingEventRecords[0];
  const touchdownEvent = landingEventRecords[landingEventRecords.length - 1]?.event;
  if (!firstLandingEvent || !touchdownEvent) return null;

  const landedEvent = [...eventList].reverse().find((event) => {
    const kind = event.kind?.toUpperCase();
    return kind === 'LANDED' && landingTelemetryArray(readObject(event.payload)).length > 0;
  });

  const touchdownPayload = readObject(touchdownEvent.payload);
  const landedPayload = readObject(landedEvent?.payload);
  const touchdownTelemetry = landingEventRecords.reduce<unknown[]>((best, record) => {
    const telemetry = landingTelemetryArray(record.payload);
    return telemetry.length > best.length ? telemetry : best;
  }, landingTelemetryArray(touchdownPayload));
  const landedTelemetry = landingTelemetryArray(landedPayload);
  const rawTelemetry = landedTelemetry.length > touchdownTelemetry.length ? landedTelemetry : touchdownTelemetry;
  if (rawTelemetry.length < 2) return null;

  const touchdownTimestampMs = firstLandingEvent.timestampMs;
  let bounceCount = 0;
  let touchdownCount = 0;
  const landingEvents = landingEventRecords.map((record) => {
    const relativeSeconds = (record.timestampMs - touchdownTimestampMs) / 1000;
    if (record.kind === 'BOUNCE') bounceCount += 1;
    else touchdownCount += 1;
    return {
      kind: record.kind,
      relativeSeconds,
      label:
        record.kind === 'BOUNCE'
          ? `BOUNCE ${bounceCount}`
          : touchdownCount === 1
            ? 'TOUCHDOWN'
            : `TOUCHDOWN ${touchdownCount}`,
      landingRate: toFiniteNumber(record.payload?.vertical_speed_fpm ?? record.payload?.verticalSpeedFpm),
      gForce: toFiniteNumber(record.payload?.g_force ?? record.payload?.gForce),
    } satisfies LandingEventMarker;
  });

  const points = rawTelemetry
    .map((item) => {
      const sample = readObject(item);
      if (!sample) return null;
      const timestampMs = landingTelemetryTimestampMs(sample);
      const radioAltitude = toFiniteNumber(sample.ra ?? sample.radio_altitude_ft ?? sample.radioAltitudeFt ?? sample.radio_altitude);
      const verticalSpeed = toFiniteNumber(sample.vs ?? sample.vertical_speed_fpm ?? sample.verticalSpeedFpm ?? sample.vertical_speed);
      const gForce = toFiniteNumber(sample.g ?? sample.g_force ?? sample.gForce);
      if (timestampMs == null || radioAltitude == null || verticalSpeed == null || gForce == null) return null;
      const relativeSeconds = (timestampMs - touchdownTimestampMs) / 1000;
      return {
        relativeSeconds,
        time: formatLandingRelativeTime(relativeSeconds),
        radioAltitude: Math.max(0, Math.round(radioAltitude)),
        verticalSpeed: Math.round(verticalSpeed),
        gForce: Number(gForce.toFixed(2)),
        pitch: toFiniteNumber(sample.pitch ?? sample.pitch_degrees ?? sample.pitchDegrees) ?? 0,
        groundSpeed: toFiniteNumber(sample.gs ?? sample.ground_speed_kts ?? sample.groundSpeedKts ?? sample.ground_speed) ?? 0,
        reversePercent: maxTelemetryArrayPercent(sample.rev ?? sample.reverse_nozzle_percent ?? sample.reverseNozzlePercent),
        onGround: sample.on_ground === true || sample.onGround === true || sample.og === 1 || sample.og === true,
      } satisfies LandingTelemetryChartPoint;
    })
    .filter((point): point is LandingTelemetryChartPoint => point != null)
    .sort((left, right) => left.relativeSeconds - right.relativeSeconds);

  if (points.length < 2) return null;
  const estimate = readObject(touchdownPayload?.landing_rate_estimate ?? touchdownPayload?.landingRateEstimate);
  return {
    points,
    landingEvents,
    landingRate: toFiniteNumber(touchdownPayload?.vertical_speed_fpm ?? touchdownPayload?.verticalSpeedFpm),
    observedLandingRate: toFiniteNumber(touchdownPayload?.observed_vertical_speed_fpm ?? touchdownPayload?.observedVerticalSpeedFpm),
    gForce: toFiniteNumber(touchdownPayload?.g_force ?? touchdownPayload?.gForce),
    pitch: toFiniteNumber(touchdownPayload?.pitch_degrees ?? touchdownPayload?.pitchDegrees),
    sampleCount: toFiniteNumber(estimate?.sample_count ?? estimate?.sampleCount) ?? points.length,
    estimateSource: typeof estimate?.source === 'string' ? estimate.source : null,
  };
}

function diffSeconds(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return null;
  const startMs = new Date(start.includes('T') ? start : start.replace(' ', 'T')).getTime();
  const endMs = new Date(end.includes('T') ? end : end.replace(' ', 'T')).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return Math.round((endMs - startMs) / 1000);
}

function formatDate(input: string | null | undefined) {
  if (!input) return '--';
  const parsed = new Date(input.includes('T') ? input : input.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return input;
  return parsed.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

function formatDateTime(input: string | null | undefined) {
  if (!input) return '--';
  const parsed = new Date(input.includes('T') ? input : input.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return input;
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  const hour = String(parsed.getHours()).padStart(2, '0');
  const minute = String(parsed.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

function formatFlightLogTime(input: string | null | undefined) {
  if (!input) return '--';
  const parsed = new Date(input.includes('T') ? input : input.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return input;
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatNumber(value: number | null | undefined, maximumFractionDigits = 0) {
  if (value == null || !Number.isFinite(value)) return '--';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(value);
}

function formatDurationFromSeconds(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '--';
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function formatDurationClock(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '--:--:--';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
}

function formatLandingRate(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return '--';
  const rounded = Math.round(value);
  return `${rounded.toLocaleString('en-US')} fpm`;
}

function formatScore(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return '--';
  return String(Math.round(value));
}

function hasDiscoveredFlightLog() {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(FLIGHT_LOG_DISCOVERY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberFlightLogDiscovery() {
  try {
    window.localStorage.setItem(FLIGHT_LOG_DISCOVERY_STORAGE_KEY, '1');
  } catch {
    // Ignore local storage failures; the interaction should still work.
  }
}

function routeTone(route: Pick<PilotRouteSummary, 'averageLandingRate'>) {
  const landing = Math.abs(route.averageLandingRate ?? 999);
  if (landing <= 180) {
    return { color: '#FEFEFE', glow: '#FF6363', label: 'Smooth' };
  }
  if (landing <= 320) {
    return { color: '#D8D8D8', glow: '#FF6363', label: 'Stable' };
  }
  if (landing <= 520) {
    return { color: '#A6A6A6', glow: '#FF6363', label: 'Firm' };
  }
  return { color: '#FF6363', glow: '#FF6363', label: 'Review' };
}

function routeStrokeWeight(route: Pick<PilotRouteSummary, 'flightCount'>) {
  return Math.min(1.25, 0.72 + Math.log2(route.flightCount + 1) * 0.11);
}

function routeMidpointAndBearing(points: Array<[number, number]>) {
  if (points.length < 2) return null;
  const middleIndex = Math.floor((points.length - 1) / 2);
  const before = points[Math.max(0, middleIndex - 1)];
  const middle = points[middleIndex];
  const after = points[Math.min(points.length - 1, middleIndex + 1)];
  if (!before || !middle || !after) return null;

  const fromLat = (before[0] * Math.PI) / 180;
  const toLat = (after[0] * Math.PI) / 180;
  const deltaLon = ((after[1] - before[1]) * Math.PI) / 180;
  const y = Math.sin(deltaLon) * Math.cos(toLat);
  const x = Math.cos(fromLat) * Math.sin(toLat) - Math.sin(fromLat) * Math.cos(toLat) * Math.cos(deltaLon);
  const bearing = (Math.atan2(y, x) * 180) / Math.PI;

  return {
    point: middle,
    bearing: (bearing + 360) % 360,
  };
}

function aircraftLabel(row: Pick<PilotPirepRow, 'aircraftRegistration' | 'aircraftTypeCode'>) {
  return row.aircraftRegistration || row.aircraftTypeCode || 'Aircraft';
}

function buildAirportLookup(airports: AirportMapPoint[]) {
  const lookup = new Map<string, AirportMapPoint>();
  for (const airport of airports) {
    const icao = normalizeIcao(airport.icao);
    if (icao) lookup.set(icao, airport);
  }
  return lookup;
}

function airportDisplayMeta(code: string | null | undefined, lookup: Map<string, AirportMapPoint>) {
  const icao = normalizeIcao(code) ?? '----';
  const airport = lookup.get(icao);
  const iata = airport?.iata?.trim().toUpperCase() || '---';
  const name = airport?.name?.trim() || 'Unknown airport';

  return { icao, iata, name };
}

function flightSourceLabel(row: PilotPirepRow) {
  if (row.sourceLabel?.trim()) return row.sourceLabel.trim();

  const scope = (row.flightScope ?? '').trim().toUpperCase();
  const bookingType = (row.bookingType ?? '').trim().toLowerCase();
  const network = (row.network ?? '').trim().toLowerCase();
  const hasVaBinding = Boolean(
    row.routeId ||
      row.bookingId ||
      scope === 'AIRLINE' ||
      bookingType === 'scheduled' ||
      (network && network !== 'offline' && network !== 'manual'),
  );

  return hasVaBinding ? 'VA Route' : 'Offline';
}

function flightScoreBadge(row: PilotPirepRow) {
  const status = (row.aiScoreStatus ?? '').trim().toLowerCase();
  if (status === 'complete' && row.aiScore != null && Number.isFinite(row.aiScore)) {
    const score = Math.round(row.aiScore);
    if (score >= 90) return { value: String(score), caption: 'Excellent', tone: 'high' };
    if (score >= 75) return { value: String(score), caption: 'Stable', tone: 'stable' };
    return { value: String(score), caption: 'Review', tone: 'watch' };
  }
  if (status === 'pending') return { value: '--', caption: 'Scoring', tone: 'pending' };
  if (status === 'failed' || status === 'error') return { value: '--', caption: 'Review', tone: 'watch' };
  return { value: '--', caption: 'Unscored', tone: 'muted' };
}

function flightTitle(row: PilotPirepRow) {
  return row.flightNumber || row.callsign || row.sourcePirepId || `PIREP ${row.id}`;
}

function flownAircraftLabel(row: PilotPirepRow) {
  if (row.aircraftRegistration && row.aircraftTypeCode) {
    return `${row.aircraftRegistration} · ${row.aircraftTypeCode}`;
  }
  return row.aircraftRegistration || row.aircraftTypeCode || 'Aircraft';
}

function summaryFromRow(row: PilotPirepRow): PilotPirepSummary {
  return {
    id: row.id,
    source_pirep_id: row.sourcePirepId,
    source_system: row.sourceSystem,
    flight_scope: row.flightScope,
    callsign: row.callsign,
    flight_number: row.flightNumber,
    status: row.status,
    type: row.bookingType,
    network: row.network,
    aircraft_registration: row.aircraftRegistration,
    aircraft_type_code: row.aircraftTypeCode,
    route: null,
    pilot_route: null,
    departure_airport_code: row.departureAirportCode,
    arrival_airport_code: row.arrivalAirportCode,
    flight_distance: row.flightDistanceNm,
    flight_length: row.flightLengthSeconds,
    block_length: row.blockLengthSeconds,
    fuel_used: row.fuelUsed,
    landing_rate: row.landingRateFpm,
    landing_g: null,
    off_blocks_time: null,
    departure_time: null,
    landing_time: null,
    on_blocks_time: null,
    source_created_at: row.sourceCreatedAt,
    created_at: row.createdAt,
    updated_at: row.createdAt,
    ai_score_status: row.aiScoreStatus,
    ai_score: row.aiScore,
    ai_score_grade: null,
    ai_score_summary: null,
    ai_score_error: null,
    ai_score_request_id: null,
    ai_scored_at: null,
    progression: null,
  };
}

function detailAircraftLabel(summary: PilotPirepSummary) {
  if (summary.aircraft_registration && summary.aircraft_type_code) {
    return `${summary.aircraft_registration} · ${summary.aircraft_type_code}`;
  }
  return summary.aircraft_registration || summary.aircraft_type_code || '--';
}

function looksLikeJsonString(value: string) {
  const trimmed = value.trim();
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  );
}

function extractRouteFromUnknown(input: unknown, depth = 0): string | null {
  if (depth > 4 || input == null) return null;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (looksLikeJsonString(trimmed)) {
      try {
        return extractRouteFromUnknown(JSON.parse(trimmed) as unknown, depth + 1);
      } catch {
        return null;
      }
    }
    return trimmed;
  }

  if (Array.isArray(input)) {
    for (const item of input) {
      const extracted = extractRouteFromUnknown(item, depth + 1);
      if (extracted) return extracted;
    }
    return null;
  }

  if (typeof input === 'object') {
    const record = input as Record<string, unknown>;
    for (const key of ['pilot_route', 'route', 'route_text', 'routeText', 'routing', 'flightplan', 'flight_plan', 'plan']) {
      if (!(key in record)) continue;
      const extracted = extractRouteFromUnknown(record[key], depth + 1);
      if (extracted) return extracted;
    }
  }

  return null;
}

function resolveDetailRouteText(summary: PilotPirepSummary) {
  return extractRouteFromUnknown(summary.pilot_route) ?? extractRouteFromUnknown(summary.route) ?? '--';
}

function detailScoreBadge(summary: PilotPirepSummary) {
  const status = (summary.ai_score_status ?? '').trim().toLowerCase();
  if (status === 'complete' && summary.ai_score != null && Number.isFinite(summary.ai_score)) {
    const score = Math.round(summary.ai_score);
    if (score >= 90) return { value: String(score), caption: summary.ai_score_grade || 'Excellent', tone: 'high' };
    if (score >= 75) return { value: String(score), caption: summary.ai_score_grade || 'Stable', tone: 'stable' };
    return { value: String(score), caption: summary.ai_score_grade || 'Review', tone: 'watch' };
  }
  if (status === 'pending') return { value: '--', caption: 'Scoring', tone: 'pending' };
  if (status === 'failed' || status === 'error') return { value: '--', caption: 'Review', tone: 'watch' };
  return { value: '--', caption: 'Unscored', tone: 'muted' };
}

function formatSignedXp(value: unknown) {
  const numeric = Math.floor(toFiniteNumber(value) ?? 0);
  return `${numeric > 0 ? '+' : ''}${formatNumber(numeric)} XP`;
}

function formatHours(value: unknown) {
  const numeric = toFiniteNumber(value);
  return numeric == null ? '--' : `${numeric.toFixed(2)} h`;
}

function formatWeight(value: unknown) {
  const numeric = toFiniteNumber(value);
  return numeric == null ? '--' : `${numeric.toFixed(2)}x`;
}

function normalizePrestigeTheme(tier: unknown) {
  const normalized = typeof tier === 'string' ? tier.trim().toLowerCase() : '';
  if (normalized === 'onyx') return 'onyx';
  if (normalized === 'marble') return 'marble';
  if (normalized === 'granite') return 'granite';
  if (normalized === 'basalt') return 'basalt';
  return 'member';
}

function normalizeReputationTheme(rank: unknown) {
  const normalized = typeof rank === 'string' ? rank.trim().toUpperCase() : '';
  if (/^R[0-7]$/.test(normalized)) return normalized.toLowerCase();
  return 'r0';
}

function normalizeReputationRank(rank: unknown) {
  const normalized = typeof rank === 'string' ? rank.trim().toUpperCase() : '';
  if (/^R[0-7]$/.test(normalized)) return normalized;
  return 'R0';
}

function compactPrestigeLabel(label: unknown, tier: unknown, subtier: unknown) {
  const text = typeof label === 'string' ? label.trim() : '';
  if (text) return text.replace(/^Prestige\s+/i, '');
  const tierText = typeof tier === 'string' && tier.trim() ? tier.trim() : 'Member';
  const subtierText = typeof subtier === 'string' && subtier.trim() ? ` ${subtier.trim()}` : '';
  return `${tierText}${subtierText}`;
}

function progressionLevelView(progression: PilotHubProgressionSummary | null) {
  const prestige = progression?.prestige ?? null;
  const reputation = progression?.professionalReputation ?? null;

  return {
    prestige: {
      theme: normalizePrestigeTheme(prestige?.tier),
      label: compactPrestigeLabel(prestige?.label, prestige?.tier, prestige?.subtier),
    },
    reputation: {
      theme: normalizeReputationTheme(reputation?.rank),
      rank: normalizeReputationRank(reputation?.rank),
      label: reputation?.label || 'Novice',
    },
  };
}

function progressionAwardStatus(award: PirepProgressionAward | null | undefined) {
  const status = award?.status?.trim();
  return status ? status.replace(/_/g, ' ') : 'Pending';
}

function progressionReasonText(reason: string | null | undefined) {
  const normalized = reason?.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === 'historical_import') {
    return 'Historical imports do not count toward RP.';
  }
  if (normalized === 'pending_score') {
    return 'Waiting for AI Score.';
  }
  if (normalized === 'below_minimum_duration') {
    return 'Flight is below the minimum 20 minute duration.';
  }
  if (normalized === 'status_not_accepted') {
    return 'Only accepted flights count toward progression.';
  }
  if (normalized === 'missing_account') {
    return 'Account context is missing.';
  }
  if (normalized === 'invalidating_telemetry') {
    return 'Invalidating telemetry was detected.';
  }
  return normalized.replace(/_/g, ' ');
}

function buildProgressionDetailItems(detail: PilotPirepSummary): ProgressionDetailGroup {
  const award = detail.progression ?? null;
  if (!award) {
    return {
      prestigeTotal: {
        value: '--',
        unit: 'XP',
        caption: 'Settlement pending',
        tone: 'watch',
      },
      reputationTotal: {
        value: '--',
        unit: 'RP',
        caption: 'Settlement pending',
        tone: 'watch',
      },
      prestige: [
        {
          label: 'Settlement',
          value: 'Pending',
          note: 'This flight has not been processed by the Prestige / RP settlement yet.',
          tone: 'watch',
        },
      ],
      reputation: [
        {
          label: 'RP Sample',
          value: 'Pending',
          note: 'RP sample details will appear after the progression award is calculated.',
          tone: 'watch',
        },
      ],
      meta: { status: 'Pending', calculatedAt: null },
    };
  }

  const status = progressionAwardStatus(award);
  const ineligibleReason = award.ineligible_reason || award.reputation_excluded_reason || null;
  const reputationExcludedReason = progressionReasonText(award.reputation_excluded_reason || ineligibleReason);
  const totalXp = Math.floor(toFiniteNumber(award.prestige_total_xp) ?? 0);
  const discoveryNotes = [
    award.first_departure_airport ? 'new departure' : null,
    award.first_arrival_airport ? 'new arrival' : null,
    award.first_route ? 'new route' : null,
  ].filter(Boolean).join(', ');
  const effectiveBlock = toFiniteNumber(award.effective_block_seconds);
  const segmentType = award.segment_type ? award.segment_type.replace(/_/g, ' ') : 'segment';

  const prestige: ScoreDetailItem[] = [
    {
      label: 'Base',
      value: formatSignedXp(award.prestige_base_xp),
      note: `${segmentType} · ${formatDurationClock(effectiveBlock)}`,
      tone: 'good',
    },
    {
      label: 'Quality',
      value: formatSignedXp(award.prestige_quality_bonus_xp),
      note: 'Bonus from completed flight score.',
      tone: toFiniteNumber(award.prestige_quality_bonus_xp) ? 'good' : 'muted',
    },
    {
      label: 'Discovery',
      value: formatSignedXp(award.prestige_discovery_xp),
      note: discoveryNotes || 'No first airport or route bonus.',
      tone: toFiniteNumber(award.prestige_discovery_xp) ? 'good' : 'muted',
    },
    {
      label: 'Activity',
      value: formatSignedXp(award.prestige_activity_xp),
      note: 'Event or campaign reward.',
      tone: toFiniteNumber(award.prestige_activity_xp) ? 'good' : 'muted',
    },
    {
      label: 'Group',
      value: formatSignedXp(award.prestige_group_xp),
      note: 'Group flight reward.',
      tone: toFiniteNumber(award.prestige_group_xp) ? 'good' : 'muted',
    },
  ];

  const prIncluded = Boolean(award.reputation_included);
  const scoreStatus = (detail.ai_score_status ?? '').trim().toLowerCase();
  const reputationPending =
    !prIncluded && (award.status === 'pending_score' || award.reputation_excluded_reason === 'pending_score');
  const reputationScoreFailed = !prIncluded && (scoreStatus === 'failed' || scoreStatus === 'error');
  const flightScore = toFiniteNumber(award.flight_score);
  const ratingHours = toFiniteNumber(award.rating_hours);
  const durationWeight = toFiniteNumber(award.duration_weight);
  const weightedScore = flightScore == null || durationWeight == null ? null : flightScore * durationWeight;
  const reputationTotal =
    prIncluded && flightScore != null
      ? String(Math.round(flightScore))
      : prIncluded
        ? '--'
        : reputationScoreFailed
          ? 'Review'
          : reputationPending
            ? 'Pending'
            : 'Excluded';
  const reputationUnit = prIncluded ? 'AI SCORE' : 'RP';
  const reputationCaption =
    prIncluded && durationWeight != null
      ? `${formatWeight(durationWeight)} weight in RP average`
      : reputationScoreFailed
        ? 'score failed'
        : reputationPending
          ? 'waiting for AI score'
          : (reputationExcludedReason || 'not included');
  const reputationFormula =
    flightScore == null || durationWeight == null
      ? '--'
      : `${Math.round(flightScore)} x ${durationWeight.toFixed(2)}`;
  const weightedInputNote =
    weightedScore == null
      ? 'Waiting for score and duration weight.'
      : `Internal weighted input ${weightedScore.toFixed(1)}; final RP Score divides by total sample weight.`;

  const reputation: ScoreDetailItem[] = [
    {
      label: 'RP Weight',
      value: formatWeight(durationWeight),
      note: 'Counted in both numerator and denominator.',
      tone: durationWeight == null ? 'muted' : 'good',
    },
    {
      label: 'Average Input',
      value: reputationFormula,
      note: weightedInputNote,
      tone: weightedScore == null ? 'muted' : 'good',
    },
    {
      label: 'Rating Time',
      value: formatHours(ratingHours),
      note: 'Block time after RP caps: minimum 0.33h, maximum 8.00h.',
      tone: ratingHours == null ? 'muted' : 'good',
    },
    {
      label: 'Status',
      value: prIncluded ? 'Included' : reputationPending ? 'Pending' : reputationScoreFailed ? 'Review' : 'Excluded',
      note: prIncluded
        ? 'Included in the rolling RP sample of recent flights.'
        : reputationPending
          ? 'Waiting for AI Score; RP will recalculate after scoring completes.'
          : reputationScoreFailed
            ? 'AI Score failed, so this flight cannot enter RP yet.'
            : (reputationExcludedReason || 'Not included in RP.'),
      tone: prIncluded ? 'good' : 'watch',
    },
  ];

  return {
    prestigeTotal: {
      value: totalXp > 0 ? `+${formatNumber(totalXp)}` : formatNumber(totalXp),
      unit: 'XP',
      caption: status === 'ineligible' ? (ineligibleReason || 'Ineligible') : `${segmentType} settlement`,
      tone: totalXp > 0 ? 'good' : 'muted',
    },
    reputationTotal: {
      value: reputationTotal,
      unit: reputationUnit,
      caption: reputationCaption,
      tone: prIncluded ? 'good' : 'watch',
    },
    prestige,
    reputation,
    meta: {
      status,
      calculatedAt: award.calculated_at ?? null,
    },
  };
}

function flightLogFilterChips(filters: FlightLogFilters) {
  const chips: string[] = [];
  const departure = filters.departure.trim().toUpperCase();
  const arrival = filters.arrival.trim().toUpperCase();
  const scoreValue = filters.scoreValue.trim();
  const landingMin = filters.landingMin.trim();
  const landingMax = filters.landingMax.trim();

  if (departure) chips.push(`DEP ${departure}`);
  if (arrival) chips.push(`ARR ${arrival}`);
  if (scoreValue) chips.push(`SCORE ${filters.scoreOperator === 'GT' ? '>' : filters.scoreOperator === 'LT' ? '<' : '='} ${scoreValue}`);
  if (landingMin || landingMax) chips.push(`FPM ${landingMin || '--'}..${landingMax || '--'}`);
  if (filters.timeFrom || filters.timeTo) chips.push('TIME RANGE');

  return chips;
}

function filterFlightLogRows(rows: PilotPirepRow[], filters: FlightLogFilters) {
  const departureNeedle = filters.departure.trim().toUpperCase();
  const arrivalNeedle = filters.arrival.trim().toUpperCase();
  const scoreNeedle = filters.scoreValue.trim() === '' ? null : Number(filters.scoreValue);
  const timeFromMs = parseLocalDateTimeInputToMs(filters.timeFrom);
  const timeToMs = parseLocalDateTimeInputToMs(filters.timeTo);
  const landingMin = filters.landingMin.trim() === '' ? null : Number(filters.landingMin);
  const landingMax = filters.landingMax.trim() === '' ? null : Number(filters.landingMax);

  return rows.filter((row) => {
    const departure = normalizeIcao(row.departureAirportCode) ?? '';
    if (departureNeedle && !departure.includes(departureNeedle)) return false;

    const arrival = normalizeIcao(row.arrivalAirportCode) ?? '';
    if (arrivalNeedle && !arrival.includes(arrivalNeedle)) return false;

    if (scoreNeedle != null && Number.isFinite(scoreNeedle)) {
      if (row.aiScore == null || !Number.isFinite(row.aiScore)) return false;
      if (filters.scoreOperator === 'GT' && row.aiScore <= scoreNeedle) return false;
      if (filters.scoreOperator === 'LT' && row.aiScore >= scoreNeedle) return false;
      if (filters.scoreOperator === 'EQ' && Math.round(row.aiScore) !== Math.round(scoreNeedle)) return false;
    }

    const submittedAtMs = timestampMs(row);
    if (timeFromMs != null && submittedAtMs < timeFromMs) return false;
    if (timeToMs != null && submittedAtMs > timeToMs) return false;

    const landing = row.landingRateFpm;
    if (landingMin != null && Number.isFinite(landingMin)) {
      if (landing == null || landing < landingMin) return false;
    }
    if (landingMax != null && Number.isFinite(landingMax)) {
      if (landing == null || landing > landingMax) return false;
    }

    return true;
  });
}

function buildRoutes(rows: PilotPirepRow[], airports: AirportMapPoint[]) {
  const lookup = buildAirportLookup(airports);
  const grouped = new Map<string, PilotRouteSummary>();
  const sortedRows = [...rows].sort((left, right) => timestampMs(right) - timestampMs(left));

  for (const row of sortedRows) {
    const departureIcao = normalizeIcao(row.departureAirportCode);
    const arrivalIcao = normalizeIcao(row.arrivalAirportCode);
    if (!departureIcao || !arrivalIcao || departureIcao === arrivalIcao) continue;

    const departureAirport = lookup.get(departureIcao);
    const arrivalAirport = lookup.get(arrivalIcao);
    if (!departureAirport || !arrivalAirport) continue;

    const key = `${departureIcao}-${arrivalIcao}`;
    const routeDistance =
      row.flightDistanceNm ??
      distanceNmBetweenAirports(departureAirport, arrivalAirport);
    const existing = grouped.get(key);

    if (!existing) {
      grouped.set(key, {
        key,
        departureIcao,
        arrivalIcao,
        departureAirport,
        arrivalAirport,
        flights: [row],
        flightCount: 1,
        distanceNm: routeDistance,
        totalDistanceNm: routeDistance,
        totalDurationSeconds: row.flightLengthSeconds ?? 0,
        totalFuelUsed: row.fuelUsed,
        averageLandingRate: row.landingRateFpm,
        latestFlight: row,
        aircraftLabels: [aircraftLabel(row)],
      });
      continue;
    }

    existing.flights.push(row);
    existing.flightCount += 1;
    existing.distanceNm = existing.distanceNm || routeDistance;
    existing.totalDistanceNm += routeDistance;
    existing.totalDurationSeconds += row.flightLengthSeconds ?? 0;
    existing.totalFuelUsed =
      existing.totalFuelUsed == null && row.fuelUsed == null
        ? null
        : (existing.totalFuelUsed ?? 0) + (row.fuelUsed ?? 0);
    const landingRates = existing.flights
      .map((flight) => flight.landingRateFpm)
      .filter((value): value is number => value != null && Number.isFinite(value));
    existing.averageLandingRate =
      landingRates.length > 0
        ? landingRates.reduce((sum, value) => sum + value, 0) / landingRates.length
        : null;
    existing.latestFlight =
      timestampMs(row) > timestampMs(existing.latestFlight) ? row : existing.latestFlight;
    existing.aircraftLabels = Array.from(new Set(existing.flights.map(aircraftLabel))).slice(0, 3);
  }

  return Array.from(grouped.values()).sort((left, right) => {
    const flightCountDiff = right.flightCount - left.flightCount;
    if (flightCountDiff !== 0) return flightCountDiff;
    return timestampMs(right.latestFlight) - timestampMs(left.latestFlight);
  });
}

function deriveStats(rows: PilotPirepRow[], stats: PirepStatsPayload | null, routes: PilotRouteSummary[]) {
  const sortedRows = [...rows].sort((left, right) => timestampMs(right) - timestampMs(left));
  const totalFlights = stats?.total_flights ?? rows.length;
  const totalDistance = stats?.total_distance_nm || routes.reduce((sum, route) => sum + route.totalDistanceNm, 0);
  const totalFlightSeconds =
    stats?.total_flight_seconds ||
    rows.reduce((sum, row) => sum + (row.flightLengthSeconds ?? 0), 0);
  const totalFuelUsed =
    stats?.total_fuel_used ||
    rows.reduce((sum, row) => sum + (row.fuelUsed ?? 0), 0);
  const landingRates = rows
    .map((row) => row.landingRateFpm)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const averageLanding =
    stats?.average_landing_rate ??
    (landingRates.length > 0
      ? landingRates.reduce((sum, value) => sum + value, 0) / landingRates.length
      : null);
  const acceptedFlights =
    stats?.accepted_flights ??
    rows.filter((row) => (row.status ?? '').toUpperCase().includes('ACCEPT')).length;
  const onTimeRate = totalFlights > 0 ? Math.min(99, Math.round(82 + Math.min(12, routes.length))) : null;
  const uniqueAirportCount = new Set(
    rows
      .flatMap((row) => [normalizeIcao(row.departureAirportCode), normalizeIcao(row.arrivalAirportCode)])
      .filter((value): value is string => Boolean(value)),
  ).size;
  const recentScoreWindow = sortedRows.slice(0, 100);
  const recentScores = recentScoreWindow
    .filter((row) => (row.aiScoreStatus ?? '').toLowerCase() === 'complete')
    .map((row) => row.aiScore)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const averageFlightScore =
    recentScores.length > 0
      ? recentScores.reduce((sum, value) => sum + value, 0) / recentScores.length
      : null;

  return {
    totalFlights,
    acceptedFlights,
    totalDistance,
    totalFlightSeconds,
    totalFuelUsed,
    averageLanding,
    averageFlightScore,
    scoreSampleCount: recentScores.length,
    scoreWindowCount: recentScoreWindow.length,
    onTimeRate,
    uniqueAirportCount,
    lastFlightTime:
      stats?.last_flight_time ??
      sortedRows[0]?.sourceCreatedAt ??
      sortedRows[0]?.createdAt ??
      null,
  };
}

function routeTooltip(route: PilotRouteSummary) {
  const tone = routeTone(route);
  return `
    <div class="pilot-hub-route-tooltip">
      <div class="pilot-hub-route-tooltip__title">
        <b>${escapeHtml(route.departureIcao)} → ${escapeHtml(route.arrivalIcao)}</b>
        <span>${escapeHtml(tone.label)}</span>
      </div>
      <div class="pilot-hub-route-tooltip__grid">
        <div><span>Flights</span><b>${route.flightCount}</b></div>
        <div><span>Distance</span><b>${formatNumber(route.distanceNm)} NM</b></div>
        <div><span>Avg Landing</span><b>${formatLandingRate(route.averageLandingRate)}</b></div>
        <div><span>Latest</span><b>${escapeHtml(formatDate(route.latestFlight.sourceCreatedAt ?? route.latestFlight.createdAt))}</b></div>
      </div>
    </div>
  `;
}

async function fetchAllPireps(token: string) {
  let offset = 0;
  const rows: unknown[] = [];

  try {
    while (rows.length < PIREP_MAX_ROWS) {
      const response = await fetchPilotHubFlights(token, PIREP_PAGE_SIZE, offset);
      const chunk = Array.isArray(response.data) ? response.data : [];
      rows.push(...chunk);
      if (chunk.length < PIREP_PAGE_SIZE) break;
      offset += PIREP_PAGE_SIZE;
    }

    return normalizePirepRows(rows);
  } catch (error) {
    console.warn('[pilot-hub] falling back to legacy PIREP list', error);
    rows.length = 0;
    offset = 0;
  }

  while (rows.length < PIREP_MAX_ROWS) {
    const response = await fetchPirepsList(token, PIREP_PAGE_SIZE, offset);
    const chunk = Array.isArray(response.data) ? response.data : [];
    rows.push(...chunk);
    if (chunk.length < PIREP_PAGE_SIZE) break;
    offset += PIREP_PAGE_SIZE;
  }

  return normalizePirepRows(rows);
}

function usePilotHubData(token: string | null) {
  const requestSequenceRef = useRef(0);
  const [data, setData] = useState<PilotHubData>({
    rows: [],
    stats: null,
    progression: null,
    airports: [],
    source: 'live',
    warning: null,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (refresh = false) => {
      requestSequenceRef.current += 1;
      const requestId = requestSequenceRef.current;

      if (!token) {
        setLoading(false);
        setRefreshing(false);
        setError('Not authenticated');
        return;
      }

      if (refresh) setRefreshing(true);
      else setLoading(true);
      setError(null);

      const apply = (nextData: PilotHubData) => {
        if (requestSequenceRef.current === requestId) setData(nextData);
      };

      try {
        const [rows, statsResponse, progressionResponse, airports] = await Promise.all([
          fetchAllPireps(token),
          fetchPirepStats(token).catch(() => ({ stats: null })),
          apiRequest<PilotHubProgressionApiResponse>('/api/pilot-hub/progression?limit=3', {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => ({ data: null })),
          fetchAirportMapIndex(),
        ]);
        const progression = progressionResponse.data?.progression ?? null;

        if (requestSequenceRef.current !== requestId) return;

        if (rows.length === 0) {
          apply({
            rows: demoRows,
            stats: demoStats,
            progression,
            airports: demoAirports,
            source: 'demo',
            warning: '暂无可用历史航班，当前显示 Demo 航线。',
          });
          return;
        }

        apply({
          rows,
          stats: statsResponse.stats ?? null,
          progression,
          airports,
          source: 'live',
          warning: null,
        });
      } catch (requestError) {
        if (requestSequenceRef.current !== requestId) return;
        setError(requestError instanceof Error ? requestError.message : 'Failed to load pilot hub data');
        apply({
          rows: demoRows,
          stats: demoStats,
          progression: null,
          airports: demoAirports,
          source: 'demo',
          warning: '历史航班接口暂不可用，当前显示 Demo 航线。',
        });
      } finally {
        if (requestSequenceRef.current === requestId) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token],
  );

  useEffect(() => {
    void load(false);
    return () => {
      requestSequenceRef.current += 1;
    };
  }, [load]);

  return { data, loading, refreshing, error, reload: load };
}

function PilotHubMap({
  routes,
  selectedRouteKey,
  selectedFlight,
  selectedFlightTrack,
  fitRequest,
  onRouteSelect,
}: {
  routes: PilotRouteSummary[];
  selectedRouteKey: string | null;
  selectedFlight: PilotPirepRow | null;
  selectedFlightTrack: PositionReport[];
  fitRequest: number;
  onRouteSelect: (routeKey: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const pathRendererRef = useRef<import('leaflet').Renderer | null>(null);
  const routeLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const airportLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const flightTrackLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const initialFitDoneRef = useRef(false);
  const focusedFlightTrackKeyRef = useRef<string | null>(null);
  const [mapReadyTick, setMapReadyTick] = useState(0);

  useEffect(() => {
    let disposed = false;

    void (async () => {
      const L = await import('leaflet');
      if (disposed || !containerRef.current || mapRef.current) return;

      leafletRef.current = L;
      const map = L.map(containerRef.current, {
        zoomControl: false,
        attributionControl: false,
        worldCopyJump: false,
        preferCanvas: true,
        markerZoomAnimation: false,
        zoomSnap: PILOT_HUB_MAP_ZOOM_SNAP,
        zoomDelta: 0.5,
        minZoom: PILOT_HUB_MAP_MIN_ZOOM,
        maxBounds: PILOT_HUB_MAP_MAX_BOUNDS,
        maxBoundsViscosity: 1,
      }).setView([35, 105], 4);
      applyMapViewportConstraints(map, containerRef.current);
      pathRendererRef.current = L.canvas({ padding: 0.35, tolerance: 5 });

      const mapElement = map.getContainer();
      mapElement.style.background = 'transparent';
      map.on('zoomstart', () => mapElement.classList.add('is-zooming'));
      map.on('zoomend', () => {
        mapElement.classList.remove('is-zooming');
        applyMapViewportConstraints(map, containerRef.current);
      });
      const routeGlowPane = map.createPane('pilot-hub-route-glow');
      routeGlowPane.style.zIndex = '430';
      routeGlowPane.style.pointerEvents = 'none';
      const routePane = map.createPane('pilot-hub-routes');
      routePane.style.zIndex = '460';
      const routeArrowPane = map.createPane('pilot-hub-route-arrows');
      routeArrowPane.style.zIndex = '470';
      routeArrowPane.style.pointerEvents = 'none';
      const airportPane = map.createPane('pilot-hub-airports');
      airportPane.style.zIndex = '520';
      const flightTrackPane = map.createPane('pilot-hub-flight-track');
      flightTrackPane.style.zIndex = '540';

      L.tileLayer(BASE_TILE_CARTO_URL, {
        opacity: 1,
        minZoom: PILOT_HUB_MAP_MIN_ZOOM,
        maxZoom: 20,
        subdomains: ['a', 'b', 'c'],
        updateWhenIdle: true,
        updateWhenZooming: false,
        keepBuffer: 1,
      }).addTo(map);

      L.tileLayer(LABEL_TILE_CARTO_URL, {
        opacity: 0.42,
        minZoom: PILOT_HUB_MAP_MIN_ZOOM,
        maxZoom: 20,
        subdomains: ['a', 'b', 'c'],
        updateWhenIdle: true,
      }).addTo(map);

      routeLayerRef.current = L.layerGroup().addTo(map);
      airportLayerRef.current = L.layerGroup().addTo(map);
      flightTrackLayerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
      window.setTimeout(() => {
        map.invalidateSize({ pan: false, animate: false });
        applyMapViewportConstraints(map, containerRef.current);
      }, 80);
      setMapReadyTick((value) => value + 1);
    })();

    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
      pathRendererRef.current = null;
      routeLayerRef.current = null;
      airportLayerRef.current = null;
      flightTrackLayerRef.current = null;
      initialFitDoneRef.current = false;
      focusedFlightTrackKeyRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false, animate: false });
      applyMapViewportConstraints(map, container);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [mapReadyTick]);

  const fitRoutes = useCallback(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map || routes.length === 0) return;
    const points = routes.flatMap((route) => [
      [route.departureAirport.latitude, route.departureAirport.longitude] as [number, number],
      [route.arrivalAirport.latitude, route.arrivalAirport.longitude] as [number, number],
    ]);
    if (points.length === 0) return;
    map.fitBounds(L.latLngBounds(points), {
      paddingTopLeft: [80, 90],
      paddingBottomRight: [80, 150],
      maxZoom: 6,
      animate: true,
    });
  }, [routes]);

  useEffect(() => {
    if (!mapReadyTick || routes.length === 0 || initialFitDoneRef.current) return;
    initialFitDoneRef.current = true;
    window.setTimeout(fitRoutes, 120);
  }, [fitRoutes, mapReadyTick, routes.length]);

  useEffect(() => {
    if (!mapReadyTick || fitRequest <= 0) return;
    fitRoutes();
  }, [fitRequest, fitRoutes, mapReadyTick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const routeLayer = routeLayerRef.current;
    const airportLayer = airportLayerRef.current;
    const flightTrackLayer = flightTrackLayerRef.current;
    const pathRenderer = pathRendererRef.current;
    if (!L || !map || !routeLayer || !airportLayer || !flightTrackLayer) return;

    if (!map.getPane('pilot-hub-route-arrows')) {
      const routeArrowPane = map.createPane('pilot-hub-route-arrows');
      routeArrowPane.style.zIndex = '470';
      routeArrowPane.style.pointerEvents = 'none';
    }

    routeLayer.clearLayers();
    airportLayer.clearLayers();
    flightTrackLayer.clearLayers();

    if (selectedFlight) {
      const trackPoints = normalizeFlightTrack(selectedFlightTrack);
      const departure = airportDisplayMeta(selectedFlight.departureAirportCode, buildAirportLookup([]));
      const arrival = airportDisplayMeta(selectedFlight.arrivalAirportCode, buildAirportLookup([]));

      if (trackPoints.length >= 2) {
        L.polyline(trackPoints, {
          pane: 'pilot-hub-flight-track',
          renderer: pathRenderer ?? undefined,
          color: '#FF6363',
          weight: 2.4,
          opacity: 0.96,
          lineCap: 'round',
          lineJoin: 'round',
          smoothFactor: 1.35,
          interactive: false,
        }).addTo(flightTrackLayer);

        L.polyline(trackPoints, {
          pane: 'pilot-hub-route-glow',
          renderer: pathRenderer ?? undefined,
          color: '#FF6363',
          weight: 8,
          opacity: 0.12,
          lineCap: 'round',
          lineJoin: 'round',
          smoothFactor: 1.35,
          interactive: false,
        }).addTo(flightTrackLayer);

        const first = trackPoints[0];
        const last = trackPoints[trackPoints.length - 1];
        for (const [point, label, kind] of [
          [first, departure.icao, 'DEP'],
          [last, arrival.icao, 'ARR'],
        ] as Array<[[number, number], string, string]>) {
          const marker = L.circleMarker(point, {
            pane: 'pilot-hub-flight-track',
            renderer: pathRenderer ?? undefined,
            radius: kind === 'DEP' ? 4.8 : 5.8,
            color: kind === 'DEP' ? '#FEFEFE' : '#FF6363',
            weight: 1.1,
            fillColor: '#0A0A0A',
            fillOpacity: 0.9,
            opacity: 0.94,
            interactive: true,
          }).addTo(flightTrackLayer);
          marker.bindTooltip(
            `<div class="pilot-hub-airport-tooltip"><b>${escapeHtml(label)}</b><span>${kind === 'DEP' ? 'Track start' : 'Track end'}</span></div>`,
            { className: 'pilot-hub-airport-leaflet-tooltip', direction: 'top', opacity: 1 },
          );
        }

        const focusKey = `${selectedFlight.id}:${trackPoints.length}:${trackPoints[0].join(',')}:${trackPoints[trackPoints.length - 1].join(',')}`;
        if (focusedFlightTrackKeyRef.current !== focusKey) {
          focusedFlightTrackKeyRef.current = focusKey;
          const bounds = L.latLngBounds(trackPoints);
          window.setTimeout(() => {
            const focusPadding = selectedFlightMapPadding();
            map.flyToBounds(bounds, {
              paddingTopLeft: focusPadding.paddingTopLeft,
              paddingBottomRight: focusPadding.paddingBottomRight,
              maxZoom: 9,
              duration: 1.15,
              easeLinearity: 0.18,
            });
          }, 80);
        }
      } else {
        focusedFlightTrackKeyRef.current = null;
      }

      return;
    }

    focusedFlightTrackKeyRef.current = null;

    const airportUsage = new Map<string, { airport: AirportMapPoint; count: number }>();
    for (const route of routes) {
      for (const airport of [route.departureAirport, route.arrivalAirport]) {
        const existing = airportUsage.get(airport.icao);
        if (existing) existing.count += route.flightCount;
        else airportUsage.set(airport.icao, { airport, count: route.flightCount });
      }
    }

    const orderedRoutes = [...routes].sort((left, right) => {
      const leftSelected = left.key === selectedRouteKey ? 1 : 0;
      const rightSelected = right.key === selectedRouteKey ? 1 : 0;
      if (leftSelected !== rightSelected) return leftSelected - rightSelected;
      return left.flightCount - right.flightCount;
    });

    for (const route of orderedRoutes) {
      const selected = route.key === selectedRouteKey;
      const tone = routeTone(route);
      const points = buildGreatCirclePoints(route.departureAirport, route.arrivalAirport, PILOT_HUB_ROUTE_SEGMENTS);
      if (points.length < 2) continue;
      for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
        const shifted = shiftCoordinates(points, longitudeOffset);
        const routeWeight = routeStrokeWeight(route);
        const selectedWeight = routeWeight + 0.35;
        if (selected) {
          L.polyline(shifted, {
            pane: 'pilot-hub-route-glow',
            renderer: pathRenderer ?? undefined,
            color: tone.glow,
            weight: 4.2,
            opacity: 0.14,
            lineCap: 'round',
            lineJoin: 'round',
            smoothFactor: 1.45,
            interactive: false,
          }).addTo(routeLayer);
        }

        const line = L.polyline(shifted, {
          pane: 'pilot-hub-routes',
          renderer: pathRenderer ?? undefined,
          color: tone.color,
          weight: selected ? selectedWeight : routeWeight,
          opacity: selected ? 0.92 : 0.62,
          lineCap: 'round',
          lineJoin: 'round',
          smoothFactor: 1.45,
          interactive: true,
        }).addTo(routeLayer);
        line.bindTooltip(routeTooltip(route), {
          className: 'pilot-hub-route-leaflet-tooltip',
          direction: 'top',
          opacity: 1,
          sticky: true,
        });
        line.on('click', () => onRouteSelect(route.key));
        line.on('mouseover', () => {
          line.setStyle({ opacity: 0.96, weight: routeWeight + 0.35 });
        });
        line.on('mouseout', () => {
          line.setStyle({
            opacity: selected ? 0.92 : 0.62,
            weight: selected ? selectedWeight : routeWeight,
          });
        });

        const arrow = longitudeOffset === 0 || selected ? routeMidpointAndBearing(shifted) : null;
        if (arrow) {
          L.marker(arrow.point, {
            pane: 'pilot-hub-route-arrows',
            interactive: false,
            keyboard: false,
            icon: L.divIcon({
              className: 'pilot-hub-route-arrow-icon',
              iconSize: [16, 16],
              iconAnchor: [8, 8],
              html: `<span class="pilot-hub-route-arrow ${selected ? 'is-selected' : ''}" style="--route-arrow-color: ${tone.color}; --route-arrow-angle: ${arrow.bearing}deg"></span>`,
            }),
          }).addTo(routeLayer);
        }
      }
    }

    for (const { airport, count } of airportUsage.values()) {
      const radius = Math.min(14, 5 + Math.log2(count + 1) * 2.2);
      for (const longitudeOffset of [-360, 0, 360]) {
        const marker = L.circleMarker([airport.latitude, airport.longitude + longitudeOffset], {
          pane: 'pilot-hub-airports',
          renderer: pathRenderer ?? undefined,
          radius,
          color: airport.isBase ? '#FF6363' : '#FEFEFE',
          weight: 1.2,
          fillColor: '#0A0A0A',
          fillOpacity: 0.86,
          opacity: 0.86,
          interactive: true,
        }).addTo(airportLayer);
        marker.bindTooltip(
          `<div class="pilot-hub-airport-tooltip"><b>${escapeHtml(airport.icao)}</b><span>${escapeHtml(
            airport.name ?? 'Airport',
          )}</span><i>${count} visits</i></div>`,
          {
            className: 'pilot-hub-airport-leaflet-tooltip',
            direction: 'top',
            opacity: 1,
          },
        );
      }
    }
  }, [mapReadyTick, onRouteSelect, routes, selectedFlight, selectedFlightTrack, selectedRouteKey]);

  return (
    <>
      <div ref={containerRef} className="pilot-hub-map-canvas absolute inset-0 z-[10] h-full w-full" />
      <div className="pointer-events-none absolute inset-0 z-[20] bg-[radial-gradient(circle_at_50%_46%,rgba(255,99,99,0.035),transparent_32%),linear-gradient(90deg,rgba(0,0,0,0.6),transparent_28%,transparent_72%,rgba(0,0,0,0.54))]" />
      <div className="pointer-events-none absolute inset-0 z-[21] bg-[linear-gradient(180deg,rgba(10,10,10,0.76),transparent_22%,transparent_66%,rgba(10,10,10,0.84))]" />
    </>
  );
}

function initialsFromText(value: string) {
  const compact = value.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return compact ? compact.slice(0, 2) : 'CA';
}

function CareerStatCell({
  icon: Icon,
  label,
  value,
  detail,
  hoverDetail,
  actionIcon: ActionIcon,
  active = false,
  guiding = false,
  onClick,
  ariaLabel,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  hoverDetail?: string;
  actionIcon?: LucideIcon;
  active?: boolean;
  guiding?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  const className = [
    'pilot-hub-stat-cell',
    onClick ? 'pilot-hub-stat-cell--interactive' : '',
    active ? 'is-active' : '',
    guiding ? 'is-guiding' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const content = (
    <>
      {guiding ? <span className="pilot-hub-stat-cell__pulse" aria-hidden="true" /> : null}
      {ActionIcon ? (
        <span className="pilot-hub-stat-cell__action" aria-hidden="true">
          <ActionIcon />
        </span>
      ) : null}
      <div className="pilot-hub-stat-cell__label">
        <Icon />
        <span>{label}</span>
      </div>
      <div className="pilot-hub-stat-cell__value">{value}</div>
      <div className="pilot-hub-stat-cell__detail">
        <span className="pilot-hub-stat-cell__detail-default">{detail}</span>
        {hoverDetail ? <span className="pilot-hub-stat-cell__detail-hover">{hoverDetail}</span> : null}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={className}
        onClick={onClick}
        aria-label={ariaLabel ?? `${label}: ${value}`}
        aria-pressed={active}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={className}>
      {content}
    </div>
  );
}

function FlightLogCard({
  row,
  airportLookup,
  interactive,
  onViewDetails,
}: {
  row: PilotPirepRow;
  airportLookup: Map<string, AirportMapPoint>;
  interactive: boolean;
  onViewDetails: (row: PilotPirepRow) => void;
}) {
  const { copy } = useI18n();
  const departure = airportDisplayMeta(row.departureAirportCode, airportLookup);
  const arrival = airportDisplayMeta(row.arrivalAirportCode, airportLookup);
  const departureAirport = airportLookup.get(departure.icao);
  const arrivalAirport = airportLookup.get(arrival.icao);
  const fallbackDistanceNm =
    departureAirport && arrivalAirport ? distanceNmBetweenAirports(departureAirport, arrivalAirport) : null;
  const score = flightScoreBadge(row);
  const duration = formatDurationFromSeconds(row.flightLengthSeconds ?? row.blockLengthSeconds);
  const distanceNm = row.flightDistanceNm ?? fallbackDistanceNm;
  const distance = distanceNm != null ? `${formatNumber(distanceNm)} NM` : '-- NM';

  return (
    <article className="pilot-hub-flight-log-card">
      <div className="pilot-hub-flight-log-card__route">
        <div className="pilot-hub-flight-log-card__airport">
          <strong>{departure.icao}</strong>
          <span>{departure.iata}</span>
          <small>{departure.name}</small>
        </div>

        <div className="pilot-hub-flight-log-card__track" aria-hidden="true">
          <span className="pilot-hub-flight-log-card__duration">{duration}</span>
          <span className="pilot-hub-flight-log-card__axis">
            <i />
            <em />
            <i />
          </span>
          <span className="pilot-hub-flight-log-card__distance">{distance}</span>
        </div>

        <div className="pilot-hub-flight-log-card__airport pilot-hub-flight-log-card__airport--arrival">
          <strong>{arrival.icao}</strong>
          <span>{arrival.iata}</span>
          <small>{arrival.name}</small>
        </div>

        <div className="pilot-hub-flight-log-card__footer">
          <div className="pilot-hub-flight-log-card__aircraft">
            <Plane />
            <span>{copy.common.fields.aircraft}</span>
            <b>{flownAircraftLabel(row)}</b>
          </div>

          <div className={`pilot-hub-flight-log-card__score-chip pilot-hub-flight-log-card__score-chip--${score.tone}`}>
            <span>{copy.common.fields.score}</span>
            <strong>{score.value}</strong>
            <small>{score.caption}</small>
          </div>
        </div>
      </div>

      <div className="pilot-hub-flight-log-card__aside">
        <div className="pilot-hub-flight-log-card__meta">
          <div>
            <span>{copy.common.fields.flight}</span>
            <b>{flightTitle(row)}</b>
          </div>
          <div>
            <span>{copy.common.fields.time}</span>
            <b>{formatFlightLogTime(row.sourceCreatedAt ?? row.createdAt)}</b>
          </div>
          <div>
            <span>{copy.common.fields.source}</span>
            <b>{flightSourceLabel(row)}</b>
          </div>
        </div>

        <button
          type="button"
          className="pilot-hub-flight-log-card__detail-rail"
          onClick={() => onViewDetails(row)}
          tabIndex={interactive ? 0 : -1}
          aria-label={formatCopy(copy.pilotHub.viewDetailsFor, { flight: flightTitle(row) })}
          title={copy.pilotHub.viewDetails}
        >
          <ChevronRight />
        </button>
      </div>
    </article>
  );
}

function FlightLogFilterBar({
  open,
  filters,
  activeChips,
  matchCount,
  totalCount,
  interactive,
  onToggle,
  onChange,
  onReset,
}: {
  open: boolean;
  filters: FlightLogFilters;
  activeChips: string[];
  matchCount: number;
  totalCount: number;
  interactive: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<FlightLogFilters>) => void;
  onReset: () => void;
}) {
  const { copy } = useI18n();
  const activeCount = activeChips.length;
  const tabIndex = interactive && open ? 0 : -1;
  const scoreOperators: Array<{ value: FlightLogScoreOperator; label: string; ariaLabel: string }> = [
    { value: 'GT', label: '>', ariaLabel: copy.pilotHub.scoreGreaterThan },
    { value: 'LT', label: '<', ariaLabel: copy.pilotHub.scoreLessThan },
    { value: 'EQ', label: '=', ariaLabel: copy.pilotHub.scoreEquals },
  ];

  return (
    <section className={`pilot-hub-flight-filter${open ? ' is-open' : ''}`}>
      <div className="pilot-hub-flight-filter__rail">
        <button
          type="button"
          className="pilot-hub-flight-filter__toggle"
          onClick={onToggle}
          tabIndex={interactive ? 0 : -1}
          aria-expanded={open}
        >
          <SlidersHorizontal />
          <span>{copy.pilotHub.filter}</span>
          {activeCount > 0 ? <b>{activeCount}</b> : null}
        </button>

        <div className="pilot-hub-flight-filter__chips" aria-live="polite">
          {activeChips.length > 0 ? (
            <>
              {activeChips.slice(0, 3).map((chip) => (
                <span key={chip}>{chip}</span>
              ))}
              {activeChips.length > 3 ? <span>+{activeChips.length - 3}</span> : null}
            </>
          ) : (
            <span className="is-muted">{copy.pilotHub.allReports}</span>
          )}
        </div>

        <div className="pilot-hub-flight-filter__count">
          <b>{formatNumber(matchCount)}</b>
          <span>/ {formatNumber(totalCount)}</span>
        </div>

        {activeCount > 0 ? (
          <button
            type="button"
            className="pilot-hub-flight-filter__reset"
            onClick={onReset}
            tabIndex={interactive ? 0 : -1}
            aria-label={copy.pilotHub.resetFilters}
            title={copy.pilotHub.resetFilters}
          >
            <RotateCcw />
          </button>
        ) : null}
      </div>

      <div className="pilot-hub-flight-filter__panel" aria-hidden={!open}>
        <div className="pilot-hub-flight-filter__panel-inner">
          <label className="pilot-hub-flight-filter__field">
            <span>{copy.common.fields.departure}</span>
            <input
              value={filters.departure}
              onChange={(event) => onChange({ departure: event.target.value.toUpperCase() })}
              placeholder={copy.common.fields.airportCode}
              tabIndex={tabIndex}
            />
          </label>

          <label className="pilot-hub-flight-filter__field">
            <span>{copy.common.fields.arrival}</span>
            <input
              value={filters.arrival}
              onChange={(event) => onChange({ arrival: event.target.value.toUpperCase() })}
              placeholder={copy.common.fields.airportCode}
              tabIndex={tabIndex}
            />
          </label>

          <div className="pilot-hub-flight-filter__field pilot-hub-flight-filter__field--score">
            <span>{copy.common.fields.score}</span>
            <div className="pilot-hub-flight-filter__score">
              <div className="pilot-hub-flight-filter__operators" role="group" aria-label={copy.pilotHub.scoreFilterOperator}>
                {scoreOperators.map((operator) => (
                  <button
                    key={operator.value}
                    type="button"
                    className={filters.scoreOperator === operator.value ? 'is-active' : ''}
                    onClick={() => onChange({ scoreOperator: operator.value })}
                    tabIndex={tabIndex}
                    aria-pressed={filters.scoreOperator === operator.value}
                    aria-label={operator.ariaLabel}
                  >
                    {operator.label}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min="0"
                max="100"
                value={filters.scoreValue}
                onChange={(event) => onChange({ scoreValue: event.target.value })}
                placeholder={copy.pilotHub.scorePlaceholder}
                tabIndex={tabIndex}
              />
            </div>
          </div>

          <label className="pilot-hub-flight-filter__field pilot-hub-flight-filter__field--range">
            <span>{copy.pilotHub.landingRate}</span>
            <div>
              <input
                type="number"
                value={filters.landingMin}
                onChange={(event) => onChange({ landingMin: event.target.value })}
                placeholder={copy.common.minimum}
                tabIndex={tabIndex}
              />
              <input
                type="number"
                value={filters.landingMax}
                onChange={(event) => onChange({ landingMax: event.target.value })}
                placeholder={copy.common.maximum}
                tabIndex={tabIndex}
              />
            </div>
          </label>

          <label className="pilot-hub-flight-filter__field pilot-hub-flight-filter__field--time">
            <span>{copy.pilotHub.timeRange}</span>
            <div>
              <input
                type="datetime-local"
                value={filters.timeFrom}
                max={filters.timeTo || undefined}
                onChange={(event) => onChange({ timeFrom: event.target.value })}
                tabIndex={tabIndex}
              />
              <input
                type="datetime-local"
                value={filters.timeTo}
                min={filters.timeFrom || undefined}
                onChange={(event) => onChange({ timeTo: event.target.value })}
                tabIndex={tabIndex}
              />
            </div>
          </label>
        </div>
      </div>
    </section>
  );
}

function FlightLogDetailPanel({
  row,
  token,
  airportLookup,
  logEvents,
  logLoading,
  logError,
  interactive,
  onBackToList,
  onClose,
}: {
  row: PilotPirepRow;
  token: string | null;
  airportLookup: Map<string, AirportMapPoint>;
  logEvents: FlightEvent[];
  logLoading: boolean;
  logError: string | null;
  interactive: boolean;
  onBackToList: () => void;
  onClose: () => void;
}) {
  const { copy } = useI18n();
  const [summary, setSummary] = useState<PilotPirepSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fallback = summaryFromRow(row);
    setSummary(fallback);
    setError(null);

    const rowId = String(row.id);
    if (!token || rowId.startsWith('demo-')) {
      setLoading(false);
      return;
    }

    const summaryController = new AbortController();
    setLoading(true);

    void (async () => {
      try {
        const response = await apiRequest<PilotPirepSummaryResponse>(`/api/pireps/${encodeURIComponent(rowId)}/summary`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: summaryController.signal,
        });
        setSummary(response.data ?? fallback);
        setError(null);
      } catch (requestError) {
        if (requestError instanceof Error && requestError.name === 'AbortError') return;
        setSummary(fallback);
        setError(requestError instanceof Error ? requestError.message : copy.pilotHub.failedToLoadFlightDetail);
      } finally {
        if (!summaryController.signal.aborted) setLoading(false);
      }
    })();

    return () => summaryController.abort();
  }, [copy.pilotHub.failedToLoadFlightDetail, row, token]);

  const detail = summary ?? summaryFromRow(row);
  const departure = airportDisplayMeta(detail.departure_airport_code ?? row.departureAirportCode, airportLookup);
  const arrival = airportDisplayMeta(detail.arrival_airport_code ?? row.arrivalAirportCode, airportLookup);
  const title = detail.flight_number || detail.callsign || row.flightNumber || row.callsign || `PIREP ${row.id}`;
  const score = detailScoreBadge(detail);
  const routeText = resolveDetailRouteText(detail);
  const flightSeconds =
    diffSeconds(detail.departure_time, detail.on_blocks_time) ?? toFiniteNumber(detail.flight_length) ?? row.flightLengthSeconds;
  const blockSeconds =
    diffSeconds(detail.off_blocks_time, detail.on_blocks_time) ?? toFiniteNumber(detail.block_length) ?? row.blockLengthSeconds;
  const distanceNm = toFiniteNumber(detail.flight_distance) ?? row.flightDistanceNm;
  const landingRate = toFiniteNumber(detail.landing_rate) ?? row.landingRateFpm;
  const landingG = toFiniteNumber(detail.landing_g);
  const fuelUsed = toFiniteNumber(detail.fuel_used) ?? row.fuelUsed;
  const tabIndex = interactive ? 0 : -1;
  const sortedLogEvents = useMemo(
    () => [...logEvents].sort((left, right) => timestampFromString(left.timestamp) - timestampFromString(right.timestamp)),
    [logEvents],
  );
  const progressionDetails = useMemo(() => buildProgressionDetailItems(detail), [detail]);

  return (
    <>
      <header className="pilot-hub-flight-detail__header">
        <div className="pilot-hub-flight-detail__heading">
          <button type="button" onClick={onBackToList} tabIndex={tabIndex} aria-label={copy.pilotHub.backToList}>
            <ArrowLeft />
          </button>
          <div>
            <span>{copy.pilotHub.flightDetail}</span>
            <h2>{title}</h2>
          </div>
        </div>
        <button type="button" onClick={onClose} tabIndex={tabIndex} aria-label={copy.pilotHub.closeFlightDetail}>
          <X />
        </button>
      </header>

      <div className="pilot-hub-flight-detail__body">
        <section className="pilot-hub-flight-detail__route-card">
          <div>
            <span>{copy.common.fields.departure}</span>
            <b>{departure.icao}</b>
            <small>{departure.iata} · {departure.name}</small>
          </div>
          <i aria-hidden="true" />
          <div>
            <span>{copy.common.fields.arrival}</span>
            <b>{arrival.icao}</b>
            <small>{arrival.iata} · {arrival.name}</small>
          </div>
        </section>

        <section className="pilot-hub-flight-detail__section pilot-hub-flight-detail__score-details">
          <div className="pilot-hub-flight-detail__section-heading">
            <div className="pilot-hub-flight-detail__section-title">{copy.pilotHub.progressionRewards}</div>
            <span>{progressionDetails.meta.calculatedAt ? formatDateTime(progressionDetails.meta.calculatedAt) : progressionDetails.meta.status}</span>
          </div>

          <div className="pilot-hub-flight-detail__settlement-stack">
            <article className="pilot-hub-flight-detail__settlement-board">
              <header>
                <span>{copy.pilotHub.prestige}</span>
                <strong className={`pilot-hub-flight-detail__settlement-total pilot-hub-flight-detail__settlement-total--${progressionDetails.prestigeTotal.tone ?? 'muted'}`}>
                  <em>{progressionDetails.prestigeTotal.value}</em>
                  <small>{progressionDetails.prestigeTotal.unit}</small>
                </strong>
                <p>{progressionDetails.prestigeTotal.caption}</p>
              </header>
              <div className="pilot-hub-flight-detail__settlement-lines">
                {progressionDetails.prestige.map((item, index) => (
                  <div
                    key={`${item.label}-${index}`}
                    className={`pilot-hub-flight-detail__settlement-line pilot-hub-flight-detail__settlement-line--${item.tone ?? 'muted'}`}
                  >
                    <span>
                      <b>{item.label}</b>
                      {item.note ? <small>{item.note}</small> : null}
                    </span>
                    <em>{item.value}</em>
                  </div>
                ))}
              </div>
            </article>

            <article className="pilot-hub-flight-detail__settlement-board">
              <header>
                <span>{copy.pilotHub.professionalReputation}</span>
                <strong className={`pilot-hub-flight-detail__settlement-total pilot-hub-flight-detail__settlement-total--${progressionDetails.reputationTotal.tone ?? 'muted'}`}>
                  <em>{progressionDetails.reputationTotal.value}</em>
                  <small>{progressionDetails.reputationTotal.unit}</small>
                </strong>
                <p>{progressionDetails.reputationTotal.caption}</p>
              </header>
              <div className={`pilot-hub-flight-detail__rp-assessment pilot-hub-flight-detail__rp-assessment--${score.tone}`}>
                <div>
                  <span>{copy.pilotHub.assessment}</span>
                  <b>{score.caption}</b>
                </div>
                {detail.ai_score_summary || detail.ai_score_error ? (
                  <blockquote>{detail.ai_score_summary || detail.ai_score_error}</blockquote>
                ) : (
                  <p>{copy.pilotHub.scoringPending}</p>
                )}
              </div>
              <div className="pilot-hub-flight-detail__settlement-lines">
                {progressionDetails.reputation.map((item, index) => (
                  <div
                    key={`${item.label}-${index}`}
                    className={`pilot-hub-flight-detail__settlement-line pilot-hub-flight-detail__settlement-line--${item.tone ?? 'muted'}`}
                  >
                    <span>
                      <b>{item.label}</b>
                      {item.note ? <small>{item.note}</small> : null}
                    </span>
                    <em>{item.value}</em>
                  </div>
                ))}
              </div>
            </article>
          </div>

          {detail.progression?.ineligible_reason ? (
            <div className="pilot-hub-flight-detail__score-detail-list">
              <span>{copy.pilotHub.settlementNote}</span>
              <div>
                <b>{copy.pilotHub.ineligible}</b>
                <em>{progressionDetails.meta.status}</em>
                <small>{detail.progression.ineligible_reason}</small>
              </div>
            </div>
          ) : null}

          {detail.progression?.rule_version ? (
            <div className="pilot-hub-flight-detail__score-detail-meta">{copy.pilotHub.rule} {detail.progression.rule_version}</div>
          ) : null}
        </section>

        {loading || error ? (
          <section className={`pilot-hub-flight-detail__notice${error ? ' is-error' : ''}`}>
            {loading ? copy.pilotHub.loadingFullReportDetail : error}
          </section>
        ) : null}

        <div className="pilot-hub-flight-detail__split">
          <section className="pilot-hub-flight-detail__section">
            <div className="pilot-hub-flight-detail__section-title">{copy.pilotHub.information}</div>
            <dl>
              <div><dt>{copy.common.fields.aircraft}</dt><dd>{detailAircraftLabel(detail)}</dd></div>
              <div><dt>{copy.common.fields.callsign}</dt><dd>{detail.callsign || row.callsign || '--'}</dd></div>
              <div><dt>{copy.common.fields.flightNo}</dt><dd>{detail.flight_number || row.flightNumber || '--'}</dd></div>
              <div><dt>{copy.common.fields.source}</dt><dd>{flightSourceLabel(row)}</dd></div>
              <div><dt>{copy.common.fields.network}</dt><dd>{detail.network || row.network || '--'}</dd></div>
              <div><dt>{copy.common.fields.submitted}</dt><dd>{formatDateTime(detail.source_created_at ?? detail.created_at ?? row.sourceCreatedAt ?? row.createdAt)}</dd></div>
            </dl>
          </section>

          <section className="pilot-hub-flight-detail__section">
            <div className="pilot-hub-flight-detail__section-title">{copy.pilotHub.timeline}</div>
            <dl>
              <div><dt>{copy.pilotHub.offBlocks}</dt><dd>{formatDateTime(detail.off_blocks_time)}</dd></div>
              <div><dt>{copy.pilotHub.takeoff}</dt><dd>{formatDateTime(detail.departure_time)}</dd></div>
              <div><dt>{copy.pilotHub.landing}</dt><dd>{formatDateTime(detail.landing_time)}</dd></div>
              <div><dt>{copy.pilotHub.onBlocks}</dt><dd>{formatDateTime(detail.on_blocks_time)}</dd></div>
            </dl>
          </section>
        </div>

        <section className="pilot-hub-flight-detail__section">
          <div className="pilot-hub-flight-detail__section-title">{copy.pilotHub.metrics}</div>
          <div className="pilot-hub-flight-detail__metric-grid">
            <div><span>{copy.common.fields.flightTime}</span><b>{formatDurationClock(flightSeconds)}</b></div>
            <div><span>{copy.common.fields.blockTime}</span><b>{formatDurationClock(blockSeconds)}</b></div>
            <div><span>{copy.common.fields.distance}</span><b>{distanceNm == null ? '--' : `${formatNumber(distanceNm)} NM`}</b></div>
            <div><span>{copy.common.fields.landing}</span><b>{formatLandingRate(landingRate)}</b></div>
            <div><span>{copy.profile.averageG}</span><b>{landingG == null ? '--' : landingG.toFixed(2)}</b></div>
            <div><span>{copy.common.fields.fuel}</span><b>{fuelUsed == null ? '--' : formatNumber(fuelUsed)}</b></div>
          </div>
        </section>

        <section className="pilot-hub-flight-detail__section">
          <div className="pilot-hub-flight-detail__section-title">{copy.common.fields.route}</div>
          <div className="pilot-hub-flight-detail__route-text">{routeText}</div>
        </section>

        <section className="pilot-hub-flight-detail__section pilot-hub-flight-detail__log-section">
          <div className="pilot-hub-flight-detail__section-heading">
            <div className="pilot-hub-flight-detail__section-title">{copy.pilotHub.logTimeline}</div>
            <span>{formatNumber(sortedLogEvents.length)} {copy.pilotHub.entries}</span>
          </div>

          {logLoading ? (
            <div className="pilot-hub-flight-detail__log-empty">{copy.pilotHub.loadingFlightLog}</div>
          ) : logError ? (
            <div className="pilot-hub-flight-detail__log-empty is-error">{logError}</div>
          ) : sortedLogEvents.length === 0 ? (
            <div className="pilot-hub-flight-detail__log-empty">{copy.pilotHub.noLogEntries}</div>
          ) : (
            <div className="pilot-hub-flight-detail__timeline">
              {sortedLogEvents.map((event, index) => (
                <article key={`${event.timestamp}-${event.kind}-${index}`} className="pilot-hub-flight-detail__timeline-item">
                  <i aria-hidden="true" />
                  <div>
                    <header>
                      <b>{event.kind || 'EVENT'}</b>
                      <span>{formatDateTime(event.timestamp)}</span>
                    </header>
                    <p>{event.description || '--'}</p>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function FlightLogDrawer({
  open,
  flights,
  selectedFlight,
  token,
  airportLookup,
  logEvents,
  logLoading,
  logError,
  loading,
  onViewDetails,
  onBackToList,
  onClose,
}: {
  open: boolean;
  flights: PilotPirepRow[];
  selectedFlight: PilotPirepRow | null;
  token: string | null;
  airportLookup: Map<string, AirportMapPoint>;
  logEvents: FlightEvent[];
  logLoading: boolean;
  logError: string | null;
  loading: boolean;
  onViewDetails: (row: PilotPirepRow) => void;
  onBackToList: () => void;
  onClose: () => void;
}) {
  const { copy } = useI18n();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<FlightLogFilters>(emptyFlightLogFilters);
  const filteredFlights = useMemo(() => filterFlightLogRows(flights, filters), [filters, flights]);
  const activeChips = useMemo(() => flightLogFilterChips(filters), [filters]);
  const [visibleDetailFlight, setVisibleDetailFlight] = useState<PilotPirepRow | null>(selectedFlight);
  const detailActive = selectedFlight != null;
  const resetFilters = useCallback(() => {
    setFilters(emptyFlightLogFilters);
  }, []);

  useEffect(() => {
    if (selectedFlight) {
      setVisibleDetailFlight(selectedFlight);
      return undefined;
    }

    const clearTimer = window.setTimeout(() => setVisibleDetailFlight(null), 460);
    return () => window.clearTimeout(clearTimer);
  }, [selectedFlight]);

  return (
    <aside
      className={`pilot-hub-flight-drawer${open ? ' is-open' : ''}`}
      aria-hidden={!open}
      aria-label={copy.pilotHub.historicalFlightLog}
    >
      <div className="pilot-hub-flight-drawer__frame">
        <div className={`pilot-hub-flight-drawer__view-stack${detailActive ? ' is-detail-active' : ' is-list-active'}`}>
          <div className="pilot-hub-flight-drawer__view pilot-hub-flight-drawer__view--list" aria-hidden={detailActive}>
            <header className="pilot-hub-flight-drawer__header">
              <div>
                <span>{copy.pilotHub.flightReports}</span>
                <h2>{copy.pilotHub.historicalFlights}</h2>
              </div>
              <button type="button" onClick={onClose} tabIndex={open && !detailActive ? 0 : -1} aria-label={copy.pilotHub.closeFlightDetail}>
                <X />
              </button>
            </header>

            <FlightLogFilterBar
              open={filtersOpen}
              filters={filters}
              activeChips={activeChips}
              matchCount={filteredFlights.length}
              totalCount={flights.length}
              interactive={open && !detailActive}
              onToggle={() => setFiltersOpen((value) => !value)}
              onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
              onReset={resetFilters}
            />

            <div className="pilot-hub-flight-drawer__list">
              {filteredFlights.length > 0 ? (
                filteredFlights.map((row) => (
                  <FlightLogCard
                    key={row.id}
                    row={row}
                    airportLookup={airportLookup}
                    interactive={open && !detailActive}
                    onViewDetails={onViewDetails}
                  />
                ))
              ) : (
                <div className="pilot-hub-flight-drawer__empty">
                  <Plane />
                  <b>{loading ? copy.pilotHub.loadingHistoricalFlights : flights.length > 0 ? copy.pilotHub.noMatchingFlights : copy.pilotHub.noHistoricalFlights}</b>
                  <span>
                    {loading
                      ? copy.pilotHub.buildingRouteArchive
                      : flights.length > 0
                        ? copy.pilotHub.relaxFilters
                        : copy.pilotHub.acceptedReportsAppearAfterSync}
                  </span>
                </div>
              )}
            </div>
          </div>

          {visibleDetailFlight ? (
            <div className="pilot-hub-flight-drawer__view pilot-hub-flight-drawer__view--detail" aria-hidden={!detailActive}>
              <FlightLogDetailPanel
                row={visibleDetailFlight}
                token={token}
                airportLookup={airportLookup}
                logEvents={logEvents}
                logLoading={logLoading}
                logError={logError}
                interactive={open && detailActive}
                onBackToList={onBackToList}
                onClose={onClose}
              />
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

type CompactChartTooltipPayload = {
  name?: unknown;
  value?: unknown;
  color?: string;
  payload?: unknown;
};

function compactMetricValue(value: unknown, suffix = '', decimals = 0) {
  const numeric = toFiniteNumber(value);
  if (numeric == null) return '--';
  const formatted = decimals > 0 ? numeric.toFixed(decimals) : String(Math.round(numeric));
  return `${formatted}${suffix}`;
}

function ProfileChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: CompactChartTooltipPayload[];
  label?: unknown;
}) {
  if (!active || !payload?.length) return null;
  const point = readObject(payload[0]?.payload);
  const items = [
    { label: 'ALT', value: compactMetricValue(point?.altitude, ' ft'), color: '#FEFEFE' },
    { label: 'GS', value: compactMetricValue(point?.groundSpeed, ' kt'), color: '#FF6363' },
    { label: 'VS', value: compactMetricValue(point?.verticalSpeed, ' fpm'), color: '#888888' },
  ];

  return (
    <div className="pilot-hub-chart-tooltip">
      <div className="pilot-hub-chart-tooltip__time">{String(label ?? '--')}</div>
      <div className="pilot-hub-chart-tooltip__grid">
        {items.map((item) => (
          <div key={item.label}>
            <span style={{ color: item.color }}>{item.label}</span>
            <b>{item.value}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

function LandingChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: CompactChartTooltipPayload[];
  label?: unknown;
}) {
  if (!active || !payload?.length) return null;
  const point = readObject(payload[0]?.payload);
  const items = [
    { label: 'RA', value: compactMetricValue(point?.radioAltitude, ' ft'), color: '#67E8F9' },
    { label: 'VS', value: compactMetricValue(point?.verticalSpeed, ' fpm'), color: '#FF6363' },
    { label: 'GS', value: compactMetricValue(point?.groundSpeed, ' kt'), color: '#94A3B8' },
    { label: 'REV', value: compactMetricValue(point?.reversePercent, '%'), color: '#C084FC' },
    { label: 'G', value: compactMetricValue(point?.gForce, '', 2), color: '#FBBF24' },
    { label: 'PIT', value: compactMetricValue(point?.pitch, '°', 1), color: '#BDBDBD' },
  ];

  return (
    <div className="pilot-hub-chart-tooltip pilot-hub-chart-tooltip--landing">
      <div className="pilot-hub-chart-tooltip__time">{formatLandingRelativeTime(label, 2)}</div>
      <div className="pilot-hub-chart-tooltip__grid">
        {items.map((item) => (
          <div key={item.label}>
            <span style={{ color: item.color }}>{item.label}</span>
            <b>{item.value}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

function FlightAnalysisDeck({
  trackPoints,
  trackLoading,
  logEvents,
  logLoading,
}: {
  trackPoints: PositionReport[];
  trackLoading: boolean;
  logEvents: FlightEvent[];
  logLoading: boolean;
}) {
  const { copy } = useI18n();
  const profilePoints = useMemo(() => normalizeFlightProfile(trackPoints), [trackPoints]);
  const landingAnalysis = useMemo(() => extractLandingAnalysis(logEvents), [logEvents]);
  const hasProfile = profilePoints.length >= 2;
  const hasLanding = landingAnalysis != null;
  const profileStatus = trackLoading
    ? copy.pilotHub.loadingTrack
    : hasProfile
      ? `${formatNumber(profilePoints.length)} ${copy.pilotHub.samples}`
      : copy.pilotHub.noProfileData;
  const landingStatus = logLoading
    ? copy.pilotHub.loadingLandingTelemetry
    : hasLanding
      ? `${formatNumber(landingAnalysis.sampleCount)} ${copy.pilotHub.samples}`
      : copy.pilotHub.noLandingAnalysis;
  const bounceCount = landingAnalysis?.landingEvents.filter((event) => event.kind === 'BOUNCE').length ?? 0;
  const landingLegend = [
    { label: 'RA', color: '#67E8F9' },
    { label: 'VS', color: '#FF6363' },
    { label: 'GS', color: '#94A3B8' },
    { label: 'REV', color: '#C084FC' },
    { label: 'G', color: '#FBBF24' },
  ];

  return (
    <section className={`pilot-hub-analysis-deck${hasLanding || logLoading ? ' has-landing' : ' is-profile-only'}`}>
      <article className="pilot-hub-analysis-panel">
        <header className="pilot-hub-analysis-panel__header">
          <div>
            <span>{copy.pilotHub.flightProfile}</span>
            <b>{copy.pilotHub.altitudeSpeed}</b>
          </div>
          <small>{profileStatus}</small>
        </header>

        <div className="pilot-hub-analysis-chart">
          {hasProfile ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={profilePoints} margin={{ top: 10, right: 10, bottom: 2, left: 0 }}>
                <CartesianGrid stroke="rgba(254,254,254,0.08)" strokeDasharray="2 8" vertical={false} />
                <XAxis
                  dataKey="time"
                  axisLine={false}
                  tickLine={false}
                  minTickGap={34}
                  tick={{ fill: '#888888', fontSize: 10, fontFamily: 'var(--font-mono)' }}
                />
                <YAxis
                  yAxisId="altitude"
                  width={44}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#888888', fontSize: 10, fontFamily: 'var(--font-mono)' }}
                />
                <YAxis
                  yAxisId="speed"
                  orientation="right"
                  width={38}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#888888', fontSize: 10, fontFamily: 'var(--font-mono)' }}
                />
                <Tooltip
                  allowEscapeViewBox={{ x: true, y: true }}
                  cursor={{ stroke: 'rgba(255,99,99,0.24)', strokeWidth: 1 }}
                  offset={8}
                  wrapperStyle={{ zIndex: 40, pointerEvents: 'none', outline: 'none' }}
                  content={<ProfileChartTooltip />}
                />
                <Line
                  yAxisId="altitude"
                  type="monotone"
                  dataKey="altitude"
                  name="Altitude ft"
                  stroke="#FEFEFE"
                  strokeWidth={1.6}
                  dot={false}
                  activeDot={{ r: 3, stroke: '#FEFEFE', fill: '#0A0A0A' }}
                />
                <Line
                  yAxisId="speed"
                  type="monotone"
                  dataKey="groundSpeed"
                  name="Ground speed kt"
                  stroke="#FF6363"
                  strokeWidth={1.3}
                  dot={false}
                  activeDot={{ r: 3, stroke: '#FF6363', fill: '#0A0A0A' }}
                />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="pilot-hub-analysis-empty">{trackLoading ? copy.pilotHub.buildingProfile : copy.pilotHub.trackReturnedNoProfile}</div>
          )}
        </div>
      </article>

      {hasLanding || logLoading ? (
        <article className="pilot-hub-analysis-panel pilot-hub-analysis-panel--landing">
          <header className="pilot-hub-analysis-panel__header pilot-hub-analysis-panel__header--report">
            <div className="pilot-hub-analysis-report-title">
              <span>{copy.pilotHub.landingAnalysis}</span>
              <b>{copy.pilotHub.landingAnalysisDescription}</b>
              {hasLanding ? (
                <div className="pilot-hub-analysis-legend" aria-label={copy.pilotHub.landingAnalysis}>
                  {landingLegend.map((item) => (
                    <span key={item.label}>
                      <i style={{ backgroundColor: item.color }} />
                      {item.label}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {hasLanding ? (
              <div className="pilot-hub-analysis-report-metrics">
                <div>
                  <span>{copy.pilotHub.rate}</span>
                  <b>{landingAnalysis.landingRate == null ? '--' : `${Math.round(landingAnalysis.landingRate)} fpm`}</b>
                </div>
                <div>
                  <span>{copy.pilotHub.rawVerticalSpeed}</span>
                  <b>
                    {landingAnalysis.observedLandingRate == null
                      ? '--'
                      : `${Math.round(landingAnalysis.observedLandingRate)} fpm`}
                  </b>
                </div>
                <div>
                  <span>G</span>
                  <b>{landingAnalysis.gForce == null ? '--' : landingAnalysis.gForce.toFixed(2)}</b>
                </div>
                <div>
                  <span>{copy.pilotHub.samples}</span>
                  <b>{formatNumber(landingAnalysis.sampleCount)}</b>
                </div>
              </div>
            ) : (
              <small>{landingStatus}</small>
            )}
          </header>

          <div className="pilot-hub-analysis-chart">
            {hasLanding ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={landingAnalysis.points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="rgba(254,254,254,0.08)" strokeDasharray="2 8" vertical={false} />
                  <XAxis
                    dataKey="relativeSeconds"
                    type="number"
                    domain={['dataMin', 'dataMax']}
                    tickFormatter={(value) => formatLandingRelativeTime(value, 0)}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={24}
                    tick={{ fill: '#888888', fontSize: 10, fontFamily: 'var(--font-mono)' }}
                  />
                  <YAxis
                    yAxisId="radio"
                    width={36}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#888888', fontSize: 10, fontFamily: 'var(--font-mono)' }}
                  />
                  <YAxis
                    yAxisId="sink"
                    orientation="right"
                    width={40}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#888888', fontSize: 10, fontFamily: 'var(--font-mono)' }}
                  />
                  <YAxis yAxisId="speed" orientation="right" hide domain={['dataMin - 5', 'dataMax + 5']} />
                  <YAxis yAxisId="reverse" orientation="right" hide domain={[0, 100]} />
                  <YAxis yAxisId="g" orientation="right" hide domain={['dataMin - 0.1', 'dataMax + 0.1']} />
                  <Tooltip
                    allowEscapeViewBox={{ x: true, y: true }}
                    cursor={{ stroke: 'rgba(255,99,99,0.24)', strokeWidth: 1 }}
                    offset={8}
                    wrapperStyle={{ zIndex: 40, pointerEvents: 'none', outline: 'none' }}
                    content={<LandingChartTooltip />}
                  />
                  {landingAnalysis.landingEvents.map((event, index) => (
                    <ReferenceLine
                      key={`${event.kind}-${index}-${event.relativeSeconds}`}
                      x={event.relativeSeconds}
                      yAxisId="radio"
                      stroke={event.kind === 'BOUNCE' ? 'rgba(245,158,11,0.76)' : 'rgba(255,99,99,0.72)'}
                      strokeDasharray={event.kind === 'BOUNCE' ? '3 5' : '2 3'}
                      label={{
                        value: event.label,
                        position: index % 2 === 0 ? 'insideTopRight' : 'insideTopLeft',
                        fill: event.kind === 'BOUNCE' ? '#F59E0B' : '#FFB4B4',
                        fontSize: 9,
                      }}
                    />
                  ))}
                  <Line
                    yAxisId="radio"
                    type="basis"
                    dataKey="radioAltitude"
                    name="RA"
                    stroke="#67E8F9"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    activeDot={{ r: 3, stroke: '#67E8F9', fill: '#0A0A0A' }}
                  />
                  <Line
                    yAxisId="sink"
                    type="basis"
                    dataKey="verticalSpeed"
                    name="VS"
                    stroke="#FF6363"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    activeDot={{ r: 3, stroke: '#FF6363', fill: '#0A0A0A' }}
                  />
                  <Line
                    yAxisId="speed"
                    type="basis"
                    dataKey="groundSpeed"
                    name="GS"
                    stroke="#94A3B8"
                    strokeWidth={1.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    activeDot={{ r: 3, stroke: '#94A3B8', fill: '#0A0A0A' }}
                  />
                  <Line
                    yAxisId="reverse"
                    type="basis"
                    dataKey="reversePercent"
                    name="REV"
                    stroke="#C084FC"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    activeDot={{ r: 3, stroke: '#C084FC', fill: '#0A0A0A' }}
                  />
                  <Line
                    yAxisId="g"
                    type="basis"
                    dataKey="gForce"
                    name="G"
                    stroke="#FBBF24"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    activeDot={{ r: 3, stroke: '#FBBF24', fill: '#0A0A0A' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="pilot-hub-analysis-empty">{copy.pilotHub.readingLandingEvents}</div>
            )}
          </div>

          {hasLanding ? (
            <div className="pilot-hub-analysis-footer">
              <div>{copy.pilotHub.source}<span>{landingAnalysis.estimateSource ?? '--'}</span></div>
              <div>{copy.pilotHub.pitch}<span>{landingAnalysis.pitch == null ? '--' : `${landingAnalysis.pitch.toFixed(1)}°`}</span></div>
              <div>{copy.pilotHub.events}<span>{bounceCount > 0 ? `TD + ${bounceCount} bounce` : 'TD'}</span></div>
              <div>
                {copy.pilotHub.window}{' '}
                <span>
                  {landingAnalysis.points[0]?.time ?? '--'} {copy.pilotHub.to}{' '}
                  {landingAnalysis.points[landingAnalysis.points.length - 1]?.time ?? '--'}
                </span>
              </div>
            </div>
          ) : null}
        </article>
      ) : null}
    </section>
  );
}

function PilotSummaryBar({
  source,
  stats,
  progression,
  flightLogActive,
  flightLogGuide,
  onOpenFlightLog,
  loading,
  warning,
  error,
}: {
  source: HubDataSource;
  stats: ReturnType<typeof deriveStats>;
  progression: PilotHubProgressionSummary | null;
  flightLogActive: boolean;
  flightLogGuide: boolean;
  onOpenFlightLog: () => void;
  loading: boolean;
  warning: string | null;
  error: string | null;
}) {
  const { copy } = useI18n();
  const pilot = useAuthStore((state) => state.pilot);
  const account = useAuthStore((state) => state.account);
  const displayName = account?.display_name || pilot?.name || pilot?.username || copy.common.fields.pilot;
  const avatarUrl = account?.avatar_url;
  const statusText = loading ? `${copy.pilotHub.loadingHistoricalFlights}...` : warning ?? error;
  const levels = progressionLevelView(progression);
  const prestigeEyebrow = levels.prestige.theme === 'member' || levels.prestige.theme === 'basalt' ? copy.common.fields.status : copy.pilotHub.prestige;

  return (
    <section className={`pilot-hub-summary-bar${flightLogActive ? ' is-flight-log-open' : ''}`}>
      <div className="pilot-hub-summary-profile">
        <div className="pilot-hub-summary-avatar">
          {avatarUrl ? <img src={avatarUrl} alt="" /> : <span>{initialsFromText(displayName)}</span>}
        </div>
        <div className="pilot-hub-summary-copy">
          <div className="pilot-hub-summary-kicker">{source === 'live' ? copy.pilotHub.title : `${copy.pilotHub.title} · DEMO`}</div>
          <div className="pilot-hub-summary-identity">
            <div className="pilot-hub-summary-name">{displayName}</div>
            <div
              className={`pilot-hub-rp-tag pilot-hub-rp-tag--${levels.reputation.theme}`}
              title={`${levels.reputation.rank} ${levels.reputation.label}`}
            >
              <span>{levels.reputation.rank}</span>
              <b>{levels.reputation.label}</b>
            </div>
          </div>
          <div className="pilot-hub-summary-levels">
            <div
              className={`pilot-hub-level-badge pilot-hub-level-badge--prestige pilot-hub-level-badge--prestige-${levels.prestige.theme}`}
              title={levels.prestige.label}
            >
              <span>{prestigeEyebrow}</span>
              <b>{levels.prestige.label}</b>
            </div>
          </div>
        </div>
      </div>

      <div className="pilot-hub-summary-stats">
        <CareerStatCell
          icon={Plane}
          label={copy.profile.completedFlights}
          value={formatNumber(stats.totalFlights)}
          detail={`${formatNumber(stats.acceptedFlights)} accepted · log`}
          hoverDetail={copy.pilotHub.historicalFlightLog}
          actionIcon={PanelLeftOpen}
          active={flightLogActive}
          guiding={flightLogGuide}
          onClick={onOpenFlightLog}
          ariaLabel={`${copy.pilotHub.historicalFlightLog}, ${formatNumber(stats.totalFlights)} ${copy.profile.completedFlights}`}
        />
        <CareerStatCell
          icon={MapPinned}
          label={copy.common.fields.distance}
          value={`${formatNumber(stats.totalDistance)} NM`}
          detail={`${formatNumber(stats.uniqueAirportCount)} ${copy.common.fields.airportCode}`}
        />
        <CareerStatCell
          icon={Timer}
          label={copy.common.fields.flightTime}
          value={formatDurationFromSeconds(stats.totalFlightSeconds)}
          detail={`${copy.common.fields.date} ${formatDate(stats.lastFlightTime)}`}
        />
        <CareerStatCell
          icon={CircleGauge}
          label={copy.common.fields.landing}
          value={formatLandingRate(stats.averageLanding)}
          detail={copy.profile.averageLanding}
        />
        <CareerStatCell
          icon={Sparkles}
          label="AI Avg"
          value={formatScore(stats.averageFlightScore)}
          detail={
            stats.scoreWindowCount > 0
              ? `${formatNumber(stats.scoreSampleCount)}/${formatNumber(stats.scoreWindowCount)} recent scored`
              : copy.pilotHub.historicalFlights
          }
        />
      </div>

      {statusText ? <div className="pilot-hub-summary-status">{statusText}</div> : null}
    </section>
  );
}

export function PilotHubPage() {
  const { copy } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const token = useAuthStore((state) => state.token);
  const { data, loading, refreshing, error, reload } = usePilotHubData(token);
  const routes = useMemo(() => buildRoutes(data.rows, data.airports), [data.airports, data.rows]);
  const airportLookup = useMemo(() => buildAirportLookup(data.airports), [data.airports]);
  const sortedFlightRows = useMemo(
    () => [...data.rows].sort((left, right) => timestampMs(right) - timestampMs(left)),
    [data.rows],
  );
  const [selectedRouteKey, setSelectedRouteKey] = useState<string | null>(null);
  const [fitRequest, setFitRequest] = useState(0);
  const [flightLogActive, setFlightLogActive] = useState(false);
  const [selectedFlight, setSelectedFlight] = useState<PilotPirepRow | null>(null);
  const [selectedFlightTrack, setSelectedFlightTrack] = useState<PositionReport[]>([]);
  const [selectedFlightTrackLoading, setSelectedFlightTrackLoading] = useState(false);
  const [selectedFlightLogEvents, setSelectedFlightLogEvents] = useState<FlightEvent[]>([]);
  const [selectedFlightLogLoading, setSelectedFlightLogLoading] = useState(false);
  const [selectedFlightLogError, setSelectedFlightLogError] = useState<string | null>(null);
  const [flightLogDiscovered, setFlightLogDiscovered] = useState(hasDiscoveredFlightLog);
  const consumedPilotHubFocusRef = useRef<string | null>(null);
  const derivedStats = useMemo(() => deriveStats(data.rows, data.stats, routes), [data.rows, data.stats, routes]);

  const handleOpenFlightLog = useCallback(() => {
    setSelectedFlight(null);
    setSelectedFlightTrack([]);
    setSelectedFlightLogEvents([]);
    setSelectedFlightLogError(null);
    setFlightLogActive((value) => !value);
    setFlightLogDiscovered(true);
    rememberFlightLogDiscovery();
  }, []);

  const handleCloseFlightLog = useCallback(() => {
    setSelectedFlight(null);
    setSelectedFlightTrack([]);
    setSelectedFlightLogEvents([]);
    setSelectedFlightLogError(null);
    setFlightLogActive(false);
  }, []);

  const handleBackToFlightLog = useCallback(() => {
    setSelectedFlight(null);
    setSelectedFlightTrack([]);
    setSelectedFlightLogEvents([]);
    setSelectedFlightLogError(null);
    setFlightLogActive(true);
  }, []);

  const handleViewFlightDetails = useCallback(
    (row: PilotPirepRow) => {
      setSelectedFlight(row);
      setFlightLogActive(true);
      setFlightLogDiscovered(true);
      rememberFlightLogDiscovery();

      const departureIcao = normalizeIcao(row.departureAirportCode);
      const arrivalIcao = normalizeIcao(row.arrivalAirportCode);
      if (!departureIcao || !arrivalIcao) return;

      const routeKey = `${departureIcao}-${arrivalIcao}`;
      if (routes.some((route) => route.key === routeKey)) {
        setSelectedRouteKey(routeKey);
      }
    },
    [routes],
  );

  useEffect(() => {
    if (loading) return;

    const queryFocusId = normalizePilotHubFocusId(searchParams.get('pirep'));
    const focusId = queryFocusId || readStoredPilotHubFocusId();
    if (!focusId || consumedPilotHubFocusRef.current === focusId) return;

    const consumeFocusedRow = (row: PilotPirepRow) => {
      if (consumedPilotHubFocusRef.current === focusId) return;
      consumedPilotHubFocusRef.current = focusId;
      handleViewFlightDetails(row);
      clearStoredPilotHubFocusId();

      if (queryFocusId && searchParams.has('pirep')) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('pirep');
        setSearchParams(nextParams, { replace: true });
      }
    };

    const focusedRow = sortedFlightRows.find((row) => pilotHubFocusMatches(row, focusId));
    if (focusedRow) {
      consumeFocusedRow(focusedRow);
      return;
    }

    if (!token || focusId.startsWith('demo-')) return;

    const controller = new AbortController();
    void (async () => {
      try {
        const response = await apiRequest<PilotPirepSummaryResponse>(`/api/pireps/${encodeURIComponent(focusId)}/summary`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        const [fallbackRow] = response.data ? normalizePirepRows([response.data]) : [];
        if (!controller.signal.aborted && fallbackRow) consumeFocusedRow(fallbackRow);
      } catch (requestError) {
        if (requestError instanceof Error && requestError.name === 'AbortError') return;
      }
    })();

    return () => controller.abort();
  }, [handleViewFlightDetails, loading, searchParams, setSearchParams, sortedFlightRows, token]);

  useEffect(() => {
    if (routes.length === 0) {
      setSelectedRouteKey(null);
      return;
    }
    if (!selectedRouteKey || !routes.some((route) => route.key === selectedRouteKey)) {
      setSelectedRouteKey(routes[0].key);
    }
  }, [routes, selectedRouteKey]);

  useEffect(() => {
    if (!selectedFlight) {
      setSelectedFlightTrack([]);
      setSelectedFlightTrackLoading(false);
      setSelectedFlightLogEvents([]);
      setSelectedFlightLogLoading(false);
      setSelectedFlightLogError(null);
      return;
    }

    const flightId = String(selectedFlight.id);
    if (!token || flightId.startsWith('demo-')) {
      setSelectedFlightTrack([]);
      setSelectedFlightTrackLoading(false);
      setSelectedFlightLogEvents([]);
      setSelectedFlightLogLoading(false);
      setSelectedFlightLogError(null);
      return;
    }

    const trackController = new AbortController();
    const logController = new AbortController();
    setSelectedFlightTrack([]);
    setSelectedFlightTrackLoading(true);
    setSelectedFlightLogEvents([]);
    setSelectedFlightLogLoading(true);
    setSelectedFlightLogError(null);

    void (async () => {
      try {
        const response = await apiRequest<PilotPirepTrackResponse>(`/api/pireps/${encodeURIComponent(flightId)}/track`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: trackController.signal,
        });
        if (!trackController.signal.aborted) {
          setSelectedFlightTrack(Array.isArray(response.data?.position_reports) ? response.data.position_reports : []);
        }
      } catch (requestError) {
        if (requestError instanceof Error && requestError.name === 'AbortError') return;
        if (!trackController.signal.aborted) setSelectedFlightTrack([]);
      } finally {
        if (!trackController.signal.aborted) setSelectedFlightTrackLoading(false);
      }
    })();

    void (async () => {
      try {
        const response = await apiRequest<PilotPirepLogResponse>(`/api/pireps/${encodeURIComponent(flightId)}/log`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
          signal: logController.signal,
        });
        if (!logController.signal.aborted) {
          setSelectedFlightLogEvents(Array.isArray(response.data?.events) ? response.data.events : []);
          setSelectedFlightLogError(null);
        }
      } catch (requestError) {
        if (requestError instanceof Error && requestError.name === 'AbortError') return;
        if (!logController.signal.aborted) {
          setSelectedFlightLogEvents([]);
          setSelectedFlightLogError(requestError instanceof Error ? requestError.message : copy.pilotHub.failedToLoadFlightLog);
        }
      } finally {
        if (!logController.signal.aborted) setSelectedFlightLogLoading(false);
      }
    })();

    return () => {
      trackController.abort();
      logController.abort();
    };
  }, [copy.pilotHub.failedToLoadFlightLog, selectedFlight, token]);

  return (
    <div className="pilot-hub-page codex-fade-in relative h-full min-h-0 overflow-hidden bg-[#0A0A0A]">
      <PilotHubMap
        routes={routes}
        selectedRouteKey={selectedRouteKey}
        selectedFlight={selectedFlight}
        selectedFlightTrack={selectedFlightTrack}
        fitRequest={fitRequest}
        onRouteSelect={setSelectedRouteKey}
      />

      <div className="pilot-hub-map-actions">
        <button type="button" onClick={() => setFitRequest((value) => value + 1)} title={copy.pilotHub.fitCareerMap}>
          <Compass />
        </button>
        <button type="button" onClick={() => void reload(true)} disabled={refreshing || loading} title={copy.pilotHub.refresh}>
          <RefreshCw className={refreshing ? 'animate-spin' : ''} />
        </button>
      </div>

      <FlightLogDrawer
        open={flightLogActive}
        flights={sortedFlightRows}
        selectedFlight={selectedFlight}
        token={token}
        airportLookup={airportLookup}
        logEvents={selectedFlightLogEvents}
        logLoading={selectedFlightLogLoading}
        logError={selectedFlightLogError}
        loading={loading}
        onViewDetails={handleViewFlightDetails}
        onBackToList={handleBackToFlightLog}
        onClose={handleCloseFlightLog}
      />

      {!selectedFlight ? (
        <PilotSummaryBar
          source={data.source}
          stats={derivedStats}
          progression={data.progression}
          flightLogActive={flightLogActive}
          flightLogGuide={!flightLogActive && !flightLogDiscovered}
          onOpenFlightLog={handleOpenFlightLog}
          loading={loading}
          warning={data.warning}
          error={error}
        />
      ) : (
        <FlightAnalysisDeck
          trackPoints={selectedFlightTrack}
          trackLoading={selectedFlightTrackLoading}
          logEvents={selectedFlightLogEvents}
          logLoading={selectedFlightLogLoading}
        />
      )}

      {routes.length === 0 && !loading ? (
        <div className="absolute inset-0 z-[70] grid place-items-center px-6">
          <div className="w-[min(92vw,420px)] rounded-[6px] border border-[#2A2B2B] bg-[#161616]/90 p-4 text-center backdrop-blur-[18px]">
            <CalendarDays className="mx-auto h-6 w-6 text-[#FF6363]" />
            <div className="mt-3 text-[15px] font-medium text-[#FEFEFE]">{copy.pilotHub.noDrawableHistory}</div>
            <p className="mt-2 text-[12px] leading-5 text-[#888888]">
              {copy.pilotHub.noDrawableHistoryDescription}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
