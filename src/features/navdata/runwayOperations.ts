import type { NavdataRunwaySummary } from '@/features/navdata/types';
import type { VatsimSnapshot, VatsimStation } from '@/features/vatsim/types';

const ATIS_MAX_AGE_MS = 20 * 60 * 1000;

function normalizeRunway(value: string) {
  const match = value.trim().toUpperCase().replace(/^RWY/, '').match(/^(\d{1,2})([LRC]?)$/);
  if (!match) return '';
  return `${match[1].padStart(2, '0')}${match[2]}`;
}

function isFresh(value: string | null | undefined) {
  if (!value) return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && Date.now() - timestamp <= ATIS_MAX_AGE_MS;
}

function stationPriority(station: VatsimStation) {
  if (station.facility === 'ATIS') return 0;
  if (station.callsign.toUpperCase().endsWith('_ATIS')) return 1;
  return 2;
}

function airportAtisStations(snapshot: VatsimSnapshot, airportIcao: string) {
  const icao = airportIcao.trim().toUpperCase();
  return snapshot.stations
    .filter((station) => station.airportIcao?.trim().toUpperCase() === icao)
    .filter((station) => (station.textAtis?.length ?? 0) > 0)
    .filter((station) => isFresh(station.lastUpdated ?? snapshot.status.liveUpdatedAt))
    .sort((a, b) => stationPriority(a) - stationPriority(b));
}

function runwayTextSegments(text: string, role: 'departure' | 'arrival') {
  const normalized = text.toUpperCase().replace(/\s+/g, ' ');
  const segments: string[] = [];
  const terms = role === 'departure'
    ? '(?:DEPARTURES?|DEPARTING|TAKEOFFS?)'
    : '(?:ARRIVALS?|ARRIVING|LANDINGS?)';
  const opposite = role === 'departure'
    ? '(?:ARRIVALS?|ARRIVING|LANDINGS?)'
    : '(?:DEPARTURES?|DEPARTING|TAKEOFFS?)';
  const forward = new RegExp(`\\b${terms}\\b([\\s\\S]*?)(?=\\b${opposite}\\b|[.;]|$)`, 'g');
  const reverse = new RegExp(`\\b(?:RWYS?|RUNWAYS?)\\b(.{1,80}?)\\b(?:FOR\\s+)?${terms}\\b`, 'g');
  for (const match of normalized.matchAll(forward)) segments.push(match[1]);
  for (const match of normalized.matchAll(reverse)) segments.push(match[1]);
  return segments;
}

export function parseDepartureRunways(textAtis: string[], availableRunways: string[]) {
  const available = new Set(availableRunways.map(normalizeRunway).filter(Boolean));
  const departures = new Set<string>();
  for (const segment of runwayTextSegments(textAtis.join(' . '), 'departure')) {
    for (const token of segment.matchAll(/\b(?:RWYS?|RUNWAYS?)?\s*(\d{1,2}[LRC]?)\b/g)) {
      const runway = normalizeRunway(token[1]);
      if (available.has(runway)) departures.add(runway);
    }
  }
  return departures;
}

export function parseArrivalRunways(textAtis: string[], availableRunways: string[]) {
  const available = new Set(availableRunways.map(normalizeRunway).filter(Boolean));
  const arrivals = new Set<string>();
  for (const segment of runwayTextSegments(textAtis.join(' . '), 'arrival')) {
    for (const token of segment.matchAll(/\b(?:RWYS?|RUNWAYS?)?\s*(\d{1,2}[LRC]?)\b/g)) {
      const runway = normalizeRunway(token[1]);
      if (available.has(runway)) arrivals.add(runway);
    }
  }
  return arrivals;
}

export function applyVatsimDepartureRunwayStatus(
  runways: NavdataRunwaySummary[],
  airportIcao: string,
  snapshot: VatsimSnapshot | null,
) {
  if (!snapshot || runways.length === 0) return runways;
  const station = airportAtisStations(snapshot, airportIcao)[0];
  if (!station) return runways;
  const departures = parseDepartureRunways(station.textAtis ?? [], runways.map((runway) => runway.ident));
  if (departures.size === 0) return runways;
  return runways.map((runway) => ({
    ...runway,
    operationStatus: departures.has(normalizeRunway(runway.ident)) ? 'departure' as const : 'not_used' as const,
    operationSource: 'vatsim_atis' as const,
    operationUpdatedAt: station.lastUpdated ?? snapshot.status.liveUpdatedAt ?? null,
  }));
}

export function applyVatsimArrivalRunwayStatus(
  runways: NavdataRunwaySummary[],
  airportIcao: string,
  snapshot: VatsimSnapshot | null,
) {
  if (!snapshot || runways.length === 0) return runways;
  const station = airportAtisStations(snapshot, airportIcao)[0];
  if (!station) return runways;
  const arrivals = parseArrivalRunways(station.textAtis ?? [], runways.map((runway) => runway.ident));
  if (arrivals.size === 0) return runways;
  return runways.map((runway) => ({
    ...runway,
    operationStatus: arrivals.has(normalizeRunway(runway.ident)) ? 'arrival' as const : 'not_used' as const,
    operationSource: 'vatsim_atis' as const,
    operationUpdatedAt: station.lastUpdated ?? snapshot.status.liveUpdatedAt ?? null,
  }));
}
