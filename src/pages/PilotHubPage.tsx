import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { GeoJsonLayer, IconLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { Layer, PickingInfo } from '@deck.gl/core';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  CircleGauge,
  Compass,
  MapPinned,
  Plane,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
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
import '@maptiler/sdk/dist/maptiler-sdk.css';
import { apiRequest } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import type { FlightEvent, PositionReport } from '@/stores/flight';
import { fetchAirportMapIndex } from '@/features/maps/api';
import { CARTO_DARK_BASE_TILE_URLS, CARTO_DARK_LABELS_TILE_URLS } from '@/features/maps/lib/cartoTiles';
import type { AirportMapPoint } from '@/features/maps/types';
import { fetchPilotHubFlights, fetchPilotHubPassport, fetchPirepStats, fetchPirepsList } from '@/features/pireps/api';
import { PilotStatisticsPanel } from '@/features/pireps/components/PilotStatisticsPanel';
import { paginateHistory } from '@/features/pireps/paginateHistory';
import type { StatisticsFlight } from '@/features/pireps/statistics';
import { recordTime } from '@/features/pireps/statistics';
import { PILOT_HUB_FOCUS_STORAGE_KEY, normalizePilotHubFocusId } from '@/features/pireps/pilotHubFocus';
import type {
  PilotHubPassportAirport,
  PilotHubPassportCountry,
  PilotHubPassportPayload,
  PirepStatsPayload,
} from '@/features/pireps/types';
import { collectNestedRecords, pickNestedNumber, pickNestedString } from '@/lib/nestedRecords';
import {
  buildGreatCirclePoints,
  distanceNmBetweenAirports,
  shiftCoordinates,
  unwrapRouteCoordinates,
} from '@/features/maps/lib/routeGeometry';
import { formatCopy, useI18n } from '@/i18n';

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
  passport: PilotHubPassportPayload | null;
  airports: AirportMapPoint[];
  source: HubDataSource;
  warning: string | null;
};

type PilotHubMode = 'flights' | 'passport' | 'stats' | 'medals';

class PilotHubMapBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.warn('[pilot-hub-gl] map render failed', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="pilot-hub-map-error pointer-events-none absolute left-4 top-4 z-[60] max-w-[min(520px,calc(100vw-32px))]">
          {`[render pilot hub map] ${this.state.error}`}
        </div>
      );
    }

    return this.props.children;
  }
}

type PilotHubMapTooltip = {
  x: number;
  y: number;
  html: string;
  className?: string;
};

type PilotHubRoutePathDatum = {
  id: string;
  route: PilotRouteSummary;
  path: Array<[number, number]>;
  color: [number, number, number, number];
  glowColor: [number, number, number, number];
  width: number;
  selected: boolean;
};

type PilotHubRouteArrowDatum = {
  id: string;
  position: [number, number];
  color: [number, number, number, number];
  bearing: number;
  selected: boolean;
};

type PilotHubAirportDatum = {
  id: string;
  airport: AirportMapPoint;
  count: number;
  position: [number, number];
  radius: number;
  base: boolean;
};

type PilotHubPassportAirportDatum = {
  id: string;
  airport: PilotHubPassportAirport;
  position: [number, number];
  radius: number;
  visitCount: number;
  recent: boolean;
  base: boolean;
  stampKind: 'DEP' | 'ARR' | 'BOTH' | null;
};

type PilotHubPassportCountryFeature = {
  type: 'Feature';
  geometry: Record<string, unknown>;
  properties: Record<string, unknown>;
};

type PilotHubPassportCountryBoundaryPathDatum = {
  id: string;
  path: Array<[number, number]>;
  supplemental: boolean;
};

type PilotHubPassportCountryBoundaryMaskDatum = {
  id: string;
  path: Array<[number, number]>;
};

type PilotPassportCountryEntry = {
  key: string;
  code: string;
  name: string;
  visited: boolean;
  airportCount: number;
  flightCount: number;
  firstVisitedAt: string | null;
  latestVisitedAt: string | null;
  airports: PilotHubPassportAirport[];
};

type PilotHubPassportStampDatum = {
  id: string;
  airport: PilotHubPassportAirport;
  position: [number, number];
  kind: 'DEP' | 'ARR' | 'BOTH';
  color: [number, number, number, number];
  size: number;
};

type PilotHubFlightEndpointDatum = {
  id: string;
  position: [number, number];
  label: string;
  kind: 'DEP' | 'ARR';
};

type PilotHubTrackPathDatum = {
  id: string;
  path: Array<[number, number]>;
  color: [number, number, number, number];
  glowColor: [number, number, number, number];
};

const EMPTY_DECK_LAYERS: Layer[] = [];
const PILOT_HUB_MAPTILER_KEY = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim() ?? '';
const PILOT_HUB_MAP_MIN_ZOOM = 2;
const PILOT_HUB_MAP_ZOOM_SNAP = 0.25;
const PILOT_HUB_MAP_TILE_SIZE = 256;
const PILOT_HUB_ROUTE_SEGMENTS = 48;
const PILOT_HUB_ROUTE_LONGITUDE_OFFSETS = [-360, 0, 360] as const;
const PILOT_HUB_SOUTH_TIBET_BOUNDARY_KEY = 'CNSOUTHTIBET';
const PILOT_HUB_SOUTH_TIBET_RESIDUAL_MAX_AREA = 0.12;
const PILOT_HUB_TAIWAN_DISPLAY_NAME = 'Taiwan, Province of China';
const PILOT_HUB_TAIWAN_COUNTRY_KEYS = new Set(['TW', 'TWN', 'TAIWAN', 'CNTW']);
const PILOT_HUB_ROUTE_ARROW_ATLAS = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <path fill="#fff" d="M12 2 22 22 12 17.4 2 22 12 2Z"/>
</svg>
`)}`;
const PILOT_HUB_ROUTE_ARROW_MAPPING = {
  arrow: {
    x: 0,
    y: 0,
    width: 24,
    height: 24,
    anchorX: 12,
    anchorY: 12,
    mask: true,
  },
};
const PILOT_HUB_PASSPORT_STAMP_ATLAS = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="72" height="24" viewBox="0 0 72 24">
  <g fill="#fff">
    <path d="M4 15.9 18.9 7.3l1 1.7-5.8 5.7 5.3 1.4-1.2 2.1-8.1-1.6-4.4 2.5L4 15.9Z"/>
    <path d="M30 7.5h3.7l4.8 7.4 6.4 1.7-.8 2.1-8-1.1-5.6-7.2H30V7.5Z"/>
    <path d="M52.2 4.8 60 9.5l7.8-4.7 1.4 2.4-5.9 4.4 3.4 6.4-2.5 1.3-4.2-5.8-4.2 5.8-2.5-1.3 3.4-6.4-5.9-4.4 1.4-2.4Z"/>
  </g>
</svg>
`)}`;
const PILOT_HUB_PASSPORT_STAMP_MAPPING = {
  DEP: {
    x: 0,
    y: 0,
    width: 24,
    height: 24,
    anchorX: 12,
    anchorY: 12,
    mask: true,
  },
  ARR: {
    x: 24,
    y: 0,
    width: 24,
    height: 24,
    anchorX: 12,
    anchorY: 12,
    mask: true,
  },
  BOTH: {
    x: 48,
    y: 0,
    width: 24,
    height: 24,
    anchorX: 12,
    anchorY: 12,
    mask: true,
  },
};
const PILOT_HUB_COUNTRY_CODE_ALIASES: Record<string, string[]> = {
  BE: ['BEL', 'BELGIUM'],
  BEL: ['BE', 'BELGIUM'],
  GB: ['GBR', 'UK', 'UNITED KINGDOM'],
  UK: ['GB', 'GBR', 'UNITED KINGDOM'],
  TW: ['TWN', 'TAIWAN', 'CN-TW'],
  HK: ['HKG', 'HONG KONG'],
  MO: ['MAC', 'MACAO', 'MACAU'],
  XK: ['KOS', 'KOSOVO'],
  GR: ['GRC', 'GREECE'],
  EL: ['GR', 'GRC', 'GREECE'],
};
const PILOT_HUB_PENDING_COUNTRY_PAGE_SIZE = 32;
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

const demoPassport: PilotHubPassportPayload = {
  summary: {
    visitedCountries: 5,
    visitedAirports: demoAirports.length,
    firstDepartureAirport: 'ZBAA',
    firstArrivalAirport: 'ZSPD',
    latestVisitedAirport: 'ZSPD',
  },
  countries: [
    { code: 'CN', name: 'China', airportCount: 5, flightCount: 9, firstVisitedAt: '2026-04-28T12:35:00Z', latestVisitedAt: '2026-05-21T08:00:00Z' },
    { code: 'HK', name: 'Hong Kong', airportCount: 1, flightCount: 2, firstVisitedAt: '2026-05-07T09:15:00Z', latestVisitedAt: '2026-05-09T15:40:00Z' },
    { code: 'JP', name: 'Japan', airportCount: 1, flightCount: 2, firstVisitedAt: '2026-05-18T04:55:00Z', latestVisitedAt: '2026-05-19T13:30:00Z' },
    { code: 'SG', name: 'Singapore', airportCount: 1, flightCount: 1, firstVisitedAt: '2026-05-20T02:15:00Z', latestVisitedAt: '2026-05-20T02:15:00Z' },
    { code: 'GB', name: 'United Kingdom', airportCount: 1, flightCount: 2, firstVisitedAt: '2026-05-12T01:10:00Z', latestVisitedAt: '2026-05-15T18:45:00Z' },
  ],
  airports: demoAirports.map((airport, index) => ({
    icao: airport.icao,
    iata: airport.iata,
    name: airport.name,
    countryCode: ['CN', 'CN', 'CN', 'CN', 'HK', 'JP', 'SG', 'GB'][index] ?? null,
    countryName: ['China', 'China', 'China', 'China', 'Hong Kong', 'Japan', 'Singapore', 'United Kingdom'][index] ?? null,
    latitude: airport.latitude,
    longitude: airport.longitude,
    visitCount: [8, 6, 2, 1, 2, 2, 1, 2][index] ?? 1,
    departureCount: [5, 3, 1, 1, 1, 1, 0, 1][index] ?? 0,
    arrivalCount: [3, 3, 1, 0, 1, 1, 1, 1][index] ?? 0,
    firstVisitedAt: demoRows[index]?.sourceCreatedAt ?? demoRows[0]?.sourceCreatedAt ?? null,
    latestVisitedAt: index === 1 ? demoRows[demoRows.length - 1]?.sourceCreatedAt ?? null : demoRows[Math.min(index + 3, demoRows.length - 1)]?.sourceCreatedAt ?? null,
    averageLandingRateFpm: index === 0 ? -182 : index === 1 ? -156 : index === 2 ? -219 : null,
    isFirstDeparture: airport.icao === 'ZBAA',
    isFirstArrival: airport.icao === 'ZSPD',
    isBase: airport.isBase,
  })),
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

function readArray(value: unknown): unknown[] | null {
  return Array.isArray(value) ? value : null;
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
  return recordTime(row) ?? Number.NEGATIVE_INFINITY;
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

function applyMapViewportConstraints(map: any, container: HTMLElement | null) {
  const minZoom = minZoomForMapContainer(container);
  map.setMinZoom?.(minZoom);
  if (map.getZoom?.() < minZoom) {
    map.setZoom?.(minZoom, { animate: false });
  }
}

function enablePilotHubMapGestures(map: any) {
  map.dragPan?.enable?.();
  map.scrollZoom?.enable?.();
  map.boxZoom?.enable?.();
  map.doubleClickZoom?.enable?.();
  map.keyboard?.enable?.();
  map.touchZoomRotate?.enable?.();
  map.touchZoomRotate?.disableRotation?.();
  map.dragRotate?.disable?.();
}

function deckColor(hex: string, alpha = 255): [number, number, number, number] {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
    alpha,
  ];
}

function deckPosition(lat: number, lon: number): [number, number] {
  return [lon, lat];
}

function latLonPathToDeckPath(points: Array<[number, number]>) {
  return points
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon))
    .map(([lat, lon]) => deckPosition(lat, lon));
}

function pilotHubMapStyle() {
  const style = {
    version: 8 as const,
    sources: {
      'pilot-hub-carto-base': {
        type: 'raster',
        tiles: CARTO_DARK_BASE_TILE_URLS,
        tileSize: PILOT_HUB_MAP_TILE_SIZE,
        attribution: '&copy; CARTO',
      },
      'pilot-hub-carto-labels': {
        type: 'raster',
        tiles: CARTO_DARK_LABELS_TILE_URLS,
        tileSize: PILOT_HUB_MAP_TILE_SIZE,
      },
    },
    layers: [
      {
        id: 'pilot-hub-background',
        type: 'background',
        paint: {
          'background-color': '#0A0A0A',
        },
      },
      {
        id: 'pilot-hub-carto-base',
        type: 'raster',
        source: 'pilot-hub-carto-base',
        minzoom: 0,
        paint: {
          'raster-opacity': 1,
        },
      },
      {
        id: 'pilot-hub-carto-labels',
        type: 'raster',
        source: 'pilot-hub-carto-labels',
        minzoom: 0,
        paint: {
          'raster-opacity': 0.42,
        },
      },
    ],
  };

  if (PILOT_HUB_MAPTILER_KEY) {
    return {
      ...style,
      glyphs: `https://api.maptiler.com/fonts/{fontstack}/{range}.pbf?key=${encodeURIComponent(PILOT_HUB_MAPTILER_KEY)}`,
    };
  }

  return style;
}

function setMapCanvasCursor(map: any, cursor: string) {
  const canvas = map?.getCanvas?.();
  if (canvas) canvas.style.cursor = cursor;
}

function mapTooltip(map: any, x: number, y: number, html: string, className?: string): PilotHubMapTooltip | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const rect = map?.getContainer?.()?.getBoundingClientRect?.();
  return {
    x: (rect?.left ?? 0) + x,
    y: (rect?.top ?? 0) + y,
    html,
    className,
  };
}

function passportCountryFeatureProperties(feature: PilotHubPassportCountryFeature) {
  return readObject(feature.properties) ?? {};
}

function passportCountryTooltip(feature: PilotHubPassportCountryFeature) {
  const properties = passportCountryFeatureProperties(feature);
  const code = readString(properties, 'code') ?? '--';
  const name = readString(properties, 'name') ?? code;
  const airportCount = readNumber(properties, 'airportCount') ?? 0;
  const flightCount = readNumber(properties, 'flightCount') ?? 0;
  const firstVisitedAt = readString(properties, 'firstVisitedAt');
  return `
    <div class="pilot-hub-airport-tooltip pilot-hub-passport-tooltip">
      <b>${escapeHtml(name)}</b>
      <span>${escapeHtml(code)}</span>
      <i>${formatNumber(airportCount)} airports · ${formatNumber(flightCount)} flights</i>
      <i>First ${escapeHtml(formatDate(firstVisitedAt))}</i>
    </div>
  `;
}

function passportAirportTooltip(airport: PilotHubPassportAirport) {
  return `
    <div class="pilot-hub-airport-tooltip pilot-hub-passport-tooltip">
      <b>${escapeHtml(passportAirportIcao(airport))}</b>
      <span>${escapeHtml(passportAirportName(airport))}</span>
      <i>${formatNumber(passportAirportVisitCount(airport))} visits · ${escapeHtml(passportAirportCountry(airport))}</i>
      <i>Latest ${escapeHtml(formatDate(passportAirportLatestVisitedAt(airport)))}</i>
    </div>
  `;
}

function passportStampLabel(kind: 'DEP' | 'ARR' | 'BOTH') {
  if (kind === 'BOTH') return 'FIRST DEP / ARR';
  return kind === 'DEP' ? 'FIRST DEPARTURE' : 'FIRST ARRIVAL';
}

