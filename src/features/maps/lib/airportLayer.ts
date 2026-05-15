import type { AirportMapApiRecord, AirportMapPoint } from '@/features/maps/types';

const AIRPORT_MAP_BBOX_LIMIT = 900;

export function airportLayerGridSizeForZoom(zoom: number) {
  if (zoom <= 3) return 118;
  if (zoom <= 4) return 92;
  if (zoom <= 5) return 70;
  if (zoom <= 6) return 52;
  if (zoom <= 7) return 36;
  return 0;
}

export function airportLayerMaxCountForZoom(zoom: number) {
  if (zoom <= 3) return 90;
  if (zoom <= 4) return 150;
  if (zoom <= 5) return 260;
  if (zoom <= 6) return 420;
  return 900;
}

export function normalizeAirportMapRecords(records: AirportMapApiRecord[] | null | undefined): AirportMapPoint[] {
  if (!Array.isArray(records)) return [];
  const airports: AirportMapPoint[] = [];
  const seen = new Set<string>();

  for (const record of records) {
    const icaoSource = record.icao ?? record.icao_code;
    const iataSource = record.iata ?? record.iata_code;
    const icao = typeof icaoSource === 'string' ? icaoSource.trim().toUpperCase() : '';
    if (icao.length !== 4 || seen.has(icao)) continue;
    const latitude = toNumber(record.lat ?? record.latitude, Number.NaN);
    const longitude = toNumber(record.lon ?? record.longitude, Number.NaN);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    seen.add(icao);
    airports.push({
      icao,
      iata: typeof iataSource === 'string' && iataSource.trim() ? iataSource.trim().toUpperCase() : null,
      name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : null,
      latitude,
      longitude,
      isBase: record.base === true || record.is_base === true,
      category: typeof record.category === 'string' && record.category.trim() ? record.category.trim() : null,
      updatedAt: typeof record.updated_at === 'string' && record.updated_at.trim() ? record.updated_at.trim() : null,
    });
  }

  return airports;
}

export function airportDisplayPriority(airport: AirportMapPoint) {
  let score = airport.isBase ? 120 : 0;
  if (airport.category === 'large_airport') score += 40;
  else if (airport.category === 'medium_airport') score += 24;
  if (airport.iata) score += 18;
  if (airport.name) score += 8;
  if (airport.icao.startsWith('Z')) score += 3;
  return score;
}

export function pickVisibleAirportPoints(
  airports: AirportMapPoint[],
  map: import('leaflet').Map,
  L: typeof import('leaflet'),
  zoom: number
) {
  const bounds = map.getBounds().pad(0.12);
  const inView = airports.flatMap((airport) =>
    [-360, 0, 360]
      .map((longitudeOffset) => ({
        ...airport,
        displayLongitude: airport.longitude + longitudeOffset,
      }))
      .filter((candidate) => bounds.contains(L.latLng(candidate.latitude, candidate.displayLongitude)))
  );
  const maxCount = airportLayerMaxCountForZoom(zoom);
  const gridSize = airportLayerGridSizeForZoom(zoom);

  if (gridSize <= 0) {
    return inView.sort((left, right) => airportDisplayPriority(right) - airportDisplayPriority(left)).slice(0, maxCount);
  }

  const cells = new Map<string, AirportMapPoint>();
  for (const airport of inView) {
    const point = map.latLngToContainerPoint([airport.latitude, airport.displayLongitude ?? airport.longitude]);
    const key = `${Math.floor(point.x / gridSize)}:${Math.floor(point.y / gridSize)}`;
    const current = cells.get(key);
    if (!current || airportDisplayPriority(airport) > airportDisplayPriority(current)) {
      cells.set(key, airport);
    }
  }

  return Array.from(cells.values())
    .sort((left, right) => airportDisplayPriority(right) - airportDisplayPriority(left))
    .slice(0, maxCount);
}

export function normalizeLongitude(longitude: number) {
  return ((((longitude + 180) % 360) + 360) % 360) - 180;
}

export function buildAirportMapBbox(map: import('leaflet').Map) {
  const bounds = map.getBounds().pad(0.18);
  const south = Math.max(-90, bounds.getSouth());
  const north = Math.min(90, bounds.getNorth());
  const westRaw = bounds.getWest();
  const eastRaw = bounds.getEast();

  if (eastRaw - westRaw >= 360) return [-180, south, 180, north];
  return [normalizeLongitude(westRaw), south, normalizeLongitude(eastRaw), north];
}

export function airportMapBboxSearchParams(map: import('leaflet').Map) {
  const bbox = buildAirportMapBbox(map);
  return new URLSearchParams({
    bbox: bbox.map((value) => value.toFixed(5)).join(','),
    zoom: String(Math.round(map.getZoom())),
    limit: String(AIRPORT_MAP_BBOX_LIMIT),
  });
}

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}
