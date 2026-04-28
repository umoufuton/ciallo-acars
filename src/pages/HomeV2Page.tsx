import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CalendarDays,
  CircleDot,
  Clock3,
  Map,
  Plane,
  Radio,
  Send,
  Trash2,
  UserRound,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { useDispatchStore, type DispatchFlightOption, type DispatchedFlight, type NetworkMode } from '@/stores/dispatch';
import { useFlightStore } from '@/stores/flight';
import { useSimConnectStore } from '@/stores/simconnect';
import { cn } from '@/lib/utils';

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
  data?: unknown[] | null;
} & Record<string, unknown>;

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

type ActivityDay = {
  id: string;
  label: string;
  count: number;
  intensity: number;
};

type ActivityRange = 30 | 90 | 365;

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

const MAP_FLIGHTS = [
  { id: 'CCA941', dep: 'ZBAA', arr: 'OMDB', progress: 64, x1: 22, y1: 38, x2: 70, y2: 54 },
  { id: 'CCA826', dep: 'WSSS', arr: 'ZSPD', progress: 42, x1: 52, y1: 76, x2: 82, y2: 48 },
  { id: 'CCA1572', dep: 'ZSQD', arr: 'ZBAA', progress: 78, x1: 78, y1: 40, x2: 64, y2: 30 },
  { id: 'CCA4605', dep: 'ZSPD', arr: 'RJTT', progress: 28, x1: 82, y1: 48, x2: 92, y2: 35 },
];

const ACTIVITY_RANGES: ActivityRange[] = [30, 90, 365];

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

function pickNestedNumber(records: Array<Record<string, unknown>>, keys: string[]) {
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

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toStatScalar(value: unknown): number | string | null | undefined {
  if (value == null) return value as null | undefined;
  if (typeof value === 'number' || typeof value === 'string') return value;
  return undefined;
}

function formatDurationFromSeconds(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function eventTime(value: string | null | undefined) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function pickLatestPirepTimestamp(rows: unknown[]) {
  const keys = ['on_blocks_time', 'actual_in', 'actual_on', 'submitted_at', 'source_created_at', 'created_at'];
  let latest: number | null = null;
  for (const row of rows) {
    const records = collectNestedRecords(row);
    const timestamp = pickNestedString(records, keys);
    const ms = eventTime(timestamp);
    if (ms == null) continue;
    if (latest == null || ms > latest) latest = ms;
  }
  return latest;
}

function toLocalDateKey(ms: number) {
  const date = new Date(ms);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function pickPirepTimestamp(row: unknown) {
  const records = collectNestedRecords(row);
  return eventTime(pickNestedString(records, ['on_blocks_time', 'actual_in', 'actual_on', 'submitted_at', 'source_created_at', 'created_at']));
}

function buildActivityDays(rows: unknown[], rangeDays: ActivityRange): ActivityDay[] {
  const counts = new globalThis.Map<string, number>();
  for (const row of rows) {
    const timestamp = pickPirepTimestamp(row);
    if (timestamp == null) continue;
    const key = toLocalDateKey(timestamp);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const days: ActivityDay[] = [];
  const maxCount = Math.max(0, ...Array.from(counts.values()));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let index = rangeDays - 1; index >= 0; index -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - index);
    const key = toLocalDateKey(date.getTime());
    const count = counts.get(key) ?? 0;
    days.push({
      id: key,
      label: date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }),
      count,
      intensity: count <= 0 || maxCount <= 0 ? 0 : Math.max(1, Math.ceil((count / maxCount) * 4)),
    });
  }
  return days;
}

function diffSeconds(start: string | null | undefined, end: string | null | undefined) {
  const startMs = eventTime(start);
  const endMs = eventTime(end);
  if (startMs == null || endMs == null || endMs < startMs) return null;
  return Math.round((endMs - startMs) / 1000);
}