function passportStampTooltip(stamp: PilotHubPassportStampDatum) {
  const firstDate = formatDate(passportAirportFirstVisitedAt(stamp.airport));
  return `
    <div class="pilot-hub-airport-tooltip pilot-hub-passport-tooltip">
      <b>${escapeHtml(passportStampLabel(stamp.kind))}</b>
      <span>${escapeHtml(passportAirportIcao(stamp.airport))} · ${escapeHtml(passportAirportName(stamp.airport))}</span>
      <i>${escapeHtml(firstDate)}</i>
    </div>
  `;
}

function pilotHubTooltipFromPick(map: any, info: PickingInfo | null, x: number, y: number) {
  const object = info?.object as
    | PilotHubRoutePathDatum
    | PilotHubAirportDatum
    | PilotHubPassportCountryFeature
    | PilotHubPassportAirportDatum
    | PilotHubPassportStampDatum
    | PilotHubFlightEndpointDatum
    | undefined;

  if (!object) {
    return null;
  }

  if ('route' in object) {
    return mapTooltip(map, x, y, routeTooltip(object.route), 'pilot-hub-gl-tooltip--route');
  }

  if ('properties' in object && readString(passportCountryFeatureProperties(object), 'passportLayer') === 'country') {
    return mapTooltip(map, x, y, passportCountryTooltip(object), 'pilot-hub-gl-tooltip--airport');
  }

  if ('visitCount' in object) {
    return mapTooltip(map, x, y, passportAirportTooltip(object.airport), 'pilot-hub-gl-tooltip--airport');
  }

  if ('kind' in object && 'airport' in object) {
    return mapTooltip(map, x, y, passportStampTooltip(object), 'pilot-hub-gl-tooltip--airport');
  }

  if ('airport' in object) {
    return mapTooltip(
      map,
      x,
      y,
      `<div class="pilot-hub-airport-tooltip"><b>${escapeHtml(object.airport.icao)}</b><span>${escapeHtml(
        object.airport.name ?? 'Airport',
      )}</span><i>${object.count} visits</i></div>`,
      'pilot-hub-gl-tooltip--airport',
    );
  }

  if ('kind' in object) {
    return mapTooltip(map, x, y, flightEndpointTooltip(object), 'pilot-hub-gl-tooltip--airport');
  }

  return null;
}

function stopDeckPointerEvent(info: PickingInfo) {
  const event = (info as { srcEvent?: unknown }).srcEvent;
  if (!event || typeof event !== 'object') return;

  const stoppable = event as {
    preventDefault?: () => void;
    stopPropagation?: () => void;
    srcEvent?: {
      preventDefault?: () => void;
      stopPropagation?: () => void;
    };
  };
  stoppable.preventDefault?.();
  stoppable.stopPropagation?.();
  stoppable.srcEvent?.preventDefault?.();
  stoppable.srcEvent?.stopPropagation?.();
}

function pilotHubFitPadding(topLeft: [number, number], bottomRight: [number, number]) {
  return {
    top: topLeft[1],
    right: bottomRight[0],
    bottom: bottomRight[1],
    left: topLeft[0],
  };
}

function fitDeckCoordinates(
  map: any,
  coordinates: Array<[number, number]>,
  options: {
    paddingTopLeft: [number, number];
    paddingBottomRight: [number, number];
    maxZoom: number;
    duration?: number;
  },
) {
  const valid = coordinates.filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
  if (!map || valid.length === 0) return;

  let west = valid[0][0];
  let east = valid[0][0];
  let south = valid[0][1];
  let north = valid[0][1];

  for (const [lon, lat] of valid.slice(1)) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }

  if (Math.abs(east - west) < 0.01) {
    west -= 0.2;
    east += 0.2;
  }
  if (Math.abs(north - south) < 0.01) {
    south -= 0.2;
    north += 0.2;
  }

  map.fitBounds?.(
    [
      [west, south],
      [east, north],
    ],
    {
      padding: pilotHubFitPadding(options.paddingTopLeft, options.paddingBottomRight),
      maxZoom: options.maxZoom,
      duration: options.duration ?? 900,
      essential: true,
    },
  );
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

  return {
    totalFlights,
    acceptedFlights,
    totalDistance,
    totalFlightSeconds,
    totalFuelUsed,
    averageLanding,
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

function flightEndpointTooltip(endpoint: PilotHubFlightEndpointDatum) {
  return `
    <div class="pilot-hub-airport-tooltip">
      <b>${escapeHtml(endpoint.label)}</b>
      <span>${endpoint.kind === 'DEP' ? 'Track start' : 'Track end'}</span>
    </div>
  `;
}

function buildPilotHubRouteDeckData(routes: PilotRouteSummary[], selectedRouteKey: string | null) {
  const paths: PilotHubRoutePathDatum[] = [];
  const arrows: PilotHubRouteArrowDatum[] = [];

  const orderedRoutes = [...routes].sort((left, right) => {
    const leftSelected = left.key === selectedRouteKey ? 1 : 0;
    const rightSelected = right.key === selectedRouteKey ? 1 : 0;
    if (leftSelected !== rightSelected) return leftSelected - rightSelected;
    return left.flightCount - right.flightCount;
  });

  for (const route of orderedRoutes) {
    const selected = route.key === selectedRouteKey;
    const tone = routeTone(route);
    const greatCircle = buildGreatCirclePoints(route.departureAirport, route.arrivalAirport, PILOT_HUB_ROUTE_SEGMENTS);
    if (greatCircle.length < 2) continue;

    for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
      const shifted = shiftCoordinates(greatCircle, longitudeOffset);
      const path = latLonPathToDeckPath(shifted);
      if (path.length < 2) continue;

      paths.push({
        id: `${route.key}:${longitudeOffset}`,
        route,
        path,
        color: deckColor(tone.color, selected ? 235 : 158),
        glowColor: deckColor(tone.glow, selected ? 46 : 18),
        width: routeStrokeWeight(route) + (selected ? 0.35 : 0),
        selected,
      });

      const arrow = longitudeOffset === 0 || selected ? routeMidpointAndBearing(shifted) : null;
      if (arrow) {
        arrows.push({
          id: `${route.key}:arrow:${longitudeOffset}`,
          position: deckPosition(arrow.point[0], arrow.point[1]),
          color: deckColor(tone.color, selected ? 235 : 168),
          bearing: arrow.bearing,
          selected,
        });
      }
    }
  }

  return { paths, arrows };
}

function buildPilotHubAirportDeckData(routes: PilotRouteSummary[]) {
  const airportUsage = new Map<string, { airport: AirportMapPoint; count: number }>();
  for (const route of routes) {
    for (const airport of [route.departureAirport, route.arrivalAirport]) {
      const existing = airportUsage.get(airport.icao);
      if (existing) existing.count += route.flightCount;
      else airportUsage.set(airport.icao, { airport, count: route.flightCount });
    }
  }

  const airports: PilotHubAirportDatum[] = [];
  for (const { airport, count } of airportUsage.values()) {
    const radius = Math.min(14, 5 + Math.log2(count + 1) * 2.2);
    for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
      const longitude = airport.longitude + longitudeOffset;
      airports.push({
        id: `${airport.icao}:${longitudeOffset}`,
        airport: longitudeOffset === 0 ? airport : { ...airport, displayLongitude: longitude },
        count,
        position: deckPosition(airport.latitude, longitude),
        radius,
        base: airport.isBase,
      });
    }
  }
  return airports;
}

function passportAirportRecord(airport: PilotHubPassportAirport): Record<string, unknown> {
  return airport as Record<string, unknown>;
}

function passportString(airport: PilotHubPassportAirport, ...keys: string[]) {
  return readString(passportAirportRecord(airport), ...keys);
}

function passportNumber(airport: PilotHubPassportAirport, ...keys: string[]) {
  return readNumber(passportAirportRecord(airport), ...keys);
}

function passportBoolean(airport: PilotHubPassportAirport, ...keys: string[]) {
  const record = passportAirportRecord(airport);
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value === 1;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
      if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
    }
  }
  return false;
}

function passportAirportIcao(airport: PilotHubPassportAirport) {
  return normalizeIcao(passportString(airport, 'icao', 'ICAO')) ?? '----';
}

function passportAirportName(airport: PilotHubPassportAirport) {
  return passportString(airport, 'name', 'airportName', 'airport_name') ?? 'Airport';
}

function passportAirportIata(airport: PilotHubPassportAirport) {
  return passportString(airport, 'iata', 'IATA')?.toUpperCase() ?? '---';
}

function passportAirportCountry(airport: PilotHubPassportAirport) {
  const code = passportString(airport, 'countryCode', 'country_code', 'iso2', 'iso2Code');
  const name = passportString(airport, 'countryName', 'country_name', 'country');
  return pilotHubCountryDisplayName(code, name);
}

