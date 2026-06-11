import type { AirportMapPoint } from '@/features/maps/types';
import { airportDisplayPriority } from '@/features/maps/lib/airportLayer';

export const AIRPORT_DECK_ICON_ATLAS = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <defs>
    <filter id="airport-glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="1.8" result="blur"/>
      <feColorMatrix in="blur" type="matrix" values="0 0 0 0 0.643 0 0 0 0 0.796 0 0 0 0 0.902 0 0 0 .32 0" result="glow"/>
      <feMerge>
        <feMergeNode in="glow"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <circle cx="12" cy="12" r="9.2" fill="#070a0d" fill-opacity=".52" stroke="#d6e2ee" stroke-opacity=".76" stroke-width="1.25" filter="url(#airport-glow)"/>
  <circle cx="12" cy="12" r="3" fill="#e4eef7" fill-opacity=".86"/>
  <rect x="11.05" y="3.6" width="1.9" height="16.8" rx=".95" fill="#e8f1fa" fill-opacity=".88" transform="rotate(42 12 12)"/>
</svg>
`)}`;

export const AIRPORT_DECK_ICON_MAPPING = {
  airport: {
    x: 0,
    y: 0,
    width: 24,
    height: 24,
    anchorX: 12,
    anchorY: 12,
    mask: false,
  },
};

type DeckMapBounds = {
  getWest: () => number;
  getEast: () => number;
  getSouth: () => number;
  getNorth: () => number;
};

type DeckMapProjection = {
  getBounds?: () => DeckMapBounds | null;
};

export type AirportDeckLodId = 'world' | 'regional' | 'country' | 'local' | 'detail';

export type AirportDeckLod = {
  id: AirportDeckLodId;
  minZoom: number;
  maxZoom: number;
  cellZoom: number | null;
  maxCount: number;
  iconSize: number;
  labelSize: number;
  labelOffset: [number, number];
};

export type AirportDeckDatum = {
  id: string;
  airport: AirportMapPoint;
  position: [number, number];
  priority: number;
  iconSize: number;
  labelColor: [number, number, number, number];
  labelSize: number;
  labelOffset: [number, number];
  showLabel: boolean;
};

type AirportCell = {
  airport: AirportMapPoint;
  displayLongitude: number;
  priority: number;
};

type AirportDeckDataOptions = {
  pinnedIcaos?: ReadonlySet<string>;
};

type AirportCellCollection = {
  sampled: AirportCell[];
  pinned: AirportCell[];
};

const AIRPORT_DECK_LOD_HYSTERESIS = 0.22;
const MERCATOR_MAX_LATITUDE = 85.05112878;

const AIRPORT_DECK_LODS: AirportDeckLod[] = [
  { id: 'world', minZoom: -Infinity, maxZoom: 3.2, cellZoom: 4, maxCount: 140, iconSize: 17, labelSize: 8.4, labelOffset: [0, 15] },
  { id: 'regional', minZoom: 3.2, maxZoom: 4.6, cellZoom: 6, maxCount: 280, iconSize: 18, labelSize: 8.8, labelOffset: [0, 16] },
  { id: 'country', minZoom: 4.6, maxZoom: 6.1, cellZoom: 8, maxCount: 620, iconSize: 20, labelSize: 9.1, labelOffset: [0, 17] },
  { id: 'local', minZoom: 6.1, maxZoom: 7.4, cellZoom: 9, maxCount: 1000, iconSize: 21, labelSize: 9.4, labelOffset: [0, 18] },
  { id: 'detail', minZoom: 7.4, maxZoom: Infinity, cellZoom: null, maxCount: 1400, iconSize: 22, labelSize: 9.7, labelOffset: [0, 19] },
];

function airportDeckLodById(id: AirportDeckLodId) {
  return AIRPORT_DECK_LODS.find((lod) => lod.id === id) ?? AIRPORT_DECK_LODS[0];
}

