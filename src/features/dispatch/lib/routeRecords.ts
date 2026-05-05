import type { RouteApiRecord } from '@/features/dispatch/types';

export function normalizeOperatorCode(value: string | null | undefined) {
  return (
    value
      ?.trim()
      .toUpperCase()
      .split('')
      .filter((char) => char >= 'A' && char <= 'Z')
      .slice(0, 3)
      .join('') || ''
  );
}

export function normalizeFlightLevelText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase().replace(/\s+/g, '') || '';
  if (!raw) return '';
  const digits = raw.startsWith('FL') ? raw.slice(2).trim() : raw;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return raw;
  return parsed <= 600 ? `FL${parsed}` : `FL${Math.round(parsed / 100)}`;
}

export function normalizeRouteFleetIds(route: RouteApiRecord | null | undefined) {
  const values = route?.fleet_source_ids ?? route?.available_fleet_ids ?? route?.fleet_ids ?? [];
  return Array.from(
    new Set(
      values
        .map((value) => (typeof value === 'number' ? value : Number(value)))
        .filter((value) => Number.isFinite(value))
    )
  );
}

export function routeKey(route: RouteApiRecord | null | undefined) {
  return String(route?.id ?? route?.source_route_id ?? route?.callsign ?? route?.flight_number ?? '');
}

export function routeFlightNumber(route: RouteApiRecord | null | undefined) {
  const callsign = typeof route?.callsign === 'string' ? route.callsign.trim().toUpperCase() : '';
  const flightNumber = typeof route?.flight_number === 'string' ? route.flight_number.trim().toUpperCase() : '';
  if (flightNumber) return flightNumber;
  if (callsign) return callsign;
  return 'VCCA';
}

export function routeOperatorCode(route: RouteApiRecord | null | undefined) {
  return normalizeOperatorCode(route?.callsign) || normalizeOperatorCode(route?.operator_code) || normalizeOperatorCode(route?.flight_number) || 'CCA';
}

export function routeCallsign(route: RouteApiRecord | null | undefined) {
  const callsign = typeof route?.callsign === 'string' ? route.callsign.trim().toUpperCase() : '';
  if (callsign) return callsign;
  const flightNumber = routeFlightNumber(route);
  const operator = routeOperatorCode(route);
  return flightNumber.startsWith(operator) ? flightNumber : `${operator}${flightNumber.replace(/\D/g, '') || '0000'}`;
}

export function routeFlightLevel(route: RouteApiRecord | null | undefined) {
  if (route?.altitude == null) return '';
  return normalizeFlightLevelText(String(route.altitude));
}

export function routeCostIndex(route: RouteApiRecord | null | undefined) {
  const value = route?.cost_index;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function routeRoutingText(route: RouteApiRecord | null | undefined) {
  return route?.routing?.trim() || route?.route?.trim() || route?.flight_route?.trim() || route?.route_text?.trim() || '';
}

export function routeScheduleTime(value: string | null | undefined) {
  const raw = value?.trim() || '';
  if (!raw) return '';
  const hhmm = raw.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) return `${hhmm[1].padStart(2, '0')}:${hhmm[2]}`;
  const compact = raw.match(/^(\d{2})(\d{2})Z?$/i);
  if (compact) return `${compact[1]}:${compact[2]}`;
  return raw;
}
