import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Radio, SquareTerminal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { apiRequest, ApiError } from '@/lib/api';
import { useDispatchStore, type DispatchedFlight } from '@/stores/dispatch';
import { useFlightStore, type FlightEvent, type FlightData, type PositionReport } from '@/stores/flight';
import { useSimConnectStore } from '@/stores/simconnect';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import { useNavigate } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import 'leaflet/dist/leaflet.css';
import type { PublicPilot } from '@/types/auth';

const PIREP_FOCUS_STORAGE_KEY = 'ciallo_pirep_focus_id';

const PHASE_LABELS: Record<string, string> = {
  Preflight: '飞行前',
  PushingBack: '推出',
  TaxiingOut: '滑出',
  TakingOff: '起飞',
  Climbing: '爬升',
  Cruising: '巡航',
  Descending: '下降',
  Approaching: '进近',
  TaxiingIn: '滑入',
  Arriving: '到达',
};

function phaseTone(phase: string) {
  switch (phase) {
    case 'Cruising':
      return 'border-emerald-300/10 bg-emerald-300/8 text-emerald-200/85';
    case 'Descending':
    case 'Approaching':
      return 'border-amber-200/10 bg-amber-200/8 text-amber-100/80';
    case 'TakingOff':
    case 'Climbing':
      return 'border-sky-200/10 bg-sky-200/8 text-sky-100/80';
    case 'Arriving':
      return 'border-white/[0.05] bg-white/[0.05] text-[#d9dde4]';
    default:
      return 'border-white/[0.05] bg-white/[0.03] text-[#aab2be]';
  }
}

function eventTone(kind: string) {
  if (kind === 'METADATA') return { dot: 'bg-violet-300', label: 'Metadata' };
  if (kind === 'PHASE_CHANGE') return { dot: 'bg-sky-400', label: '阶段切换' };
  if (kind === 'LIFTOFF') return { dot: 'bg-cyan-300', label: '离地' };
  if (kind === 'BOUNCE') return { dot: 'bg-amber-300', label: '弹跳' };
  if (kind === 'TOUCHDOWN') return { dot: 'bg-emerald-400', label: '接地' };
  if (kind === 'LANDED') return { dot: 'bg-emerald-500', label: '落地' };
  if (kind === 'FINAL_APPROACH') return { dot: 'bg-amber-300', label: '进近' };
  if (kind === 'ENGINE_START') return { dot: 'bg-lime-400', label: '引擎启动' };
  if (kind === 'ENGINE_SHUTDOWN') return { dot: 'bg-neutral-400', label: '引擎关闭' };
  if (kind === 'GEAR_DOWN') return { dot: 'bg-sky-300', label: '起落架放下' };
  if (kind === 'GEAR_UP') return { dot: 'bg-sky-300', label: '起落架收起' };
  if (kind === 'FLAPS_CHANGED') return { dot: 'bg-cyan-300', label: '襟翼变化' };
  if (kind === 'LANDING_LIGHTS_ON') return { dot: 'bg-yellow-300', label: '着陆灯开' };
  if (kind === 'LANDING_LIGHTS_OFF') return { dot: 'bg-neutral-300', label: '着陆灯关' };
  if (kind === 'STROBE_ON') return { dot: 'bg-yellow-200', label: '频闪灯开' };
  if (kind === 'STROBE_OFF') return { dot: 'bg-neutral-300', label: '频闪灯关' };
  if (kind === 'PAUSE') return { dot: 'bg-neutral-400', label: '暂停' };
  if (kind === 'UNPAUSE') return { dot: 'bg-neutral-400', label: '继续' };
  if (kind === 'SLEW_MODE') return { dot: 'bg-orange-400', label: 'Slew' };
  if (kind === 'MID_AIR_REFUELING') return { dot: 'bg-fuchsia-400', label: '空中加油' };
  if (kind === 'CRASH') return { dot: 'bg-rose-500', label: '异常' };
  return { dot: 'bg-white/30', label: kind };
}

function formatTime(iso: string, useUtc: boolean) {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: useUtc ? 'UTC' : undefined,
    });
  } catch {
    return iso;
  }
}

function formatFlightLevel(altitude?: number) {
  if (altitude == null || altitude <= 0) return 'FL---';
  return `FL${String(Math.round(altitude / 100)).padStart(3, '0')}`;
}

function formatHeading(heading?: number) {
  if (heading == null) return '---°';
  return `${String(Math.round(heading)).padStart(3, '0')}°`;
}

function eventKey(event: FlightEvent) {
  return `${event.timestamp}-${event.kind}-${event.description}`;
}

function EmptyState() {
  return (
    <div className="flex h-full items-center justify-center rounded-[10px] bg-[#161616] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="text-center">
        <pre className="font-mono text-[13px] leading-5 text-[#6e6e6e]">{`  ( -_-)
 /(     )\\
  _| |_`}</pre>
        <p className="mt-4 text-[13px] text-[#e5e7eb]">还没有进入 ACARS 会话</p>
        <p className="mt-2 text-[12px] text-[#8b93a1]">先回到主页完成签派，并通过“立即执飞”进入标准 ACARS 工作区。</p>
      </div>
    </div>
  );
}

