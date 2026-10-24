import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Map as MapIcon,
  Radio,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiRequest, ApiError } from '@/lib/api';
import { CARTO_DARK_BASE_RETINA_TILE_URL } from '@/features/maps/lib/cartoTiles';
import 'leaflet/dist/leaflet.css';
import '@maptiler/sdk/dist/maptiler-sdk.css';
import {
  useDispatchStore,
  type DispatchBaseInfo,
  type DispatchFlightOption,
  type DispatchedFlight,
  type NetworkMode,
} from '@/stores/dispatch';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import { useSimulatorStore } from '@/stores/simulator';
import { useFlightStore } from '@/stores/flight';

type Airport = {
  icao: string;
  lat: number;
  lon: number;
};

type FlightRecord = {
  id: string;
  date: string;
  flightNo: string;
  dep: string;
  arr: string;
  distanceKm: number;
  durationMinutes: number;
  landingRate: number;
};

type RouteSuggestion = {
  dep: Airport;
  arr: Airport;
  distanceKm: number;
  duration: string;
  distanceNm: number;
  estimatedTime: string;
  plannedCruiseAltitude: number;
  operators: string[];
  aircraftTypes: string[];
  tags: { label: string; tone: 'neutral' | 'green' | 'amber' | 'blue' }[];
};

type CalendarPopover = {
  date: string;
  top: number;
  left: number;
};

type AirlineNotice = {
  id: string;
  title: string;
  summary: string;
  body: string;
  publishedAt: string;
  tag: string;
};

type AirportApiRecord = {
  icao_code: string;
  iata_code?: string | null;
  name: string;
  latitude?: number | null;
  longitude?: number | null;
};

type AirportLookupResult =
  | { kind: 'ok'; airport: AirportApiRecord; debug?: string }
  | { kind: 'not_found'; debug?: string }
  | { kind: 'unavailable'; debug?: string };

type RouteLookupResult = DispatchBaseInfo | null;

type RouteApiRecord = {
  id: string | number;
  source_route_id?: string | number | null;
  departure_airport_code: string;
  arrival_airport_code: string;
  callsign?: string | null;
  flight_number?: string | null;
  flight_length?: string | null;
  flight_distance_nm?: number | null;
  fleet_source_ids?: number[] | null;
  available_fleet_ids?: Array<number | string> | null;
  fleet_ids?: Array<number | string> | null;
};

type RoutesApiResponse = {
  data: RouteApiRecord[];
};

type FleetApiResponse = {
  data?: {
    type_code?: string | null;
  } | null;
};

type AircraftApiRecord = {
  registration: string;
  name: string;
  selcal?: string | null;
  passengers?: number | null;
  source_fleet_id?: number | null;
  fleet_name?: string | null;
  fleet_type_code?: string | null;
};

type AircraftApiResponse = {
  data: AircraftApiRecord[];
};

type PirepStatsPayload = {
  total_flights?: number | string | null;
  total_flight_seconds?: number | string | null;
  total_distance_nm?: number | string | null;
  average_landing_rate?: number | string | null;
};

type PirepStatsApiResponse = {
  data?: PirepStatsPayload | null;
} & PirepStatsPayload;

type PirepsListApiResponse = {
  data?: unknown;
};

type RankApiRecord = {
  source_rank_id?: number | string | null;
  id?: number | string | null;
  airline_id?: number | string | null;
  regular_pilots_count?: number | string | null;
  honorary_pilots_count?: number | string | null;
  name?: string | null;
  abbreviation?: string | null;
  level?: number | null;
};

type RankApiResponse = {
  data?: RankApiRecord | null;
};

type DispatchFlowState = {
  baseInfo: DispatchBaseInfo;
  flightOptions: DispatchFlightOption[];
  initialAircraftType?: string;
  initialSelectedFlightId?: string;
  initialRoute?: string;
  initialFlightLevel?: string;
  initialCostIndex?: string;
};

type ApiProxyResponse = {
  status: number;
  body: string;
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
  passengers: number;
  cargoKg: number;
  fuelKg: number;
};

type SimbriefDispatchSheetState = {
  baseInfo: DispatchBaseInfo;
  imported: SimbriefImportData;
  selectedFlight: DispatchFlightOption;
  selectedAircraftType: string;
  selectedRegistration: string;
  aircraftName: string;
  aircraftTypeTags: string[];
  aircraftRegistrationTags: string[];
  flightTags: string[];
  callsign: string;
  flightLevel: string;
  costIndex: string;
  passengers: number;
  cargoKg: number;
  fuelKg: number;
};

type AircraftLookupItem = {
  registration: string;
  name: string;
  selcal?: string | null;
  passengers?: number | null;
  sourceFleetId?: number | null;
  fleetName?: string | null;
  fleetTypeCode?: string | null;
};

type DispatchCurrentApi = {
  current_airport_icao?: string | null;
  dispatch?: DispatchApiRecord | null;
};

type DispatchCreateApi = {
  ok?: boolean;
  current_airport_icao?: string | null;
  dispatch?: DispatchApiRecord | null;
};

type DispatchDeleteApi = {
  ok?: boolean;
  dispatch?: DispatchApiRecord | null;
  current_airport_icao?: string | null;
};

type DispatchApiRecord = {
  id: number;
  status?: string | null;
  departure_icao?: string | null;
  arrival_icao?: string | null;
  flight_number?: string | null;
  callsign?: string | null;
  operator_code?: string | null;
  route_id?: number | null;
  fleet_id?: number | null;
  aircraft_id?: number | null;
  aircraft_type?: string | null;
  registration?: string | null;
  dispatch_payload?: unknown;
  created_at?: string | null;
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

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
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

function toNumberOrFallback(value: unknown, fallback: number) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function toStatScalar(value: unknown): number | string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return value;
  if (value == null) return null;
  return null;
}

function unwrapDispatchEnvelope(value: unknown): {
  currentAirportIcao: string;
  dispatch: DispatchApiRecord | null;
} {
  const root = toRecord(value);
  const nested = toRecord(root.data);

  const currentAirportIcao = normalizeIcao(
    (typeof root.current_airport_icao === 'string' ? root.current_airport_icao : null) ??
      (typeof nested.current_airport_icao === 'string' ? nested.current_airport_icao : null)
  );

  const dispatchValue = (root.dispatch as DispatchApiRecord | null | undefined) ?? (nested.dispatch as DispatchApiRecord | null | undefined);
  const dispatch = dispatchValue && typeof dispatchValue === 'object' ? dispatchValue : null;

  return { currentAirportIcao, dispatch };
}

function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item): item is string => item.length > 0);
}

function toDispatchedFlightFromApi(record: DispatchApiRecord): DispatchedFlight {
  const payload = toRecord(record.dispatch_payload);
  const payloadForm = toRecord(payload.form);
  const payloadSelectedFlight = toRecord(payload.selectedFlight);
  const formSelectedFlight = toRecord(payloadForm.selectedFlight);
  const selectedFlightNode = Object.keys(formSelectedFlight).length > 0 ? formSelectedFlight : payloadSelectedFlight;
  const departureIcao =
    normalizeIcao(record.departure_icao) ||
    normalizeIcao(typeof payload.departureIcao === 'string' ? payload.departureIcao : null) ||
    '----';
  const arrivalIcao =
    normalizeIcao(record.arrival_icao) ||
    normalizeIcao(typeof payload.arrivalIcao === 'string' ? payload.arrivalIcao : null) ||
    '----';
  const operatorCode =
    (typeof record.operator_code === 'string' && record.operator_code.trim()) ||
    (typeof selectedFlightNode.operator === 'string' && selectedFlightNode.operator.trim()) ||
    'UNK';
  const flightNumber =
    (typeof record.flight_number === 'string' && record.flight_number.trim()) ||
    (typeof selectedFlightNode.flightNumber === 'string' && selectedFlightNode.flightNumber.trim()) ||
    (typeof record.callsign === 'string' && record.callsign.trim()) ||
    'UNKNOWN';
  const callsign =
    (typeof record.callsign === 'string' && record.callsign.trim()) ||
    (typeof selectedFlightNode.callsign === 'string' && selectedFlightNode.callsign.trim()) ||
    flightNumber;
  const selectedAircraftType =
    (typeof record.aircraft_type === 'string' && record.aircraft_type.trim()) ||
    (typeof payloadForm.selectedAircraftType === 'string' && payloadForm.selectedAircraftType.trim()) ||
    (typeof payload.selectedAircraftType === 'string' && payload.selectedAircraftType.trim()) ||
    'UNK';
  const selectedRegistration =
    (typeof record.registration === 'string' && record.registration.trim()) ||
    (typeof payloadForm.selectedRegistration === 'string' && payloadForm.selectedRegistration.trim()) ||
    (typeof payload.selectedRegistration === 'string' && payload.selectedRegistration.trim()) ||
    '--';

  const operators = toStringList(payloadForm.operators).length > 0 ? toStringList(payloadForm.operators) : toStringList(payload.operators);
  const aircraftTypes =
    toStringList(payloadForm.aircraftTypes).length > 0 ? toStringList(payloadForm.aircraftTypes) : toStringList(payload.aircraftTypes);
  const normalizedFleetSourceIds = Array.isArray(selectedFlightNode.fleetSourceIds)
    ? selectedFlightNode.fleetSourceIds
        .map((item) => {
          if (typeof item === 'number' && Number.isFinite(item)) return item;
          if (typeof item === 'string' && item.trim().length > 0) {
            const parsed = Number(item);
            if (Number.isFinite(parsed)) return parsed;
          }
          return null;
        })
        .filter((item): item is number => item != null)
    : [];

  return {
    id: String(record.id),
    dispatchId: record.id,
    createdAt: record.created_at || new Date().toISOString(),
    departureIcao,
    arrivalIcao,
    departureRunway:
      (typeof payloadForm.departureRunway === 'string' && payloadForm.departureRunway.trim()) ||
      (typeof payload.departureRunway === 'string' && payload.departureRunway.trim()) ||
      '',
    arrivalRunway:
      (typeof payloadForm.arrivalRunway === 'string' && payloadForm.arrivalRunway.trim()) ||
      (typeof payload.arrivalRunway === 'string' && payload.arrivalRunway.trim()) ||
      '',
    operators: operators.length > 0 ? operators : [operatorCode],
    estimatedTime:
      (typeof payloadForm.estimatedTime === 'string' && payloadForm.estimatedTime.trim()) ||
      (typeof payloadForm.estimated_time === 'string' && payloadForm.estimated_time.trim()) ||
      (typeof payload.estimatedTime === 'string' && payload.estimatedTime.trim()) ||
      (typeof payload.estimated_time === 'string' && payload.estimated_time.trim()) ||
      '00:00',
    distanceNm: toNumberOrFallback(payloadForm.distanceNm ?? payloadForm.distance_nm ?? payload.distanceNm ?? payload.distance_nm, 0),
    aircraftTypes: aircraftTypes.length > 0 ? aircraftTypes : [selectedAircraftType],
    selectedFlight: {
      id:
        (typeof selectedFlightNode.id === 'string' && selectedFlightNode.id) ||
        String(record.route_id ?? record.id),
      flightNumber,
      operator: operatorCode,
      callsign,
      fleetSourceIds: normalizedFleetSourceIds,
      aircraftTypes: toStringList(selectedFlightNode.aircraftTypes),
    },
    selectedAircraftType,
    selectedRegistration,
    costIndex: toNumberOrFallback(payloadForm.costIndex ?? payload.costIndex, 0),
    flightLevel:
      (typeof payloadForm.flightLevel === 'string' && payloadForm.flightLevel.trim()) ||
      (typeof payloadForm.flight_level === 'string' && payloadForm.flight_level.trim()) ||
      (typeof payload.flightLevel === 'string' && payload.flightLevel.trim()) ||
      (typeof payload.flight_level === 'string' && payload.flight_level.trim()) ||
      'FL350',
    route:
      (typeof payloadForm.route === 'string' && payloadForm.route.trim()) ||
      (typeof payload.route === 'string' && payload.route.trim()) ||
      '',
    passengerCount: toNumberOrFallback(payloadForm.passengerCount ?? payload.passengerCount, 0),
    bagPassengerCount: toNumberOrFallback(payloadForm.bagPassengerCount ?? payload.bagPassengerCount, 0),
    payloadKg: toNumberOrFallback(payloadForm.payloadKg ?? payload.payloadKg, 0),
    network: ((payloadForm.network ?? payload.network) === 'VATSIM' ? 'VATSIM' : 'Offline') as NetworkMode,
  };
}

const DAILY_QUOTES = [
  '不要急着起飞，先确认今天想去哪里。',
  '稳定是一种天赋，也是一种训练。',
  '好航班不一定惊艳，但一定从容。',
  '每一次推出前，都值得多看一眼航图。',
  '先把细节做好，天空自然会放晴。',
];

const ROUTE_SUGGESTIONS: RouteSuggestion[] = [
  {
    dep: { icao: 'ZBAA', lat: 40.0799, lon: 116.6031 },
    arr: { icao: 'ZSPD', lat: 31.1443, lon: 121.8083 },
    distanceKm: 1089,
    distanceNm: 588,
    duration: '02:08',
    estimatedTime: '02:08',
    plannedCruiseAltitude: 35000,
    operators: ['CCA', 'CES'],
    aircraftTypes: ['A21N', 'A333', 'B77W'],
    tags: [
      { label: '14 人在飞', tone: 'neutral' },
      { label: '推荐', tone: 'green' },
    ],
  },
  {
    dep: { icao: 'ZSPD', lat: 31.1443, lon: 121.8083 },
    arr: { icao: 'VHHH', lat: 22.308, lon: 113.9185 },
    distanceKm: 1237,
    distanceNm: 668,
    duration: '02:26',
    estimatedTime: '02:26',
    plannedCruiseAltitude: 36000,
    operators: ['CPA', 'CCA'],
    aircraftTypes: ['A359', 'B773', 'B77W'],
    tags: [
      { label: '活动', tone: 'amber' },
      { label: '8 人在飞', tone: 'neutral' },
    ],
  },
  {
    dep: { icao: 'ZGGG', lat: 23.3924, lon: 113.2988 },
    arr: { icao: 'ZUUU', lat: 30.5785, lon: 103.9471 },
    distanceKm: 1234,
    distanceNm: 666,
    duration: '02:22',
    estimatedTime: '02:22',
    plannedCruiseAltitude: 34000,
    operators: ['CCA', 'CSN'],
    aircraftTypes: ['A21N', 'A333', 'A346'],
    tags: [
      { label: '有地景', tone: 'blue' },
      { label: '推荐', tone: 'green' },
    ],
  },
  {
    dep: { icao: 'RJTT', lat: 35.5494, lon: 139.7798 },
    arr: { icao: 'ZSPD', lat: 31.1443, lon: 121.8083 },
    distanceKm: 1768,
    distanceNm: 955,
    duration: '03:13',
    estimatedTime: '03:13',
    plannedCruiseAltitude: 37000,
    operators: ['CPA', 'CCA'],
    aircraftTypes: ['A35K', 'B744', 'B748', 'B77W'],
    tags: [
      { label: '适合新人', tone: 'neutral' },
      { label: '5 人在飞', tone: 'neutral' },
    ],
  },
];

const AIRLINE_NOTICES: AirlineNotice[] = [
  {
    id: 'ops-briefing-2026-04-18',
    title: '示例公告示例公告1',
    summary: '华东与华南航路流量正在上升，晚高峰时段建议优先选择放行窗口更稳定的热门航线。',
    body: '本周起进入新一轮季节性运行高峰。签派时请关注华东、珠三角和成渝区域的流量集中情况，尽量预留额外放行与滑行时间。对于晚间高峰时段的短中程任务，建议优先考虑运行稳定、备降条件成熟的主干航线。',
    publishedAt: '2026-04-18',
    tag: 'OPS',
  },
  {
    id: 'event-2026-04-17',
    title: '周末香港活动开放报名',
    summary: 'VHHH 主题活动将于周末开放，活动时段预计会有更高在线流量和更密集的管制覆盖。',
    body: '本周末将举行香港主题线上活动。活动窗口内预计会有较高比例的在线飞行员和较完整的区域管制席位覆盖，适合希望体验密集流量与标准程序运行的机组参与。建议优先准备华东至香港、华南至香港等中短程任务。',
    publishedAt: '2026-04-17',
    tag: 'EVENT',
  },
  {
    id: 'fleet-2026-04-15',
    title: 'A359 机队排班调整',
    summary: '部分宽体任务已切换到 A359 优先派遣，长程干线的可用注册号将动态更新。',
    body: '由于近期宽体机队排班调整，部分原由 B77W 执行的远程任务将优先分配至 A359。当前页面中的机型和注册号仍为示例数据，后续接入数据库后会自动同步实际可用机队信息。',
    publishedAt: '2026-04-15',
    tag: 'FLEET',
  },
];

function formatDuration(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;
}