function passportAirportPosition(airport: PilotHubPassportAirport): [number, number] | null {
  const latitude = passportNumber(airport, 'latitude', 'lat');
  const longitude = passportNumber(airport, 'longitude', 'lng', 'lon');
  if (latitude == null || longitude == null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return [latitude, longitude];
}

function passportAirportVisitCount(airport: PilotHubPassportAirport) {
  return Math.max(0, Math.round(passportNumber(airport, 'visitCount', 'visit_count', 'visits') ?? 0));
}

function passportAirportDepartureCount(airport: PilotHubPassportAirport) {
  return Math.max(0, Math.round(passportNumber(airport, 'departureCount', 'departure_count') ?? 0));
}

function passportAirportArrivalCount(airport: PilotHubPassportAirport) {
  return Math.max(0, Math.round(passportNumber(airport, 'arrivalCount', 'arrival_count') ?? 0));
}

function passportAirportLatestVisitedAt(airport: PilotHubPassportAirport) {
  return passportString(airport, 'latestVisitedAt', 'latest_visited_at', 'lastVisitedAt', 'last_visited_at');
}

function passportAirportFirstVisitedAt(airport: PilotHubPassportAirport) {
  return passportString(airport, 'firstVisitedAt', 'first_visited_at');
}

function passportAirportAverageLanding(airport: PilotHubPassportAirport) {
  return passportNumber(airport, 'averageLandingRateFpm', 'average_landing_rate_fpm', 'averageLandingRate', 'average_landing_rate');
}

function passportSummaryRecord(passport: PilotHubPassportPayload | null | undefined) {
  return readObject(passport?.summary) ?? {};
}

function passportSummaryNumber(passport: PilotHubPassportPayload | null | undefined, ...keys: string[]) {
  return readNumber(passportSummaryRecord(passport), ...keys);
}

function passportSummaryString(passport: PilotHubPassportPayload | null | undefined, ...keys: string[]) {
  return readString(passportSummaryRecord(passport), ...keys);
}

function passportVisitedCountries(passport: PilotHubPassportPayload | null | undefined) {
  return Math.max(0, Math.round(passportSummaryNumber(passport, 'visitedCountries', 'visited_countries') ?? passport?.countries?.length ?? 0));
}

function passportVisitedAirports(passport: PilotHubPassportPayload | null | undefined) {
  const airportsWithPosition = (passport?.airports ?? []).filter((airport) => passportAirportPosition(airport));
  return Math.max(0, Math.round(passportSummaryNumber(passport, 'visitedAirports', 'visited_airports') ?? airportsWithPosition.length));
}

function passportStampCount(passport: PilotHubPassportPayload | null | undefined) {
  return (passport?.airports ?? []).reduce((count, airport) => {
    return count + (passportAirportIsFirstDeparture(airport) ? 1 : 0) + (passportAirportIsFirstArrival(airport) ? 1 : 0);
  }, 0);
}

function passportLatestAirportLabel(passport: PilotHubPassportPayload | null | undefined) {
  const summaryLatest = passportSummaryString(passport, 'latestVisitedAirport', 'latest_visited_airport');
  if (summaryLatest) return summaryLatest.toUpperCase();
  const latest = [...(passport?.airports ?? [])].sort(
    (left, right) => timestampFromString(passportAirportLatestVisitedAt(right)) - timestampFromString(passportAirportLatestVisitedAt(left)),
  )[0];
  return latest ? passportAirportIcao(latest) : '--';
}

function passportAirportIsFirstDeparture(airport: PilotHubPassportAirport) {
  return passportBoolean(airport, 'isFirstDeparture', 'is_first_departure', 'firstDeparture', 'first_departure');
}

function passportAirportIsFirstArrival(airport: PilotHubPassportAirport) {
  return passportBoolean(airport, 'isFirstArrival', 'is_first_arrival', 'firstArrival', 'first_arrival');
}

function passportAirportIsBase(airport: PilotHubPassportAirport) {
  return passportBoolean(airport, 'isBase', 'is_base', 'base');
}

function passportAirportStampKind(airport: PilotHubPassportAirport): PilotHubPassportAirportDatum['stampKind'] {
  const firstDeparture = passportAirportIsFirstDeparture(airport);
  const firstArrival = passportAirportIsFirstArrival(airport);
  if (firstDeparture && firstArrival) return 'BOTH';
  if (firstDeparture) return 'DEP';
  if (firstArrival) return 'ARR';
  return null;
}

function passportAirportRecentlyVisited(airport: PilotHubPassportAirport) {
  const timestamp = timestampFromString(passportAirportLatestVisitedAt(airport));
  if (!Number.isFinite(timestamp)) return false;
  return Date.now() - timestamp <= 30 * 24 * 60 * 60 * 1000;
}

function passportCountryRecord(country: PilotHubPassportCountry) {
  return readObject(country) ?? {};
}

function passportCountryString(country: PilotHubPassportCountry, ...keys: string[]) {
  return readString(passportCountryRecord(country), ...keys);
}

function passportCountryNumber(country: PilotHubPassportCountry, ...keys: string[]) {
  return readNumber(passportCountryRecord(country), ...keys);
}

function normalizeCountryBoundaryKey(value: string | null | undefined) {
  return value?.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
}

function pilotHubCountryDisplayName(code: string | null | undefined, name: string | null | undefined) {
  const normalizedCode = normalizeCountryBoundaryKey(code);
  const normalizedName = normalizeCountryBoundaryKey(name);
  if ((normalizedCode && PILOT_HUB_TAIWAN_COUNTRY_KEYS.has(normalizedCode))
    || (normalizedName && PILOT_HUB_TAIWAN_COUNTRY_KEYS.has(normalizedName))) {
    return PILOT_HUB_TAIWAN_DISPLAY_NAME;
  }
  return name ?? code ?? '--';
}

function countryBoundaryKeysFromValues(values: Array<string | null | undefined>) {
  const keys = new Set<string>();
  for (const value of values) {
    const normalized = normalizeCountryBoundaryKey(value);
    if (!normalized) continue;
    keys.add(normalized);
    for (const alias of PILOT_HUB_COUNTRY_CODE_ALIASES[normalized] ?? []) {
      const normalizedAlias = normalizeCountryBoundaryKey(alias);
      if (normalizedAlias) keys.add(normalizedAlias);
    }
  }
  return keys;
}

function passportCountryBoundaryKeys(country: PilotHubPassportCountry) {
  return countryBoundaryKeysFromValues([
    passportCountryString(country, 'code', 'countryCode', 'country_code', 'iso2', 'iso2Code', 'iso_a2', 'isoA2'),
    passportCountryString(country, 'iso3', 'iso3Code', 'iso_a3', 'isoA3'),
    passportCountryString(country, 'name', 'countryName', 'country_name'),
  ]);
}

function countryBoundaryFeatureKeys(feature: PilotHubPassportCountryFeature) {
  const properties = readObject(feature.properties) ?? {};
  return countryBoundaryKeysFromValues([
    readString(properties, 'ISO_A2'),
    readString(properties, 'ISO_A2_EH'),
    readString(properties, 'WB_A2'),
    readString(properties, 'POSTAL'),
    readString(properties, 'iso_a2', 'iso2', 'code'),
    readString(properties, 'ISO_A3'),
    readString(properties, 'ISO_A3_EH'),
    readString(properties, 'ADM0_ISO'),
    readString(properties, 'iso_a3', 'iso3'),
    readString(properties, 'ADM0_A3'),
    readString(properties, 'ADM0_TLC'),
    readString(properties, 'GU_A3'),
    readString(properties, 'SU_A3'),
    readString(properties, 'BRK_A3'),
    readString(properties, 'SOV_A3'),
    readString(properties, 'NAME'),
    readString(properties, 'NAME_EN'),
    readString(properties, 'ADMIN'),
    readString(properties, 'BRK_NAME'),
    readString(properties, 'SOVEREIGNT'),
    readString(properties, 'name'),
  ]);
}

function countryBoundaryDisplayCode(feature: PilotHubPassportCountryFeature) {
  const properties = readObject(feature.properties) ?? {};
  const codes = [
    readString(properties, 'ISO_A2'),
    readString(properties, 'ISO_A2_EH'),
    readString(properties, 'WB_A2'),
    readString(properties, 'POSTAL'),
    readString(properties, 'iso_a2', 'iso2'),
    readString(properties, 'ISO_A3'),
    readString(properties, 'ISO_A3_EH'),
    readString(properties, 'ADM0_ISO'),
    readString(properties, 'iso_a3', 'iso3'),
    readString(properties, 'ADM0_A3'),
    readString(properties, 'ADM0_TLC'),
    readString(properties, 'GU_A3'),
    readString(properties, 'SU_A3'),
    readString(properties, 'BRK_A3'),
    readString(properties, 'SOV_A3'),
  ].map(normalizeCountryBoundaryKey).filter((code): code is string => Boolean(code) && code !== '99');

  for (const code of codes) {
    if (/^[A-Z]{2}$/.test(code)) return code;
  }
  if (codes.includes('GBR')) return 'GB';
  if (codes.includes('TWN')) return 'TW';
  if (codes.includes('KOS')) return 'XK';
  return null;
}

function countryBoundaryDisplayName(feature: PilotHubPassportCountryFeature, code: string) {
  const properties = readObject(feature.properties) ?? {};
  if (code === 'GB') return 'United Kingdom';
  return pilotHubCountryDisplayName(
    code,
    readString(properties, 'NAME_EN', 'ADMIN', 'NAME', 'BRK_NAME', 'SOVEREIGNT', 'name'),
  );
}

function naturalEarthCountryBoundaryFeatures(source: unknown) {
  return (readArray(readObject(source)?.features) ?? [])
    .flatMap((feature): PilotHubPassportCountryFeature[] => {
      const record = readObject(feature);
      const geometry = readObject(record?.geometry);
      if (!record || !isPassportGeoJsonGeometry(geometry)) return [];
      return [{
        type: 'Feature',
        geometry,
        properties: readObject(record.properties) ?? {},
      }];
    });
}

function isPassportGeoJsonGeometry(value: unknown): value is Record<string, unknown> {
  const record = readObject(value);
  if (!record) return false;
  const type = readString(record, 'type');
  return type === 'Polygon' || type === 'MultiPolygon';
}

function passportGeoJsonPolygons(geometry: Record<string, unknown>) {
  const type = readString(geometry, 'type');
  const coordinates = readArray(geometry.coordinates);
  if (!coordinates) return [];
  if (type === 'Polygon') return [coordinates];
  if (type === 'MultiPolygon') return coordinates;
  return [];
}

function passportCoordinatePair(value: unknown): [number, number] | null {
  const pair = readArray(value);
  const longitude = toFiniteNumber(pair?.[0]);
  const latitude = toFiniteNumber(pair?.[1]);
  return longitude == null || latitude == null ? null : [longitude, latitude];
}

function passportPolygonRing(polygon: unknown, ringIndex = 0) {
  const ring = readArray(readArray(polygon)?.[ringIndex]);
  if (!ring) return [];
  return ring
    .map(passportCoordinatePair)
    .filter((coordinate): coordinate is [number, number] => Boolean(coordinate));
}

function passportRingArea(ring: Array<[number, number]>) {
  if (ring.length < 3) return 0;
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const [x1, y1] = ring[index];
    const [x2, y2] = ring[(index + 1) % ring.length];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

function passportRingBounds(ring: Array<[number, number]>): [number, number, number, number] | null {
  if (ring.length === 0) return null;
  let west = Number.POSITIVE_INFINITY;
  let south = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;

  for (const [longitude, latitude] of ring) {
    west = Math.min(west, longitude);
    south = Math.min(south, latitude);
    east = Math.max(east, longitude);
    north = Math.max(north, latitude);
  }

  return [west, south, east, north];
}

function passportFeatureBounds(feature: PilotHubPassportCountryFeature): [number, number, number, number] | null {
  const bounds = passportGeoJsonPolygons(feature.geometry)
    .flatMap((polygon) => readArray(polygon) ?? [])
    .map((ring) => passportRingBounds(passportPolygonRing([ring])))
    .filter((value): value is [number, number, number, number] => Boolean(value));

  if (bounds.length === 0) return null;
  return bounds.reduce(
    (total, current) => [
      Math.min(total[0], current[0]),
      Math.min(total[1], current[1]),
      Math.max(total[2], current[2]),
      Math.max(total[3], current[3]),
    ],
    bounds[0],
  );
}

function passportBoundsOverlap(
  left: [number, number, number, number] | null,
  right: [number, number, number, number] | null,
  padding = 0,
) {
  if (!left || !right) return false;
  return left[0] <= right[2] + padding
    && left[2] >= right[0] - padding
    && left[1] <= right[3] + padding
    && left[3] >= right[1] - padding;
}

function passportRingCentroid(ring: Array<[number, number]>): [number, number] | null {
  if (ring.length === 0) return null;
  let twiceArea = 0;
  let centroidX = 0;
  let centroidY = 0;

  for (let index = 0; index < ring.length; index += 1) {
    const [x1, y1] = ring[index];
    const [x2, y2] = ring[(index + 1) % ring.length];
    const cross = x1 * y2 - x2 * y1;
    twiceArea += cross;
    centroidX += (x1 + x2) * cross;
    centroidY += (y1 + y2) * cross;
  }

  if (Math.abs(twiceArea) > 1e-9) {
    return [centroidX / (3 * twiceArea), centroidY / (3 * twiceArea)];
  }

  const sum = ring.reduce(
    (total, [longitude, latitude]) => [total[0] + longitude, total[1] + latitude] as [number, number],
    [0, 0] as [number, number],
  );
  return [sum[0] / ring.length, sum[1] / ring.length];
}

function passportRingContainsPoint(ring: Array<[number, number]>, point: [number, number]) {
  const [x, y] = point;
  let inside = false;
  for (let index = 0, previousIndex = ring.length - 1; index < ring.length; previousIndex = index, index += 1) {
    const [xi, yi] = ring[index];
    const [xj, yj] = ring[previousIndex];
    if ((yi > y) === (yj > y)) continue;
    const intersectionX = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (x < intersectionX) inside = !inside;
  }
  return inside;
}

function passportPolygonContainsPoint(polygon: unknown, point: [number, number]) {
  const exterior = passportPolygonRing(polygon);
  if (!passportRingContainsPoint(exterior, point)) return false;

  const rings = readArray(polygon) ?? [];
  for (let ringIndex = 1; ringIndex < rings.length; ringIndex += 1) {
    if (passportRingContainsPoint(passportPolygonRing(polygon, ringIndex), point)) return false;
  }
  return true;
}

function passportFeatureContainsPoint(feature: PilotHubPassportCountryFeature, point: [number, number]) {
  return passportGeoJsonPolygons(feature.geometry).some((polygon) => passportPolygonContainsPoint(polygon, point));
}

function passportBoundaryTokenHasSouthTibet(properties: Record<string, unknown>, ...keys: string[]) {
  return keys.some((key) => normalizeCountryBoundaryKey(readString(properties, key))?.includes(PILOT_HUB_SOUTH_TIBET_BOUNDARY_KEY));
}

function passportFeatureIncludesSouthTibet(feature: PilotHubPassportCountryFeature) {
  const properties = readObject(feature.properties) ?? {};
  return passportBoundaryTokenHasSouthTibet(properties, 'PASSPORT_BOUNDARY_INCLUDES', 'PASSPORT_BOUNDARY_OVERRIDE');
}

function passportFeatureRemovesSouthTibet(feature: PilotHubPassportCountryFeature) {
  const properties = readObject(feature.properties) ?? {};
  return passportBoundaryTokenHasSouthTibet(properties, 'PASSPORT_BOUNDARY_REMOVES', 'PASSPORT_BOUNDARY_REPAIR');
}

function passportPolygonTouchesSouthTibet(polygon: unknown, southTibetFeatures: PilotHubPassportCountryFeature[]) {
  const exterior = passportPolygonRing(polygon);
  const polygonBounds = passportRingBounds(exterior);
  const overlapsSupplementBounds = southTibetFeatures.some((feature) => passportBoundsOverlap(polygonBounds, passportFeatureBounds(feature), 0.02));
  if (overlapsSupplementBounds) return true;

  const samplePoints = [
    passportRingCentroid(exterior),
    ...exterior,
  ].filter((point): point is [number, number] => Boolean(point));

  return samplePoints.some((point) => southTibetFeatures.some((feature) => passportFeatureContainsPoint(feature, point)));
}

function splitSouthTibetResidualsFromFeature(
  feature: PilotHubPassportCountryFeature,
  southTibetFeatures: PilotHubPassportCountryFeature[],
): { feature: PilotHubPassportCountryFeature | null; residualPolygons: unknown[] } {
  if (!passportFeatureRemovesSouthTibet(feature) || southTibetFeatures.length === 0) {
    return { feature, residualPolygons: [] };
  }

  const geometryType = readString(feature.geometry, 'type');
  const polygons = passportGeoJsonPolygons(feature.geometry);
  if (polygons.length === 0) return { feature, residualPolygons: [] };

  const keptPolygons: unknown[] = [];
  const residualPolygons: unknown[] = [];

  polygons.forEach((polygon) => {
    const exterior = passportPolygonRing(polygon);
    const keep = passportRingArea(exterior) > PILOT_HUB_SOUTH_TIBET_RESIDUAL_MAX_AREA
      || !passportPolygonTouchesSouthTibet(polygon, southTibetFeatures);
    if (keep) {
      keptPolygons.push(polygon);
    } else {
      residualPolygons.push(polygon);
    }
  });

  if (residualPolygons.length === 0) return { feature, residualPolygons };
  if (keptPolygons.length === 0) return { feature: null, residualPolygons };

  return {
    feature: {
      ...feature,
      geometry: {
        ...feature.geometry,
        type: geometryType,
        coordinates: geometryType === 'Polygon' ? keptPolygons[0] : keptPolygons,
      },
    },
    residualPolygons,
  };
}

function cleanPassportCountryBoundaryFeatures(features: PilotHubPassportCountryFeature[]) {
  const southTibetFeatures = features.filter(passportFeatureIncludesSouthTibet);
  if (southTibetFeatures.length === 0) return features;

  const residualPolygons: unknown[] = [];
  const cleanedFeatures: PilotHubPassportCountryFeature[] = [];

  features.forEach((feature) => {
    const result = splitSouthTibetResidualsFromFeature(feature, southTibetFeatures);
    if (result.feature) cleanedFeatures.push(result.feature);
    residualPolygons.push(...result.residualPolygons);
  });

  if (residualPolygons.length > 0) {
    cleanedFeatures.push({
      type: 'Feature',
      geometry: {
        type: 'MultiPolygon',
        coordinates: residualPolygons,
      },
      properties: {
        ISO_A2: 'CN',
        ISO_A3: 'CHN',
        ADM0_A3: 'CHN',
        GU_A3: 'CHN',
        NAME: 'China',
        NAME_EN: 'China',
        ADMIN: 'China',
        PASSPORT_BOUNDARY_OVERRIDE: 'CN_SOUTH_TIBET_FILLER',
        PASSPORT_BOUNDARY_INCLUDES: 'CN_SOUTH_TIBET',
        PASSPORT_BOUNDARY_REPAIR: 'FILL_INDIA_RESIDUAL_GAPS',
      },
    });
  }

  return cleanedFeatures;
}

function passportCountryFeaturePropertiesFrom(country: PilotHubPassportCountry, sourceProperties?: Record<string, unknown> | null) {
  const code = passportCountryString(country, 'code', 'countryCode', 'country_code', 'iso2', 'iso2Code') ?? readString(sourceProperties ?? {}, 'code', 'iso2') ?? '--';
  const name = pilotHubCountryDisplayName(
    code,
    passportCountryString(country, 'name', 'countryName', 'country_name') ?? readString(sourceProperties ?? {}, 'name'),
  );
  return {
    ...(sourceProperties ?? {}),
    passportLayer: 'country',
    code,
    name,
    airportCount: passportCountryNumber(country, 'airportCount', 'airport_count', 'airports') ?? readNumber(sourceProperties ?? {}, 'airportCount', 'airport_count') ?? 0,
    flightCount: passportCountryNumber(country, 'flightCount', 'flight_count', 'flights') ?? readNumber(sourceProperties ?? {}, 'flightCount', 'flight_count') ?? 0,
    firstVisitedAt: passportCountryString(country, 'firstVisitedAt', 'first_visited_at') ?? readString(sourceProperties ?? {}, 'firstVisitedAt', 'first_visited_at'),
    latestVisitedAt: passportCountryString(country, 'latestVisitedAt', 'latest_visited_at') ?? readString(sourceProperties ?? {}, 'latestVisitedAt', 'latest_visited_at'),
  };
}

function passportCountryFeaturesFromCandidate(
  country: PilotHubPassportCountry,
  candidate: unknown,
): PilotHubPassportCountryFeature[] {
  const record = readObject(candidate);
  if (!record) return [];
  const type = readString(record, 'type');

  if (type === 'Feature') {
    const geometry = readObject(record.geometry);
    if (!isPassportGeoJsonGeometry(geometry)) return [];
    return [{
      type: 'Feature',
      geometry,
      properties: passportCountryFeaturePropertiesFrom(country, readObject(record.properties)),
    }];
  }

  if (type === 'FeatureCollection') {
    return (readArray(record.features) ?? [])
      .flatMap((feature) => passportCountryFeaturesFromCandidate(country, feature));
  }

  if (isPassportGeoJsonGeometry(record)) {
    return [{
      type: 'Feature',
      geometry: record,
      properties: passportCountryFeaturePropertiesFrom(country),
    }];
  }

  return [];
}

function passportCountryFeaturesFromBoundaryIndex(
  country: PilotHubPassportCountry,
  boundaryFeatures: PilotHubPassportCountryFeature[],
): PilotHubPassportCountryFeature[] {
  const requestedKeys = passportCountryBoundaryKeys(country);
  if (requestedKeys.size === 0) return [];

  const matches = boundaryFeatures.filter((feature) => {
      const featureKeys = countryBoundaryFeatureKeys(feature);
      for (const key of requestedKeys) {
        if (featureKeys.has(key)) return true;
      }
      return false;
    });
  const replacementMatches = matches.filter((feature) => readString(readObject(feature.properties) ?? {}, 'PASSPORT_BOUNDARY_REPLACEMENT'));
  const featuresToUse = replacementMatches.length > 0 ? replacementMatches : matches;

  return featuresToUse
    .map((feature) => ({
      type: 'Feature',
      geometry: feature.geometry,
      properties: passportCountryFeaturePropertiesFrom(country, readObject(feature.properties)),
    }));
}

function passportCountryFeatures(
  country: PilotHubPassportCountry,
  boundaryFeatures: PilotHubPassportCountryFeature[],
): PilotHubPassportCountryFeature[] {
  const record = passportCountryRecord(country);
  for (const candidate of [record.feature, record.geojson, record.boundary, record.geometry]) {
    const features = passportCountryFeaturesFromCandidate(country, candidate);
    if (features.length > 0) return features;
  }
  return passportCountryFeaturesFromBoundaryIndex(country, boundaryFeatures);
}

function collectDeckCoordinates(value: unknown, coordinates: Array<[number, number]>) {
  if (!Array.isArray(value)) return;
  const [longitude, latitude] = value;
  if (typeof longitude === 'number' && typeof latitude === 'number' && Number.isFinite(longitude) && Number.isFinite(latitude)) {
    coordinates.push([longitude, latitude]);
    return;
  }
  for (const child of value) collectDeckCoordinates(child, coordinates);
}

function passportCountryFeatureCoordinates(feature: PilotHubPassportCountryFeature) {
  const coordinates: Array<[number, number]> = [];
  collectDeckCoordinates(feature.geometry.coordinates, coordinates);
  return coordinates;
}

function deckCoordinatePair(value: unknown): [number, number] | null {
  const pair = readArray(value);
  const longitude = pair?.[0];
  const latitude = pair?.[1];
  return typeof longitude === 'number' && typeof latitude === 'number' && Number.isFinite(longitude) && Number.isFinite(latitude)
    ? [longitude, latitude]
    : null;
}

function passportCountryExteriorRings(feature: PilotHubPassportCountryFeature) {
  const type = readString(feature.geometry, 'type');
  const coordinates = readArray(feature.geometry.coordinates);
  const polygonCandidates = (type === 'MultiPolygon' ? coordinates : type === 'Polygon' && coordinates ? [coordinates] : []) ?? [];
  const rings: Array<Array<[number, number]>> = [];

  for (const polygonCandidate of polygonCandidates) {
    const exterior = readArray(readArray(polygonCandidate)?.[0]);
    if (!exterior) continue;
    const ring = exterior
      .map(deckCoordinatePair)
      .filter((coordinate): coordinate is [number, number] => Boolean(coordinate));
    if (ring.length >= 2) rings.push(ring);
  }

  return rings;
}

function passportCountryBoundaryCode(feature: PilotHubPassportCountryFeature) {
  const properties = passportCountryFeatureProperties(feature);
  return [
    readString(properties, 'code'),
    readString(properties, 'ISO_A2'),
    readString(properties, 'ISO_A2_EH'),
    readString(properties, 'WB_A2'),
    readString(properties, 'POSTAL'),
    readString(properties, 'iso_a2', 'iso2'),
    readString(properties, 'ISO_A3'),
    readString(properties, 'ISO_A3_EH'),
    readString(properties, 'ADM0_ISO'),
    readString(properties, 'iso_a3', 'iso3'),
    readString(properties, 'ADM0_A3'),
    readString(properties, 'ADM0_TLC'),
    readString(properties, 'GU_A3'),
    readString(properties, 'SU_A3'),
    readString(properties, 'BRK_A3'),
    readString(properties, 'SOV_A3'),
  ]
    .map(normalizeCountryBoundaryKey)
    .find((code): code is string => Boolean(code) && code !== '99') ?? null;
}

function passportCountryIsSupplement(feature: PilotHubPassportCountryFeature) {
  const properties = passportCountryFeatureProperties(feature);
  return Boolean(readString(properties, 'PASSPORT_BOUNDARY_OVERRIDE')) && !readString(properties, 'PASSPORT_BOUNDARY_REPLACEMENT');
}

function pointSegmentDistanceSq(point: [number, number], start: [number, number], end: [number, number]) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  if (dx === 0 && dy === 0) {
    const pointDx = point[0] - start[0];
    const pointDy = point[1] - start[1];
    return pointDx * pointDx + pointDy * pointDy;
  }
  const t = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy)));
  const projectionX = start[0] + t * dx;
  const projectionY = start[1] + t * dy;
  const pointDx = point[0] - projectionX;
  const pointDy = point[1] - projectionY;
  return pointDx * pointDx + pointDy * pointDy;
}