function WaitingState() {
  return (
    <div className="flex h-full items-center justify-center rounded-[10px] bg-[#161616] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="text-center">
        <pre className="font-mono text-[13px] leading-5 text-[#6e6e6e]">{` [..]
 /||\\
  /\\`}</pre>
        <p className="mt-4 text-[13px] text-[#e5e7eb]">等待游戏开始传递飞行数据</p>
        <p className="mt-2 text-[12px] text-[#8b93a1]">ACARS 已进入工作态，正在等待 SimConnect 推送实时飞机状态与飞行事件。</p>
      </div>
    </div>
  );
}

function TypingLine({ text, animate }: { text: string; animate: boolean }) {
  const [visibleText, setVisibleText] = useState(animate ? '' : text);

  useEffect(() => {
    if (!animate) {
      setVisibleText(text);
      return;
    }

    setVisibleText('');
    let index = 0;
    const timer = window.setInterval(() => {
      index += 1;
      setVisibleText(text.slice(0, index));
      if (index >= text.length) window.clearInterval(timer);
    }, 16);

    return () => window.clearInterval(timer);
  }, [animate, text]);

  return (
    <span>
      {visibleText}
      {animate && visibleText.length < text.length ? <span className="ml-0.5 text-white/45">|</span> : null}
    </span>
  );
}

function EventRow({ event, animate, useUtcTime }: { event: FlightEvent; animate: boolean; useUtcTime: boolean }) {
  const tone = eventTone(event.kind);

  return (
    <div className="group relative pl-4">
      <div className="absolute bottom-0 left-[4px] top-0 w-px bg-white/[0.06]" />
      <div className={cn('absolute left-[0px] top-[8px] h-2 w-2 rounded-full ring-2 ring-[#151515]', tone.dot)} />

      <div className="border-b border-white/[0.04] py-1.5">
        <div className="flex items-center gap-2 text-[10px] leading-4">
          <span className="font-mono text-[#8f98a6]">
            {formatTime(event.timestamp, useUtcTime)} {useUtcTime ? 'UTC' : 'LT'}
          </span>
          <span className="font-mono uppercase tracking-[0.08em] text-[#b8c0cc]">{tone.label}</span>
        </div>
        <div className="mt-0.5 font-mono text-[11px] leading-4 text-[#d6dce7]">
          <TypingLine text={event.description} animate={animate} />
        </div>
      </div>
    </div>
  );
}

function TerminalPanel({
  events,
  animatedKey,
  useUtcTime,
  onToggleUtcTime,
}: {
  events: FlightEvent[];
  animatedKey: string | null;
  useUtcTime: boolean;
  onToggleUtcTime: () => void;
}) {
  const logRef = useRef<HTMLDivElement | null>(null);
  const reversedEvents = useMemo(() => [...events].reverse(), [events]);
  const summaryVisible = false;
  const autoUploadCancelled = false;
  const uploadingPirep = false;
  const autoUploadCountdown = 0;
  const setAutoUploadCancelled = (_value: boolean) => {};

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = 0;
  }, [reversedEvents]);

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] bg-[#161616] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div className="flex items-center justify-between px-4 py-3 shadow-[inset_0_-1px_0_rgba(255,255,255,0.04)]">
        <div className="flex items-center gap-2">
          <SquareTerminal className="h-3.5 w-3.5 text-[#888888]" />
          <div>
            <div className="text-[12px] font-medium text-[#e5e7eb]">Flight Event Stream</div>
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Newest first</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onToggleUtcTime}
            className="rounded-[7px] border border-white/[0.08] bg-white/[0.02] px-2 py-0.5 font-mono text-[10px] text-[#aeb6c2] hover:bg-white/[0.05]"
          >
            {useUtcTime ? 'UTC' : 'LOCAL'}
          </button>
          <div className="font-mono text-[11px] text-[#666666]">{events.length} entries</div>
        </div>
      </div>

      {summaryVisible ? (
        <div className="mb-2.5 flex items-center justify-between rounded-[10px] border border-white/[0.08] bg-white/[0.02] px-3 py-2">
          <div
            className={cn(
              'text-[11px]',
              !autoUploadCancelled && !uploadingPirep && autoUploadCountdown >= 0
                ? 'codex-waiting-text'
                : 'text-[#aeb6c2]'
            )}
          >
            {autoUploadCancelled
              ? '已取消自动上传，当前报告仅本地保留。'
              : uploadingPirep
                ? '正在自动上传 PIREP...'
                : autoUploadCountdown >= 0
                  ? `将于 ${autoUploadCountdown}s 后自动上传 PIREP 并跳转到报告页。`
                  : '自动上传已触发，正在等待结果...'}
          </div>
          {!autoUploadCancelled && !uploadingPirep ? (
            <button
              onClick={() => setAutoUploadCancelled(true)}
              className="rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#c8cfd9] hover:bg-white/[0.06]"
            >
              暂不上传
            </button>
          ) : null}
        </div>
      ) : null}

      <div ref={logRef} className="min-h-0 flex-1 overflow-y-auto bg-[linear-gradient(180deg,#171717_0%,#141414_100%)] px-4 py-3">
        {events.length === 0 ? (
          <div className="flex h-full min-h-[360px] items-center justify-center rounded-[10px] bg-[#151515] text-center shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
            <div>
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.03] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
                <Radio className="h-4 w-4 text-[#666666]" />
              </div>
              <p className="mt-3 text-[12px] text-[#b6bdc8]">等待新的飞行事件</p>
              <p className="mt-1 text-[11px] text-[#6b7280]">游戏一旦开始传递事件，时间轴会从这里逐条写入。</p>
            </div>
          </div>
        ) : (
          <div>
            {reversedEvents.map((event) => {
              const key = eventKey(event);
              return <EventRow key={key} event={event} animate={animatedKey === key} useUtcTime={useUtcTime} />;
            })}
          </div>
        )}
      </div>
    </section>
  );
}

