import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCallback } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CloudRain, LocateFixed, MapPin, Radio, SquareTerminal, Wind } from 'lucide-react';
import { cn } from '@/lib/utils';
import { createJourneyEteState, estimateJourneyRemainingSeconds } from '@/lib/journey-ete';
import { API_BASE_URL, apiRequest, ApiError } from '@/lib/api';
import { useDispatchStore, type DispatchedFlight } from '@/stores/dispatch';
import { useFlightStore, type FlightEvent, type FlightData, type PositionReport } from '@/stores/flight';
import { useSimConnectStore } from '@/stores/simconnect';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import 'leaflet/dist/leaflet.css';
import '@maptiler/sdk/dist/maptiler-sdk.css';
import type { PublicPilot } from '@/types/auth';
import type { ConnectionStatus } from '@/types/aircraft';

const PIREP_FOCUS_STORAGE_KEY = 'ciallo_pirep_focus_id';
const ACARS_SUMMARY_STATE_KEY = 'ciallo_acars_summary_state';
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

function phaseTone(phase: string) {
  switch (phase) {
    case 'Cruising':
    case 'CRUISING':
      return 'border-emerald-300/10 bg-emerald-300/8 text-emerald-200/85';
    case 'Descending':
    case 'Approaching':
    case 'DESCENDING':
    case 'APPROACHING':
      return 'border-amber-200/10 bg-amber-200/8 text-amber-100/80';
    case 'TakingOff':
    case 'Climbing':
    case 'TAKING_OFF':
    case 'CLIMBING':
      return 'border-sky-200/10 bg-sky-200/8 text-sky-100/80';
    case 'Arriving':
    case 'ARRIVING':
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
    <div className="codex-pop-in pointer-events-auto flex h-full items-center justify-center">
      <div className="relative w-full overflow-hidden rounded-[12px] border border-white/[0.08] bg-black/45 p-4 shadow-[0_16px_36px_rgba(0,0,0,0.38),inset_0_0_0_1px_rgba(255,255,255,0.06)] backdrop-blur-xl">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/45 to-transparent" />
        <div className="flex items-start gap-3">
          <div className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-cyan-300/18 bg-cyan-300/8">
            <span className="absolute h-5 w-5 animate-ping rounded-full border border-cyan-200/20" />
            <Radio className="h-4 w-4 text-cyan-100/85" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[9px] uppercase tracking-[0.2em] text-[#7d8795]">ACARS DATA LINK</div>
              <span className="rounded-full border border-amber-200/16 bg-amber-200/8 px-2 py-0.5 font-mono text-[9px] text-amber-100/80">
                STANDBY
              </span>
            </div>
            <div className="mt-2 font-mono text-[12px] text-[#e5e7eb]">等待游戏开始传递飞行数据</div>
            <div className="mt-1 text-[11px] leading-5 text-[#95a0b0]">
              SimConnect 已进入监听状态，ACARS 正在等待实时飞机状态与飞行事件。
            </div>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/[0.06]">
              <div className="h-full w-1/3 animate-[codex-float-layer-sheen_1.8s_linear_infinite] rounded-full bg-cyan-200/35" />
            </div>
          </div>
        </div>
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
  className,
}: {
  events: FlightEvent[];
  animatedKey: string | null;
  useUtcTime: boolean;
  onToggleUtcTime: () => void;
  className?: string;
}) {
  const logRef = useRef<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState(true);
  const reversedEvents = useMemo(() => [...events].reverse(), [events]);
  const latestEvent = reversedEvents[0] ?? null;
  const summaryVisible = false;
  const autoUploadCancelled = false;
  const uploadingPirep = false;
  const autoUploadCountdown = 0;

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = 0;
  }, [reversedEvents]);

  return (
    <section
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-[10px] bg-[#161616] shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)] transition-[height,min-height,max-height] duration-150 ease-out',
        collapsed && '!h-auto !min-h-0 !max-h-none !flex-none',
        className
      )}
    >
      <div
        className={cn(
          'flex items-center justify-between shadow-[inset_0_-1px_0_rgba(255,255,255,0.04)] transition-all duration-200 ease-out overflow-hidden',
          collapsed ? 'max-h-0 px-4 py-0 opacity-0 -translate-y-1 pointer-events-none' : 'max-h-24 px-4 py-3 opacity-100 translate-y-0'
        )}
      >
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
          <button
            onClick={() => setCollapsed((value) => !value)}
            className="rounded-[7px] border border-white/[0.08] bg-white/[0.02] px-2 py-0.5 text-[10px] text-[#aeb6c2] hover:bg-white/[0.05]"
          >
            {collapsed ? (
              <span className="flex items-center gap-1">
                <ChevronUp className="h-3 w-3" />
                展开
              </span>
            ) : (
              <span className="flex items-center gap-1">
                <ChevronDown className="h-3 w-3" />
                收起
              </span>
            )}
          </button>
        </div>
      </div>

      {!collapsed && summaryVisible ? (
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
              onClick={() => {}}
              className="rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#c8cfd9] hover:bg-white/[0.06]"
            >
              暂不上传
            </button>
          ) : null}
        </div>
      ) : null}

      {collapsed ? (
        <div className="codex-pop-in shrink-0 bg-[linear-gradient(90deg,rgba(20,20,20,0.92)_0%,rgba(26,26,26,0.92)_38%,rgba(20,20,20,0.92)_100%)] px-3 py-2 transition-all duration-200 ease-out">
          {latestEvent ? (
            <div className="flex items-center gap-2.5 rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-3 py-2">
              <div className="flex shrink-0 items-center gap-1.5 rounded-[6px] border border-cyan-300/25 bg-cyan-300/10 px-2 py-1 text-[9px] uppercase tracking-[0.14em] text-cyan-100/90">
                <span className="inline-flex h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300" />
                Live
              </div>
              <span className="shrink-0 font-mono text-[10px] text-[#9aa4b5]">
                {formatTime(latestEvent.timestamp, useUtcTime)} {useUtcTime ? 'UTC' : 'LT'}
              </span>
              <span className="shrink-0 font-mono uppercase tracking-[0.08em] text-[10px] text-[#cfd6e2]">
                {eventTone(latestEvent.kind).label}
              </span>
              <div className="min-w-0 flex-1 truncate text-[11px] text-[#d6dce7]">{latestEvent.description}</div>
              <button
                onClick={onToggleUtcTime}
                className="shrink-0 rounded-[6px] border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-[#aeb6c2] hover:bg-white/[0.06]"
              >
                {useUtcTime ? 'UTC' : 'LOCAL'}
              </button>
              <button
                onClick={() => setCollapsed(false)}
                className="shrink-0 rounded-[6px] border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] text-[#d4dbe8] hover:bg-white/[0.06]"
              >
                <span className="flex items-center gap-1">
                  <ChevronUp className="h-3 w-3" />
                  Expand
                </span>
              </button>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.03] text-[11px] text-[#8f98a6]">
              暂无日志
            </div>
          )}
        </div>
      ) : (
      <div ref={logRef} className="codex-pop-in min-h-0 flex-1 overflow-y-auto bg-[linear-gradient(180deg,#171717_0%,#141414_100%)] px-4 py-3">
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
      )}
    </section>
  );
}

