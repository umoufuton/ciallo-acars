import { ApiError, apiRequest } from '@/lib/api';

import type {
  PilotHubFlightsApiResponse,
  PilotHubPassportApiResponse,
  PirepsListApiResponse,
  PirepStatsApiResponse,
  PirepUploadResponse,
  ProgressionBackfillStatus,
  ProgressionBackfillStatusApiResponse,
  ProgressionBackfillTriggerApiResponse,
} from '@/features/pireps/types';

const SCORE_BACKFILL_PAGE_SIZE = 100;
const SCORE_BACKFILL_DELAY_MS = 1200;
const PROGRESSION_BACKFILL_ENDPOINT = '/api/pilot-hub/progression/backfill';

let scoreBackfillInFlight = false;
let progressionBackfillInFlight = false;

type PirepUploadOptions = {
  idempotencyKey?: string | null;
};

function authHeaders(token: string, options?: PirepUploadOptions) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token.trim()}` };
  const idempotencyKey = options?.idempotencyKey?.trim();
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  return headers;
}

export function fetchPirepsList(token: string, limit = 200, offset = 0) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return apiRequest<PirepsListApiResponse>(`/api/pireps?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
}

export function fetchPilotHubFlights(token: string, limit = 200, offset = 0) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return apiRequest<PilotHubFlightsApiResponse>(`/api/pilot-hub/flights?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
}

export function fetchPilotHubPassport(token: string) {
  return apiRequest<PilotHubPassportApiResponse>('/api/pilot-hub/passport', {
    method: 'GET',
    headers: authHeaders(token),
  });
}

export function fetchPirepStats(token: string) {
  return apiRequest<PirepStatsApiResponse>('/api/pireps/stats', {
    method: 'GET',
    headers: authHeaders(token),
  });
}

export function fetchProgressionBackfillStatus(token: string) {
  return apiRequest<ProgressionBackfillStatusApiResponse>(PROGRESSION_BACKFILL_ENDPOINT, {
    method: 'GET',
    headers: authHeaders(token),
  });
}

export function triggerProgressionBackfill(token: string) {
  return apiRequest<ProgressionBackfillTriggerApiResponse>(PROGRESSION_BACKFILL_ENDPOINT, {
    method: 'POST',
    headers: authHeaders(token),
  });
}

function postPirep(token: string, body: unknown, options?: PirepUploadOptions) {
  return apiRequest<PirepUploadResponse>('/api/pireps', {
    method: 'POST',
    headers: authHeaders(token, options),
    body,
  });
}

export async function uploadPirepWithFallback(token: string, payload: unknown, options?: PirepUploadOptions) {
  try {
    return await postPirep(token, { data: payload }, options);
  } catch (error) {
    if (error instanceof ApiError && [400, 404, 405, 415, 422].includes(error.status)) {
      return postPirep(token, payload, options);
    }
    throw error;
  }
}

export function triggerPirepScoring(token: string, pirepId: string | number) {
  return apiRequest(`/api/pireps/${encodeURIComponent(String(pirepId))}/score`, {
    method: 'POST',
    headers: authHeaders(token),
  });
}

function readPirepId(row: unknown): string | number | null {
  if (!row || typeof row !== 'object') return null;
  const record = row as Record<string, unknown>;
  const id = record.id ?? record.source_pirep_id;
  return typeof id === 'string' || typeof id === 'number' ? id : null;
}

function readAiScoreStatus(row: unknown): string | null {
  if (!row || typeof row !== 'object') return null;
  const value = (row as Record<string, unknown>).ai_score_status;
  return typeof value === 'string' ? value.trim().toLowerCase() : null;
}

function readTotal(response: PirepsListApiResponse) {
  const value = response.total;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed));
  }
  return null;
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function backfillUnscoredPireps(token: string) {
  if (scoreBackfillInFlight) {
    return { started: false, reason: 'in_flight' as const };
  }

  scoreBackfillInFlight = true;
  let checked = 0;
  let triggered = 0;
  let skipped = 0;
  let failed = 0;
  const errors: Array<{ pirepId: string | number; message: string }> = [];

  try {
    let offset = 0;

    while (true) {
      const response = await fetchPirepsList(token, SCORE_BACKFILL_PAGE_SIZE, offset);
      const rows = Array.isArray(response.data) ? response.data : [];
      const total = readTotal(response);
      if (rows.length === 0) break;

      for (const row of rows) {
        checked += 1;
        const pirepId = readPirepId(row);
        if (pirepId == null) {
          skipped += 1;
          continue;
        }

        const scoreStatus = readAiScoreStatus(row);
        if (scoreStatus === 'pending' || scoreStatus === 'complete') {
          skipped += 1;
          continue;
        }

        try {
          await triggerPirepScoring(token, pirepId);
          triggered += 1;
        } catch (error) {
          failed += 1;
          errors.push({
            pirepId,
            message: error instanceof Error ? error.message : String(error),
          });
          console.error('[pireps.scoreBackfill] failed to score PIREP', {
            pirepId,
            error,
          });
        }

        await wait(SCORE_BACKFILL_DELAY_MS);
      }

      offset += rows.length;
      if (total != null && offset >= total) break;
      if (rows.length < SCORE_BACKFILL_PAGE_SIZE) break;
    }

    return {
      started: true,
      checked,
      triggered,
      skipped,
      failed,
      errors,
    };
  } finally {
    scoreBackfillInFlight = false;
  }
}

export async function ensureProgressionBackfill(token: string): Promise<{
  started: boolean;
  reason: 'in_flight' | 'not_needed' | 'queued' | 'already_running' | 'unknown';
  status: ProgressionBackfillStatus | null;
}> {
  if (progressionBackfillInFlight) {
    return { started: false, reason: 'in_flight', status: null };
  }

  progressionBackfillInFlight = true;

  try {
    const statusResponse = await fetchProgressionBackfillStatus(token);
    const status = statusResponse.data ?? null;
    if (!status?.needsBackfill) {
      return { started: false, reason: 'not_needed', status };
    }

    const triggerResponse = await triggerProgressionBackfill(token);
    const data = triggerResponse.data ?? null;
    const reason = data?.reason;
    return {
      started: Boolean(data?.started),
      reason:
        reason === 'queued' || reason === 'already_running' || reason === 'not_needed'
          ? reason
          : 'unknown',
      status: data?.status ?? status,
    };
  } finally {
    progressionBackfillInFlight = false;
  }
}
