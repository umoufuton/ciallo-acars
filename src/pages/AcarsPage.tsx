import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useSimConnectStore } from '@/stores/simconnect';
import { useFlightStore, type FlightEvent } from '@/stores/flight';
import { Copy, Check } from 'lucide-react';

// ── Connection status badge ───────────────────────────────────────────────────

function StatusDot({ connected }: { connected: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn(
        'inline-block w-2 h-2 rounded-full',
        connected ? 'bg-green-500' : 'bg-gray-300'
      )} />
      <span className={cn('text-xs font-medium', connected ? 'text-green-600' : 'text-gray-400')}>
        {connected ? '已连接' : '未连接'}
      </span>
    </span>
  );
}

// ── Phase label map ───────────────────────────────────────────────────────────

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

const PHASE_COLORS: Record<string, string> = {
  Preflight: 'bg-gray-100 text-gray-600',
  PushingBack: 'bg-yellow-50 text-yellow-700',
  TaxiingOut: 'bg-yellow-50 text-yellow-700',
  TakingOff: 'bg-blue-50 text-blue-700',
  Climbing: 'bg-blue-50 text-blue-700',
  Cruising: 'bg-green-50 text-green-700',
  Descending: 'bg-orange-50 text-orange-700',
  Approaching: 'bg-orange-50 text-orange-700',
  TaxiingIn: 'bg-purple-50 text-purple-700',
  Arriving: 'bg-gray-100 text-gray-600',
};

// ── Event kind icon/color ─────────────────────────────────────────────────────