export function airportDeckLodForZoom(zoom: number, currentId?: AirportDeckLodId) {
  const safeZoom = Number.isFinite(zoom) ? zoom : 4;
  if (currentId) {
    const current = airportDeckLodById(currentId);
    if (safeZoom >= current.minZoom - AIRPORT_DECK_LOD_HYSTERESIS && safeZoom < current.maxZoom + AIRPORT_DECK_LOD_HYSTERESIS) {
      return current;
    }
  }
  return AIRPORT_DECK_LODS.find((lod) => safeZoom >= lod.minZoom && safeZoom < lod.maxZoom) ?? AIRPORT_DECK_LODS[0];
}

function airportDeckLabelVisible(airport: AirportMapPoint, lod: AirportDeckLod) {
  if (airport.category === 'large_airport') return lod.id !== 'world';
  if (airport.category === 'medium_airport') return lod.id === 'country' || lod.id === 'local' || lod.id === 'detail' || Boolean(airport.iata);
  return lod.id === 'detail';
}

function toDeckDatum(airport: AirportMapPoint, displayLongitude: number, priority: number, lod: AirportDeckLod): AirportDeckDatum {
  const airportWithDisplayLongitude = displayLongitude === airport.longitude ? airport : { ...airport, displayLongitude };

  return {
    id: `${airport.icao}:${displayLongitude.toFixed(4)}`,
    airport: airportWithDisplayLongitude,
    position: [displayLongitude, airport.latitude],
    priority,
    iconSize: lod.iconSize,
    labelColor: [226, 232, 240, 192],
    labelSize: lod.labelSize,
    labelOffset: lod.labelOffset,
    showLabel: airportDeckLabelVisible(airport, lod),
  };
}

function paddedBounds(bounds: DeckMapBounds) {
  const west = bounds.getWest();
  const east = bounds.getEast();
  const south = Math.max(-90, bounds.getSouth());
  const north = Math.min(90, bounds.getNorth());
  const longitudePad = Math.min(240, Math.max(4, (east - west) * 0.35));
  const latitudePad = Math.min(32, Math.max(1.5, (north - south) * 0.35));

  return {
    west: west - longitudePad,
    east: east + longitudePad,
    south: Math.max(-90, south - latitudePad),
    north: Math.min(90, north + latitudePad),
  };
}

function stableAirportHash(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function airportCategoryRank(airport: AirportMapPoint) {
  if (airport.category === 'large_airport') return 3;
  if (airport.category === 'medium_airport') return 2;
  if (airport.category) return 1;
  return 0;
}

function compareAirportCells(left: AirportCell, right: AirportCell) {
  const priorityDelta = right.priority - left.priority;
  if (priorityDelta !== 0) return priorityDelta;

  const categoryDelta = airportCategoryRank(right.airport) - airportCategoryRank(left.airport);
  if (categoryDelta !== 0) return categoryDelta;

  const iataDelta = Number(Boolean(right.airport.iata)) - Number(Boolean(left.airport.iata));
  if (iataDelta !== 0) return iataDelta;

  const hashDelta = stableAirportHash(left.airport.icao) - stableAirportHash(right.airport.icao);
  if (hashDelta !== 0) return hashDelta;

  return left.displayLongitude - right.displayLongitude;
}

function isBetterAirportCell(candidate: AirportCell, current: AirportCell) {
  return compareAirportCells(candidate, current) < 0;
}

function displayLongitudeWorld(displayLongitude: number) {
  const world = Math.floor((displayLongitude + 180) / 360);
  return {
    world,
    longitude: displayLongitude - world * 360,
  };
}

function mercatorY(latitude: number) {
  const clamped = Math.max(-MERCATOR_MAX_LATITUDE, Math.min(MERCATOR_MAX_LATITUDE, latitude));
  const sine = Math.sin((clamped * Math.PI) / 180);
  return 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI);
}

