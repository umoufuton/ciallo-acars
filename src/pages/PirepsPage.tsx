import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock3, RefreshCw } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import 'leaflet/dist/leaflet.css';
import { ApiError, apiRequest } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import type { FlightEvent, PositionReport } from '@/stores/flight';
import { formatCopy, useI18n } from '@/i18n';
import type { AppLocaleMessages } from '@/i18n/locales/types';

const PIREP_FOCUS_STORAGE_KEY = 'ciallo_pirep_focus_id';
const REPORT_PANEL_CLASS = 'rounded-[6px] border border-[#2A2B2B] bg-[#161616] p-3 shadow-none';
const REPORT_CELL_CLASS = 'rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-1.5';
const REPORT_LABEL_CLASS = 'text-[9px] uppercase tracking-[0.16em] text-[#888888]';
const REPORT_SECTION_LABEL_CLASS = 'text-[10px] uppercase tracking-[0.2em] text-[#888888]';
const REPORT_VALUE_CLASS = 'font-mono text-[#FEFEFE]';
const LIST_PANEL_CLASS = 'overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#161616] shadow-none';
const LIST_INPUT_CLASS =
  'h-9 rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2.5 text-[11px] text-[#FEFEFE] outline-none transition-colors duration-150 ease-out placeholder:text-[#888888]/55 focus:border-[#FF6363]/70';
const LIST_BUTTON_CLASS =
  'inline-flex items-center justify-center rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2.5 py-1 text-[11px] text-[#FEFEFE]/85 transition-colors duration-150 ease-out hover:border-[#444] hover:bg-[#1C1C1C] disabled:cursor-not-allowed disabled:opacity-50';

type LeafletModule = typeof import('leaflet');

type DetailSectionState = {
  loading: boolean;
  error: string;
};

type FlightScoreStatus = 'pending' | 'complete' | 'error';

type FlightScoreView = {
  status: FlightScoreStatus;
  score: number | null;
  grade: string | null;
  summary: string | null;
  error: string | null;
};

type PirepScoreFields = {
  ai_score_status?: string | null;
  ai_score?: number | null;
  ai_score_grade?: string | null;
  ai_score_summary?: string | null;
  ai_score_error?: string | null;
};

type PirepListRow = {
  id: number;
  source_pirep_id: number | null;
  source_system?: string | null;
  flight_scope?: string | null;
  callsign: string | null;
  flight_number: string | null;
  status: string | null;
  aircraft_registration: string | null;
  aircraft_type_code: string | null;
  departure_airport_code: string | null;
  arrival_airport_code: string | null;
  landing_rate: number | null;
  source_created_at: string | null;
  created_at: string;
} & PirepScoreFields;

type PirepSummary = {
  id: number;
  source_pirep_id: number | null;
  source_system?: string | null;
  flight_scope?: string | null;
  callsign: string | null;
  flight_number: string | null;
  status: string | null;
  type: string | null;
  network: string | null;
  aircraft_registration: string | null;
  aircraft_type_code: string | null;
  route: string | null;
  pilot_route: string | null;
  departure_airport_code: string | null;
  arrival_airport_code: string | null;
  flight_distance: number | null;
  flight_length: number | null;
  block_length: number | null;
  landing_rate: number | null;
  landing_g: number | null;
  off_blocks_time: string | null;
  departure_time: string | null;
  landing_time: string | null;
  on_blocks_time: string | null;
  source_created_at: string | null;
  created_at: string;
  updated_at: string;
} & PirepScoreFields;

type PirepListResponse = {
  data?: PirepListRow[];
  total?: number;
  limit?: number | null;
  offset?: number | null;
};

type PirepSummaryResponse = {
  data?: PirepSummary;
};

type PirepTrackResponse = {
  data?: {
    position_reports?: PositionReport[];
  };
};

type PirepLogResponse = {
  data?: {
    events?: FlightEvent[];
  };
};

type AirportLookupApiResponse = {
  data?: {
    name?: string | null;
  } | null;
};

type TrackPoint = {
  latitude: number;
  longitude: number;
  altitude: number;
  groundSpeed: number;
  heading: number;
  timestamp: string;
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

const ISO_TIMEZONE_SUFFIX_RE = /(Z|[+-]\d{2}:?\d{2})$/i;

function parseTimestamp(input: string | null | undefined): Date | null {
  if (!input) return null;
  const value = input.trim();
  if (!value) return null;

  const numeric = Number(value);
  if (Number.isFinite(numeric) && String(numeric) === value) {
    const ms = value.length <= 10 ? numeric * 1000 : numeric;
    const parsedNumeric = new Date(ms);
    return Number.isNaN(parsedNumeric.getTime()) ? null : parsedNumeric;
  }

  const normalized = value.includes(' ')
    ? value.replace(' ', 'T')
    : value.includes('T')
      ? value
      : `${value}T00:00:00`;
  const withTimezone = ISO_TIMEZONE_SUFFIX_RE.test(normalized) ? normalized : `${normalized}Z`;

  const parsed = new Date(withTimezone);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function toTimestampMs(input: string | null | undefined): number {
  const parsed = parseTimestamp(input);
  return parsed ? parsed.getTime() : Number.NEGATIVE_INFINITY;
}

function formatDateTime(input: string | null | undefined, useUtc: boolean, locale: string): string {
  if (!input) return '--';
  const date = parseTimestamp(input);
  if (!date || Number.isNaN(date.getTime())) return input;
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: useUtc ? 'UTC' : undefined,
  });
}

function formatHoverTime(input: string, useUtc: boolean, locale: string): string {
  if (!input) return '--';
  const date = parseTimestamp(input);
  if (!date || Number.isNaN(date.getTime())) return input;
  return date.toLocaleString(locale, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: useUtc ? 'UTC' : undefined,
  });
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

function landingTelemetryTimestampMs(sample: Record<string, unknown>): number | null {
  return (
    toFiniteNumber(sample.t) ??
    toFiniteNumber(sample.timestamp_ms) ??
    toFiniteNumber(sample.timestampMs) ??
    toFiniteNumber(sample.timestamp)
  );
}

function maxTelemetryArrayPercent(value: unknown): number {
  const scalar = toFiniteNumber(value);
  if (scalar != null) return scalar;
  if (!Array.isArray(value)) return 0;
  return value.reduce((max, item) => {
    const parsed = toFiniteNumber(item);
    return parsed == null ? max : Math.max(max, parsed);
  }, 0);
}

function landingTelemetryArray(payload: Record<string, unknown> | null | undefined): unknown[] {
  if (!payload) return [];
  if (Array.isArray(payload.landing_telemetry)) return payload.landing_telemetry;
  if (Array.isArray(payload.landingTelemetry)) return payload.landingTelemetry;
  return [];
}