function segmentNearAnySegment(
  start: [number, number],
  end: [number, number],
  referenceSegments: Array<[[number, number], [number, number]]>,
  threshold = 0.06,
) {
  const midpoint: [number, number] = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const thresholdSq = threshold * threshold;
  return referenceSegments.some(([referenceStart, referenceEnd]) => (
    pointSegmentDistanceSq(midpoint, referenceStart, referenceEnd) <= thresholdSq
      || pointSegmentDistanceSq(start, referenceStart, referenceEnd) <= thresholdSq
      || pointSegmentDistanceSq(end, referenceStart, referenceEnd) <= thresholdSq
  ));
}

function pushPassportBoundaryPath(
  paths: PilotHubPassportCountryBoundaryPathDatum[],
  idPrefix: string,
  path: Array<[number, number]>,
  supplemental: boolean,
) {
  if (path.length < 2) return;
  for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
    paths.push({
      id: `${idPrefix}:${paths.length}:${longitudeOffset}`,
      path: path.map(([longitude, latitude]) => [longitude + longitudeOffset, latitude]),
      supplemental,
    });
  }
}

function pushPassportBoundaryMask(
  masks: PilotHubPassportCountryBoundaryMaskDatum[],
  idPrefix: string,
  start: [number, number],
  end: [number, number],
) {
  for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
    masks.push({
      id: `${idPrefix}:${masks.length}:${longitudeOffset}`,
      path: [
        [start[0] + longitudeOffset, start[1]],
        [end[0] + longitudeOffset, end[1]],
      ],
    });
  }
}

function buildPilotHubPassportCountryBoundaryPaths(countries: PilotHubPassportCountryFeature[]) {
  const paths: PilotHubPassportCountryBoundaryPathDatum[] = [];
  const masks: PilotHubPassportCountryBoundaryMaskDatum[] = [];
  const supplementSegmentsByCode = new Map<string, Array<[[number, number], [number, number]]>>();

  countries.forEach((feature) => {
    if (!passportCountryIsSupplement(feature)) return;
    const code = passportCountryBoundaryCode(feature);
    if (!code) return;
    const segments = supplementSegmentsByCode.get(code) ?? [];
    passportCountryExteriorRings(feature).forEach((ring) => {
      for (let index = 0; index < ring.length - 1; index += 1) {
        segments.push([ring[index], ring[index + 1]]);
      }
    });
    supplementSegmentsByCode.set(code, segments);
  });

  countries.forEach((feature, featureIndex) => {
    const code = passportCountryBoundaryCode(feature);
    const supplemental = passportCountryIsSupplement(feature);
    if (supplemental) return;

    const supplementSegments = code ? supplementSegmentsByCode.get(code) ?? [] : [];

    passportCountryExteriorRings(feature).forEach((ring, ringIndex) => {
      let currentPath: Array<[number, number]> = [];
      for (let index = 0; index < ring.length - 1; index += 1) {
        const start = ring[index];
        const end = ring[index + 1];
        const keepSegment = !segmentNearAnySegment(start, end, supplementSegments, 0.18);
        if (keepSegment) {
          if (currentPath.length === 0) currentPath.push(start);
          currentPath.push(end);
        } else {
          pushPassportBoundaryPath(paths, `${code ?? 'country'}:${featureIndex}:${ringIndex}`, currentPath, supplemental);
          pushPassportBoundaryMask(masks, `${code ?? 'country'}:seam:${featureIndex}:${ringIndex}:${index}`, start, end);
          currentPath = [];
        }
      }
      pushPassportBoundaryPath(paths, `${code ?? 'country'}:${featureIndex}:${ringIndex}`, currentPath, supplemental);
    });
  });

  return { paths, masks };
}

function passportCountryEntryKey(code: string | null | undefined, name: string | null | undefined) {
  return normalizeCountryBoundaryKey(code) ?? normalizeCountryBoundaryKey(name) ?? '--';
}

function passportCountryEntryCode(country: PilotHubPassportCountry) {
  return passportCountryString(country, 'code', 'countryCode', 'country_code', 'iso2', 'iso2Code', 'iso_a2', 'isoA2')
    ?? passportCountryString(country, 'iso3', 'iso3Code', 'iso_a3', 'isoA3')
    ?? '--';
}

function passportCountryEntryName(country: PilotHubPassportCountry) {
  const code = passportCountryEntryCode(country);
  return pilotHubCountryDisplayName(code, passportCountryString(country, 'name', 'countryName', 'country_name'));
}

function passportAirportCountryKey(airport: PilotHubPassportAirport) {
  return passportCountryEntryKey(
    passportString(airport, 'countryCode', 'country_code', 'iso2', 'iso_a2'),
    passportAirportCountry(airport),
  );
}

function buildPilotPassportCountryEntries(
  passport: PilotHubPassportPayload | null | undefined,
  boundaryFeatures: PilotHubPassportCountryFeature[],
) {
  const entries = new Map<string, PilotPassportCountryEntry>();

  for (const feature of boundaryFeatures) {
    const code = countryBoundaryDisplayCode(feature);
    if (!code) continue;
    const key = passportCountryEntryKey(code, null);
    if (entries.has(key)) continue;
    entries.set(key, {
      key,
      code,
      name: countryBoundaryDisplayName(feature, code),
      visited: false,
      airportCount: 0,
      flightCount: 0,
      firstVisitedAt: null,
      latestVisitedAt: null,
      airports: [],
    });
  }

  const airportsByCountry = new Map<string, PilotHubPassportAirport[]>();
  for (const airport of passport?.airports ?? []) {
    const key = passportAirportCountryKey(airport);
    const group = airportsByCountry.get(key) ?? [];
    group.push(airport);
    airportsByCountry.set(key, group);
  }

  for (const country of passport?.countries ?? []) {
    const code = passportCountryEntryCode(country);
    const name = passportCountryEntryName(country);
    const key = passportCountryEntryKey(code, name);
    const countryAirports = airportsByCountry.get(key) ?? [];
    const existing = entries.get(key);
    entries.set(key, {
      key,
      code,
      name,
      visited: true,
      airportCount: Math.max(
        0,
        Math.round(passportCountryNumber(country, 'airportCount', 'airport_count', 'airports') ?? countryAirports.length),
      ),
      flightCount: Math.max(0, Math.round(passportCountryNumber(country, 'flightCount', 'flight_count', 'flights') ?? 0)),
      firstVisitedAt: passportCountryString(country, 'firstVisitedAt', 'first_visited_at'),
      latestVisitedAt: passportCountryString(country, 'latestVisitedAt', 'latest_visited_at'),
      airports: countryAirports,
      ...(existing ? { code: existing.code === '--' ? code : existing.code, name } : {}),
    });
  }

  for (const [key, airports] of airportsByCountry.entries()) {
    if (entries.get(key)?.visited) continue;
    const firstAirport = airports[0];
    entries.set(key, {
      key,
      code: passportString(firstAirport, 'countryCode', 'country_code', 'iso2', 'iso_a2') ?? key,
      name: passportAirportCountry(firstAirport),
      visited: true,
      airportCount: airports.length,
      flightCount: airports.reduce((sum, airport) => sum + passportAirportVisitCount(airport), 0),
      firstVisitedAt: airports
        .map(passportAirportFirstVisitedAt)
        .filter(Boolean)
        .sort((left, right) => timestampFromString(left) - timestampFromString(right))[0] ?? null,
      latestVisitedAt: airports
        .map(passportAirportLatestVisitedAt)
        .filter(Boolean)
        .sort((left, right) => timestampFromString(right) - timestampFromString(left))[0] ?? null,
      airports,
    });
  }

  return Array.from(entries.values()).sort((left, right) => {
    if (left.visited !== right.visited) return left.visited ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
}

function countryFlagImageCode(code: string) {
  const normalized = normalizeCountryBoundaryKey(code);
  const twoLetter = normalized === 'UK' ? 'GB' : normalized === 'EL' ? 'GR' : normalized;
  return twoLetter && /^[A-Z]{2}$/.test(twoLetter) ? twoLetter.toLowerCase() : null;
}

function countryFlagEmoji(code: string) {
  const normalized = normalizeCountryBoundaryKey(code);
  const twoLetter = normalized === 'UK' ? 'GB' : normalized === 'EL' ? 'GR' : normalized;
  if (!twoLetter || !/^[A-Z]{2}$/.test(twoLetter)) return null;
  return Array.from(twoLetter)
    .map((letter) => String.fromCodePoint(127397 + letter.charCodeAt(0)))
    .join('');
}

function buildPilotHubPassportDeckData(
  passport: PilotHubPassportPayload | null | undefined,
  boundaryFeatures: PilotHubPassportCountryFeature[],
) {
  const countries = (passport?.countries ?? []).flatMap((country) => passportCountryFeatures(country, boundaryFeatures));
  const countryBoundaryPaths = buildPilotHubPassportCountryBoundaryPaths(countries);
  const airports: PilotHubPassportAirportDatum[] = [];
  const stamps: PilotHubPassportStampDatum[] = [];
  const sourceAirports = passport?.airports ?? [];

  for (const airport of sourceAirports) {
    const position = passportAirportPosition(airport);
    if (!position) continue;
    const [latitude, longitude] = position;
    const icao = passportAirportIcao(airport);
    const visitCount = passportAirportVisitCount(airport);
    const radius = Math.min(14, 5.4 + Math.log2(visitCount + 1) * 1.55);
    const stampKind = passportAirportStampKind(airport);

    for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
      const deckPositionValue = deckPosition(latitude, longitude + longitudeOffset);
      airports.push({
        id: `${icao}:passport:${longitudeOffset}`,
        airport,
        position: deckPositionValue,
        radius,
        visitCount,
        recent: passportAirportRecentlyVisited(airport),
        base: passportAirportIsBase(airport),
        stampKind,
      });

      if (stampKind) {
        stamps.push({
          id: `${icao}:stamp:${stampKind}:${longitudeOffset}`,
          airport,
          position: deckPositionValue,
          kind: stampKind,
          color: stampKind === 'BOTH' ? [103, 232, 249, 238] : stampKind === 'DEP' ? [254, 254, 254, 232] : [255, 99, 99, 238],
          size: stampKind === 'BOTH' ? 20 : 17,
        });
      }
    }
  }

  return {
    countries,
    countryBoundaries: countryBoundaryPaths.paths,
    countryBoundaryMasks: countryBoundaryPaths.masks,
    airports,
    stamps,
  };
}

function buildPilotHubTrackDeckData(points: Array<[number, number]>) {
  if (points.length < 2) return [];
  const unwrapped = unwrapRouteCoordinates(points);
  const paths: PilotHubTrackPathDatum[] = [];

  for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
    const path = latLonPathToDeckPath(shiftCoordinates(unwrapped, longitudeOffset));
    if (path.length < 2) continue;
    paths.push({
      id: `selected-flight-track:${longitudeOffset}`,
      path,
      color: [255, 99, 99, 244],
      glowColor: [255, 99, 99, 34],
    });
  }
  return paths;
}

function buildPilotHubFlightEndpointData(
  points: Array<[number, number]>,
  selectedFlight: PilotPirepRow | null,
) {
  if (!selectedFlight || points.length < 2) return [];
  const departure = airportDisplayMeta(selectedFlight.departureAirportCode, buildAirportLookup([]));
  const arrival = airportDisplayMeta(selectedFlight.arrivalAirportCode, buildAirportLookup([]));
  const first = points[0];
  const last = points[points.length - 1];
  const endpoints: PilotHubFlightEndpointDatum[] = [];

  for (const longitudeOffset of PILOT_HUB_ROUTE_LONGITUDE_OFFSETS) {
    endpoints.push(
      {
        id: `selected-flight-dep:${longitudeOffset}`,
        position: deckPosition(first[0], first[1] + longitudeOffset),
        label: departure.icao,
        kind: 'DEP',
      },
      {
        id: `selected-flight-arr:${longitudeOffset}`,
        position: deckPosition(last[0], last[1] + longitudeOffset),
        label: arrival.icao,
        kind: 'ARR',
      },
    );
  }

  return endpoints;
}

