import type { FlightEvent } from '@/stores/flight';

export function eventTone(kind: string) {
  if (kind === 'METADATA') return { dot: 'bg-violet-300', label: 'Metadata' };
  if (kind === 'PHASE_CHANGE') return { dot: 'bg-sky-400', label: '阶段切换' };
  if (kind === 'LIFTOFF') return { dot: 'bg-cyan-300', label: '离地' };
  if (kind === 'BOUNCE') return { dot: 'bg-amber-300', label: '弹跳' };
  if (kind === 'TOUCHDOWN') return { dot: 'bg-emerald-400', label: '接地' };
  if (kind === 'LANDED') return { dot: 'bg-emerald-500', label: '落地' };
  if (kind === 'DIVERTED') return { dot: 'bg-orange-400', label: '备降' };
  if (kind === 'FINAL_APPROACH') return { dot: 'bg-amber-300', label: '进近' };
  if (kind === 'ENGINE_START') return { dot: 'bg-lime-400', label: '引擎启动' };
  if (kind === 'ENGINE_SHUTDOWN') return { dot: 'bg-neutral-400', label: '引擎关闭' };
  if (kind === 'TAXI_OVERSPEED') return { dot: 'bg-orange-400', label: '滑行超速' };
  if (kind === 'LOW_ALTITUDE_SPEED_EXCEEDED') return { dot: 'bg-orange-400', label: '低空超速' };
  if (kind === 'LIGHTS_BELOW10000') return { dot: 'bg-orange-300', label: '低空灯光异常' };
  if (kind === 'VERTICAL_SPEED_EXCEEDED') return { dot: 'bg-orange-400', label: '垂直速度超限' };
  if (kind === 'OVERSPEED') return { dot: 'bg-rose-400', label: '超速' };
  if (kind === 'STALL_WARNING') return { dot: 'bg-rose-500', label: '失速警告' };
  if (kind === 'G_FORCE_EXCEEDED') return { dot: 'bg-rose-400', label: 'G 值超限' };
  if (kind === 'EXCESSIVE_BANK_ANGLE') return { dot: 'bg-orange-400', label: '坡度超限' };
  if (kind === 'EXCESSIVE_PITCH_ANGLE') return { dot: 'bg-orange-400', label: '俯仰超限' };
  if (kind === 'FLAP_OVERSPEED') return { dot: 'bg-rose-400', label: '襟翼超速' };
  if (kind === 'GEAR_OVERSPEED') return { dot: 'bg-rose-400', label: '起落架超速' };
  if (kind === 'RUNWAY_EXCURSION') return { dot: 'bg-rose-500', label: '偏离跑道' };
  if (kind === 'TAKEOFF_RECONTACT') return { dot: 'bg-orange-400', label: '起飞二次接地' };
  if (kind === 'UNSTABLE_APPROACH') return { dot: 'bg-rose-400', label: '不稳定进近' };
  if (kind === 'LOW_ALTITUDE_HIGH_DESCENT_RATE') return { dot: 'bg-rose-400', label: '低空大下降率' };
  if (kind === 'LOW_ALTITUDE_HIGH_BANK_ANGLE') return { dot: 'bg-orange-400', label: '低空大坡度' };
  if (kind === 'APPROACH_HIGH_SPEED') return { dot: 'bg-orange-400', label: '进近速度过快' };
  if (kind === 'LANDING_GEAR_NOT_DOWN') return { dot: 'bg-rose-500', label: '未放起落架' };
  if (kind === 'LANDING_FLAPS_ABNORMAL') return { dot: 'bg-orange-400', label: '着陆襟翼异常' };
  if (kind === 'HARD_LANDING') return { dot: 'bg-rose-400', label: '重着陆' };
  if (kind === 'TOO_LIGHT_LANDING') return { dot: 'bg-orange-300', label: '接地过轻' };
  if (kind === 'TOUCHDOWN_ATTITUDE_ABNORMAL') return { dot: 'bg-orange-400', label: '接地姿态异常' };
  if (kind === 'GEAR_DOWN') return { dot: 'bg-sky-300', label: '起落架放下' };
  if (kind === 'GEAR_UP') return { dot: 'bg-sky-300', label: '起落架收起' };
  if (kind === 'FLAPS_CHANGED') return { dot: 'bg-cyan-300', label: '襟翼变化' };
  if (kind === 'PUSHBACK_BEACON_LIGHT') return { dot: 'bg-yellow-200', label: '推出 Beacon' };
  if (kind === 'LANDING_LIGHTS_ON') return { dot: 'bg-yellow-300', label: '着陆灯开' };
  if (kind === 'LANDING_LIGHTS_OFF') return { dot: 'bg-neutral-300', label: '着陆灯关' };
  if (kind === 'STROBE_ON') return { dot: 'bg-yellow-200', label: '频闪灯开' };
  if (kind === 'STROBE_OFF') return { dot: 'bg-neutral-300', label: '频闪灯关' };
  if (kind === 'PAUSE') return { dot: 'bg-neutral-400', label: '暂停' };
  if (kind === 'UNPAUSE') return { dot: 'bg-neutral-400', label: '继续' };
  if (kind === 'SLEW_MODE') return { dot: 'bg-orange-400', label: 'Slew' };
  if (kind === 'MID_AIR_REFUELING') return { dot: 'bg-fuchsia-400', label: '空中加油' };
  if (kind === 'REVERSE_NOT_STOWED_LOW_SPEED') return { dot: 'bg-orange-400', label: '低速未收反推' };
  if (kind === 'PLANNED_CRUISE_ALTITUDE_CHANGED') return { dot: 'bg-sky-300', label: '巡航高更新' };
  if (kind === 'CRASH') return { dot: 'bg-rose-500', label: '异常' };
  return { dot: 'bg-white/30', label: kind };
}

export function eventKey(event: FlightEvent) {
  return event.id ?? `${event.timestamp}-${event.kind}-${event.description}`;
}

export function isActiveEvent(event: FlightEvent) {
  return event.status !== 'RETRACTED';
}

/** Pending measurements use a numeric placeholder in the legacy event schema. */
export function landingRateFromEvent(event: FlightEvent): number | null {
  if (!isActiveEvent(event) || (event.kind !== 'TOUCHDOWN' && event.kind !== 'BOUNCE')) return null;
  const estimate = event.payload.landing_rate_estimate;
  if (estimate != null) {
    if (typeof estimate !== 'object' || Array.isArray(estimate)) return null;
    const measurement = estimate as Record<string, unknown>;
    if (typeof measurement.sample_count !== 'number' || measurement.sample_count <= 0
      || !Number.isFinite(measurement.sample_count)
      || typeof measurement.source !== 'string' || !measurement.source
      || measurement.source.startsWith('pending_')) return null;
  }
  const value = event.payload.vertical_speed_fpm;
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed <= 0 ? parsed : null;
}

export function eventTime(value: string | null | undefined) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function computeAirborneSeconds(events: FlightEvent[]): number | null {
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

export function computeBlockSeconds(events: FlightEvent[]): number | null {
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