function eventStyle(kind: string): { dot: string; label: string } {
  if (kind === 'PHASE_CHANGE') return { dot: 'bg-blue-400', label: '阶段变更' };
  if (kind === 'TOUCHDOWN') return { dot: 'bg-green-500', label: '接地' };
  if (kind === 'LANDED') return { dot: 'bg-green-600', label: '落地' };
  if (kind === 'FINAL_APPROACH') return { dot: 'bg-blue-300', label: '最终进近' };
  if (kind === 'ENGINE_START') return { dot: 'bg-emerald-400', label: '发动机启动' };
  if (kind === 'ENGINE_SHUTDOWN') return { dot: 'bg-gray-400', label: '发动机关闭' };
  if (kind === 'EXCESSIVE_BANK_ANGLE') return { dot: 'bg-red-500', label: '坡度超限' };
  if (kind === 'EXCESSIVE_PITCH_ANGLE') return { dot: 'bg-red-500', label: '俯仰超限' };
  if (kind === 'SLEW_MODE') return { dot: 'bg-orange-400', label: '位移模式' };
  if (kind === 'MID_AIR_REFUELING') return { dot: 'bg-purple-400', label: '空中加油' };
  if (kind === 'GEAR_DOWN') return { dot: 'bg-blue-400', label: '起落架放下' };
  if (kind === 'GEAR_UP') return { dot: 'bg-blue-400', label: '起落架收起' };
  if (kind === 'FLAPS_CHANGED') return { dot: 'bg-sky-400', label: '襟翼变化' };
  if (kind === 'LANDING_LIGHTS_ON') return { dot: 'bg-yellow-400', label: '着陆灯开' };
  if (kind === 'LANDING_LIGHTS_OFF') return { dot: 'bg-gray-300', label: '着陆灯关' };
  if (kind === 'STROBE_ON') return { dot: 'bg-yellow-300', label: '频闪灯开' };
  if (kind === 'STROBE_OFF') return { dot: 'bg-gray-300', label: '频闪灯关' };
  if (kind === 'PAUSE') return { dot: 'bg-gray-400', label: '暂停' };
  if (kind === 'UNPAUSE') return { dot: 'bg-gray-400', label: '继续' };
  if (kind === 'CRASH') return { dot: 'bg-red-600', label: '坠机' };
  return { dot: 'bg-gray-300', label: kind };
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

// ── Event log row ─────────────────────────────────────────────────────────────

function EventRow({ event }: { event: FlightEvent }) {
  const { dot, label } = eventStyle(event.kind);
  return (
    <div className="flex items-start gap-3 py-2.5 border-b border-gray-100 last:border-0">
      <span className="mt-1.5 flex-shrink-0">
        <span className={cn('inline-block w-2 h-2 rounded-full', dot)} />
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-gray-500">{label}</span>
          <span className="text-xs text-gray-400">{formatTime(event.timestamp)}</span>
        </div>
        <p className="text-sm text-gray-700 mt-0.5 leading-snug">{event.description}</p>
      </div>
    </div>
  );
}

// ── Start flight modal ────────────────────────────────────────────────────────

function StartFlightModal({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ flightNumber: '', departureIcao: '', arrivalIcao: '', cruiseAlt: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const startFlight = useFlightStore((s) => s.startFlight);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await startFlight({
        flightNumber: form.flightNumber,
        departureIcao: form.departureIcao.toUpperCase(),
        arrivalIcao: form.arrivalIcao.toUpperCase(),
        plannedCruiseAltitude: parseFloat(form.cruiseAlt) || 0,
      });
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/20 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-white rounded-2xl border border-gray-200 p-6 w-96 shadow-lg" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-semibold text-gray-900 mb-4">开始新飞行</h3>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Field label="航班号" value={form.flightNumber} onChange={(v) => setForm({ ...form, flightNumber: v })} placeholder="CA1234" />
          <Field label="出发机场" value={form.departureIcao} onChange={(v) => setForm({ ...form, departureIcao: v })} placeholder="ZBAA" />
          <Field label="目的机场" value={form.arrivalIcao} onChange={(v) => setForm({ ...form, arrivalIcao: v })} placeholder="ZSPD" />
          <Field label="巡航高度 (ft)" value={form.cruiseAlt} onChange={(v) => setForm({ ...form, cruiseAlt: v })} placeholder="35000" />
          {error && <p className="text-xs text-red-500">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="flex-1 px-4 py-2 text-sm text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors">取消</button>
            <button type="submit" disabled={loading} className="flex-1 px-4 py-2 text-sm text-white bg-[#3370FF] rounded-lg hover:bg-blue-600 transition-colors disabled:opacity-50">
              {loading ? '启动中...' : '开始'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div>
      <label className="block text-xs text-gray-500 mb-1">{label}</label>
      <input
        className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-blue-400 transition-colors"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required
      />
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export function AcarsPage() {
  const { status, aircraftData } = useSimConnectStore();
  const { flightData, events, isTracking, stopFlight, refreshStatus } = useFlightStore();
  const [showModal, setShowModal] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [copied, setCopied] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  const connected = status === 'connected';

  // Auto-scroll event log to bottom
  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [events]);

  // Poll flight status every 2s while tracking
  useEffect(() => {
    if (!isTracking) return;
    const id = setInterval(() => refreshStatus(), 2000);
    return () => clearInterval(id);
  }, [isTracking, refreshStatus]);

  const handleStop = async () => {
    setStopping(true);
    try {
      await stopFlight();
    } finally {
      setStopping(false);
    }
  };

  const handleCopyLog = async () => {
    if (!flightData) return;
    const json = JSON.stringify(flightData, null, 2);
    await navigator.clipboard.writeText(json);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const phase = flightData?.phase ?? 'Preflight';
  const phaseLabel = PHASE_LABELS[phase] ?? phase;
  const phaseColor = PHASE_COLORS[phase] ?? 'bg-gray-100 text-gray-600';
  const isLanded = flightData?.landing_vs != null;

  return (
    <div className="p-8 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">ACARS 监控</h1>
          <p className="text-sm text-gray-400 mt-0.5">实时飞行数据与事件日志</p>
        </div>
        <div className="flex items-center gap-3">
          <StatusDot connected={connected} />
          {!isTracking ? (
            <>
              <button
                onClick={() => setShowModal(true)}
                disabled={!connected}
                className="px-4 py-2 text-sm text-white bg-[#3370FF] rounded-lg hover:bg-blue-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                开始飞行
              </button>
              {flightData && (
                <button
                  onClick={handleCopyLog}
                  className="px-4 py-2 text-sm text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors flex items-center gap-2"
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4 text-green-600" />
                      已复制
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      复制日志
                    </>
                  )}
                </button>
              )}
            </>
          ) : (
            <button
              onClick={handleStop}
              disabled={stopping}
              className="px-4 py-2 text-sm text-white bg-red-500 rounded-lg hover:bg-red-600 transition-colors disabled:opacity-50"
            >
              {stopping ? '停止中...' : '结束飞行'}
            </button>
          )}
        </div>
      </div>

      {/* Flight info card */}
      {flightData ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-6 mb-4">
          <div className="flex items-start justify-between mb-5">
            <div>
              <div className="flex items-center gap-3">
                <span className="text-2xl font-bold text-gray-900">{flightData.flight_number}</span>
                <span className={cn('text-xs font-medium px-2 py-0.5 rounded-full', phaseColor)}>{phaseLabel}</span>
              </div>
              <div className="flex items-center gap-2 mt-1 text-sm text-gray-500">
                <span>{flightData.departure_icao}</span>
                <span className="text-gray-300">→</span>
                <span>{flightData.arrival_icao}</span>
                <span className="text-gray-300">·</span>
                <span>{flightData.environment?.aircraft_type || flightData.aircraft_icao}</span>
                {isLanded && (
                  <>
                    <span className="text-gray-300">·</span>
                    <span className={cn(
                      'text-xs font-semibold px-2 py-0.5 rounded-full',
                      Math.abs(flightData.landing_vs!) < 200 ? 'bg-green-100 text-green-700' :
                      Math.abs(flightData.landing_vs!) < 400 ? 'bg-yellow-100 text-yellow-700' :
                      'bg-red-100 text-red-700'
                    )}>
                      {flightData.landing_vs!.toFixed(0)} fpm
                    </span>
                    {flightData.landing_g != null && (
                      <span className={cn(
                        'text-xs font-semibold px-2 py-0.5 rounded-full',
                        flightData.landing_g < 1.8 ? 'bg-green-100 text-green-700' :
                        flightData.landing_g < 2.2 ? 'bg-yellow-100 text-yellow-700' :
                        'bg-red-100 text-red-700'
                      )}>
                        {flightData.landing_g.toFixed(2)}G
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Real-time data (when tracking) */}
          {isTracking && aircraftData && (
            <div className="grid grid-cols-4 gap-4 mb-5 pb-5 border-b border-gray-100">
              <Stat label="高度" value={`${aircraftData.altitude.toFixed(0)} ft`} />
              <Stat label="地速" value={`${aircraftData.ground_speed.toFixed(0)} kt`} />
              <Stat label="燃油消耗" value={`${flightData.fuel_used.toFixed(0)} lbs`} />
              <Stat label="垂直速度" value={`${aircraftData.vertical_speed >= 0 ? '+' : ''}${aircraftData.vertical_speed.toFixed(0)} fpm`} />
            </div>
          )}

          {/* Summary stats */}
          <div className="grid grid-cols-4 gap-4">
            <Stat label="最大高度" value={flightData.max_altitude > 0 ? `${flightData.max_altitude.toFixed(0)} ft` : '—'} />
            <Stat label="巡航高度" value={flightData.planned_cruise_altitude > 0 ? `${flightData.planned_cruise_altitude.toFixed(0)} ft` : '—'} />
            <Stat label="实际巡航" value={flightData.cruise_altitude > 0 ? `${flightData.cruise_altitude.toFixed(0)} ft` : '—'} />
            <Stat label="总燃油消耗" value={flightData.fuel_used > 0 ? `${flightData.fuel_used.toFixed(0)} lbs` : '—'} />
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 p-10 mb-4 flex flex-col items-center justify-center text-center">
          <div className="w-12 h-12 rounded-full bg-gray-100 flex items-center justify-center mb-3">
            <svg className="w-6 h-6 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
            </svg>
          </div>
          <p className="text-sm font-medium text-gray-500">暂无飞行记录</p>
          <p className="text-xs text-gray-400 mt-1">{connected ? '点击"开始飞行"以开始记录' : '请先连接模拟器'}</p>
        </div>
      )}

      {/* Event log */}
      <div className="bg-white rounded-2xl border border-gray-200">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h2 className="text-sm font-semibold text-gray-900">事件日志</h2>
          <span className="text-xs text-gray-400">{events.length} 条记录</span>
        </div>
        <div ref={logRef} className="overflow-y-auto max-h-[420px] px-6">
          {events.length === 0 ? (
            <div className="py-10 text-center text-sm text-gray-400">暂无事件</div>
          ) : (
            [...events].reverse().map((ev, i) => <EventRow key={i} event={ev} />)
          )}
        </div>
      </div>

      {showModal && <StartFlightModal onClose={() => setShowModal(false)} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-gray-400 mb-0.5">{label}</div>
      <div className="text-sm font-semibold text-gray-800">{value}</div>
    </div>
  );
}