function computeAirborneSecondsFromEvents(raw: unknown) {
  if (!Array.isArray(raw)) return null;
  const events = raw
    .map((item) => toRecord(item))
    .filter((item) => Object.keys(item).length > 0)
    .sort((a, b) => (eventTime(String(a.timestamp ?? '')) ?? 0) - (eventTime(String(b.timestamp ?? '')) ?? 0));
  const liftoff = events.find((item) => item.kind === 'LIFTOFF');
  const liftoffMs = eventTime(typeof liftoff?.timestamp === 'string' ? liftoff.timestamp : null);
  if (liftoffMs == null) return null;
  const touchdown = events.find((item) => item.kind === 'TOUCHDOWN' && (eventTime(typeof item.timestamp === 'string' ? item.timestamp : null) ?? -1) >= liftoffMs);
  const touchdownMs = eventTime(typeof touchdown?.timestamp === 'string' ? touchdown.timestamp : null);
  if (touchdownMs == null || touchdownMs < liftoffMs) return null;
  return Math.round((touchdownMs - liftoffMs) / 1000);
}

function aggregateStatsFromPirepList(rows: unknown[]): PirepStatsPayload {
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
      const actualOff = pickNestedString(records, ['actual_off', 'off_time']);
      const actualOn = pickNestedString(records, ['actual_on', 'on_time']);
      flightSeconds = diffSeconds(actualOff, actualOn) ?? 0;
    }
    if (!flightSeconds || flightSeconds <= 0) {
      const events = records.find((record) => Array.isArray(record.events))?.events;
      flightSeconds = computeAirborneSecondsFromEvents(events) ?? 0;
    }

    const distanceNm =
      pickNestedNumber(records, ['flight_distance', 'flight_distance_nm', 'distance_nm', 'distanceNm', 'distance']) ?? 0;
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

function formatLastFlightSince(timestampMs: number | null) {
  if (timestampMs == null) return '还未执飞';
  const diff = Date.now() - timestampMs;
  if (!Number.isFinite(diff) || diff < 0) return '刚刚';
  const hourMs = 60 * 60 * 1000;
  const dayMs = 24 * hourMs;
  if (diff < dayMs) return `${Math.max(1, Math.floor(diff / hourMs))}小时前`;
  return `${Math.max(1, Math.floor(diff / dayMs))}天前`;
}

