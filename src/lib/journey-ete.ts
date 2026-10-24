export type JourneyEteSample = {
  timestampMs: number;
  remainingDistanceNm: number;
};

export type JourneyEteState = {
  samples: JourneyEteSample[];
  displayedSeconds: number | null;
  updatedAtMs: number | null;
  routeKey: string | null;
};

export type JourneyEteInput = {
  phase?: string | null;
  routeKey?: string | null;
  totalDistanceNm: number | null | undefined;
  remainingDistanceNm: number | null | undefined;
  scheduledSeconds: number | null | undefined;
  timestampMs?: number | null;
};

const HISTORY_WINDOW_MS = 8 * 60 * 1000;
const MIN_MEASURED_WINDOW_MS = 90 * 1000;
const MIN_MEASURED_DISTANCE_NM = 3;
const MIN_REASONABLE_ROUTE_GS_KTS = 80;
const MAX_REASONABLE_ROUTE_GS_KTS = 720;
const MIN_SAMPLE_INTERVAL_MS = 5_000;
const MIN_SAMPLE_DISTANCE_DELTA_NM = 0.15;

export function createJourneyEteState(): JourneyEteState {
  return {
    samples: [],
    displayedSeconds: null,
    updatedAtMs: null,
    routeKey: null,
  };
}

export function resetJourneyEteState(state: JourneyEteState) {
  state.samples = [];
  state.displayedSeconds = null;
  state.updatedAtMs = null;
}

export function estimateJourneyRemainingSeconds(input: JourneyEteInput, state: JourneyEteState): number | null {
  const totalDistanceNm = finitePositive(input.totalDistanceNm);
  const remainingDistanceNm = finiteNonNegative(input.remainingDistanceNm);
  const scheduledSeconds = finitePositive(input.scheduledSeconds);
  if (totalDistanceNm == null || remainingDistanceNm == null) {
    resetJourneyEteState(state);
    state.routeKey = input.routeKey ?? null;
    return null;
  }

  const routeKey = input.routeKey ?? null;
  if (state.routeKey !== routeKey) {
    resetJourneyEteState(state);
    state.routeKey = routeKey;
  }

  const nowMs = finitePositive(input.timestampMs) ?? Date.now();
  recordRemainingDistanceSample(state, nowMs, remainingDistanceNm);

  const remainingRatio = Math.min(1, Math.max(0, remainingDistanceNm / totalDistanceNm));
  const plannedRemainingSeconds =
    scheduledSeconds == null ? null : Math.max(0, Math.round(scheduledSeconds * plannedProgressCurve(remainingRatio)));
  const measuredGroundSpeedKts = measuredRouteGroundSpeedKts(state, nowMs);
  const measuredRemainingSeconds =
    measuredGroundSpeedKts == null ? null : Math.max(0, Math.round((remainingDistanceNm / measuredGroundSpeedKts) * 3600));

  const rawEstimate = blendEstimateByPhase(input.phase, plannedRemainingSeconds, measuredRemainingSeconds);
  if (rawEstimate == null) {
    return null;
  }

  const smoothed = smoothDisplayedEstimate(state, rawEstimate, nowMs);
  return Math.max(0, Math.round(smoothed));
}

function recordRemainingDistanceSample(state: JourneyEteState, timestampMs: number, remainingDistanceNm: number) {
  const last = state.samples[state.samples.length - 1];
  if (
    !last ||
    timestampMs - last.timestampMs >= MIN_SAMPLE_INTERVAL_MS ||
    Math.abs(remainingDistanceNm - last.remainingDistanceNm) >= MIN_SAMPLE_DISTANCE_DELTA_NM
  ) {
    state.samples.push({ timestampMs, remainingDistanceNm });
  }

  const cutoff = timestampMs - HISTORY_WINDOW_MS;
  state.samples = state.samples.filter((sample) => sample.timestampMs >= cutoff);
}

function measuredRouteGroundSpeedKts(state: JourneyEteState, nowMs: number): number | null {
  const latest = state.samples[state.samples.length - 1];
  if (!latest) return null;

  const candidate = [...state.samples]
    .reverse()
    .find((sample) => nowMs - sample.timestampMs >= MIN_MEASURED_WINDOW_MS);
  if (!candidate) return null;

  const elapsedHours = (latest.timestampMs - candidate.timestampMs) / 3_600_000;
  if (elapsedHours <= 0) return null;

  const distanceAdvancedNm = candidate.remainingDistanceNm - latest.remainingDistanceNm;
  if (distanceAdvancedNm < MIN_MEASURED_DISTANCE_NM) return null;

  const groundSpeedKts = distanceAdvancedNm / elapsedHours;
  if (groundSpeedKts < MIN_REASONABLE_ROUTE_GS_KTS || groundSpeedKts > MAX_REASONABLE_ROUTE_GS_KTS) {
    return null;
  }
  return groundSpeedKts;
}

function plannedProgressCurve(remainingRatio: number) {
  const ratio = Math.min(1, Math.max(0, remainingRatio));
  if (ratio > 0.82) {
    return ratio * 1.06;
  }
  if (ratio < 0.12) {
    return ratio * 0.72;
  }
  return ratio;
}

function blendEstimateByPhase(
  phase: string | null | undefined,
  plannedSeconds: number | null,
  measuredSeconds: number | null,
) {
  if (plannedSeconds == null) return measuredSeconds;
  if (measuredSeconds == null) return plannedSeconds;

  const normalized = String(phase ?? '').toLowerCase();
  const measuredWeight =
    normalized.includes('cruis') ? 0.65 :
    normalized.includes('climb') ? 0.2 :
    normalized.includes('desc') ? 0.4 :
    normalized.includes('approach') ? 0.18 :
    normalized.includes('landing') || normalized.includes('taxi') || normalized.includes('preflight') || normalized.includes('standby') || normalized.includes('push') || normalized.includes('takeoff') ? 0 :
    0.35;
  const plannedWeight = 1 - measuredWeight;
  return Math.round(plannedSeconds * plannedWeight + measuredSeconds * measuredWeight);
}

function smoothDisplayedEstimate(state: JourneyEteState, rawSeconds: number, nowMs: number) {
  if (state.displayedSeconds == null || state.updatedAtMs == null) {
    state.displayedSeconds = rawSeconds;
    state.updatedAtMs = nowMs;
    return rawSeconds;
  }

  const elapsedSeconds = Math.max(1, (nowMs - state.updatedAtMs) / 1000);
  const alpha = Math.min(0.28, Math.max(0.08, elapsedSeconds / 70));
  const blended = state.displayedSeconds * (1 - alpha) + rawSeconds * alpha;
  const maxDelta = Math.max(45, elapsedSeconds * 12);
  const delta = Math.max(-maxDelta, Math.min(maxDelta, blended - state.displayedSeconds));
  const next = state.displayedSeconds + delta;

  state.displayedSeconds = next;
  state.updatedAtMs = nowMs;
  return next;
}

function finitePositive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
