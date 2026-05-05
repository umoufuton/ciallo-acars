import { ApiError, apiRequest } from '@/lib/api';

import type { PirepsListApiResponse, PirepUploadResponse } from '@/features/pireps/types';

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

export function fetchPirepsList(token: string, limit = 200) {
  return apiRequest<PirepsListApiResponse>(`/api/pireps?limit=${encodeURIComponent(String(limit))}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
}

function postPirep(token: string, body: unknown) {
  return apiRequest<PirepUploadResponse>('/api/pireps', {
    method: 'POST',
    headers: authHeaders(token),
    body,
  });
}

export async function uploadPirepWithFallback(token: string, payload: unknown) {
  try {
    return await postPirep(token, { data: payload });
  } catch (error) {
    if (error instanceof ApiError && [400, 404, 405, 415, 422].includes(error.status)) {
      return postPirep(token, payload);
    }
    throw error;
  }
}