function DataPanel({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-[10px] bg-[#161616] p-3 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]', className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[9px] uppercase tracking-[0.24em] text-[#6b7280]">{title}</div>
        {action}
      </div>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function WeatherPanel({
  departureIcao,
  arrivalIcao,
  metar,
  departureRunway,
  arrivalRunway,
}: {
  departureIcao: string;
  arrivalIcao: string;
  metar: AirportMetarState;
  departureRunway?: string;
  arrivalRunway?: string;
}) {
  const departureHighlights = extractWeatherSummary(metar.departure, departureRunway);
  const arrivalHighlights = extractWeatherSummary(metar.arrival, arrivalRunway);

  return (
    <DataPanel
      title="Weather"
      action={
        <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-[#7f8794]">
          {metar.loading
            ? 'UPDATING'
            : metar.updatedAt
              ? new Date(metar.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
              : '--:--'}
        </span>
      }
      className="pointer-events-auto bg-[rgba(16,16,16,0.56)] shadow-[0_10px_26px_rgba(0,0,0,0.36),inset_0_0_0_1px_rgba(255,255,255,0.12)] backdrop-blur-xl"
    >
      <div className="space-y-2">
        <WeatherSummaryBlock label="Departure" icao={departureIcao} items={departureHighlights} />
        <WeatherSummaryBlock label="Arrival" icao={arrivalIcao} items={arrivalHighlights} />
        {metar.error ? <div className="text-[9px] leading-3 text-rose-200/80">{metar.error}</div> : null}
        <div className="text-[8px] leading-3 text-[#687284]">METAR 每 5 分钟自动更新一次。</div>
      </div>
    </DataPanel>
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
  count?: number;
  version?: string | null;
  updatedAt?: string | null;
  truncated?: boolean;
};

type AirportMapPoint = {
  icao: string;
  iata: string | null;
  name: string | null;
  latitude: number;
  longitude: number;
  isBase: boolean;
  category: string | null;
  updatedAt: string | null;
};

const WEATHER_MAX_SUPPORTED_ZOOM = 6;
const AIRPORT_MAP_INDEX_CACHE_KEY = 'ciallo_airport_map_index_v1';
const AIRPORT_MAP_INDEX_ETAG_KEY = 'ciallo_airport_map_index_etag_v1';
const AIRPORT_MAP_BBOX_LIMIT = 900;
const ACARS_MAPTILER_KEY = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim() ?? '';
const BASE_TILE_CARTO_URL = 'https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png';
const EMPTY_MAPTILER_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [],
};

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

function acarsLeafletZoomToMapTilerZoom(leafletZoom: number) {
  return leafletZoom - 1;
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

function TrackMap({
  points,
  useUtcTime,
  className,
  simconnectStatus = 'disconnected',
  simconnectError = null,
  showAbortButton = false,
  showFollowButton = true,
  onAbortFlight,
  onFollowTrackStateChange,
}: {
  points: PositionReport[];
  useUtcTime: boolean;
  className?: string;
  simconnectStatus?: ConnectionStatus;
  simconnectError?: string | null;
  showAbortButton?: boolean;
  showFollowButton?: boolean;
  onAbortFlight?: () => void;
  onFollowTrackStateChange?: (controller: { focus: () => void; following: boolean }) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapTilerContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);
  const baseLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const weatherLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const labelsLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const airportLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const mapTilerRef = useRef<{ map: any; windLayer: any | null } | null>(null);
  const [mapReadyTick, setMapReadyTick] = useState(0);
  const [followTrack, setFollowTrack] = useState(true);
  const [weatherEnabled, setWeatherEnabled] = useState(true);
  const [weatherTileUrl, setWeatherTileUrl] = useState<string | null>(null);
  const [, setWeatherFrameTime] = useState<number | null>(null);
  const [, setWeatherLoading] = useState(false);
  const [, setWeatherError] = useState<string | null>(null);
  const [windRequested, setWindRequested] = useState(false);
  const [windEnabled, setWindEnabled] = useState(false);
  const [windOpacity, setWindOpacity] = useState(50);
  const [, setWindLoading] = useState(false);
  const [, setWindError] = useState<string | null>(null);
  const [windLayerVisible, setWindLayerVisible] = useState(false);
  const [windLayerReadyTick, setWindLayerReadyTick] = useState(0);
  const [labelsEnabled, setLabelsEnabled] = useState(false);
  const [, setLabelsError] = useState<string | null>(null);
  const [airportLayerEnabled, setAirportLayerEnabled] = useState(true);
  const [airportPoints, setAirportPoints] = useState<AirportMapPoint[]>([]);
  const [, setAirportLayerError] = useState<string | null>(null);
  const [airportViewportTick, setAirportViewportTick] = useState(0);
  const [mapZoom, setMapZoom] = useState(4);
  const [weatherBlockedFromZoom, setWeatherBlockedFromZoom] = useState<number | null>(null);
  const followTrackRef = useRef(true);
  const disposedRef = useRef(false);
  const airportIndexLoadedRef = useRef(false);
  const airportIndexLoadingRef = useRef(false);
  const airportBboxAbortRef = useRef<AbortController | null>(null);
  const airportViewportDebounceRef = useRef<number | null>(null);
  const trackPoints = useMemo(() => normalizeTrackPoints(points), [points]);
  const windControlActive = windRequested;
  const shellClass = className
    ? cn('relative overflow-hidden', className)
    : 'relative h-[56%] min-h-[320px] overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#161616] shadow-none';
  const focusCurrentTrack = useCallback(() => {
    const map = mapRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;
    if (trackPoints.length === 0) {
      if (followTrack) map.setView([35.0, 105.0], 4, { animate: true, duration: 0.55 });
      return;
    }
    const latLngs = trackPoints.map((point) => [point.latitude, point.longitude] as [number, number]);
    map.fitBounds(L.latLngBounds(latLngs), {
      padding: [26, 26],
      maxZoom: 9,
      animate: true,
      duration: 0.65,
    });
  }, [followTrack, trackPoints]);

  const syncMapTilerToLeaflet = useCallback((mapTiler = mapTilerRef.current) => {
    const map = mapRef.current;
    if (!map || !mapTiler) return;
    const center = map.getCenter();
    mapTiler.map.resize?.();
    mapTiler.map.jumpTo({
      center: [center.lng, center.lat],
      zoom: acarsLeafletZoomToMapTilerZoom(map.getZoom()),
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

  const activateFollowTrack = useCallback(() => {
    followTrackRef.current = true;
    setFollowTrack(true);
    focusCurrentTrack();
  }, [focusCurrentTrack]);

  useEffect(() => {
    onFollowTrackStateChange?.({
      focus: activateFollowTrack,
      following: followTrack,
    });
  }, [activateFollowTrack, followTrack, onFollowTrackStateChange]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      airportBboxAbortRef.current?.abort();
      if (airportViewportDebounceRef.current != null) window.clearTimeout(airportViewportDebounceRef.current);
    };
  }, []);


  useEffect(() => {
    let disposed = false;

    const init = async () => {
      const L = await import('leaflet');
      if (disposed || !containerRef.current || mapRef.current) return;

      leafletRef.current = L;
      const mapContainer = containerRef.current;
      const map = L.map(containerRef.current, {
        zoomControl: true,
        attributionControl: false,
        zoomAnimation: true,
        zoomAnimationThreshold: 4,
        fadeAnimation: true,
        markerZoomAnimation: true,
        inertia: true,
        inertiaDeceleration: 2600,
        easeLinearity: 0.22,
        wheelDebounceTime: 28,
        preferCanvas: true,
      });
      map.getContainer().style.background = 'transparent';

      const weatherPane = map.createPane('weather-overlay');
      weatherPane.style.zIndex = '340';
      weatherPane.style.pointerEvents = 'none';
      const labelsPane = map.createPane('labels-overlay');
      labelsPane.style.zIndex = '430';
      labelsPane.style.pointerEvents = 'none';
      const airportPane = map.createPane('airport-overlay');
      airportPane.style.zIndex = '560';

      layerGroupRef.current = L.layerGroup().addTo(map);
      map.setView([35.0, 105.0], 4, { animate: false });

      const disableFollowTrack = () => {
        if (!followTrackRef.current) return;
        followTrackRef.current = false;
        setFollowTrack(false);
      };
      map.on('dragstart', disableFollowTrack);
      map.on('zoomstart', disableFollowTrack);
      mapContainer.addEventListener('pointerdown', disableFollowTrack, { passive: true });

      mapRef.current = map;
      setMapReadyTick((value) => value + 1);
      setMapZoom(map.getZoom());
      map.on('zoomend', () => {
        setMapZoom(map.getZoom());
        setAirportViewportTick((value) => value + 1);
      });
      map.on('moveend', () => {
        setAirportViewportTick((value) => value + 1);
      });
      map.on('remove', () => {
        mapContainer.removeEventListener('pointerdown', disableFollowTrack);
      });
    };

    void init();

    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      baseLayerRef.current = null;
      weatherLayerRef.current = null;
      labelsLayerRef.current = null;
      airportLayerRef.current = null;
      mapTilerRef.current?.map.remove();
      mapTilerRef.current = null;
      leafletRef.current = null;
    };
  }, [syncMapTilerToLeaflet]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    if (baseLayerRef.current) {
      baseLayerRef.current.remove();
      baseLayerRef.current = null;
    }

    const layer = L.tileLayer(BASE_TILE_CARTO_URL, {
      opacity: 1,
      maxZoom: 20,
      subdomains: ['a', 'b', 'c'],
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 1,
    });

    layer.addTo(map);
    baseLayerRef.current = layer;
    return () => {
      layer.remove();
      if (baseLayerRef.current === layer) baseLayerRef.current = null;
    };
  }, [mapReadyTick]);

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
        setWeatherFrameTime(resolved.frameTime);
        setWeatherError(resolved.url ? null : '当前无可用雷达帧');
        setWeatherBlockedFromZoom(null);
      } catch {
        if (cancelled) return;
        setWeatherTileUrl(null);
        setWeatherFrameTime(null);
        setWeatherError('天气图层暂不可用');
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

    const runtimeMaxZoom =
      weatherBlockedFromZoom != null
        ? Math.min(WEATHER_MAX_SUPPORTED_ZOOM, weatherBlockedFromZoom - 1)
        : WEATHER_MAX_SUPPORTED_ZOOM;

    if (!weatherEnabled || !weatherTileUrl || mapZoom > runtimeMaxZoom) return;

    const layer = L.tileLayer(weatherTileUrl, {
      pane: 'weather-overlay',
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

    if (labelsLayerRef.current) {
      labelsLayerRef.current.remove();
      labelsLayerRef.current = null;
    }

    if (!labelsEnabled) {
      setLabelsError(null);
      return;
    }

    const layer = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}.png', {
      pane: 'labels-overlay',
      opacity: 0.5,
      maxZoom: 20,
      subdomains: ['a', 'b', 'c'],
    });
    layer.on('tileerror', () => {
      setLabelsError('地图文本加载失败');
    });
    layer.on('load', () => {
      setLabelsError(null);
    });
    layer.addTo(map);
    labelsLayerRef.current = layer;
  }, [labelsEnabled, mapReadyTick]);

  useEffect(() => {
    if (!airportLayerEnabled || !mapReadyTick || airportIndexLoadedRef.current || airportIndexLoadingRef.current) return;

    let cancelled = false;
    airportIndexLoadingRef.current = true;

    const loadAirportIndex = async () => {
      try {
        const points = await fetchAirportMapIndex();
        if (cancelled || disposedRef.current) return;
        airportIndexLoadedRef.current = true;
        setAirportPoints(points);
        setAirportLayerError(null);
      } catch (error) {
        if (cancelled || disposedRef.current) return;
        airportIndexLoadedRef.current = false;
        setAirportLayerError(error instanceof Error ? error.message : '机场地图索引暂不可用');
      } finally {
        airportIndexLoadingRef.current = false;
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
    if (!airportLayerEnabled || !L || !map || airportIndexLoadedRef.current) return;

    if (airportViewportDebounceRef.current != null) {
      window.clearTimeout(airportViewportDebounceRef.current);
      airportViewportDebounceRef.current = null;
    }

    airportViewportDebounceRef.current = window.setTimeout(() => {
      airportViewportDebounceRef.current = null;
      if (airportIndexLoadedRef.current || disposedRef.current) return;
      airportBboxAbortRef.current?.abort();
      const controller = new AbortController();
      airportBboxAbortRef.current = controller;
      fetchAirportMapBbox(map, controller.signal)
        .then((points) => {
          if (controller.signal.aborted || disposedRef.current || airportIndexLoadedRef.current) return;
          setAirportPoints(points);
          setAirportLayerError(null);
        })
        .catch((error) => {
          if (controller.signal.aborted || disposedRef.current) return;
          setAirportLayerError(error instanceof Error ? error.message : '机场视野数据暂不可用');
        });
    }, 350);

    return () => {
      if (airportViewportDebounceRef.current != null) {
        window.clearTimeout(airportViewportDebounceRef.current);
        airportViewportDebounceRef.current = null;
      }
    };
  }, [airportLayerEnabled, airportViewportTick, mapReadyTick, mapZoom]);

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
        pane: 'airport-overlay',
        icon: createAirportChartIcon(L, airport),
        keyboard: false,
        title: airport.icao,
      });
      const title = airport.name ? escapeHtml(airport.name) : 'Airport';
      const subtitle = airport.iata ? `${escapeHtml(airport.icao)} / ${escapeHtml(airport.iata)}` : escapeHtml(airport.icao);
      marker.bindTooltip(
        `<div class="airport-tooltip-grid"><b>${subtitle}</b><span>${title}</span></div>`,
        {
          className: 'airport-chart-tooltip',
          direction: 'top',
          offset: [0, -8],
          opacity: 1,
        }
      );
      marker.addTo(group);
    }
    group.addTo(map);
    airportLayerRef.current = group;

    return () => {
      group.remove();
      if (airportLayerRef.current === group) airportLayerRef.current = null;
    };
  }, [airportLayerEnabled, airportPoints, airportViewportTick, mapReadyTick, mapZoom]);

  useEffect(() => {
    if (!windEnabled) {
      mapTilerRef.current?.windLayer?.animate(0);
      mapTilerRef.current?.windLayer?.setOpacity?.(0);
      mapTilerRef.current?.map.remove();
      mapTilerRef.current = null;
      setWindLayerVisible(false);
      setWindLoading(false);
      setWindError(null);
      return;
    }
    const map = mapRef.current;
    const container = mapTilerContainerRef.current;
    if (!map || !container) return;
    let cancelled = false;

    const initWind = async () => {
      if (!ACARS_MAPTILER_KEY) {
        setWindLoading(false);
        setWindError('未配置 MapTiler Key（VITE_MAPTILER_KEY）。');
        return;
      }
      setWindLoading(true);
      setWindError(null);
      try {
        const [maptilersdk, maptilerweather] = await Promise.all([import('@maptiler/sdk'), import('@maptiler/weather')]);
        if (cancelled) return;
        maptilersdk.config.apiKey = ACARS_MAPTILER_KEY;
        if (!mapTilerRef.current) {
          const center = map.getCenter();
          const mtMap = new maptilersdk.Map({
            container,
            style: EMPTY_MAPTILER_STYLE,
            center: [center.lng, center.lat],
            zoom: acarsLeafletZoomToMapTilerZoom(map.getZoom()),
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
            setWindLoading(false);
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
          const style = mapTilerRef.current.map.getStyle?.();
          const layers = Array.isArray(style?.layers) ? style.layers : [];
          for (const styleLayer of layers) {
            const id = typeof styleLayer?.id === 'string' ? styleLayer.id : '';
            if (!id) continue;
            try {
              mapTilerRef.current.map.setLayoutProperty(id, 'visibility', 'none');
            } catch {
              // noop
            }
          }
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
    const layers = layerGroupRef.current;
    if (!L || !map || !layers) return;

    map.invalidateSize({ pan: false, animate: false });
    layers.clearLayers();

    const latLngs = trackPoints.map((point) => [point.latitude, point.longitude] as [number, number]);

    if (!latLngs.length) {
      map.setView([35.0, 105.0], 4, { animate: true, duration: 0.55 });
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

    if (followTrackRef.current) {
      map.fitBounds(L.latLngBounds(latLngs), {
        padding: [26, 26],
        maxZoom: 9,
        animate: true,
        duration: 0.65,
      });
    }
  }, [followTrack, trackPoints, mapReadyTick, useUtcTime]);

  return (
    <section className={shellClass}>
      <div
        ref={mapTilerContainerRef}
        className={cn(
          'maptiler-wind-overlay pointer-events-none absolute inset-0 z-[320] transition-opacity duration-150 ease-out',
          windLayerVisible ? 'opacity-100' : 'opacity-0'
        )}
      />
      <div ref={containerRef} className="acars-leaflet-overlay absolute inset-0 z-[260] h-full w-full bg-transparent" />
      <div className="absolute right-3 top-3 z-[1200] flex max-w-[calc(100%-6rem)] items-center gap-2 rounded-[8px] border border-white/[0.12] bg-black/50 px-2 py-1.5 text-[10px] text-[#d4dbe8] backdrop-blur-sm">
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
          <CloudRain className="h-3 w-3" />
          {weatherEnabled ? '降水 ON' : '降水 OFF'}
        </button>
        <span className="h-3.5 w-px bg-white/[0.14]" />
        <button
          type="button"
          onClick={handleWindToggle}
          className={cn(
            'inline-flex items-center gap-1 rounded-[6px] border px-1.5 py-0.5 transition-colors',
            windControlActive
              ? 'border-teal-300/25 bg-teal-300/12 text-teal-100'
              : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
          )}
        >
          <Wind className="h-3 w-3" />
          {windControlActive ? '高空风 ON' : '高空风 OFF'}
        </button>
        {windControlActive ? (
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
            airportLayerEnabled
              ? 'border-amber-200/25 bg-amber-200/10 text-amber-100'
              : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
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
            labelsEnabled
              ? 'border-cyan-300/25 bg-cyan-300/12 text-cyan-100'
              : 'border-white/[0.14] bg-white/[0.04] text-[#b5bfce]'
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
        {simconnectError ? <span className="max-w-[220px] truncate text-rose-200/80">{simconnectError}</span> : null}
      </div>
      {showFollowButton ? (
        <button
          type="button"
          onClick={activateFollowTrack}
          className={cn(
            'absolute right-3 top-3 z-[1200] rounded-[8px] border px-2 py-1 backdrop-blur-sm transition-colors',
            followTrack
              ? 'border-cyan-300/30 bg-cyan-300/12 text-cyan-100'
              : 'border-white/[0.14] bg-black/45 text-[#c9d0db] hover:bg-black/60'
          )}
          title={followTrack ? '自动追焦已开启' : '回到航迹焦点并开启自动追焦'}
        >
          <LocateFixed className="h-3.5 w-3.5" />
        </button>
      ) : null}
      {showAbortButton ? (
        <button
          type="button"
          onClick={onAbortFlight}
          className="absolute right-3 top-14 z-[1200] rounded-[8px] border border-rose-300/25 bg-rose-300/12 px-2 py-1 text-[10px] text-rose-100 backdrop-blur-sm transition-colors hover:bg-rose-300/18"
        >
          终止本次航班
        </button>
      ) : null}
      <div className="pointer-events-none absolute bottom-2 right-2 z-[1200] text-[10px] text-white/50">CARTO</div>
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

function resolvePirepFlightDistance(flightData: FlightData, dispatch: DispatchedFlight | null) {
  const reportedDistance = toNumeric(flightData.distance);
  if (reportedDistance != null && reportedDistance > 1) {
    return Math.round(reportedDistance);
  }

  const reports = flightData.position_reports ?? [];
  let trackDistanceNm = 0;
  let previous: { lat: number; lon: number } | null = null;
  for (const report of reports) {
    const latitude = toNumeric(report.latitude);
    const longitude = toNumeric(report.longitude);
    if (latitude == null || longitude == null) continue;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const current = { lat: latitude, lon: longitude };
    if (previous) trackDistanceNm += haversineDistanceNm(previous, current);
    previous = current;
  }
  if (trackDistanceNm > 1) return Math.round(trackDistanceNm);

  const dispatchDistance = toNumeric(dispatch?.distanceNm);
  if (dispatchDistance != null && dispatchDistance > 0) {
    return Math.round(dispatchDistance);
  }

  return reportedDistance != null && reportedDistance > 0 ? Math.round(reportedDistance) : null;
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
  const flightDistance = resolvePirepFlightDistance(flightData, dispatch);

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

function formatDuration(totalSeconds: number | null): string {
  if (totalSeconds == null || totalSeconds < 0) return '--:--:--';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatDurationHm(totalSeconds: number | null): string {
  if (totalSeconds == null || totalSeconds < 0) return '--:--';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

const REPORT_PANEL_CLASS = 'rounded-[6px] border border-[#2A2B2B] bg-[#161616] p-3 shadow-none';
const REPORT_CELL_CLASS = 'rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-1.5';
const REPORT_LABEL_CLASS = 'text-[9px] uppercase tracking-[0.16em] text-[#888888]';
const REPORT_SECTION_LABEL_CLASS = 'text-[10px] uppercase tracking-[0.2em] text-[#888888]';
const REPORT_VALUE_CLASS = 'font-mono text-[#FEFEFE]';

function haversineDistanceNm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const earthRadiusNm = 3440.065;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusNm * Math.asin(Math.min(1, Math.sqrt(h)));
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

type ApiProxyResponse = {
  status: number;
  body: string;
};

type MetarHighlight = {
  label: string;
  value: string;
};

function WeatherSummaryBlock({ label, icao, items }: { label: string; icao: string; items: MetarHighlight[] }) {
  return (
    <div className="rounded-[9px] border border-white/[0.08] bg-black/20 px-2.5 py-2">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{label}</span>
        <span className="font-mono text-[10px] text-[#e5e7eb]">{icao}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {items.map((item) => (
          <div key={`${label}-${item.label}`} className="rounded-[7px] bg-white/[0.035] px-2 py-1 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.04)]">
            <div className="text-[8px] uppercase tracking-[0.14em] text-[#6f7784]">{item.label}</div>
            <div className="mt-0.5 truncate text-[9px] text-[#d9e2ef]" title={item.value}>{item.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

type AirportMetarState = {
  departure: string | null;
  arrival: string | null;
  updatedAt: number | null;
  loading: boolean;
  error: string | null;
};

function isTauriRuntime() {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

async function requestTextFromUrl(url: string): Promise<string> {
  const headers = { Accept: 'text/plain' };

  try {
    const response = await fetch(url, { method: 'GET', headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${text || 'Request failed'}`);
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

async function fetchMetarByIcao(icao: string): Promise<string | null> {
  const code = icao.trim().toUpperCase();
  if (code.length !== 4 || code === '----') return null;
  const text = await requestTextFromUrl(`https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(code)}`);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  return (lines.find((line) => line.toUpperCase().startsWith(code)) ?? lines[0]).replace(/\s+/g, ' ').trim();
}

function parseMetarVisibility(token: string | undefined): string | null {
  if (!token) return null;
  const upper = token.toUpperCase();
  if (upper === '9999') return '10 km+';
  if (/^\d{4}$/.test(upper)) return `${Number(upper) / 1000} km`;
  if (/^\d+(?:\/\d+)?SM$/.test(upper)) return upper.replace('SM', ' sm');
  return null;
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
    const latitude = toNumeric(record.lat ?? record.latitude);
    const longitude = toNumeric(record.lon ?? record.longitude);
    if (latitude == null || longitude == null) continue;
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
      updatedAt: typeof record.updated_at === 'string' && record.updated_at.trim() ? record.updated_at.trim() : null,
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

  const cells = new Map<string, AirportMapPoint>();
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
  const headers: HeadersInit = { Accept: 'application/json' };
  if (cached?.etag) headers['If-None-Match'] = cached.etag;

  try {
    const response = await fetch(`${API_BASE_URL}/api/airports/map-index`, { headers });
    if (response.status === 304 && cached) {
      return normalizeAirportMapRecords(cached.data);
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const payload = (await response.json()) as AirportMapApiResponse;
    const etag = response.headers.get('ETag');
    try {
      localStorage.setItem(AIRPORT_MAP_INDEX_CACHE_KEY, JSON.stringify(payload));
      if (etag) localStorage.setItem(AIRPORT_MAP_INDEX_ETAG_KEY, etag);
    } catch {
      // Cache is best-effort; rendering should continue without it.
    }
    return normalizeAirportMapRecords(payload.data);
  } catch (error) {
    if (cached) return normalizeAirportMapRecords(cached.data);
    try {
      const payload = await apiRequest<AirportMapApiResponse>('/api/airports/map-index', { method: 'GET' });
      try {
        localStorage.setItem(AIRPORT_MAP_INDEX_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // Cache is best-effort; rendering should continue without it.
      }
      return normalizeAirportMapRecords(payload.data);
    } catch {
      throw error;
    }
  }
}

function normalizeLongitude(longitude: number) {
  return ((((longitude + 180) % 360) + 360) % 360) - 180;
}

function buildAirportMapBbox(map: import('leaflet').Map) {
  const bounds = map.getBounds().pad(0.18);
  const south = Math.max(-90, bounds.getSouth());
  const north = Math.min(90, bounds.getNorth());
  const westRaw = bounds.getWest();
  const eastRaw = bounds.getEast();

  if (eastRaw - westRaw >= 360) return [-180, south, 180, north];
  return [normalizeLongitude(westRaw), south, normalizeLongitude(eastRaw), north];
}

async function fetchAirportMapBbox(map: import('leaflet').Map, signal?: AbortSignal): Promise<AirportMapPoint[]> {
  const bbox = buildAirportMapBbox(map);
  const params = new URLSearchParams({
    bbox: bbox.map((value) => value.toFixed(5)).join(','),
    zoom: String(Math.round(map.getZoom())),
    limit: String(AIRPORT_MAP_BBOX_LIMIT),
  });
  const response = await apiRequest<AirportMapApiResponse>(`/api/airports/map?${params.toString()}`, {
    method: 'GET',
    signal,
  });
  return normalizeAirportMapRecords(response.data);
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

function extractMetarHighlights(rawMetar: string | null): MetarHighlight[] {
  if (!rawMetar) return [];
  const tokens = rawMetar.replace(/=/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const visibility = parseMetarVisibility(tokens.find((token) => /^\d{4}$/.test(token) || /SM$/i.test(token)));
  const items: MetarHighlight[] = [];
  const wind = parseMetarWind(tokens);
  const weather = parseMetarWeather(tokens);
  const clouds = parseMetarClouds(tokens);
  const qnh = parseMetarQnh(tokens);

  if (wind) items.push({ label: '风', value: wind });
  if (visibility) items.push({ label: '能见度', value: visibility });
  if (clouds) items.push({ label: '云量', value: clouds });
  if (weather) items.push({ label: '天气', value: weather });
  if (qnh) items.push({ label: '修压', value: qnh });
  return items;
}

function extractWeatherSummary(rawMetar: string | null, runway?: string): MetarHighlight[] {
  const base = extractMetarHighlights(rawMetar);
  const pick = (label: string, fallback: string) => base.find((item) => item.label === label)?.value || fallback;
  return [
    { label: '风', value: pick('风', '--') },
    { label: '修压', value: pick('修压', '--') },
    { label: '天气', value: pick('天气', '--') },
    { label: '跑道', value: runway?.trim() ? runway.trim().toUpperCase() : '--' },
  ];
}

type AirportLookupApiResponse = {
  data?: {
    name?: string | null;
    latitude?: number | string | null;
    longitude?: number | string | null;
  } | null;
};

type AirportPosition = {
  lat: number;
  lon: number;
};

type DebugPirepListRow = {
  id: number;
  source_created_at?: string | null;
  created_at?: string | null;
};

type DebugPirepSummary = {
  callsign?: string | null;
  flight_number?: string | null;
  departure_airport_code?: string | null;
  arrival_airport_code?: string | null;
  off_blocks_time?: string | null;
  departure_time?: string | null;
  landing_time?: string | null;
  on_blocks_time?: string | null;
  flight_distance?: number | null;
  aircraft_type_code?: string | null;
  aircraft_registration?: string | null;
};

type DebugPirepListResponse = {
  data?: DebugPirepListRow[];
};

type DebugPirepSummaryResponse = {
  data?: DebugPirepSummary;
};

type DebugPirepTrackResponse = {
  data?: {
    position_reports?: PositionReport[];
  };
};

type DebugPirepLogResponse = {
  data?: {
    events?: FlightEvent[];
  };
};

type DebugMockReplaySession = {
  flightData: FlightData;
  events: FlightEvent[];
};

function toMs(input: string | null | undefined): number {
  if (!input) return Number.NEGATIVE_INFINITY;
  const ms = new Date(input).getTime();
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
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

async function fetchAirportPositionByIcao(icao: string): Promise<AirportPosition | null> {
  const code = (icao || '').trim().toUpperCase();
  if (code.length !== 4) return null;
  try {
    const response = await apiRequest<AirportLookupApiResponse>(`/api/airports/${encodeURIComponent(code)}`, {
      method: 'GET',
    });
    const latitude = toNumeric(response?.data?.latitude);
    const longitude = toNumeric(response?.data?.longitude);
    if (latitude == null || longitude == null) return null;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    return { lat: latitude, lon: longitude };
  } catch {
    return null;
  }
}

async function loadDebugMockReplay(token: string): Promise<DebugMockReplaySession | null> {
  const listResponse = await apiRequest<DebugPirepListResponse>('/api/pireps?limit=100&offset=0', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const rows = Array.isArray(listResponse.data) ? listResponse.data : [];
  if (rows.length === 0) return null;

  const latest = [...rows].sort((a, b) => {
    const left = Math.max(toMs(a.source_created_at), toMs(a.created_at));
    const right = Math.max(toMs(b.source_created_at), toMs(b.created_at));
    return right - left;
  })[0];

  const [summaryResponse, trackResponse, logResponse] = await Promise.all([
    apiRequest<DebugPirepSummaryResponse>(`/api/pireps/${latest.id}/summary`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    }),
    apiRequest<DebugPirepTrackResponse>(`/api/pireps/${latest.id}/track`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    }),
    apiRequest<DebugPirepLogResponse>(`/api/pireps/${latest.id}/log`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    }),
  ]);

  const summary = summaryResponse.data ?? {};
  const rawTrack = Array.isArray(trackResponse.data?.position_reports) ? trackResponse.data?.position_reports ?? [] : [];
  const rawEvents = Array.isArray(logResponse.data?.events) ? logResponse.data?.events ?? [] : [];
  if (rawTrack.length === 0) return null;

  const trackCut = Math.max(8, Math.ceil(rawTrack.length * 0.5));
  const halfTrack = rawTrack.slice(0, trackCut);
  const cutoffMs = toMs(halfTrack[halfTrack.length - 1]?.timestamp);
  const halfEvents = rawEvents.filter((event) => toMs(event.timestamp) <= cutoffMs);

  const maxAltitude = halfTrack.reduce((acc, point) => Math.max(acc, Number(point.altitude) || 0), 0);
  const distanceScale = rawTrack.length > 0 ? halfTrack.length / rawTrack.length : 0.5;
  const fullDistance = Number(summary.flight_distance) || 0;

  const flightData: FlightData = {
    id: `debug-replay-${latest.id}`,
    flight_number: String(summary.flight_number || summary.callsign || 'DEBUG0001'),
    departure_icao: 'ZBAA',
    arrival_icao: 'OMDB',
    aircraft_icao: String(summary.aircraft_type_code || 'A35K'),
    phase: 'Climbing',
    fuel_used: 0,
    distance: Math.max(0, Math.round(fullDistance * distanceScale)),
    max_altitude: Math.round(maxAltitude),
    cruise_altitude: 39000,
    planned_cruise_altitude: 39000,
    landing_vs: null,
    landing_g: null,
    position_reports: halfTrack,
    events: halfEvents,
    environment: {
      aircraft_type: String(summary.aircraft_type_code || 'A35K'),
      aircraft_title: String(summary.aircraft_registration || summary.aircraft_type_code || 'A35K'),
      simulator: 'MSFS',
      simulator_version: 'Debug Replay',
      os: 'Windows',
      addon_name: null,
    },
    scheduled_off: summary.off_blocks_time || summary.departure_time || new Date().toISOString(),
    actual_off: summary.departure_time || summary.off_blocks_time || null,
    actual_on: null,
    actual_in: null,
  };

  return {
    flightData,
    events: halfEvents,
  };
}

function JourneyProgressPanel({
  departureIcao,
  arrivalIcao,
  progress,
  remainingDistanceNm,
  remainingSeconds,
  telemetry,
  className,
}: {
  departureIcao: string;
  arrivalIcao: string;
  progress: number | null;
  remainingDistanceNm: number | null;
  remainingSeconds: number | null;
  telemetry: {
    phase: string;
    flightLevel: string;
    groundSpeed: string;
    heading: string;
    verticalSpeed: string;
  };
  className?: string;
}) {
  const safeProgress = progress == null ? 0 : Math.min(1, Math.max(0, progress));
  const progressLabel = progress == null ? '--' : `${Math.round(safeProgress * 100)}%`;
  const visualProgress = 0.03 + safeProgress * 0.94;
  const markerLeft = `${visualProgress * 100}%`;

  return (
    <section className={cn('pointer-events-auto codex-pop-in w-full px-1.5 py-1', className ?? 'max-w-[920px]')}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[9px] uppercase tracking-[0.2em] text-[#8b95a5] [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">Journey Progress</div>
          <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#e5e7eb] [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">
            <span>{departureIcao || '----'}</span>
            <span className="text-[#6f7784]">→</span>
            <span>{arrivalIcao || '----'}</span>
            <span className="rounded-full border border-cyan-300/16 bg-cyan-300/10 px-1.5 py-0.5 text-[9px] text-cyan-100/90">
              {progressLabel}
            </span>
          </div>
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-2 text-right [text-shadow:0_1px_3px_rgba(0,0,0,0.65)]">
          <div>
            <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f7784]">Remaining</div>
            <div className="mt-0.5 font-mono text-[12px] text-[#e5e7eb]">
              {remainingDistanceNm == null ? '--' : Math.max(0, Math.round(remainingDistanceNm)).toLocaleString('zh-CN')} nm
            </div>
          </div>
          <div>
            <div className="text-[9px] uppercase tracking-[0.16em] text-[#6f7784]">ETE</div>
            <div className="mt-0.5 font-mono text-[12px] text-[#e5e7eb]">{formatDurationHm(remainingSeconds)}</div>
          </div>
        </div>
      </div>

      <div className="relative mt-1.5 h-6">
        <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-white/[0.16]" />
        <div
          className="absolute left-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-cyan-300/55 via-teal-200/90 to-emerald-200/80 transition-[width] duration-500 ease-out"
          style={{ width: `${visualProgress * 100}%` }}
        />
        <div className="absolute left-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-cyan-200/45 bg-[#0f1418]" />
        <div className="absolute right-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full border border-emerald-200/45 bg-[#0f1418]" />
        <div
          className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-cyan-100/40 bg-cyan-200/20 shadow-[0_0_18px_rgba(103,232,249,0.42)] transition-[left] duration-500 ease-out"
          style={{ left: markerLeft }}
        >
          <span className="absolute inset-1 rounded-full bg-cyan-100/90 shadow-[0_0_14px_rgba(207,250,254,0.75)]" />
          <span className="absolute inset-[-7px] animate-ping rounded-full border border-cyan-200/20" />
        </div>
        <div
          className="pointer-events-none absolute top-[0px] h-[22px] w-16 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,rgba(103,232,249,0.14),rgba(103,232,249,0)_66%)] blur-sm transition-[left] duration-500 ease-out"
          style={{ left: markerLeft }}
        />
      </div>
      <div className="mt-1.5 grid grid-cols-5 gap-2 [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
        {[
          ['Phase', telemetry.phase],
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

        <section className={cn('h-[44%] min-h-[250px]', REPORT_PANEL_CLASS)}>
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className={REPORT_SECTION_LABEL_CLASS}>Flight Profile</div>
              <div className="text-[11px] text-[#888888]">Altitude + Ground Speed</div>
            </div>
          </div>
          <div className="h-[calc(100%-26px)]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid stroke="#2A2B2B" vertical={false} />
                <XAxis dataKey="time" tick={{ fill: '#888888', fontSize: 10 }} tickLine={false} axisLine={{ stroke: '#2A2B2B' }} minTickGap={24} />
                <YAxis yAxisId="left" tick={{ fill: '#888888', fontSize: 10 }} tickLine={false} axisLine={{ stroke: '#2A2B2B' }} width={42} />
                <YAxis yAxisId="right" orientation="right" tick={{ fill: '#888888', fontSize: 10 }} tickLine={false} axisLine={{ stroke: '#2A2B2B' }} width={42} />
                <Tooltip
                  contentStyle={{
                    background: '#0A0A0A',
                    border: '1px solid #2A2B2B',
                    borderRadius: '6px',
                    color: '#FEFEFE',
                    fontSize: '11px',
                  }}
                />
                <Line yAxisId="left" type="monotone" dataKey="altitude" stroke="#FF6363" strokeWidth={1.8} dot={false} name="Altitude(ft)" />
                <Line yAxisId="right" type="monotone" dataKey="groundSpeed" stroke="#888888" strokeWidth={1.6} dot={false} name="GS(kts)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      <div className="flex min-h-0 flex-col gap-3">
        <section className={REPORT_PANEL_CLASS}>
          <div className={REPORT_SECTION_LABEL_CLASS}>Information</div>
          <div className="mt-2 grid gap-1 text-[11px] text-[#888888]">
            <div className="flex items-center justify-between">
              <span>Pilot</span>
              <span className={REPORT_VALUE_CLASS}>{pilotName || '--'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Flight</span>
              <span className={REPORT_VALUE_CLASS}>{flightNumber}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Route</span>
              <span className={REPORT_VALUE_CLASS}>{departureIcao} → {arrivalIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Date</span>
              <span className={REPORT_VALUE_CLASS}>{flightDateText}</span>
            </div>
          </div>
        </section>
        <section className={REPORT_PANEL_CLASS}>
          <div className={REPORT_SECTION_LABEL_CLASS}>Time</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>Airborne</div>
              <div className={cn('mt-1', REPORT_VALUE_CLASS)}>{formatDuration(airborneSeconds)}</div>
            </div>
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>Block</div>
              <div className={cn('mt-1', REPORT_VALUE_CLASS)}>{formatDuration(blockSeconds)}</div>
            </div>
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>Scheduled</div>
              <div className={cn('mt-1', REPORT_VALUE_CLASS)}>{formatDuration(scheduledSeconds)}</div>
            </div>
            <div className={REPORT_CELL_CLASS}>
              <div className={REPORT_LABEL_CLASS}>Total</div>
              <div className={cn('mt-1', REPORT_VALUE_CLASS)}>{formatDuration(totalSeconds)}</div>
            </div>
          </div>
        </section>
        <section className={REPORT_PANEL_CLASS}>
          <div className={REPORT_SECTION_LABEL_CLASS}>Route</div>
          <div className="mt-2 grid gap-1 text-[11px] text-[#888888]">
            <div className="flex items-center justify-between">
              <span>Departure</span>
              <span className="text-right text-[#FEFEFE]">{departureAirportName ? `${departureAirportName} (${departureIcao})` : departureIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Arrival</span>
              <span className="text-right text-[#FEFEFE]">{arrivalAirportName ? `${arrivalAirportName} (${arrivalIcao})` : arrivalIcao}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Callsign</span>
              <span className={REPORT_VALUE_CLASS}>{callsign}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Flight Number</span>
              <span className={REPORT_VALUE_CLASS}>{flightNumber}</span>
            </div>
          </div>
          <div className="mt-2 rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-1.5 text-[10px] leading-4 text-[#FEFEFE]/80">
            {routeText}
          </div>
        </section>
        <section className={REPORT_PANEL_CLASS}>
          <div className={REPORT_SECTION_LABEL_CLASS}>Metar</div>
          <div className="mt-2 grid gap-2 text-[10px] leading-4 text-[#c7ceda]">
            <div className={REPORT_CELL_CLASS}>
              <div className={cn('mb-1', REPORT_LABEL_CLASS)}>{departureIcao}</div>
              <div className="font-mono text-[#FEFEFE]/85">{buildMockMetar(departureIcao, 'dep')}</div>
            </div>
            <div className={REPORT_CELL_CLASS}>
              <div className={cn('mb-1', REPORT_LABEL_CLASS)}>{arrivalIcao}</div>
              <div className="font-mono text-[#FEFEFE]/85">{buildMockMetar(arrivalIcao, 'arr')}</div>
            </div>
          </div>
        </section>

        <section className={REPORT_PANEL_CLASS}>
          <div className="flex items-center justify-between">
            <div className={REPORT_SECTION_LABEL_CLASS}>Log</div>
            <div className="font-mono text-[10px] text-[#888888]">{reportEvents.length} entries</div>
          </div>
          {reportEvents.length === 0 ? (
            <div className="mt-2 rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-2 text-[10px] text-[#888888]">暂无飞行日志。</div>
          ) : (
            <div className="mt-2 max-h-[220px] overflow-y-auto rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A] px-2 py-1.5">
              {reportEvents.map((event, index) => (
                <div key={`${event.timestamp}-${event.kind}-${index}`} className="relative pl-4">
                  <div className="absolute bottom-0 left-[4px] top-0 w-px bg-[#2A2B2B]" />
                  <span className="absolute left-0 top-[8px] h-2 w-2 rounded-full border border-[#FF6363]/40 bg-[#FF6363]/70" />
                  <div className={cn('pb-2', index < reportEvents.length - 1 && 'mb-1')}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] text-[#FEFEFE]/80">{event.kind}</span>
                      <span className="font-mono text-[10px] text-[#888888]">{formatHoverTime(event.timestamp, useUtcTime)} {useUtcTime ? 'UTC' : 'LT'}</span>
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

export function AcarsPage() {
  const navigate = useNavigate();
  const { dispatchedFlight, acarsActivated, clearDispatch, setCurrentAirportIcao } = useDispatchStore();
  const { status, aircraftData, error } = useSimConnectStore();
  const { flightData, events, isTracking, stopFlight, clearSession, refreshStatus } = useFlightStore();
  const authToken = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const timeDisplayMode = usePreferencesStore((state) => state.timeDisplayMode);
  const setTimeDisplayMode = usePreferencesStore((state) => state.setTimeDisplayMode);
  const initialSummaryState = readAcarsSummaryState(flightData?.id);
  const [animatedKey, setAnimatedKey] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(() => Boolean(flightData && !isTracking));
  const [uploadingPirep, setUploadingPirep] = useState(false);
  const [uploadMessage, setUploadMessage] = useState('');
  const [uploadSuccessModalOpen, setUploadSuccessModalOpen] = useState(false);
  const [uploadedPirepId, setUploadedPirepId] = useState<string | null>(null);
  const [autoUploadCountdown, setAutoUploadCountdown] = useState(() =>
    initialSummaryState?.deadlineAt ? Math.max(0, Math.ceil((initialSummaryState.deadlineAt - Date.now()) / 1000)) : 60
  );
  const [autoUploadCancelled, setAutoUploadCancelled] = useState(() => initialSummaryState?.cancelled ?? false);
  const [terminateConfirmOpen, setTerminateConfirmOpen] = useState(false);
  const [trackFocusAction, setTrackFocusAction] = useState<(() => void) | null>(null);
  const [trackFollowing, setTrackFollowing] = useState(true);
  const [leftHudCollapsed, setLeftHudCollapsed] = useState(false);
  const [arrivalAirportPosition, setArrivalAirportPosition] = useState<AirportPosition | null>(null);
  const [airportMetars, setAirportMetars] = useState<AirportMetarState>({
    departure: null,
    arrival: null,
    updatedAt: null,
    loading: false,
    error: null,
  });
  const [debugMockSession, setDebugMockSession] = useState<DebugMockReplaySession | null>(null);
  const [debugArrivingHold, setDebugArrivingHold] = useState(false);
  const previousEventCount = useRef(0);
  const autoStopInFlightRef = useRef(false);
  const journeyEteStateRef = useRef(createJourneyEteState());
  const useUtcTime = timeDisplayMode === 'utc';
  const debugReplayEnabled = Boolean(debugMockSession);
  const displayedFlightData = debugMockSession?.flightData ?? flightData;
  const displayedEvents = debugMockSession?.events ?? events;
  const displayedTracking = debugReplayEnabled ? true : isTracking;
  const hasActiveSession = displayedTracking || Boolean(displayedFlightData);
  const hasDispatchContext = debugReplayEnabled || (Boolean(dispatchedFlight) && acarsActivated);

  const acarsState: 'empty' | 'waiting' | 'live' =
    !hasDispatchContext && !hasActiveSession ? 'empty' : debugReplayEnabled ? 'live' : !aircraftData ? 'waiting' : 'live';

  const handleTrackFocusStateChange = useCallback((controller: { focus: () => void; following: boolean }) => {
    setTrackFocusAction(() => controller.focus);
    setTrackFollowing(controller.following);
  }, []);

  useEffect(() => {
    const shouldLoad =
      pilot?.username?.trim().toUpperCase() === 'CCA0002' &&
      authToken &&
      (() => {
        try {
          return localStorage.getItem('ciallo_debug_mock_replay') === '1';
        } catch {
          return false;
        }
      })();

    if (!shouldLoad) {
      setDebugMockSession(null);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const session = await loadDebugMockReplay(authToken);
        if (!cancelled) setDebugMockSession(session);
      } catch {
        if (!cancelled) setDebugMockSession(null);
      } finally {
        try {
          localStorage.removeItem('ciallo_debug_mock_replay');
        } catch {
          // ignore storage failures
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authToken, pilot?.username]);

  useEffect(() => {
    if (!hasDispatchContext && !hasActiveSession) return;
    const timer = window.setInterval(() => refreshStatus(), 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveSession, hasDispatchContext, refreshStatus]);

  useEffect(() => {
    if (displayedEvents.length > previousEventCount.current && displayedEvents.length > 0) {
      const nextKey = eventKey(displayedEvents[displayedEvents.length - 1]);
      setAnimatedKey(nextKey);
      const clearTimer = window.setTimeout(() => {
        setAnimatedKey((current) => (current === nextKey ? null : current));
      }, 2200);
      previousEventCount.current = displayedEvents.length;
      return () => window.clearTimeout(clearTimer);
    }

    previousEventCount.current = displayedEvents.length;
    return undefined;
  }, [displayedEvents]);

  const phase = displayedFlightData?.phase ?? 'Preflight';
  const telemetry = useMemo(() => {
    const phaseLabel = isArrivingPhase(phase) ? 'ARRIVED' : (PHASE_LABELS[phase] ?? phase);
    const latestPoint = displayedFlightData?.position_reports?.length
      ? displayedFlightData.position_reports[displayedFlightData.position_reports.length - 1]
      : null;
    const fallbackAltitude = latestPoint ? Number(latestPoint.altitude) : undefined;
    const fallbackGroundSpeed = latestPoint ? Number(latestPoint.ground_speed) : undefined;
    const fallbackHeading = latestPoint ? Number(latestPoint.heading) : undefined;
    const fallbackVerticalSpeed = latestPoint ? Number(latestPoint.vertical_speed) : undefined;
    const altitude = aircraftData?.altitude ?? fallbackAltitude;
    const groundSpeed = aircraftData?.ground_speed ?? fallbackGroundSpeed;
    const heading = aircraftData?.heading ?? fallbackHeading;
    const verticalSpeed = aircraftData?.vertical_speed ?? fallbackVerticalSpeed;
    return {
      phase: phaseLabel,
      flightLevel: formatFlightLevel(altitude),
      groundSpeed: groundSpeed == null ? '--' : `${Math.round(groundSpeed)} kt`,
      heading: formatHeading(heading),
      verticalSpeed:
        verticalSpeed == null
          ? '--'
          : `${verticalSpeed >= 0 ? '+' : ''}${Math.round(verticalSpeed)} fpm`,
    };
  }, [aircraftData, displayedFlightData?.position_reports, phase]);

  const departureIcao = (displayedFlightData?.departure_icao || dispatchedFlight?.departureIcao || '----').toUpperCase();
  const arrivalIcao = (displayedFlightData?.arrival_icao || dispatchedFlight?.arrivalIcao || '----').toUpperCase();

  useEffect(() => {
    if (departureIcao.length !== 4 || arrivalIcao.length !== 4 || departureIcao === '----' || arrivalIcao === '----') {
      setAirportMetars({ departure: null, arrival: null, updatedAt: null, loading: false, error: null });
      return;
    }

    let cancelled = false;
    const loadMetars = async () => {
      setAirportMetars((current) => ({ ...current, loading: true, error: null }));
      try {
        const [departure, arrival] = await Promise.all([
          fetchMetarByIcao(departureIcao),
          fetchMetarByIcao(arrivalIcao),
        ]);
        if (cancelled) return;
        setAirportMetars({
          departure,
          arrival,
          updatedAt: Date.now(),
          loading: false,
          error: null,
        });
      } catch (error) {
        if (cancelled) return;
        setAirportMetars((current) => ({
          ...current,
          loading: false,
          error: error instanceof Error ? error.message : 'METAR 查询失败',
        }));
      }
    };

    void loadMetars();
    const timer = window.setInterval(loadMetars, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [arrivalIcao, departureIcao]);

  useEffect(() => {
    let cancelled = false;
    const loadArrivalPosition = async () => {
      if (arrivalIcao.length !== 4 || arrivalIcao === '----') {
        setArrivalAirportPosition(null);
        return;
      }
      const position = await fetchAirportPositionByIcao(arrivalIcao);
      if (!cancelled) setArrivalAirportPosition(position);
    };
    void loadArrivalPosition();
    return () => {
      cancelled = true;
    };
  }, [arrivalIcao]);

  const journeyProgress = useMemo(() => {
    const totalDistanceNm =
      typeof dispatchedFlight?.distanceNm === 'number' && dispatchedFlight.distanceNm > 0
        ? dispatchedFlight.distanceNm
        : typeof displayedFlightData?.distance === 'number' && displayedFlightData.distance > 0
          ? displayedFlightData.distance
          : null;
    const latestReport = displayedFlightData?.position_reports?.length
      ? displayedFlightData.position_reports[displayedFlightData.position_reports.length - 1]
      : undefined;
    const currentPosition =
      aircraftData && Number.isFinite(aircraftData.latitude) && Number.isFinite(aircraftData.longitude)
        ? { lat: aircraftData.latitude, lon: aircraftData.longitude }
        : latestReport && Number.isFinite(latestReport.latitude) && Number.isFinite(latestReport.longitude)
          ? { lat: latestReport.latitude, lon: latestReport.longitude }
          : null;

    if (!totalDistanceNm || !currentPosition || !arrivalAirportPosition) {
      return {
        progress: null,
        remainingDistanceNm: null,
        remainingSeconds: null,
      };
    }

    const remainingDistanceNm = Math.min(totalDistanceNm, haversineDistanceNm(currentPosition, arrivalAirportPosition));
    const progress = 1 - remainingDistanceNm / totalDistanceNm;
    const scheduledSeconds = parseDurationTextToSeconds(dispatchedFlight?.estimatedTime);
    const latestReportTimeMs =
      typeof latestReport?.timestamp === 'string'
        ? new Date(latestReport.timestamp).getTime()
        : null;
    const timestampMs =
      typeof aircraftData?.timestamp === 'number' && Number.isFinite(aircraftData.timestamp)
        ? aircraftData.timestamp
        : latestReportTimeMs != null && Number.isFinite(latestReportTimeMs)
          ? latestReportTimeMs
          : Date.now();
    const routeKey = `${dispatchedFlight?.departureIcao ?? displayedFlightData?.departure_icao ?? '----'}-${dispatchedFlight?.arrivalIcao ?? displayedFlightData?.arrival_icao ?? '----'}-${Math.round(totalDistanceNm)}`;
    const remainingSeconds = estimateJourneyRemainingSeconds(
      {
        phase,
        routeKey,
        totalDistanceNm,
        remainingDistanceNm,
        scheduledSeconds,
        timestampMs,
      },
      journeyEteStateRef.current,
    );

    return {
      progress,
      remainingDistanceNm,
      remainingSeconds,
    };
  }, [
    aircraftData,
    arrivalAirportPosition,
    dispatchedFlight?.distanceNm,
    dispatchedFlight?.estimatedTime,
    dispatchedFlight?.arrivalIcao,
    dispatchedFlight?.departureIcao,
    displayedFlightData?.distance,
    displayedFlightData?.arrival_icao,
    displayedFlightData?.departure_icao,
    displayedFlightData?.position_reports,
    phase,
  ]);

  useEffect(() => {
    if (debugReplayEnabled) return;
    if (!isTracking || !flightData) return;
    if (autoStopInFlightRef.current) return;

    // The backend only enters Arriving after the aircraft is stopped on stand
    // with engines shut down, so trust that terminal phase even if the live
    // SimConnect snapshot is briefly stale or unavailable.
    const phaseReached = isArrivingPhase(flightData.phase) || isArrivingPhase(phase);
    if (!phaseReached) return;
    if (debugArrivingHold) {
      const timer = window.setTimeout(() => setDebugArrivingHold(false), 2000);
      return () => window.clearTimeout(timer);
    }

    autoStopInFlightRef.current = true;
    void (async () => {
      try {
        const stoppedData = await stopFlight();
        if (stoppedData) {
          const deadlineAt = Date.now() + 60_000;
          writeAcarsSummaryState(stoppedData.id, { deadlineAt, cancelled: false });
          setShowSummary(true);
          setAutoUploadCountdown(60);
          setAutoUploadCancelled(false);
        }
      } finally {
        autoStopInFlightRef.current = false;
      }
    })();
  }, [debugArrivingHold, debugReplayEnabled, flightData, isTracking, phase, stopFlight]);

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
      clearAcarsSummaryState();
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
  };

  const handleConfirmTerminateFlight = async () => {
    setTerminateConfirmOpen(false);
    // Ensure backend flight tracker is cleared as well.
    try {
      await stopFlight();
    } catch {
      // ignore when no backend flight is active
    }
    if (authToken) {
      try {
        const response = await apiRequest<{ current_airport_icao?: string | null }>('/api/dispatch/current', {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
        });
        if (response.current_airport_icao) {
          setCurrentAirportIcao(response.current_airport_icao);
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setUploadMessage(`本地已终止，但云端签派删除失败：${detail}`);
      }
    }
    clearSession();
    clearDispatch();
    clearAcarsSummaryState();
    setShowSummary(false);
    setUploadMessage('');
    if (!authToken) setUploadMessage('');
    setUploadSuccessModalOpen(false);
    setUploadedPirepId(null);
    setAutoUploadCancelled(false);
    setAutoUploadCountdown(60);
    navigate('/');
  };

  const handleDebugArriving = () => {
    if (debugReplayEnabled || !isTracking || !flightData) return;
    if (autoStopInFlightRef.current) return;
    setUploadMessage('');
    setDebugArrivingHold(true);
    void (async () => {
      try {
        await invoke('debug_force_arriving');
        await refreshStatus();
      } catch (error) {
        setDebugArrivingHold(false);
        const detail = error instanceof Error ? error.message : String(error);
        setUploadMessage(`DEBUG ARRIVING 失败：${detail}`);
      }
    })();
  };

  useEffect(() => {
    if (!uploadSuccessModalOpen) return;
    const timer = window.setTimeout(() => {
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
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [clearSession, navigate, uploadSuccessModalOpen, uploadedPirepId]);

  const summaryVisible = !!flightData && !isTracking && showSummary;

  useEffect(() => {
    if (!flightData || isTracking || showSummary) return;
    setShowSummary(true);
    const stored = readAcarsSummaryState(flightData.id);
    if (stored?.cancelled) {
      setAutoUploadCancelled(true);
      return;
    }
    if (stored?.deadlineAt) {
      setAutoUploadCountdown(Math.max(0, Math.ceil((stored.deadlineAt - Date.now()) / 1000)));
    }
  }, [flightData, isTracking, showSummary]);

  const handleCancelAutoUpload = () => {
    setAutoUploadCancelled(true);
    writeAcarsSummaryState(flightData?.id, { deadlineAt: null, cancelled: true });
  };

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
      <div className="hidden mb-2.5 items-start justify-between gap-4">
        <div>
          <p className="text-[10px] uppercase tracking-[0.24em] text-[#666666]">ACARS</p>
          <h1 className="mt-1.5 text-[18px] font-medium text-white">SimConnect Event Console</h1>
          <p className="mt-1 text-[12px] text-[#888888]">与模拟飞行实时通信，监听飞行事件并生成按时间轴写入的飞行日志。</p>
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
              onClick={handleCancelAutoUpload}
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
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-[12px] border border-white/[0.06] shadow-[0_18px_42px_rgba(0,0,0,0.32)]">
        <TrackMap
          points={displayedFlightData?.position_reports ?? []}
          useUtcTime={useUtcTime}
          simconnectStatus={status}
          simconnectError={error}
          showFollowButton={false}
          onFollowTrackStateChange={handleTrackFocusStateChange}
          className="h-full min-h-0 rounded-[12px] border-0 shadow-none"
        />
        <div className="pointer-events-none absolute inset-0 z-[1250] p-3 md:p-4">
          <div
            className="relative grid h-full min-h-0 transition-[grid-template-columns,column-gap] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              gridTemplateColumns: leftHudCollapsed ? '0px minmax(0,1fr)' : '310px minmax(0,1fr)',
              columnGap: leftHudCollapsed ? '0px' : '0.625rem',
            }}
          >
        <div
          className="relative min-h-0 overflow-visible rounded-[12px] bg-transparent"
        >
          <div
            className="group relative h-full min-h-0 overflow-visible rounded-[12px] bg-transparent will-change-transform"
            style={{
              width: 310,
              opacity: leftHudCollapsed ? 0 : 1,
              filter: leftHudCollapsed ? 'blur(1px)' : 'blur(0px)',
              pointerEvents: leftHudCollapsed ? 'none' : 'auto',
              transform: leftHudCollapsed ? 'translate3d(-328px,0,0)' : 'translate3d(0,0,0)',
              transition:
                'transform 520ms cubic-bezier(0.22,1,0.36,1), opacity 260ms ease-out, filter 520ms cubic-bezier(0.22,1,0.36,1)',
            }}
          >
          <button
            type="button"
            onClick={() => setLeftHudCollapsed(true)}
            className="pointer-events-auto absolute -right-3 top-1/2 z-[1300] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-black/55 text-[#dce6f3] opacity-0 shadow-[0_10px_24px_rgba(0,0,0,0.36)] backdrop-blur-md transition-[opacity,transform,background-color] duration-200 ease-out hover:bg-white/[0.08] group-hover:translate-x-0.5 group-hover:opacity-100 focus-visible:opacity-100"
            title="收起左侧信息"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <div className="h-full min-h-0 overflow-hidden rounded-[12px]">
            <div className="h-full min-h-0 space-y-2.5 overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
          <DataPanel
            title="Flight"
            action={
              displayedTracking || Boolean(displayedFlightData) ? (
                <div className="flex items-center gap-1.5">
                  {isTracking && !debugReplayEnabled ? (
                    <button
                      type="button"
                      onClick={handleDebugArriving}
                      className="pointer-events-auto rounded-[7px] border border-cyan-300/25 bg-cyan-300/10 px-2 py-0.5 text-[10px] text-cyan-100 transition-colors hover:bg-cyan-300/16"
                    >
                      DEBUG ARRIVING
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setTerminateConfirmOpen(true)}
                    className="pointer-events-auto rounded-[7px] border border-rose-300/25 bg-rose-300/12 px-2 py-0.5 text-[10px] text-rose-100 transition-colors hover:bg-rose-300/18"
                  >
                    终止本次航班
                  </button>
                </div>
              ) : null
            }
            className="pointer-events-auto bg-[rgba(16,16,16,0.56)] shadow-[0_10px_26px_rgba(0,0,0,0.36),inset_0_0_0_1px_rgba(255,255,255,0.12)] backdrop-blur-xl"
          >
            <div className="rounded-[9px] border border-white/[0.08] bg-black/20 px-2.5 py-2.5">
              <div className="flex items-center justify-between">
                <div className="font-mono text-[12px] text-white">
                  {displayedFlightData?.flight_number ?? dispatchedFlight?.selectedFlight.flightNumber ?? 'NO-FLIGHT'}
                </div>
                <span className={cn('rounded-full border px-1.5 py-0.5 text-[9px]', phaseTone(phase))}>{telemetry.phase}</span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[#8e8e8e]">
                <span>{displayedFlightData?.departure_icao ?? dispatchedFlight?.departureIcao ?? '----'}</span>
                <span className="text-[#5a5a5a]">→</span>
                <span>{displayedFlightData?.arrival_icao ?? dispatchedFlight?.arrivalIcao ?? '----'}</span>
              </div>
              <div className="mt-1 text-[11px] text-[#6f6f6f]">
                {displayedFlightData?.environment?.aircraft_type || dispatchedFlight?.selectedAircraftType || displayedFlightData?.aircraft_icao || 'Waiting for aircraft'}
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

          <WeatherPanel
            departureIcao={departureIcao}
            arrivalIcao={arrivalIcao}
            metar={airportMetars}
            departureRunway={dispatchedFlight?.departureRunway}
            arrivalRunway={dispatchedFlight?.arrivalRunway}
          />

          <DataPanel
            title="Dispatch Info"
            className="pointer-events-auto bg-[rgba(16,16,16,0.56)] shadow-[0_10px_26px_rgba(0,0,0,0.36),inset_0_0_0_1px_rgba(255,255,255,0.12)] backdrop-blur-xl"
          >
            {dispatchedFlight ? (
              <div className="rounded-[9px] border border-white/[0.08] bg-black/20 px-2.5 py-2">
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
                    <span className="text-[#7a7a7a]">预计时间</span>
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
                <div className="mt-2 rounded-[8px] border border-white/[0.08] bg-black/25 px-2 py-1.5 text-[10px] leading-4 text-[#d3dbe8]">
                  {dispatchedFlight.route}
                </div>
              </div>
            ) : (
              <div className="rounded-[9px] border border-white/[0.08] bg-black/20 px-2.5 py-2 text-[10px] leading-4 text-[#7f8896]">
                Waiting for dispatch context.
              </div>
            )}
          </DataPanel>
          </div>
        </div>
        </div>
        </div>
        {leftHudCollapsed ? (
          <button
            type="button"
            onClick={() => setLeftHudCollapsed(false)}
            className="pointer-events-auto absolute left-0 top-1/2 z-[1300] flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-black/55 text-[#dce6f3] shadow-[0_10px_24px_rgba(0,0,0,0.36)] backdrop-blur-md transition-[transform,background-color,box-shadow] duration-200 ease-out hover:translate-x-0.5 hover:bg-white/[0.08] hover:shadow-[0_12px_28px_rgba(0,0,0,0.42)]"
            title="展开左侧信息"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        ) : null}

        <div
          className="pointer-events-none flex h-full min-h-0 flex-col items-end justify-end gap-2.5"
        >
          {acarsState === 'waiting' ? (
            <div className="pointer-events-auto w-full max-w-[520px]">
              <WaitingState />
            </div>
          ) : (
            <>
              {trackFocusAction ? (
                <button
                  type="button"
                  onClick={trackFocusAction}
                  className={cn(
                    'pointer-events-auto mr-1 inline-flex self-end rounded-[8px] border px-2 py-1 text-[10px] backdrop-blur-sm transition-colors',
                    trackFollowing
                      ? 'border-cyan-300/30 bg-cyan-300/12 text-cyan-100'
                      : 'border-white/[0.14] bg-black/45 text-[#c9d0db] hover:bg-black/60'
                  )}
                  title={trackFollowing ? '自动追焦已开启' : '回到航迹焦点并开启自动追焦'}
                >
                  <LocateFixed className="h-3.5 w-3.5" />
                </button>
              ) : null}
              <JourneyProgressPanel
                departureIcao={departureIcao}
                arrivalIcao={arrivalIcao}
                progress={journeyProgress.progress}
                remainingDistanceNm={journeyProgress.remainingDistanceNm}
                remainingSeconds={journeyProgress.remainingSeconds}
                telemetry={telemetry}
                className={cn(
                  'transition-[max-width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  leftHudCollapsed ? 'max-w-[2000px]' : 'max-w-[920px]'
                )}
              />
              <TerminalPanel
                events={displayedEvents}
                animatedKey={animatedKey}
                useUtcTime={useUtcTime}
                onToggleUtcTime={() => setTimeDisplayMode(useUtcTime ? 'local' : 'utc')}
                className={cn(
                  'pointer-events-auto h-[40%] min-h-[300px] w-full border border-white/[0.08] bg-[rgba(12,12,12,0.54)] shadow-[0_16px_36px_rgba(0,0,0,0.38),inset_0_0_0_1px_rgba(255,255,255,0.08)] backdrop-blur-xl transition-[max-width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  leftHudCollapsed ? 'max-w-[2000px]' : 'max-w-[920px]'
                )}
              />
            </>
          )}
        </div>
      </div>
        </div>
      </div>
      )}

      {terminateConfirmOpen ? (
        <div className="codex-fade-in fixed inset-0 z-[1450] flex items-center justify-center bg-black/48 backdrop-blur-[2px]">
          <div className="codex-pop-in w-[min(92vw,460px)] rounded-[12px] border border-white/[0.08] bg-[#151515] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#6b7280]">Flight Abort</div>
            <div className="mt-2 text-[14px] text-[#e5e7eb]">确认要终止吗？本次飞行记录将不会保存。</div>
            <div className="mt-2 text-[11px] leading-5 text-[#97a0af]">
              航班若正常到达机位并关闭发动机后，会自动结束并上传报告，无需手动终止。
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                onClick={() => setTerminateConfirmOpen(false)}
                className="rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] text-[#d9e0eb] hover:bg-white/[0.08]"
              >
                取消
              </button>
              <button
                onClick={() => void handleConfirmTerminateFlight()}
                className="rounded-[8px] border border-rose-300/30 bg-rose-300/14 px-3 py-1.5 text-[11px] text-rose-100 hover:bg-rose-300/20"
              >
                确认终止
              </button>
            </div>
          </div>
        </div>
      ) : null}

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