function formatDurationFromSeconds(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function extractPirepStats(response: PirepStatsApiResponse | null | undefined): PirepStatsPayload {
  const root = toRecord(response);
  const nested = toRecord(root.data);
  const nestedStats = toRecord(root.stats);
  return {
    total_flights: toStatScalar(nested.total_flights ?? nestedStats.total_flights ?? root.total_flights ?? 0),
    total_flight_seconds: toStatScalar(
      nested.total_flight_seconds ?? nestedStats.total_flight_seconds ?? root.total_flight_seconds ?? 0
    ),
    total_distance_nm: toStatScalar(
      nested.total_distance_nm ?? nestedStats.total_distance_nm ?? root.total_distance_nm ?? 0
    ),
    average_landing_rate: toStatScalar(
      nested.average_landing_rate ?? nestedStats.average_landing_rate ?? root.average_landing_rate ?? null
    ),
  };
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

    for (const value of Object.values(rec)) {
      if (value && (typeof value === 'object' || typeof value === 'string')) {
        queue.push(value);
      }
    }
  }

  return out;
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

function pickNestedString(records: Array<Record<string, unknown>>, keys: string[]): string | null {
  for (const rec of records) {
    for (const key of keys) {
      const value = rec[key];
      if (typeof value === 'string' && value.trim().length > 0) return value.trim();
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
  }
  return null;
}

function isTauriRuntime() {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

function formatUnknownError(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (typeof error === 'string' && error.trim().length > 0) return error;

  if (error && typeof error === 'object') {
    const rec = toRecord(error);
    const directMessage = rec.message;
    if (typeof directMessage === 'string' && directMessage.trim().length > 0) return directMessage;

    const nestedError = rec.error;
    if (typeof nestedError === 'string' && nestedError.trim().length > 0) return nestedError;
    if (nestedError && typeof nestedError === 'object') {
      const nestedRec = toRecord(nestedError);
      if (typeof nestedRec.message === 'string' && nestedRec.message.trim().length > 0) {
        return nestedRec.message;
      }
    }

    try {
      const json = JSON.stringify(error);
      if (json && json !== '{}') return json;
    } catch {
      // ignore stringify errors
    }
  }

  return '未知错误';
}

async function requestJsonFromUrl<T>(url: string): Promise<T> {
  const headers = { Accept: 'application/json' };

  try {
    const response = await fetch(url, { method: 'GET', headers });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text || 'Request failed'}`);
    }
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

async function requestTextFromUrl(url: string): Promise<string> {
  const headers = { Accept: 'text/plain' };

  try {
    const response = await fetch(url, { method: 'GET', headers });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${text || 'Request failed'}`);
    }
    return text;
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

async function fetchMetarByIcao(icao: string): Promise<string | null> {
  const code = normalizeIcao(icao);
  if (!code || code.length !== 4) return null;
  const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(code)}`;
  const text = await requestTextFromUrl(url);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const matched = lines.find((line) => line.toUpperCase().startsWith(code));
  return (matched ?? lines[0]).replace(/\s+/g, ' ').trim();
}

type MetarHighlight = {
  label: string;
  value: string;
};

function parseMetarVisibility(token: string | undefined): string | null {
  if (!token) return null;
  const upper = token.toUpperCase();
  if (upper === '9999') return '10 km 及以上';
  if (/^\d{4}$/.test(upper)) return `${Number(upper) / 1000} km`;
  const sm = upper.match(/^(\d+)?\s?(\d\/\d)?SM$/);
  if (sm) return upper.replace('SM', ' statute mi');
  if (/^\d+SM$/.test(upper)) return upper.replace('SM', ' statute mi');
  return null;
}

function parseMetarClouds(tokens: string[]): string | null {
  const cloudTokens = tokens.filter((token) => /^(FEW|SCT|BKN|OVC|VV)\d{3}/.test(token.toUpperCase()));
  if (cloudTokens.length === 0) return null;
  const levelMap: Record<string, string> = {
    FEW: '少云',
    SCT: '疏云',
    BKN: '多云',
    OVC: '阴天',
    VV: '垂直能见度',
  };
  const summary = cloudTokens
    .slice(0, 2)
    .map((token) => {
      const upper = token.toUpperCase();
      const code = upper.slice(0, upper.startsWith('VV') ? 2 : 3);
      const heightCode = upper.slice(code.length, code.length + 3);
      const height = Number(heightCode) * 100;
      const label = levelMap[code] ?? code;
      return Number.isFinite(height) && height > 0 ? `${label} ${height.toLocaleString('zh-CN')} ft` : label;
    })
    .join(' / ');
  return summary || null;
}

function parseMetarWeather(tokens: string[]): string | null {
  const weatherCodes: Array<{ code: string; label: string }> = [
    { code: 'TS', label: '雷暴' },
    { code: 'RA', label: '雨' },
    { code: 'DZ', label: '毛毛雨' },
    { code: 'SN', label: '雪' },
    { code: 'SG', label: '米雪' },
    { code: 'PL', label: '冰粒' },
    { code: 'GR', label: '冰雹' },
    { code: 'GS', label: '小冰雹' },
    { code: 'SH', label: '阵性降水' },
    { code: 'FZ', label: '冻降水' },
    { code: 'FG', label: '雾' },
    { code: 'BR', label: '轻雾' },
    { code: 'HZ', label: '霾' },
  ];
  const matched = weatherCodes
    .filter(({ code }) => tokens.some((token) => token.toUpperCase().includes(code)))
    .map(({ label }) => label);
  if (matched.length === 0) return '无显著天气';
  return matched.slice(0, 3).join(' / ');
}

function parseMetarWind(tokens: string[]): string | null {
  const windToken = tokens.find((token) => /^(VRB|\d{3})\d{2,3}(G\d{2,3})?KT$/.test(token.toUpperCase()));
  if (!windToken) return null;
  const upper = windToken.toUpperCase();
  const match = upper.match(/^(VRB|\d{3})(\d{2,3})(G(\d{2,3}))?KT$/);
  if (!match) return upper;
  const direction = match[1] === 'VRB' ? '不定向' : `${match[1]}°`;
  const speed = `${Number(match[2])} kt`;
  const gust = match[4] ? ` 阵风 ${Number(match[4])} kt` : '';
  return `${direction} ${speed}${gust}`;
}

function parseMetarQnh(tokens: string[]): string | null {
  const qToken = tokens.find((token) => /^Q\d{4}$/.test(token.toUpperCase()));
  if (qToken) return `${qToken.toUpperCase().slice(1)} hPa`;
  const aToken = tokens.find((token) => /^A\d{4}$/.test(token.toUpperCase()));
  if (aToken) return `${aToken.toUpperCase().slice(1)} inHg`;
  return null;
}

function extractMetarHighlights(rawMetar: string | null): MetarHighlight[] {
  if (!rawMetar) return [];
  const cleaned = rawMetar.replace(/=/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const tokens = cleaned.split(' ').map((token) => token.trim()).filter(Boolean);
  const visibilityToken = tokens.find((token) => /^[0-9]{4}$/.test(token) || /SM$/i.test(token));

  const highlights: MetarHighlight[] = [];
  const cloud = parseMetarClouds(tokens);
  const visibility = parseMetarVisibility(visibilityToken);
  const weather = parseMetarWeather(tokens);
  const wind = parseMetarWind(tokens);
  const qnh = parseMetarQnh(tokens);

  if (cloud) highlights.push({ label: '云量', value: cloud });
  if (visibility) highlights.push({ label: '能见度', value: visibility });
  if (weather) highlights.push({ label: '天气', value: weather });
  if (wind) highlights.push({ label: '风', value: wind });
  if (qnh) highlights.push({ label: '修正海压', value: qnh });

  return highlights;
}

function normalizeFlightLevelText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase() || '';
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
  if (Number.isFinite(numeric)) {
    return formatMinutesAsHHMM(numeric > 24 * 60 ? Math.round(numeric / 60) : numeric);
  }

  const text = raw.match(/(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?/i);
  if (text && (text[1] || text[2])) {
    const hours = Number(text[1] ?? 0);
    const minutes = Number(text[2] ?? 0);
    return formatMinutesAsHHMM(hours * 60 + minutes);
  }

  return raw;
}

function parseSimbriefTimestamp(value: string | number | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1_000_000_000_000 ? value : value * 1000;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      return numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
    }
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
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
        pickNestedString(records, [
          'est_time_enroute',
          'time_enroute',
          'sched_time',
          'block',
          'est_block',
          'block_time',
          'flight_time',
        ])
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

function normalizeRunwayText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase() || '';
  if (!raw) return '';
  return raw.replace(/^RWY\s*/i, '').replace(/^RUNWAY\s*/i, '');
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

  const departureIcao = normalizeIcao(
    (typeof origin.icao_code === 'string' ? origin.icao_code : null) ||
      (typeof params.orig === 'string' ? params.orig : null) ||
      pickNestedString(records, ['orig', 'origin_icao', 'departure_icao', 'icao_code'])
  );
  const arrivalIcao = normalizeIcao(
    (typeof destination.icao_code === 'string' ? destination.icao_code : null) ||
      (typeof params.dest === 'string' ? params.dest : null) ||
      pickNestedString(records, ['dest', 'destination_icao', 'arrival_icao', 'icao_code'])
  );
  const departureRunway = normalizeRunwayText(
    (typeof origin.plan_rwy === 'string' ? origin.plan_rwy : null) ||
      (typeof origin.orig_rwy === 'string' ? origin.orig_rwy : null) ||
      (typeof params.origrwy === 'string' ? params.origrwy : null) ||
      (typeof params.orig_rwy === 'string' ? params.orig_rwy : null) ||
      pickNestedString(records, ['plan_rwy', 'orig_rwy', 'origrwy', 'departure_runway'])
  );
  const arrivalRunway = normalizeRunwayText(
    (typeof destination.plan_rwy === 'string' ? destination.plan_rwy : null) ||
      (typeof destination.dest_rwy === 'string' ? destination.dest_rwy : null) ||
      (typeof params.destrwy === 'string' ? params.destrwy : null) ||
      (typeof params.dest_rwy === 'string' ? params.dest_rwy : null) ||
      pickNestedString(records, ['dest_rwy', 'destrwy', 'arrival_runway'])
  );
  const aircraftType = normalizeAircraftType(
    (typeof aircraft.icaocode === 'string' ? aircraft.icaocode : null) ||
      (typeof params.type === 'string' ? params.type : null) ||
      pickNestedString(records, ['icaocode', 'aircraft_icao', 'aircraft_type', 'type'])
  );
  const registration =
    (typeof aircraft.reg === 'string' && aircraft.reg.trim()) ||
    (typeof aircraft.registration === 'string' && aircraft.registration.trim()) ||
    (typeof params.reg === 'string' && params.reg.trim()) ||
    pickNestedString(records, ['reg', 'registration', 'aircraft_registration']) ||
    '';
  const route =
    (typeof general.route === 'string' && general.route.trim()) ||
    (typeof params.route === 'string' && params.route.trim()) ||
    pickNestedString(records, ['route', 'atc_route']) ||
    '';
  const flightLevel = normalizeFlightLevelText(
    (typeof general.initial_altitude === 'string' ? general.initial_altitude : null) ||
      (typeof params.altn === 'string' ? params.altn : null) ||
      pickNestedString(records, ['initial_altitude', 'altitude', 'altn'])
  );
  const costIndex =
    (typeof general.costindex === 'string' && general.costindex.trim()) ||
    (typeof params.ci === 'string' && params.ci.trim()) ||
    pickNestedString(records, ['costindex', 'ci']) ||
    '';
  const rawFlightNumber =
    (typeof general.flight_number === 'string' && general.flight_number.trim()) ||
    (typeof params.fltnum === 'string' && params.fltnum.trim()) ||
    pickNestedString(records, ['flight_number', 'fltnum']) ||
    '';
  const callsign =
    (typeof general.atc_callsign === 'string' && general.atc_callsign.trim()) ||
    (typeof params.callsign === 'string' && params.callsign.trim()) ||
    pickNestedString(records, ['atc_callsign', 'callsign']) ||
      rawFlightNumber;
  const operator =
    pickNestedString([general, params], ['airline', 'icao_airline']) ||
    callsign
      .split('')
      .filter((char) => char >= 'A' && char <= 'Z')
      .slice(0, 3)
      .join('') ||
    rawFlightNumber
      .split('')
      .filter((char) => char >= 'A' && char <= 'Z')
      .slice(0, 3)
      .join('') ||
    'UNK';
  const flightNumber = normalizeFlightNumberWithOperator(rawFlightNumber, operator);
  const estimatedTime = resolveSimbriefEstimatedTime(times, general, params, records);
  const passengers = pickNestedNumber(records, ['pax_count', 'passengers', 'pax']) ?? 0;
  const cargoKgValue = pickNestedNumber(records, ['cargo', 'cargo_kg', 'cargo_weight', 'payload_cargo']);
  const cargoLbValue = pickNestedNumber(records, ['cargo_lb', 'cargo_lbs']);
  const fuelKgValue = pickNestedNumber(records, ['fuel_plan', 'fuel_total', 'plan_ramp', 'block_fuel', 'fuel_kg']);
  const fuelLbValue = pickNestedNumber(records, ['fuel_plan_lb', 'fuel_total_lb', 'plan_ramp_lb', 'block_fuel_lb']);
  const cargoKg = cargoKgValue ?? (cargoLbValue != null ? Math.round(cargoLbValue * 0.453592) : 0);
  const fuelKg = fuelKgValue ?? (fuelLbValue != null ? Math.round(fuelLbValue * 0.453592) : 0);

  const generatedAtMs =
    parseSimbriefTimestamp(
      (params.time_generated as string | number | undefined) ??
        (general.time_generated as string | number | undefined) ??
        pickNestedString(records, ['time_generated', 'generated', 'created_at', 'fetch_time'])
    ) ?? 0;

  if (!departureIcao || !arrivalIcao || !aircraftType || !route || generatedAtMs <= 0) {
    return null;
  }

  return {
    generatedAtMs,
    departureIcao,
    arrivalIcao,
    departureRunway,
    arrivalRunway,
    aircraftType,
    registration,
    route,
    flightLevel: flightLevel || 'FL350',
    costIndex: costIndex || '28',
    flightNumber,
    callsign,
    operator,
    estimatedTime,
    passengers,
    cargoKg,
    fuelKg,
  };
}

async function fetchLatestSimbriefOFP(username: string): Promise<SimbriefImportData | null> {
  const target = username.trim();
  if (!target) return null;
  const url = `https://www.simbrief.com/api/xml.fetcher.php?username=${encodeURIComponent(target)}&json=1`;
  const payload = await requestJsonFromUrl<unknown>(url);
  return extractSimbriefImportData(payload);
}

function resolveSimbriefFlightOption(baseInfo: DispatchBaseInfo, imported: SimbriefImportData) {
  const importedFlight = imported.flightNumber.trim().toUpperCase();
  const importedCallsign = imported.callsign.trim().toUpperCase();
  const importedOperator = imported.operator.trim().toUpperCase();

  const exact = baseInfo.flightOptions.find((option) => {
    const flightNumber = option.flightNumber.trim().toUpperCase();
    const callsign = option.callsign.trim().toUpperCase();
    return (
      (importedFlight && flightNumber === importedFlight) ||
      (importedCallsign && callsign === importedCallsign)
    );
  });
  if (exact) {
    return {
      flight: exact,
      tags: importedFlight ? [`simbrief: ${imported.flightNumber}`] : [],
    };
  }

  const sameOperator = baseInfo.flightOptions.find((option) => option.operator.trim().toUpperCase() === importedOperator);
  if (sameOperator) {
    return {
      flight: sameOperator,
      tags: imported.flightNumber ? [`simbrief: ${imported.flightNumber}`] : [],
    };
  }

  return {
    flight: baseInfo.flightOptions[0],
    tags: imported.flightNumber ? [`simbrief: ${imported.flightNumber}`] : [],
  };
}

async function resolveSimbriefAircraft(
  selectedFlight: DispatchFlightOption,
  selectedAircraftType: string,
  imported: SimbriefImportData
) {
  const fleetIds = Array.isArray(selectedFlight.fleetSourceIds)
    ? selectedFlight.fleetSourceIds
        .map((id) => (typeof id === 'number' ? id : Number(id)))
        .filter((id) => Number.isFinite(id))
    : [];
  const aircraft = fleetIds.length > 0 ? await fetchAircraftByFlightFleet(fleetIds, selectedAircraftType) : [];
  const importedReg = imported.registration.trim().toUpperCase();
  const exact = importedReg
    ? aircraft.find((item) => item.registration.trim().toUpperCase() === importedReg)
    : null;
  const chosen = exact ?? aircraft[0] ?? null;
  return {
    registration: chosen?.registration ?? imported.registration.trim() ?? '--',
    aircraftName: chosen?.name ?? 'SimBrief aircraft',
    typeTags:
      normalizeAircraftType(imported.aircraftType) !== normalizeAircraftType(selectedAircraftType)
        ? [`simbrief: ${imported.aircraftType}`]
        : [],
    registrationTags:
      importedReg && chosen?.registration.trim().toUpperCase() !== importedReg
        ? [`simbrief: ${imported.registration}`]
        : [],
  };
}

function eventTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? value : null;
}

function diffSeconds(start: string | null | undefined, end: string | null | undefined): number | null {
  const s = eventTime(start);
  const e = eventTime(end);
  if (s == null || e == null || e < s) return null;
  return Math.round((e - s) / 1000);
}

function computeAirborneSecondsFromEvents(events: unknown): number | null {
  if (!Array.isArray(events)) return null;
  const sorted = events
    .map((item) => toRecord(item))
    .map((item) => ({
      kind: typeof item.kind === 'string' ? item.kind : '',
      timestamp: typeof item.timestamp === 'string' ? item.timestamp : null,
    }))
    .filter((item) => item.timestamp && eventTime(item.timestamp) != null)
    .sort((a, b) => (eventTime(a.timestamp) ?? 0) - (eventTime(b.timestamp) ?? 0));
  const liftoff = sorted.find((event) => event.kind === 'LIFTOFF');
  const liftoffMs = eventTime(liftoff?.timestamp ?? null);
  if (liftoffMs == null) return null;
  const touchdown = sorted.find(
    (event) => event.kind === 'TOUCHDOWN' && (eventTime(event.timestamp) ?? -1) >= liftoffMs
  );
  const touchdownMs = eventTime(touchdown?.timestamp ?? null);
  if (touchdownMs == null || touchdownMs < liftoffMs) return null;
  return Math.round((touchdownMs - liftoffMs) / 1000);
}

