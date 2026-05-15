import { apiRequest } from '@/lib/api';

import type {
  AccountAircraftApiResponse,
  AccountAircraftImportBody,
  AirlineAircraftApiResponse,
  AirportSearchApiResponse,
  DispatchCurrentApi,
  DispatchDeleteApi,
  RouteApiRecord,
  RouteFleetTypesApiResponse,
  RoutesApiResponse,
} from '@/features/dispatch/types';

function authHeaders(token: string) {
  return { Authorization: `Bearer ${token}` };
}

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

export function searchAirports(query: string, signal?: AbortSignal) {
  const q = query.trim();
  const params = new URLSearchParams({ limit: '20' });
  if (q) params.set('q', q);
  return apiRequest<AirportSearchApiResponse>(`/api/airports?${params.toString()}`, {
    method: 'GET',
    signal,
  });
}

export async function fetchRouteCandidates(departure: string, arrival: string, signal?: AbortSignal): Promise<RouteApiRecord[]> {
  const dep = normalizeIcao(departure);
  const arr = normalizeIcao(arrival);
  if (dep.length !== 4 || arr.length !== 4) return [];

  const params = new URLSearchParams({
    departure: dep,
    arrival: arr,
    hidden: 'false',
    limit: '20',
  });
  const response = await apiRequest<RoutesApiResponse>(`/api/routes?${params.toString()}`, {
    method: 'GET',
    signal,
  });
  return (response.data ?? []).filter((route) => {
    const routeDep = normalizeIcao(route.departure_airport_code);
    const routeArr = normalizeIcao(route.arrival_airport_code);
    return routeDep === dep && routeArr === arr;
  });
}

export async function fetchDepartureRouteNetwork(departure: string, signal?: AbortSignal): Promise<RouteApiRecord[]> {
  const dep = normalizeIcao(departure);
  if (dep.length !== 4) return [];

  const params = new URLSearchParams({
    departure: dep,
    hidden: 'false',
    limit: '200',
  });
  const response = await apiRequest<RoutesApiResponse>(`/api/routes?${params.toString()}`, {
    method: 'GET',
    signal,
  });
  return (response.data ?? []).filter((route) => {
    const routeDep = normalizeIcao(route.departure_airport_code);
    const routeArr = normalizeIcao(route.arrival_airport_code);
    return routeDep === dep && routeArr.length === 4 && routeArr !== dep;
  });
}

export function fetchCurrentDispatch(token: string) {
  return apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
    method: 'GET',
    headers: authHeaders(token),
  });
}

export function createCurrentDispatch(token: string, body: unknown) {
  return apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
    method: 'POST',
    headers: authHeaders(token),
    body,
  });
}

export function updateCurrentDispatch(token: string, body: unknown) {
  return apiRequest<DispatchCurrentApi>('/api/dispatch/current', {
    method: 'PATCH',
    headers: authHeaders(token),
    body,
  });
}

export function lockCurrentDispatch(
  token: string,
  body: {
    dispatch_id: number;
    dispatch_scope: string;
    airline_membership_id?: number | null;
  }
) {
  return apiRequest<DispatchCurrentApi>('/api/dispatch/current/lock', {
    method: 'POST',
    headers: authHeaders(token),
    body,
  });
}

export function deleteDispatchAtEndpoint(token: string, endpoint: string) {
  return apiRequest<DispatchDeleteApi>(endpoint, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
}

export function listAccountAircraft(token: string, search = '') {
  const params = new URLSearchParams({ limit: '200' });
  if (search.trim()) params.set('q', search.trim());
  return apiRequest<AccountAircraftApiResponse>(`/api/me/aircraft?${params.toString()}`, {
    method: 'GET',
    headers: authHeaders(token),
  });
}

export function createAccountAircraft(
  token: string,
  body: {
    registration: string;
    aircraft_type_icao: string;
  }
) {
  return apiRequest<AccountAircraftApiResponse>('/api/me/aircraft', {
    method: 'POST',
    headers: authHeaders(token),
    body,
  });
}

export function importAccountAircraft(token: string, body: AccountAircraftImportBody) {
  return apiRequest<AccountAircraftApiResponse>('/api/me/aircraft/import', {
    method: 'POST',
    headers: authHeaders(token),
    body,
  });
}

export function listAirlineAircraft(query: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ limit: '50' });
  const q = query.trim().toUpperCase();
  if (q) params.set('q', q);
  return apiRequest<AirlineAircraftApiResponse>(`/api/aircraft?${params.toString()}`, {
    method: 'GET',
    signal,
  });
}

export function listRouteAircraftOptions(params: {
  routeIdentifier: string;
  typeCode: string;
  operatorCode?: string | null;
  query?: string;
  signal?: AbortSignal;
}) {
  const searchParams = new URLSearchParams({ typeCode: params.typeCode, limit: '200' });
  if (params.operatorCode) searchParams.set('operatorCode', params.operatorCode);
  const q = params.query?.trim().toUpperCase() ?? '';
  if (q) searchParams.set('q', q);
  return apiRequest<AirlineAircraftApiResponse>(
    `/api/routes/${encodeURIComponent(params.routeIdentifier)}/aircraft-options?${searchParams.toString()}`,
    {
      method: 'GET',
      signal: params.signal,
    }
  );
}

export function listRouteFleetTypes(routeIdentifier: string, operatorCode?: string | null, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (operatorCode) params.set('operatorCode', operatorCode);
  const suffix = params.toString() ? `?${params.toString()}` : '';
  return apiRequest<RouteFleetTypesApiResponse>(`/api/routes/${encodeURIComponent(routeIdentifier)}/fleet-types${suffix}`, {
    method: 'GET',
    signal,
  });
}