function extractPirepStats(response: PirepStatsApiResponse): PirepStatsPayload {
  const root = toRecord(response);
  const nested = toRecord(root.data);
  const nestedStats = toRecord(root.stats);
  const dataStats = toRecord(nested.stats);
  return {
    total_flights: toStatScalar(nested.total_flights ?? dataStats.total_flights ?? nestedStats.total_flights ?? root.total_flights ?? 0),
    total_flight_seconds: toStatScalar(
      nested.total_flight_seconds ?? dataStats.total_flight_seconds ?? nestedStats.total_flight_seconds ?? root.total_flight_seconds ?? 0
    ),
    total_distance_nm: toStatScalar(
      nested.total_distance_nm ?? dataStats.total_distance_nm ?? nestedStats.total_distance_nm ?? root.total_distance_nm ?? 0
    ),
    average_landing_rate: toStatScalar(
      nested.average_landing_rate ?? dataStats.average_landing_rate ?? nestedStats.average_landing_rate ?? root.average_landing_rate ?? null
    ),
  };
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

export function HomeV2Page() {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const dispatch = useDispatchStore((state) => state.dispatchedFlight);
  const setDispatch = useDispatchStore((state) => state.setDispatch);
  const clearDispatch = useDispatchStore((state) => state.clearDispatch);
  const currentAirportIcao = useDispatchStore((state) => state.currentAirportIcao);
  const setCurrentAirportIcao = useDispatchStore((state) => state.setCurrentAirportIcao);
  const simconnectStatus = useSimConnectStore((state) => state.status);
  const aircraftData = useSimConnectStore((state) => state.aircraftData);
  const isTracking = useFlightStore((state) => state.isTracking);
  const flightData = useFlightStore((state) => state.flightData);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [stats, setStats] = useState<PirepStatsPayload>({});
  const [lastFlightTimestampMs, setLastFlightTimestampMs] = useState<number | null>(null);
  const [activityRange, setActivityRange] = useState<ActivityRange>(30);
  const [pirepRows, setPirepRows] = useState<unknown[]>([]);
  const [departure, setDeparture] = useState(currentAirportIcao || pilot?.current_airport_icao || '');
  const [arrival, setArrival] = useState('');

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const run = async () => {
      try {
        const [statsResponse, dispatchResponse, pirepsResponse] = await Promise.all([
          apiRequest<PirepStatsApiResponse>('/api/pireps/stats', {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }),
          apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }),
          apiRequest<PirepsListApiResponse>('/api/pireps?limit=500', {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);
        if (cancelled) return;
        const rows = Array.isArray(pirepsResponse.data) ? pirepsResponse.data : [];
        const parsedStats = extractPirepStats(statsResponse);
        const flights = toNumber(parsedStats.total_flights, 0);
        const seconds = toNumber(parsedStats.total_flight_seconds, 0);
        const distance = toNumber(parsedStats.total_distance_nm, 0);
        const landingRateAvailable = parsedStats.average_landing_rate != null && parsedStats.average_landing_rate !== '';
        setStats(flights > 0 && (seconds > 0 || distance > 0 || landingRateAvailable) ? parsedStats : aggregateStatsFromPirepList(rows));
        setLastFlightTimestampMs(pickLatestPirepTimestamp(rows));
        setPirepRows(rows);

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
    if (departure.trim()) return;
    const fallback = currentAirportIcao || pilot?.current_airport_icao || pilot?.location_airport_icao || '';
    if (fallback) setDeparture(fallback);
  }, [currentAirportIcao, departure, pilot?.current_airport_icao, pilot?.location_airport_icao]);

  const progress = useMemo(() => {
    if (!dispatch) return 0;
    if (!isTracking || !flightData) return 0;
    const distance = Math.max(1, dispatch.distanceNm || 1);
    return Math.min(100, Math.max(0, Math.round((flightData.distance / distance) * 100)));
  }, [dispatch, flightData, isTracking]);

  const welcomeName = pilot?.name || pilot?.username || 'Pilot';
  const currentAirport = currentAirportIcao || pilot?.current_airport_icao || pilot?.location_airport_icao || '----';
  const totalFlightCount = toNumber(stats.total_flights, 0);
  const totalFlightSeconds = toNumber(stats.total_flight_seconds, 0);
  const totalDistanceNm = toNumber(stats.total_distance_nm, 0);
  const avgLandingRaw = stats.average_landing_rate == null || stats.average_landing_rate === '' ? null : Math.round(toNumber(stats.average_landing_rate, 0));
  const totalFlights = String(totalFlightCount);
  const totalHours = formatDurationFromSeconds(totalFlightSeconds);
  const flightDays = Math.floor(totalFlightSeconds / (24 * 3600));
  const flightHours = Math.floor((totalFlightSeconds % (24 * 3600)) / 3600);
  const totalDistanceKm = Math.round(totalDistanceNm * 1.852);
  const earthLapsRounded = Math.round(totalDistanceKm / 40075);
  const totalDistance = `${totalDistanceKm.toLocaleString('zh-CN')}km`;
  const avgLanding = totalFlightCount > 0 && avgLandingRaw !== null ? `${avgLandingRaw} fpm` : '--';
  let landingHint = '--';
  let landingHintTone: 'blue' | 'cyan' | 'green' | 'rose' = 'blue';
  if (totalFlightCount > 0 && avgLandingRaw !== null) {
    if (avgLandingRaw <= -500) {
      landingHint = '有待改善';
      landingHintTone = 'rose';
    } else if (avgLandingRaw <= -300) {
      landingHint = '不错';
      landingHintTone = 'blue';
    } else if (avgLandingRaw <= -200) {
      landingHint = '优秀';
      landingHintTone = 'green';
    } else if (avgLandingRaw <= -100) {
      landingHint = '完美';
      landingHintTone = 'cyan';
    } else {
      landingHint = '不错';
    }
  }
  const profileStats = [
    { label: 'Flights', value: totalFlights, hint: '超越 --%', tone: 'blue' as const },
    { label: 'Hours', value: totalHours, hint: `${flightDays}天${flightHours}小时`, tone: 'blue' as const },
    { label: 'Distance', value: totalDistance, hint: `绕地球${earthLapsRounded}圈`, tone: 'blue' as const },
    { label: 'Avg LDG', value: avgLanding, hint: landingHint, tone: landingHintTone },
  ];
  const lastFlightSince = formatLastFlightSince(lastFlightTimestampMs);
  const activityDays = useMemo(() => buildActivityDays(pirepRows, activityRange), [activityRange, pirepRows]);
  const activityGridClass =
    activityRange === 365
      ? 'grid-cols-[repeat(53,7px)] grid-rows-7 gap-[3px] justify-start'
      : activityRange === 90
        ? 'grid-cols-[repeat(18,minmax(0,1fr))] grid-rows-5 gap-[5px]'
        : 'grid-cols-[repeat(15,minmax(0,1fr))] grid-rows-2 gap-2';
  const routeProgress = Math.min(100, Math.max(0, progress));
  const markerLeft = `${3 + routeProgress * 0.94}%`;
  const activeDistance = dispatch?.distanceNm ? `${Math.round(dispatch.distanceNm).toLocaleString('en-US')} nm` : '-- nm';
  const simconnectReady = simconnectStatus === 'connected';
  const simconnectLabel = simconnectReady ? 'CONNECTED' : 'DISCONNECTED';
  const statusText = isTracking
    ? '正在执行航班，ACARS 正在记录飞行数据。'
    : !dispatch
      ? '暂无签派任务。'
      : !simconnectReady
        ? '等待 SimConnect 连接。启动模拟器后系统会自动检测。'
        : !aircraftData
          ? 'SimConnect 已连接，正在等待飞机数据流。'
          : '签派已就绪。进入模拟器冷舱/静止状态后即可开始执飞。';
  const shouldShowWaitMotion = Boolean(dispatch && !isTracking);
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

  const handleDeleteDispatch = async () => {
    setConfirmingDelete(false);
    clearDispatch();
    if (!token) return;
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

  return (
    <div className="relative h-full min-h-0 w-full max-w-full overflow-x-hidden overflow-y-auto bg-[#080808] px-5 py-4 text-[#FEFEFE]">
      <div className="pointer-events-none absolute inset-0 opacity-[0.035] [background-image:url('data:image/svg+xml,%3Csvg_viewBox=%220_0_200_200%22_xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cfilter_id=%22n%22%3E%3CfeTurbulence_type=%22fractalNoise%22_baseFrequency=%220.8%22_numOctaves=%224%22_stitchTiles=%22stitch%22/%3E%3C/filter%3E%3Crect_width=%22100%25%22_height=%22100%25%22_filter=%22url(%23n)%22/%3E%3C/svg%3E')]" />
      <div className="relative flex min-h-0 w-full max-w-full flex-col gap-3">
        <header className="flex min-h-[74px] min-w-0 items-end justify-between gap-3 pb-2">
          <div className="min-w-0">
            <h1 className="truncate text-[24px] font-semibold leading-none text-[#FEFEFE]">Welcome back, {welcomeName}</h1>
            <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.04em] text-[#777777]">System online // ready for dispatch</div>
          </div>
          <div className="hidden shrink-0 items-center gap-2 rounded-[6px] border border-[#2A2B2B] bg-[#151515] px-3 py-2.5 font-mono text-[10px] text-[#8A8A8A] md:flex">
            <CircleDot className={cn('h-3.5 w-3.5', isTracking ? 'text-[#FF6363]' : 'text-[#888888]')} />
            {isTracking ? 'ACARS TRACKING' : 'STANDBY'}
          </div>
        </header>

        <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.85fr)_minmax(300px,1fr)]">
          <div
            className={cn(
              'grid min-h-0 min-w-0 gap-3',
              dispatchState === 'empty' ? 'xl:grid-rows-[132px_minmax(0,1fr)]' : 'xl:grid-rows-[184px_minmax(0,1fr)]'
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

            <BentoPanel className="min-h-[360px] overflow-hidden">
              <div className="flex h-full flex-col">
                <div className="flex items-center justify-between">
                  <PanelLabel icon={Map}>Airline Operations Map</PanelLabel>
                  <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-[#888888]">{MAP_FLIGHTS.length} online flights</div>
                </div>
                <div className="relative mt-4 min-h-0 flex-1 overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A]">
                  <div className="absolute inset-0 opacity-45 [background-image:linear-gradient(#2A2B2B_1px,transparent_1px),linear-gradient(90deg,#2A2B2B_1px,transparent_1px)] [background-size:48px_48px]" />
                  <div className="absolute inset-0 bg-[radial-gradient(circle_at_55%_42%,rgba(255,99,99,0.08),transparent_28%)]" />
                  <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                    {MAP_FLIGHTS.map((flight) => (
                      <g key={flight.id}>
                        <line
                          x1={flight.x1}
                          y1={flight.y1}
                          x2={flight.x2}
                          y2={flight.y2}
                          stroke="rgba(255,99,99,0.48)"
                          strokeWidth="0.35"
                          strokeDasharray="1.6 1.4"
                        />
                        <circle
                          cx={flight.x1 + ((flight.x2 - flight.x1) * flight.progress) / 100}
                          cy={flight.y1 + ((flight.y2 - flight.y1) * flight.progress) / 100}
                          r="0.9"
                          fill="#FF6363"
                        />
                      </g>
                    ))}
                  </svg>
                  <div className="absolute bottom-4 left-4 grid gap-1.5">
                    {MAP_FLIGHTS.slice(0, 3).map((flight) => (
                      <div key={flight.id} className="flex items-center gap-2.5 font-mono text-[9px] text-[#888888]">
                        <span className="text-[#FEFEFE]">{flight.id}</span>
                        <span>{flight.dep}</span>
                        <ArrowRight className="h-2.5 w-2.5 text-[#FF6363]" />
                        <span>{flight.arr}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </BentoPanel>
          </div>

          <div className="grid min-h-0 min-w-0 content-start gap-3 xl:grid-rows-[248px_150px_174px_minmax(170px,1fr)]">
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

            <BentoPanel>
              <div className="flex items-center justify-between">
                <PanelLabel icon={CalendarDays}>Activity</PanelLabel>
                <div className="flex rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] p-0.5">
                  {ACTIVITY_RANGES.map((range) => (
                    <button
                      key={range}
                      type="button"
                      onClick={() => setActivityRange(range)}
                      className={cn(
                        'h-5 rounded-[4px] px-2 font-mono text-[8px] uppercase tracking-[0.08em] transition-colors',
                        activityRange === range ? 'bg-[#FF6363]/12 text-[#FEFEFE]' : 'text-[#777777] hover:bg-[#1C1C1C] hover:text-[#FEFEFE]'
                      )}
                    >
                      {range}D
                    </button>
                  ))}
                </div>
              </div>
              <div className={cn('mt-2.5 grid overflow-hidden', activityGridClass)}>
                {activityDays.map((day) => (
                  <div
                    key={day.id}
                    className={cn(
                      'border border-[#2A2B2B] bg-[#242424] transition-colors',
                      activityRange === 365
                        ? 'h-[7px] w-[7px] rounded-[2px]'
                        : activityRange === 90
                          ? 'aspect-square w-full max-w-[16px] justify-self-center rounded-[4px]'
                          : 'aspect-square w-full max-w-[20px] justify-self-center rounded-[4px]',
                      day.intensity === 1 && 'bg-[#343434]',
                      day.intensity === 2 && 'border-[#FF6363]/20 bg-[#783333]',
                      day.intensity === 3 && 'border-[#FF6363]/28 bg-[#BF4E4E]',
                      day.intensity === 4 && 'border-[#FF6363]/35 bg-[#FF6363]'
                    )}
                    title={`${day.label} / ${day.count} flights`}
                  />
                ))}
              </div>
            </BentoPanel>

            <BentoPanel className="min-h-0">
              <div className="flex items-center justify-between">
                <PanelLabel icon={Radio}>Airline Notices</PanelLabel>
                <button
                  onClick={() => navigate('/settings')}
                  className="font-mono text-[9px] uppercase tracking-[0.08em] text-[#888888] hover:text-[#FEFEFE]"
                >
                  Settings
                </button>
              </div>
              <div className="mt-4 max-h-[210px] space-y-2.5 overflow-auto pr-1">
                {NOTICES.map((notice) => (
                  <article key={notice.id} className="border-t border-[#2A2B2B] pt-2.5 first:border-t-0 first:pt-0">
                    <div className="flex items-center justify-between gap-3">
                      <div className="truncate text-[12px] font-medium text-[#FEFEFE]">{notice.title}</div>
                      <div className="font-mono text-[9px] text-[#888888]">{notice.tag}</div>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[12px] leading-4 text-[#888888]">{notice.body}</p>
                    <div className="mt-2 flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.08em] text-[#888888]">
                      <Clock3 className="h-2.5 w-2.5" />
                      {notice.time}
                    </div>
                  </article>
                ))}
              </div>
            </BentoPanel>
          </div>
        </div>
      </div>
    </div>
  );
}
