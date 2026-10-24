import { API_BASE_URL, apiRequest } from '@/lib/api';
import { airportMapBboxSearchParams, normalizeAirportMapRecords } from '@/features/maps/lib/airportLayer';
import type { AirportMapApiRecord, AirportMapApiResponse, AirportMapPoint } from '@/features/maps/types';

const AIRPORT_MAP_INDEX_CACHE_KEY = 'ciallo_airport_map_index_v1';
const AIRPORT_MAP_INDEX_ETAG_KEY = 'ciallo_airport_map_index_etag_v1';

export function readCachedAirportMapIndex(): { data: AirportMapApiRecord[]; etag: string | null } | null {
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

export async function fetchAirportMapIndex(): Promise<AirportMapPoint[]> {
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
    cacheAirportMapIndex(payload, response.headers.get('ETag'));
    return normalizeAirportMapRecords(payload.data);
  } catch (error) {
    if (cached) return normalizeAirportMapRecords(cached.data);
    try {
      const payload = await apiRequest<AirportMapApiResponse>('/api/airports/map-index', { method: 'GET' });
      cacheAirportMapIndex(payload, null);
      return normalizeAirportMapRecords(payload.data);
    } catch {
      throw error;
    }
  }
}

export async function fetchAirportMapBbox(map: import('leaflet').Map, signal?: AbortSignal): Promise<AirportMapPoint[]> {
  const params = airportMapBboxSearchParams(map);
  const response = await apiRequest<AirportMapApiResponse>(`/api/airports/map?${params.toString()}`, {
    method: 'GET',
    signal,
  });
  return normalizeAirportMapRecords(response.data);
}

function cacheAirportMapIndex(payload: AirportMapApiResponse, etag: string | null) {
  try {
    localStorage.setItem(AIRPORT_MAP_INDEX_CACHE_KEY, JSON.stringify(payload));
    if (etag) localStorage.setItem(AIRPORT_MAP_INDEX_ETAG_KEY, etag);
  } catch {
    // Cache is best-effort; rendering should continue without it.
  }
}