function formatLandingRelativeTime(value: unknown, precision = 1): string {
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
      const timestampMs = toTimestampMs(event.timestamp);
      if (!Number.isFinite(timestampMs)) return null;
      return {
        event,
        kind,
        timestampMs,
        payload: readObject(event.payload),
      };
    })
    .filter(
      (
        item,
      ): item is {
        event: FlightEvent;
        kind: 'TOUCHDOWN' | 'BOUNCE';
        timestampMs: number;
        payload: Record<string, unknown> | null;
      } => Boolean(item),
    )
    .sort((left, right) => left.timestampMs - right.timestampMs);
  const firstLandingEvent = landingEventRecords[0];
  const touchdownEvent = landingEventRecords[landingEventRecords.length - 1]?.event;
  if (!firstLandingEvent || !touchdownEvent) return null;

  const landedEvent = [...eventList]
    .reverse()
    .find((event) => {
      const kind = event.kind?.toUpperCase();
      const payload = readObject(event.payload);
      return kind === 'LANDED' && landingTelemetryArray(payload).length > 0;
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
    if (record.kind === 'BOUNCE') {
      bounceCount += 1;
    } else {
      touchdownCount += 1;
    }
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
    .filter((point): point is LandingTelemetryChartPoint => Boolean(point))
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

function normalizeTrackPoints(points: PositionReport[]): TrackPoint[] {
  return points
    .map((point) => {
      const latitude = toFiniteNumber(point.latitude);
      const longitude = toFiniteNumber(point.longitude);
      if (latitude == null || longitude == null) return null;
      if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;

      return {
        latitude,
        longitude,
        altitude: toFiniteNumber(point.altitude) ?? 0,
        groundSpeed: toFiniteNumber(point.ground_speed) ?? 0,
        heading: toFiniteNumber(point.heading) ?? 0,
        timestamp: typeof point.timestamp === 'string' ? point.timestamp : '',
      } satisfies TrackPoint;
    })
    .filter((point): point is TrackPoint => Boolean(point));
}

function trackDistanceNm(points: TrackPoint[]): number | null {
  if (points.length < 2) return null;
  const earthRadiusNm = 3440.065;
  const toRad = (value: number) => (value * Math.PI) / 180;
  let distance = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const dLat = toRad(current.latitude - previous.latitude);
    const dLon = toRad(current.longitude - previous.longitude);
    const lat1 = toRad(previous.latitude);
    const lat2 = toRad(current.latitude);
    const haversine =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    distance += 2 * earthRadiusNm * Math.asin(Math.min(1, Math.sqrt(haversine)));
  }
  return distance > 1 ? distance : null;
}

function formatStatusLabel(status: string | null | undefined, copy: AppLocaleMessages): string {
  const normalized = (status ?? 'unknown').trim().toUpperCase();
  if (normalized === 'ACCEPTED') return copy.pireps.statusAccepted;
  if (normalized === 'REJECTED') return copy.pireps.statusRejected;
  if (!normalized) return copy.common.unknown;
  return normalized.charAt(0) + normalized.slice(1).toLowerCase();
}

function statusTone(status: string | null | undefined): string {
  const normalized = (status ?? '').toUpperCase();
  if (normalized.includes('ACCEPTED') || normalized.includes('APPROVED')) {
    return 'border-emerald-300/10 bg-emerald-300/8 text-emerald-200/85';
  }
  if (normalized.includes('REJECTED') || normalized.includes('FAILED')) {
    return 'border-[#FF6363]/20 bg-[#FF6363]/10 text-rose-200/85';
  }
  return 'border-[#2A2B2B] bg-[#0A0A0A] text-[#FEFEFE]/70';
}

function altitudeColor(altitude: number, minAltitude: number, maxAltitude: number): string {
  const range = Math.max(maxAltitude - minAltitude, 1);
  const ratio = Math.min(1, Math.max(0, (altitude - minAltitude) / range));
  return `hsl(${190 + ratio * 120}, 84%, 62%)`;
}

function formatDuration(totalSeconds: number | null): string {
  if (totalSeconds == null || totalSeconds < 0) return '--:--:--';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function diffSeconds(start: string | null | undefined, end: string | null | undefined): number | null {
  if (!start || !end) return null;
  const startMs = toTimestampMs(start);
  const endMs = toTimestampMs(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return Math.round((endMs - startMs) / 1000);
}

function displayAircraft(row: Pick<PirepListRow, 'aircraft_registration' | 'aircraft_type_code'>): string {
  return row.aircraft_registration || row.aircraft_type_code || '--';
}

function displaySubmittedAt(row: Pick<PirepListRow, 'source_created_at' | 'created_at'>): string {
  return row.source_created_at || row.created_at || '';
}

function sourceLabel(row: Pick<PirepListRow, 'flight_scope' | 'source_system'>): string {
  const scope = row.flight_scope?.trim().toUpperCase() ?? '';
  const source = row.source_system?.trim().toUpperCase() ?? '';
  if (scope === 'AIRLINE' || source === 'VCCA') return 'vCCA';
  return 'Offline';
}

function sourceTone(row: Pick<PirepListRow, 'flight_scope' | 'source_system'>): string {
  return sourceLabel(row) === 'vCCA'
    ? 'border-[#FF6363]/22 bg-[#FF6363]/10 text-[#ffd0ca]'
    : 'border-cyan-300/14 bg-cyan-300/8 text-cyan-100/85';
}

function listScoreTone(score: FlightScoreView | null): string {
  if (score?.status === 'complete') {
    const value = score.score ?? 0;
    if (value >= 90) return 'border-[#8EE6C8]/22 bg-[#8EE6C8]/10 text-[#C8F5E7]';
    if (value >= 75) return 'border-[#F8D982]/22 bg-[#F8D982]/10 text-[#FCE9AE]';
    return 'border-[#FF9A76]/22 bg-[#FF9A76]/10 text-[#FFD0C1]';
  }
  if (score?.status === 'pending') return 'border-[#9DD5FF]/20 bg-[#9DD5FF]/10 text-[#C7E7FF]';
  if (score?.status === 'error') return 'border-[#FF6363]/24 bg-[#FF6363]/10 text-[#FFC6C6]';
  return 'border-[#2A2B2B] bg-[#0A0A0A] text-[#888888]';
}

function listScoreLabel(score: FlightScoreView | null, copy: AppLocaleMessages): string {
  if (score?.status === 'complete') return score.score == null ? copy.pireps.scoreAlreadyDone : `${Math.round(score.score)}`;
  if (score?.status === 'pending') return copy.pireps.scorePending;
  if (score?.status === 'error') return copy.pireps.scoreErrorShort;
  return copy.pireps.scoreWaiting;
}

function parseLocalDateTimeInputToMs(input: string): number | null {
  if (!input.trim()) return null;
  const ms = new Date(input).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function summarizeRoute(row: Pick<PirepSummary, 'departure_airport_code' | 'arrival_airport_code'>): string {
  const departure = row.departure_airport_code || '----';
  const arrival = row.arrival_airport_code || '----';
  return `${departure} -> ${arrival}`;
}

function looksLikeJsonString(value: string): boolean {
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
        const parsed = JSON.parse(trimmed) as unknown;
        return extractRouteFromUnknown(parsed, depth + 1);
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
    const preferredKeys = [
      'pilot_route',
      'route',
      'route_text',
      'routeText',
      'routing',
      'flightplan',
      'flight_plan',
      'plan',
    ];

    for (const key of preferredKeys) {
      if (!(key in record)) continue;
      const extracted = extractRouteFromUnknown(record[key], depth + 1);
      if (extracted) return extracted;
    }
  }

  return null;
}

function resolveRouteText(summary: PirepSummary): string {
  const fromPilotRoute = extractRouteFromUnknown(summary.pilot_route);
  if (fromPilotRoute) return fromPilotRoute;

  const fromRoute = extractRouteFromUnknown(summary.route);
  if (fromRoute) return fromRoute;

  return '--';
}

async function fetchAirportNameByIcao(icao: string): Promise<string | null> {
  const code = (icao || '').trim().toUpperCase();
  if (code.length !== 4) return null;
  try {
    const response = await apiRequest<AirportLookupApiResponse>(`/api/airports/${encodeURIComponent(code)}`, {
      method: 'GET',
    });
    const name = response?.data?.name;
    return typeof name === 'string' && name.trim().length > 0 ? name.trim() : null;
  } catch {
    return null;
  }
}

function TrackMap({ points, useUtcTime }: { points: PositionReport[]; useUtcTime: boolean }) {
  const { copy, locale } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);
  const [mapReadyTick, setMapReadyTick] = useState(0);
  const trackPoints = useMemo(() => normalizeTrackPoints(points), [points]);

  useEffect(() => {
    let disposed = false;

    const init = async () => {
      const L = await import('leaflet');
      if (disposed || !containerRef.current || mapRef.current) return;

      leafletRef.current = L;
      const map = L.map(containerRef.current, {
        zoomControl: true,
        attributionControl: false,
      });

      L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png', {
        maxZoom: 18,
        subdomains: ['a', 'b', 'c'],
      }).addTo(map);

      layerGroupRef.current = L.layerGroup().addTo(map);
      map.setView([35, 105], 4);
      mapRef.current = map;
      setMapReadyTick((value) => value + 1);
    };

    void init();

    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layers = layerGroupRef.current;
    const L = leafletRef.current;
    if (!map || !layers || !L) return;

    map.invalidateSize({ pan: false, animate: false });
    layers.clearLayers();

    const latLngs = trackPoints.map((point) => [point.latitude, point.longitude] as [number, number]);
    if (latLngs.length === 0) {
      map.setView([35, 105], 4);
      return;
    }

    if (latLngs.length > 1) {
      const altitudes = trackPoints.map((point) => point.altitude);
      const minAltitude = Math.min(...altitudes);
      const maxAltitude = Math.max(...altitudes);

      for (let index = 1; index < trackPoints.length; index += 1) {
        const previous = trackPoints[index - 1];
        const current = trackPoints[index];
        L.polyline(
          [
            [previous.latitude, previous.longitude],
            [current.latitude, current.longitude],
          ],
          {
            color: altitudeColor((previous.altitude + current.altitude) / 2, minAltitude, maxAltitude),
            weight: 3.2,
            opacity: 0.92,
          },
        ).addTo(layers);
      }
    }

    for (const point of trackPoints) {
      const marker = L.circleMarker([point.latitude, point.longitude], {
        radius: 8,
        weight: 0,
        opacity: 0,
        fillOpacity: 0,
      }).addTo(layers);

      marker.bindTooltip(
        `<div style="display:grid;gap:3px;min-width:190px">
          <div><span style="opacity:.72">${copy.aircraftData.latitude}/${copy.aircraftData.longitude}</span> <b>${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)}</b></div>
          <div><span style="opacity:.72">${copy.common.fields.time}</span> <b>${formatHoverTime(point.timestamp, useUtcTime, locale)} ${useUtcTime ? 'UTC' : 'LT'}</b></div>
          <div><span style="opacity:.72">${copy.common.fields.altitude}</span> <b>${Math.round(point.altitude)} ft</b></div>
          <div><span style="opacity:.72">${copy.aircraftData.groundSpeed}</span> <b>${Math.round(point.groundSpeed)} kt</b></div>
          <div><span style="opacity:.72">${copy.aircraftData.heading}</span> <b>${Math.round(point.heading)} deg</b></div>
        </div>`,
        {
          direction: 'top',
          offset: [0, -8],
          opacity: 1,
          sticky: true,
          className: 'track-glass-tooltip',
        },
      );
    }

    L.circleMarker(latLngs[0], {
      radius: 4,
      color: '#38bdf8',
      fillColor: '#38bdf8',
      fillOpacity: 0.95,
      weight: 1,
    }).addTo(layers);

    L.circleMarker(latLngs[latLngs.length - 1], {
      radius: 4,
      color: '#f472b6',
      fillColor: '#f472b6',
      fillOpacity: 0.95,
      weight: 1,
    }).addTo(layers);

    map.fitBounds(L.latLngBounds(latLngs), { padding: [24, 24], maxZoom: 9 });
  }, [
    copy.aircraftData.groundSpeed,
    copy.aircraftData.heading,
    copy.aircraftData.latitude,
    copy.aircraftData.longitude,
    copy.common.fields.altitude,
    copy.common.fields.time,
    locale,
    mapReadyTick,
    trackPoints,
    useUtcTime,
  ]);

  return (
    <section className="relative h-[56%] min-h-[320px] overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#161616] shadow-none">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 z-[1200] rounded-[8px] bg-black/45 px-2 py-1 font-mono text-[10px] text-[#c9d0db] backdrop-blur-sm">
        {copy.pireps.track} {trackPoints.length} {copy.pireps.pointsAbbr}
      </div>
    </section>
  );
}

function deriveFlightScore(source: PirepScoreFields | null | undefined): FlightScoreView | null {
  const status = source?.ai_score_status?.trim().toLowerCase();
  if (status !== 'pending' && status !== 'complete' && status !== 'error') return null;
  return {
    status,
    score: source?.ai_score == null ? null : Number(source.ai_score),
    grade: source?.ai_score_grade ?? null,
    summary: source?.ai_score_summary ?? null,
    error: source?.ai_score_error ?? null,
  };
}

function formatScoreGrade(score: FlightScoreView | null, copy: AppLocaleMessages) {
  const raw = score?.grade?.trim();
  if (raw) {
    const normalized = raw.toLowerCase();
    if (normalized === 'excellent') return copy.pireps.scoreGradeExcellent;
    if (normalized === 'good') return copy.pireps.scoreGradeGood;
    if (normalized === 'fair') return copy.pireps.scoreGradeFair;
    if (normalized === 'poor') return copy.pireps.scoreGradePoor;
    return raw;
  }

  const value = score?.score;
  if (value == null) return null;
  if (value >= 95) return copy.pireps.scoreGradeExcellent;
  if (value >= 85) return copy.pireps.scoreGradeGood;
  if (value >= 70) return copy.pireps.scoreGradeFair;
  return copy.pireps.scoreGradePoor;
}

function formatScoreSummary(score: FlightScoreView | null, copy: AppLocaleMessages) {
  if (score?.status === 'complete') {
    return score.summary || copy.pireps.scoreSummaryCompleteFallback;
  }
  if (score?.status === 'error') {
    return score.error || copy.pireps.scoreSummaryErrorFallback;
  }
  if (score?.status === 'pending') {
    return copy.pireps.scoreSummaryPending;
  }
  return copy.pireps.scoreSummaryMissing;
}

function scoreAccent(score: FlightScoreView | null) {
  if (score?.status === 'error') {
    return {
      icon: AlertTriangle,
      iconClass: 'text-[#FF8A8A]',
      meterClass: 'bg-[#FF6363]',
      badgeClass: 'border-[#FF6363]/24 bg-[#FF6363]/10 text-[#FFC6C6]',
    };
  }
  if (score?.status === 'pending') {
    return {
      icon: Clock3,
      iconClass: 'text-[#9DD5FF]',
      meterClass: 'bg-[#9DD5FF]',
      badgeClass: 'border-[#9DD5FF]/20 bg-[#9DD5FF]/10 text-[#C7E7FF]',
    };
  }

  const value = score?.score ?? 0;
  if (value >= 90) {
    return {
      icon: CheckCircle2,
      iconClass: 'text-[#8EE6C8]',
      meterClass: 'bg-[#8EE6C8]',
      badgeClass: 'border-[#8EE6C8]/20 bg-[#8EE6C8]/10 text-[#C8F5E7]',
    };
  }
  if (value >= 75) {
    return {
      icon: CheckCircle2,
      iconClass: 'text-[#F8D982]',
      meterClass: 'bg-[#F8D982]',
      badgeClass: 'border-[#F8D982]/20 bg-[#F8D982]/10 text-[#FCE9AE]',
    };
  }
  return {
    icon: AlertTriangle,
    iconClass: 'text-[#FF9A76]',
    meterClass: 'bg-[#FF9A76]',
    badgeClass: 'border-[#FF9A76]/22 bg-[#FF9A76]/10 text-[#FFD0C1]',
  };
}

function FlightScoreCard({ score }: { score: FlightScoreView | null }) {
  const { copy } = useI18n();
  const displayScore = score?.score == null ? '--' : String(score.score);
  const isComplete = score?.status === 'complete';
  const isError = score?.status === 'error';
  const isPending = score?.status === 'pending';
  const summary = formatScoreSummary(score, copy);
  const accent = scoreAccent(score);
  const StatusIcon = accent.icon;
  const meterWidth = score?.score == null ? 0 : Math.max(20, Math.min(100, score.score));
  const grade = formatScoreGrade(score, copy) ?? copy.pireps.scoreWaiting;
  const statusText = isComplete
    ? copy.pireps.scoreComplete
    : isError
      ? copy.pireps.scoreFailed
      : isPending
        ? copy.pireps.scorePending
        : copy.pireps.scoreNotAvailable;

  return (
    <section className={`${REPORT_PANEL_CLASS} min-h-[166px] overflow-hidden pb-4`}>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <StatusIcon className={`h-4 w-4 shrink-0 ${accent.iconClass}`} />
            <div className="truncate text-[13px] font-medium text-[#FEFEFE]">{copy.pireps.qualityScore}</div>
          </div>
          <div className="mt-1 text-[10px] text-[#888888]">{copy.pireps.scoreDescription}</div>
        </div>
        <div className={`flex shrink-0 items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[10px] ${accent.badgeClass}`}>
          {isPending ? <RefreshCw className="h-3 w-3 animate-spin" /> : null}
          <span>{statusText}</span>
        </div>
      </div>

      <div className="mt-4 grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-3">
        <div className="font-mono text-[36px] font-semibold leading-none text-[#FEFEFE]">{displayScore}</div>
        <div className="min-w-0 pb-1">
          <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[#888888]">
            <span>{copy.pireps.totalScore}</span>
            <span className="font-mono">{copy.pireps.fullScore}</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0A0A0A]">
            <div className={`h-full rounded-full ${accent.meterClass}`} style={{ width: `${meterWidth}%` }} />
          </div>
        </div>
        <div
          className={`mb-0.5 shrink-0 rounded-[6px] border px-2 py-1 text-[11px] font-medium ${accent.badgeClass}`}
        >
          {grade}
        </div>
      </div>

      <div
        className={`mb-1 mt-4 min-w-0 border-l-2 pl-3 text-[11px] leading-[18px] ${
          isError
            ? 'border-[#FF6363]/70 text-rose-100/90'
            : isPending
              ? 'border-[#9DD5FF]/55 text-[#DCEEFF]/82'
              : 'border-[#8EE6C8]/55 text-[#FEFEFE]/86'
        }`}
      >
        <p className="max-w-full whitespace-normal" style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}>
          {summary}
        </p>
      </div>
    </section>
  );
}