function DataPanel({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]', className)}>
      <div className="text-[9px] uppercase tracking-[0.24em] text-[#6b7280]">{title}</div>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function Metric({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-[8px] bg-[#1b1b1b] px-2.5 py-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
      <div className="text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{label}</div>
      <div className={cn('mt-1 text-[11px] font-medium text-[#e5e7eb]', mono && 'font-mono')}>{value}</div>
    </div>
  );
}

type LeafletModule = typeof import('leaflet');
type TrackPoint = {
  latitude: number;
  longitude: number;
  altitude: number;
  groundSpeed: number;
  heading: number;
  timestamp: string;
};

function toNumeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeTrackPoints(points: PositionReport[]): TrackPoint[] {
  const entries = points as unknown as Array<Record<string, unknown>>;
  const normalized: TrackPoint[] = [];

  for (const point of entries) {
    const latitude = toNumeric(point.latitude ?? point.lat);
    const longitude = toNumeric(point.longitude ?? point.lng ?? point.lon ?? point.long);
    if (latitude == null || longitude == null) continue;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    normalized.push({
      latitude,
      longitude,
      altitude: toNumeric(point.altitude ?? point.alt) ?? 0,
      groundSpeed: toNumeric(point.ground_speed ?? point.groundSpeed ?? point.gs) ?? 0,
      heading: toNumeric(point.heading ?? point.hdg) ?? 0,
      timestamp: typeof point.timestamp === 'string' ? point.timestamp : '',
    });
  }

  return normalized;
}

function formatHoverTime(input: string, useUtc: boolean) {
  if (!input) return '--';
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return input;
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

function altitudeColor(altitude: number, minAltitude: number, maxAltitude: number) {
  const range = Math.max(maxAltitude - minAltitude, 1);
  const ratio = Math.min(1, Math.max(0, (altitude - minAltitude) / range));
  const hue = 190 + ratio * 120;
  return `hsl(${hue}, 84%, 62%)`;
}

function TrackMap({ points, useUtcTime }: { points: PositionReport[]; useUtcTime: boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);
  const [mapReadyTick, setMapReadyTick] = useState(0);
  const trackPoints = useMemo(() => normalizeTrackPoints(points), [points]);
  const validPointCount = trackPoints.length;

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
        className: 'map-muted-tiles',
      }).addTo(map);

      layerGroupRef.current = L.layerGroup().addTo(map);
      map.setView([35.0, 105.0], 4);
      mapRef.current = map;
      setMapReadyTick((prev) => prev + 1);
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
    const container = containerRef.current;
    if (!map || !container || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false, animate: false });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layers = layerGroupRef.current;
    if (!L || !map || !layers) return;

    map.invalidateSize({ pan: false, animate: false });
    layers.clearLayers();

    const latLngs = trackPoints.map((point) => [point.latitude, point.longitude] as [number, number]);

    if (!latLngs.length) {
      map.setView([35.0, 105.0], 4);
      return;
    }

    const altitudes = trackPoints.map((point) => point.altitude);
    const minAltitude = Math.min(...altitudes);
    const maxAltitude = Math.max(...altitudes);

    if (latLngs.length > 1) {
      for (let index = 1; index < trackPoints.length; index += 1) {
        const prev = trackPoints[index - 1];
        const current = trackPoints[index];
        const segmentColor = altitudeColor((prev.altitude + current.altitude) / 2, minAltitude, maxAltitude);
        L.polyline(
          [
            [prev.latitude, prev.longitude],
            [current.latitude, current.longitude],
          ],
          {
            color: segmentColor,
            weight: 3.2,
            opacity: 0.92,
            lineJoin: 'round',
            lineCap: 'round',
          }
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
        `<div class="track-tooltip-grid">
          <div><span>经纬度</span><b>${point.latitude.toFixed(4)}, ${point.longitude.toFixed(4)}</b></div>
          <div><span>时间</span><b>${formatHoverTime(point.timestamp, useUtcTime)} ${useUtcTime ? 'UTC' : 'LT'}</b></div>
          <div><span>高度</span><b>${Math.round(point.altitude)} ft</b></div>
          <div><span>地速</span><b>${Math.round(point.groundSpeed)} kt</b></div>
          <div><span>航向</span><b>${Math.round(point.heading)}°</b></div>
        </div>`,
        {
          direction: 'top',
          offset: [0, -8],
          opacity: 1,
          sticky: true,
          className: 'track-glass-tooltip',
        }
      );
    }

    L.circleMarker(latLngs[0], {
      radius: 5,
      color: '#38bdf8',
      fillColor: '#38bdf8',
      fillOpacity: 0.95,
      weight: 1,
    }).addTo(layers);

    L.circleMarker(latLngs[latLngs.length - 1], {
      radius: 5,
      color: '#f472b6',
      fillColor: '#f472b6',
      fillOpacity: 0.95,
      weight: 1,
    }).addTo(layers);

    map.fitBounds(L.latLngBounds(latLngs), {
      padding: [26, 26],
      maxZoom: 9,
    });
  }, [trackPoints, mapReadyTick, useUtcTime]);

  return (
    <section className="relative h-[56%] min-h-[320px] overflow-hidden rounded-[10px] bg-[#141414] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
      <div ref={containerRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 z-[1200] rounded-[8px] bg-black/45 px-2 py-1 font-mono text-[10px] text-[#c9d0db] backdrop-blur-sm">
        TRACK {validPointCount}/{points.length} PTS
      </div>
      <div className="pointer-events-none absolute bottom-2 right-2 z-[1200] text-[10px] text-white/50">© CARTO · OpenStreetMap</div>
    </section>
  );
}

function parseDurationTextToSeconds(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? '0');
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function diffSeconds(start: string | null | undefined, end: string | null | undefined): number | null {
  if (!start || !end) return null;
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return Math.round((endMs - startMs) / 1000);
}

function eventTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? value : null;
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
    const payload = touchdown.payload as Record<string, unknown>;
    const value = toNumeric(payload.vertical_speed_fpm);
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
    .map((event) => {
      const payload = event.payload as Record<string, unknown>;
      return {
        time: formatVamsysTimestamp(event.timestamp),
        rate: payload.vertical_speed_fpm != null ? String(Math.round(Number(payload.vertical_speed_fpm))) : '',
        pitch: payload.pitch_degrees != null ? String(Math.round(Number(payload.pitch_degrees))) : '',
        speed: payload.ground_speed_kts != null ? String(Math.round(Number(payload.ground_speed_kts))) : '',
        gear: 'down',
      };
    })
    .filter((row): row is { time: string; rate: string; pitch: string; speed: string; gear: string } => Boolean(row.time));

  const landings = events
    .filter((event) => event.kind === 'LANDED')
    .map((event) => {
      const payload = event.payload as Record<string, unknown>;
      return {
        time: formatVamsysTimestamp(event.timestamp),
        fuel: payload.fuel_remaining_lbs != null ? String(Math.round(Number(payload.fuel_remaining_lbs))) : '',
        fuel_unit: 'lbs',
      };
    })
    .filter((row): row is { time: string; fuel: string; fuel_unit: string } => Boolean(row.time));

  const engines = events
    .filter((event) => event.kind === 'ENGINE_START' || event.kind === 'ENGINE_SHUTDOWN')
    .map((event) => {
      const payload = event.payload as Record<string, unknown>;
      return {
        time: formatVamsysTimestamp(event.timestamp),
        engine: payload.engine_index != null ? String(payload.engine_index) : '',
        status: event.kind === 'ENGINE_START' ? 'on' : 'off',
      };
    })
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
    .map((event) => {
      const payload = event.payload as Record<string, unknown>;
      return {
        time: formatVamsysTimestamp(event.timestamp),
        level: payload.flaps_index != null ? String(payload.flaps_index) : '',
      };
    })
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

  return {
    id: null,
    airline_id: pilot?.airline_id ?? null,
    pilot_id: pilot?.source_pilot_id ?? pilot?.id ?? null,
    user_id: pilot?.user_id ?? null,
    username: pilot?.username ?? null,
    booking_id: dispatch?.dispatchId ?? null,
    route_id: null,
    departure_airport_id: null,
    arrival_airport_id: null,
    aircraft_id: null,
    fleet_id: null,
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
    flight_distance: Number.isFinite(flightData.distance) ? Math.round(flightData.distance) : null,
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

function formatDuration(totalSeconds: number | null): string {
  if (totalSeconds == null || totalSeconds < 0) return '--:--:--';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function buildMockMetar(icao: string, variant: 'dep' | 'arr'): string {
  const upper = (icao || '----').toUpperCase();
  const samples =
    variant === 'dep'
      ? ['09006MPS 5000 BR BKN020 18/13 Q1011 NOSIG', '06004MPS 9999 FEW030 20/12 Q1009 NOSIG']
      : ['12008MPS 7000 SCT025 22/14 Q1007 TEMPO RA', '14010MPS 6000 SHRA BKN018 21/16 Q1005 NOSIG'];
  const picked = samples[(upper.charCodeAt(0) + upper.charCodeAt(1)) % samples.length];
  return `${upper} ${new Date().toISOString().slice(8, 10)}${new Date().toISOString().slice(11, 13)}00Z ${picked}`;
}

type AirportLookupApiResponse = {
  data?: {
    name?: string | null;
  } | null;
};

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

function FlightSummaryView({
  flightData,
  dispatchedFlight,
  pilotName,
  useUtcTime,
}: {
  flightData: FlightData;
  dispatchedFlight: ReturnType<typeof useDispatchStore.getState>['dispatchedFlight'];
  pilotName: string;
  useUtcTime: boolean;
}) {
  const trackPoints = flightData.position_reports ?? [];
  const airborneSeconds = computeAirborneSeconds(flightData.events ?? []);
  const blockSeconds = computeBlockSeconds(flightData.events ?? []);
  const scheduledSeconds = parseDurationTextToSeconds(dispatchedFlight?.estimatedTime);
  const totalSeconds =
    diffSeconds(flightData.scheduled_off, flightData.actual_in) ??
    blockSeconds ??
    diffSeconds(flightData.actual_off, flightData.actual_in) ??
    airborneSeconds;

  const departureIcao = (flightData.departure_icao || dispatchedFlight?.departureIcao || '----').toUpperCase();
  const arrivalIcao = (flightData.arrival_icao || dispatchedFlight?.arrivalIcao || '----').toUpperCase();
  const callsign = dispatchedFlight?.selectedFlight.callsign || flightData.flight_number || '--';
  const flightNumber = flightData.flight_number || dispatchedFlight?.selectedFlight.flightNumber || '--';
  const routeText = dispatchedFlight?.route || '--';
  const [departureAirportName, setDepartureAirportName] = useState<string | null>(null);
  const [arrivalAirportName, setArrivalAirportName] = useState<string | null>(null);
  const flightDate = new Date(flightData.actual_off ?? flightData.scheduled_off);
  const flightDateText = Number.isNaN(flightDate.getTime())
    ? '--'
    : flightDate.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });

  const chartData = useMemo(
    () =>
      trackPoints.map((point, index) => ({
        index,
        time: new Date(point.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        altitude: Math.max(0, Math.round(Number(point.altitude) || 0)),
        groundSpeed: Math.max(0, Math.round(Number(point.ground_speed) || 0)),
      })),
    [trackPoints]
  );
  const reportEvents = useMemo(
    () =>
      [...(flightData.events ?? [])].sort(
        (a, b) => (eventTime(a.timestamp) ?? 0) - (eventTime(b.timestamp) ?? 0)
      ),
    [flightData.events]
  );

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
    <div className="codex-pop-in grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-h-0 flex-col gap-3">
        <TrackMap points={trackPoints} useUtcTime={useUtcTime} />

        <section className="h-[44%] min-h-[250px] rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Flight Profile</div>
              <div className="text-[11px] text-[#a7afbc]">Altitude + Ground Speed</div>
            </div>
          </div>
          <div className="h-[calc(100%-26px)]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="time" tick={{ fill: '#7c8492', fontSize: 10 }} tickLine={false} axisLine={{ stroke: 'rgba(255,255,255,0.1)' }} minTickGap={24} />
                <YAxis yAxisId="left" tick={{ fill: '#7c8492', fontSize: 10 }} tickLine={false} axisLine={{ stroke: 'rgba(255,255,255,0.1)' }} width={42} />
                <YAxis yAxisId="right" orientation="right" tick={{ fill: '#7c8492', fontSize: 10 }} tickLine={false} axisLine={{ stroke: 'rgba(255,255,255,0.1)' }} width={42} />
                <Tooltip
                  contentStyle={{
                    background: 'rgba(12,12,12,0.92)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    borderRadius: '8px',
                    color: '#e5e7eb',
                    fontSize: '11px',
                  }}
                />
                <Line yAxisId="left" type="monotone" dataKey="altitude" stroke="rgba(96,165,250,0.95)" strokeWidth={1.8} dot={false} name="Altitude(ft)" />
                <Line yAxisId="right" type="monotone" dataKey="groundSpeed" stroke="rgba(248,113,113,0.92)" strokeWidth={1.6} dot={false} name="GS(kts)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      <div className="flex min-h-0 flex-col gap-3">
        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Information</div>
          <div className="mt-2 grid gap-1 text-[11px] text-[#a7afbc]">
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Pilot</span>
              <span className="font-mono text-[#e5e7eb]">{pilotName || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Flight</span>
              <span className="font-mono text-[#e5e7eb]">{flightNumber}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Route</span>
              <span className="font-mono text-[#e5e7eb]">{departureIcao} → {arrivalIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Date</span>
              <span className="font-mono text-[#e5e7eb]">{flightDateText}</span>
            </div>
          </div>
        </section>
        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Time</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Airborne</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">{formatDuration(airborneSeconds)}</div>
            </div>
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Block</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">{formatDuration(blockSeconds)}</div>
            </div>
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Scheduled</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">{formatDuration(scheduledSeconds)}</div>
            </div>
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">Total</div>
              <div className="mt-1 font-mono text-[#e5e7eb]">{formatDuration(totalSeconds)}</div>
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
              <span className="font-mono text-[#e5e7eb]">{callsign}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8f97a4]">Flight Number</span>
              <span className="font-mono text-[#e5e7eb]">{flightNumber}</span>
            </div>
          </div>
          <div className="mt-2 rounded-[8px] border border-white/[0.07] bg-[#121212] px-2 py-1.5 text-[10px] leading-4 text-[#c1c7d2]">
            {routeText}
          </div>
        </section>
        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Metar</div>
          <div className="mt-2 grid gap-2 text-[10px] leading-4 text-[#c7ceda]">
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="mb-1 text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">{departureIcao}</div>
              <div className="font-mono">{buildMockMetar(departureIcao, 'dep')}</div>
            </div>
            <div className="rounded-[8px] bg-[#121212] px-2 py-1.5">
              <div className="mb-1 text-[9px] uppercase tracking-[0.16em] text-[#6b7280]">{arrivalIcao}</div>
              <div className="font-mono">{buildMockMetar(arrivalIcao, 'arr')}</div>
            </div>
          </div>
        </section>

        <section className="rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="flex items-center justify-between">
            <div className="text-[10px] uppercase tracking-[0.2em] text-[#6b7280]">Log</div>
            <div className="font-mono text-[10px] text-[#7b8390]">{reportEvents.length} entries</div>
          </div>
          {reportEvents.length === 0 ? (
            <div className="mt-2 rounded-[8px] bg-[#121212] px-2 py-2 text-[10px] text-[#8e96a3]">暂无飞行日志。</div>
          ) : (
            <div className="mt-2 max-h-[220px] overflow-y-auto rounded-[8px] border border-white/[0.07] bg-[#121212] px-2 py-1.5">
              {reportEvents.map((event, index) => (
                <div key={`${event.timestamp}-${event.kind}-${index}`} className="relative pl-4">
                  <div className="absolute bottom-0 left-[4px] top-0 w-px bg-white/[0.09]" />
                  <span className="absolute left-0 top-[8px] h-2 w-2 rounded-full border border-sky-300/25 bg-sky-300/55" />
                  <div className={cn('pb-2', index < reportEvents.length - 1 && 'mb-1')}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-[#9ba3b0]">{event.kind}</span>
                      <span className="font-mono text-[10px] text-[#6f7784]">{formatHoverTime(event.timestamp, useUtcTime)} {useUtcTime ? 'UTC' : 'LT'}</span>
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

export function AcarsPage() {
  const navigate = useNavigate();
  const { dispatchedFlight, acarsActivated, clearDispatch, setCurrentAirportIcao } = useDispatchStore();
  const { status, aircraftData, error } = useSimConnectStore();
  const { flightData, events, isTracking, stopFlight, clearSession, refreshStatus } = useFlightStore();
  const authToken = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const timeDisplayMode = usePreferencesStore((state) => state.timeDisplayMode);
  const setTimeDisplayMode = usePreferencesStore((state) => state.setTimeDisplayMode);
  const [animatedKey, setAnimatedKey] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [uploadingPirep, setUploadingPirep] = useState(false);
  const [uploadMessage, setUploadMessage] = useState('');
  const [uploadSuccessModalOpen, setUploadSuccessModalOpen] = useState(false);
  const [uploadedPirepId, setUploadedPirepId] = useState<string | null>(null);
  const [autoUploadCountdown, setAutoUploadCountdown] = useState(60);
  const [autoUploadCancelled, setAutoUploadCancelled] = useState(false);
  const previousEventCount = useRef(0);
  const autoStopInFlightRef = useRef(false);
  const useUtcTime = timeDisplayMode === 'utc';
  const hasActiveSession = isTracking || Boolean(flightData);
  const hasDispatchContext = Boolean(dispatchedFlight) && acarsActivated;

  const acarsState: 'empty' | 'waiting' | 'live' =
    !hasDispatchContext && !hasActiveSession ? 'empty' : !aircraftData ? 'waiting' : 'live';

  useEffect(() => {
    if (!hasDispatchContext && !hasActiveSession) return;
    const timer = window.setInterval(() => refreshStatus(), 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveSession, hasDispatchContext, refreshStatus]);

  useEffect(() => {
    if (events.length > previousEventCount.current && events.length > 0) {
      const nextKey = eventKey(events[events.length - 1]);
      setAnimatedKey(nextKey);
      const clearTimer = window.setTimeout(() => {
        setAnimatedKey((current) => (current === nextKey ? null : current));
      }, 2200);
      previousEventCount.current = events.length;
      return () => window.clearTimeout(clearTimer);
    }

    previousEventCount.current = events.length;
    return undefined;
  }, [events]);

  const phase = flightData?.phase ?? 'Preflight';
  const telemetry = useMemo(() => {
    const phaseLabel = phase === 'Arriving' ? 'ARRIVED' : (PHASE_LABELS[phase] ?? phase);
    return {
      phase: phaseLabel,
      flightLevel: formatFlightLevel(aircraftData?.altitude),
      groundSpeed: aircraftData ? `${Math.round(aircraftData.ground_speed)} kt` : '--',
      heading: formatHeading(aircraftData?.heading),
      verticalSpeed: aircraftData ? `${aircraftData.vertical_speed >= 0 ? '+' : ''}${Math.round(aircraftData.vertical_speed)} fpm` : '--',
    };
  }, [aircraftData, phase]);

  useEffect(() => {
    if (!isTracking || !flightData || !aircraftData) return;
    if (autoStopInFlightRef.current) return;

    const phaseReached = phase === 'Arriving' || phase === 'ARRIVED';
    const gsReady = aircraftData.ground_speed <= 0.5;
    const enginesReady = aircraftData.engines_running === 0;
    if (!phaseReached || !gsReady || !enginesReady) return;

    autoStopInFlightRef.current = true;
    void (async () => {
      try {
        const stoppedData = await stopFlight();
        if (stoppedData) {
          setShowSummary(true);
          setAutoUploadCountdown(60);
          setAutoUploadCancelled(false);
        }
      } finally {
        autoStopInFlightRef.current = false;
      }
    })();
  }, [aircraftData, flightData, isTracking, phase, stopFlight]);

  const handleUploadPirep = async () => {
    if (!flightData) {
      setUploadMessage('没有可上传的飞行日志。');
      return;
    }
    if (!authToken) {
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
        dispatch: dispatchedFlight,
      });

      const postPirep = async (body: unknown) =>
        apiRequest<{
          ok?: boolean;
          pirep?: { id?: string | number };
          current_airport_icao?: string | null;
        }>('/api/pireps', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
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
      clearDispatch();
      if (response.current_airport_icao) {
        setCurrentAirportIcao(response.current_airport_icao);
      }
      setUploadSuccessModalOpen(true);
      setUploadMessage('');
    } catch (error) {
      const stringifyUnknown = (value: unknown) => {
        try {
          const json = JSON.stringify(value);
          if (json && json !== '{}') return json;
        } catch {
          // ignore
        }
        return String(value);
      };

      const unknownDetail = (() => {
        if (error instanceof ApiError) return `${error.message} (HTTP ${error.status})`;
        if (error instanceof Error) {
          const firstStackLine = error.stack?.split('\n')[0]?.trim();
          return firstStackLine ? `${error.message} | ${firstStackLine}` : error.message;
        }
        return stringifyUnknown(error);
      })();

      console.error('PIREP upload failed', {
        error,
        dispatchId: dispatchedFlight?.dispatchId ?? null,
        flightNumber: flightData.flight_number ?? dispatchedFlight?.selectedFlight.flightNumber ?? null,
        departure: flightData.departure_icao ?? dispatchedFlight?.departureIcao ?? null,
        arrival: flightData.arrival_icao ?? dispatchedFlight?.arrivalIcao ?? null,
      });

      if (error instanceof ApiError) {
        setUploadMessage(`PIREP 上传失败：${unknownDetail}`);
      } else if (error instanceof Error) {
        setUploadMessage(`PIREP 上传失败：${unknownDetail}`);
      } else {
        setUploadMessage(`PIREP 上传失败：${unknownDetail}`);
      }
    } finally {
      setUploadingPirep(false);
    }
  };

  const handleCloseUploadSuccessModal = () => {
    setUploadSuccessModalOpen(false);
    clearSession();
    if (uploadedPirepId) {
      try {
        localStorage.setItem(PIREP_FOCUS_STORAGE_KEY, uploadedPirepId);
      } catch {
        // ignore storage failures
      }
    }
    navigate('/pireps');
  };

  useEffect(() => {
    if (!uploadSuccessModalOpen) return;
    const timer = window.setTimeout(() => {
      setUploadSuccessModalOpen(false);
      clearSession();
      if (uploadedPirepId) {
        try {
          localStorage.setItem(PIREP_FOCUS_STORAGE_KEY, uploadedPirepId);
        } catch {
          // ignore storage failures
        }
      }
      navigate('/pireps');
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [clearSession, navigate, uploadSuccessModalOpen, uploadedPirepId]);

  const summaryVisible = !!flightData && !isTracking && showSummary;

  useEffect(() => {
    if (!summaryVisible) return;
    setAutoUploadCountdown(60);
    setAutoUploadCancelled(false);
  }, [summaryVisible]);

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
  }, [autoUploadCancelled, autoUploadCountdown, summaryVisible, uploadSuccessModalOpen, uploadingPirep]);

  if (acarsState === 'empty') {
    return (
      <div className="codex-fade-in h-full bg-[var(--app-bg)] p-5 md:p-6">
        <EmptyState />
      </div>
    );
  }

  return (
    <div className="codex-fade-in flex h-full min-h-0 flex-col bg-[var(--app-bg)] p-4 md:p-5">
      <div className="mb-2.5 flex items-start justify-between gap-4">
        <div>
          <p className="text-[10px] uppercase tracking-[0.24em] text-[#666666]">ACARS</p>
          <h1 className="mt-1.5 text-[18px] font-medium text-white">SimConnect Event Console</h1>
          <p className="mt-1 text-[12px] text-[#888888]">与模拟飞行实时通信、监听事件并生成按时间轴写入的飞行日志。</p>
        </div>

        {summaryVisible && uploadMessage ? (
          <div className="mt-1 max-w-[52%] break-all text-right text-[10px] text-[#8f97a4] whitespace-pre-wrap">
            {uploadMessage}
          </div>
        ) : null}
      </div>

      {summaryVisible ? (
        <div className="mb-2.5 flex items-center justify-between rounded-[10px] border border-white/[0.08] bg-white/[0.02] px-3 py-2">
          <div
            className={cn(
              'text-[11px]',
              !autoUploadCancelled && !uploadingPirep && autoUploadCountdown >= 0
                ? 'codex-waiting-text'
                : 'text-[#aeb6c2]'
            )}
          >
            {autoUploadCancelled
              ? '已取消自动上传，当前报告仅本地保留。'
              : uploadingPirep
                ? '正在自动上传 PIREP...'
                : autoUploadCountdown >= 0
                  ? `将于 ${autoUploadCountdown}s 后自动上传 PIREP 并跳转到报告页。`
                  : '自动上传已触发，正在等待结果...'}
          </div>
          {!autoUploadCancelled && !uploadingPirep ? (
            <button
              onClick={() => setAutoUploadCancelled(true)}
              className="rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#c8cfd9] hover:bg-white/[0.06]"
            >
              暂不上传
            </button>
          ) : null}
        </div>
      ) : null}

      {summaryVisible && flightData ? (
        <FlightSummaryView
          flightData={flightData}
          dispatchedFlight={dispatchedFlight}
          pilotName={pilot?.name || pilot?.username || '--'}
          useUtcTime={useUtcTime}
        />
      ) : (
      <div className="grid min-h-0 flex-1 gap-2.5 xl:grid-cols-[310px_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col gap-2.5">
          <DataPanel title="Status">
            <div className="flex items-center justify-between rounded-[9px] border border-white/[0.08] bg-[#121212] px-2.5 py-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'h-2.5 w-2.5 rounded-full',
                    status === 'connected' ? 'bg-emerald-400' : status === 'connecting' ? 'bg-amber-400' : 'bg-white/25'
                  )}
                />
                <span className="text-[11px] text-white">SimConnect</span>
              </div>
              <span className="font-mono text-[10px] text-[#9f9f9f]">
                {status === 'connected' ? 'ONLINE' : status === 'connecting' ? 'CONNECTING' : 'OFFLINE'}
              </span>
            </div>
            {error ? (
              <div className="mt-1.5 rounded-[9px] border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-[#d7b0b0]">
                {error}
              </div>
            ) : null}
          </DataPanel>

          <DataPanel title="Flight">
            <div className="rounded-[9px] border border-white/[0.08] bg-[#121212] px-2.5 py-2.5">
              <div className="flex items-center justify-between">
                <div className="font-mono text-[12px] text-white">
                  {flightData?.flight_number ?? dispatchedFlight?.selectedFlight.flightNumber ?? 'NO-FLIGHT'}
                </div>
                <span className={cn('rounded-full border px-1.5 py-0.5 text-[9px]', phaseTone(phase))}>{telemetry.phase}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#8e8e8e]">
                <span>{flightData?.departure_icao ?? dispatchedFlight?.departureIcao ?? '----'}</span>
                <span className="text-[#5a5a5a]">→</span>
                <span>{flightData?.arrival_icao ?? dispatchedFlight?.arrivalIcao ?? '----'}</span>
              </div>
              <div className="mt-1 text-[11px] text-[#6f6f6f]">
                {flightData?.environment?.aircraft_type || dispatchedFlight?.selectedAircraftType || flightData?.aircraft_icao || 'Waiting for aircraft'}
              </div>
              {dispatchedFlight ? (
                <div className="mt-2 grid gap-1.5 text-[10px] text-[#777777]">
                  <div className="flex items-center justify-between">
                    <span>Operator</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.selectedFlight.operator}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Registration</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.selectedRegistration}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Network</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.network}</span>
                  </div>
                </div>
              ) : null}
            </div>
          </DataPanel>

          <DataPanel title="Realtime Data" className="flex-1">
            <div className="grid grid-cols-2 gap-1.5">
              <Metric label="Flight Phase" value={telemetry.phase} />
              <Metric label="Altitude Layer" value={telemetry.flightLevel} mono />
              <Metric label="Ground Speed" value={telemetry.groundSpeed} mono />
              <Metric label="Heading" value={telemetry.heading} mono />
              <Metric label="Vertical Speed" value={telemetry.verticalSpeed} mono />
            </div>

            {dispatchedFlight ? (
              <div className="mt-2 rounded-[9px] border border-white/[0.08] bg-[#121212] px-2.5 py-2">
                <div className="text-[9px] uppercase tracking-[0.16em] text-[#666666]">Dispatch Info</div>
                <div className="mt-1.5 grid gap-1 text-[10px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#7a7a7a]">成本指数</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.costIndex}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7a7a7a]">飞行高度层</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.flightLevel}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7a7a7a]">预估时间</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.estimatedTime}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7a7a7a]">距离</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.distanceNm.toLocaleString('zh-CN')} nm</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#7a7a7a]">载荷</span>
                    <span className="font-mono text-[10px] text-white">{dispatchedFlight.payloadKg.toLocaleString('zh-CN')} kg</span>
                  </div>
                </div>
                <div className="mt-2 rounded-[8px] border border-white/[0.08] bg-[#101010] px-2 py-1.5 text-[10px] leading-4 text-[#8a8a8a]">
                  {dispatchedFlight.route}
                </div>
              </div>
            ) : null}
          </DataPanel>
        </div>

        {acarsState === 'waiting' ? (
          <WaitingState />
        ) : (
          <TerminalPanel
            events={events}
            animatedKey={animatedKey}
            useUtcTime={useUtcTime}
            onToggleUtcTime={() => setTimeDisplayMode(useUtcTime ? 'local' : 'utc')}
          />
        )}
      </div>
      )}

      {uploadSuccessModalOpen ? (
        <div className="codex-fade-in fixed inset-0 z-[1400] flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
          <div className="codex-pop-in w-[min(92vw,360px)] rounded-[12px] border border-white/[0.08] bg-[#151515] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#6b7280]">PIREP</div>
            <div className="mt-2 flex items-center gap-2 text-[14px] text-[#e5e7eb]">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-300" />
              上传成功
            </div>
            <div className="mt-1 text-[11px] text-[#97a0af]">正在跳转到该条飞行报告...</div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
              <div className="h-full w-full animate-pulse bg-emerald-300/60" />
            </div>
            <div className="mt-4 flex justify-end">
              <button
                onClick={handleCloseUploadSuccessModal}
                className="rounded-[8px] border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 text-[11px] text-[#d9e0eb] hover:bg-white/[0.08]"
              >
                立即查看
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