async function fetchAllPireps(token: string, isCurrent: () => boolean, onProgress: (loaded: number, total: number | null) => void) {
  try {
    return normalizePirepRows(await paginateHistory((limit, offset) => fetchPilotHubFlights(token, limit, offset), isCurrent, onProgress));
  } catch (error) {
    if (!isCurrent()) throw error;
    console.warn('[pilot-hub] falling back to legacy PIREP list', error);
  }
  return normalizePirepRows(await paginateHistory((limit, offset) => fetchPirepsList(token, limit, offset), isCurrent, onProgress));
}

function usePilotHubData(token: string | null) {
  const requestSequenceRef = useRef(0);
  const [data, setData] = useState<PilotHubData>({
    rows: [],
    stats: null,
    progression: null,
    passport: null,
    airports: [],
    source: 'live',
    warning: null,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyProgress, setHistoryProgress] = useState<{ loaded: number; total: number | null } | null>(null);

  const load = useCallback(
    async (refresh = false) => {
      requestSequenceRef.current += 1;
      const requestId = requestSequenceRef.current;

      if (!refresh) {
        setData({ rows: [], stats: null, progression: null, passport: null, airports: [], source: 'live', warning: null });
      }

      if (!token) {
        setLoading(false);
        setRefreshing(false);
        setError('Not authenticated');
        return;
      }

      if (refresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setHistoryProgress(null);

      const apply = (nextData: PilotHubData | ((current: PilotHubData) => PilotHubData)) => {
        if (requestSequenceRef.current === requestId) setData(nextData);
      };

      try {
        const supportingDataPromise = Promise.all([
          fetchPirepStats(token).catch(() => ({ stats: null })),
          apiRequest<PilotHubProgressionApiResponse>('/api/pilot-hub/progression?limit=3', {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => ({ data: null })),
          fetchPilotHubPassport(token).catch(() => ({ data: null })),
          fetchAirportMapIndex().catch(() => []),
        ]);
        const rows = await fetchAllPireps(token, () => requestSequenceRef.current === requestId, (loaded, total) => setHistoryProgress({ loaded, total }));

        if (requestSequenceRef.current !== requestId) return;

        if (rows.length === 0) {
          apply({
            rows: demoRows,
            stats: demoStats,
            progression: null,
            passport: demoPassport,
            airports: demoAirports,
            source: 'demo',
            warning: '暂无可用历史航班，当前显示 Demo 航线。',
          });
        } else {
          apply((current) => ({
            ...current,
            rows,
            source: 'live',
            warning: null,
          }));
        }

        setLoading(false);
        setRefreshing(false);

        const [statsResponse, progressionResponse, passportResponse, airports] = await supportingDataPromise;
        if (requestSequenceRef.current !== requestId || rows.length === 0) return;

        apply((current) => ({
          ...current,
          stats: statsResponse.stats ?? null,
          progression: progressionResponse.data?.progression ?? null,
          passport: passportResponse.data ?? null,
          airports,
        }));
      } catch (requestError) {
        if (requestSequenceRef.current !== requestId) return;
        setError(requestError instanceof Error ? requestError.message : 'Failed to load pilot hub data');
        apply((current) => current.source === 'live' && current.rows.length > 0 ? current : ({
          rows: demoRows,
          stats: demoStats,
          progression: null,
          passport: demoPassport,
          airports: demoAirports,
          source: 'demo',
          warning: '历史航班接口暂不可用，当前显示 Demo 航线。',
        }));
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

  return { data, loading, refreshing, error, historyProgress, reload: load };
}

function PilotHubMap({
  mode,
  routes,
  passport,
  countryBoundaryFeatures,
  selectedRouteKey,
  selectedPassportAirportIcao,
  selectedFlight,
  selectedFlightTrack,
  fitRequest,
  onRouteSelect,
  onPassportAirportSelect,
}: {
  mode: PilotHubMode;
  routes: PilotRouteSummary[];
  passport: PilotHubPassportPayload | null;
  countryBoundaryFeatures: PilotHubPassportCountryFeature[];
  selectedRouteKey: string | null;
  selectedPassportAirportIcao: string | null;
  selectedFlight: PilotPirepRow | null;
  selectedFlightTrack: PositionReport[];
  fitRequest: number;
  onRouteSelect: (routeKey: string) => void;
  onPassportAirportSelect: (airport: PilotHubPassportAirport | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const initialFitDoneRef = useRef(false);
  const focusedFlightTrackKeyRef = useRef<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [hoverTooltip, setHoverTooltip] = useState<PilotHubMapTooltip | null>(null);

  useEffect(() => {
    let cancelled = false;
    let map: any | null = null;
    let overlay: MapboxOverlay | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let readyMarked = false;

    void (async () => {
      let stage = 'load map library';
      try {
        const maptilersdk = await import('@maptiler/sdk');
        if (cancelled || !containerRef.current || mapRef.current) return;

        maptilersdk.config.apiKey = PILOT_HUB_MAPTILER_KEY;
        const MapLibreMap = maptilersdk.MapMLGL;
        if (!MapLibreMap) throw new Error('MapMLGL is not exported by @maptiler/sdk');

        stage = 'construct maplibre map';
        map = new MapLibreMap({
          container: containerRef.current,
          style: pilotHubMapStyle() as any,
          center: [105, 35],
          zoom: 4,
          minZoom: minZoomForMapContainer(containerRef.current),
          maxZoom: 20,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
        } as any);

        mapRef.current = map;
        applyMapViewportConstraints(map, containerRef.current);
        enablePilotHubMapGestures(map);

        const clearHover = () => {
          setHoverTooltip(null);
          setMapCanvasCursor(map, '');
        };

        const resizeMap = () => {
          if (cancelled || !map) return;
          map.resize?.();
          applyMapViewportConstraints(map, containerRef.current);
          enablePilotHubMapGestures(map);
        };

        const markReady = () => {
          if (cancelled || readyMarked || !map) return;
          readyMarked = true;
          try {
            overlay = new MapboxOverlay({ interleaved: false, layers: EMPTY_DECK_LAYERS });
            map.addControl?.(overlay as any);
            overlayRef.current = overlay;
          } catch (error) {
            setMapInitError(error instanceof Error ? error.message : String(error));
            return;
          }

          setMapInitError(null);
          setMapReady(true);
          window.requestAnimationFrame(() => {
            resizeMap();
            window.requestAnimationFrame(resizeMap);
          });
        };

        if ('ResizeObserver' in window) {
          resizeObserver = new ResizeObserver(resizeMap);
          resizeObserver.observe(containerRef.current);
        }

        map.once?.('style.load', markReady);
        map.once?.('load', markReady);
        map.on?.('error', (event: unknown) => {
          console.warn('[pilot-hub-gl] map resource error', event);
        });
        map.on?.('movestart', clearHover);
        map.on?.('zoomstart', clearHover);
        map.on?.('dragstart', clearHover);

        window.setTimeout(markReady, 900);
      } catch (error) {
        console.warn('[pilot-hub-gl] map init failed', error);
        if (!cancelled) setMapInitError(error instanceof Error ? `[${stage}] ${error.message}` : `[${stage}] ${String(error)}`);
      }
    })();

    return () => {
      cancelled = true;
      setMapReady(false);
      setMapInitError(null);
      setHoverTooltip(null);
      resizeObserver?.disconnect();
      overlayRef.current = null;
      mapRef.current = null;
      initialFitDoneRef.current = false;
      focusedFlightTrackKeyRef.current = null;
      try {
        overlay?.finalize?.();
      } catch {
        // Best effort cleanup.
      }
      try {
        map?.remove?.();
      } catch {
        // Best effort cleanup.
      }
    };
  }, []);

  const selectedTrackPoints = useMemo(() => normalizeFlightTrack(selectedFlightTrack), [selectedFlightTrack]);
  const passportDeckData = useMemo(
    () => buildPilotHubPassportDeckData(passport, countryBoundaryFeatures),
    [countryBoundaryFeatures, passport],
  );

  const fitCareerMap = useCallback(() => {
    const map = mapRef.current;
    if (!map || routes.length === 0) return;
    const points = routes.flatMap((route) => [
      deckPosition(route.departureAirport.latitude, route.departureAirport.longitude),
      deckPosition(route.arrivalAirport.latitude, route.arrivalAirport.longitude),
    ]);
    if (points.length === 0) return;
    fitDeckCoordinates(map, points, {
      paddingTopLeft: [80, 90],
      paddingBottomRight: [80, 150],
      maxZoom: 6,
    });
  }, [routes]);

  const fitSelectedFlightTrack = useCallback(() => {
    const map = mapRef.current;
    if (!map || selectedTrackPoints.length < 2) return;
    const focusPadding = selectedFlightMapPadding();
    fitDeckCoordinates(map, latLonPathToDeckPath(unwrapRouteCoordinates(selectedTrackPoints)), {
      paddingTopLeft: focusPadding.paddingTopLeft,
      paddingBottomRight: focusPadding.paddingBottomRight,
      maxZoom: 9,
      duration: 1150,
    });
  }, [selectedTrackPoints]);

  const fitPassportMap = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const points = [
      ...passportDeckData.airports.map((airport) => airport.position),
      ...passportDeckData.countries.flatMap(passportCountryFeatureCoordinates),
    ];
    if (points.length === 0) return;
    fitDeckCoordinates(map, points, {
      paddingTopLeft: [80, 90],
      paddingBottomRight: [80, 150],
      maxZoom: 6,
    });
  }, [passportDeckData.airports, passportDeckData.countries]);

  const fitCurrentView = useCallback(() => {
    if (selectedFlight && selectedTrackPoints.length >= 2) {
      fitSelectedFlightTrack();
      return;
    }
    if (mode === 'passport') {
      fitPassportMap();
      return;
    }
    fitCareerMap();
  }, [fitCareerMap, fitPassportMap, fitSelectedFlightTrack, mode, selectedFlight, selectedTrackPoints.length]);

  useEffect(() => {
    if (!mapReady || initialFitDoneRef.current) return;
    if (mode === 'passport' && passportDeckData.airports.length === 0 && passportDeckData.countries.length === 0) return;
    if (mode !== 'passport' && routes.length === 0) return;
    initialFitDoneRef.current = true;
    window.setTimeout(mode === 'passport' ? fitPassportMap : fitCareerMap, 140);
  }, [fitCareerMap, fitPassportMap, mapReady, mode, passportDeckData.airports.length, passportDeckData.countries.length, routes.length]);

  useEffect(() => {
    if (!mapReady || fitRequest <= 0) return;
    fitCurrentView();
  }, [fitCurrentView, fitRequest, mapReady]);

  useEffect(() => {
    if (!mapReady) return;
    setHoverTooltip(null);
    window.setTimeout(fitCurrentView, 90);
  }, [fitCurrentView, mapReady, mode]);

  useEffect(() => {
    if (!mapReady || !selectedFlight) return;
    if (selectedTrackPoints.length < 2) {
      focusedFlightTrackKeyRef.current = null;
      return;
    }

    const focusKey = `${selectedFlight.id}:${selectedTrackPoints.length}:${selectedTrackPoints[0].join(',')}:${selectedTrackPoints[selectedTrackPoints.length - 1].join(',')}`;
    if (focusedFlightTrackKeyRef.current === focusKey) return;
    focusedFlightTrackKeyRef.current = focusKey;
    window.setTimeout(fitSelectedFlightTrack, 90);
  }, [fitSelectedFlightTrack, mapReady, selectedFlight, selectedTrackPoints]);

  useEffect(() => {
    if (selectedFlight) return;
    focusedFlightTrackKeyRef.current = null;
  }, [selectedFlight]);

  const routeDeckData = useMemo(
    () => buildPilotHubRouteDeckData(routes, selectedRouteKey),
    [routes, selectedRouteKey],
  );
  const airportDeckData = useMemo(() => buildPilotHubAirportDeckData(routes), [routes]);
  const selectedTrackDeckData = useMemo(
    () => buildPilotHubTrackDeckData(selectedFlight ? selectedTrackPoints : []),
    [selectedFlight, selectedTrackPoints],
  );
  const selectedEndpointDeckData = useMemo(
    () => buildPilotHubFlightEndpointData(selectedTrackPoints, selectedFlight),
    [selectedFlight, selectedTrackPoints],
  );

  const layers = useMemo<Layer[]>(() => {
    const nextLayers: Layer[] = [];
    const handleSelectedEndpointHover = (info: PickingInfo<PilotHubFlightEndpointDatum>) => {
      const endpoint = info.object as PilotHubFlightEndpointDatum | undefined;
      setMapCanvasCursor(mapRef.current, endpoint ? 'pointer' : '');
      setHoverTooltip(
        endpoint ? mapTooltip(mapRef.current, info.x, info.y, flightEndpointTooltip(endpoint), 'pilot-hub-gl-tooltip--airport') : null,
      );
    };
    const handleRouteHover = (info: PickingInfo<PilotHubRoutePathDatum>) => {
      const route = info.object as PilotHubRoutePathDatum | undefined;
      setMapCanvasCursor(mapRef.current, route ? 'pointer' : '');
      setHoverTooltip(route ? mapTooltip(mapRef.current, info.x, info.y, routeTooltip(route.route), 'pilot-hub-gl-tooltip--route') : null);
    };
    const handleRouteClick = (info: PickingInfo<PilotHubRoutePathDatum>) => {
      const route = info.object as PilotHubRoutePathDatum | undefined;
      stopDeckPointerEvent(info);
      if (!route) return false;
      setHoverTooltip(null);
      onRouteSelect(route.route.key);
      return true;
    };
    const handleAirportHover = (info: PickingInfo<PilotHubAirportDatum>) => {
      const airport = info.object as PilotHubAirportDatum | undefined;
      setMapCanvasCursor(mapRef.current, airport ? 'pointer' : '');
      setHoverTooltip(
        airport
          ? mapTooltip(
            mapRef.current,
            info.x,
            info.y,
            `<div class="pilot-hub-airport-tooltip"><b>${escapeHtml(airport.airport.icao)}</b><span>${escapeHtml(
              airport.airport.name ?? 'Airport',
            )}</span><i>${airport.count} visits</i></div>`,
            'pilot-hub-gl-tooltip--airport',
          )
          : null,
      );
    };
    const handlePassportAirportHover = (info: PickingInfo<PilotHubPassportAirportDatum>) => {
      const airport = info.object as PilotHubPassportAirportDatum | undefined;
      setMapCanvasCursor(mapRef.current, airport ? 'pointer' : '');
      setHoverTooltip(airport ? mapTooltip(mapRef.current, info.x, info.y, passportAirportTooltip(airport.airport), 'pilot-hub-gl-tooltip--airport') : null);
    };
    const handlePassportStampHover = (info: PickingInfo<PilotHubPassportStampDatum>) => {
      const stamp = info.object as PilotHubPassportStampDatum | undefined;
      setMapCanvasCursor(mapRef.current, stamp ? 'pointer' : '');
      setHoverTooltip(stamp ? mapTooltip(mapRef.current, info.x, info.y, passportStampTooltip(stamp), 'pilot-hub-gl-tooltip--airport') : null);
    };
    const handlePassportCountryHover = (info: PickingInfo<PilotHubPassportCountryFeature>) => {
      const country = info.object as PilotHubPassportCountryFeature | undefined;
      setMapCanvasCursor(mapRef.current, country ? 'pointer' : '');
      setHoverTooltip(country ? mapTooltip(mapRef.current, info.x, info.y, passportCountryTooltip(country), 'pilot-hub-gl-tooltip--airport') : null);
    };
    const handlePassportCountryClick = (info: PickingInfo<PilotHubPassportCountryFeature>) => {
      const country = info.object as PilotHubPassportCountryFeature | undefined;
      stopDeckPointerEvent(info);
      if (!country) return false;
      const map = mapRef.current;
      const points = passportCountryFeatureCoordinates(country);
      setHoverTooltip(null);
      if (map && points.length > 0) {
        fitDeckCoordinates(map, points, {
          paddingTopLeft: [80, 90],
          paddingBottomRight: [80, 150],
          maxZoom: 5.2,
          duration: 900,
        });
      }
      return true;
    };
    const handlePassportAirportClick = (info: PickingInfo<PilotHubPassportAirportDatum | PilotHubPassportStampDatum>) => {
      const object = info.object as PilotHubPassportAirportDatum | PilotHubPassportStampDatum | undefined;
      stopDeckPointerEvent(info);
      if (!object) return false;
      setHoverTooltip(null);
      onPassportAirportSelect(object.airport);
      return true;
    };

    if (selectedFlight) {
      if (selectedTrackDeckData.length > 0) {
        nextLayers.push(
          new PathLayer<PilotHubTrackPathDatum>({
            id: 'pilot-hub-gl-selected-track-glow',
            data: selectedTrackDeckData,
            getPath: (track) => track.path,
            getColor: (track) => track.glowColor,
            getWidth: 8,
            widthUnits: 'pixels',
            jointRounded: true,
            capRounded: true,
            parameters: { depthTest: false } as any,
          }) as unknown as Layer,
          new PathLayer<PilotHubTrackPathDatum>({
            id: 'pilot-hub-gl-selected-track',
            data: selectedTrackDeckData,
            getPath: (track) => track.path,
            getColor: (track) => track.color,
            getWidth: 2.6,
            widthUnits: 'pixels',
            jointRounded: true,
            capRounded: true,
            parameters: { depthTest: false } as any,
          }) as unknown as Layer,
        );
      }

      if (selectedEndpointDeckData.length > 0) {
        nextLayers.push(
          new ScatterplotLayer<PilotHubFlightEndpointDatum>({
            id: 'pilot-hub-gl-selected-track-endpoints',
            data: selectedEndpointDeckData,
            pickable: true,
            radiusUnits: 'pixels',
            getRadius: (endpoint) => (endpoint.kind === 'DEP' ? 4.8 : 5.8),
            getPosition: (endpoint) => endpoint.position,
            getFillColor: [10, 10, 10, 232],
            getLineColor: (endpoint) => (endpoint.kind === 'DEP' ? [254, 254, 254, 238] : [255, 99, 99, 238]),
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.25,
            parameters: { depthTest: false } as any,
            onHover: handleSelectedEndpointHover,
          }) as unknown as Layer,
        );
      }

      return nextLayers;
    }

    if (mode === 'passport') {
      const selectedIcao = selectedPassportAirportIcao ? normalizeIcao(selectedPassportAirportIcao) : null;
      if (passportDeckData.countries.length > 0) {
        nextLayers.push(
          new GeoJsonLayer<any>({
            id: 'pilot-hub-gl-passport-countries',
            data: passportDeckData.countries as any,
            pickable: true,
            filled: true,
            stroked: false,
            getFillColor: [255, 99, 99, 58],
            parameters: { depthTest: false } as any,
            onHover: handlePassportCountryHover,
            onClick: handlePassportCountryClick,
          }) as unknown as Layer,
        );
      }

      if (passportDeckData.countryBoundaries.length > 0) {
        nextLayers.push(
          new PathLayer<PilotHubPassportCountryBoundaryPathDatum>({
            id: 'pilot-hub-gl-passport-country-boundaries',
            data: passportDeckData.countryBoundaries,
            pickable: false,
            getPath: (boundary) => boundary.path,
            getColor: (boundary) => (boundary.supplemental ? [255, 99, 99, 108] : [255, 99, 99, 92]),
            getWidth: (boundary) => (boundary.supplemental ? 0.9 : 0.75),
            widthUnits: 'pixels',
            jointRounded: true,
            capRounded: true,
            parameters: { depthTest: false } as any,
          }) as unknown as Layer,
        );
      }

      if (passportDeckData.countryBoundaryMasks.length > 0) {
        nextLayers.push(
          new PathLayer<PilotHubPassportCountryBoundaryMaskDatum>({
            id: 'pilot-hub-gl-passport-country-boundary-masks',
            data: passportDeckData.countryBoundaryMasks,
            pickable: false,
            getPath: (mask) => mask.path,
            getColor: [74, 34, 34, 238],
            getWidth: 4.2,
            widthUnits: 'pixels',
            jointRounded: true,
            capRounded: true,
            parameters: { depthTest: false } as any,
          }) as unknown as Layer,
        );
      }

      const glowAirports = passportDeckData.airports.filter(
        (airport) => airport.recent || passportAirportIcao(airport.airport) === selectedIcao,
      );
      if (glowAirports.length > 0) {
        nextLayers.push(
          new ScatterplotLayer<PilotHubPassportAirportDatum>({
            id: 'pilot-hub-gl-passport-airport-glow',
            data: glowAirports,
            pickable: false,
            radiusUnits: 'pixels',
            getRadius: (airport) => airport.radius + (passportAirportIcao(airport.airport) === selectedIcao ? 8 : 4),
            getPosition: (airport) => airport.position,
            getFillColor: (airport) => (passportAirportIcao(airport.airport) === selectedIcao ? [255, 99, 99, 42] : [103, 232, 249, 22]),
            stroked: false,
            parameters: { depthTest: false } as any,
          }) as unknown as Layer,
        );
      }

      if (passportDeckData.airports.length > 0) {
        nextLayers.push(
          new ScatterplotLayer<PilotHubPassportAirportDatum>({
            id: 'pilot-hub-gl-passport-airports',
            data: passportDeckData.airports,
            pickable: true,
            radiusUnits: 'pixels',
            getRadius: (airport) => airport.radius,
            getPosition: (airport) => airport.position,
            getFillColor: (airport) => {
              if (passportAirportIcao(airport.airport) === selectedIcao) return [255, 99, 99, 236];
              if (airport.base) return [20, 224, 198, 218];
              return [10, 10, 10, 232];
            },
            getLineColor: (airport) => {
              if (passportAirportIcao(airport.airport) === selectedIcao) return [255, 255, 255, 248];
              if (airport.stampKind) return [255, 99, 99, 232];
              if (airport.base) return [103, 232, 249, 224];
              return [254, 254, 254, 206];
            },
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: (airport) => (passportAirportIcao(airport.airport) === selectedIcao ? 1.8 : 1.15),
            parameters: { depthTest: false } as any,
            onHover: handlePassportAirportHover,
            onClick: handlePassportAirportClick,
          }) as unknown as Layer,
        );
      }

      if (passportDeckData.stamps.length > 0) {
        nextLayers.push(
          new IconLayer<PilotHubPassportStampDatum>({
            id: 'pilot-hub-gl-passport-stamps',
            data: passportDeckData.stamps,
            iconAtlas: PILOT_HUB_PASSPORT_STAMP_ATLAS,
            iconMapping: PILOT_HUB_PASSPORT_STAMP_MAPPING,
            pickable: true,
            billboard: true,
            sizeUnits: 'pixels',
            getIcon: (stamp) => stamp.kind,
            getSize: (stamp) => stamp.size,
            getPosition: (stamp) => stamp.position,
            getColor: (stamp) => stamp.color,
            getPixelOffset: [0, -12],
            parameters: { depthTest: false } as any,
            onHover: handlePassportStampHover,
            onClick: handlePassportAirportClick,
          }) as unknown as Layer,
        );
      }

      return nextLayers;
    }

    const selectedRoutePaths = routeDeckData.paths.filter((route) => route.selected);
    if (selectedRoutePaths.length > 0) {
      nextLayers.push(
        new PathLayer<PilotHubRoutePathDatum>({
          id: 'pilot-hub-gl-route-glow',
          data: selectedRoutePaths,
          getPath: (route) => route.path,
          getColor: (route) => route.glowColor,
          getWidth: 4.8,
          widthUnits: 'pixels',
          jointRounded: true,
          capRounded: true,
          parameters: { depthTest: false } as any,
        }) as unknown as Layer,
      );
    }

    if (routeDeckData.paths.length > 0) {
      nextLayers.push(
        new PathLayer<PilotHubRoutePathDatum>({
          id: 'pilot-hub-gl-routes',
          data: routeDeckData.paths,
          pickable: true,
          getPath: (route) => route.path,
          getColor: (route) => route.color,
          getWidth: (route) => route.width,
          widthUnits: 'pixels',
          jointRounded: true,
          capRounded: true,
          parameters: { depthTest: false } as any,
          onHover: handleRouteHover,
          onClick: handleRouteClick,
        }) as unknown as Layer,
      );
    }

    if (routeDeckData.arrows.length > 0) {
      nextLayers.push(
        new IconLayer<PilotHubRouteArrowDatum>({
          id: 'pilot-hub-gl-route-arrows',
          data: routeDeckData.arrows,
          iconAtlas: PILOT_HUB_ROUTE_ARROW_ATLAS,
          iconMapping: PILOT_HUB_ROUTE_ARROW_MAPPING,
          pickable: false,
          billboard: true,
          sizeUnits: 'pixels',
          getIcon: () => 'arrow',
          getSize: (arrow) => (arrow.selected ? 17 : 12),
          getPosition: (arrow) => arrow.position,
          getAngle: (arrow) => arrow.bearing,
          getColor: (arrow) => arrow.color,
          parameters: { depthTest: false } as any,
        }) as unknown as Layer,
      );
    }

    if (airportDeckData.length > 0) {
      nextLayers.push(
        new ScatterplotLayer<PilotHubAirportDatum>({
          id: 'pilot-hub-gl-airports',
          data: airportDeckData,
          pickable: true,
          radiusUnits: 'pixels',
          getRadius: (airport) => airport.radius,
          getPosition: (airport) => airport.position,
          getFillColor: [10, 10, 10, 226],
          getLineColor: (airport) => (airport.base ? [255, 99, 99, 232] : [254, 254, 254, 214]),
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.25,
          parameters: { depthTest: false } as any,
          onHover: handleAirportHover,
        }) as unknown as Layer,
      );
    }

    return nextLayers;
  }, [
    airportDeckData,
    mode,
    onPassportAirportSelect,
    onRouteSelect,
    passportDeckData.airports,
    passportDeckData.countryBoundaries,
    passportDeckData.countryBoundaryMasks,
    passportDeckData.countries,
    passportDeckData.stamps,
    routeDeckData.arrows,
    routeDeckData.paths,
    selectedPassportAirportIcao,
    selectedEndpointDeckData,
    selectedFlight,
    selectedTrackDeckData,
  ]);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    try {
      overlay.setProps({ layers });
      enablePilotHubMapGestures(mapRef.current);
    } catch (error) {
      console.warn('[pilot-hub-gl] deck layer update failed', error);
      try {
        overlay.setProps({ layers: EMPTY_DECK_LAYERS });
      } catch {
        // Best effort rollback.
      }
      setMapInitError(error instanceof Error ? `[render deck layers] ${error.message}` : `[render deck layers] ${String(error)}`);
    }
  }, [layers]);

  useEffect(() => {
    const map = mapRef.current;
    const overlay = overlayRef.current;
    if (!mapReady || !map || !overlay) return;

    let frame: number | null = null;
    let lastPoint: { x: number; y: number } | null = null;
    const layerIds = selectedFlight
      ? ['pilot-hub-gl-selected-track-endpoints']
      : mode === 'passport'
        ? ['pilot-hub-gl-passport-stamps', 'pilot-hub-gl-passport-airports', 'pilot-hub-gl-passport-countries']
        : ['pilot-hub-gl-airports', 'pilot-hub-gl-routes'];

    const clearHover = () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
        frame = null;
      }
      lastPoint = null;
      setHoverTooltip(null);
      setMapCanvasCursor(map, '');
    };

    const runPick = () => {
      frame = null;
      if (!lastPoint) return;
      try {
        const info = overlay.pickObject({
          x: lastPoint.x,
          y: lastPoint.y,
          radius: selectedFlight ? 10 : 12,
          layerIds,
        }) as PickingInfo | null;
        const tooltip = pilotHubTooltipFromPick(map, info, lastPoint.x, lastPoint.y);
        setHoverTooltip(tooltip);
        setMapCanvasCursor(map, tooltip ? 'pointer' : '');
      } catch (error) {
        console.warn('[pilot-hub-gl] manual hover picking failed', error);
        clearHover();
      }
    };

    const handleMouseMove = (event: { point?: { x?: number; y?: number } }) => {
      const x = event.point?.x;
      const y = event.point?.y;
      if (typeof x !== 'number' || typeof y !== 'number') return;
      lastPoint = { x, y };
      if (frame === null) frame = window.requestAnimationFrame(runPick);
    };

    map.on?.('mousemove', handleMouseMove);
    map.on?.('mouseout', clearHover);
    map.on?.('movestart', clearHover);
    map.on?.('zoomstart', clearHover);

    return () => {
      clearHover();
      map.off?.('mousemove', handleMouseMove);
      map.off?.('mouseout', clearHover);
      map.off?.('movestart', clearHover);
      map.off?.('zoomstart', clearHover);
    };
  }, [
    mapReady,
    mode,
    selectedFlight,
    airportDeckData.length,
    passportDeckData.airports.length,
    passportDeckData.stamps.length,
    routeDeckData.paths.length,
    selectedEndpointDeckData.length,
  ]);

  useEffect(() => {
    return () => {
      overlayRef.current?.setProps({ layers: EMPTY_DECK_LAYERS });
    };
  }, []);

  return (
    <>
      <div ref={containerRef} className="pilot-hub-map-canvas absolute inset-0 z-[10] h-full w-full" />
      {mapInitError ? (
        <div className="pilot-hub-map-error pointer-events-none absolute left-4 top-4 z-[60] max-w-[min(520px,calc(100vw-32px))]">
          {mapInitError}
        </div>
      ) : null}
      {hoverTooltip
        ? createPortal(
          <div
            className={`pilot-hub-gl-tooltip pointer-events-none${hoverTooltip.className ? ` ${hoverTooltip.className}` : ''}`}
            style={{ position: 'fixed', left: hoverTooltip.x, top: hoverTooltip.y, zIndex: 9999 }}
            dangerouslySetInnerHTML={{ __html: hoverTooltip.html }}
          />,
          document.body,
        )
        : null}
      <div className="pointer-events-none absolute inset-0 z-[20] bg-[radial-gradient(circle_at_50%_46%,rgba(255,99,99,0.035),transparent_32%),linear-gradient(90deg,rgba(0,0,0,0.6),transparent_28%,transparent_72%,rgba(0,0,0,0.54))]" />
      <div className="pointer-events-none absolute inset-0 z-[21] bg-[linear-gradient(180deg,rgba(10,10,10,0.76),transparent_22%,transparent_66%,rgba(10,10,10,0.84))]" />
    </>
  );
}

function initialsFromText(value: string) {
  const compact = value.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return compact ? compact.slice(0, 2) : 'CA';
}

function PilotDockModeButton({
  icon: Icon,
  label,
  value,
  detail,
  active = false,
  guiding = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  value?: string;
  detail: string;
  active?: boolean;
  guiding?: boolean;
  onClick?: () => void;
}) {
  const className = [
    'pilot-hub-dock-mode',
    onClick ? 'pilot-hub-dock-mode--interactive' : '',
    active ? 'is-active' : '',
    guiding ? 'is-guiding' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
    >
      {guiding ? <span className="pilot-hub-dock-mode__pulse" aria-hidden="true" /> : null}
      <span className="pilot-hub-dock-mode__icon" aria-hidden="true">
        <Icon />
      </span>
      <span className="pilot-hub-dock-mode__copy">
        <span>{label}</span>
        {value ? <strong>{value}</strong> : null}
        <b>{detail}</b>
      </span>
    </button>
  );
}

function PilotDockLevelTag({ levels }: { levels: ReturnType<typeof progressionLevelView> }) {
  return (
    <div className="pilot-hub-dock-level-tag">
      <span>{levels.reputation.rank}</span>
      <b>{levels.prestige.label}</b>
    </div>
  );
}

function PilotDockIdentity({
  displayName,
  avatarUrl,
  levels,
}: {
  displayName: string;
  avatarUrl: string | null | undefined;
  levels: ReturnType<typeof progressionLevelView>;
}) {
  const { copy } = useI18n();

  return (
    <div className="pilot-hub-summary-profile pilot-hub-dock-identity">
      <div className="pilot-hub-summary-avatar pilot-hub-dock-avatar">
        {avatarUrl ? <img src={avatarUrl} alt="" /> : <span>{initialsFromText(displayName)}</span>}
      </div>
      <div className="pilot-hub-summary-copy pilot-hub-dock-identity__copy">
        <div className="pilot-hub-summary-identity pilot-hub-dock-identity__headline">
          <div className="pilot-hub-summary-name pilot-hub-dock-identity__name">{displayName}</div>
        </div>
        <div className="pilot-hub-dock-identity__signature">{copy.pilotHub.dockDefaultSignature}</div>
        <PilotDockLevelTag levels={levels} />
      </div>
    </div>
  );
}

function PilotDockModes({
  activeMode,
  flightLogActive,
  flightLogGuide,
  onOpenFlightLog,
  onModeChange,
}: {
  activeMode: PilotHubMode;
  flightLogActive: boolean;
  flightLogGuide: boolean;
  onOpenFlightLog: () => void;
  onModeChange: (mode: PilotHubMode) => void;
}) {
  const { copy } = useI18n();

  return (
    <div className="pilot-hub-dock-modes" aria-label={copy.pilotHub.dockModesLabel}>
      <PilotDockModeButton
        icon={Plane}
        label={copy.pilotHub.dockModeFlights}
        detail={copy.pilotHub.dockModeFlightsHint}
        active={activeMode === 'flights' && flightLogActive}
        guiding={!flightLogActive && flightLogGuide}
        onClick={() => {
          onModeChange('flights');
          onOpenFlightLog();
        }}
      />
      <PilotDockModeButton
        icon={MapPinned}
        label={copy.pilotHub.dockModePassport}
        detail={copy.pilotHub.dockModePassportHint}
        active={activeMode === 'passport'}
        onClick={() => onModeChange('passport')}
      />
      <PilotDockModeButton
        icon={CircleGauge}
        label={copy.pilotHub.dockModeStats}
        detail={copy.pilotHub.dockModeStatsHint}
        active={activeMode === 'stats'}
        onClick={() => onModeChange('stats')}
      />
      <PilotDockModeButton
        icon={Sparkles}
        label={copy.pilotHub.dockModeMedals}
        detail={copy.pilotHub.dockModeMedalsHint}
        active={activeMode === 'medals'}
        onClick={() => onModeChange('medals')}
      />
    </div>
  );
}

function PilotDockMetric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="pilot-hub-dock-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <b>{detail}</b>
    </div>
  );
}