function ReadonlyFlightReport(props: {
  summary: PirepSummary | null;
  listRow: PirepListRow;
  pilotName: string;
  trackPoints: PositionReport[] | null;
  events: FlightEvent[] | null;
  infoState: DetailSectionState;
  trackState: DetailSectionState;
  logState: DetailSectionState;
  useUtcTime: boolean;
}) {
  const { summary, listRow, pilotName, trackPoints, events, infoState, trackState, logState, useUtcTime } = props;
  const { copy, locale } = useI18n();
  const normalizedTrack = useMemo(() => normalizeTrackPoints(trackPoints ?? []), [trackPoints]);
  const chartData = useMemo(
    () =>
      normalizedTrack.map((point, index) => ({
        index,
        time: (parseTimestamp(point.timestamp) ?? new Date(point.timestamp)).toLocaleTimeString(locale, {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: useUtcTime ? 'UTC' : undefined,
        }),
        altitude: Math.max(0, Math.round(point.altitude)),
        groundSpeed: Math.max(0, Math.round(point.groundSpeed)),
      })),
    [locale, normalizedTrack, useUtcTime],
  );
  const sortedEvents = useMemo(
    () =>
      [...(events ?? [])].sort(
        (left, right) => toTimestampMs(left.timestamp) - toTimestampMs(right.timestamp),
      ),
    [events],
  );
  const landingAnalysis = useMemo(() => extractLandingAnalysis(events), [events]);

  const effectiveSummary: PirepSummary = summary ?? {
    id: listRow.id,
    source_pirep_id: listRow.source_pirep_id,
    callsign: listRow.callsign,
    flight_number: listRow.flight_number,
    status: listRow.status,
    type: null,
    network: null,
    aircraft_registration: listRow.aircraft_registration,
    aircraft_type_code: listRow.aircraft_type_code,
    route: null,
    pilot_route: null,
    departure_airport_code: listRow.departure_airport_code,
    arrival_airport_code: listRow.arrival_airport_code,
    flight_distance: null,
    flight_length: null,
    block_length: null,
    landing_rate: listRow.landing_rate,
    landing_g: null,
    off_blocks_time: null,
    departure_time: null,
    landing_time: null,
    on_blocks_time: null,
    source_created_at: listRow.source_created_at,
    created_at: listRow.created_at,
    updated_at: listRow.created_at,
    ai_score_status: listRow.ai_score_status ?? null,
    ai_score: listRow.ai_score ?? null,
    ai_score_grade: listRow.ai_score_grade ?? null,
    ai_score_summary: listRow.ai_score_summary ?? null,
    ai_score_error: listRow.ai_score_error ?? null,
  };
  const flightScore = deriveFlightScore(effectiveSummary);

  const totalSeconds = diffSeconds(effectiveSummary.departure_time, effectiveSummary.on_blocks_time);
  const blockSeconds = diffSeconds(effectiveSummary.off_blocks_time, effectiveSummary.on_blocks_time);
  const summaryDistanceNm = toFiniteNumber(effectiveSummary.flight_distance);
  const displayDistanceNm =
    summaryDistanceNm != null && summaryDistanceNm > 0 ? summaryDistanceNm : trackDistanceNm(normalizedTrack);
  const aircraftDisplay = displayAircraft(effectiveSummary);
  const routeText = resolveRouteText(effectiveSummary);
  const departureIcao = (effectiveSummary.departure_airport_code || '--').toUpperCase();
  const arrivalIcao = (effectiveSummary.arrival_airport_code || '--').toUpperCase();
  const [departureAirportName, setDepartureAirportName] = useState<string | null>(null);
  const [arrivalAirportName, setArrivalAirportName] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const [depName, arrName] = await Promise.all([
        fetchAirportNameByIcao(departureIcao),
        fetchAirportNameByIcao(arrivalIcao),
      ]);
      if (cancelled) return;
      setDepartureAirportName(depName);
      setArrivalAirportName(arrName);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [arrivalIcao, departureIcao]);

  return (
    <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-h-0 flex-col gap-3">
        {trackState.loading ? (
          <section className="relative h-[56%] min-h-[320px] overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#161616] shadow-none">
            <div className="flex h-full items-center justify-center text-[12px] text-[#888888]">{copy.pireps.loadingTrack}</div>
          </section>
        ) : trackState.error ? (
          <section className="relative h-[56%] min-h-[320px] overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#161616] shadow-none">
            <div className="flex h-full items-center justify-center px-4 text-center text-[12px] text-rose-200/85">
              {trackState.error}
            </div>
          </section>
        ) : (
          <TrackMap points={trackPoints ?? []} useUtcTime={useUtcTime} />
        )}

        <section className={`h-[44%] min-h-[250px] ${REPORT_PANEL_CLASS}`}>
          <div className="mb-2">
            <div className={REPORT_SECTION_LABEL_CLASS}>{copy.pireps.flightProfile}</div>
            <div className="text-[11px] text-[#888888]">{copy.pireps.altitudeAndSpeed}</div>
          </div>
          <div className="h-[calc(100%-26px)]">
            {trackState.loading ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[#888888]">
                {copy.pireps.loadingProfile}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid stroke="#2A2B2B" vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{ fill: '#888888', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: '#2A2B2B' }}
                    minTickGap={24}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fill: '#888888', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: '#2A2B2B' }}
                    width={42}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fill: '#888888', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: '#2A2B2B' }}
                    width={42}
                  />
                  <Tooltip
                    contentStyle={{
                      background: '#0A0A0A',
                      border: '1px solid #2A2B2B',
                      borderRadius: '6px',
                      color: '#FEFEFE',
                      fontSize: '11px',
                    }}
                  />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="altitude"
                    stroke="#FF6363"
                    strokeWidth={1.8}
                    dot={false}
                    name="Altitude(ft)"
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="groundSpeed"
                    stroke="#888888"
                    strokeWidth={1.6}
                    dot={false}
                    name="GS(kts)"
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        {landingAnalysis ? (
          <section className={`min-h-[280px] ${REPORT_PANEL_CLASS}`}>
            <div className="mb-2 flex items-start justify-between gap-3">
              <div>
                <div className={REPORT_SECTION_LABEL_CLASS}>{copy.pireps.landingAnalysis}</div>
                <div className="text-[11px] text-[#888888]">{copy.pireps.landingAnalysisDescription}</div>
              </div>
              <div className="grid grid-cols-4 gap-1 text-right text-[10px]">
                <div className={REPORT_CELL_CLASS}>
                  <div className={REPORT_LABEL_CLASS}>{copy.pireps.rate}</div>
                  <div className={REPORT_VALUE_CLASS}>
                    {landingAnalysis.landingRate == null ? '--' : `${Math.round(landingAnalysis.landingRate)} fpm`}
                  </div>
                </div>
                <div className={REPORT_CELL_CLASS}>
                  <div className={REPORT_LABEL_CLASS}>{copy.pireps.rawVerticalSpeed}</div>
                  <div className={REPORT_VALUE_CLASS}>
                    {landingAnalysis.observedLandingRate == null ? '--' : `${Math.round(landingAnalysis.observedLandingRate)} fpm`}
                  </div>
                </div>
                <div className={REPORT_CELL_CLASS}>
                  <div className={REPORT_LABEL_CLASS}>G</div>
                  <div className={REPORT_VALUE_CLASS}>{landingAnalysis.gForce == null ? '--' : landingAnalysis.gForce.toFixed(2)}</div>
                </div>
                <div className={REPORT_CELL_CLASS}>
                  <div className={REPORT_LABEL_CLASS}>{copy.pireps.samples}</div>
                  <div className={REPORT_VALUE_CLASS}>{landingAnalysis.sampleCount}</div>
                </div>
              </div>
            </div>

            <div className="h-[210px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={landingAnalysis.points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="#2A2B2B" vertical={false} />
                  <XAxis
                    dataKey="relativeSeconds"
                    type="number"
                    tick={{ fill: '#888888', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: '#2A2B2B' }}
                    tickFormatter={(value) => formatLandingRelativeTime(value)}
                    domain={['dataMin', 'dataMax']}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fill: '#888888', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: '#2A2B2B' }}
                    width={42}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fill: '#888888', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: '#2A2B2B' }}
                    width={46}
                  />
                  <YAxis yAxisId="g" orientation="right" hide domain={['dataMin - 0.1', 'dataMax + 0.1']} />
                  <YAxis yAxisId="gs" orientation="right" hide domain={['dataMin - 5', 'dataMax + 5']} />
                  <YAxis yAxisId="reverse" orientation="right" hide domain={[0, 100]} />
                  <Tooltip
                    labelFormatter={(value) => formatLandingRelativeTime(value, 2)}
                    formatter={(value, name) => {
                      const unit =
                        name === 'G'
                          ? ''
                          : name === 'RA'
                            ? ' ft'
                            : name === 'GS'
                              ? ' kt'
                              : name === 'REV'
                                ? '%'
                                : ' fpm';
                      const displayValue = typeof value === 'number' && name === 'G' ? value.toFixed(2) : value;
                      return [`${displayValue}${unit}`, name];
                    }}
                    contentStyle={{
                      background: '#0A0A0A',
                      border: '1px solid #2A2B2B',
                      borderRadius: '6px',
                      color: '#FEFEFE',
                      fontSize: '11px',
                    }}
                  />
                  {landingAnalysis.landingEvents.map((event, index) => {
                    const isBounce = event.kind === 'BOUNCE';
                    return (
                      <ReferenceLine
                        key={`${event.kind}-${index}-${event.relativeSeconds.toFixed(2)}`}
                        yAxisId="left"
                        x={event.relativeSeconds}
                        stroke={isBounce ? '#F59E0B' : '#FF6363'}
                        strokeOpacity={isBounce ? 0.88 : 0.78}
                        strokeDasharray={isBounce ? '2 4' : '3 3'}
                        label={{
                          value: event.label,
                          position: index % 2 === 0 ? 'insideTopRight' : 'insideTopLeft',
                          fill: isBounce ? '#FCD34D' : '#FFB4B4',
                          fontSize: 10,
                          letterSpacing: 1.2,
                        }}
                      />
                    );
                  })}
                  <Line
                    yAxisId="left"
                    type="basis"
                    dataKey="radioAltitude"
                    stroke="#67e8f9"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    name="RA"
                  />
                  <Line
                    yAxisId="right"
                    type="basis"
                    dataKey="verticalSpeed"
                    stroke="#FF6363"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    name="VS"
                  />
                  <Line
                    yAxisId="gs"
                    type="basis"
                    dataKey="groundSpeed"
                    stroke="#94a3b8"
                    strokeWidth={1.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    name="GS"
                  />
                  <Line
                    yAxisId="reverse"
                    type="basis"
                    dataKey="reversePercent"
                    stroke="#c084fc"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    name="REV"
                  />
                  <Line
                    yAxisId="g"
                    type="basis"
                    dataKey="gForce"
                    stroke="#fbbf24"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dot={false}
                    name="G"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="mt-2 grid grid-cols-4 gap-2 text-[10px] text-[#888888]">
              <div>{copy.pireps.source}<span className="font-mono text-[#FEFEFE]/80">{landingAnalysis.estimateSource ?? '--'}</span></div>
              <div>{copy.pireps.pitch}<span className="font-mono text-[#FEFEFE]/80">{landingAnalysis.pitch == null ? '--' : `${landingAnalysis.pitch.toFixed(1)}°`}</span></div>
              <div>
                {copy.pireps.events}{' '}
                <span className="font-mono text-[#FEFEFE]/80">
                  {landingAnalysis.landingEvents.filter((event) => event.kind === 'BOUNCE').length > 0
                    ? `TD + ${landingAnalysis.landingEvents.filter((event) => event.kind === 'BOUNCE').length} bounce`
                    : 'TD'}
                </span>
              </div>
              <div>{copy.pireps.window}<span className="font-mono text-[#FEFEFE]/80">{landingAnalysis.points[0]?.time ?? '--'} {copy.pireps.to} {landingAnalysis.points[landingAnalysis.points.length - 1]?.time ?? '--'}</span></div>
            </div>
          </section>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-col gap-3">
        <FlightScoreCard score={flightScore} />

        <section className={REPORT_PANEL_CLASS}>
          <div className={REPORT_SECTION_LABEL_CLASS}>{copy.pireps.information}</div>
          {infoState.error ? (
            <div className="mt-2 rounded-[6px] border border-[#FF6363]/20 bg-[#FF6363]/8 px-2 py-2 text-[10px] text-rose-200/85">
              {infoState.error}
            </div>
          ) : null}
          <div className="mt-2 grid gap-1 text-[11px] text-[#888888]">
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.pilot}</span>
              <span className={REPORT_VALUE_CLASS}>{pilotName || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.callsign}</span>
              <span className={REPORT_VALUE_CLASS}>{effectiveSummary.callsign || effectiveSummary.flight_number || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.flight}</span>
              <span className={REPORT_VALUE_CLASS}>{effectiveSummary.flight_number || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.route}</span>
              <span className={REPORT_VALUE_CLASS}>{summarizeRoute(effectiveSummary)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.aircraft}</span>
              <span className={REPORT_VALUE_CLASS}>{aircraftDisplay}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.network}</span>
              <span className={REPORT_VALUE_CLASS}>{effectiveSummary.network || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.submitted}</span>
              <span className={REPORT_VALUE_CLASS}>
                {formatDateTime(effectiveSummary.source_created_at || effectiveSummary.created_at, useUtcTime, locale)} {useUtcTime ? 'UTC' : 'LT'}
              </span>
            </div>
          </div>
        </section>

        <section className={REPORT_PANEL_CLASS}>
          <div className={REPORT_SECTION_LABEL_CLASS}>{copy.pireps.metrics}</div>
          <div className="mt-2 grid gap-2 text-[11px] text-[#888888]">
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>{copy.common.fields.flightTime}</div>
              <div className={`mt-1 ${REPORT_VALUE_CLASS}`}>{formatDuration(totalSeconds ?? effectiveSummary.flight_length)}</div>
            </div>
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>{copy.common.fields.blockTime}</div>
              <div className={`mt-1 ${REPORT_VALUE_CLASS}`}>{formatDuration(blockSeconds ?? effectiveSummary.block_length)}</div>
            </div>
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>{copy.common.fields.distance}</div>
              <div className={`mt-1 ${REPORT_VALUE_CLASS}`}>
                {displayDistanceNm == null ? '--' : `${Math.round(displayDistanceNm)} nm`}
              </div>
            </div>
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>{copy.common.fields.landing}</div>
              <div className={`mt-1 ${REPORT_VALUE_CLASS}`}>
                {effectiveSummary.landing_rate == null ? '--' : `${Math.round(effectiveSummary.landing_rate)} fpm`}
              </div>
            </div>
          </div>
        </section>

        <section className={REPORT_PANEL_CLASS}>
          <div className={REPORT_SECTION_LABEL_CLASS}>{copy.pireps.route}</div>
          <div className="mt-2 grid gap-1 text-[11px] text-[#888888]">
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.departure}</span>
              <span className="text-right text-[#FEFEFE]">{departureAirportName ? `${departureAirportName} (${departureIcao})` : departureIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.arrival}</span>
              <span className="text-right text-[#FEFEFE]">{arrivalAirportName ? `${arrivalAirportName} (${arrivalIcao})` : arrivalIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.callsign}</span>
              <span className={REPORT_VALUE_CLASS}>{effectiveSummary.callsign || effectiveSummary.flight_number || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{copy.common.fields.flightNo}</span>
              <span className={REPORT_VALUE_CLASS}>{effectiveSummary.flight_number || '--'}</span>
            </div>
          </div>
          <div className="mt-2 rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-1.5 text-[10px] leading-4 text-[#FEFEFE]/80">
            {routeText}
          </div>
        </section>

        <section className={REPORT_PANEL_CLASS}>
          <div className="flex items-center justify-between">
            <div className={REPORT_SECTION_LABEL_CLASS}>{copy.pireps.log}</div>
            <div className="font-mono text-[10px] text-[#888888]">{sortedEvents.length} {copy.acars.entries}</div>
          </div>
          {logState.loading ? (
            <div className="mt-2 rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-2 text-[10px] text-[#888888]">{copy.pireps.loadingLog}</div>
          ) : logState.error ? (
            <div className="mt-2 rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-2 text-[10px] text-rose-200/85">{logState.error}</div>
          ) : sortedEvents.length === 0 ? (
            <div className="mt-2 rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-2 text-[10px] text-[#888888]">{copy.pireps.noLogEntries}</div>
          ) : (
            <div className="mt-2 max-h-[220px] overflow-y-auto rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-1.5">
              {sortedEvents.map((event, index) => (
                <div key={`${event.timestamp}-${event.kind}-${index}`} className="relative pl-4">
                  <div className="absolute bottom-0 left-[4px] top-0 w-px bg-[#2A2B2B]" />
                  <span className="absolute left-0 top-[8px] h-2 w-2 rounded-full border border-[#FF6363]/40 bg-[#FF6363]/70" />
                  <div className={`pb-2 ${index < sortedEvents.length - 1 ? 'mb-1' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-[#FEFEFE]/80">{event.kind}</span>
                      <span className="font-mono text-[10px] text-[#888888]">{formatDateTime(event.timestamp, useUtcTime, locale)} {useUtcTime ? 'UTC' : 'LT'}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] leading-4 text-[#FEFEFE]/75">{event.description}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function PirepListSkeleton() {
  const columns = ['w-28', 'w-16', 'w-14', 'w-14', 'w-20', 'w-36', 'w-16', 'w-14'];
  return (
    <div>
      <table className="w-full border-collapse text-left">
        <thead className="border-b border-[#2A2B2B] bg-[#0A0A0A]">
          <tr>
            {columns.map((width, columnIndex) => (
              <th key={`head-${columnIndex}`} className="px-4 py-2">
                <span
                  className={`pirep-list-skeleton-block block h-2.5 max-w-full rounded-full ${width}`}
                  style={{ animationDelay: `${(columnIndex * 0.035).toFixed(2)}s` }}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 8 }).map((_, rowIndex) => (
            <tr key={rowIndex} className="border-t border-[#2A2B2B]">
              {columns.map((width, columnIndex) => (
                <td key={`${rowIndex}-${columnIndex}`} className="px-4 py-2">
                  <span
                    className={`pirep-list-skeleton-block block max-w-full rounded-full ${
                      columnIndex === 1 || columnIndex === 7 ? 'h-[18px]' : 'h-3'
                    } ${width}`}
                    style={{ animationDelay: `${(rowIndex * 0.08 + columnIndex * 0.035).toFixed(2)}s` }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PirepsPage() {
  const { copy, locale } = useI18n();
  const token = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const timeDisplayMode = usePreferencesStore((state) => state.timeDisplayMode);
  const useUtcTime = timeDisplayMode === 'utc';

  const [rows, setRows] = useState<PirepListRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedRow, setSelectedRow] = useState<PirepListRow | null>(null);
  const [summary, setSummary] = useState<PirepSummary | null>(null);
  const [trackPoints, setTrackPoints] = useState<PositionReport[] | null>(null);
  const [events, setEvents] = useState<FlightEvent[] | null>(null);
  const [infoState, setInfoState] = useState<DetailSectionState>({ loading: false, error: '' });
  const [trackState, setTrackState] = useState<DetailSectionState>({ loading: false, error: '' });
  const [logState, setLogState] = useState<DetailSectionState>({ loading: false, error: '' });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [filterDeparture, setFilterDeparture] = useState('');
  const [filterArrival, setFilterArrival] = useState('');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterTimeFrom, setFilterTimeFrom] = useState('');
  const [filterTimeTo, setFilterTimeTo] = useState('');
  const [filterLandingMin, setFilterLandingMin] = useState('');
  const [filterLandingMax, setFilterLandingMax] = useState('');

  const pageSize = 10;
  const sortedRows = useMemo(
    () => [...rows].sort((left, right) => toTimestampMs(displaySubmittedAt(right)) - toTimestampMs(displaySubmittedAt(left))),
    [rows],
  );
  const statusOptions = useMemo(() => {
    const values = new Set<string>();
    for (const row of rows) {
      const normalized = (row.status ?? '').trim().toUpperCase();
      if (normalized) values.add(normalized);
    }
    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [rows]);
  const filteredRows = useMemo(() => {
    const departureNeedle = filterDeparture.trim().toUpperCase();
    const arrivalNeedle = filterArrival.trim().toUpperCase();
    const statusNeedle = filterStatus.trim().toUpperCase();
    const timeFromMs = parseLocalDateTimeInputToMs(filterTimeFrom);
    const timeToMs = parseLocalDateTimeInputToMs(filterTimeTo);
    const landingMin = filterLandingMin.trim() === '' ? null : Number(filterLandingMin);
    const landingMax = filterLandingMax.trim() === '' ? null : Number(filterLandingMax);

    return sortedRows.filter((row) => {
      const departure = (row.departure_airport_code ?? '').toUpperCase();
      if (departureNeedle && !departure.includes(departureNeedle)) return false;

      const arrival = (row.arrival_airport_code ?? '').toUpperCase();
      if (arrivalNeedle && !arrival.includes(arrivalNeedle)) return false;

      const status = (row.status ?? '').trim().toUpperCase();
      if (statusNeedle && statusNeedle !== 'ALL' && status !== statusNeedle) return false;

      const submittedAtMs = toTimestampMs(displaySubmittedAt(row));
      if (timeFromMs != null && submittedAtMs < timeFromMs) return false;
      if (timeToMs != null && submittedAtMs > timeToMs) return false;

      const landing = row.landing_rate;
      if (landingMin != null && Number.isFinite(landingMin)) {
        if (landing == null || landing < landingMin) return false;
      }
      if (landingMax != null && Number.isFinite(landingMax)) {
        if (landing == null || landing > landingMax) return false;
      }

      return true;
    });
  }, [
    filterArrival,
    filterDeparture,
    filterLandingMax,
    filterLandingMin,
    filterStatus,
    filterTimeFrom,
    filterTimeTo,
    sortedRows,
  ]);
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const pagedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [currentPage, filteredRows, pageSize]);
  const detailRequestSequenceRef = useRef(0);
  const detailAbortControllersRef = useRef<AbortController[]>([]);

  const cancelInFlightDetailRequests = useCallback(() => {
    for (const controller of detailAbortControllersRef.current) {
      try {
        controller.abort();
      } catch {
        // Ignore cleanup failures.
      }
    }
    detailAbortControllersRef.current = [];
  }, []);

  const loadDetail = useCallback(
    async (row: PirepListRow) => {
      if (!token) return;

      detailRequestSequenceRef.current += 1;
      const requestId = detailRequestSequenceRef.current;
      cancelInFlightDetailRequests();

      setSelectedRow(row);
      setSummary(null);
      setTrackPoints(null);
      setEvents(null);
      setInfoState({ loading: true, error: '' });
      setTrackState({ loading: true, error: '' });
      setLogState({ loading: true, error: '' });

      const summaryController = new AbortController();
      const trackController = new AbortController();
      const logController = new AbortController();
      detailAbortControllersRef.current = [summaryController, trackController, logController];

      void (async () => {
        try {
          const response = await apiRequest<PirepSummaryResponse>(`/api/pireps/${row.id}/summary`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            signal: summaryController.signal,
          });

          if (detailRequestSequenceRef.current !== requestId) return;
          setSummary(response.data ?? null);
          setInfoState({ loading: false, error: '' });
        } catch (requestError) {
          if (detailRequestSequenceRef.current !== requestId) return;
          if (requestError instanceof Error && requestError.name === 'AbortError') return;
          setInfoState({
            loading: false,
            error: requestError instanceof Error ? requestError.message : copy.pireps.failedToLoadSummary,
          });
        }
      })();

      void (async () => {
        try {
          const response = await apiRequest<PirepTrackResponse>(`/api/pireps/${row.id}/track`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            signal: trackController.signal,
          });

          if (detailRequestSequenceRef.current !== requestId) return;
          setTrackPoints(Array.isArray(response.data?.position_reports) ? response.data.position_reports : []);
          setTrackState({ loading: false, error: '' });
        } catch (requestError) {
          if (detailRequestSequenceRef.current !== requestId) return;
          if (requestError instanceof Error && requestError.name === 'AbortError') return;
          setTrackState({
            loading: false,
            error: requestError instanceof Error ? requestError.message : copy.pireps.failedToLoadTrack,
          });
        }
      })();

      void (async () => {
        try {
          const response = await apiRequest<PirepLogResponse>(`/api/pireps/${row.id}/log`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            signal: logController.signal,
          });

          if (detailRequestSequenceRef.current !== requestId) return;
          setEvents(Array.isArray(response.data?.events) ? response.data.events : []);
          setLogState({ loading: false, error: '' });
        } catch (requestError) {
          if (detailRequestSequenceRef.current !== requestId) return;
          if (requestError instanceof Error && requestError.name === 'AbortError') return;
          setLogState({
            loading: false,
            error: requestError instanceof Error ? requestError.message : copy.pireps.failedToLoadLog,
          });
        }
      })();
    },
    [
      cancelInFlightDetailRequests,
      copy.pireps.failedToLoadLog,
      copy.pireps.failedToLoadSummary,
      copy.pireps.failedToLoadTrack,
      token,
    ],
  );

  useEffect(() => {
    if (!token || !selectedRow || summary?.ai_score_status !== 'pending') return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const response = await apiRequest<PirepSummaryResponse>(`/api/pireps/${selectedRow.id}/summary`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          });
          setSummary(response.data ?? null);
        } catch {
          // Keep the current pending state; the next poll or manual refresh can recover.
        }
      })();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [selectedRow, summary?.ai_score_status, token]);

  const fetchList = useCallback(
    async (showRefresh = false) => {
      if (!token) {
        setLoading(false);
        setRefreshing(false);
        setRows([]);
        setTotalRows(0);
        setSelectedRow(null);
        setError(copy.pireps.notLoggedIn);
        return;
      }

      if (showRefresh) setRefreshing(true);
      else setLoading(true);
      setError('');

      try {
        const limit = 100;
        let offset = 0;
        let expectedTotal: number | null = null;
        const allRows: PirepListRow[] = [];

        while (true) {
          const response = await apiRequest<PirepListResponse>(`/api/pireps?limit=${limit}&offset=${offset}`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          });

          const chunk = Array.isArray(response.data) ? response.data : [];
          allRows.push(...chunk);

          if (typeof response.total === 'number') {
            expectedTotal = Math.max(0, response.total);
          }

          if (chunk.length < limit) break;
          if (expectedTotal != null && allRows.length >= expectedTotal) break;
          offset += limit;
        }

        setRows(allRows);
        setTotalRows(allRows.length);

        let focusId: string | null = null;
        try {
          focusId = localStorage.getItem(PIREP_FOCUS_STORAGE_KEY);
        } catch {
          focusId = null;
        }

        if (focusId) {
          const hit = allRows.find((row) => String(row.id) === focusId || String(row.source_pirep_id) === focusId);
          if (hit) {
            void loadDetail(hit);
          }

          try {
            localStorage.removeItem(PIREP_FOCUS_STORAGE_KEY);
          } catch {
            // Ignore storage failures.
          }
        }
      } catch (requestError) {
        if (requestError instanceof ApiError) setError(requestError.message);
        else if (requestError instanceof Error) setError(requestError.message);
        else setError(copy.pireps.failedToLoadList);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [copy.pireps.failedToLoadList, copy.pireps.notLoggedIn, loadDetail, token],
  );

  useEffect(() => {
    void fetchList(false);
  }, [fetchList]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterArrival, filterDeparture, filterLandingMax, filterLandingMin, filterStatus, filterTimeFrom, filterTimeTo]);

  useEffect(() => {
    return () => {
      cancelInFlightDetailRequests();
    };
  }, [cancelInFlightDetailRequests]);

  return (
    <div className="codex-fade-in flex h-full min-h-0 flex-col bg-[var(--app-bg)] p-4 md:p-5">
      {selectedRow ? (
        <>
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  detailRequestSequenceRef.current += 1;
                  cancelInFlightDetailRequests();
                  setSelectedRow(null);
                  setSummary(null);
                  setTrackPoints(null);
                  setEvents(null);
                }}
              className={LIST_BUTTON_CLASS}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {copy.common.actions.back}
              </button>
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-[#888888]">{copy.pireps.detailEyebrow}</p>
                <p className="mt-1 font-mono text-[13px] text-[#FEFEFE]">{selectedRow.callsign || selectedRow.flight_number || '--'}</p>
              </div>
            </div>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-mono tracking-[0.08em] ${statusTone(
                summary?.status ?? selectedRow.status,
              )}`}
            >
              {formatStatusLabel(summary?.status ?? selectedRow.status, copy)}
            </span>
          </div>

          <ReadonlyFlightReport
            summary={summary}
            listRow={selectedRow}
            pilotName={pilot?.name || pilot?.username || '--'}
            trackPoints={trackPoints}
            events={events}
            infoState={infoState}
            trackState={trackState}
            logState={logState}
            useUtcTime={useUtcTime}
          />
        </>
      ) : (
        <>
          <div className="mb-2.5 flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] uppercase tracking-[0.22em] text-[#888888]">{copy.pireps.title}</p>
              <h1 className="mt-1 text-[18px] font-medium text-[#FEFEFE]">{copy.pireps.subtitle}</h1>
              <p className="mt-1 text-[11px] text-[#888888]">{copy.pireps.description}</p>
            </div>

            <button
              onClick={() => void fetchList(true)}
              disabled={refreshing || loading}
              className={LIST_BUTTON_CLASS}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {copy.pireps.refresh}
            </button>
          </div>

          <section className={LIST_PANEL_CLASS}>
            <div className="border-b border-[#2A2B2B] bg-[#161616] px-4 py-4">
              <div className="grid gap-2.5 md:grid-cols-12">
                <label className="flex flex-col gap-1 md:col-span-3">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#888888]">{copy.common.fields.departure}</span>
                  <input
                    value={filterDeparture}
                    onChange={(event) => setFilterDeparture(event.target.value.toUpperCase())}
                    placeholder={copy.common.fields.airportCode}
                    className={`${LIST_INPUT_CLASS} font-mono`}
                  />
                </label>

                <label className="flex flex-col gap-1 md:col-span-3">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#888888]">{copy.common.fields.arrival}</span>
                  <input
                    value={filterArrival}
                    onChange={(event) => setFilterArrival(event.target.value.toUpperCase())}
                    placeholder={copy.common.fields.airportCode}
                    className={`${LIST_INPUT_CLASS} font-mono`}
                  />
                </label>

                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#888888]">{copy.pireps.status}</span>
                  <select
                    value={filterStatus}
                    onChange={(event) => setFilterStatus(event.target.value)}
                    className={LIST_INPUT_CLASS}
                  >
                    <option value="ALL">{copy.pireps.all}</option>
                    {statusOptions.map((status) => (
                      <option key={status} value={status}>
                        {formatStatusLabel(status, copy)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 md:col-span-4">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#888888]">{copy.pireps.landingRateFpm}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      value={filterLandingMin}
                      onChange={(event) => setFilterLandingMin(event.target.value)}
                      placeholder={copy.common.minimum}
                      className={`${LIST_INPUT_CLASS} min-w-0 flex-1 font-mono`}
                    />
                    <input
                      type="number"
                      value={filterLandingMax}
                      onChange={(event) => setFilterLandingMax(event.target.value)}
                      placeholder={copy.common.maximum}
                      className={`${LIST_INPUT_CLASS} min-w-0 flex-1 font-mono`}
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1 md:col-span-9">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#888888]">{copy.pireps.timeRange}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="datetime-local"
                      value={filterTimeFrom}
                      max={filterTimeTo || undefined}
                      onChange={(event) => setFilterTimeFrom(event.target.value)}
                      className={`${LIST_INPUT_CLASS} min-w-0 flex-1`}
                    />
                    <span className="font-mono text-[11px] text-[#888888]">{copy.pireps.to}</span>
                    <input
                      type="datetime-local"
                      value={filterTimeTo}
                      min={filterTimeFrom || undefined}
                      onChange={(event) => setFilterTimeTo(event.target.value)}
                      className={`${LIST_INPUT_CLASS} min-w-0 flex-1`}
                    />
                  </div>
                </label>

                <div className="flex items-end gap-1.5 md:col-span-3">
                  <button
                    onClick={() => {
                      setFilterDeparture('');
                      setFilterArrival('');
                      setFilterStatus('ALL');
                      setFilterTimeFrom('');
                      setFilterTimeTo('');
                      setFilterLandingMin('');
                      setFilterLandingMax('');
                    }}
                    className={`${LIST_BUTTON_CLASS} h-9 px-3`}
                  >
                    {copy.common.actions.reset}
                  </button>
                  <div className="rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2.5 py-2 font-mono text-[10px] text-[#888888]">
                    {filteredRows.length} / {rows.length}
                  </div>
                </div>
              </div>
            </div>

            {loading ? (
              <PirepListSkeleton />
            ) : error ? (
              <div className="flex h-full items-center justify-center px-4 py-10 text-[12px] text-rose-200/85">{error}</div>
            ) : rows.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4 py-10 text-[12px] text-[#888888]">{copy.pireps.noPireps}</div>
            ) : filteredRows.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4 py-10 text-[12px] text-[#888888]">{copy.pireps.noMatchingResults}</div>
            ) : (
              <div>
                <table className="w-full border-collapse text-left">
                  <thead className="border-b border-[#2A2B2B] bg-[#0A0A0A] text-[10px] uppercase tracking-[0.12em] text-[#888888]">
                    <tr>
                      <th className="px-4 py-2 font-medium">{copy.pireps.callsign}</th>
                      <th className="px-4 py-2 font-medium">{copy.pireps.sourceColumn}</th>
                      <th className="px-4 py-2 font-medium">{copy.common.fields.departure}</th>
                      <th className="px-4 py-2 font-medium">{copy.common.fields.arrival}</th>
                      <th className="px-4 py-2 font-medium">{copy.common.fields.aircraft}</th>
                      <th className="px-4 py-2 font-medium">{copy.common.fields.time}</th>
                      <th className="px-4 py-2 font-medium">{copy.common.fields.landing}</th>
                      <th className="px-4 py-2 font-medium">{copy.common.fields.score}</th>
                    </tr>
                  </thead>
                  <tbody className="text-[12px] text-[#FEFEFE]/85">
                    {pagedRows.map((row) => {
                      const rowScore = deriveFlightScore(row);
                      return (
                        <tr
                          key={row.id}
                          onClick={() => void loadDetail(row)}
                          className="cursor-pointer border-t border-[#2A2B2B] transition-colors duration-150 ease-out hover:bg-[#1C1C1C]"
                        >
                          <td className="px-4 py-2 font-mono text-[#FEFEFE]">{row.callsign || row.flight_number || '--'}</td>
                          <td className="px-4 py-2">
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-mono tracking-[0.08em] ${sourceTone(row)}`}>
                              {sourceLabel(row)}
                            </span>
                          </td>
                          <td className="px-4 py-2 font-mono">{row.departure_airport_code || '--'}</td>
                          <td className="px-4 py-2 font-mono">{row.arrival_airport_code || '--'}</td>
                          <td className="px-4 py-2 font-mono text-[#FEFEFE]/75">{displayAircraft(row)}</td>
                          <td className="px-4 py-2 font-mono text-[#888888]">{formatDateTime(displaySubmittedAt(row), useUtcTime, locale)} {useUtcTime ? 'UTC' : 'LT'}</td>
                          <td className="px-4 py-2 font-mono text-[#888888]">
                            {row.landing_rate == null ? '--' : `${Math.round(row.landing_rate)} fpm`}
                          </td>
                          <td className="px-4 py-2">
                            <span className={`inline-flex min-w-[54px] items-center justify-center rounded-[6px] border px-2 py-0.5 text-[10px] font-mono tracking-[0.08em] ${listScoreTone(rowScore)}`}>
                              {listScoreLabel(rowScore, copy)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="mt-2 flex items-center justify-between rounded-[6px] border border-[#2A2B2B] bg-[#161616] px-3 py-2 text-[11px] text-[#888888]">
            <span className="font-mono">
              {formatCopy(copy.pireps.pageSummary, { page: `${currentPage} / ${totalPages}`, total: totalRows, shown: filteredRows.length, pageSize })}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                disabled={loading || refreshing || currentPage <= 1}
                className={LIST_BUTTON_CLASS}
              >
                {copy.pireps.previousPage}
              </button>
              <button
                onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                disabled={loading || refreshing || currentPage >= totalPages}
                className={LIST_BUTTON_CLASS}
              >
                {copy.pireps.nextPage}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