function airportWorldCellKey(airport: AirportMapPoint, displayLongitude: number, lod: AirportDeckLod) {
  if (lod.cellZoom == null) return `${airport.icao}:${displayLongitude.toFixed(4)}`;

  const scale = 2 ** lod.cellZoom;
  const { world, longitude } = displayLongitudeWorld(displayLongitude);
  const x = world * scale + Math.max(0, Math.min(scale - 1, Math.floor(((longitude + 180) / 360) * scale)));
  const y = Math.max(0, Math.min(scale - 1, Math.floor(mercatorY(airport.latitude) * scale)));
  return `${lod.id}:${x}:${y}`;
}

function airportCellDatumKey(cell: AirportCell) {
  return `${cell.airport.icao}:${cell.displayLongitude.toFixed(4)}`;
}

function normalizedPinnedIcaos(options?: AirportDeckDataOptions) {
  if (!options?.pinnedIcaos?.size) return new Set<string>();
  return new Set([...options.pinnedIcaos].map((icao) => icao.trim().toUpperCase()).filter(Boolean));
}

function collectVisibleAirportCells(
  airports: AirportMapPoint[],
  map: DeckMapProjection,
  lod: AirportDeckLod,
  pinnedIcaos: ReadonlySet<string>,
): AirportCellCollection {
  const bounds = map.getBounds?.();
  if (!bounds) return { sampled: [], pinned: [] };

  const { west, east, south, north } = paddedBounds(bounds);
  const longitudeOffsets = [-360, 0, 360];
  const pinned: AirportCell[] = [];

  if (lod.cellZoom == null) {
    const visible: AirportCell[] = [];
    for (const airport of airports) {
      if (airport.latitude < south || airport.latitude > north) continue;
      const priority = airportDisplayPriority(airport);
      for (const longitudeOffset of longitudeOffsets) {
        const displayLongitude = airport.longitude + longitudeOffset;
        if (displayLongitude < west || displayLongitude > east) continue;
        const cell = { airport, displayLongitude, priority };
        if (pinnedIcaos.has(airport.icao.trim().toUpperCase())) {
          pinned.push(cell);
        } else {
          visible.push(cell);
        }
      }
    }
    return { sampled: visible, pinned };
  }

  const cells = new Map<string, AirportCell>();
  for (const airport of airports) {
    if (airport.latitude < south || airport.latitude > north) continue;
    const priority = airportDisplayPriority(airport);
    for (const longitudeOffset of longitudeOffsets) {
      const displayLongitude = airport.longitude + longitudeOffset;
      if (displayLongitude < west || displayLongitude > east) continue;
      const candidate = { airport, displayLongitude, priority };
      if (pinnedIcaos.has(airport.icao.trim().toUpperCase())) {
        pinned.push(candidate);
        continue;
      }
      const key = airportWorldCellKey(airport, displayLongitude, lod);
      const current = cells.get(key);
      if (!current || isBetterAirportCell(candidate, current)) cells.set(key, candidate);
    }
  }

  return { sampled: [...cells.values()], pinned };
}

export function buildAirportDeckData(
  airports: AirportMapPoint[],
  map: DeckMapProjection,
  lodId: AirportDeckLodId,
  options?: AirportDeckDataOptions,
) {
  const lod = airportDeckLodById(lodId);
  const pinnedIcaos = normalizedPinnedIcaos(options);
  const { sampled, pinned } = collectVisibleAirportCells(airports, map, lod, pinnedIcaos);
  const pinnedKeys = new Set(pinned.map(airportCellDatumKey));
  const sampledData = sampled
    .filter((cell) => !pinnedKeys.has(airportCellDatumKey(cell)))
    .sort(compareAirportCells)
    .slice(0, lod.maxCount)
    .map((cell) => toDeckDatum(cell.airport, cell.displayLongitude, cell.priority, lod));
  const pinnedData = pinned
    .sort(compareAirportCells)
    .map((cell) => toDeckDatum(cell.airport, cell.displayLongitude, cell.priority, lod));

  return [...sampledData, ...pinnedData];
}