function toDateKey(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function pickLatestPirepTimestamp(rows: unknown[]): number | null {
  const keys = [
    'on_blocks_time',
    'actual_in',
    'actual_on',
    'submitted_at',
    'source_created_at',
    'created_at',
  ];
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

function toFlightRecordFromPirepRow(row: unknown, index: number): FlightRecord | null {
  const records = collectNestedRecords(row);
  if (records.length === 0) return null;

  const id = pickNestedString(records, ['id', 'pirep_id', 'source_pirep_id']) || `pirep-${index}`;
  const flightNo = pickNestedString(records, ['flight_number', 'flightNumber', 'callsign']) || '--';
  const dep = (pickNestedString(records, ['departure_icao', 'departureIcao', 'departure_airport_code', 'dep']) || '----').toUpperCase();
  const arr = (pickNestedString(records, ['arrival_icao', 'arrivalIcao', 'arrival_airport_code', 'arr']) || '----').toUpperCase();

  const date =
    toDateKey(
      pickNestedString(records, [
        'on_blocks_time',
        'actual_in',
        'actual_on',
        'source_created_at',
        'created_at',
        'submitted_at',
      ])
    ) ?? toDateKey(new Date().toISOString());
  if (!date) return null;

  let durationSeconds =
    pickNestedNumber(records, ['flight_length', 'flightLength', 'total_flight_seconds', 'flight_seconds']) ?? 0;
  if (!durationSeconds || durationSeconds <= 0) {
    const actualOff = pickNestedString(records, ['actual_off', 'off_time']);
    const actualOn = pickNestedString(records, ['actual_on', 'on_time']);
    durationSeconds = diffSeconds(actualOff, actualOn) ?? 0;
  }
  if (!durationSeconds || durationSeconds <= 0) {
    const events = records.find((record) => Array.isArray(record.events))?.events;
    durationSeconds = computeAirborneSecondsFromEvents(events) ?? 0;
  }

  const distanceNm =
    pickNestedNumber(records, ['flight_distance', 'flight_distance_nm', 'distance_nm', 'distanceNm', 'distance']) ?? 0;
  const landingRate = pickNestedNumber(records, ['landing_rate', 'landingRate', 'landing_vs', 'landingVS']) ?? 0;

  return {
    id,
    date,
    flightNo,
    dep,
    arr,
    distanceKm: Math.round(Math.max(0, distanceNm) * 1.852),
    durationMinutes: Math.max(0, Math.round(durationSeconds / 60)),
    landingRate: Math.round(landingRate),
  };
}

function aggregateStatsFromPirepList(raw: unknown): PirepStatsPayload {
  const root = toRecord(raw);
  const rows = Array.isArray(root.data) ? root.data : [];

  let totalFlights = 0;
  let totalFlightSeconds = 0;
  let totalDistanceNm = 0;
  let landingRateSum = 0;
  let landingRateCount = 0;

  for (const row of rows) {
    const records = collectNestedRecords(row);
    if (records.length === 0) continue;
    totalFlights += 1;

    let flightSeconds =
      pickNestedNumber(records, ['flight_length', 'flightLength', 'total_flight_seconds', 'flight_seconds']) ?? 0;
    if (!flightSeconds || flightSeconds <= 0) {
      const actualOff = records
        .map((record) => record.actual_off)
        .find((value) => typeof value === 'string') as string | undefined;
      const actualOn = records
        .map((record) => record.actual_on)
        .find((value) => typeof value === 'string') as string | undefined;
      flightSeconds = diffSeconds(actualOff, actualOn) ?? 0;
    }
    if (!flightSeconds || flightSeconds <= 0) {
      const events = records.find((record) => Array.isArray(record.events))?.events;
      flightSeconds = computeAirborneSecondsFromEvents(events) ?? 0;
    }

    const distanceNm =
      pickNestedNumber(records, [
        'flight_distance',
        'flight_distance_nm',
        'distance_nm',
        'distanceNm',
        'distance',
      ]) ?? 0;
    const landingRate = pickNestedNumber(records, ['landing_rate', 'landingRate', 'landing_vs', 'landingVS']);

    totalFlightSeconds += Math.max(0, flightSeconds);
    totalDistanceNm += Math.max(0, distanceNm);
    if (landingRate != null && Number.isFinite(landingRate)) {
      landingRateSum += landingRate;
      landingRateCount += 1;
    }
  }

  return {
    total_flights: totalFlights,
    total_flight_seconds: Math.round(totalFlightSeconds),
    total_distance_nm: Number(totalDistanceNm.toFixed(2)),
    average_landing_rate: landingRateCount > 0 ? landingRateSum / landingRateCount : null,
  };
}

function formatDateLabel(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
}

function toneClassName(tone: RouteSuggestion['tags'][number]['tone']) {
  if (tone === 'green') return 'border-emerald-300/10 bg-emerald-300/8 text-emerald-200/85';
  if (tone === 'amber') return 'border-amber-200/10 bg-amber-200/8 text-amber-100/80';
  if (tone === 'blue') return 'border-sky-200/10 bg-sky-200/8 text-sky-100/80';
  return 'border-white/[0.05] bg-white/[0.03] text-[#9ba3af]';
}

function buildMapUrl(route: RouteSuggestion) {
  const padding = 3;
  const minLon = Math.min(route.dep.lon, route.arr.lon) - padding;
  const maxLon = Math.max(route.dep.lon, route.arr.lon) + padding;
  const minLat = Math.min(route.dep.lat, route.arr.lat) - padding;
  const maxLat = Math.max(route.dep.lat, route.arr.lat) + padding;
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik`;
}

function calculatePayloadKg(passengers: number, bagPassengers: number) {
  return passengers * 84 + bagPassengers * 20;
}

function extractAirportCoordinates(record: AirportApiRecord | null | undefined): { lat: number; lon: number } | null {
  if (!record) return null;
  const lat = typeof record.latitude === 'number' && Number.isFinite(record.latitude) ? record.latitude : null;
  const lon = typeof record.longitude === 'number' && Number.isFinite(record.longitude) ? record.longitude : null;
  if (lat == null || lon == null) return null;
  return { lat, lon };
}

function distanceKmBetween(lat1: number, lon1: number, lat2: number, lon2: number) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusKm * c;
}

async function fetchAirportByCode(code: string): Promise<AirportLookupResult> {
  try {
    const airport = await invoke<AirportApiRecord | null>('lookup_airport', { code });
    if (!airport) return { kind: 'not_found', debug: `tauri lookup_airport(${code}) => not_found` };
    return { kind: 'ok', airport, debug: `tauri lookup_airport(${code}) => ok` };
  } catch (tauriError) {
    const tauriMessage = tauriError instanceof Error ? tauriError.message : String(tauriError);
    try {
      const payload = await apiRequest<{ data?: AirportApiRecord }>(`/api/airports/${code.trim().toUpperCase()}`, {
        method: 'GET',
      });
      if (!payload?.data) {
        return { kind: 'not_found', debug: `fallback apiRequest(/api/airports/${code}) => empty` };
      }
      return {
        kind: 'ok',
        airport: payload.data,
        debug: `fallback apiRequest(/api/airports/${code}) => ok (tauri failed: ${tauriMessage})`,
      };
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        return {
          kind: 'not_found',
          debug: `fallback 404 /api/airports/${code} (tauri failed: ${tauriMessage})`,
        };
      }
      const fallbackMessage = error instanceof Error ? error.message : String(error);
      return {
        kind: 'unavailable',
        debug: `tauri failed: ${tauriMessage} | fallback failed: ${fallbackMessage}`,
      };
    }
  }
}

async function fetchRouteBaseInfo(departure: string, arrival: string): Promise<RouteLookupResult> {
  try {
    return await invoke<RouteLookupResult>('lookup_route_base_info', { departure, arrival });
  } catch {
    const dep = departure.trim().toUpperCase();
    const arr = arrival.trim().toUpperCase();
    const payload = await apiRequest<RoutesApiResponse>(
      `/api/routes?departure=${encodeURIComponent(dep)}&arrival=${encodeURIComponent(arr)}&hidden=false&limit=100`,
      { method: 'GET' }
    );

    const routes = (payload?.data ?? []).filter(
      (route) =>
        route.departure_airport_code?.toUpperCase?.() === dep &&
        route.arrival_airport_code?.toUpperCase?.() === arr
    );
    if (routes.length === 0) return null;

    const toOperator = (route: RouteApiRecord) => {
      const source = route.callsign || route.flight_number || '';
      const code = source
        .toUpperCase()
        .split('')
        .filter((ch) => ch >= 'A' && ch <= 'Z')
        .slice(0, 3)
        .join('');
      return code || 'UNK';
    };

    const operators = Array.from(new Set(routes.map((route) => toOperator(route))));
    const estimatedTime = routes.find((route) => route.flight_length)?.flight_length || '00:00';
    const distanceNm = routes.find((route) => typeof route.flight_distance_nm === 'number')?.flight_distance_nm || 0;

    const normalizeFleetIds = (route: RouteApiRecord): number[] => {
      const merged = (route.fleet_source_ids ??
        route.available_fleet_ids ??
        route.fleet_ids ??
        []) as Array<number | string>;
      return merged
        .map((value) => {
          if (typeof value === 'number' && Number.isFinite(value)) return value;
          if (typeof value === 'string' && value.trim().length > 0) {
            const parsed = Number(value);
            if (Number.isFinite(parsed)) return parsed;
          }
          return null;
        })
        .filter((value): value is number => value != null);
    };

    const fleetIds = Array.from(
      new Set(
        routes.flatMap((route) => normalizeFleetIds(route))
      )
    );

    const fleetTypeMap = new Map<number, string>();
    await Promise.all(
      fleetIds.map(async (fleetId) => {
        try {
          const fleet = await apiRequest<FleetApiResponse>(`/api/fleets/${fleetId}`, { method: 'GET' });
          const typeCode = fleet?.data?.type_code?.trim().toUpperCase();
          if (typeCode) {
            fleetTypeMap.set(fleetId, typeCode);
          }
        } catch {
          // ignore a single fleet lookup failure and continue with partial data
        }
      })
    );

    const aircraftTypes = Array.from(new Set([...fleetTypeMap.values()]));
    const flightOptions = routes.map((route) => {
      const fleetSourceIds = normalizeFleetIds(route);
      const operator = toOperator(route);
      const flightNumber =
        route.flight_number ||
        route.callsign ||
        `${operator}${String(route.id)}`;
      return {
        id: String(route.source_route_id ?? route.id),
        flightNumber,
        operator,
        callsign: route.callsign || flightNumber,
        fleetSourceIds,
        aircraftTypes: Array.from(
          new Set(
            fleetSourceIds
              .map((fleetId) => fleetTypeMap.get(fleetId))
              .filter((value): value is string => Boolean(value))
          )
        ),
      };
    });

    return {
      departureIcao: dep,
      arrivalIcao: arr,
      operators,
      estimatedTime,
      distanceNm,
      aircraftTypes,
      flightOptions,
    };
  }
}

async function fetchAircraftByFlightFleet(sourceFleetIds: number[], typeCode?: string): Promise<AircraftLookupItem[]> {
  try {
    return await invoke<AircraftLookupItem[]>('lookup_aircraft_by_fleet_sources', {
      sourceFleetIds,
      typeCode: typeCode ?? null,
    });
  } catch {
    const wantedType = typeCode?.trim().toUpperCase();
    const dedup = new Map<string, AircraftLookupItem>();

    await Promise.all(
      Array.from(new Set(sourceFleetIds)).map(async (fleetId) => {
        try {
          const payload = await apiRequest<AircraftApiResponse>(`/api/aircraft?sourceFleetId=${fleetId}&limit=200`, {
            method: 'GET',
          });
          for (const aircraft of payload?.data ?? []) {
            const fleetTypeCode = aircraft.fleet_type_code?.trim().toUpperCase() || null;
            if (wantedType && fleetTypeCode !== wantedType) continue;
            if (!dedup.has(aircraft.registration)) {
              dedup.set(aircraft.registration, {
                registration: aircraft.registration,
                name: aircraft.name,
                selcal: aircraft.selcal ?? null,
                passengers: aircraft.passengers ?? null,
                sourceFleetId: aircraft.source_fleet_id ?? null,
                fleetName: aircraft.fleet_name ?? null,
                fleetTypeCode,
              });
            }
          }
        } catch {
          // continue with remaining fleets
        }
      })
    );

    return Array.from(dedup.values());
  }
}

function Panel({
  title,
  eyebrow,
  children,
  className,
}: {
  title: string;
  eyebrow: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-[10px] bg-[#161616] p-[18px] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]', className)}>
      <p className="text-[10px] uppercase tracking-[0.29em] text-[#6b7280]">{eyebrow}</p>
      <h2 className="mt-2 text-[13px] font-medium text-[#e5e7eb]">{title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function HomeHeader({
  quote,
  stats,
}: {
  quote: string;
  stats: { label: string; value: string; hint?: string; hintTone?: 'blue' | 'amber' | 'green' | 'cyan' | 'rose' }[];
}) {
  return (
    <section className="rounded-[10px] bg-[#151515] px-5 py-5 shadow-[0_16px_32px_rgba(0,0,0,0.24),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <p className="text-[10px] uppercase tracking-[0.29em] text-[#6b7280]">Home</p>
          <h1 className="mt-2 text-[22px] font-medium tracking-[-0.03em] text-white">Ciallo～(∠・ω&lt; )⌒☆</h1>
          <p className="mt-2 max-w-xl text-[12px] leading-5 text-[#98a0ab]">{quote}</p>
        </div>

        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {stats.map((item) => (
            <div key={item.label} className="min-w-[120px] rounded-[9px] bg-[#1a1a1a] px-3.5 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
              <div className="text-[10px] uppercase tracking-[0.23em] text-[#6b7280]">{item.label}</div>
              <div className="mt-2 text-[13px] font-medium text-[#e5e7eb]">{item.value}</div>
              {item.hint ? (
                <div
                  className={cn(
                    'mt-1 inline-flex items-center rounded-[8px] border px-2 py-0.5 text-[9px]',
                    item.hintTone === 'rose'
                      ? 'border-rose-200/22 bg-rose-200/10 text-rose-100/90'
                      : item.hintTone === 'amber'
                        ? 'border-amber-200/22 bg-amber-200/10 text-amber-100/90'
                        : item.hintTone === 'green'
                          ? 'border-emerald-200/22 bg-emerald-200/10 text-emerald-100/90'
                          : item.hintTone === 'cyan'
                            ? 'border-cyan-200/22 bg-cyan-200/10 text-cyan-100/90'
                            : 'border-sky-200/20 bg-sky-200/8 text-sky-100/85'
                  )}
                >
                  {item.hint}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function PilotInfoPanel({
  lastFlightSince,
  currentAirport,
  pilotName,
  pilotUsername,
  rankLabel,
}: {
  lastFlightSince: string;
  currentAirport: string;
  pilotName: string;
  pilotUsername: string;
  rankLabel: string;
}) {
  const initials = pilotName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'PI';

  return (
    <Panel title={pilotName} eyebrow="Pilot">
      <div className="rounded-[10px] border border-white/[0.08] bg-[#121212] px-3 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
        <div className="mb-2 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-[#1b1b1b] font-mono text-[10px] text-[#dbe1ec]">
            {initials}
          </div>
          <div className="min-w-0">
            <div className="truncate font-mono text-[11px] text-[#dbe1ec]">{pilotUsername}</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[9px] uppercase tracking-[0.12em] text-[#7f8794]">
              <span>{rankLabel}</span>
            </div>
          </div>
        </div>
        <div className="grid gap-2 text-[11px]">
          <div className="flex items-center justify-between text-[#7f8794]">
            <span className="uppercase tracking-[0.12em]">Last Flight</span>
            <span className="font-mono text-[#e2e6ee]">{lastFlightSince}</span>
          </div>
          <div className="flex items-center justify-between text-[#7f8794]">
            <span className="uppercase tracking-[0.12em]">Airport</span>
            <span className="font-mono text-[#e2e6ee]">{currentAirport}</span>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function DispatchedFlightCard({
  dispatch,
  simulatorLabel,
  statusHint,
  showAutoWait,
  isExecuting,
  onDelete,
}: {
  dispatch: DispatchedFlight | null;
  simulatorLabel: string;
  statusHint: string;
  showAutoWait: boolean;
  isExecuting: boolean;
  onDelete: () => void;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  return (
    <section className="rounded-[10px] bg-[#161616] p-[18px] shadow-[0_14px_28px_rgba(0,0,0,0.2),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-[0.29em] text-[#6b7280]">Flight</p>
          <h2 className="mt-1.5 text-[13px] font-medium text-white">当前已签派航班</h2>
        </div>
        <div className="text-[10px] tracking-[0.05em] text-[#7f8794]">模拟器 {simulatorLabel}</div>
      </div>

      {!dispatch ? (
        <div className="mt-4 rounded-[9px] bg-[#1a1a1a] px-5 py-6 text-[12px] text-[#7c8491] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
          还没有签派航班。先在下方快速签派区域创建一个今天想飞的航班。
        </div>
      ) : (
        <div className="mt-4 rounded-[9px] bg-[#1a1a1a] px-5 py-4 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
          <div className="flex items-start justify-between gap-6">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-3">
                <div className="font-mono text-[14px] text-white">{dispatch.selectedFlight.flightNumber}</div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#777777]">
                  <span>{dispatch.distanceNm.toLocaleString('zh-CN')} nm</span>
                  <span>{dispatch.estimatedTime}</span>
                </div>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[12px] text-[#9a9a9a]">
                <span>{dispatch.departureIcao}</span>
                <span className="text-[#575757]">&rarr;</span>
                <span>{dispatch.arrivalIcao}</span>
              </div>
            </div>

            <div className="flex flex-col items-end gap-1.5 pt-0.5 text-[11px]">
              {!isExecuting ? (
                confirmingDelete ? (
                  <>
                    <button onClick={onDelete} className="text-rose-300 transition-colors hover:text-rose-200">
                      确认删除
                    </button>
                    <button onClick={() => setConfirmingDelete(false)} className="text-[#6f6f6f] transition-colors hover:text-white">
                      取消
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setConfirmingDelete(true)}
                    className="flex items-center gap-1 text-rose-300 transition-colors hover:text-rose-200"
                  >
                    <Trash2 className="h-3 w-3" />
                    删除签派
                  </button>
                )
              ) : null}

              {isExecuting ? (
                <div className="codex-waiting-text text-[11px]">正在执行航班...</div>
              ) : showAutoWait ? (
                <div className="max-w-[240px] text-right">
                  <div className="codex-waiting-text text-[11px]">等待您泊入机位...</div>
                  <div className="mt-1 text-[9px] leading-3 text-[#7f8794]">{statusHint}</div>
                </div>
              ) : (
                <div className="max-w-[220px] text-right text-[10px] leading-4 text-[#7d8693]">{statusHint}</div>
              )}
            </div>
          </div>

          {!showAutoWait && !isExecuting ? (
            <div className="mt-3 grid gap-2 text-[11px] text-[#6f6f6f] sm:grid-cols-2">
              <div>{dispatch.selectedAircraftType} / {dispatch.selectedRegistration}</div>
              <div>CI {dispatch.costIndex} / {dispatch.flightLevel} / {dispatch.network}</div>
            </div>
          ) : null}

        </div>
      )}
    </section>
  );
}

function DispatchPanel({
  departure,
  arrival,
  currentAirportIcao,
  onDepartureChange,
  onArrivalChange,
  onUseSuggestion,
  onInspire,
  queryResult,
  queryOpen,
  queryEmpty,
  queryPending,
  queryError,
  onCloseQuery,
  onInputFocus,
  selectedAircraftType,
  onSelectedAircraftTypeChange,
  simbriefConfigured,
  simbriefImporting,
  onOpenSimbriefImport,
  onOpenAutoGenerate,
}: {
  departure: string;
  arrival: string;
  currentAirportIcao: string;
  onDepartureChange: (value: string) => void;
  onArrivalChange: (value: string) => void;
  onUseSuggestion: (route: RouteSuggestion) => void;
  onInspire: () => void;
  queryResult: DispatchBaseInfo | null;
  queryOpen: boolean;
  queryEmpty: boolean;
  queryPending: boolean;
  queryError: string | null;
  onCloseQuery: () => void;
  onInputFocus: () => void;
  selectedAircraftType: string;
  onSelectedAircraftTypeChange: (value: string) => void;
  simbriefConfigured: boolean;
  simbriefImporting: boolean;
  onOpenSimbriefImport: () => void;
  onOpenAutoGenerate: () => void;
}) {
  const panelRef = useRef<HTMLElement | null>(null);
  const queryCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!queryOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (queryCardRef.current?.contains(target)) return;

      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      onCloseQuery();
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [onCloseQuery, queryOpen]);

  const handleFieldFocus = () => {
    onInputFocus();
  };

  const resultDepartureIcao = (queryResult?.departureIcao ?? departure).trim().toUpperCase();
  const resultArrivalIcao = (queryResult?.arrivalIcao ?? arrival).trim().toUpperCase();
  const showJumpseatTag =
    resultDepartureIcao.length === 4 &&
    currentAirportIcao.length === 4 &&
    resultDepartureIcao !== currentAirportIcao;
  const hasSelectableAircraftType = selectedAircraftType.trim().length > 0;

  return (
    <section ref={panelRef} className="relative rounded-[10px] bg-[#161616] p-[18px] shadow-[0_16px_30px_rgba(0,0,0,0.24),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="mb-3">
        <p className="text-[10px] uppercase tracking-[0.24em] text-[#666666]">DISPATCH</p>
        <h2 className="mt-1.5 text-[13px] font-medium text-white">快速签派</h2>
        <p className="mt-1 text-[12px] leading-5 text-[#888888]">输入起飞机场和落地机场 ICAO, 获取可签派航班。</p>
      </div>

      <div ref={queryCardRef} className="relative rounded-[10px] bg-[#191919] p-4 shadow-[0_12px_24px_rgba(0,0,0,0.18),inset_0_0_0_1px_rgba(255,255,255,0.04)]">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-[11px] text-[#666666]">输入起降机场...</div>
          <button onClick={onInspire} className="flex items-center gap-1 text-[10px] text-[#8b93a1] transition-colors hover:text-[#e5e7eb]">
            <Sparkles className="h-3 w-3" />
            来点灵感?
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="group rounded-[9px] bg-[#202020] px-3.5 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.03)] transition-colors focus-within:bg-[#232323] focus-within:shadow-[inset_0_0_0_1px_rgba(229,231,235,0.12)]">
            <span className="block text-[10px] uppercase tracking-[0.18em] text-[#666666]">起飞机场</span>
            <input
              value={departure}
              onChange={(event) => onDepartureChange(event.target.value.toUpperCase().slice(0, 4))}
              onFocus={handleFieldFocus}
              placeholder="ZBAA"
              className="mt-1 h-7 w-full border-0 bg-transparent p-0 font-mono text-[14px] tracking-[0.18em] text-[#e5e7eb] outline-none placeholder:text-[#4f4f4f]"
            />
          </label>

          <label className="group rounded-[9px] bg-[#202020] px-3.5 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.03)] transition-colors focus-within:bg-[#232323] focus-within:shadow-[inset_0_0_0_1px_rgba(229,231,235,0.12)]">
            <span className="block text-[10px] uppercase tracking-[0.18em] text-[#666666]">目的地</span>
            <input
              value={arrival}
              onChange={(event) => onArrivalChange(event.target.value.toUpperCase().slice(0, 4))}
              onFocus={handleFieldFocus}
              placeholder="ZSPD"
              className="mt-1 h-7 w-full border-0 bg-transparent p-0 font-mono text-[14px] tracking-[0.18em] text-[#e5e7eb] outline-none placeholder:text-[#4f4f4f]"
            />
          </label>
        </div>

        {queryError || queryPending ? (
          <div className={cn('mt-2 text-[10px]', queryError ? 'text-rose-200' : 'text-[#8b93a1]')}>
            {queryError ?? '稍安勿躁...'}
          </div>
        ) : null}

        {queryOpen && (queryResult || queryEmpty) ? (
          <div className="codex-pop-in codex-float-sheen absolute left-0 right-0 top-[calc(100%+10px)] z-30 rounded-[10px] border border-white/[0.14] bg-[linear-gradient(180deg,rgba(28,28,28,0.88),rgba(18,18,18,0.84))] p-4 backdrop-blur-xl shadow-[0_26px_60px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.04)]">
            <div className="mb-2 inline-flex items-center rounded-[7px] border border-sky-300/20 bg-sky-300/[0.08] px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] text-sky-100/80">
              查询结果
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="font-mono text-[12px] text-white">
                  {resultDepartureIcao} <span className="text-[#575757]">&rarr;</span> {resultArrivalIcao}
                </div>
                {showJumpseatTag ? (
                  <div className="mt-1 inline-flex items-center rounded-[8px] border border-amber-200/10 bg-amber-200/8 px-2 py-0.5 text-[10px] text-amber-100/80">
                    将会 Jumpseat 至 {resultDepartureIcao}
                  </div>
                ) : null}
                <div className="mt-1 text-[10px] text-[#777777]">{queryEmpty ? '未查询到可用航线' : '基础航班信息已就绪'}</div>
              </div>
              <button onClick={onCloseQuery} className="text-[10px] text-[#8b93a1] transition-colors hover:text-white">
                收起
              </button>
            </div>

            {queryEmpty ? (
              <div className="mt-3 flex min-h-[184px] items-center justify-center rounded-[10px] border border-white/[0.05] bg-black/10 text-center">
                <div>
                  <pre className="font-mono text-[13px] leading-5 text-[#6f6f6f]">{'  ( ._.)\n /(   )\\\\\n   / \\\\'}</pre>
                  <div className="mt-4 text-[12px] text-[#d0d4db]">这条航线暂时不在数据库里</div>
                  <div className="mt-1 text-[11px] text-[#7d8591]">试试其他机场组合，或者稍后再回来看看。</div>
                </div>
              </div>
            ) : queryResult ? (
              <>
                <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.65fr)]">
                  <div className="rounded-[10px] border border-white/[0.08] bg-[#171717] p-3">
                    <div className="text-[9px] uppercase tracking-[0.18em] text-[#666666]">可选机型</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {queryResult.aircraftTypes.length > 0 ? (
                        queryResult.aircraftTypes.map((type) => (
                          <button
                            key={type}
                            type="button"
                            onClick={() => onSelectedAircraftTypeChange(type)}
                            className={cn(
                              'rounded-[8px] border px-2 py-1 text-[9px] transition-colors',
                              selectedAircraftType === type
                                ? 'border-white/[0.16] bg-white/[0.08] text-white'
                                : 'border-white/[0.08] bg-[#121212] text-[#8b93a1] hover:bg-white/[0.04] hover:text-white'
                            )}
                          >
                            {type}
                          </button>
                        ))
                      ) : (
                        <div className="text-[10px] text-[#6f6f6f]">暂未返回可用机型</div>
                      )}
                    </div>
                    <div className="mt-2 text-[10px] text-[#727b88]">
                      {hasSelectableAircraftType ? `已选择 ${selectedAircraftType}` : '请先选择一个机型，再决定签派来源。'}
                    </div>
                  </div>

                  <div className="grid gap-3">
                    <div className="rounded-[10px] border border-white/[0.08] bg-[#171717] p-3">
                      <div className="text-[9px] uppercase tracking-[0.18em] text-[#666666]">航司代码</div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {queryResult.operators.map((operator) => (
                          <span key={operator} className="rounded-[8px] border border-white/[0.08] bg-[#121212] px-2 py-1 text-[9px] text-white">
                            {operator}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-[10px] border border-white/[0.08] bg-[#171717] p-3 text-[10px] text-[#8f8f8f]">
                      <div className="flex items-center justify-between">
                        <span>预计时间</span>
                        <span className="font-mono text-white">{queryResult.estimatedTime}</span>
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <span>距离</span>
                        <span className="font-mono text-white">{queryResult.distanceNm.toLocaleString('zh-CN')} nm</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-end gap-4">
                  <button
                    type="button"
                    onClick={() => void onOpenSimbriefImport()}
                    disabled={!hasSelectableAircraftType || simbriefImporting}
                    className={cn(
                      'text-[10px] transition-colors',
                      hasSelectableAircraftType && !simbriefImporting
                        ? 'text-white hover:text-[#d8d8d8]'
                        : 'cursor-not-allowed text-[#5d6470]'
                    )}
                    title={
                      !hasSelectableAircraftType
                        ? '请先选择机型'
                        : simbriefImporting
                          ? '正在从 SimBrief 获取最新签派单'
                        : simbriefConfigured
                          ? '将使用 SimBrief username 获取签派单'
                          : '请先在设置中填写 SimBrief username'
                    }
                  >
                    {simbriefImporting ? '正在获取 SimBrief 签派单...' : '从 SimBrief 获取签派单'}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAutoGenerate}
                    disabled={!hasSelectableAircraftType}
                    className={cn(
                      'text-[10px] transition-colors',
                      hasSelectableAircraftType
                        ? 'text-white hover:text-[#d8d8d8]'
                        : 'cursor-not-allowed text-[#5d6470]'
                    )}
                    title={!hasSelectableAircraftType ? '请先选择机型' : '下一步会从推荐航路生成签派单'}
                  >
                    手动签派
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[11px] text-[#666666]">推荐航线</p>
          <p className="text-[11px] text-[#555555]">点击卡片快速填入 ICAO</p>
        </div>

        <div className="grid gap-2 lg:grid-cols-2">
          {ROUTE_SUGGESTIONS.map((route) => (
            <button
              key={`${route.dep.icao}-${route.arr.icao}`}
              onClick={() => onUseSuggestion(route)}
              className="rounded-[10px] border border-white/[0.08] bg-[#121212] px-2.5 py-2 text-left hover:bg-white/[0.04]"
            >
              <div className="flex items-center justify-between">
                <div className="font-mono text-[12px] text-white">
                  {route.dep.icao} <span className="text-[#5f5f5f]">&rarr;</span> {route.arr.icao}
                </div>
                <div className="text-[10px] text-[#888888]">{route.duration}</div>
              </div>
              <div className="mt-1 text-[10px] text-[#777777]">{route.distanceNm.toLocaleString('zh-CN')} nm</div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {route.tags.map((tag) => (
                  <span key={tag.label} className={cn('rounded-full border px-1.5 py-0.5 text-[9px]', toneClassName(tag.tone))}>
                    {tag.label}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function SimpleNoticeModal({
  open,
  title,
  body,
  onClose,
}: {
  open: boolean;
  title: string;
  body: string;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" onClick={onClose}>
      <div
        className="codex-pop-in w-full max-w-sm rounded-[14px] border border-white/[0.08] bg-[#121212] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.4)]"
        onClick={(event) => event.stopPropagation()}
      >
        <p className="text-[10px] uppercase tracking-[0.24em] text-[#666666]">Notice</p>
        <h3 className="mt-1.5 text-[14px] font-medium text-white">{title}</h3>
        <p className="mt-2 text-[12px] leading-5 text-[#888888]">{body}</p>
        <div className="mt-4 flex justify-end">
          <button onClick={onClose} className="text-[11px] text-white transition-colors hover:text-[#d8d8d8]">
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

function AirportSetupModal({
  open,
  initialValue,
  onConfirm,
}: {
  open: boolean;
  initialValue: string;
  onConfirm: (icao: string) => void;
}) {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (!open) return;
    setValue(initialValue);
  }, [initialValue, open]);

  if (!open) return null;

  const normalized = value.trim().toUpperCase();
  const isValid = /^[A-Z]{4}$/.test(normalized);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
      <div className="codex-pop-in w-full max-w-sm rounded-[14px] border border-white/[0.08] bg-[#121212] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.4)]">
        <p className="text-[10px] uppercase tracking-[0.24em] text-[#666666]">Pilot Airport</p>
        <h3 className="mt-1.5 text-[14px] font-medium text-white">设置当前所在机场</h3>
        <p className="mt-2 text-[12px] leading-5 text-[#8a8a8a]">
          当前账号还没有可用的机场位置，请输入你当前所在机场 ICAO。
        </p>

        <div className="mt-3 rounded-[9px] bg-[#1b1b1b] px-3 py-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="text-[10px] uppercase tracking-[0.18em] text-[#666666]">ICAO</div>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value.toUpperCase().slice(0, 4))}
            placeholder="ZBAA"
            className="mt-1 h-7 w-full border-0 bg-transparent p-0 font-mono text-[14px] tracking-[0.18em] text-[#e5e7eb] outline-none placeholder:text-[#4f4f4f]"
          />
        </div>

        <div className="mt-1 text-[10px] text-[#7d8591]">仅支持 4 位 ICAO 代码。</div>

        <div className="mt-4 flex justify-end">
          <button
            onClick={() => onConfirm(normalized)}
            disabled={!isValid}
            className="rounded-[8px] border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[11px] text-[#d9e0eb] hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-50"
          >
            确认
          </button>
        </div>
      </div>
    </div>
  );
}

function StepBadge({
  active,
  completed,
  label,
  index,
}: {
  active: boolean;
  completed: boolean;
  label: string;
  index: number;
}) {
  return (
    <div className="flex items-center gap-2">
      <div
        className={cn(
          'flex h-5 w-5 items-center justify-center rounded-full border text-[10px]',
          active
            ? 'border-white/[0.16] bg-white/[0.08] text-white'
            : completed
              ? 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300'
              : 'border-white/[0.08] bg-transparent text-[#777777]'
        )}
      >
        {index}
      </div>
      <span className={cn('text-[11px]', active ? 'text-white' : 'text-[#777777]')}>{label}</span>
    </div>
  );
}

function SimbriefTag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex w-fit items-center rounded-[7px] border border-sky-200/10 bg-sky-200/8 px-2 py-0.5 text-[9px] text-sky-100/80">
      {children}
    </span>
  );
}

function EditableDispatchField({
  label,
  value,
  suffix,
  tags,
  inputMode = 'text',
  onChange,
}: {
  label: string;
  value: string;
  suffix?: string;
  tags?: string[];
  inputMode?: 'text' | 'numeric';
  onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);

  return (
    <div className="group rounded-[9px] bg-[#1b1b1b] px-3 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] text-[#6b7280]">{label}</div>
        <button
          type="button"
          onClick={() => setEditing((current) => !current)}
          className="rounded-[6px] p-1 text-[#6f7784] opacity-0 transition group-hover:opacity-100 hover:bg-white/[0.05] hover:text-[#e5e7eb] focus:opacity-100"
          aria-label={`编辑${label}`}
        >
          <Pencil className="h-3 w-3" />
        </button>
      </div>

      {editing ? (
        <input
          value={value}
          inputMode={inputMode === 'numeric' ? 'numeric' : undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
          }}
          autoFocus
          className="mt-2 h-7 w-full rounded-[7px] bg-[#111111] px-2 font-mono text-[12px] text-[#e5e7eb] outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)] focus:shadow-[inset_0_0_0_1px_rgba(229,231,235,0.16)]"
        />
      ) : (
        <div className="mt-2 font-mono text-[13px] text-[#e5e7eb]">
          {value || '--'}{suffix ? ` ${suffix}` : ''}
        </div>
      )}

      {tags && tags.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {tags.map((tag) => <SimbriefTag key={tag}>{tag}</SimbriefTag>)}
        </div>
      ) : null}
    </div>
  );
}

function EditableSelectField<T>({
  label,
  value,
  options,
  getKey,
  getLabel,
  getMeta,
  tags,
  loading,
  emptyText = '暂无可选项',
  onSelect,
}: {
  label: string;
  value: string;
  options: T[];
  getKey: (option: T) => string;
  getLabel: (option: T) => string;
  getMeta?: (option: T) => string | null | undefined;
  tags?: string[];
  loading?: boolean;
  emptyText?: string;
  onSelect: (option: T) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const filteredOptions = useMemo(() => {
    const keyword = query.trim().toUpperCase();
    if (!keyword) return options;
    return options.filter((option) => {
      const labelText = getLabel(option).toUpperCase();
      const metaText = getMeta?.(option)?.toUpperCase() ?? '';
      return labelText.includes(keyword) || metaText.includes(keyword);
    });
  }, [getLabel, getMeta, options, query]);

  return (
    <div
      className={cn(
        'group relative rounded-[9px] bg-[#1b1b1b] px-3 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]',
        editing && 'z-[2200]'
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] text-[#6b7280]">{label}</div>
        <button
          type="button"
          onClick={() => {
            setEditing((current) => !current);
            setQuery('');
          }}
          className="rounded-[6px] p-1 text-[#6f7784] opacity-0 transition group-hover:opacity-100 hover:bg-white/[0.05] hover:text-[#e5e7eb] focus:opacity-100"
          aria-label={`选择${label}`}
        >
          <Pencil className="h-3 w-3" />
        </button>
      </div>

      <div className="mt-2 font-mono text-[13px] text-[#e5e7eb]">{value || '--'}</div>

      {tags && tags.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {tags.map((tag) => <SimbriefTag key={tag}>{tag}</SimbriefTag>)}
        </div>
      ) : null}

      {editing ? (
        <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-[2300] rounded-[10px] border border-white/[0.08] bg-[rgba(18,18,18,0.88)] p-2 shadow-[0_18px_44px_rgba(0,0,0,0.38)] backdrop-blur-xl">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`搜索${label}`}
            autoFocus
            className="h-7 w-full rounded-[7px] bg-[#0f0f0f] px-2 text-[10px] text-[#e5e7eb] outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)] placeholder:text-[#525864]"
          />
          <div className="mt-2 max-h-[220px] overflow-y-auto">
            {loading ? (
              <div className="px-2 py-5 text-center text-[10px] text-[#7d8591]">正在加载...</div>
            ) : filteredOptions.length === 0 ? (
              <div className="px-2 py-5 text-center text-[10px] text-[#7d8591]">{emptyText}</div>
            ) : (
              filteredOptions.map((option) => (
                <button
                  key={getKey(option)}
                  type="button"
                  onClick={() => {
                    onSelect(option);
                    setEditing(false);
                    setQuery('');
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-[8px] px-2 py-2 text-left hover:bg-white/[0.05]"
                >
                  <span className="font-mono text-[10px] text-[#e5e7eb]">{getLabel(option)}</span>
                  {getMeta?.(option) ? <span className="truncate text-[9px] text-[#7d8591]">{getMeta(option)}</span> : null}
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SimbriefDispatchSheet({
  sheet,
  creating,
  onBack,
  onConfirm,
}: {
  sheet: SimbriefDispatchSheetState;
  creating: boolean;
  onBack: () => void;
  onConfirm: (sheet: SimbriefDispatchSheetState) => void;
}) {
  const { baseInfo, imported } = sheet;
  const estimatedTime = imported.estimatedTime || baseInfo.estimatedTime;
  const [draft, setDraft] = useState(sheet);
  const [aircraftOptions, setAircraftOptions] = useState<AircraftLookupItem[]>([]);
  const [aircraftLoading, setAircraftLoading] = useState(false);
  const [aircraftError, setAircraftError] = useState<string | null>(null);
  const [metarLoading, setMetarLoading] = useState(false);
  const [metarError, setMetarError] = useState<string | null>(null);
  const [depMetar, setDepMetar] = useState<string | null>(null);
  const [arrMetar, setArrMetar] = useState<string | null>(null);
  const passengerWeightKg = draft.passengers * 84;
  const payloadKg = passengerWeightKg + draft.cargoKg;
  const simbriefGeneratedLabel = new Date(imported.generatedAtMs).toLocaleString('zh-CN');
  const aircraftTypeOptions = draft.selectedFlight.aircraftTypes.length > 0 ? draft.selectedFlight.aircraftTypes : baseInfo.aircraftTypes;
  const depMetarHighlights = useMemo(() => extractMetarHighlights(depMetar), [depMetar]);
  const arrMetarHighlights = useMemo(() => extractMetarHighlights(arrMetar), [arrMetar]);
  const updateDraft = <K extends keyof SimbriefDispatchSheetState>(key: K, value: SimbriefDispatchSheetState[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const updateNumber = (key: 'passengers' | 'cargoKg' | 'fuelKg', value: string) => {
    const parsed = Number(value);
    updateDraft(key, Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0);
  };

  useEffect(() => {
    const sourceFleetIds = Array.isArray(draft.selectedFlight.fleetSourceIds)
      ? draft.selectedFlight.fleetSourceIds
          .map((id) => (typeof id === 'number' ? id : Number(id)))
          .filter((id) => Number.isFinite(id))
      : [];

    if (sourceFleetIds.length === 0 || !draft.selectedAircraftType) {
      setAircraftOptions([]);
      setAircraftError('当前航班未返回可用机队');
      return;
    }

    let cancelled = false;
    setAircraftLoading(true);
    setAircraftError(null);

    fetchAircraftByFlightFleet(sourceFleetIds, draft.selectedAircraftType)
      .then((list) => {
        if (cancelled) return;
        setAircraftOptions(list);
        if (list.length === 0) {
          setAircraftError('当前机型下没有可用飞机');
          return;
        }
        setDraft((current) => {
          if (list.some((aircraft) => aircraft.registration === current.selectedRegistration)) return current;
          return {
            ...current,
            selectedRegistration: list[0].registration,
          };
        });
      })
      .catch((error) => {
        if (cancelled) return;
        setAircraftOptions([]);
        setAircraftError(error instanceof Error ? error.message : '查询飞机失败');
      })
      .finally(() => {
        if (!cancelled) setAircraftLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [draft.selectedAircraftType, draft.selectedFlight]);

  useEffect(() => {
    let cancelled = false;
    setMetarLoading(true);
    setMetarError(null);

    Promise.all([fetchMetarByIcao(baseInfo.departureIcao), fetchMetarByIcao(baseInfo.arrivalIcao)])
      .then(([dep, arr]) => {
        if (cancelled) return;
        setDepMetar(dep);
        setArrMetar(arr);
      })
      .catch((error) => {
        if (cancelled) return;
        setMetarError(error instanceof Error ? error.message : 'METAR 查询失败');
        setDepMetar(null);
        setArrMetar(null);
      })
      .finally(() => {
        if (!cancelled) setMetarLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [baseInfo.arrivalIcao, baseInfo.departureIcao]);

  const selectFlight = (flight: DispatchFlightOption) => {
    const nextTypes = flight.aircraftTypes.length > 0 ? flight.aircraftTypes : baseInfo.aircraftTypes;
    setDraft((current) => ({
      ...current,
      selectedFlight: flight,
      callsign: flight.callsign,
      selectedAircraftType: nextTypes.includes(current.selectedAircraftType)
        ? current.selectedAircraftType
        : nextTypes[0] ?? current.selectedAircraftType,
      selectedRegistration: '',
    }));
  };

  return (
    <div className="h-full bg-[var(--app-bg)] p-5 md:p-6">
      <div className="codex-fade-in flex h-full min-h-0 flex-col gap-4">
        <section className="rounded-[10px] bg-[#151515] px-5 py-4 shadow-[0_16px_32px_rgba(0,0,0,0.24),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[10px] uppercase tracking-[0.26em] text-[#6b7280]">SimBrief Dispatch</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <h1 className="font-mono text-[18px] text-[#e5e7eb]">{draft.selectedFlight.flightNumber}</h1>
                {imported.flightNumber ? <SimbriefTag>simbrief: {imported.flightNumber}</SimbriefTag> : null}
                <span className="rounded-[7px] border border-emerald-300/10 bg-emerald-300/8 px-2 py-1 text-[9px] text-emerald-200/85">
                  {draft.selectedFlight.operator}
                </span>
              </div>
              <p className="mt-2 text-[12px] text-[#8b93a1]">
                {baseInfo.departureIcao} <span className="text-[#5f6672]">→</span> {baseInfo.arrivalIcao} · SimBrief generated {simbriefGeneratedLabel}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 rounded-[10px] bg-white/[0.035] p-1 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]">
              <button
                type="button"
                onClick={onBack}
                className="rounded-[8px] border border-white/[0.1] bg-[#1d1d1d] px-3.5 py-1.5 text-[11px] text-[#c7cdd6] shadow-[0_6px_14px_rgba(0,0,0,0.18)] transition-colors hover:border-white/[0.16] hover:bg-[#252525] hover:text-white"
              >
                返回
              </button>
              <button
                type="button"
                onClick={() => onConfirm(draft)}
                disabled={creating}
                className="rounded-[8px] border border-emerald-200/25 bg-[#d8e6dc] px-3.5 py-1.5 text-[11px] font-medium text-[#0b1610] shadow-[0_8px_18px_rgba(0,0,0,0.24),0_0_18px_rgba(167,243,208,0.08)] transition-colors hover:bg-[#eef7f0] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creating ? '创建中...' : '确认签派'}
              </button>
            </div>
          </div>
        </section>

        <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.55fr)]">
          <div className="flex min-h-0 flex-col gap-4">
            <section className="relative z-[1200] rounded-[10px] bg-[#161616] p-4 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <p className="text-[10px] uppercase tracking-[0.24em] text-[#6b7280]">Flight</p>
              <div className="mt-4 grid gap-3 md:grid-cols-5">
                <div className="rounded-[9px] bg-[#1b1b1b] px-3 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
                  <div className="text-[10px] text-[#6b7280]">航线</div>
                  <div className="mt-2 font-mono text-[13px] text-[#e5e7eb]">{baseInfo.departureIcao} → {baseInfo.arrivalIcao}</div>
                </div>
                <EditableSelectField
                  label="航班号"
                  value={draft.selectedFlight.flightNumber}
                  options={baseInfo.flightOptions}
                  getKey={(option) => option.id}
                  getLabel={(option) => option.flightNumber}
                  getMeta={(option) => `${option.operator} / ${option.callsign}`}
                  tags={draft.flightTags}
                  onSelect={selectFlight}
                />
                <EditableSelectField
                  label="机型"
                  value={draft.selectedAircraftType}
                  options={aircraftTypeOptions}
                  getKey={(option) => option}
                  getLabel={(option) => option}
                  tags={draft.aircraftTypeTags}
                  onSelect={(type) => {
                    updateDraft('selectedAircraftType', type);
                    updateDraft('selectedRegistration', '');
                  }}
                />
                <EditableSelectField
                  label="注册号"
                  value={draft.selectedRegistration}
                  options={aircraftOptions}
                  getKey={(option) => option.registration}
                  getLabel={(option) => option.registration}
                  getMeta={(option) => option.name}
                  tags={draft.aircraftRegistrationTags}
                  loading={aircraftLoading}
                  emptyText={aircraftError ?? '当前条件下没有可用飞机'}
                  onSelect={(aircraft) => updateDraft('selectedRegistration', aircraft.registration)}
                />
                <div className="rounded-[9px] bg-[#1b1b1b] px-3 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
                  <div className="text-[10px] text-[#6b7280]">预计飞行时间</div>
                  <div className="mt-2 font-mono text-[13px] text-[#e5e7eb]">{estimatedTime || '--:--'}</div>
                </div>
              </div>
            </section>

            <section className="relative z-0 min-h-0 flex-1 rounded-[10px] bg-[#161616] p-4 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-[0.24em] text-[#6b7280]">Route Map</p>
                <span className="font-mono text-[10px] text-[#8b93a1]">{baseInfo.distanceNm.toLocaleString('zh-CN')} nm</span>
              </div>
              <SimbriefRouteMap
                departureIcao={baseInfo.departureIcao}
                arrivalIcao={baseInfo.arrivalIcao}
                routeText={imported.route}
                distanceNm={baseInfo.distanceNm}
              />
            </section>
          </div>

          <div className="flex min-h-0 flex-col gap-4">
            <section className="rounded-[10px] bg-[#161616] p-4 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <p className="text-[10px] uppercase tracking-[0.24em] text-[#6b7280]">Weather</p>
              {metarLoading ? (
                <div className="mt-3 text-[11px] text-[#8b93a1]">正在获取 METAR...</div>
              ) : (
                <div className="mt-3 space-y-3 font-mono text-[11px] leading-5 text-[#d4dae5]">
                  <div>
                    <div className="text-[9px] text-[#6b7280]">{baseInfo.departureIcao}</div>
                    <div>{depMetar ?? `${baseInfo.departureIcao} METAR unavailable`}</div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {depMetarHighlights.length > 0 ? (
                        depMetarHighlights.map((item) => (
                          <div
                            key={`${baseInfo.departureIcao}-${item.label}`}
                            className="rounded-[7px] bg-white/[0.04] px-2 py-1.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                          >
                            <div className="text-[9px] text-[#6b7280]">{item.label}</div>
                            <div className="mt-0.5 text-[10px] text-[#dbe2ee]">{item.value}</div>
                          </div>
                        ))
                      ) : (
                        <div className="col-span-2 rounded-[7px] bg-white/[0.03] px-2 py-1.5 text-[10px] text-[#6b7280] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
                          暂无可解析天气摘要
                        </div>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#6b7280]">{baseInfo.arrivalIcao}</div>
                    <div>{arrMetar ?? `${baseInfo.arrivalIcao} METAR unavailable`}</div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {arrMetarHighlights.length > 0 ? (
                        arrMetarHighlights.map((item) => (
                          <div
                            key={`${baseInfo.arrivalIcao}-${item.label}`}
                            className="rounded-[7px] bg-white/[0.04] px-2 py-1.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                          >
                            <div className="text-[9px] text-[#6b7280]">{item.label}</div>
                            <div className="mt-0.5 text-[10px] text-[#dbe2ee]">{item.value}</div>
                          </div>
                        ))
                      ) : (
                        <div className="col-span-2 rounded-[7px] bg-white/[0.03] px-2 py-1.5 text-[10px] text-[#6b7280] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
                          暂无可解析天气摘要
                        </div>
                      )}
                    </div>
                  </div>
                  {metarError ? <div className="text-[10px] text-rose-200/90">{metarError}</div> : null}
                </div>
              )}
            </section>

            <section className="rounded-[10px] bg-[#161616] p-4 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <p className="text-[10px] uppercase tracking-[0.24em] text-[#6b7280]">Plan</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <EditableDispatchField
                  label="巡航高度"
                  value={draft.flightLevel}
                  onChange={(value) => updateDraft('flightLevel', value.trim().toUpperCase())}
                />
                <EditableDispatchField
                  label="Cost Index"
                  value={draft.costIndex}
                  inputMode="numeric"
                  onChange={(value) => updateDraft('costIndex', value.replace(/\D/g, ''))}
                />
              </div>
            </section>

            <section className="rounded-[10px] bg-[#161616] p-4 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <p className="text-[10px] uppercase tracking-[0.24em] text-[#6b7280]">Load</p>
              <div className="mt-3 grid gap-2">
                <EditableDispatchField
                  label="乘客"
                  value={String(draft.passengers || '')}
                  suffix="pax"
                  inputMode="numeric"
                  onChange={(value) => updateNumber('passengers', value)}
                />
                <EditableDispatchField
                  label="货物"
                  value={String(draft.cargoKg || '')}
                  suffix="kg"
                  inputMode="numeric"
                  onChange={(value) => updateNumber('cargoKg', value)}
                />
                <EditableDispatchField
                  label="燃油"
                  value={String(draft.fuelKg || '')}
                  suffix="kg"
                  inputMode="numeric"
                  onChange={(value) => updateNumber('fuelKg', value)}
                />
                <div className="rounded-[8px] bg-[#1b1b1b] px-3 py-2 text-[11px] text-[#9ca3af] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
                  <div className="flex items-center justify-between">
                    <span>签派载荷</span>
                    <span className="font-mono text-[#e5e7eb]">{payloadKg.toLocaleString('zh-CN')} kg</span>
                  </div>
                </div>
              </div>
            </section>

          </div>
        </div>
      </div>
    </div>
  );
}

function DispatchFlow({
  data,
  onExit,
  onCreate,
}: {
  data: DispatchFlowState;
  onExit: () => void;
  onCreate: (flight: DispatchedFlight) => Promise<void>;
}) {
  const [step, setStep] = useState(1);
  const [summaryProgress, setSummaryProgress] = useState(0);
  const [flightPage, setFlightPage] = useState(0);
  const [selectedFlightId, setSelectedFlightId] = useState(data.initialSelectedFlightId ?? data.flightOptions[0]?.id ?? '');
  const [selectedAircraftType, setSelectedAircraftType] = useState(() => {
    const preferred = data.initialAircraftType?.trim().toUpperCase() ?? '';
    if (preferred && data.baseInfo.aircraftTypes.includes(preferred)) return preferred;
    return data.flightOptions[0]?.aircraftTypes[0] ?? data.baseInfo.aircraftTypes[0] ?? '';
  });
  const [selectedRegistration, setSelectedRegistration] = useState('');
  const [aircraftQuery, setAircraftQuery] = useState('');
  const [aircraftBySelection, setAircraftBySelection] = useState<Record<string, AircraftLookupItem[]>>({});
  const [aircraftLoading, setAircraftLoading] = useState(false);
  const [aircraftError, setAircraftError] = useState<string | null>(null);
  const [costIndex, setCostIndex] = useState(data.initialCostIndex?.trim() || '28');
  const [flightLevel, setFlightLevel] = useState(data.initialFlightLevel?.trim() || 'FL350');
  const [route, setRoute] = useState(data.initialRoute?.trim() || `${data.baseInfo.departureIcao} DCT WPT1 WPT2 WPT3 ${data.baseInfo.arrivalIcao}`);
  const [passengerCount, setPassengerCount] = useState('186');
  const [bagPassengerCount, setBagPassengerCount] = useState('132');
  const [network, setNetwork] = useState<NetworkMode>('Offline');
  const [creatingDispatch, setCreatingDispatch] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const selectedFlight = data.flightOptions.find((option) => option.id === selectedFlightId) ?? data.flightOptions[0];
  const flightPageSize = 5;
  const totalFlightPages = Math.max(1, Math.ceil(data.flightOptions.length / flightPageSize));
  const currentFlightPage = Math.min(flightPage, totalFlightPages - 1);
  const visibleFlightOptions = data.flightOptions.slice(
    currentFlightPage * flightPageSize,
    currentFlightPage * flightPageSize + flightPageSize
  );
  const availableAircraftTypes = selectedFlight?.aircraftTypes ?? data.baseInfo.aircraftTypes;
  const aircraftCacheKey = `${selectedFlight?.id ?? 'none'}:${selectedAircraftType}`;
  const aircraftForType = aircraftBySelection[aircraftCacheKey] ?? [];
  const filteredAircraft = aircraftForType.filter((aircraft) => {
    if (!aircraftQuery.trim()) return true;
    const keyword = aircraftQuery.trim().toUpperCase();
    return (
      aircraft.registration.toUpperCase().includes(keyword) ||
      aircraft.name.toUpperCase().includes(keyword) ||
      (aircraft.selcal ?? '').toUpperCase().includes(keyword)
    );
  });
  const payloadKg = calculatePayloadKg(Number(passengerCount) || 0, Number(bagPassengerCount) || 0);
  const summaryFlight = summaryProgress >= 1 ? selectedFlight : null;
  const summaryAircraftType = summaryProgress >= 2 ? selectedAircraftType : '';
  const summaryRegistration = summaryProgress >= 2 ? selectedRegistration : '';
  const summaryCostIndex = summaryProgress >= 3 ? costIndex : '';
  const summaryFlightLevel = summaryProgress >= 3 ? flightLevel : '';
  const summaryPayloadKg = summaryProgress >= 3 ? payloadKg : null;
  const summaryNetwork = summaryProgress >= 3 ? network : '';

  useEffect(() => {
    if (selectedFlight && !availableAircraftTypes.includes(selectedAircraftType)) {
      setSelectedAircraftType(availableAircraftTypes[0] ?? '');
      setSelectedRegistration('');
    }
  }, [availableAircraftTypes, selectedAircraftType, selectedFlight]);

  useEffect(() => {
    setAircraftQuery('');
  }, [selectedAircraftType, selectedFlightId]);

  useEffect(() => {
    const selectedIndex = data.flightOptions.findIndex((option) => option.id === selectedFlightId);
    if (selectedIndex < 0) return;
    setFlightPage(Math.floor(selectedIndex / flightPageSize));
  }, [data.flightOptions, selectedFlightId]);

  useEffect(() => {
    if (!selectedFlight || !selectedAircraftType) {
      return;
    }

    const sourceFleetIds = Array.isArray(selectedFlight.fleetSourceIds)
      ? selectedFlight.fleetSourceIds
          .map((id) => (typeof id === 'number' ? id : Number(id)))
          .filter((id) => Number.isFinite(id))
      : [];
    if (sourceFleetIds.length === 0) {
      setAircraftError('当前航班未返回可用机队');
      return;
    }

    const cacheKey = `${selectedFlight.id}:${selectedAircraftType}`;
    if (aircraftBySelection[cacheKey]) {
      return;
    }

    let cancelled = false;

    const run = async () => {
      setAircraftLoading(true);
      setAircraftError(null);
      try {
        const list = await fetchAircraftByFlightFleet(sourceFleetIds, selectedAircraftType);
        if (cancelled) return;
        setAircraftBySelection((current) => ({ ...current, [cacheKey]: list }));
        if (list.length === 0) {
          setAircraftError('当前机队下没有可用飞机');
          return;
        }
        setSelectedRegistration((current) => current || list[0].registration);
      } catch (error) {
        if (cancelled) return;
        setAircraftError(error instanceof Error ? error.message : '查询飞机失败');
      } finally {
        if (!cancelled) setAircraftLoading(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [aircraftBySelection, selectedAircraftType, selectedFlight]);

  const goToNextStep = () => {
    if (step === 1 && !selectedFlight) return;
    if (step === 2 && !selectedRegistration) return;
    setSummaryProgress((current) => Math.max(current, step));
    if (step < 3) setStep((current) => current + 1);
  };

  const goToPreviousStep = () => {
    if (step > 1) setStep((current) => current - 1);
  };

  return (
    <div className="h-full bg-[var(--app-bg)] p-5 md:p-6">
      <div className="codex-fade-in flex h-full min-h-0 flex-col gap-3">
        <section className="rounded-[12px] border border-white/[0.08] bg-[#111111] px-4 py-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[10px] uppercase tracking-[0.24em] text-[#666666]">Dispatch Flow</p>
              <h1 className="mt-2 text-[18px] font-medium text-white">
                {data.baseInfo.departureIcao} &rarr; {data.baseInfo.arrivalIcao}
              </h1>
              <p className="mt-2 text-[12px] text-[#888888]">
                选择航班、机型与签派细节。随时可以退出并回到主页。
              </p>
            </div>
            <button onClick={onExit} className="text-[11px] text-[#8f8f8f] transition-colors hover:text-white">
              退出流程
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-4">
            <StepBadge active={step === 1} completed={step > 1} label="选择航班" index={1} />
            <StepBadge active={step === 2} completed={step > 2} label="选择机型" index={2} />
            <StepBadge active={step === 3} completed={false} label="签派细节" index={3} />
          </div>
        </section>

        <section className="codex-pop-in rounded-[12px] border border-white/[0.08] bg-[#161616] p-4">
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div>
              {step === 1 ? (
                <div className="codex-fade-in">
                  <div className="text-[10px] uppercase tracking-[0.22em] text-[#666666]">Step 1</div>
                  <h2 className="mt-1.5 text-[14px] font-medium text-white">选择航班</h2>
                  <div className="mt-3 grid gap-2">
                    {data.flightOptions.length === 0 ? (
                      <div className="flex min-h-[180px] items-center justify-center rounded-[10px] border border-white/[0.08] bg-[#121212] text-center">
                        <div>
                          <pre className="font-mono text-[12px] leading-5 text-[#6f6f6f]">{'  (._. )\n /(   )\\\n   / \\'}</pre>
                          <div className="mt-3 text-[11px] text-[#d0d4db]">这条航线暂时没有可选航班</div>
                          <div className="mt-1 text-[10px] text-[#7d8591]">可以返回上一步重新选择，或稍后再试。</div>
                        </div>
                      </div>
                    ) : (
                      visibleFlightOptions.map((option) => (
                        <button
                          key={option.id}
                          onClick={() => {
                            setSelectedFlightId(option.id);
                            setSelectedAircraftType(option.aircraftTypes[0] ?? '');
                            setSelectedRegistration('');
                            setAircraftError(null);
                          }}
                          className={cn(
                            'rounded-[10px] border px-3 py-3 text-left',
                            selectedFlightId === option.id
                              ? 'border-white/[0.14] bg-white/[0.06]'
                              : 'border-white/[0.08] bg-[#121212] hover:bg-white/[0.04]'
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <div className="font-mono text-[13px] text-white">{option.flightNumber}</div>
                            <div className="text-[11px] text-[#777777]">{option.operator}</div>
                          </div>
                          <div className="mt-1 text-[11px] text-[#888888]">{option.callsign}</div>
                        </button>
                      ))
                    )}
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2">
                    <span className="text-[10px] text-[#666666]">
                      {currentFlightPage + 1} / {totalFlightPages}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => setFlightPage((value) => Math.max(0, value - 1))}
                        disabled={currentFlightPage === 0}
                        className="text-[10px] text-[#8a8a8a] transition-colors hover:text-white disabled:cursor-default disabled:text-[#4f4f4f]"
                      >
                        Prev
                      </button>
                      <button
                        onClick={() => setFlightPage((value) => Math.min(totalFlightPages - 1, value + 1))}
                        disabled={currentFlightPage === totalFlightPages - 1}
                        className="text-[10px] text-[#8a8a8a] transition-colors hover:text-white disabled:cursor-default disabled:text-[#4f4f4f]"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {step === 2 ? (
                <div className="codex-fade-in">
                  <div className="text-[10px] uppercase tracking-[0.22em] text-[#666666]">Step 2</div>
                  <h2 className="mt-1.5 text-[14px] font-medium text-white">选择执飞机型与飞机</h2>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {availableAircraftTypes.map((type) => (
                      <button
                        key={type}
                        onClick={() => {
                          setSelectedAircraftType(type);
                          setSelectedRegistration('');
                          setAircraftError(null);
                        }}
                        className={cn(
                          'rounded-[8px] border px-2 py-1 text-[8px]',
                          selectedAircraftType === type
                            ? 'border-white/[0.14] bg-white/[0.06] text-white'
                            : 'border-white/[0.08] bg-[#121212] text-[#8a8a8a] hover:bg-white/[0.04] hover:text-white'
                        )}
                      >
                        {type}
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 rounded-[10px] border border-white/[0.08] bg-[#121212]">
                    <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-3 py-2.5">
                      <div>
                        <div className="text-[10px] uppercase tracking-[0.2em] text-[#666666]">机队飞机</div>
                        <div className="mt-1 text-[10px] text-[#8a8a8a]">
                          {aircraftLoading ? '正在查询飞机...' : `${aircraftForType.length} 架可选飞机`}
                        </div>
                      </div>
                      <div className="w-[180px] max-w-full">
                        <input
                          value={aircraftQuery}
                          onChange={(event) => setAircraftQuery(event.target.value)}
                          placeholder="搜索注册号 / 机型 / SELCAL"
                          className="w-full rounded-[8px] border border-white/[0.06] bg-white/[0.03] px-2.5 py-1.5 text-[9px] text-white outline-none transition-colors placeholder:text-[#5f5f5f] focus:border-white/[0.12]"
                        />
                      </div>
                    </div>

                    <div className="max-h-[308px] overflow-y-auto p-2">
                      {aircraftLoading ? (
                        <div className="flex min-h-[160px] items-center justify-center text-[11px] text-[#7d8591]">正在加载该机队下的飞机...</div>
                      ) : aircraftError ? (
                        <div className="flex min-h-[160px] items-center justify-center text-[11px] text-[#a28b8b]">{aircraftError}</div>
                      ) : filteredAircraft.length === 0 ? (
                        <div className="flex min-h-[160px] items-center justify-center text-center">
                          <div>
                            <pre className="font-mono text-[12px] leading-5 text-[#6f6f6f]">{'  (._. )\n /(   )\\\n   / \\'}</pre>
                            <div className="mt-3 text-[11px] text-[#d0d4db]">
                              {aircraftForType.length === 0 ? '当前机队下没有可用飞机' : '没有匹配到飞机'}
                            </div>
                            <div className="mt-1 text-[10px] text-[#7d8591]">
                              {aircraftForType.length === 0 ? '可以切换其他机型继续查看。' : '试试缩短关键词，或搜索注册号前缀。'}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="grid gap-2">
                          {filteredAircraft.map((aircraft) => (
                            <button
                              key={aircraft.registration}
                              onClick={() => setSelectedRegistration(aircraft.registration)}
                              className={cn(
                                'rounded-[10px] border px-3 py-2 text-left transition-colors',
                                selectedRegistration === aircraft.registration
                                  ? 'border-white/[0.14] bg-white/[0.06] text-white'
                                  : 'border-white/[0.08] bg-[#151515] text-[#8a8a8a] hover:bg-white/[0.04] hover:text-white'
                              )}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="font-mono text-[10px] text-white">{aircraft.registration}</div>
                                  <div className="mt-1 truncate text-[9px] text-[#7f8794]">{aircraft.name}</div>
                                </div>
                                <div className="shrink-0 text-right text-[8px] text-[#666666]">
                                  <div>{aircraft.selcal ?? 'SELCAL --'}</div>
                                  <div className="mt-1">{aircraft.passengers ? `${aircraft.passengers} pax` : 'pax --'}</div>
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : null}

              {step === 3 ? (
                <div className="codex-fade-in">
                  <div className="text-[10px] uppercase tracking-[0.22em] text-[#666666]">Step 3</div>
                  <h2 className="mt-1.5 text-[14px] font-medium text-white">填写签派细节</h2>

                  <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
                    <div className="rounded-[10px] border border-white/[0.08] bg-[#121212] p-3">
                      <div className="text-[10px] uppercase tracking-[0.2em] text-[#666666]">签派信息</div>
                      <div className="mt-3 grid gap-3">
                        <FlowField label="成本指数">
                          <input
                            value={costIndex}
                            onChange={(event) => setCostIndex(event.target.value)}
                            className="w-full border-0 bg-transparent p-0 text-[10px] text-white outline-none"
                          />
                        </FlowField>
                        <FlowField label="飞行高度层">
                          <input
                            value={flightLevel}
                            onChange={(event) => setFlightLevel(event.target.value.toUpperCase())}
                            className="w-full border-0 bg-transparent p-0 text-[10px] text-white outline-none"
                          />
                        </FlowField>
                        <FlowField label="计划航路" tall>
                          <textarea
                            value={route}
                            onChange={(event) => setRoute(event.target.value.toUpperCase())}
                            className="h-24 w-full resize-none border-0 bg-transparent p-0 text-[10px] leading-5 text-white outline-none"
                          />
                        </FlowField>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <FlowField label="乘客总数">
                            <input
                              value={passengerCount}
                              onChange={(event) => setPassengerCount(event.target.value)}
                              className="w-full border-0 bg-transparent p-0 text-[10px] text-white outline-none"
                            />
                          </FlowField>
                          <FlowField label="携带行李的乘客人数">
                            <input
                              value={bagPassengerCount}
                              onChange={(event) => setBagPassengerCount(event.target.value)}
                              className="w-full border-0 bg-transparent p-0 text-[10px] text-white outline-none"
                            />
                          </FlowField>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-[10px] border border-white/[0.08] bg-[#121212] p-3">
                      <div className="text-[10px] uppercase tracking-[0.2em] text-[#666666]">其他信息</div>
                      <div className="mt-3 grid gap-3">
                        <div>
                          <div className="mb-2 text-[10px] uppercase tracking-[0.18em] text-[#666666]">飞行连线网络</div>
                          <div className="flex gap-2">
                            {(['VATSIM', 'Offline'] as NetworkMode[]).map((option) => (
                              <button
                                key={option}
                                onClick={() => setNetwork(option)}
                                className={cn(
                                  'rounded-[9px] border px-3 py-1.5 text-[10px]',
                                  network === option
                                    ? 'border-white/[0.14] bg-white/[0.06] text-white'
                                    : 'border-white/[0.08] bg-transparent text-[#8a8a8a] hover:bg-white/[0.04] hover:text-white'
                                )}
                              >
                                {option}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="rounded-[10px] border border-white/[0.08] bg-[#101010] px-3 py-3 text-[11px] text-[#8a8a8a]">
                          <div className="flex items-center justify-between">
                            <span>配载</span>
                            <span className="font-mono text-white">{payloadKg.toLocaleString('zh-CN')} kg</span>
                          </div>
                          <div className="mt-2 flex items-center justify-between">
                            <span>机型</span>
                            <span className="font-mono text-white">
                              {selectedAircraftType} / {selectedRegistration}
                            </span>
                          </div>
                          <div className="mt-2 flex items-center justify-between">
                            <span>所选航班</span>
                            <span className="font-mono text-white">{selectedFlight?.flightNumber ?? '--'}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="rounded-[10px] border border-white/[0.08] bg-[#121212] p-3">
              <div className="text-[10px] uppercase tracking-[0.2em] text-[#666666]">Dispatch Summary</div>
              <div className="mt-3 space-y-2 text-[11px] text-[#8a8a8a]">
                <div className="flex items-center justify-between">
                  <span>航线</span>
                  <span className="font-mono text-white">{data.baseInfo.departureIcao} &rarr; {data.baseInfo.arrivalIcao}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>所选航班</span>
                  <span className="font-mono text-white">{summaryFlight?.flightNumber ?? '--'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>呼号 / 航司</span>
                  <span className="font-mono text-white">{summaryFlight ? `${summaryFlight.callsign} / ${summaryFlight.operator}` : '--'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>预计飞行时间</span>
                  <span className="font-mono text-white">{data.baseInfo.estimatedTime}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>距离</span>
                  <span className="font-mono text-white">{data.baseInfo.distanceNm.toLocaleString('zh-CN')} nm</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>机型 / 飞机</span>
                  <span className="font-mono text-white">{summaryAircraftType ? `${summaryAircraftType} / ${summaryRegistration || '--'}` : '--'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>成本指数 / 高度</span>
                  <span className="font-mono text-white">{summaryProgress >= 3 ? `${summaryCostIndex || '--'} / ${summaryFlightLevel || '--'}` : '--'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>配载 / 网络</span>
                  <span className="font-mono text-white">{summaryProgress >= 3 && summaryPayloadKg !== null ? `${summaryPayloadKg.toLocaleString('zh-CN')} kg / ${summaryNetwork}` : '--'}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <div className="flex gap-2">
              <button
                onClick={goToPreviousStep}
                disabled={step === 1}
                className="flex items-center gap-1 rounded-[9px] border border-white/[0.08] px-2.5 py-1.5 text-[10px] text-[#9a9a9a] hover:bg-white/[0.04] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3 w-3" />
                上一步
              </button>
              <button
                onClick={goToNextStep}
                disabled={step === 3 || (step === 1 && !selectedFlight) || (step === 2 && !selectedRegistration)}
                className="flex items-center gap-1 rounded-[9px] border border-white/[0.08] px-2.5 py-1.5 text-[10px] text-[#9a9a9a] hover:bg-white/[0.04] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                下一步
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>

            {step === 3 ? (
              <button
                onClick={async () => {
                  if (!selectedFlight) return;
                  setCreateError(null);
                  setCreatingDispatch(true);
                  try {
                    await onCreate({
                    id: `${data.baseInfo.departureIcao}-${data.baseInfo.arrivalIcao}-${Date.now()}`,
                    createdAt: new Date().toISOString(),
                    departureIcao: data.baseInfo.departureIcao,
                    arrivalIcao: data.baseInfo.arrivalIcao,
                    operators: data.baseInfo.operators,
                    estimatedTime: data.baseInfo.estimatedTime,
                    distanceNm: data.baseInfo.distanceNm,
                    aircraftTypes: data.baseInfo.aircraftTypes,
                    selectedFlight,
                    selectedAircraftType,
                    selectedRegistration,
                    costIndex: Number(costIndex) || 0,
                    flightLevel,
                    route,
                    passengerCount: Number(passengerCount) || 0,
                    bagPassengerCount: Number(bagPassengerCount) || 0,
                    payloadKg,
                    network,
                  });
                  } catch (error) {
                    if (error instanceof ApiError) {
                      setCreateError(error.message);
                    } else if (error instanceof Error) {
                      setCreateError(error.message);
                    } else {
                      setCreateError('创建签派失败');
                    }
                  } finally {
                    setCreatingDispatch(false);
                  }
                }}
                disabled={creatingDispatch}
                className="rounded-[8px] border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[9px] text-white transition-colors hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {creatingDispatch ? '创建中...' : '创建签派'}
              </button>
            ) : null}
          </div>
          {createError ? <div className="mt-2 text-[10px] text-rose-200/90">{createError}</div> : null}
        </section>
      </div>
    </div>
  );
}

function FlowField({
  label,
  children,
  tall,
}: {
  label: string;
  children: ReactNode;
  tall?: boolean;
}) {
  return (
    <label className={cn('block rounded-[9px] bg-[#1b1b1b] px-3.5 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]', tall && 'min-h-[120px]')}>
      <span className="mb-2 block text-[10px] uppercase tracking-[0.23em] text-[#6b7280]">{label}</span>
      {children}
    </label>
  );
}

type LeafletModule = typeof import('leaflet');

const SIMBRIEF_WEATHER_MAX_SUPPORTED_ZOOM = 6;
const SIMBRIEF_MAPTILER_KEY = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim() ?? '';

function simbriefLeafletZoomToMapTilerZoom(leafletZoom: number) {
  return leafletZoom - 1;
}

function SimbriefRouteMap({
  departureIcao,
  arrivalIcao,
  routeText,
  distanceNm,
}: {
  departureIcao: string;
  arrivalIcao: string;
  routeText: string;
  distanceNm: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapTilerContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);
  const weatherLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const mapTilerRef = useRef<{ map: any; windLayer: any | null } | null>(null);
  const [mapReadyTick, setMapReadyTick] = useState(0);
  const [mapZoom, setMapZoom] = useState(4);
  const [weatherEnabled, setWeatherEnabled] = useState(true);
  const [weatherOpacity, setWeatherOpacity] = useState(0.45);
  const [weatherTileUrl, setWeatherTileUrl] = useState<string | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [weatherBlockedFromZoom, setWeatherBlockedFromZoom] = useState<number | null>(null);
  const [windEnabled, setWindEnabled] = useState(false);
  const [windOpacity, setWindOpacity] = useState(68);
  const [windLoading, setWindLoading] = useState(false);
  const [windError, setWindError] = useState<string | null>(null);
  const [routeCoords, setRouteCoords] = useState<{
    dep: { lat: number; lon: number } | null;
    arr: { lat: number; lon: number } | null;
  }>({ dep: null, arr: null });

  useEffect(() => {
    let disposed = false;
    const init = async () => {
      const L = await import('leaflet');
      if (disposed || !containerRef.current || mapRef.current) return;
      leafletRef.current = L;
      const map = L.map(containerRef.current, {
        zoomControl: false,
        attributionControl: false,
      });
      const weatherPane = map.createPane('simbrief-weather-pane');
      weatherPane.style.zIndex = '340';
      weatherPane.style.pointerEvents = 'none';

      L.tileLayer(CARTO_DARK_BASE_RETINA_TILE_URL, {
        maxZoom: 18,
        subdomains: ['a', 'b', 'c'],
      }).addTo(map);
      layerGroupRef.current = L.layerGroup().addTo(map);
      map.setView([35, 105], 4);
      mapRef.current = map;
      setMapZoom(map.getZoom());
      setMapReadyTick((value) => value + 1);
      map.on('zoomend', () => setMapZoom(map.getZoom()));
    };
    void init();
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      weatherLayerRef.current = null;
      mapTilerRef.current?.map.remove();
      mapTilerRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const dep = normalizeIcao(departureIcao);
      const arr = normalizeIcao(arrivalIcao);
      if (dep.length !== 4 || arr.length !== 4) {
        setRouteCoords({ dep: null, arr: null });
        return;
      }
      const [depResult, arrResult] = await Promise.all([fetchAirportByCode(dep), fetchAirportByCode(arr)]);
      if (cancelled) return;
      const depPoint =
        depResult.kind === 'ok' && typeof depResult.airport.latitude === 'number' && typeof depResult.airport.longitude === 'number'
          ? { lat: depResult.airport.latitude, lon: depResult.airport.longitude }
          : null;
      const arrPoint =
        arrResult.kind === 'ok' && typeof arrResult.airport.latitude === 'number' && typeof arrResult.airport.longitude === 'number'
          ? { lat: arrResult.airport.latitude, lon: arrResult.airport.longitude }
          : null;
      setRouteCoords({ dep: depPoint, arr: arrPoint });
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [arrivalIcao, departureIcao]);

  useEffect(() => {
    if (!weatherEnabled) return;
    let cancelled = false;
    const loadWeatherFrame = async () => {
      setWeatherLoading(true);
      try {
        const response = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as unknown;
        if (cancelled) return;
        const resolved = resolveRainViewerLatestTile(payload);
        setWeatherTileUrl(resolved.url);
        setWeatherError(resolved.url ? null : '当前无可用雷达帧');
        setWeatherBlockedFromZoom(null);
      } catch (error) {
        if (cancelled) return;
        setWeatherTileUrl(null);
        setWeatherError(error instanceof Error ? error.message : '天气图层暂不可用');
      } finally {
        if (!cancelled) setWeatherLoading(false);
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
    if (weatherLayerRef.current) {
      weatherLayerRef.current.remove();
      weatherLayerRef.current = null;
    }
    if (!weatherEnabled || !weatherTileUrl || mapZoom > (weatherBlockedFromZoom != null ? Math.min(SIMBRIEF_WEATHER_MAX_SUPPORTED_ZOOM, weatherBlockedFromZoom - 1) : SIMBRIEF_WEATHER_MAX_SUPPORTED_ZOOM)) {
      return;
    }
    const layer = L.tileLayer(weatherTileUrl, {
      pane: 'simbrief-weather-pane',
      opacity: weatherOpacity,
      tileSize: 256,
      maxNativeZoom: SIMBRIEF_WEATHER_MAX_SUPPORTED_ZOOM,
      maxZoom: SIMBRIEF_WEATHER_MAX_SUPPORTED_ZOOM,
      updateWhenIdle: true,
      crossOrigin: true,
    });
    layer.on('tileerror', () => {
      const currentZoom = map.getZoom();
      setWeatherBlockedFromZoom((prev) => (prev == null ? currentZoom : Math.min(prev, currentZoom)));
    });
    layer.addTo(map);
    weatherLayerRef.current = layer;
  }, [weatherBlockedFromZoom, weatherEnabled, weatherOpacity, weatherTileUrl, mapZoom]);

  useEffect(() => {
    if (!windEnabled) {
      mapTilerRef.current?.windLayer?.animate(0);
      setWindLoading(false);
      setWindError(null);
      return;
    }
    const map = mapRef.current;
    const container = mapTilerContainerRef.current;
    if (!map || !container) return;
    let cancelled = false;

    const initWind = async () => {
      if (!SIMBRIEF_MAPTILER_KEY) {
        setWindLoading(false);
        setWindError('未配置 MapTiler Key（VITE_MAPTILER_KEY）');
        return;
      }
      setWindLoading(true);
      setWindError(null);
      try {
        const [maptilersdk, maptilerweather] = await Promise.all([import('@maptiler/sdk'), import('@maptiler/weather')]);
        if (cancelled) return;
        maptilersdk.config.apiKey = SIMBRIEF_MAPTILER_KEY;
        if (!mapTilerRef.current) {
          const center = map.getCenter();
          const mtMap = new maptilersdk.Map({
            container,
            style: `https://api.maptiler.com/maps/dataviz-dark/style.json?key=${SIMBRIEF_MAPTILER_KEY}`,
            center: [center.lng, center.lat],
            zoom: simbriefLeafletZoomToMapTilerZoom(map.getZoom()),
            projection: 'mercator',
            pitch: 0,
            bearing: 0,
            interactive: false,
            fadeDuration: 0,
          });
          const windLayer = new maptilerweather.WindLayer({
            opacity: windOpacity / 100,
            color: [201, 230, 255, 204],
            fastColor: [126, 245, 255, 235],
            density: 1.8,
            size: 1.35,
            speed: 0.0012,
            fadeFactor: 0.08,
          });
          const addLayer = () => {
            if (cancelled) return;
            try {
              const style = mtMap.getStyle?.();
              const layers = Array.isArray(style?.layers) ? style.layers : [];
              for (const layer of layers) {
                const id = typeof layer?.id === 'string' ? layer.id : '';
                if (!id) continue;
                try {
                  mtMap.setLayoutProperty(id, 'visibility', 'none');
                } catch {
                  // noop
                }
              }
              mtMap.addLayer(windLayer);
              windLayer.animate(1);
              mapTilerRef.current = { map: mtMap, windLayer };
              setWindLoading(false);
            } catch (error) {
              setWindLoading(false);
              setWindError(error instanceof Error ? error.message : '风图层加载失败');
            }
          };
          if (mtMap.loaded()) addLayer();
          else mtMap.once('load', addLayer);
        } else {
          mapTilerRef.current.windLayer?.setOpacity(windOpacity / 100);
          mapTilerRef.current.windLayer?.animate(1);
          setWindLoading(false);
        }
      } catch (error) {
        if (cancelled) return;
        setWindLoading(false);
        setWindError(error instanceof Error ? error.message : '风图层初始化失败');
      }
    };
    void initWind();
    return () => {
      cancelled = true;
    };
  }, [windEnabled, windOpacity, mapReadyTick]);

  useEffect(() => {
    const map = mapRef.current;
    const mapTiler = mapTilerRef.current;
    if (!map || !mapTiler || !windEnabled) return;
    let rafId: number | null = null;
    const syncView = () => {
      if (rafId != null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const center = map.getCenter();
        mapTiler.map.jumpTo({
          center: [center.lng, center.lat],
          zoom: simbriefLeafletZoomToMapTilerZoom(map.getZoom()),
        });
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
  }, [windEnabled, mapReadyTick]);

  useEffect(() => {
    const map = mapRef.current;
    const layers = layerGroupRef.current;
    const L = leafletRef.current;
    if (!map || !layers || !L) return;
    layers.clearLayers();
    const dep = routeCoords.dep;
    const arr = routeCoords.arr;
    if (!dep || !arr) {
      map.setView([35, 105], 4);
      return;
    }
    const line = L.polyline(
      [
        [dep.lat, dep.lon],
        [arr.lat, arr.lon],
      ],
      { color: '#39d0ff', weight: 2.2, opacity: 0.9 }
    ).addTo(layers);
    L.circleMarker([dep.lat, dep.lon], {
      radius: 4,
      color: '#38bdf8',
      fillColor: '#38bdf8',
      fillOpacity: 0.95,
      weight: 1,
    }).addTo(layers);
    L.circleMarker([arr.lat, arr.lon], {
      radius: 4,
      color: '#f472b6',
      fillColor: '#f472b6',
      fillOpacity: 0.95,
      weight: 1,
    }).addTo(layers);
    map.fitBounds(line.getBounds(), { padding: [24, 24], maxZoom: 8 });
  }, [routeCoords, mapReadyTick]);

  return (
    <div className="relative h-[300px] overflow-hidden rounded-[9px] bg-[#101010] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
      <div ref={containerRef} className="h-full w-full" />
      <div
        ref={mapTilerContainerRef}
        className={cn(
          'maptiler-wind-overlay pointer-events-none absolute inset-0 z-[520] transition-opacity duration-150 ease-out',
          windEnabled ? 'opacity-100' : 'opacity-0'
        )}
        style={{ opacity: windEnabled && !windError ? windOpacity / 100 : 0 }}
      />
      <div className="absolute right-3 top-3 z-[1200] flex items-center gap-2 rounded-[8px] border border-white/[0.12] bg-black/58 px-2 py-1.5 text-[10px] text-[#d4dbe8] backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setWeatherEnabled((value) => !value)}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            weatherEnabled
              ? 'border-sky-300/25 bg-sky-300/12 text-sky-100'
              : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
        >
          <Radio className="h-3 w-3" />
          {weatherEnabled ? '降水 ON' : '降水 OFF'}
        </button>
        {weatherEnabled ? (
          <input
            type="range"
            min={20}
            max={85}
            value={Math.round(weatherOpacity * 100)}
            onChange={(event) => setWeatherOpacity(Number(event.target.value) / 100)}
            className="h-3 w-16 accent-sky-300"
            title="天气图层透明度"
          />
        ) : null}
        <span className="h-3.5 w-px bg-white/[0.14]" />
        <button
          type="button"
          onClick={() => setWindEnabled((value) => !value)}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            windEnabled
              ? 'border-teal-300/25 bg-teal-300/12 text-teal-100'
              : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
        >
          <Radio className="h-3 w-3" />
          {windEnabled ? '高空风 ON' : '高空风 OFF'}
        </button>
        {windEnabled ? (
          <input
            type="range"
            min={20}
            max={80}
            value={windOpacity}
            onChange={(event) => setWindOpacity(Number(event.target.value))}
            className="h-3 w-14 accent-teal-300"
            title="高空风图层透明度"
          />
        ) : null}
      </div>
      {(weatherEnabled && (weatherLoading || weatherError)) || (windEnabled && (windLoading || windError)) ? (
        <div className="pointer-events-none absolute left-3 top-3 z-[1200] rounded-[8px] border border-white/[0.08] bg-black/55 px-2 py-1 text-[9px] text-[#9fb4ca] backdrop-blur-sm">
          {windEnabled && (windLoading || windError)
            ? windLoading
              ? 'Wind: loading...'
              : `Wind: ${windError ?? '--'}`
            : weatherLoading
              ? 'Weather: 更新中...'
              : weatherError
                ? `Weather: ${weatherError}`
                : '--'}
        </div>
      ) : null}
      <div className="pointer-events-none absolute bottom-2 left-3 rounded-[8px] bg-black/50 px-3 py-2 backdrop-blur-sm">
        <div className="text-[9px] uppercase tracking-[0.18em] text-[#7d8591]">Filed Route</div>
        <div className="mt-1 max-w-[720px] font-mono text-[11px] leading-5 text-[#e5e7eb]">{routeText || '--'}</div>
      </div>
      <div className="pointer-events-none absolute bottom-2 right-3 text-[10px] text-white/55">{distanceNm.toLocaleString('zh-CN')} nm</div>
    </div>
  );
}

function MapPanel({ route }: { route: RouteSuggestion }) {
  return (
    <Panel title="航司飞行地图" eyebrow="Map">
      <div className="overflow-hidden rounded-[10px] bg-[#181818] shadow-[0_14px_28px_rgba(0,0,0,0.2),inset_0_0_0_1px_rgba(255,255,255,0.04)]">
        <div className="flex items-center justify-between px-4 py-3 shadow-[inset_0_-1px_0_rgba(255,255,255,0.04)]">
          <div className="font-mono text-[12px] text-[#e5e7eb]">
            {route.dep.icao} <span className="text-[#5d5d5d]">&rarr;</span> {route.arr.icao}
          </div>
          <div className="text-[11px] text-[#8b93a1]">{route.distanceNm.toLocaleString('zh-CN')} nm</div>
        </div>

        <div className="relative h-[280px] bg-[#111111]">
          <iframe title="OpenStreetMap Route Overview" src={buildMapUrl(route)} className="h-full w-full border-0 grayscale contrast-125 brightness-75" loading="lazy" />
          <div className="pointer-events-none absolute left-3 top-3 rounded-[10px] border border-white/[0.08] bg-black/55 px-2.5 py-2 backdrop-blur-sm">
            <div className="text-[10px] uppercase tracking-[0.18em] text-[#6f6f6f]">Focus</div>
            <div className="mt-1 text-[12px] text-white">高亮航路</div>
            <div className="mt-1 text-[11px] text-[#8a8a8a]">{route.estimatedTime} gate to gate</div>
          </div>
        </div>
      </div>
    </Panel>
  );
}

function CalendarPanel({
  recordsByDate,
  popover,
  onOpenPopover,
  onClosePopover,
}: {
  recordsByDate: Record<string, FlightRecord[]>;
  popover: CalendarPopover | null;
  onOpenPopover: (date: string, top: number, left: number) => void;
  onClosePopover: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewDate, setViewDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' });
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = Array(firstDay).fill(null);

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(day);
  }

  const popoverFlights = popover ? recordsByDate[popover.date] ?? [] : [];
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const totalSegments = Object.entries(recordsByDate).reduce((sum, [date, records]) => {
    if (!date.startsWith(monthPrefix)) return sum;
    return sum + records.length;
  }, 0);

  const moveMonth = (delta: number) => {
    setViewDate((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));
    onClosePopover();
  };

  return (
    <Panel title="飞行日历" eyebrow="Runtime">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            onClick={() => moveMonth(-1)}
            className="rounded-[8px] border border-white/[0.08] bg-[#121212] p-1 text-[#8b93a1] transition-colors hover:bg-white/[0.04] hover:text-white"
            aria-label="上个月"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <div className="min-w-[112px] text-center text-[12px] text-white">{monthLabel}</div>
          <button
            onClick={() => moveMonth(1)}
            className="rounded-[8px] border border-white/[0.08] bg-[#121212] p-1 text-[#8b93a1] transition-colors hover:bg-white/[0.04] hover:text-white"
            aria-label="下个月"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="text-[11px] text-[#666666]">{totalSegments} 个航段</div>
      </div>

      <div ref={containerRef} className="relative">
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-[#666666]">
          {['日', '一', '二', '三', '四', '五', '六'].map((day) => (
            <div key={day} className="py-1">{day}</div>
          ))}
        </div>

        <div className="mt-1 grid grid-cols-7 gap-1">
          {cells.map((day, index) => {
            if (!day) return <div key={`empty-${index}`} className="aspect-square" />;

            const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const dayFlights = recordsByDate[dateKey];
            const isActive = popover?.date === dateKey;

            return (
              <button
                key={dateKey}
                onClick={(event) => {
                  const container = containerRef.current?.getBoundingClientRect();
                  const target = event.currentTarget.getBoundingClientRect();
                  if (!container) return;
                  onOpenPopover(dateKey, target.top - container.top + target.height + 8, target.left - container.left);
                }}
                className={cn(
                  'aspect-square rounded-[10px] border text-left align-top',
                  isActive ? 'border-white/[0.14] bg-white/[0.06]' : 'border-white/[0.05] bg-[#121212] hover:bg-white/[0.04]'
                )}
              >
                <div className="flex h-full flex-col px-2 py-1.5">
                  <span className={cn('text-[11px]', isActive ? 'text-white' : 'text-[#9a9a9a]')}>{day}</span>
                  {dayFlights ? (
                    <div className="mt-auto flex items-center justify-between">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" />
                      <span className="text-[10px] text-[#666666]">{dayFlights.length}</span>
                    </div>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>

        {popover ? (
          <>
            <button className="absolute inset-0 cursor-default bg-transparent" onClick={onClosePopover} />
            <div
              className="absolute z-20 w-[240px] rounded-[12px] border border-white/[0.08] bg-[#111111] p-3 shadow-[0_20px_45px_rgba(0,0,0,0.45)]"
              style={{ top: Math.min(popover.top, 270), left: Math.min(popover.left, 120) }}
            >
              <div className="mb-2 flex items-center gap-2 text-[11px] text-[#888888]">
                <CalendarDays className="h-3.5 w-3.5" />
                <span>{formatDateLabel(popover.date)}</span>
              </div>

              {popoverFlights.length === 0 ? (
                <div className="text-[12px] text-[#666666]">这一天还没有飞行记录。</div>
              ) : (
                <div className="space-y-2">
                  {popoverFlights.map((flight) => (
                    <div key={flight.id} className="rounded-[10px] border border-white/[0.08] bg-[#171717] px-3 py-2">
                      <div className="flex items-center justify-between">
                        <div className="font-mono text-[12px] text-white">
                          {flight.dep} <span className="text-[#575757]">&rarr;</span> {flight.arr}
                        </div>
                        <div className="text-[11px] text-[#888888]">{flight.flightNo}</div>
                      </div>
                      <div className="mt-1 flex items-center gap-3 text-[11px] text-[#666666]">
                        <span>{flight.distanceKm} km</span>
                        <span>{formatDuration(flight.durationMinutes)}</span>
                        <span>{flight.landingRate} fpm</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : null}
      </div>
    </Panel>
  );
}

function AirlineNoticePanel({
  notices,
  readIds,
  onOpen,
}: {
  notices: AirlineNotice[];
  readIds: Set<string>;
  onOpen: (notice: AirlineNotice) => void;
}) {
  const [page, setPage] = useState(0);
  const pageSize = 3;
  const totalPages = Math.max(1, Math.ceil(notices.length / pageSize));
  const currentPage = Math.min(page, totalPages - 1);
  const visibleNotices = notices.slice(currentPage * pageSize, currentPage * pageSize + pageSize);

  return (
    <Panel title="Airline Notices" eyebrow="Bulletin">
      <div className="space-y-2">
        {visibleNotices.map((notice) => (
          (() => {
            const isRead = readIds.has(notice.id);
            return (
          <button
            key={notice.id}
            onClick={() => onOpen(notice)}
            className="w-full rounded-[10px] border border-white/[0.08] bg-[#121212] px-3 py-2 text-left transition-colors hover:bg-white/[0.04]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className={cn('h-1.5 w-1.5 rounded-full', isRead ? 'bg-[#4c4c4c]' : 'bg-emerald-400')} />
                  <span
                    className={cn(
                      'rounded-[6px] border px-1.5 py-0.5 text-[8px] uppercase tracking-[0.18em]',
                      isRead
                        ? 'border-white/[0.05] bg-white/[0.02] text-[#666666]'
                        : 'border-emerald-400/16 bg-emerald-400/8 text-emerald-300'
                    )}
                  >
                    {isRead ? 'Read' : 'Unread'}
                  </span>
                  <span className="rounded-[6px] border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[8px] uppercase tracking-[0.18em] text-[#8d8d8d]">
                    {notice.tag}
                  </span>
                  <span className="text-[10px] text-[#666666]">{notice.publishedAt}</span>
                </div>
                <div className={cn('mt-1 text-[11px] font-medium', isRead ? 'text-[#c6c6c6]' : 'text-white')}>{notice.title}</div>
              </div>
              <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5f5f5f]" />
            </div>
          </button>
            );
          })()
        ))}
      </div>

      {totalPages > 1 ? (
        <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2">
          <span className="text-[10px] text-[#666666]">
            {currentPage + 1} / {totalPages}
          </span>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setPage((value) => Math.max(0, value - 1))}
              disabled={currentPage === 0}
              className="text-[10px] text-[#8a8a8a] transition-colors hover:text-white disabled:cursor-default disabled:text-[#4f4f4f]"
            >
              Prev
            </button>
            <button
              onClick={() => setPage((value) => Math.min(totalPages - 1, value + 1))}
              disabled={currentPage === totalPages - 1}
              className="text-[10px] text-[#8a8a8a] transition-colors hover:text-white disabled:cursor-default disabled:text-[#4f4f4f]"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

export function HomePage() {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const simbriefUsername = usePreferencesStore((state) => state.simbriefUsername);
  const { status, aircraftData } = useSimulatorStore();
  const { isTracking, startFlight } = useFlightStore();
  const {
    dispatchedFlight,
    setDispatch,
    clearDispatch,
    activateAcars,
    currentAirportIcao: dispatchCurrentAirportIcao,
    setCurrentAirportIcao,
  } = useDispatchStore();
  const [departure, setDeparture] = useState('');
  const [arrival, setArrival] = useState('');
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [queryOpen, setQueryOpen] = useState(false);
  const [queryEmpty, setQueryEmpty] = useState(false);
  const [queryPending, setQueryPending] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [flowState, setFlowState] = useState<DispatchFlowState | null>(null);
  const [simbriefSheet, setSimbriefSheet] = useState<SimbriefDispatchSheetState | null>(null);
  const [lookupBaseInfo, setLookupBaseInfo] = useState<DispatchBaseInfo | null>(null);
  const [querySelectedAircraftType, setQuerySelectedAircraftType] = useState('');
  const [activeRoute, setActiveRoute] = useState<RouteSuggestion>(ROUTE_SUGGESTIONS[0]);
  const [calendarPopover, setCalendarPopover] = useState<CalendarPopover | null>(null);
  const [selectedNotice, setSelectedNotice] = useState<AirlineNotice | null>(null);
  const [readNoticeIds, setReadNoticeIds] = useState<Set<string>>(() => new Set());
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [lastLookupKey, setLastLookupKey] = useState('');
  const [hasPrefilledDeparture, setHasPrefilledDeparture] = useState(false);
  const [dispatchHydrated, setDispatchHydrated] = useState(false);
  const [manualAirportModalOpen, setManualAirportModalOpen] = useState(false);
  const [manualAirportSeed, setManualAirportSeed] = useState('');
  const [resolvedPilotAirport, setResolvedPilotAirport] = useState<string | null>(null);
  const [resolvedRankName, setResolvedRankName] = useState<string | null>(null);
  const [pirepStats, setPirepStats] = useState<PirepStatsPayload | null>(null);
  const [pilotFlightPercentile, setPilotFlightPercentile] = useState<number | null>(null);
  const [flightHistory, setFlightHistory] = useState<FlightRecord[]>([]);
  const [lastFlightTimestampMs, setLastFlightTimestampMs] = useState<number | null>(null);
  const [dispatchDepartureCoords, setDispatchDepartureCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [dispatchCoordStatus, setDispatchCoordStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [dispatchCoordErrorHint, setDispatchCoordErrorHint] = useState<string | null>(null);
  const [flyNowGuardHint, setFlyNowGuardHint] = useState<string | null>(null);
  const [dispatchIntentNotice, setDispatchIntentNotice] = useState<{ title: string; body: string } | null>(null);
  const [simbriefImporting, setSimbriefImporting] = useState(false);
  const [simbriefConfirming, setSimbriefConfirming] = useState(false);
  const [simulatorGraceConnected, setSimulatorGraceConnected] = useState(false);
  const [showAutoWaitStable, setShowAutoWaitStable] = useState(false);
  const autoStartInFlightRef = useRef(false);
  //const [backendApiBaseUrl, setBackendApiBaseUrl] = useState('');
  //const [airportLookupDebug, setAirportLookupDebug] = useState('');

  const quote = useMemo(() => DAILY_QUOTES[Math.floor(Math.random() * DAILY_QUOTES.length)], []);

  const recordsByDate = useMemo(() => {
    return flightHistory.reduce<Record<string, FlightRecord[]>>((acc, record) => {
      acc[record.date] ??= [];
      acc[record.date].push(record);
      return acc;
    }, {});
  }, [flightHistory]);

  const stats = useMemo(() => {
    const totalFlights = toNumberOrFallback(pirepStats?.total_flights, 0);
    const totalFlightSeconds = toNumberOrFallback(pirepStats?.total_flight_seconds, 0);
    const totalDistanceNm = toNumberOrFallback(pirepStats?.total_distance_nm, 0);
    const totalDistanceKm = Math.round(totalDistanceNm * 1.852);
    const earthLaps = totalDistanceKm / 40075;
    const earthLapsRounded = Math.round(earthLaps);
    const avgLandingRateRaw = pirepStats?.average_landing_rate;
    const avgLandingRate =
      avgLandingRateRaw == null || avgLandingRateRaw === ''
        ? null
        : Math.round(toNumberOrFallback(avgLandingRateRaw, 0));
    const landingRateText = totalFlights > 0 && avgLandingRate !== null ? `${avgLandingRate} fpm` : '--';
    const flightDays = Math.floor(totalFlightSeconds / (24 * 3600));
    const flightHours = Math.floor((totalFlightSeconds % (24 * 3600)) / 3600);
    let landingRateHint = '--';
    let landingRateHintTone: 'blue' | 'amber' | 'green' | 'cyan' | 'rose' = 'blue';
    if (totalFlights > 0 && avgLandingRate !== null) {
      if (avgLandingRate <= -500) {
        landingRateHint = '有待改善';
        landingRateHintTone = 'rose';
      } else if (avgLandingRate <= -300) {
        landingRateHint = '不错';
        landingRateHintTone = 'blue';
      } else if (avgLandingRate <= -200) {
        landingRateHint = '优秀';
        landingRateHintTone = 'green';
      } else if (avgLandingRate <= -100) {
        landingRateHint = '完美';
        landingRateHintTone = 'cyan';
      } else {
        landingRateHint = '不错';
        landingRateHintTone = 'blue';
      }
    }

    return [
      {
        label: '已执飞航班',
        value: `${totalFlights} 班`,
        hint: pilotFlightPercentile == null ? '超越 --% 飞行员' : `超越 ${pilotFlightPercentile}% 飞行员`,
        hintTone: 'blue' as const,
      },
      {
        label: '飞行时长',
        value: formatDurationFromSeconds(totalFlightSeconds),
        hint: `${flightDays}天${flightHours}小时`,
        hintTone: 'blue' as const,
      },
      {
        label: '飞行距离',
        value: `${totalDistanceKm.toLocaleString('zh-CN')} km`,
        hint: `绕地球${earthLapsRounded}圈`,
        hintTone: 'blue' as const,
      },
      { label: '平均接地率', value: landingRateText, hint: landingRateHint, hintTone: landingRateHintTone },
    ];
  }, [pirepStats, pilotFlightPercentile]);

  useEffect(() => {
    if (!token) {
      setPirepStats(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        const response = await apiRequest<PirepStatsApiResponse>('/api/pireps/stats', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        const parsed = extractPirepStats(response);
        const flights = toNumberOrFallback(parsed.total_flights, 0);
        const flightSeconds = toNumberOrFallback(parsed.total_flight_seconds, 0);
        const distanceNm = toNumberOrFallback(parsed.total_distance_nm, 0);
        const landingRate =
          parsed.average_landing_rate == null || parsed.average_landing_rate === ''
            ? null
            : toNumberOrFallback(parsed.average_landing_rate, 0);

        if (!cancelled && flights > 0 && (flightSeconds > 0 || distanceNm > 0 || landingRate !== null)) {
          setPirepStats(parsed);
          return;
        }
      } catch {
        // fallback to list aggregation below
      }

      try {
        const listResponse = await apiRequest<PirepsListApiResponse>('/api/pireps?limit=200', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!cancelled) {
          setPirepStats(aggregateStatsFromPirepList(listResponse));
        }
      } catch {
        if (!cancelled) setPirepStats(null);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token) {
      setPilotFlightPercentile(null);
      return;
    }

    const airlineId = pilot?.airline_id;
    const pilotRankId = pilot?.rank_id;
    if (!airlineId || pilotRankId == null) {
      setPilotFlightPercentile(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        const response = await apiRequest<{ data?: RankApiRecord[] }>(
          `/api/ranks?airlineId=${encodeURIComponent(String(airlineId))}&limit=200`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const ranks = Array.isArray(response?.data) ? response.data : [];
        if (ranks.length === 0) {
          if (!cancelled) setPilotFlightPercentile(null);
          return;
        }

        const currentRankNumeric = toNumberOrFallback(pilotRankId, Number.NaN);
        const target = ranks.find((rank) => {
          const sourceRankId = toNumberOrFallback(rank.source_rank_id, Number.NaN);
          const localRankId = toNumberOrFallback(rank.id, Number.NaN);
          return sourceRankId === currentRankNumeric || localRankId === currentRankNumeric;
        });
        if (!target) {
          if (!cancelled) setPilotFlightPercentile(null);
          return;
        }

        const targetLevel = toNumberOrFallback(target.level, Number.NaN);
        if (!Number.isFinite(targetLevel)) {
          if (!cancelled) setPilotFlightPercentile(null);
          return;
        }

        const pilotCountOfRank = (rank: RankApiRecord) =>
          Math.max(0, toNumberOrFallback(rank.regular_pilots_count, 0)) +
          Math.max(0, toNumberOrFallback(rank.honorary_pilots_count, 0));

        const totalPilots = ranks.reduce((sum, rank) => sum + pilotCountOfRank(rank), 0);
        let percentile: number;
        if (totalPilots > 0) {
          const surpassedPilots = ranks
            .filter((rank) => toNumberOrFallback(rank.level, Number.NaN) < targetLevel)
            .reduce((sum, rank) => sum + pilotCountOfRank(rank), 0);
          percentile = Math.max(0, Math.min(100, Math.round((surpassedPilots / totalPilots) * 100)));
        } else {
          // Fallback when rank population stats are not synced yet:
          // estimate percentile by rank level ordering to avoid showing "--%".
          const uniqueLevels = Array.from(
            new Set(
              ranks
                .map((rank) => toNumberOrFallback(rank.level, Number.NaN))
                .filter((value) => Number.isFinite(value))
            )
          ).sort((a, b) => a - b);
          if (uniqueLevels.length === 0) {
            if (!cancelled) setPilotFlightPercentile(null);
            return;
          }
          const surpassedLevels = uniqueLevels.filter((level) => level < targetLevel).length;
          percentile = Math.max(0, Math.min(100, Math.round((surpassedLevels / uniqueLevels.length) * 100)));
        }

        if (!cancelled) setPilotFlightPercentile(percentile);
      } catch {
        if (!cancelled) setPilotFlightPercentile(null);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [pilot?.airline_id, pilot?.rank_id, token]);

  useEffect(() => {
    if (!token) {
      setFlightHistory([]);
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
        const next = rows
          .map((row, index) => toFlightRecordFromPirepRow(row, index))
          .filter((item): item is FlightRecord => Boolean(item))
          .sort((a, b) => {
            const aTime = new Date(`${a.date}T00:00:00`).getTime();
            const bTime = new Date(`${b.date}T00:00:00`).getTime();
            return bTime - aTime;
          });
        if (!cancelled) {
          setFlightHistory(next);
          setLastFlightTimestampMs(latestTimestamp);
        }
      } catch {
        if (!cancelled) {
          setFlightHistory([]);
          setLastFlightTimestampMs(null);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const lastFlightSince = useMemo(() => {
    if (lastFlightTimestampMs == null) return '还未执飞过航班';
    const now = Date.now();
    const diff = now - lastFlightTimestampMs;
    if (!Number.isFinite(diff) || diff < 0) return '刚刚';
    const dayMs = 24 * 60 * 60 * 1000;
    if (diff < dayMs) {
      const hours = Math.max(1, Math.floor(diff / (60 * 60 * 1000)));
      return `${hours}小时前`;
    }
    const days = Math.max(1, Math.floor(diff / dayMs));
    return `${days}天前`;
  }, [lastFlightTimestampMs]);

  useEffect(() => {
    const locationId = pilot?.location_id;
    if (!locationId) {
      setResolvedPilotAirport(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        const airport = await invoke<AirportApiRecord | null>('lookup_airport_by_location_id', {
          locationId,
        });
        if (!cancelled) {
          setResolvedPilotAirport(airport?.icao_code?.toUpperCase() ?? null);
        }
      } catch {
        if (!cancelled) {
          setResolvedPilotAirport(null);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [pilot?.location_id]);

  const currentAirport = useMemo(() => {
    const fromPilot =
      dispatchCurrentAirportIcao ||
      pilot?.current_airport_icao ||
      pilot?.location_airport_icao ||
      pilot?.location_icao;
    return (fromPilot || resolvedPilotAirport || dispatchedFlight?.departureIcao || '----').toUpperCase();
  }, [
    dispatchCurrentAirportIcao,
    dispatchedFlight?.departureIcao,
    pilot?.current_airport_icao,
    pilot?.location_airport_icao,
    pilot?.location_icao,
    resolvedPilotAirport,
  ]);

  const pilotName = useMemo(() => {
    return pilot?.name || pilot?.username || 'Unknown Pilot';
  }, [pilot?.name, pilot?.username]);

  const pilotUsername = useMemo(() => {
    return pilot?.username || 'unknown';
  }, [pilot?.username]);

  useEffect(() => {
    if (!token || pilot?.rank_id == null) {
      setResolvedRankName(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        const response = await apiRequest<RankApiResponse>(`/api/ranks/${encodeURIComponent(String(pilot.rank_id))}`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelled) return;
        const rank = toRecord(response?.data);
        const name = typeof rank.name === 'string' && rank.name.trim().length > 0 ? rank.name.trim() : null;
        const abbreviation =
          typeof rank.abbreviation === 'string' && rank.abbreviation.trim().length > 0
            ? rank.abbreviation.trim()
            : null;
        setResolvedRankName(name ?? abbreviation ?? null);
      } catch {
        if (!cancelled) setResolvedRankName(null);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [pilot?.rank_id, token]);

  const rankLabel = useMemo(() => {
    if (pilot?.rank_id == null) return 'RANK --';
    if (resolvedRankName) return resolvedRankName;
    return `RANK ${pilot.rank_id}`;
  }, [pilot?.rank_id, resolvedRankName]);

  const simulatorLabel = useMemo(() => {
    if (status === 'connected') return 'ONLINE';
    if (status === 'connecting') return 'CONNECTING';
    if (status === 'error') return 'ERROR';
    return 'OFFLINE';
  }, [status]);

  useEffect(() => {
    if (status === 'connected') {
      setSimulatorGraceConnected(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setSimulatorGraceConnected(false);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  const simulatorReady = status === 'connected' || simulatorGraceConnected;

  useEffect(() => {
    const departureIcao = normalizeIcao(dispatchedFlight?.departureIcao);
    if (!departureIcao || departureIcao.length !== 4 || departureIcao === '----') {
      setDispatchDepartureCoords(null);
      setDispatchCoordStatus('idle');
      setDispatchCoordErrorHint(null);
      return;
    }

    let cancelled = false;
    setDispatchCoordStatus('loading');
    setDispatchCoordErrorHint(null);

    const run = async () => {
      const lookup = await fetchAirportByCode(departureIcao);
      if (cancelled) return;

      if (lookup.kind !== 'ok') {
        setDispatchDepartureCoords(null);
        setDispatchCoordStatus('error');
        setDispatchCoordErrorHint(lookup.kind === 'not_found' ? `${departureIcao} 机场不存在` : '机场查询服务暂不可用');
        return;
      }

      const coordinates = extractAirportCoordinates(lookup.airport);
      if (!coordinates) {
        setDispatchDepartureCoords(null);
        setDispatchCoordStatus('error');
        setDispatchCoordErrorHint(`无法获取 ${departureIcao} 机场坐标`);
        return;
      }

      setDispatchDepartureCoords(coordinates);
      setDispatchCoordStatus('ready');
      setDispatchCoordErrorHint(null);
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [dispatchedFlight?.departureIcao]);

  useEffect(() => {
    if (!flyNowGuardHint) return;
    setFlyNowGuardHint(null);
  }, [aircraftData?.latitude, aircraftData?.longitude, dispatchedFlight?.departureIcao]);

  const flyNowState = useMemo(() => {
    if (flyNowGuardHint) return { canFly: false, hint: flyNowGuardHint, reason: 'guard' as const };
    if (!dispatchedFlight) return { canFly: false, hint: '先创建一个签派航班。', reason: 'no_dispatch' as const };
    if (isTracking) return { canFly: false, hint: '当前已有飞行正在记录中。', reason: 'tracking' as const };
    if (!simulatorReady) return { canFly: false, hint: '模拟器未连接，暂时不能立即执飞。', reason: 'simulator' as const };
    if (!aircraftData) return { canFly: false, hint: '正在等待游戏数据，确认飞机状态后才可立即执飞。', reason: 'no_data' as const };
    if (dispatchCoordStatus === 'loading') return { canFly: false, hint: '正在校验起飞机场坐标，请稍候。', reason: 'coord_loading' as const };
    if (dispatchCoordStatus !== 'ready' || !dispatchDepartureCoords) {
      const fallbackIcao = normalizeIcao(dispatchedFlight.departureIcao) || '----';
      return {
        canFly: false,
        hint: dispatchCoordErrorHint || `${fallbackIcao} 机场坐标不可用，暂时不能立即执飞。`,
        reason: 'coord_unavailable' as const,
      };
    }

    const currentLat = aircraftData.latitude;
    const currentLon = aircraftData.longitude;
    if (!Number.isFinite(currentLat) || !Number.isFinite(currentLon)) {
      return { canFly: false, hint: '未获取到游戏坐标，暂时不能立即执飞。', reason: 'no_position' as const };
    }

    const distanceKm = distanceKmBetween(currentLat, currentLon, dispatchDepartureCoords.lat, dispatchDepartureCoords.lon);
    if (distanceKm > 8) {
      return {
        canFly: false,
        hint: `当前位置距离签派起飞机场约 ${distanceKm.toFixed(1)} km，需在 8 km 范围内。`,
        reason: 'out_of_range' as const,
      };
    }

    if (aircraftData.ground_speed > 1.8) {
      return { canFly: false, hint: '飞机正在移动，不能从当前状态立即执飞。', reason: 'moving' as const };
    }
    if (aircraftData.radio_altitude > 50) {
      return { canFly: false, hint: '无线电高度高于 50 ft，不能从空中状态开始执飞。', reason: 'airborne' as const };
    }
    if (aircraftData.engines_running > 0) {
      return { canFly: false, hint: '发动机已运转，请回到冷舱或静止状态后再开始。', reason: 'engines_on' as const };
    }
    return { canFly: true, hint: '飞机状态正常，可以立即进入 ACARS 执飞。', reason: 'ready' as const };
  }, [
    aircraftData,
    dispatchCoordErrorHint,
    dispatchCoordStatus,
    dispatchDepartureCoords,
    dispatchedFlight,
    flyNowGuardHint,
    isTracking,
    simulatorReady,
  ]);

  const shouldShowAutoWait = useMemo(() => {
    if (!dispatchedFlight || isTracking || flyNowState.canFly || !simulatorReady) return false;
    return (
      flyNowState.reason === 'no_data' ||
      flyNowState.reason === 'moving' ||
      flyNowState.reason === 'airborne' ||
      flyNowState.reason === 'engines_on'
    );
  }, [dispatchedFlight, flyNowState.canFly, flyNowState.reason, isTracking, simulatorReady]);

  useEffect(() => {
    if (showAutoWaitStable === shouldShowAutoWait) return;
    const timer = window.setTimeout(
      () => setShowAutoWaitStable(shouldShowAutoWait),
      shouldShowAutoWait ? 220 : 480,
    );
    return () => window.clearTimeout(timer);
  }, [shouldShowAutoWait, showAutoWaitStable]);

  const handleUseSuggestion = (route: RouteSuggestion) => {
    setHasPrefilledDeparture(true);
    setDeparture(route.dep.icao);
    setArrival(route.arr.icao);
    setActiveRoute(route);
  };

  const handleLookup = async () => {
    setQueryPending(true);
    setQueryError(null);
    setQueryOpen(false);
    setQueryEmpty(false);

    const [departureAirport, arrivalAirport] = await Promise.all([fetchAirportByCode(departure), fetchAirportByCode(arrival)]);

    const missingCodes = [
      departureAirport.kind === 'not_found' ? departure : null,
      arrivalAirport.kind === 'not_found' ? arrival : null,
    ].filter((value): value is string => Boolean(value));

    if (missingCodes.length > 0) {
      setLookupBaseInfo(null);
      setQueryError(missingCodes.map((code) => `${code}机场不存在`).join('，'));
      setQueryPending(false);
      return;
    }

    if (departureAirport.kind !== 'ok' || arrivalAirport.kind !== 'ok') {
      setLookupBaseInfo(null);
      setQueryError('机场查询服务暂不可用');
      setQueryPending(false);
      return;
    }

    let baseInfo: DispatchBaseInfo | null = null;
    try {
      baseInfo = await fetchRouteBaseInfo(departure, arrival);
    } catch {
      setLookupBaseInfo(null);
      setQueryError('航线查询服务暂不可用');
      setQueryPending(false);
      return;
    }

    if (!baseInfo) {
      setLookupBaseInfo(null);
      setQueryEmpty(true);
      setQueryOpen(true);
      setQueryPending(false);
      return;
    }

    setLookupBaseInfo(baseInfo);
    setQueryOpen(true);
    const matchedRoute = ROUTE_SUGGESTIONS.find((route) => route.dep.icao === departure && route.arr.icao === arrival);
    if (matchedRoute) {
      setActiveRoute(matchedRoute);
    }

    setQueryPending(false);
  };

  useEffect(() => {
    if (hasPrefilledDeparture) return;
    if (departure.trim().length > 0) {
      setHasPrefilledDeparture(true);
      return;
    }
    if (currentAirport.length !== 4 || currentAirport === '----') return;
    setDeparture(currentAirport);
    setHasPrefilledDeparture(true);
  }, [currentAirport, departure, hasPrefilledDeparture]);

  useEffect(() => {
    try {
      const saved = normalizeIcao(localStorage.getItem('ciallo_manual_airport_icao'));
      if (!saved) return;
      if (!dispatchCurrentAirportIcao) {
        setCurrentAirportIcao(saved);
      }
    } catch {
      // ignore storage failures
    }
  }, [dispatchCurrentAirportIcao, setCurrentAirportIcao]);

  useEffect(() => {
    if (!dispatchHydrated) return;
    if (!token) return;
    if (manualAirportModalOpen) return;
    const normalizedCurrent = normalizeIcao(currentAirport);
    if (normalizedCurrent.length === 4 && normalizedCurrent !== '----') return;
    setManualAirportSeed(normalizeIcao(dispatchCurrentAirportIcao) || '');
    setManualAirportModalOpen(true);
  }, [currentAirport, dispatchCurrentAirportIcao, dispatchHydrated, manualAirportModalOpen, token]);

  const handleConfirmManualAirport = (icao: string) => {
    const normalized = normalizeIcao(icao);
    if (!normalized || normalized.length !== 4) return;
    setCurrentAirportIcao(normalized);
    if (!hasPrefilledDeparture || departure.trim().length === 0) {
      setDeparture(normalized);
      setHasPrefilledDeparture(true);
    }
    try {
      localStorage.setItem('ciallo_manual_airport_icao', normalized);
    } catch {
      // ignore storage failures
    }
    setManualAirportModalOpen(false);
  };

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const run = async () => {
      try {
        const response = await apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelled) return;

        const envelope = unwrapDispatchEnvelope(response);
        const nextAirport = envelope.currentAirportIcao;
        if (nextAirport) setCurrentAirportIcao(nextAirport);

        if (envelope.dispatch) {
          setDispatch(toDispatchedFlightFromApi(envelope.dispatch));
        } else {
          clearDispatch();
        }
      } catch {
        // keep local fallback silently to avoid blocking home render
      } finally {
        if (!cancelled) setDispatchHydrated(true);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [clearDispatch, setCurrentAirportIcao, setDispatch, token]);

  const handleDepartureChange = (value: string) => {
    setHasPrefilledDeparture(true);
    setDeparture(value);
  };

  const handleDeleteDispatch = async () => {
    clearDispatch();
    if (!token) return;
    try {
      const response = await apiRequest<DispatchDeleteApi>('/api/dispatch/current', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const nextAirport = unwrapDispatchEnvelope(response).currentAirportIcao;
      if (nextAirport) setCurrentAirportIcao(nextAirport);
    } catch {
      // keep UI responsive even if remote delete fails
    }
  };

  const handleDispatchInputFocus = () => {
    if (departure.length !== 4 || arrival.length !== 4) return;
    if (flowState || queryPending || queryOpen) return;
    setLastLookupKey(`${departure}-${arrival}`);
    void handleLookup();
  };

  useEffect(() => {
    if (departure.length !== 4 || arrival.length !== 4) return;
    if (flowState) return;

    const lookupKey = `${departure}-${arrival}`;
    if (lookupKey === lastLookupKey) return;

    const timer = window.setTimeout(() => {
      handleLookup();
      setLastLookupKey(lookupKey);
    }, 220);

    return () => window.clearTimeout(timer);
  }, [arrival, departure, flowState, lastLookupKey]);

  useEffect(() => {
    if (departure.length < 4 || arrival.length < 4) {
      setLastLookupKey('');
      setQueryOpen(false);
      setQueryEmpty(false);
      setLookupBaseInfo(null);
      setQuerySelectedAircraftType('');
      setQueryPending(false);
      setQueryError(null);
    }
  }, [arrival, departure]);

  useEffect(() => {
    if (!lookupBaseInfo) {
      setQuerySelectedAircraftType('');
      return;
    }

    setQuerySelectedAircraftType((current) => {
      if (current && lookupBaseInfo.aircraftTypes.includes(current)) return current;
      return lookupBaseInfo.aircraftTypes[0] ?? '';
    });
  }, [lookupBaseInfo]);

  const handleBeginDispatchFlow = () => {
    if (!lookupBaseInfo) return;
    setQueryOpen(false);
    setFlowState({
      baseInfo: lookupBaseInfo,
      flightOptions: lookupBaseInfo.flightOptions,
      initialAircraftType: querySelectedAircraftType || lookupBaseInfo.aircraftTypes[0] || '',
    });
  };

  const handleOpenSimbriefImport = async () => {
    if (!querySelectedAircraftType) return;
    if (!lookupBaseInfo) return;

    if (!simbriefUsername.trim()) {
      setDispatchIntentNotice({
        title: '需要先配置 SimBrief',
        body: '请先前往设置页填写你的 SimBrief Username，之后才能从 SimBrief 获取签派单。',
      });
      return;
    }

    setSimbriefImporting(true);
    try {
      const imported = await fetchLatestSimbriefOFP(simbriefUsername);
      if (!imported) {
        setDispatchIntentNotice({
          title: '未找到可用签派单',
          body: '没有从 SimBrief 返回可解析的最新签派单，请确认该账号最近确实生成过 OFP。',
        });
        return;
      }

      const now = Date.now();
      if (now - imported.generatedAtMs > 24 * 60 * 60 * 1000) {
        setDispatchIntentNotice({
          title: '签派单已过期',
          body: '最近一份 SimBrief OFP 已超过 24 小时，暂时不能直接导入。',
        });
        return;
      }

      if (imported.departureIcao !== departure || imported.arrivalIcao !== arrival) {
        setDispatchIntentNotice({
          title: '航线不匹配',
          body: `SimBrief 最近一份签派单是 ${imported.departureIcao} → ${imported.arrivalIcao}，与当前输入的 ${departure} → ${arrival} 不一致。`,
        });
        return;
      }

      const { flight: matchedFlight, tags: flightTags } = resolveSimbriefFlightOption(lookupBaseInfo, imported);
      if (!matchedFlight) {
        setDispatchIntentNotice({
          title: '没有可用航班',
          body: '当前航线数据库没有可用于生成签派单的航班。',
        });
        return;
      }
      const aircraftChoice = await resolveSimbriefAircraft(matchedFlight, querySelectedAircraftType, imported);
      setQueryOpen(false);
      setSimbriefSheet({
        baseInfo: lookupBaseInfo,
        imported,
        selectedFlight: matchedFlight,
        selectedAircraftType: querySelectedAircraftType,
        selectedRegistration: aircraftChoice.registration,
        aircraftName: aircraftChoice.aircraftName,
        aircraftTypeTags: aircraftChoice.typeTags,
        aircraftRegistrationTags: aircraftChoice.registrationTags,
        flightTags,
        callsign: matchedFlight.callsign,
        flightLevel: imported.flightLevel,
        costIndex: imported.costIndex,
        passengers: imported.passengers,
        cargoKg: imported.cargoKg,
        fuelKg: imported.fuelKg,
      });
    } catch (error) {
      setDispatchIntentNotice({
        title: 'SimBrief 导入失败',
        body: error instanceof Error ? error.message : '暂时无法获取 SimBrief 签派单。',
      });
    } finally {
      setSimbriefImporting(false);
    }
  };

  const handleOpenAutoGenerate = () => {
    if (!querySelectedAircraftType) return;
    handleBeginDispatchFlow();
  };

  const handleConfirmSimbriefSheet = async (sheet: SimbriefDispatchSheetState) => {
    const imported = sheet.imported;
    const payloadKg = sheet.passengers * 84 + sheet.cargoKg;

    setSimbriefConfirming(true);
    try {
      await handleFlowCreate({
        id: `${sheet.baseInfo.departureIcao}-${sheet.baseInfo.arrivalIcao}-${Date.now()}`,
        createdAt: new Date().toISOString(),
        departureIcao: sheet.baseInfo.departureIcao,
        arrivalIcao: sheet.baseInfo.arrivalIcao,
        departureRunway: imported.departureRunway,
        arrivalRunway: imported.arrivalRunway,
        operators: sheet.baseInfo.operators,
        estimatedTime: imported.estimatedTime || sheet.baseInfo.estimatedTime,
        distanceNm: sheet.baseInfo.distanceNm,
        aircraftTypes: sheet.baseInfo.aircraftTypes,
        selectedFlight: {
          ...sheet.selectedFlight,
          callsign: sheet.callsign || sheet.selectedFlight.callsign,
        },
        selectedAircraftType: sheet.selectedAircraftType,
        selectedRegistration: sheet.selectedRegistration,
        costIndex: Number(sheet.costIndex) || 0,
        flightLevel: sheet.flightLevel,
        route: imported.route,
        passengerCount: sheet.passengers || 0,
        bagPassengerCount: 0,
        payloadKg,
        network: 'Offline',
      });
      setSimbriefSheet(null);
    } catch (error) {
      setDispatchIntentNotice({
        title: '创建签派失败',
        body: error instanceof Error ? error.message : '暂时无法创建签派。',
      });
    } finally {
      setSimbriefConfirming(false);
    }
  };

  const handleFlowCreate = async (flight: DispatchedFlight) => {
    if (!token) {
      setDispatch(flight);
      setCurrentAirportIcao(flight.departureIcao);
      setFlowState(null);
      return;
    }

    const response = await apiRequest<DispatchCreateApi>('/api/dispatch/current', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
        body: {
          departure_icao: flight.departureIcao,
          arrival_icao: flight.arrivalIcao,
        flight_number: flight.selectedFlight.flightNumber,
        callsign: flight.selectedFlight.callsign,
        operator_code: flight.selectedFlight.operator,
        route_id: Number(flight.selectedFlight.id) || undefined,
        aircraft_type: flight.selectedAircraftType,
        registration: flight.selectedRegistration,
        form: {
          departureRunway: flight.departureRunway || '',
          arrivalRunway: flight.arrivalRunway || '',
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
        },
      },
    });

    const envelope = unwrapDispatchEnvelope(response);
    if (envelope.dispatch) {
      setDispatch(toDispatchedFlightFromApi(envelope.dispatch));
    } else {
      setDispatch(flight);
    }
    const nextAirport = envelope.currentAirportIcao || flight.departureIcao;
    setCurrentAirportIcao(nextAirport);
    try {
      localStorage.setItem('ciallo_manual_airport_icao', nextAirport);
    } catch {
      // ignore storage failures
    }
    setFlowState(null);
  };

  const handleOpenNotice = (notice: AirlineNotice) => {
    setSelectedNotice(notice);
    setReadNoticeIds((current) => {
      const next = new Set(current);
      next.add(notice.id);
      return next;
    });
  };

  const parsePlannedCruiseAltitudeFeet = (flightLevelText: string | null | undefined) => {
    const normalized = (flightLevelText || '').trim().toUpperCase();
    if (!normalized) return 35000;
    const digitsOnly = normalized.startsWith('FL') ? normalized.slice(2).trim() : normalized;
    const value = Number.parseInt(digitsOnly, 10);
    if (!Number.isFinite(value) || value <= 0) return 35000;
    // FL format is usually <= 600; otherwise treat as feet.
    return value <= 600 ? value * 100 : value;
  };

  useEffect(() => {
    if (!dispatchedFlight) return;
    if (!flyNowState.canFly) return;
    if (isTracking || dispatchBusy) return;
    if (autoStartInFlightRef.current) return;

    autoStartInFlightRef.current = true;
    setDispatchBusy(true);

    void (async () => {
      try {
        await startFlight({
          flightNumber: dispatchedFlight.selectedFlight.flightNumber,
          departureIcao: dispatchedFlight.departureIcao,
          arrivalIcao: dispatchedFlight.arrivalIcao,
          plannedCruiseAltitude: parsePlannedCruiseAltitudeFeet(dispatchedFlight.flightLevel),
        });
        activateAcars();
        navigate('/acars');
      } catch (error) {
        const message = formatUnknownError(error);
        setFlyNowGuardHint(`自动进入执飞失败：${message}`);
      } finally {
        setDispatchBusy(false);
        autoStartInFlightRef.current = false;
      }
    })();
  }, [activateAcars, dispatchBusy, dispatchedFlight, flyNowState.canFly, isTracking, navigate, startFlight]);

  if (simbriefSheet) {
    return (
      <>
        <SimbriefDispatchSheet
          sheet={simbriefSheet}
          creating={simbriefConfirming}
          onBack={() => setSimbriefSheet(null)}
          onConfirm={(sheet) => void handleConfirmSimbriefSheet(sheet)}
        />
        <SimpleNoticeModal
          open={Boolean(dispatchIntentNotice)}
          title={dispatchIntentNotice?.title ?? ''}
          body={dispatchIntentNotice?.body ?? ''}
          onClose={() => setDispatchIntentNotice(null)}
        />
      </>
    );
  }

  if (flowState) {
    return (
      <DispatchFlow
        data={flowState}
        onExit={() => setFlowState(null)}
        onCreate={handleFlowCreate}
      />
    );
  }

  return (
    <div className="codex-fade-in h-full bg-[var(--app-bg)] p-5 md:p-6">
      <div className="grid h-full min-h-0 gap-4 xl:grid-cols-[minmax(0,1.6fr)_340px]">
        <div className="flex min-h-0 flex-col gap-4">
          <HomeHeader quote={quote} stats={stats} />

          <DispatchedFlightCard
            dispatch={dispatchedFlight}
            simulatorLabel={simulatorLabel}
            statusHint={dispatchBusy ? '正在初始化执飞会话...' : flyNowState.hint}
            showAutoWait={showAutoWaitStable}
            isExecuting={isTracking}
            onDelete={handleDeleteDispatch}
          />

          <DispatchPanel
            departure={departure}
            arrival={arrival}
            currentAirportIcao={currentAirport}
            onDepartureChange={handleDepartureChange}
            onArrivalChange={setArrival}
            onUseSuggestion={handleUseSuggestion}
            onInspire={() => setNoticeOpen(true)}
            queryResult={lookupBaseInfo}
            queryOpen={queryOpen}
            queryEmpty={queryEmpty}
            queryPending={queryPending}
            queryError={queryError}
            onCloseQuery={() => setQueryOpen(false)}
            onInputFocus={handleDispatchInputFocus}
            selectedAircraftType={querySelectedAircraftType}
            onSelectedAircraftTypeChange={setQuerySelectedAircraftType}
            simbriefConfigured={simbriefUsername.trim().length > 0}
            simbriefImporting={simbriefImporting}
            onOpenSimbriefImport={handleOpenSimbriefImport}
            onOpenAutoGenerate={handleOpenAutoGenerate}
          />

          <MapPanel route={activeRoute} />
        </div>

        <div className="flex min-h-0 flex-col gap-4">

          <PilotInfoPanel
            lastFlightSince={lastFlightSince}
            currentAirport={currentAirport}
            pilotName={pilotName}
            pilotUsername={pilotUsername}
            rankLabel={rankLabel}
          />

          <AirlineNoticePanel notices={AIRLINE_NOTICES} readIds={readNoticeIds} onOpen={handleOpenNotice} />

          <CalendarPanel
            recordsByDate={recordsByDate}
            popover={calendarPopover}
            onOpenPopover={(date, top, left) => setCalendarPopover({ date, top, left })}
            onClosePopover={() => setCalendarPopover(null)}
          />

          <Panel title="Quick Routes" eyebrow="Destinations">
            <div className="space-y-2">
              <button
                onClick={() => navigate('/acars')}
                className="flex w-full items-center justify-between rounded-[10px] border border-white/[0.08] bg-transparent px-3 py-2.5 text-left hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-2.5 text-[12px] text-white">
                  <Radio className="h-3.5 w-3.5 text-[#888888]" />
                  跳到 ACARS 界面
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#666666]" />
              </button>

              <button
                onClick={() => navigate('/settings')}
                className="flex w-full items-center justify-between rounded-[10px] border border-white/[0.08] bg-transparent px-3 py-2.5 text-left hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-2.5 text-[12px] text-white">
                  <Settings className="h-3.5 w-3.5 text-[#888888]" />
                  设置
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#666666]" />
              </button>

              <button
                onClick={() => setNoticeOpen(true)}
                className="flex w-full items-center justify-between rounded-[10px] border border-white/[0.08] bg-transparent px-3 py-2.5 text-left hover:bg-white/[0.04]"
              >
                <span className="flex items-center gap-2.5 text-[12px] text-white">
                  <MapIcon className="h-3.5 w-3.5 text-[#888888]" />
                  AI 推荐航线
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#666666]" />
              </button>
            </div>
          </Panel>
        </div>
      </div>

      <SimpleNoticeModal
        open={noticeOpen}
        title="功能开发中"
        body="给点灵感的自然语言签派推荐暂时还在开发中，后续会接入更完整的 AI 交互。"
        onClose={() => setNoticeOpen(false)}
      />
      <SimpleNoticeModal
        open={Boolean(selectedNotice)}
        title={selectedNotice?.title ?? ''}
        body={selectedNotice ? `${selectedNotice.publishedAt} · ${selectedNotice.tag}\n\n${selectedNotice.body}` : ''}
        onClose={() => setSelectedNotice(null)}
      />
      <SimpleNoticeModal
        open={Boolean(dispatchIntentNotice)}
        title={dispatchIntentNotice?.title ?? ''}
        body={dispatchIntentNotice?.body ?? ''}
        onClose={() => setDispatchIntentNotice(null)}
      />
      <AirportSetupModal
        open={manualAirportModalOpen}
        initialValue={manualAirportSeed}
        onConfirm={handleConfirmManualAirport}
      />
    </div>
  );
}



