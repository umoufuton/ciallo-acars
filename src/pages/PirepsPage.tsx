import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import 'leaflet/dist/leaflet.css';
import { ApiError, apiRequest } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import type { FlightEvent, PositionReport } from '@/stores/flight';

const PIREP_FOCUS_STORAGE_KEY = 'ciallo_pirep_focus_id';

type LeafletModule = typeof import('leaflet');

type DetailSectionState = {
  loading: boolean;
  error: string;
};

type PirepListRow = {
  id: number;
  source_pirep_id: number | null;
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
};

type PirepSummary = {
  id: number;
  source_pirep_id: number | null;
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
};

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

function formatDateTime(input: string | null | undefined, useUtc: boolean): string {
  if (!input) return '--';
  const date = parseTimestamp(input);
  if (!date || Number.isNaN(date.getTime())) return input;
  return date.toLocaleString('zh-CN', {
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

function formatHoverTime(input: string, useUtc: boolean): string {
  if (!input) return '--';
  const date = parseTimestamp(input);
  if (!date || Number.isNaN(date.getTime())) return input;
  return date.toLocaleString('zh-CN', {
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

function formatStatusLabel(status: string | null | undefined): string {
  const normalized = (status ?? 'unknown').trim().toUpperCase();
  if (normalized === 'ACCEPTED') return 'Accept';
  if (normalized === 'REJECTED') return 'Reject';
  if (!normalized) return 'Unknown';
  return normalized.charAt(0) + normalized.slice(1).toLowerCase();
}

function statusTone(status: string | null | undefined): string {
  const normalized = (status ?? '').toUpperCase();
  if (normalized.includes('ACCEPTED') || normalized.includes('APPROVED')) {
    return 'border-emerald-300/10 bg-emerald-300/8 text-emerald-200/85';
  }
  if (normalized.includes('REJECTED') || normalized.includes('FAILED')) {
    return 'border-rose-300/10 bg-rose-300/8 text-rose-200/85';
  }
  return 'border-white/[0.08] bg-white/[0.03] text-[#aeb6c2]';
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
  return row.source_created_at || row.created_at;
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
          <div><span style="opacity:.72">Lat/Lon</span> <b>${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)}</b></div>
          <div><span style="opacity:.72">Time</span> <b>${formatHoverTime(point.timestamp, useUtcTime)} ${useUtcTime ? 'UTC' : 'LT'}</b></div>
          <div><span style="opacity:.72">Altitude</span> <b>${Math.round(point.altitude)} ft</b></div>
          <div><span style="opacity:.72">Ground Speed</span> <b>${Math.round(point.groundSpeed)} kt</b></div>
          <div><span style="opacity:.72">Heading</span> <b>${Math.round(point.heading)} deg</b></div>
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
  }, [mapReadyTick, trackPoints, useUtcTime]);

  return (
    <section className="relative h-[56%] min-h-[320px] overflow-hidden rounded-[10px] bg-[#141414] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 z-[1200] rounded-[8px] bg-black/45 px-2 py-1 font-mono text-[10px] text-[#c9d0db] backdrop-blur-sm">
        TRACK {trackPoints.length} PTS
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
  const normalizedTrack = useMemo(() => normalizeTrackPoints(trackPoints ?? []), [trackPoints]);
  const chartData = useMemo(
    () =>
      normalizedTrack.map((point, index) => ({
        index,
        time: (parseTimestamp(point.timestamp) ?? new Date(point.timestamp)).toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: useUtcTime ? 'UTC' : undefined,
        }),
        altitude: Math.max(0, Math.round(point.altitude)),
        groundSpeed: Math.max(0, Math.round(point.groundSpeed)),
      })),
    [normalizedTrack, useUtcTime],
  );
  const sortedEvents = useMemo(
    () =>
      [...(events ?? [])].sort(
        (left, right) => toTimestampMs(left.timestamp) - toTimestampMs(right.timestamp),
      ),
    [events],
  );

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
  };

  const totalSeconds = diffSeconds(effectiveSummary.departure_time, effectiveSummary.on_blocks_time);
  const blockSeconds = diffSeconds(effectiveSummary.off_blocks_time, effectiveSummary.on_blocks_time);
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
          <section className="relative h-[56%] min-h-[320px] overflow-hidden rounded-[10px] bg-[#141414] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
            <div className="flex h-full items-center justify-center text-[12px] text-[#8b93a1]">Loading track...</div>
          </section>
        ) : trackState.error ? (
          <section className="relative h-[56%] min-h-[320px] overflow-hidden rounded-[10px] bg-[#141414] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
            <div className="flex h-full items-center justify-center px-4 text-center text-[12px] text-rose-200/85">
              {trackState.error}
            </div>
          </section>
        ) : (
          <TrackMap points={trackPoints ?? []} useUtcTime={useUtcTime} />
        )}

        <section className="h-[44%] min-h-[250px] rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="mb-2">
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Flight Profile</div>
            <div className="text-[11px] text-[#a7afbc]">Altitude and ground speed</div>
          </div>
          <div className="h-[calc(100%-26px)]">
            {trackState.loading ? (
              <div className="flex h-full items-center justify-center text-[12px] text-[#8b93a1]">
                Loading profile...
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{ fill: '#7c8492', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                    minTickGap={24}
                  />
                  <YAxis
                    yAxisId="left"
                    tick={{ fill: '#7c8492', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                    width={42}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={{ fill: '#7c8492', fontSize: 10 }}
                    tickLine={false}
                    axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                    width={42}
                  />
                  <Tooltip />
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="altitude"
                    stroke="rgba(96,165,250,0.95)"
                    strokeWidth={1.8}
                    dot={false}
                    name="Altitude(ft)"
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="groundSpeed"
                    stroke="rgba(248,113,113,0.92)"
                    strokeWidth={1.6}
                    dot={false}
                    name="GS(kts)"
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      </div>

      <div className="flex min-h-0 flex-col gap-3">
        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Information</div>
          {infoState.error ? (
            <div className="mt-2 rounded-[8px] bg-rose-300/8 px-2 py-2 text-[10px] text-rose-200/85">
              {infoState.error}
            </div>
          ) : null}
          <div className="mt-2 grid gap-1 text-[11px] text-[#a7afbc]">
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Pilot</span>
              <span className="font-mono text-[#e5e7eb]">{pilotName || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Callsign</span>
              <span className="font-mono text-[#e5e7eb]">{effectiveSummary.callsign || effectiveSummary.flight_number || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Flight</span>
              <span className="font-mono text-[#e5e7eb]">{effectiveSummary.flight_number || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Route</span>
              <span className="font-mono text-[#e5e7eb]">{summarizeRoute(effectiveSummary)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Aircraft</span>
              <span className="font-mono text-[#e5e7eb]">{aircraftDisplay}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Network</span>
              <span className="font-mono text-[#e5e7eb]">{effectiveSummary.network || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Submitted</span>
              <span className="font-mono text-[#e5e7eb]">
                {formatDateTime(effectiveSummary.source_created_at || effectiveSummary.created_at, useUtcTime)} {useUtcTime ? 'UTC' : 'LT'}
              </span>
            </div>
          </div>
        </section>

        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Metrics</div>
          <div className="mt-2 grid gap-2 text-[11px] text-[#a7afbc]">
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Flight Time</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">{formatDuration(totalSeconds ?? effectiveSummary.flight_length)}</div>
            </div>
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Block Time</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">{formatDuration(blockSeconds ?? effectiveSummary.block_length)}</div>
            </div>
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Distance</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">
                {effectiveSummary.flight_distance == null ? '--' : `${Math.round(effectiveSummary.flight_distance)} nm`}
              </div>
            </div>
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Landing</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">
                {effectiveSummary.landing_rate == null ? '--' : `${Math.round(effectiveSummary.landing_rate)} fpm`}
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Route</div>
          <div className="mt-2 grid gap-1 text-[11px] text-[#a7afbc]">
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Departure</span>
              <span className="text-right text-[#e5e7eb]">{departureAirportName ? `${departureAirportName} (${departureIcao})` : departureIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Arrival</span>
              <span className="text-right text-[#e5e7eb]">{arrivalAirportName ? `${arrivalAirportName} (${arrivalIcao})` : arrivalIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Callsign</span>
              <span className="font-mono text-[#e5e7eb]">{effectiveSummary.callsign || effectiveSummary.flight_number || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Flight Number</span>
              <span className="font-mono text-[#e5e7eb]">{effectiveSummary.flight_number || '--'}</span>
            </div>
          </div>
          <div className="mt-2 rounded-[8px] border border-white/[0.07] bg-[#121212] px-2 py-1.5 text-[10px] leading-4 text-[#c1c7d2]">
            {routeText}
          </div>
        </section>

        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="flex items-center justify-between">
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Log</div>
            <div className="font-mono text-[10px] text-[#7b8390]">{sortedEvents.length} entries</div>
          </div>
          {logState.loading ? (
            <div className="mt-2 rounded-[8px] bg-[#121212] px-2 py-2 text-[10px] text-[#8e96a3]">Loading log...</div>
          ) : logState.error ? (
            <div className="mt-2 rounded-[8px] bg-[#121212] px-2 py-2 text-[10px] text-rose-200/85">{logState.error}</div>
          ) : sortedEvents.length === 0 ? (
            <div className="mt-2 rounded-[8px] bg-[#121212] px-2 py-2 text-[10px] text-[#8e96a3]">No log entries</div>
          ) : (
            <div className="mt-2 max-h-[220px] overflow-y-auto rounded-[8px] border border-white/[0.07] bg-[#121212] px-2 py-1.5">
              {sortedEvents.map((event, index) => (
                <div key={`${event.timestamp}-${event.kind}-${index}`} className="relative pl-4">
                  <div className="absolute bottom-0 left-[4px] top-0 w-px bg-white/[0.09]" />
                  <span className="absolute left-0 top-[8px] h-2 w-2 rounded-full border border-sky-300/25 bg-sky-300/55" />
                  <div className={`pb-2 ${index < sortedEvents.length - 1 ? 'mb-1' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-[#9ba3b0]">{event.kind}</span>
                      <span className="font-mono text-[10px] text-[#6f7784]">{formatDateTime(event.timestamp, useUtcTime)} {useUtcTime ? 'UTC' : 'LT'}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] leading-4 text-[#d1d7e2]">{event.description}</div>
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

export function PirepsPage() {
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
            error: requestError instanceof Error ? requestError.message : 'Failed to load summary',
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
            error: requestError instanceof Error ? requestError.message : 'Failed to load track',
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
            error: requestError instanceof Error ? requestError.message : 'Failed to load log',
          });
        }
      })();
    },
    [cancelInFlightDetailRequests, token],
  );

  const fetchList = useCallback(
    async (showRefresh = false) => {
      if (!token) {
        setLoading(false);
        setRefreshing(false);
        setRows([]);
        setTotalRows(0);
        setSelectedRow(null);
        setError('Not logged in');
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
        else setError('Failed to load PIREP list');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [loadDetail, token],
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
                className="inline-flex items-center gap-1 rounded-[8px] border border-white/[0.08] bg-white/[0.02] px-2 py-1 text-[11px] text-[#c6ceda] hover:bg-white/[0.05]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">PIREP DETAIL</p>
                <p className="mt-1 text-[13px] text-[#e5e7eb]">{selectedRow.callsign || selectedRow.flight_number || '--'}</p>
              </div>
            </div>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-mono tracking-[0.08em] ${statusTone(
                summary?.status ?? selectedRow.status,
              )}`}
            >
              {formatStatusLabel(summary?.status ?? selectedRow.status)}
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
              <p className="text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">PIREPS</p>
              <h1 className="mt-1 text-[18px] font-medium text-[#e5e7eb]">Flight Reports</h1>
              <p className="mt-1 text-[11px] text-[#8b93a1]">View historical flights</p>
            </div>

            <button
              onClick={() => void fetchList(true)}
              disabled={refreshing || loading}
              className="inline-flex items-center gap-1 rounded-[8px] border border-white/[0.08] bg-white/[0.02] px-2 py-1 text-[11px] text-[#c6ceda] hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <section className="overflow-hidden rounded-[10px] bg-[#161616] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
            <div className="border-b border-white/[0.05] bg-[#171717] px-3 py-3">
              <div className="grid gap-2.5 md:grid-cols-12">
                <label className="flex flex-col gap-1 md:col-span-3">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#6b7280]">Departure</span>
                  <input
                    value={filterDeparture}
                    onChange={(event) => setFilterDeparture(event.target.value.toUpperCase())}
                    placeholder="ICAO"
                    className="h-9 rounded-[8px] border border-white/[0.08] bg-[#141414] px-2.5 font-mono text-[11px] text-[#d5dbe5] outline-none focus:border-white/[0.18]"
                  />
                </label>

                <label className="flex flex-col gap-1 md:col-span-3">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#6b7280]">Arrival</span>
                  <input
                    value={filterArrival}
                    onChange={(event) => setFilterArrival(event.target.value.toUpperCase())}
                    placeholder="ICAO"
                    className="h-9 rounded-[8px] border border-white/[0.08] bg-[#141414] px-2.5 font-mono text-[11px] text-[#d5dbe5] outline-none focus:border-white/[0.18]"
                  />
                </label>

                <label className="flex flex-col gap-1 md:col-span-2">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#6b7280]">Status</span>
                  <select
                    value={filterStatus}
                    onChange={(event) => setFilterStatus(event.target.value)}
                    className="h-9 rounded-[8px] border border-white/[0.08] bg-[#141414] px-2.5 text-[11px] text-[#d5dbe5] outline-none focus:border-white/[0.18]"
                  >
                    <option value="ALL">All</option>
                    {statusOptions.map((status) => (
                      <option key={status} value={status}>
                        {formatStatusLabel(status)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 md:col-span-4">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#6b7280]">Landing Rate (fpm)</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      value={filterLandingMin}
                      onChange={(event) => setFilterLandingMin(event.target.value)}
                      placeholder="min"
                      className="h-9 min-w-0 flex-1 rounded-[8px] border border-white/[0.08] bg-[#141414] px-2.5 font-mono text-[11px] text-[#d5dbe5] outline-none focus:border-white/[0.18]"
                    />
                    <input
                      type="number"
                      value={filterLandingMax}
                      onChange={(event) => setFilterLandingMax(event.target.value)}
                      placeholder="max"
                      className="h-9 min-w-0 flex-1 rounded-[8px] border border-white/[0.08] bg-[#141414] px-2.5 font-mono text-[11px] text-[#d5dbe5] outline-none focus:border-white/[0.18]"
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1 md:col-span-9">
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[#6b7280]">Time Range</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="datetime-local"
                      value={filterTimeFrom}
                      max={filterTimeTo || undefined}
                      onChange={(event) => setFilterTimeFrom(event.target.value)}
                      className="h-9 min-w-0 flex-1 rounded-[8px] border border-white/[0.08] bg-[#141414] px-2.5 text-[11px] text-[#d5dbe5] outline-none focus:border-white/[0.18]"
                    />
                    <span className="text-[11px] text-[#6b7280]">to</span>
                    <input
                      type="datetime-local"
                      value={filterTimeTo}
                      min={filterTimeFrom || undefined}
                      onChange={(event) => setFilterTimeTo(event.target.value)}
                      className="h-9 min-w-0 flex-1 rounded-[8px] border border-white/[0.08] bg-[#141414] px-2.5 text-[11px] text-[#d5dbe5] outline-none focus:border-white/[0.18]"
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
                    className="h-9 rounded-[8px] border border-white/[0.1] bg-white/[0.02] px-3 text-[11px] text-[#c6ceda] hover:bg-white/[0.05]"
                  >
                    Reset
                  </button>
                  <div className="rounded-[8px] border border-white/[0.06] bg-[#141414] px-2.5 py-2 text-[10px] text-[#93a0b2]">
                    {filteredRows.length} / {rows.length}
                  </div>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="flex h-full items-center justify-center px-4 py-10">
                <div className="codex-waiting-text text-[12px]">正在加载飞行报告...</div>
              </div>
            ) : error ? (
              <div className="flex h-full items-center justify-center px-4 py-10 text-[12px] text-rose-200/85">{error}</div>
            ) : rows.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4 py-10 text-[12px] text-[#8b93a1]">No PIREPs</div>
            ) : filteredRows.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4 py-10 text-[12px] text-[#8b93a1]">No matching results</div>
            ) : (
              <div>
                <table className="w-full border-collapse text-left">
                  <thead className="bg-[#1a1a1a] text-[11px] uppercase tracking-[0.08em] text-[#8b93a1]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Callsign</th>
                      <th className="px-3 py-2 font-medium">Departure</th>
                      <th className="px-3 py-2 font-medium">Arrival</th>
                      <th className="px-3 py-2 font-medium">Aircraft</th>
                      <th className="px-3 py-2 font-medium">Time</th>
                      <th className="px-3 py-2 font-medium">Landing</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="text-[12px] text-[#d5dbe5]">
                    {pagedRows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => void loadDetail(row)}
                        className="cursor-pointer border-t border-white/[0.05] hover:bg-white/[0.03]"
                      >
                        <td className="px-3 py-2 font-mono">{row.callsign || row.flight_number || '--'}</td>
                        <td className="px-3 py-2 font-mono">{row.departure_airport_code || '--'}</td>
                        <td className="px-3 py-2 font-mono">{row.arrival_airport_code || '--'}</td>
                        <td className="px-3 py-2 font-mono">{displayAircraft(row)}</td>
                        <td className="px-3 py-2 font-mono text-[#aab3c0]">{formatDateTime(displaySubmittedAt(row), useUtcTime)} {useUtcTime ? 'UTC' : 'LT'}</td>
                        <td className="px-3 py-2 font-mono text-[#aab3c0]">
                          {row.landing_rate == null ? '--' : `${Math.round(row.landing_rate)} fpm`}
                        </td>
                        <td className="px-3 py-2">
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-mono tracking-[0.08em] ${statusTone(row.status)}`}>
                            {formatStatusLabel(row.status)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="mt-2 flex items-center justify-between rounded-[8px] border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] text-[#aab3c0]">
            <span>
              Page {currentPage} / {totalPages} | {totalRows} total | {filteredRows.length} shown | {pageSize}/page
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                disabled={loading || refreshing || currentPage <= 1}
                className="rounded-[6px] border border-white/[0.12] px-2 py-1 text-[#d2d8e2] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Prev
              </button>
              <button
                onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
                disabled={loading || refreshing || currentPage >= totalPages}
                className="rounded-[6px] border border-white/[0.12] px-2 py-1 text-[#d2d8e2] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