function PilotDockMetrics({ stats }: { stats: ReturnType<typeof deriveStats> }) {
  const { copy } = useI18n();

  return (
    <div className="pilot-hub-dock-metrics" aria-label={copy.pilotHub.dockMetricsLabel}>
      <PilotDockMetric
        label={copy.pilotHub.dockMetricFlights}
        value={formatNumber(stats.acceptedFlights)}
        detail={copy.pilotHub.dockMetricAccepted}
      />
      <PilotDockMetric
        label={copy.common.fields.flightTime}
        value={formatDurationFromSeconds(stats.totalFlightSeconds)}
        detail={copy.pilotHub.dockMetricTotal}
      />
      <PilotDockMetric
        label={copy.common.fields.distance}
        value={`${formatNumber(stats.totalDistance)} NM`}
        detail={copy.pilotHub.dockMetricCareer}
      />
      <PilotDockMetric
        label={copy.profile.averageLanding}
        value={formatLandingRate(stats.averageLanding)}
        detail={copy.pilotHub.dockMetricAverage}
      />
    </div>
  );
}

function PilotPassportDockMetrics({
  passport,
  expanded,
  onExpandedChange,
}: {
  passport: PilotHubPassportPayload | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const { copy } = useI18n();

  return (
    <div className="pilot-hub-dock-metrics pilot-hub-dock-metrics--passport" aria-label={copy.pilotHub.passportSummaryLabel}>
      <PilotDockMetric
        label={copy.profile.countries}
        value={formatNumber(passportVisitedCountries(passport))}
        detail={copy.pilotHub.passportVisited}
      />
      <PilotDockMetric
        label={copy.profile.airports}
        value={formatNumber(passportVisitedAirports(passport))}
        detail={copy.pilotHub.passportVisited}
      />
      <PilotDockMetric
        label={copy.pilotHub.passportStamps}
        value={formatNumber(passportStampCount(passport))}
        detail={copy.pilotHub.passportFirstMarks}
      />
      <PilotDockMetric
        label={copy.pilotHub.passportLatest}
        value={passportLatestAirportLabel(passport)}
        detail={copy.pilotHub.passportRecentlyLit}
      />
      <button
        type="button"
        className="pilot-hub-passport-expand-toggle"
        onClick={() => onExpandedChange(!expanded)}
        aria-label={expanded ? copy.pilotHub.passportCollapse : copy.pilotHub.passportExpand}
        aria-pressed={expanded}
      >
        <ChevronRight />
        <span>{expanded ? copy.pilotHub.passportCollapseShort : copy.pilotHub.passportExpandShort}</span>
      </button>
    </div>
  );
}

function PassportCountryFlag({
  code,
  name,
  muted = false,
  compact = false,
}: {
  code: string;
  name: string;
  muted?: boolean;
  compact?: boolean;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const imageCode = countryFlagImageCode(code);
  const emoji = countryFlagEmoji(code);

  return (
    <span className={`pilot-hub-passport-flag${muted ? ' is-muted' : ''}${compact ? ' is-compact' : ''}`}>
      {imageCode && !imageFailed ? (
        <img
          src={`https://flagcdn.com/w80/${imageCode}.png`}
          alt={`${name} flag`}
          onError={() => setImageFailed(true)}
        />
      ) : (
        <span>{emoji ?? code.slice(0, 3).toUpperCase()}</span>
      )}
    </span>
  );
}

function PilotPassportProgress({
  label,
  value,
  progress,
}: {
  label: string;
  value: string;
  progress: number;
}) {
  return (
    <div className="pilot-hub-passport-expanded__progress">
      <div>
        <span>{label}</span>
        <b>{value}</b>
      </div>
      <i>
        <em style={{ width: `${clampNumber(progress, 0, 100)}%` }} />
      </i>
    </div>
  );
}

function PilotPassportCountryTile({
  entry,
  selected,
  onSelect,
}: {
  entry: PilotPassportCountryEntry;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`pilot-hub-passport-country-card${selected ? ' is-selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <PassportCountryFlag code={entry.code} name={entry.name} />
      <span>
        <b>{entry.name}</b>
        <small>{formatDate(entry.firstVisitedAt)} · {formatNumber(entry.airportCount)} AP</small>
      </span>
      <strong>{formatNumber(entry.flightCount)}</strong>
    </button>
  );
}

function PilotPassportPendingTile({ entry }: { entry: PilotPassportCountryEntry }) {
  return (
    <div className="pilot-hub-passport-pending-tile">
      <PassportCountryFlag code={entry.code} name={entry.name} muted compact />
      <span>{entry.name}</span>
    </div>
  );
}

function PilotPassportSelectedCountry({
  entry,
}: {
  entry: PilotPassportCountryEntry | null;
}) {
  const { copy } = useI18n();
  if (!entry) return null;
  const airports = [...entry.airports].sort((left, right) => passportAirportIcao(left).localeCompare(passportAirportIcao(right))).slice(0, 4);

  return (
    <div className="pilot-hub-passport-country-detail">
      <div className="pilot-hub-passport-country-detail__head">
        <PassportCountryFlag code={entry.code} name={entry.name} compact />
        <div>
          <b>{entry.name}</b>
          <span>{formatNumber(entry.airportCount)} {copy.profile.airports} · {formatNumber(entry.flightCount)} {copy.pilotHub.dockMetricFlights}</span>
        </div>
      </div>
      <div className="pilot-hub-passport-country-detail__airports">
        {airports.length > 0 ? airports.map((airport) => (
          <div key={passportAirportIcao(airport)}>
            <b>{passportAirportIcao(airport)}</b>
            <span>{passportAirportName(airport)}</span>
            <small>{formatNumber(passportAirportVisitCount(airport))} {copy.pilotHub.passportVisits}</small>
          </div>
        )) : (
          <div>
            <b>{entry.code}</b>
            <span>{copy.pilotHub.passportNoCountryAirports}</span>
            <small>{formatDate(entry.firstVisitedAt)}</small>
          </div>
        )}
      </div>
    </div>
  );
}

function PilotPassportExpandedDock({
  passport,
  countryBoundaryFeatures,
  availableAirportCount,
  leaving = false,
}: {
  passport: PilotHubPassportPayload | null;
  countryBoundaryFeatures: PilotHubPassportCountryFeature[];
  availableAirportCount: number;
  leaving?: boolean;
}) {
  const { copy } = useI18n();
  const entries = useMemo(
    () => buildPilotPassportCountryEntries(passport, countryBoundaryFeatures),
    [countryBoundaryFeatures, passport],
  );
  const visitedEntries = useMemo(() => entries.filter((entry) => entry.visited), [entries]);
  const pendingEntries = useMemo(() => entries.filter((entry) => !entry.visited), [entries]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pendingPage, setPendingPage] = useState(0);
  const pendingPageCount = Math.max(1, Math.ceil(pendingEntries.length / PILOT_HUB_PENDING_COUNTRY_PAGE_SIZE));
  const safePendingPage = Math.min(pendingPage, pendingPageCount - 1);
  const pendingPageItems = pendingEntries.slice(
    safePendingPage * PILOT_HUB_PENDING_COUNTRY_PAGE_SIZE,
    safePendingPage * PILOT_HUB_PENDING_COUNTRY_PAGE_SIZE + PILOT_HUB_PENDING_COUNTRY_PAGE_SIZE,
  );
  const selectedEntry = visitedEntries.find((entry) => entry.key === selectedKey) ?? visitedEntries[0] ?? null;
  const totalCountries = Math.max(
    passportSummaryNumber(passport, 'totalCountries', 'total_countries', 'availableCountries', 'available_countries') ?? entries.length,
    passportVisitedCountries(passport),
  );
  const countryProgress = totalCountries > 0 ? (passportVisitedCountries(passport) / totalCountries) * 100 : 0;
  const visitedAirports = passportVisitedAirports(passport);
  const totalAirports = Math.max(
    visitedAirports,
    Math.round(passportSummaryNumber(passport, 'totalAirports', 'total_airports', 'availableAirports', 'available_airports') ?? 0),
    availableAirportCount,
  );
  const airportProgress = totalAirports > 0 ? (visitedAirports / totalAirports) * 100 : 0;

  useEffect(() => {
    if (selectedEntry && selectedEntry.key === selectedKey) return;
    setSelectedKey(visitedEntries[0]?.key ?? null);
  }, [selectedEntry, selectedKey, visitedEntries]);

  useEffect(() => {
    setPendingPage(0);
  }, [pendingEntries.length]);

  return (
    <div className={`pilot-hub-passport-expanded${leaving ? ' is-leaving' : ''}`}>
      <header className="pilot-hub-passport-expanded__header">
        <div>
          <span>{copy.pilotHub.passportExpandedEyebrow}</span>
          <b>{copy.pilotHub.passportExpandedTitle}</b>
        </div>
        <strong>{formatNumber(passportVisitedCountries(passport))}/{formatNumber(totalCountries)} {copy.profile.countries}</strong>
      </header>

      <div className="pilot-hub-passport-expanded__gauges">
        <PilotPassportProgress
          label={copy.profile.countries}
          value={`${formatNumber(passportVisitedCountries(passport))}/${formatNumber(totalCountries)}`}
          progress={countryProgress}
        />
        <PilotPassportProgress
          label={copy.profile.airports}
          value={`${formatNumber(visitedAirports)}/${formatNumber(totalAirports)}`}
          progress={airportProgress}
        />
      </div>

      <div className="pilot-hub-passport-expanded__body">
        <section className="pilot-hub-passport-expanded__visited" aria-label={copy.pilotHub.passportVisitedCountries}>
          <div className="pilot-hub-passport-expanded__section-title">
            <span>{copy.pilotHub.passportVisitedCountries}</span>
            <b>{formatNumber(visitedEntries.length)}</b>
          </div>
          <div className="pilot-hub-passport-country-grid">
            {visitedEntries.map((entry) => (
              <PilotPassportCountryTile
                key={entry.key}
                entry={entry}
                selected={selectedEntry?.key === entry.key}
                onSelect={() => setSelectedKey(entry.key)}
              />
            ))}
          </div>
        </section>

        <PilotPassportSelectedCountry entry={selectedEntry} />

        <section className="pilot-hub-passport-expanded__pending" aria-label={copy.pilotHub.passportYetToVisit}>
          <div className="pilot-hub-passport-expanded__section-title">
            <span>{copy.pilotHub.passportYetToVisit}</span>
            <b>{pendingEntries.length === 0 ? '0' : `${safePendingPage + 1}/${pendingPageCount}`}</b>
          </div>
          <div className="pilot-hub-passport-pending-grid">
            {pendingPageItems.length > 0 ? pendingPageItems.map((entry) => (
              <PilotPassportPendingTile key={entry.key} entry={entry} />
            )) : (
              <div className="pilot-hub-passport-pending-empty">{copy.pilotHub.passportAllCountriesVisited}</div>
            )}
          </div>
          <div className="pilot-hub-passport-pager">
            <button type="button" onClick={() => setPendingPage((page) => Math.max(0, page - 1))} disabled={safePendingPage <= 0}>
              <ChevronRight />
            </button>
            <span>{formatNumber(Math.min(pendingEntries.length, safePendingPage * PILOT_HUB_PENDING_COUNTRY_PAGE_SIZE + 1))}-{formatNumber(Math.min(pendingEntries.length, (safePendingPage + 1) * PILOT_HUB_PENDING_COUNTRY_PAGE_SIZE))} / {formatNumber(pendingEntries.length)}</span>
            <button type="button" onClick={() => setPendingPage((page) => Math.min(pendingPageCount - 1, page + 1))} disabled={safePendingPage >= pendingPageCount - 1}>
              <ChevronRight />
            </button>
          </div>
        </section>
      </div>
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
  const { copy, locale } = useI18n();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<FlightLogFilters>(emptyFlightLogFilters);
  const [visibleCount, setVisibleCount] = useState(100);
  const filteredFlights = useMemo(() => filterFlightLogRows(flights, filters), [filters, flights]);
  const activeChips = useMemo(() => flightLogFilterChips(filters), [filters]);
  const [visibleDetailFlight, setVisibleDetailFlight] = useState<PilotPirepRow | null>(selectedFlight);
  const detailActive = selectedFlight != null;
  const resetFilters = useCallback(() => {
    setFilters(emptyFlightLogFilters);
  }, []);

  useEffect(() => { setVisibleCount(100); }, [filters, flights]);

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
                filteredFlights.slice(0, visibleCount).map((row) => (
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
              {filteredFlights.length > visibleCount && <button type="button" className="career-load-more" tabIndex={open && !detailActive ? 0 : -1} onClick={() => setVisibleCount((count) => count + 100)}>{locale === 'zh-CN' ? '显示更多航班' : 'Show more flights'} · {visibleCount} / {filteredFlights.length}</button>}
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

function PassportAirportPanel({
  airport,
  onClose,
  onOpenFlights,
}: {
  airport: PilotHubPassportAirport;
  onClose: () => void;
  onOpenFlights: () => void;
}) {
  const { copy } = useI18n();
  const stampKind = passportAirportStampKind(airport);
  const stats = [
    { label: copy.pilotHub.passportVisits, value: formatNumber(passportAirportVisitCount(airport)) },
    { label: copy.pilotHub.passportDepartures, value: formatNumber(passportAirportDepartureCount(airport)) },
    { label: copy.pilotHub.passportArrivals, value: formatNumber(passportAirportArrivalCount(airport)) },
    { label: copy.profile.averageLanding, value: formatLandingRate(passportAirportAverageLanding(airport)) },
  ];

  return (
    <section className="pilot-hub-passport-panel">
      <header className="pilot-hub-passport-panel__header">
        <div>
          <span>{copy.pilotHub.passportAirportDetail}</span>
          <h2>{passportAirportIcao(airport)}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label={copy.pilotHub.closeFlightDetail}>
          <X />
        </button>
      </header>

      <div className="pilot-hub-passport-panel__title">
        <b>{passportAirportName(airport)}</b>
        <span>{passportAirportIata(airport)} · {passportAirportCountry(airport)}</span>
      </div>

      <div className="pilot-hub-passport-panel__stats">
        {stats.map((item) => (
          <div key={item.label}>
            <span>{item.label}</span>
            <b>{item.value}</b>
          </div>
        ))}
      </div>

      <div className="pilot-hub-passport-panel__timeline">
        <div>
          <span>{copy.pilotHub.passportFirstVisited}</span>
          <b>{formatDate(passportAirportFirstVisitedAt(airport))}</b>
        </div>
        <div>
          <span>{copy.pilotHub.passportLatestVisited}</span>
          <b>{formatDate(passportAirportLatestVisitedAt(airport))}</b>
        </div>
        {stampKind ? (
          <div className="is-stamp">
            <span>{copy.pilotHub.passportStamp}</span>
            <b>{passportStampLabel(stampKind)}</b>
          </div>
        ) : null}
      </div>

      <footer className="pilot-hub-passport-panel__actions">
        <button type="button" onClick={onOpenFlights}>
          <Plane />
          <span>{copy.pilotHub.passportRelatedFlights}</span>
        </button>
      </footer>
    </section>
  );
}

function PilotSummaryBar({
  activeMode,
  stats,
  passport,
  countryBoundaryFeatures,
  availableAirportCount,
  passportExpanded,
  progression,
  flightLogActive,
  flightLogGuide,
  onOpenFlightLog,
  onModeChange,
  onPassportExpandedChange,
  loading,
  warning,
  error,
}: {
  activeMode: PilotHubMode;
  stats: ReturnType<typeof deriveStats>;
  passport: PilotHubPassportPayload | null;
  countryBoundaryFeatures: PilotHubPassportCountryFeature[];
  availableAirportCount: number;
  passportExpanded: boolean;
  progression: PilotHubProgressionSummary | null;
  flightLogActive: boolean;
  flightLogGuide: boolean;
  onOpenFlightLog: () => void;
  onModeChange: (mode: PilotHubMode) => void;
  onPassportExpandedChange: (expanded: boolean) => void;
  loading: boolean;
  warning: string | null;
  error: string | null;
}) {
  const { copy, locale } = useI18n();
  const pilot = useAuthStore((state) => state.pilot);
  const account = useAuthStore((state) => state.account);
  const displayName = account?.display_name || pilot?.name || pilot?.username || copy.common.fields.pilot;
  const avatarUrl = account?.avatar_url;
  const statusText = loading ? `${copy.pilotHub.loadingHistoricalFlights}...` : warning ?? error;
  const levels = progressionLevelView(progression);

  const expanded = activeMode === 'passport' && passportExpanded;
  const [passportDockVisible, setPassportDockVisible] = useState(false);

  useEffect(() => {
    if (expanded) {
      setPassportDockVisible(true);
      return;
    }
    if (!passportDockVisible) return;
    const timeout = window.setTimeout(() => setPassportDockVisible(false), 420);
    return () => window.clearTimeout(timeout);
  }, [expanded, passportDockVisible]);
  const renderPassportExpandedDock = activeMode === 'passport' && (expanded || passportDockVisible);

  return (
    <section className={`pilot-hub-summary-bar pilot-hub-dock${flightLogActive ? ' is-flight-log-open' : ''}${expanded ? ' is-passport-expanded' : ''}`}>
      <PilotDockIdentity
        displayName={displayName}
        avatarUrl={avatarUrl}
        levels={levels}
      />
      <PilotDockModes
        activeMode={activeMode}
        flightLogActive={flightLogActive}
        flightLogGuide={flightLogGuide}
        onOpenFlightLog={onOpenFlightLog}
        onModeChange={onModeChange}
      />
      {activeMode === 'passport' ? (
        <PilotPassportDockMetrics
          passport={passport}
          expanded={passportExpanded}
          onExpandedChange={onPassportExpandedChange}
        />
      ) : activeMode === 'stats' ? (
        <div className="career-dock-note"><span>CAREER OBSERVATORY</span><b>{locale === 'zh-CN' ? '每一次起落，都算数。' : 'Every flight tells a story.'}</b><small>{locale === 'zh-CN' ? '选择图表，回到那一次飞行。' : 'Select a chart to revisit the flights behind it.'}</small></div>
      ) : (
        <PilotDockMetrics stats={stats} />
      )}
      {renderPassportExpandedDock ? (
        <PilotPassportExpandedDock
          passport={passport}
          countryBoundaryFeatures={countryBoundaryFeatures}
          availableAirportCount={availableAirportCount}
          leaving={!expanded}
        />
      ) : null}
      {statusText && activeMode !== 'stats' ? <div className="pilot-hub-summary-status">{statusText}</div> : null}
    </section>
  );
}

export function PilotHubPage() {
  const { copy, locale } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const token = useAuthStore((state) => state.token);
  const { data, loading, refreshing, error, historyProgress, reload } = usePilotHubData(token);
  const routes = useMemo(() => buildRoutes(data.rows, data.airports), [data.airports, data.rows]);
  const airportLookup = useMemo(() => buildAirportLookup(data.airports), [data.airports]);
  const sortedFlightRows = useMemo(
    () => [...data.rows].sort((left, right) => timestampMs(right) - timestampMs(left)),
    [data.rows],
  );
  const [selectedRouteKey, setSelectedRouteKey] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<PilotHubMode>('flights');
  const [selectedPassportAirport, setSelectedPassportAirport] = useState<PilotHubPassportAirport | null>(null);
  const [passportDockExpanded, setPassportDockExpanded] = useState(false);
  const [countryBoundaryFeatures, setCountryBoundaryFeatures] = useState<PilotHubPassportCountryFeature[]>([]);
  const [fitRequest, setFitRequest] = useState(0);
  const [flightLogActive, setFlightLogActive] = useState(false);
  const [statsDrilldown, setStatsDrilldown] = useState<{ title: string; ids: Set<string> } | null>(null);
  const drawerFlights = useMemo(() => statsDrilldown ? sortedFlightRows.filter((row) => statsDrilldown.ids.has(row.id)) : sortedFlightRows, [sortedFlightRows, statsDrilldown]);
  const [selectedFlight, setSelectedFlight] = useState<PilotPirepRow | null>(null);
  const [selectedFlightTrack, setSelectedFlightTrack] = useState<PositionReport[]>([]);
  const [selectedFlightTrackLoading, setSelectedFlightTrackLoading] = useState(false);
  const [selectedFlightLogEvents, setSelectedFlightLogEvents] = useState<FlightEvent[]>([]);
  const [selectedFlightLogLoading, setSelectedFlightLogLoading] = useState(false);
  const [selectedFlightLogError, setSelectedFlightLogError] = useState<string | null>(null);
  const [flightLogDiscovered, setFlightLogDiscovered] = useState(hasDiscoveredFlightLog);
  const consumedPilotHubFocusRef = useRef<string | null>(null);
  const derivedStats = useMemo(() => deriveStats(data.rows, data.stats, routes), [data.rows, data.stats, routes]);

  const handleModeChange = useCallback((mode: PilotHubMode) => {
    setStatsDrilldown(null);
    setActiveMode((current) => mode === 'stats' && current === 'stats' && !flightLogActive ? 'flights' : mode);
    setSelectedRouteKey(null);
    setSelectedPassportAirport(null);
    setPassportDockExpanded(mode === 'passport');
    if (mode !== 'flights') {
      setSelectedFlight(null);
      setSelectedFlightTrack([]);
      setSelectedFlightLogEvents([]);
      setSelectedFlightLogError(null);
      setFlightLogActive(false);
    }
  }, [flightLogActive]);

  const handleOpenFlightLog = useCallback(() => {
    setStatsDrilldown(null);
    setActiveMode('flights');
    setSelectedPassportAirport(null);
    setPassportDockExpanded(false);
    setSelectedFlight(null);
    setSelectedFlightTrack([]);
    setSelectedFlightLogEvents([]);
    setSelectedFlightLogError(null);
    setFlightLogActive((value) => !value);
    setFlightLogDiscovered(true);
    rememberFlightLogDiscovery();
  }, []);

  const handlePassportExpandedChange = useCallback((expanded: boolean) => {
    setPassportDockExpanded(expanded);
    if (expanded) setSelectedPassportAirport(null);
  }, []);

  useEffect(() => {
    if (activeMode !== 'passport' || countryBoundaryFeatures.length > 0) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/geo/natural-earth-admin-0-countries-50m.json');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        const overridePayload = await fetch('/geo/china-mainland-boundary-overrides.json')
          .then((overrideResponse) => (overrideResponse.ok ? overrideResponse.json() : null))
          .catch(() => null);
        const indiaOverridePayload = await fetch('/geo/india-boundary-overrides.json')
          .then((overrideResponse) => (overrideResponse.ok ? overrideResponse.json() : null))
          .catch(() => null);
        const features = [
          ...naturalEarthCountryBoundaryFeatures(payload),
          ...naturalEarthCountryBoundaryFeatures(overridePayload),
          ...naturalEarthCountryBoundaryFeatures(indiaOverridePayload),
        ];
        if (!cancelled) setCountryBoundaryFeatures(cleanPassportCountryBoundaryFeatures(features));
      } catch (requestError) {
        console.warn('[pilot-hub-passport] failed to load country boundaries', requestError);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeMode, countryBoundaryFeatures.length]);

  const handleCloseFlightLog = useCallback(() => {
    setStatsDrilldown(null);
    setSelectedFlight(null);
    setSelectedFlightTrack([]);
    setSelectedFlightLogEvents([]);
    setSelectedFlightLogError(null);
    setFlightLogActive(false);
  }, []);

  const handleStatisticsInspect = useCallback((title: string, flights: StatisticsFlight[]) => {
    setStatsDrilldown({ title, ids: new Set(flights.map((flight) => flight.id)) });
    setSelectedFlight(null);
    setSelectedFlightTrack([]);
    setSelectedFlightLogEvents([]);
    setSelectedFlightLogError(null);
    setFlightLogActive(true);
    setFlightLogDiscovered(true);
    rememberFlightLogDiscovery();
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
    <div className={`pilot-hub-page codex-fade-in relative h-full min-h-0 overflow-hidden bg-[#0A0A0A]${activeMode === 'stats' && !flightLogActive ? ' is-career-statistics' : ''}`}>
      <PilotHubMapBoundary>
        <PilotHubMap
          mode={activeMode}
          routes={routes}
          passport={data.passport}
          countryBoundaryFeatures={countryBoundaryFeatures}
          selectedRouteKey={selectedRouteKey}
          selectedPassportAirportIcao={selectedPassportAirport ? passportAirportIcao(selectedPassportAirport) : null}
          selectedFlight={selectedFlight}
          selectedFlightTrack={selectedFlightTrack}
          fitRequest={fitRequest}
          onRouteSelect={setSelectedRouteKey}
          onPassportAirportSelect={setSelectedPassportAirport}
        />
      </PilotHubMapBoundary>

      <div className="pilot-hub-map-actions">
        <button type="button" onClick={() => setFitRequest((value) => value + 1)} title={copy.pilotHub.fitCareerMap}>
          <Compass />
        </button>
        <button type="button" onClick={() => void reload(true)} disabled={refreshing || loading} title={copy.pilotHub.refresh}>
          <RefreshCw className={refreshing ? 'animate-spin' : ''} />
        </button>
      </div>

      <PilotStatisticsPanel
        flights={data.rows}
        hidden={activeMode !== 'stats' || flightLogActive}
        loading={loading}
        refreshing={refreshing}
        error={error}
        source={data.source}
        progress={historyProgress}
        onRefresh={() => void reload(true)}
        onClose={() => handleModeChange('flights')}
        onInspect={handleStatisticsInspect}
      />

      {activeMode === 'stats' && flightLogActive && <button type="button" className="career-return" onClick={handleCloseFlightLog}><ArrowLeft size={16} />{locale === 'zh-CN' ? '返回生涯统计' : 'Back to statistics'}{statsDrilldown && <small>{statsDrilldown.title} · {statsDrilldown.ids.size}</small>}</button>}

      <FlightLogDrawer
        key={statsDrilldown ? `stats-${statsDrilldown.title}` : 'all-flights'}
        open={flightLogActive}
        flights={drawerFlights}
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

      {activeMode === 'passport' && selectedPassportAirport && !selectedFlight ? (
        <PassportAirportPanel
          airport={selectedPassportAirport}
          onClose={() => setSelectedPassportAirport(null)}
          onOpenFlights={handleOpenFlightLog}
        />
      ) : null}

      {!selectedFlight ? (
        <PilotSummaryBar
          activeMode={activeMode}
          stats={derivedStats}
          passport={data.passport}
          countryBoundaryFeatures={countryBoundaryFeatures}
          availableAirportCount={data.airports.length}
          passportExpanded={passportDockExpanded}
          progression={data.progression}
          flightLogActive={flightLogActive}
          flightLogGuide={!flightLogActive && !flightLogDiscovered}
          onOpenFlightLog={handleOpenFlightLog}
          onModeChange={handleModeChange}
          onPassportExpandedChange={handlePassportExpandedChange}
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

      {activeMode !== 'passport' && activeMode !== 'stats' && routes.length === 0 && !loading ? (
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

      {activeMode === 'passport' && passportVisitedAirports(data.passport) === 0 && !loading ? (
        <div className="absolute inset-0 z-[70] grid place-items-center px-6">
          <div className="w-[min(92vw,420px)] rounded-[6px] border border-[#2A2B2B] bg-[#161616]/90 p-4 text-center backdrop-blur-[18px]">
            <MapPinned className="mx-auto h-6 w-6 text-[#FF6363]" />
            <div className="mt-3 text-[15px] font-medium text-[#FEFEFE]">{copy.pilotHub.passportEmpty}</div>
            <p className="mt-2 text-[12px] leading-5 text-[#888888]">
              {copy.pilotHub.passportEmptyDescription}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
