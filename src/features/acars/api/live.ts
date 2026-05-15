import { apiRequest } from '@/lib/api';
import type {
  LiveAcarsEndResponse,
  LiveAcarsFlightsResponse,
  LiveAcarsPositionPayload,
  LiveAcarsPositionResponse,
  LiveAcarsTrackResponse,
} from '@/features/acars/types/live';

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token.trim()}` };
}

export function fetchLiveAcarsFlights(token: string, signal?: AbortSignal) {
  return apiRequest<LiveAcarsFlightsResponse>('/api/acars/live', {
    method: 'GET',
    headers: authHeaders(token),
    signal,
  });
}

export function updateLiveAcarsPosition(token: string, payload: LiveAcarsPositionPayload, signal?: AbortSignal) {
  return apiRequest<LiveAcarsPositionResponse>('/api/acars/live', {
    method: 'POST',
    headers: authHeaders(token),
    body: payload,
    signal,
  });
}

export function endLiveAcarsFlight(token: string, clientFlightId: string) {
  return apiRequest<LiveAcarsEndResponse>(`/api/acars/live/${encodeURIComponent(clientFlightId)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
    keepalive: true,
  });
}

export function fetchLiveAcarsTrack(
  token: string,
  publicId: string,
  params?: {
    since?: string | null;
    zoom?: number | null;
    signal?: AbortSignal;
  }
) {
  const searchParams = new URLSearchParams();
  if (params?.since) searchParams.set('since', params.since);
  if (typeof params?.zoom === 'number' && Number.isFinite(params.zoom)) {
    searchParams.set('zoom', String(Math.round(params.zoom)));
  }
  const suffix = searchParams.toString() ? `?${searchParams.toString()}` : '';
  return apiRequest<LiveAcarsTrackResponse>(`/api/acars/live/${encodeURIComponent(publicId)}/track${suffix}`, {
    method: 'GET',
    headers: authHeaders(token),
    signal: params?.signal,
  });
}
