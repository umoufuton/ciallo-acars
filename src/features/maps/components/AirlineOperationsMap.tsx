import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PositionReport } from '@/stores/flight';
import { cn } from '@/lib/utils';
import { useHomeV2UiStore } from '@/stores/homeV2Ui';
import { HomeMapControls } from '@/features/maps/components/HomeMapControls';
import type { DepartureRouteNetwork, SelectedAirport } from '@/features/dispatch/uiTypes';
import { routeCallsign } from '@/features/dispatch/lib/routeRecords';
import { fetchAirportMapIndex } from '@/features/maps/api';
import { fetchVatsimSnapshot } from '@/features/vatsim/api';
import { airportVectorMarkerStyle, pickVisibleAirportPoints } from '@/features/maps/lib/airportLayer';
import { CARTO_DARK_BASE_TILE_URL, CARTO_DARK_LABELS_TILE_URL } from '@/features/maps/lib/cartoTiles';
import { createLiveAircraftIcon, createRemoteAircraftIcon } from '@/features/maps/lib/leafletIcons';
import { resolvedRouteHasDrawablePath, navdataPointsToCoordinates } from '@/features/maps/lib/routeOverlay';
import { altitudeTrackColor } from '@/features/maps/lib/trackStyle';
import { leafletZoomToMapTilerZoom, resolveRainViewerLatestTile } from '@/features/maps/lib/weatherTiles';
import { buildVatsimSectorLabelData } from '@/features/maps/lib/vatsimDeckLayer';
import {
  airportToRouteCoordinate,
  buildGreatCirclePoints,
  distanceKmBetween,
  routeCoordinateDistanceNm,
  shiftCoordinates,
  unwrapRouteCoordinates,
} from '@/features/maps/lib/routeGeometry';
import type { AirportMapPoint } from '@/features/maps/types';
import type { LiveAcarsFlight, LiveAcarsTrackPoint } from '@/features/acars/types/live';
import type { NavdataResolvedRoute, NavdataRoutePoint, NavdataRouteSegment } from '@/features/navdata/types';
import type { VatsimActiveSector, VatsimGeoJsonGeometry, VatsimSnapshot, VatsimStation } from '@/features/vatsim/types';
import { formatHeading } from '@/features/acars/lib/duration';
import 'leaflet/dist/leaflet.css';
import '@maptiler/sdk/dist/maptiler-sdk.css';

type LeafletModule = typeof import('leaflet');
type AirportPickerRole = 'departure' | 'arrival';

type LocalPilotCardInfo = {
  pilot_display_name?: string | null;
  pilot_username?: string | null;
  pilot_avatar_url?: string | null;
  pilot_signature?: string | null;
  pilot_rank?: string | null;
  pilot_career_label?: string | null;
  pilot_reputation_label?: string | null;
  pilot_total_hours?: number | null;
  pilot_total_flights?: number | null;
  pilot_badges?: string[] | null;
  callsign?: string | null;
  flight_number?: string | null;
  departure_icao?: string | null;
  arrival_icao?: string | null;
  aircraft_type?: string | null;
  aircraft_registration?: string | null;
  phase?: string | null;
};

const WEATHER_MAX_SUPPORTED_ZOOM = 6;
const HOME_MAPTILER_KEY = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim() ?? '';
const HOME_MAP_MIN_ZOOM = 3;
const AIRPORT_GROUND_MIN_LEAFLET_ZOOM = 12;
const LEAFLET_ZOOM_ANIMATION_MS = 250;
const AIRPORT_GROUND_SOURCE_ID = 'home-maptiler-planet';
const AIRPORT_GROUND_SOURCE_LAYER = 'aeroway';
const VATSIM_REFRESH_INTERVAL_MS = 60_000;
const VATSIM_SECTOR_SOURCE_ID = 'home-vatsim-sectors';
const VATSIM_SECTOR_FILL_LAYER_ID = 'home-vatsim-sectors-fill';
const VATSIM_SECTOR_LINE_LAYER_ID = 'home-vatsim-sectors-line';
const VATSIM_SECTOR_SOURCE_TOLERANCE = 0.85;
const AIRPORT_GROUND_LAYER_IDS = [
  'home-airport-ground-apron',
  'home-airport-ground-runway',
  'home-airport-ground-taxiway',
  'home-airport-ground-gate',
  'home-airport-ground-runway-outline',
  'home-airport-ground-taxiway-outline',
  'home-airport-ground-labels',
];
const HOME_AIRPORT_PANE_Z_INDEX = '560';
const HOME_MAP_MAX_BOUNDS: [[number, number], [number, number]] = [
  [-85.05112878, -540],
  [85.05112878, 540],
];
const EMPTY_MAPTILER_STYLE = {
  version: 8 as const,
  ...(HOME_MAPTILER_KEY ? { glyphs: `https://api.maptiler.com/fonts/{fontstack}/{range}.pbf?key=${encodeURIComponent(HOME_MAPTILER_KEY)}` } : {}),
  sources: {},
  layers: [],
};

type MapTilerSyncView = {
  center?: { lat: number; lng: number };
  zoom?: number;
};

type HomeMapTilerOverlay = {
  map: any;
  windLayer: any | null;
  groundLayersReady: boolean;
  vatsimSectorLayersReady: boolean;
  syncedView: { center: { lat: number; lng: number }; zoom: number } | null;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function isFiniteCoordinate(latitude: unknown, longitude: unknown) {
  return typeof latitude === 'number'
    && Number.isFinite(latitude)
    && latitude >= -90
    && latitude <= 90
    && typeof longitude === 'number'
    && Number.isFinite(longitude)
    && longitude >= -540
    && longitude <= 540;
}

function vatsimFacilityColor(facility: string) {
  switch (facility) {
    case 'CTR':
    case 'FSS':
      return { stroke: '#63f0d4', fill: '#0f766e' };
    case 'APP':
    case 'DEP':
      return { stroke: '#8bd6ff', fill: '#0369a1' };
    case 'TWR':
      return { stroke: '#f8e27b', fill: '#a16207' };
    case 'GND':
      return { stroke: '#f6a6ff', fill: '#86198f' };
    case 'DEL':
      return { stroke: '#c4b5fd', fill: '#5b21b6' };
    default:
      return { stroke: '#d1d5db', fill: '#475569' };
  }
}

function formatVatsimRange(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? `${Math.round(value)} nm` : '--';
}

function vatsimControllerLine(name: string | null | undefined) {
  return name?.trim() ? escapeHtml(name.trim()) : 'VATSIM';
}

function vatsimSectorLabelSize(callsign: string): [number, number] {
  return [Math.max(58, Math.min(126, callsign.length * 7 + 14)), 18];
}

function vatsimStationFacilityRank(facility: string) {
  switch (facility) {
    case 'TWR':
      return 0;
    case 'GND':
      return 1;
    case 'DEL':
      return 2;
    case 'APP':
      return 3;
    case 'DEP':
      return 4;
    default:
      return 9;
  }
}

function vatsimStationBadgeLabel(facility: string) {
  switch (facility) {
    case 'TWR':
      return 'T';
    case 'GND':
      return 'G';
    case 'DEL':
      return 'D';
    case 'APP':
      return 'A';
    case 'DEP':
      return 'D';
    default:
      return facility.slice(0, 1) || '?';
  }
}

function sortedVatsimStations(stations: VatsimStation[]) {
  return [...stations].sort((left, right) => {
    const rankDelta = vatsimStationFacilityRank(left.facility) - vatsimStationFacilityRank(right.facility);
    return rankDelta || left.callsign.localeCompare(right.callsign);
  });
}

function vatsimStationBadgeEntries(stations: VatsimStation[]) {
  const entries = new Map<string, { facility: string; stations: VatsimStation[] }>();
  for (const station of sortedVatsimStations(stations)) {
    const entry = entries.get(station.facility);
    if (entry) {
      entry.stations.push(station);
      continue;
    }
    entries.set(station.facility, {
      facility: station.facility,
      stations: [station],
    });
  }
  return [...entries.values()];
}

function vatsimStationBadgeSize(stations: VatsimStation[]): [number, number] {
  const count = Math.max(1, vatsimStationBadgeEntries(stations).length);
  return [count * 15 + Math.max(0, count - 1), 15];
}

function vatsimSectorTooltip(sector: VatsimActiveSector) {
  const title = sector.name?.trim() ? sector.name.trim() : sector.id;
  return `
    <div class="vatsim-tooltip">
      <div class="vatsim-tooltip__head">
        <b>${escapeHtml(sector.callsign)}</b>
        <span>${escapeHtml(sector.facility)}</span>
      </div>
      <div class="vatsim-tooltip__title">${escapeHtml(title)}</div>
      <div class="vatsim-tooltip__row"><span>频率</span><b>${escapeHtml(sector.frequency ?? '--')}</b></div>
      <div class="vatsim-tooltip__row"><span>范围</span><b>${escapeHtml(formatVatsimRange(sector.visualRangeNm))}</b></div>
      <div class="vatsim-tooltip__row"><span>管制员</span><b>${vatsimControllerLine(sector.controllerName)}</b></div>
    </div>
  `;
}

function vatsimStationBadgeHtml(stations: VatsimStation[]) {
  return `<div class="vatsim-station-badges">${vatsimStationBadgeEntries(stations)
    .map((entry) => {
      const facility = escapeHtml(entry.facility.toLowerCase());
      const label = escapeHtml(vatsimStationBadgeLabel(entry.facility));
      const firstStation = entry.stations[0];
      const titleText = entry.stations.length === 1 && firstStation
        ? `${firstStation.callsign}${firstStation.frequency ? ` ${firstStation.frequency}` : ''}`
        : `${entry.facility} x${entry.stations.length}: ${entry.stations.map((station) => station.callsign).join(' / ')}`;
      const title = escapeHtml(titleText);
      return `<span class="vatsim-station-badge vatsim-station-badge--${facility}" title="${title}">${label}</span>`;
    })
    .join('')}</div>`;
}

function vatsimStationGroupTooltip(stations: VatsimStation[]) {
  const sorted = sortedVatsimStations(stations);
  const first = sorted[0];
  const airport = first?.airportIcao
    ? `${first.airportIcao}${first.airportName ? ` · ${first.airportName}` : ''}`
    : first?.airportName ?? 'Airport';
  return `
    <div class="vatsim-tooltip">
      <div class="vatsim-tooltip__head">
        <b>${escapeHtml(airport)}</b>
        <span>${sorted.length} 席位</span>
      </div>
      ${sorted
        .map((station) => `
          <div class="vatsim-tooltip__station">
            <span>${escapeHtml(station.facility)}</span>
            <b>${escapeHtml(station.callsign)}</b>
            <em>${escapeHtml(station.frequency ?? '--')}</em>
          </div>
        `)
        .join('')}
    </div>
  `;
}

function vatsimStationGroups(stations: VatsimStation[]) {
  const groups = new Map<string, {
    airportIcao: string | null;
    airportName: string | null;
    latitude: number;
    longitude: number;
    stations: VatsimStation[];
  }>();

  for (const station of stations) {
    if (!isFiniteCoordinate(station.latitude, station.longitude)) continue;
    for (const longitudeOffset of [-360, 0, 360]) {
      const longitude = station.longitude + longitudeOffset;
      const key = `${station.airportIcao ?? station.callsign}:${station.latitude.toFixed(5)}:${longitude.toFixed(5)}`;
      const group = groups.get(key);
      if (group) {
        group.stations.push(station);
        continue;
      }
      groups.set(key, {
        airportIcao: station.airportIcao ?? null,
        airportName: station.airportName ?? null,
        latitude: station.latitude,
        longitude,
        stations: [station],
      });
    }
  }

  return [...groups.values()].sort((left, right) => {
    const leftKey = left.airportIcao ?? left.stations[0]?.callsign ?? '';
    const rightKey = right.airportIcao ?? right.stations[0]?.callsign ?? '';
    return leftKey.localeCompare(rightKey);
  });
}

function airportGroundMinMapTilerZoom(leafletZoom = AIRPORT_GROUND_MIN_LEAFLET_ZOOM) {
  return leafletZoomToMapTilerZoom(leafletZoom);
}

function resetMapTilerContainerTransform(container: HTMLElement | null) {
  if (!container) return;
  container.style.transform = '';
  container.style.transformOrigin = '';
  container.style.transition = '';
  container.style.willChange = '';
}

function mapTilerOverlayOverscan(size: { x: number; y: number }) {
  return {
    x: Math.min(640, Math.max(220, Math.round(size.x * 0.36))),
    y: Math.min(480, Math.max(180, Math.round(size.y * 0.36))),
  };
}

function getMapTilerCanvas(mapTiler: HomeMapTilerOverlay | null) {
  return (mapTiler?.map?.getCanvas?.() as HTMLCanvasElement | undefined) ?? null;
}

function resetMapTilerCanvasTransform(mapTiler: HomeMapTilerOverlay | null) {
  const canvas = getMapTilerCanvas(mapTiler);
  if (!canvas) return;
  canvas.style.transform = '';
  canvas.style.transformOrigin = '';
  canvas.style.transition = '';
  canvas.style.willChange = '';
}

function applyMapTilerCanvasZoomTransform(map: import('leaflet').Map, mapTiler: HomeMapTilerOverlay, event: import('leaflet').ZoomAnimEvent) {
  const canvas = getMapTilerCanvas(mapTiler);
  if (!canvas) return;
  const scale = map.getZoomScale(event.zoom);
  const nextPixelOrigin = (map as any)._getNewPixelOrigin(event.center, event.zoom) as import('leaflet').Point;
  const mapPanePos = ((map as any)._getMapPanePos?.() ?? { x: 0, y: 0 }) as import('leaflet').Point;
  const currentViewportOrigin = map.getPixelOrigin().subtract(mapPanePos);
  const nextViewportOrigin = nextPixelOrigin.subtract(mapPanePos);
  const overscan = mapTilerOverlayOverscan(map.getSize());
  const offset = currentViewportOrigin.multiplyBy(scale).subtract(nextViewportOrigin);
  const overscanAdjustedOffset = {
    x: Math.round(offset.x + overscan.x * (1 - scale)),
    y: Math.round(offset.y + overscan.y * (1 - scale)),
  };

  canvas.style.transformOrigin = '0 0';
  canvas.style.willChange = 'transform';
  canvas.style.transition = `transform ${LEAFLET_ZOOM_ANIMATION_MS}ms cubic-bezier(0,0,0.25,1)`;
  canvas.style.transform = `translate3d(${overscanAdjustedOffset.x}px, ${overscanAdjustedOffset.y}px, 0px) scale(${scale})`;
}

function applyMapTilerCanvasPanTransform(map: import('leaflet').Map, mapTiler: HomeMapTilerOverlay) {
  const canvas = getMapTilerCanvas(mapTiler);
  const syncedView = mapTiler.syncedView;
  if (!canvas || !syncedView) return;
  if (Math.abs(map.getZoom() - syncedView.zoom) > 0.01) return;

  const syncedCenterPoint = map.latLngToContainerPoint([syncedView.center.lat, syncedView.center.lng]);
  const mapCenterPoint = map.getSize().divideBy(2);
  const offset = syncedCenterPoint.subtract(mapCenterPoint).round();
  canvas.style.transformOrigin = '0 0';
  canvas.style.willChange = 'transform';
  canvas.style.transition = '';
  canvas.style.transform = `translate3d(${offset.x}px, ${offset.y}px, 0px)`;
}

function setAirportGroundLayerVisibility(mapTiler: HomeMapTilerOverlay | null, visible: boolean) {
  const map = mapTiler?.map;
  if (!map) return;
  const visibility = visible ? 'visible' : 'none';
  for (const layerId of AIRPORT_GROUND_LAYER_IDS) {
    try {
      if (map.getLayer?.(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', visibility);
      }
    } catch (error) {
      console.warn('[home-v2] airport ground layer visibility failed', error);
    }
  }
}

function addAirportGroundLayers(mapTiler: HomeMapTilerOverlay) {
  const map = mapTiler.map;
  if (mapTiler.groundLayersReady) return;

  if (!map.getSource?.(AIRPORT_GROUND_SOURCE_ID)) {
    map.addSource(AIRPORT_GROUND_SOURCE_ID, {
      type: 'vector',
      url: `https://api.maptiler.com/tiles/v3/tiles.json?key=${encodeURIComponent(HOME_MAPTILER_KEY)}`,
    });
  }

  const minZoom = airportGroundMinMapTilerZoom();
  const layers = [
    {
      id: 'home-airport-ground-apron',
      type: 'fill',
      source: AIRPORT_GROUND_SOURCE_ID,
      'source-layer': AIRPORT_GROUND_SOURCE_LAYER,
      minzoom: minZoom,
      filter: ['==', ['get', 'class'], 'apron'],
      paint: {
        'fill-color': '#252b2c',
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], minZoom, 0.28, minZoom + 3, 0.52],
        'fill-outline-color': 'rgba(255,255,255,0.08)',
      },
    },
    {
      id: 'home-airport-ground-runway',
      type: 'fill',
      source: AIRPORT_GROUND_SOURCE_ID,
      'source-layer': AIRPORT_GROUND_SOURCE_LAYER,
      minzoom: minZoom,
      filter: ['==', ['get', 'class'], 'runway'],
      paint: {
        'fill-color': '#5b6265',
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], minZoom, 0.54, minZoom + 3, 0.82],
        'fill-outline-color': 'rgba(255,255,255,0.22)',
      },
    },
    {
      id: 'home-airport-ground-taxiway',
      type: 'fill',
      source: AIRPORT_GROUND_SOURCE_ID,
      'source-layer': AIRPORT_GROUND_SOURCE_LAYER,
      minzoom: minZoom + 0.5,
      filter: ['==', ['get', 'class'], 'taxiway'],
      paint: {
        'fill-color': '#303638',
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], minZoom + 0.5, 0.45, minZoom + 3, 0.7],
        'fill-outline-color': 'rgba(245,197,24,0.55)',
      },
    },
    {
      id: 'home-airport-ground-gate',
      type: 'fill',
      source: AIRPORT_GROUND_SOURCE_ID,
      'source-layer': AIRPORT_GROUND_SOURCE_LAYER,
      minzoom: minZoom + 2,
      filter: ['==', ['get', 'class'], 'gate'],
      paint: {
        'fill-color': '#f5c518',
        'fill-opacity': 0.42,
        'fill-outline-color': 'rgba(245,197,24,0.82)',
      },
    },
    {
      id: 'home-airport-ground-runway-outline',
      type: 'line',
      source: AIRPORT_GROUND_SOURCE_ID,
      'source-layer': AIRPORT_GROUND_SOURCE_LAYER,
      minzoom: minZoom,
      filter: ['==', ['get', 'class'], 'runway'],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#8a9296',
        'line-opacity': ['interpolate', ['linear'], ['zoom'], minZoom, 0.45, minZoom + 3, 0.9],
        'line-width': ['interpolate', ['linear'], ['zoom'], minZoom, 2, minZoom + 4, 18],
      },
    },
    {
      id: 'home-airport-ground-taxiway-outline',
      type: 'line',
      source: AIRPORT_GROUND_SOURCE_ID,
      'source-layer': AIRPORT_GROUND_SOURCE_LAYER,
      minzoom: minZoom + 0.5,
      filter: ['==', ['get', 'class'], 'taxiway'],
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#f5c518',
        'line-opacity': ['interpolate', ['linear'], ['zoom'], minZoom + 0.5, 0.48, minZoom + 3, 0.88],
        'line-width': ['interpolate', ['linear'], ['zoom'], minZoom + 0.5, 0.8, minZoom + 4, 3.8],
      },
    },
    {
      id: 'home-airport-ground-labels',
      type: 'symbol',
      source: AIRPORT_GROUND_SOURCE_ID,
      'source-layer': AIRPORT_GROUND_SOURCE_LAYER,
      minzoom: minZoom + 2.2,
      filter: ['match', ['get', 'class'], ['runway', 'taxiway', 'gate'], true, false],
      layout: {
        'text-field': ['coalesce', ['get', 'ref'], ''],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], minZoom + 2.2, 10, minZoom + 5, 14],
        'text-allow-overlap': false,
        'text-ignore-placement': false,
        'symbol-placement': 'point',
      },
      paint: {
        'text-color': '#f8fafc',
        'text-halo-color': '#050505',
        'text-halo-width': 1.8,
        'text-opacity': ['interpolate', ['linear'], ['zoom'], minZoom + 2.2, 0.72, minZoom + 4, 0.96],
      },
    },
  ];

  for (const layer of layers) {
    if (!map.getLayer?.(layer.id)) {
      map.addLayer(layer);
    }
  }

  mapTiler.groundLayersReady = true;
}

function vatsimSectorSimplifyTolerance(zoom: number) {
  if (zoom <= 4) return 0.12;
  if (zoom <= 6) return 0.05;
  if (zoom <= 8) return 0.018;
  if (zoom <= 10) return 0.006;
  return 0;
}

function isCoordinatePair(value: unknown): value is [number, number] {
  return Array.isArray(value)
    && value.length >= 2
    && typeof value[0] === 'number'
    && Number.isFinite(value[0])
    && typeof value[1] === 'number'
    && Number.isFinite(value[1]);
}

function squaredDistanceToSegment(point: [number, number], start: [number, number], end: [number, number]) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  if (dx === 0 && dy === 0) {
    const px = point[0] - start[0];
    const py = point[1] - start[1];
    return px * px + py * py;
  }
  const rawT = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / (dx * dx + dy * dy);
  const t = Math.max(0, Math.min(1, rawT));
  const x = start[0] + t * dx;
  const y = start[1] + t * dy;
  const px = point[0] - x;
  const py = point[1] - y;
  return px * px + py * py;
}

function simplifyDouglasPeucker(points: Array<[number, number]>, tolerance: number) {
  if (points.length <= 2 || tolerance <= 0) return points;
  const toleranceSq = tolerance * tolerance;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop() as [number, number];
    let maxDistance = 0;
    let index = -1;
    for (let cursor = first + 1; cursor < last; cursor += 1) {
      const distance = squaredDistanceToSegment(points[cursor], points[first], points[last]);
      if (distance > maxDistance) {
        maxDistance = distance;
        index = cursor;
      }
    }
    if (index !== -1 && maxDistance > toleranceSq) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  return points.filter((_, index) => keep[index] === 1);
}

function simplifyCoordinateLine(value: unknown, tolerance: number, closed: boolean) {
  if (!Array.isArray(value) || tolerance <= 0) return value;
  const points = value.filter(isCoordinatePair).map(([lon, lat]) => [lon, lat] as [number, number]);
  if (points.length !== value.length) return value;
  if (points.length <= (closed ? 4 : 2)) return points;

  const hasClosingPoint = closed
    && points.length > 3
    && points[0][0] === points[points.length - 1][0]
    && points[0][1] === points[points.length - 1][1];
  const working = hasClosingPoint ? points.slice(0, -1) : points;
  const simplified = simplifyDouglasPeucker(working, tolerance);
  if (closed && simplified.length < 3) return points;
  return hasClosingPoint ? [...simplified, simplified[0]] : simplified;
}

function simplifyVatsimGeometry(geometry: VatsimGeoJsonGeometry, zoom: number): VatsimGeoJsonGeometry {
  const tolerance = vatsimSectorSimplifyTolerance(zoom);
  if (tolerance <= 0) return geometry;

  switch (geometry.type) {
    case 'LineString':
      return { ...geometry, coordinates: simplifyCoordinateLine(geometry.coordinates, tolerance, false) };
    case 'MultiLineString':
      return {
        ...geometry,
        coordinates: Array.isArray(geometry.coordinates)
          ? geometry.coordinates.map((line) => simplifyCoordinateLine(line, tolerance, false))
          : geometry.coordinates,
      };
    case 'Polygon':
      return {
        ...geometry,
        coordinates: Array.isArray(geometry.coordinates)
          ? geometry.coordinates.map((ring) => simplifyCoordinateLine(ring, tolerance, true))
          : geometry.coordinates,
      };
    case 'MultiPolygon':
      return {
        ...geometry,
        coordinates: Array.isArray(geometry.coordinates)
          ? geometry.coordinates.map((polygon) => (
            Array.isArray(polygon)
              ? polygon.map((ring) => simplifyCoordinateLine(ring, tolerance, true))
              : polygon
          ))
          : geometry.coordinates,
      };
    case 'GeometryCollection':
      return {
        ...geometry,
        geometries: geometry.geometries?.map((child) => simplifyVatsimGeometry(child, zoom)),
      };
    default:
      return geometry;
  }
}

function buildVatsimSectorFeatureCollection(sectors: VatsimActiveSector[], zoom: number) {
  return {
    type: 'FeatureCollection',
    features: sectors
      .filter((sector) => sector.geometry?.type)
      .map((sector) => {
        const colors = vatsimFacilityColor(sector.facility);
        return {
          type: 'Feature',
          properties: {
            id: sector.id,
            callsign: sector.callsign,
            facility: sector.facility,
            strokeColor: colors.stroke,
            fillColor: colors.fill,
            lineOpacity: sector.oceanic ? 0.32 : 0.46,
            fillOpacity: sector.oceanic ? 0.025 : 0.045,
            lineWidth: sector.oceanic ? 0.75 : 1.1,
          },
          geometry: simplifyVatsimGeometry(sector.geometry, zoom),
        };
      }),
  };
}

function upsertVatsimSectorWebglLayers(mapTiler: HomeMapTilerOverlay, sectors: VatsimActiveSector[], zoom: number) {
  const map = mapTiler.map;
  const data = buildVatsimSectorFeatureCollection(sectors, zoom);
  const source = map.getSource?.(VATSIM_SECTOR_SOURCE_ID);

  if (source?.setData) {
    source.setData(data);
  } else {
    map.addSource(VATSIM_SECTOR_SOURCE_ID, {
      type: 'geojson',
      data,
      tolerance: VATSIM_SECTOR_SOURCE_TOLERANCE,
      buffer: 32,
    });
  }

  if (!map.getLayer?.(VATSIM_SECTOR_FILL_LAYER_ID)) {
    map.addLayer({
      id: VATSIM_SECTOR_FILL_LAYER_ID,
      type: 'fill',
      source: VATSIM_SECTOR_SOURCE_ID,
      paint: {
        'fill-color': ['coalesce', ['get', 'fillColor'], '#0f766e'],
        'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.04],
      },
    });
  }

  if (!map.getLayer?.(VATSIM_SECTOR_LINE_LAYER_ID)) {
    map.addLayer({
      id: VATSIM_SECTOR_LINE_LAYER_ID,
      type: 'line',
      source: VATSIM_SECTOR_SOURCE_ID,
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': ['coalesce', ['get', 'strokeColor'], '#63f0d4'],
        'line-opacity': ['coalesce', ['get', 'lineOpacity'], 0.42],
        'line-width': ['coalesce', ['get', 'lineWidth'], 1],
      },
    });
  }

  mapTiler.vatsimSectorLayersReady = true;
}

function removeVatsimSectorWebglLayers(mapTiler: HomeMapTilerOverlay | null) {
  const map = mapTiler?.map;
  if (!map) return;

  for (const layerId of [VATSIM_SECTOR_LINE_LAYER_ID, VATSIM_SECTOR_FILL_LAYER_ID]) {
    try {
      if (map.getLayer?.(layerId)) map.removeLayer(layerId);
    } catch (error) {
      console.warn('[home-v2] VATSIM sector layer removal failed', error);
    }
  }

  try {
    if (map.getSource?.(VATSIM_SECTOR_SOURCE_ID)) map.removeSource(VATSIM_SECTOR_SOURCE_ID);
  } catch (error) {
    console.warn('[home-v2] VATSIM sector source removal failed', error);
  }

  mapTiler.vatsimSectorLayersReady = false;
}

type LivePilotMetric = {
  value: string;
  unit: string;
  label: string;
  tone?: 'positive' | 'negative';
};

function formatSpeedMetric(value: number | null | undefined): LivePilotMetric {
  if (value == null || !Number.isFinite(value)) return { value: '---', unit: 'kt', label: '地速 (GS)' };
  return { value: String(Math.round(value)), unit: 'kt', label: '地速 (GS)' };
}

function formatAltitudeMetric(value: number | null | undefined): LivePilotMetric {
  if (value == null || !Number.isFinite(value)) return { value: '---', unit: 'ft', label: '高度 (ALT)' };
  return {
    value: Math.max(0, Math.round(value)).toLocaleString('en-US'),
    unit: 'ft',
    label: '高度 (ALT)',
  };
}

function formatHeadingMetric(value: number | null | undefined): LivePilotMetric {
  return { value: formatHeading(value ?? undefined), unit: '', label: '航向 (HDG)' };
}

function formatVerticalSpeedMetric(value: number | null | undefined): LivePilotMetric {
  if (value == null || !Number.isFinite(value)) return { value: '---', unit: 'fpm', label: '爬升率 (VS)' };
  const rounded = Math.round(value);
  return {
    value: `${rounded > 0 ? '+' : ''}${rounded.toLocaleString('en-US')}`,
    unit: 'fpm',
    label: '爬升率 (VS)',
    tone: rounded > 0 ? 'positive' : rounded < 0 ? 'negative' : undefined,
  };
}

function renderMetric(metric: LivePilotMetric) {
  const toneClass = metric.tone ? ` live-pilot-card__metric-value--${metric.tone}` : '';
  const unit = metric.unit ? `<small>${escapeHtml(metric.unit)}</small>` : '';
  return `
    <div class="live-pilot-card__metric">
      <b class="live-pilot-card__metric-value${toneClass}">
        <strong>${escapeHtml(metric.value)}</strong>${unit}
      </b>
      <span>${escapeHtml(metric.label)}</span>
    </div>
  `;
}

function initialsFromText(value: string) {
  const compact = value.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  if (!compact) return 'AC';
  return compact.slice(0, 2);
}

function levelToneFromText(value: string, fallback: string) {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return fallback;
  if (normalized.includes('basalt')) return 'basalt';
  if (normalized.includes('granite')) return 'granite';
  if (normalized.includes('marble')) return 'marble';
  if (normalized.includes('onyx')) return 'onyx';
  if (normalized.includes('rated')) return 'rated';
  if (normalized.includes('stable')) return 'stable';
  if (normalized.includes('skilled')) return 'skilled';
  if (normalized.includes('expert')) return 'expert';
  if (normalized.includes('elite')) return 'elite';
  if (normalized.includes('mentor')) return 'mentor';
  if (normalized.includes('master')) return 'master';
  if (normalized.includes('novice')) return 'novice';
  return fallback;
}

type LivePilotCardAirports = {
  departureName?: string | null;
  arrivalName?: string | null;
};

function buildLivePilotCardTooltip(flight: LiveAcarsFlight, airports: LivePilotCardAirports = {}) {
  const heading = ((toNumber(flight.heading_deg, 0) % 360) + 360) % 360;
  const verticalSpeed = toNumber(flight.vertical_speed_fpm, Number.NaN);
  const callsign = escapeHtml(flight.callsign || flight.flight_number || 'ACARS');
  const flightNumber = flight.flight_number && flight.flight_number !== flight.callsign ? ` / ${flight.flight_number}` : '';
  const departure = escapeHtml(flight.departure_icao || '----');
  const arrival = escapeHtml(flight.arrival_icao || '----');
  const departureName = airports.departureName?.trim() ? escapeHtml(airports.departureName.trim()) : '';
  const arrivalName = airports.arrivalName?.trim() ? escapeHtml(airports.arrivalName.trim()) : '';
  const aircraftMeta = [flight.aircraft_type, flight.aircraft_registration]
    .filter((item): item is string => Boolean(item && item.trim()))
    .join(' • ') || 'Aircraft';
  const phaseLabel = flight.on_ground === true ? 'ON GROUND' : flight.phase?.trim();
  const pilotName = flight.pilot_display_name || flight.pilot_username || flight.callsign || flight.flight_number || 'Live Pilot';
  const pilotSignature = flight.pilot_signature || 'Clear skies, steady hands.';
  const careerLabel = flight.pilot_career_label?.trim() || 'Member';
  const reputationLabel = flight.pilot_reputation_label?.trim() || 'Novice';
  const pilotInitials = initialsFromText(pilotName);
  const speedMetric = formatSpeedMetric(flight.ground_speed_kts);
  const altitudeMetric = formatAltitudeMetric(flight.altitude_ft);
  const headingMetric = formatHeadingMetric(heading);
  const verticalSpeedMetric = formatVerticalSpeedMetric(Number.isFinite(verticalSpeed) ? verticalSpeed : undefined);
  const avatar = flight.pilot_avatar_url
    ? `<img src="${escapeHtml(flight.pilot_avatar_url)}" alt="" />`
    : `<span>${escapeHtml(pilotInitials)}</span>`;
  const badges = [careerLabel, reputationLabel]
    .slice(0, 2)
    .map((badge, index) => {
      const kind = index === 0 ? 'career' : 'reputation';
      const tone = levelToneFromText(badge, index === 0 ? 'member' : 'novice');
      return `<span class="live-pilot-card__badge live-pilot-card__badge--${kind} live-pilot-card__badge--${tone}">${escapeHtml(badge)}</span>`;
    })
    .join('');
  const badgeRail = `<span class="live-pilot-card__badge-rail">${badges}</span>`;

  return `
    <div class="live-pilot-card" style="--live-card-heading:${heading}deg">
      <div class="live-pilot-card__header">
        <div class="live-pilot-card__flight-panel">
          <div class="live-pilot-card__status">
            <span></span>
            <b>Live ACARS</b>
          </div>
          <div class="live-pilot-card__flight-title">
            <b>${callsign}</b>
            <span>${escapeHtml(flightNumber)}</span>
          </div>
          <div class="live-pilot-card__hero-meta">
            <span>${escapeHtml(aircraftMeta)}</span>
            ${phaseLabel ? `<em class="live-pilot-card__phase-tag">${escapeHtml(phaseLabel)}</em>` : ''}
          </div>
        </div>

        <div class="live-pilot-card__crew">
          <div class="live-pilot-card__avatar">${avatar}</div>
          <div class="live-pilot-card__crew-copy">
            <div class="live-pilot-card__crew-name">
              <b>${escapeHtml(pilotName)}</b>
              ${badgeRail}
            </div>
            <p>${escapeHtml(pilotSignature)}</p>
          </div>
        </div>
      </div>

      <div class="live-pilot-card__route-flow">
        <div class="live-pilot-card__airport live-pilot-card__airport--departure">
          <b>${departure}</b>
          ${departureName ? `<small>${departureName}</small>` : ''}
        </div>
        <div class="live-pilot-card__route-line" aria-hidden="true">
          <span></span>
          <i>✈</i>
          <span></span>
        </div>
        <div class="live-pilot-card__airport live-pilot-card__airport--arrival">
          <b>${arrival}</b>
          ${arrivalName ? `<small>${arrivalName}</small>` : ''}
        </div>
      </div>

      <div class="live-pilot-card__telemetry">
        ${renderMetric(speedMetric)}
        ${renderMetric(altitudeMetric)}
        ${renderMetric(headingMetric)}
        ${renderMetric(verticalSpeedMetric)}
      </div>
    </div>
  `;
}

export function AirlineOperationsMap({
  className,
  simulatorStatus,
  departureAirport,
  arrivalAirport,
  departureRouteNetwork,
  resolvedRoute,
  trackPoints = [],
  liveAircraft,
  acarsActive = false,
  liveTraffic = [],
  liveFlightCount,
  localPilotCard,
  selectedLiveTraffic,
  selectedLiveTrack = [],
  onLiveTrafficSelect,
  onAirportPick,
}: {
  className?: string;
  simulatorStatus: string;
  departureAirport?: SelectedAirport | null;
  arrivalAirport?: SelectedAirport | null;
  departureRouteNetwork?: DepartureRouteNetwork | null;
  resolvedRoute?: NavdataResolvedRoute | null;
  trackPoints?: PositionReport[];
  liveAircraft?: { latitude: number; longitude: number; heading?: number } | null;
  acarsActive?: boolean;
  liveTraffic?: LiveAcarsFlight[];
  liveFlightCount?: number;
  localPilotCard?: LocalPilotCardInfo | null;
  selectedLiveTraffic?: LiveAcarsFlight | null;
  selectedLiveTrack?: LiveAcarsTrackPoint[];
  onLiveTrafficSelect?: (flight: LiveAcarsFlight) => void;
  onAirportPick?: (role: AirportPickerRole, airport: AirportMapPoint) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapTilerContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const baseLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);
  const weatherLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const labelsLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const airportLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const airportRendererRef = useRef<import('leaflet').Renderer | null>(null);
  const routeLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const vatsimLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const liveTrafficLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const selectedLiveTrackLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const mapTilerRef = useRef<HomeMapTilerOverlay | null>(null);
  const airportIndexLoadedRef = useRef(false);
  const airportViewportTimerRef = useRef<number | null>(null);
  const [mapReadyTick, setMapReadyTick] = useState(0);
  const mapView = useHomeV2UiStore((state) => state.mapView);
  const setMapView = useHomeV2UiStore((state) => state.setMapView);
  const weatherEnabled = useHomeV2UiStore((state) => state.weatherEnabled);
  const setWeatherEnabled = useHomeV2UiStore((state) => state.setWeatherEnabled);
  const [weatherTileUrl, setWeatherTileUrl] = useState<string | null>(null);
  const [weatherBlockedFromZoom, setWeatherBlockedFromZoom] = useState<number | null>(null);
  const windRequested = useHomeV2UiStore((state) => state.windRequested);
  const setWindRequested = useHomeV2UiStore((state) => state.setWindRequested);
  const windOpacity = useHomeV2UiStore((state) => state.windOpacity);
  const setWindOpacity = useHomeV2UiStore((state) => state.setWindOpacity);
  const [windLayerVisible, setWindLayerVisible] = useState(false);
  const [windLayerReadyTick, setWindLayerReadyTick] = useState(0);
  const [windInitRetryTick, setWindInitRetryTick] = useState(0);
  const windInitRetryCountRef = useRef(0);
  const labelsEnabled = useHomeV2UiStore((state) => state.labelsEnabled);
  const setLabelsEnabled = useHomeV2UiStore((state) => state.setLabelsEnabled);
  const airportLayerEnabled = useHomeV2UiStore((state) => state.airportLayerEnabled);
  const setAirportLayerEnabled = useHomeV2UiStore((state) => state.setAirportLayerEnabled);
  const airportGroundLayerEnabled = useHomeV2UiStore((state) => state.airportGroundLayerEnabled);
  const setAirportGroundLayerEnabled = useHomeV2UiStore((state) => state.setAirportGroundLayerEnabled);
  const vatsimLayerEnabled = useHomeV2UiStore((state) => state.vatsimLayerEnabled);
  const setVatsimLayerEnabled = useHomeV2UiStore((state) => state.setVatsimLayerEnabled);
  const routePointInfoEnabled = useHomeV2UiStore((state) => state.routePointInfoEnabled);
  const setRoutePointInfoEnabled = useHomeV2UiStore((state) => state.setRoutePointInfoEnabled);
  const [airportGroundLayerReady, setAirportGroundLayerReady] = useState(false);
  const [vatsimWebglLayerVisible, setVatsimWebglLayerVisible] = useState(false);
  const [vatsimSnapshot, setVatsimSnapshot] = useState<VatsimSnapshot | null>(null);
  const [airportPoints, setAirportPoints] = useState<AirportMapPoint[]>([]);
  const [airportViewportTick, setAirportViewportTick] = useState(0);
  const mapZoom = mapView.zoom;
  const airportGroundInZoomRange = mapZoom >= AIRPORT_GROUND_MIN_LEAFLET_ZOOM;
  const mapTilerOverlayVisible = windLayerVisible
    || vatsimWebglLayerVisible
    || (airportGroundLayerEnabled && airportGroundInZoomRange && Boolean(HOME_MAPTILER_KEY));
  const airportNameByIcao = useMemo(() => {
    const names = new Map<string, string>();
    for (const airport of airportPoints) {
      if (airport.name?.trim()) names.set(airport.icao.trim().toUpperCase(), airport.name.trim());
    }
    if (departureAirport?.name?.trim()) names.set(departureAirport.icao.trim().toUpperCase(), departureAirport.name.trim());
    if (arrivalAirport?.name?.trim()) names.set(arrivalAirport.icao.trim().toUpperCase(), arrivalAirport.name.trim());
    return names;
  }, [airportPoints, arrivalAirport, departureAirport]);

  const airportNameFor = useCallback((icao: string | null | undefined) => {
    const key = icao?.trim().toUpperCase();
    return key ? airportNameByIcao.get(key) ?? null : null;
  }, [airportNameByIcao]);

  const scheduleAirportViewportRefresh = useCallback((delayMs = 140) => {
    if (airportViewportTimerRef.current != null) {
      window.clearTimeout(airportViewportTimerRef.current);
      airportViewportTimerRef.current = null;
    }
    airportViewportTimerRef.current = window.setTimeout(() => {
      airportViewportTimerRef.current = null;
      setAirportViewportTick((value) => value + 1);
    }, delayMs);
  }, []);

  const syncMapTilerToLeaflet = useCallback((mapTiler = mapTilerRef.current, view?: MapTilerSyncView | null) => {
    const map = mapRef.current;
    if (!map || !mapTiler) return;
    try {
      const center = view?.center ?? map.getCenter();
      const zoom = typeof view?.zoom === 'number' ? view.zoom : map.getZoom();
      const container = mapTilerContainerRef.current;
      if (container) {
        resetMapTilerContainerTransform(container);
        const size = map.getSize();
        const overscan = mapTilerOverlayOverscan(size);
        container.style.left = `${-overscan.x}px`;
        container.style.top = `${-overscan.y}px`;
        container.style.right = 'auto';
        container.style.bottom = 'auto';
        container.style.width = `${size.x + overscan.x * 2}px`;
        container.style.height = `${size.y + overscan.y * 2}px`;
      }
      resetMapTilerCanvasTransform(mapTiler);
      mapTiler.map.resize?.();
      const target = {
        center: [center.lng, center.lat],
        zoom: leafletZoomToMapTilerZoom(zoom),
      };
      mapTiler.map.stop?.();
      mapTiler.map.jumpTo(target);
      mapTiler.map.triggerRepaint?.();
      mapTiler.syncedView = {
        center: { lat: center.lat, lng: center.lng },
        zoom,
      };
    } catch (error) {
      console.warn('[home-v2] MapTiler overlay sync failed', error);
    }
  }, []);

  const handleWindToggle = useCallback(() => {
    setWindRequested(!windRequested);
  }, [setWindRequested, windRequested]);

  const ensureMapTilerMap = useCallback((maptilersdk: any) => {
    const map = mapRef.current;
    const container = mapTilerContainerRef.current;
    if (!map || !container || !HOME_MAPTILER_KEY) return null;
    maptilersdk.config.apiKey = HOME_MAPTILER_KEY;
    if (!mapTilerRef.current) {
      const center = map.getCenter();
      const mtMap = new maptilersdk.Map({
        container,
        style: EMPTY_MAPTILER_STYLE,
        center: [center.lng, center.lat],
        zoom: leafletZoomToMapTilerZoom(map.getZoom()),
        projection: 'mercator',
        pitch: 0,
        bearing: 0,
        interactive: false,
        fadeDuration: 0,
      });
      mapTilerRef.current = {
        map: mtMap,
        windLayer: null,
        groundLayersReady: false,
        vatsimSectorLayersReady: false,
        syncedView: null,
      };
    }
    syncMapTilerToLeaflet(mapTilerRef.current);
    return mapTilerRef.current;
  }, [syncMapTilerToLeaflet]);

  const stopWindLayer = useCallback(() => {
    const mapTiler = mapTilerRef.current;
    if (!mapTiler) {
      setWindLayerVisible(false);
      return;
    }
    try {
      mapTiler.windLayer?.animate?.(0);
      mapTiler.windLayer?.setOpacity?.(0);
    } catch (error) {
      console.warn('[home-v2] wind layer stop failed', error);
    }
    setWindLayerVisible(false);
  }, []);

  const disposeMapTilerOverlay = useCallback(() => {
    const mapTiler = mapTilerRef.current;
    mapTilerRef.current = null;
    if (!mapTiler) {
      setWindLayerVisible(false);
      setAirportGroundLayerReady(false);
      setVatsimWebglLayerVisible(false);
      return;
    }
    try {
      mapTiler.windLayer?.animate?.(0);
      mapTiler.windLayer?.setOpacity?.(0);
    } catch (error) {
      console.warn('[home-v2] wind layer stop failed', error);
    }
    try {
      mapTiler.map?.remove?.();
    } catch (error) {
      console.warn('[home-v2] MapTiler overlay dispose failed', error);
    }
    setWindLayerVisible(false);
    setAirportGroundLayerReady(false);
    setVatsimWebglLayerVisible(false);
  }, []);

  useEffect(() => {
    let disposed = false;

    void (async () => {
      const L = await import('leaflet');
      if (disposed || !containerRef.current) return;

      leafletRef.current = L;
      const initialView = useHomeV2UiStore.getState().mapView;
      const map = L.map(containerRef.current, {
        zoomControl: false,
        attributionControl: false,
        worldCopyJump: false,
        preferCanvas: true,
        fadeAnimation: false,
        minZoom: HOME_MAP_MIN_ZOOM,
        maxBounds: HOME_MAP_MAX_BOUNDS,
        maxBoundsViscosity: 1,
      }).setView(initialView.center, initialView.zoom);
      map.getContainer().style.background = 'transparent';

      const weatherPane = map.createPane('home-weather-overlay');
      weatherPane.style.zIndex = '340';
      weatherPane.style.pointerEvents = 'none';
      const labelsPane = map.createPane('home-labels-overlay');
      labelsPane.style.zIndex = '430';
      labelsPane.style.pointerEvents = 'none';
      const routePane = map.createPane('home-route-overlay');
      routePane.style.zIndex = '520';
      routePane.style.pointerEvents = 'none';
      const liveTrackPane = map.createPane('home-live-track-overlay');
      liveTrackPane.style.zIndex = '535';
      liveTrackPane.style.pointerEvents = 'none';
      const vatsimSectorPane = map.createPane('home-vatsim-sector-overlay');
      vatsimSectorPane.style.zIndex = '540';
      vatsimSectorPane.style.pointerEvents = 'none';
      const routePointPane = map.createPane('home-route-point-overlay');
      routePointPane.style.zIndex = '545';
      const vatsimStationPane = map.createPane('home-vatsim-station-overlay');
      vatsimStationPane.style.zIndex = '555';
      vatsimStationPane.style.pointerEvents = 'none';
      const airportPane = map.createPane('home-airport-overlay');
      airportPane.style.zIndex = HOME_AIRPORT_PANE_Z_INDEX;
      airportPane.style.pointerEvents = 'none';
      const vatsimLabelPane = map.createPane('home-vatsim-label-overlay');
      vatsimLabelPane.style.zIndex = '565';
      vatsimLabelPane.style.pointerEvents = 'none';
      const routeDestinationPane = map.createPane('home-route-destination-overlay');
      routeDestinationPane.style.zIndex = '575';
      routeDestinationPane.style.pointerEvents = 'none';
      const ownshipPane = map.createPane('home-ownship-overlay');
      ownshipPane.style.zIndex = '585';
      ownshipPane.style.pointerEvents = 'none';
      const liveTrafficPane = map.createPane('home-live-traffic-overlay');
      liveTrafficPane.style.zIndex = '590';
      liveTrafficPane.style.pointerEvents = 'none';

      mapRef.current = map;
      window.setTimeout(() => map.invalidateSize(), 120);
      setMapReadyTick((tick) => tick + 1);
      const rememberMapView = () => {
        const center = map.getCenter();
        setMapView({ center: [center.lat, center.lng], zoom: map.getZoom() });
      };
      rememberMapView();
      map.on('zoomend', () => {
        rememberMapView();
        scheduleAirportViewportRefresh(160);
      });
      map.on('moveend', () => {
        rememberMapView();
        scheduleAirportViewportRefresh(120);
      });
    })();

    return () => {
      disposed = true;
      airportRendererRef.current?.remove();
      airportRendererRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
      baseLayerRef.current = null;
      layerGroupRef.current = null;
      weatherLayerRef.current = null;
      labelsLayerRef.current = null;
      airportLayerRef.current = null;
      routeLayerRef.current = null;
      vatsimLayerRef.current = null;
      liveTrafficLayerRef.current = null;
      selectedLiveTrackLayerRef.current = null;
      if (airportViewportTimerRef.current != null) window.clearTimeout(airportViewportTimerRef.current);
      disposeMapTilerOverlay();
    };
  }, [disposeMapTilerOverlay, scheduleAirportViewportRefresh, setMapView]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    baseLayerRef.current?.remove();
    baseLayerRef.current = null;

    const layer = L.tileLayer(CARTO_DARK_BASE_TILE_URL, {
      opacity: 1,
      minZoom: HOME_MAP_MIN_ZOOM,
      maxZoom: 20,
      subdomains: ['a', 'b', 'c'],
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 2,
    });
    layer.addTo(map);
    baseLayerRef.current = layer;

    return () => {
      layer.remove();
      if (baseLayerRef.current === layer) baseLayerRef.current = null;
    };
  }, [mapReadyTick]);

  useEffect(() => {
    if (!weatherEnabled) return;
    let cancelled = false;
    const loadWeatherFrame = async () => {
      try {
        const response = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
          method: 'GET',
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const resolved = resolveRainViewerLatestTile(await response.json());
        if (cancelled) return;
        setWeatherTileUrl(resolved.url);
        setWeatherBlockedFromZoom(null);
      } catch {
        if (!cancelled) setWeatherTileUrl(null);
      }
    };
    void loadWeatherFrame();
    const timer = window.setInterval(loadWeatherFrame, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [weatherEnabled]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    weatherLayerRef.current?.remove();
    weatherLayerRef.current = null;
    const runtimeMaxZoom =
      weatherBlockedFromZoom != null
        ? Math.min(WEATHER_MAX_SUPPORTED_ZOOM, weatherBlockedFromZoom - 1)
        : WEATHER_MAX_SUPPORTED_ZOOM;
    if (!weatherEnabled || !weatherTileUrl || mapZoom > runtimeMaxZoom) return;
    const layer = L.tileLayer(weatherTileUrl, {
      pane: 'home-weather-overlay',
      opacity: 0.5,
      maxNativeZoom: runtimeMaxZoom,
      maxZoom: runtimeMaxZoom,
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 1,
    });
    layer.on('tileerror', () => {
      const currentZoom = map.getZoom();
      setWeatherBlockedFromZoom((prev) => (prev == null ? currentZoom : Math.min(prev, currentZoom)));
    });
    layer.addTo(map);
    weatherLayerRef.current = layer;
  }, [weatherEnabled, weatherTileUrl, mapReadyTick, mapZoom, weatherBlockedFromZoom]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    labelsLayerRef.current?.remove();
    labelsLayerRef.current = null;
    if (!labelsEnabled) return;
    const layer = L.tileLayer(CARTO_DARK_LABELS_TILE_URL, {
      pane: 'home-labels-overlay',
      opacity: 0.5,
      maxZoom: 20,
      subdomains: ['a', 'b', 'c'],
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 2,
    });
    layer.addTo(map);
    labelsLayerRef.current = layer;
  }, [labelsEnabled, mapReadyTick]);

  useEffect(() => {
    const hideGroundLayer = () => {
      setAirportGroundLayerVisibility(mapTilerRef.current, false);
      setAirportGroundLayerReady(false);
    };

    if (!airportGroundLayerEnabled) {
      hideGroundLayer();
      if (!windRequested && !vatsimLayerEnabled) disposeMapTilerOverlay();
      return;
    }
    if (!mapReadyTick) return;
    if (!airportGroundInZoomRange) {
      hideGroundLayer();
      if (!windRequested && !vatsimLayerEnabled) disposeMapTilerOverlay();
      return;
    }
    if (!HOME_MAPTILER_KEY) {
      console.warn('[home-v2] airport ground layer skipped: missing VITE_MAPTILER_KEY');
      hideGroundLayer();
      return;
    }

    let cancelled = false;
    let loadHandler: (() => void) | null = null;
    let attachFallbackTimer: number | null = null;
    const initAirportGroundLayer = async () => {
      try {
        const maptilersdk = await import('@maptiler/sdk');
        if (cancelled) return;
        const mapTiler = ensureMapTilerMap(maptilersdk);
        if (!mapTiler) return;
        const attachLayers = () => {
          try {
            if (cancelled) return;
            addAirportGroundLayers(mapTiler);
            setAirportGroundLayerVisibility(mapTiler, true);
            syncMapTilerToLeaflet(mapTiler);
            setAirportGroundLayerReady(true);
          } catch (error) {
            console.warn('[home-v2] airport ground layer failed', error);
            hideGroundLayer();
          }
        };
        if (!mapTiler.map.loaded()) {
          loadHandler = attachLayers;
          mapTiler.map.once('load', loadHandler);
          attachFallbackTimer = window.setTimeout(attachLayers, 300);
          return;
        }
        attachLayers();
      } catch (error) {
        console.warn('[home-v2] airport ground layer init failed', error);
        hideGroundLayer();
      }
    };
    void initAirportGroundLayer();
    return () => {
      cancelled = true;
      if (attachFallbackTimer != null) {
        window.clearTimeout(attachFallbackTimer);
      }
      if (loadHandler && mapTilerRef.current?.map?.off) {
        try {
          mapTilerRef.current.map.off('load', loadHandler);
        } catch {
          // MapTiler may already be disposed.
        }
      }
    };
  }, [airportGroundInZoomRange, airportGroundLayerEnabled, disposeMapTilerOverlay, ensureMapTilerMap, mapReadyTick, syncMapTilerToLeaflet, vatsimLayerEnabled, windRequested]);

  useEffect(() => {
    if (!vatsimLayerEnabled || !mapReadyTick) {
      setVatsimSnapshot(null);
      return;
    }

    let cancelled = false;
    const loadSnapshot = async () => {
      try {
        const snapshot = await fetchVatsimSnapshot();
        if (!cancelled) setVatsimSnapshot(snapshot);
      } catch (error) {
        console.warn('[home-v2] VATSIM snapshot failed', error);
        if (!cancelled) setVatsimSnapshot(null);
      }
    };

    void loadSnapshot();
    const timer = window.setInterval(loadSnapshot, VATSIM_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [mapReadyTick, vatsimLayerEnabled]);

  useEffect(() => {
    if (!vatsimLayerEnabled || !vatsimSnapshot?.sectors.length || !mapReadyTick) {
      removeVatsimSectorWebglLayers(mapTilerRef.current);
      setVatsimWebglLayerVisible(false);
      if (!windRequested && (!airportGroundLayerEnabled || !airportGroundInZoomRange)) {
        disposeMapTilerOverlay();
      }
      return;
    }

    if (!HOME_MAPTILER_KEY) {
      console.warn('[home-v2] VATSIM sector WebGL layer skipped: missing VITE_MAPTILER_KEY');
      removeVatsimSectorWebglLayers(mapTilerRef.current);
      setVatsimWebglLayerVisible(false);
      return;
    }

    let cancelled = false;
    let loadHandler: (() => void) | null = null;
    let attachFallbackTimer: number | null = null;

    const attachSectorLayers = (mapTiler: HomeMapTilerOverlay) => {
      try {
        if (cancelled) return;
        upsertVatsimSectorWebglLayers(mapTiler, vatsimSnapshot.sectors, mapRef.current?.getZoom() ?? mapZoom);
        syncMapTilerToLeaflet(mapTiler);
        setVatsimWebglLayerVisible(true);
      } catch (error) {
        console.warn('[home-v2] VATSIM sector WebGL layer failed', error);
        removeVatsimSectorWebglLayers(mapTiler);
        setVatsimWebglLayerVisible(false);
      }
    };

    const initVatsimSectorLayer = async () => {
      try {
        const maptilersdk = await import('@maptiler/sdk');
        if (cancelled) return;
        const mapTiler = ensureMapTilerMap(maptilersdk);
        if (!mapTiler) return;
        if (!mapTiler.map.loaded()) {
          loadHandler = () => attachSectorLayers(mapTiler);
          mapTiler.map.once('load', loadHandler);
          attachFallbackTimer = window.setTimeout(() => attachSectorLayers(mapTiler), 300);
          return;
        }
        attachSectorLayers(mapTiler);
      } catch (error) {
        console.warn('[home-v2] VATSIM sector WebGL layer init failed', error);
        setVatsimWebglLayerVisible(false);
      }
    };

    void initVatsimSectorLayer();
    return () => {
      cancelled = true;
      if (attachFallbackTimer != null) {
        window.clearTimeout(attachFallbackTimer);
      }
      if (loadHandler && mapTilerRef.current?.map?.off) {
        try {
          mapTilerRef.current.map.off('load', loadHandler);
        } catch {
          // MapTiler may already be disposed.
        }
      }
    };
  }, [
    airportGroundInZoomRange,
    airportGroundLayerEnabled,
    disposeMapTilerOverlay,
    ensureMapTilerMap,
    mapReadyTick,
    mapZoom,
    syncMapTilerToLeaflet,
    vatsimLayerEnabled,
    vatsimSnapshot,
    windRequested,
  ]);

  useEffect(() => {
    const needsAirportIndex = airportLayerEnabled || liveTraffic.length > 0 || (departureRouteNetwork?.routes.length ?? 0) > 0;
    if (!needsAirportIndex || !mapReadyTick || airportIndexLoadedRef.current) return;
    let cancelled = false;
    const loadAirportIndex = async () => {
      try {
        const points = await fetchAirportMapIndex();
        if (cancelled) return;
        airportIndexLoadedRef.current = true;
        setAirportPoints(points);
      } catch {
        if (!cancelled) setAirportPoints([]);
      }
    };
    void loadAirportIndex();
    return () => {
      cancelled = true;
    };
  }, [airportLayerEnabled, departureRouteNetwork?.routes.length, liveTraffic.length, mapReadyTick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    vatsimLayerRef.current?.remove();
    vatsimLayerRef.current = null;
    if (!vatsimLayerEnabled || !vatsimSnapshot) return;

    const group = L.layerGroup();

    for (const sector of buildVatsimSectorLabelData(vatsimSnapshot.sectors)) {
      if (isFiniteCoordinate(sector.labelLatitude, sector.labelLongitude)) {
        const labelSize = vatsimSectorLabelSize(sector.callsign);
        const [labelOffsetX, labelOffsetY] = sector.labelOffset;
        const label = L.marker([sector.labelLatitude as number, sector.labelLongitude as number], {
          pane: 'home-vatsim-label-overlay',
          interactive: true,
          keyboard: false,
          icon: L.divIcon({
            className: 'vatsim-sector-label',
            html: `<span>${escapeHtml(sector.callsign)}</span>`,
            iconSize: labelSize,
            iconAnchor: [labelSize[0] / 2 - labelOffsetX, labelSize[1] / 2 - labelOffsetY],
          }),
        });
        const tooltip = vatsimSectorTooltip(sector);
        label.bindTooltip(tooltip, {
          className: 'vatsim-sector-tooltip',
          sticky: true,
          direction: 'top',
          opacity: 1,
        });
        label.on('mouseover', () => label.openTooltip());
        label.on('mouseout', () => label.closeTooltip());
        label.on('click', () => label.openTooltip());
        label.on('add', () => {
          const element = label.getElement();
          if (!element) return;
          element.addEventListener('mouseenter', () => label.openTooltip());
          element.addEventListener('mouseleave', () => label.closeTooltip());
          element.addEventListener('click', () => label.openTooltip());
        });
        label.addTo(group);
      }
    }

    for (const stationGroup of vatsimStationGroups(vatsimSnapshot.stations)) {
      const stations = sortedVatsimStations(stationGroup.stations);
      const iconSize = vatsimStationBadgeSize(stations);
      const marker = L.marker([stationGroup.latitude, stationGroup.longitude], {
        pane: 'home-vatsim-station-overlay',
        interactive: true,
        keyboard: false,
        icon: L.divIcon({
          className: 'vatsim-station-badge-marker',
          html: vatsimStationBadgeHtml(stations),
          iconSize,
          iconAnchor: [iconSize[0] / 2, -9],
        }),
      });
      marker.bindTooltip(vatsimStationGroupTooltip(stations), {
        className: 'vatsim-sector-tooltip',
        sticky: true,
        direction: 'top',
        offset: [0, -21],
        opacity: 1,
      });
      marker.on('mouseover', () => marker.openTooltip());
      marker.on('click', () => marker.openTooltip());
      marker.addTo(group);
    }

    group.addTo(map);
    vatsimLayerRef.current = group;
    return () => {
      group.remove();
      if (vatsimLayerRef.current === group) vatsimLayerRef.current = null;
    };
  }, [mapReadyTick, vatsimLayerEnabled, vatsimSnapshot]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    airportLayerRef.current?.remove();
    airportLayerRef.current = null;
    if (!airportLayerEnabled || airportPoints.length === 0) return;

    const group = L.layerGroup();
    const airportRenderer = airportRendererRef.current ?? L.svg({
      pane: 'home-airport-overlay',
      padding: 0.35,
    });
    airportRendererRef.current = airportRenderer;
    const visibleAirports = pickVisibleAirportPoints(airportPoints, map, L, map.getZoom());
    for (const airport of visibleAirports) {
      const markerLongitude = airport.displayLongitude ?? airport.longitude;
      const marker = L.circleMarker([airport.latitude, markerLongitude], {
        pane: 'home-airport-overlay',
        renderer: airportRenderer,
        ...airportVectorMarkerStyle(airport),
      });
      const title = airport.name ? escapeHtml(airport.name) : 'Airport';
      const subtitle = airport.iata ? `${escapeHtml(airport.icao)} / ${escapeHtml(airport.iata)}` : escapeHtml(airport.icao);
      marker.bindTooltip(`<div class="airport-tooltip-grid"><b>${subtitle}</b><span>${title}</span></div>`, {
        className: 'airport-chart-tooltip',
        direction: 'top',
        offset: [0, -8],
        opacity: 1,
      });
      marker.on('click', () => {
        if (!onAirportPick) return;
        const menu = document.createElement('div');
        menu.className = 'airport-action-menu';
        menu.innerHTML = `
          <div class="airport-action-menu__header">
            <span class="airport-action-menu__icao">${subtitle}</span>
            <span class="airport-action-menu__name">${title}</span>
          </div>
          <div class="airport-action-menu__actions">
            <button type="button" data-role="departure">设置为起飞机场</button>
            <button type="button" data-role="arrival">设置为落地机场</button>
          </div>
        `;
        const popup = L.popup({
          closeButton: false,
          className: 'airport-action-popup',
          offset: [0, -6],
        })
          .setLatLng([airport.latitude, markerLongitude])
          .setContent(menu);
        menu.querySelectorAll<HTMLButtonElement>('button[data-role]').forEach((button) => {
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const role = button.dataset.role === 'arrival' ? 'arrival' : 'departure';
            onAirportPick(role, airport);
            map.closePopup(popup);
          });
        });
        popup.openOn(map);
      });
      marker.addTo(group);
    }
    group.addTo(map);
    airportLayerRef.current = group;
    return () => {
      group.remove();
      if (airportLayerRef.current === group) airportLayerRef.current = null;
    };
  }, [airportLayerEnabled, airportPoints, airportViewportTick, mapReadyTick, onAirportPick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    routeLayerRef.current?.remove();
    routeLayerRef.current = null;
    if (!departureAirport) return;

    const group = L.layerGroup();
    let endpointPoints: Array<[number, number]> = [];
    const drawLineCopies = (
      points: Array<[number, number]>,
      options: {
        color: string;
        opacity: number;
        weight: number;
        dashArray?: string;
        glowColor?: string;
        glowOpacity?: number;
      }
    ) => {
      if (points.length <= 1) return;
      const unwrapped = unwrapRouteCoordinates(points);
      for (const longitudeOffset of [-360, 0, 360]) {
        const line = shiftCoordinates(unwrapped, longitudeOffset);
        if (options.glowOpacity) {
          L.polyline(line, {
            pane: 'home-route-overlay',
            color: options.glowColor ?? options.color,
            weight: options.weight + 4,
            opacity: options.glowOpacity,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }
        L.polyline(line, {
          pane: 'home-route-overlay',
          color: options.color,
          weight: options.weight,
          opacity: options.opacity,
          dashArray: options.dashArray,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
      }
    };
    const routePointTooltip = (point: NavdataRoutePoint, segment?: NavdataRouteSegment, index?: number) => {
      const depKm =
        departureAirport.latitude != null && departureAirport.longitude != null
          ? distanceKmBetween(point.lat, point.lon, departureAirport.latitude, departureAirport.longitude)
          : null;
      const arrKm =
        arrivalAirport?.latitude != null && arrivalAirport.longitude != null
          ? distanceKmBetween(point.lat, point.lon, arrivalAirport.latitude, arrivalAirport.longitude)
          : null;
      const depLabel = depKm == null ? '--' : `${Math.round(depKm / 1.852).toLocaleString('en-US')}nm`;
      const arrLabel = arrKm == null ? '--' : `${Math.round(arrKm / 1.852).toLocaleString('en-US')}nm`;
      const segmentTitle = segment ? `${segment.kind}${segment.name ? ` · ${segment.name}` : ''}` : 'ROUTE';
      return `
        <div class="navdata-route-tooltip">
          <div class="navdata-route-tooltip__head">
            <b>${escapeHtml(point.ident || 'FIX')}</b>
            <span>${escapeHtml(point.kind || 'POINT')}</span>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>Segment</span>
            <b>${escapeHtml(segmentTitle)}</b>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>Index</span>
            <b>${index == null ? '--' : String(index + 1)}</b>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>Position</span>
            <b>${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}</b>
          </div>
          <div class="navdata-route-tooltip__row">
            <span>DEP / ARR</span>
            <b>${depLabel} / ${arrLabel}</b>
          </div>
        </div>
      `;
    };
    const drawRoutePointHoverCopies = (points: NavdataRoutePoint[], segment?: NavdataRouteSegment) => {
      const cleanPoints = points.filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));
      for (const longitudeOffset of [-360, 0, 360]) {
        cleanPoints.forEach((point, index) => {
          const marker = L.circleMarker([point.lat, point.lon + longitudeOffset], {
            pane: 'home-route-point-overlay',
            radius: 4,
            color: '#FFE0DA',
            weight: 1,
            fillColor: '#FF746D',
            fillOpacity: 0.18,
            opacity: 0.42,
            interactive: true,
          });
          marker.bindTooltip(routePointTooltip(point, segment, index), {
            className: 'navdata-route-point-tooltip',
            direction: 'top',
            offset: [0, -8],
            opacity: 1,
            sticky: true,
          });
          marker.addTo(group);
        });
      }
    };

    if (!arrivalAirport) {
      const departureCoordinate = airportToRouteCoordinate(departureAirport);
      const normalizedDep = departureAirport.icao.trim().toUpperCase();
      const airportByIcao = new Map(airportPoints.map((airport) => [airport.icao.trim().toUpperCase(), airport]));
      const routesByArrival = new Map<string, NonNullable<DepartureRouteNetwork['routes']>>();
      for (const route of departureRouteNetwork?.routes ?? []) {
        const routeDep = route.departure_airport_code?.trim().toUpperCase() ?? '';
        const routeArr = route.arrival_airport_code?.trim().toUpperCase() ?? '';
        if (routeDep !== normalizedDep || routeArr.length !== 4 || routeArr === normalizedDep) continue;
        const routes = routesByArrival.get(routeArr) ?? [];
        routes.push(route);
        routesByArrival.set(routeArr, routes);
      }

      for (const [arrivalIcao, routes] of routesByArrival) {
        const destination = airportByIcao.get(arrivalIcao);
        if (!destination || !departureCoordinate) continue;
        const destinationCoordinate = [destination.latitude, destination.longitude] as [number, number];
        const points = buildGreatCirclePoints(
          departureAirport,
          { latitude: destination.latitude, longitude: destination.longitude },
          48
        );
        drawLineCopies(points, {
          color: '#FF746D',
          opacity: 0.24,
          weight: 1.2,
          dashArray: '3 9',
          glowColor: '#FFE4DF',
          glowOpacity: 0.035,
        });
        const examples = routes
          .slice(0, 4)
          .map((route) => routeCallsign(route))
          .filter(Boolean)
          .join(' · ');
        const tooltip = `
          <div class="vcca-route-network-tooltip">
            <div class="vcca-route-network-tooltip__head">
              <b>${escapeHtml(destination.icao)}</b>
              <span>${routes.length} vCCA route${routes.length > 1 ? 's' : ''}</span>
            </div>
            <div class="vcca-route-network-tooltip__name">${escapeHtml(destination.name ?? 'Airport')}</div>
            ${examples ? `<div class="vcca-route-network-tooltip__routes">${escapeHtml(examples)}</div>` : ''}
          </div>
        `;
        for (const longitudeOffset of [-360, 0, 360]) {
          const markerSize = Math.min(20, 14 + Math.log2(routes.length + 1) * 1.8);
          const marker = L.marker([destinationCoordinate[0], destinationCoordinate[1] + longitudeOffset], {
            pane: 'home-route-destination-overlay',
            icon: L.divIcon({
              className: 'vcca-route-destination-marker-shell',
              iconSize: [markerSize, markerSize],
              iconAnchor: [markerSize / 2, markerSize / 2],
              html: `<span class="vcca-route-destination-marker" style="--vcca-route-marker-size:${markerSize}px" aria-hidden="true"></span>`,
            }),
            keyboard: false,
            title: destination.icao,
          });
          marker.bindTooltip(tooltip, {
            className: 'vcca-route-network-leaflet-tooltip',
            direction: 'top',
            offset: [0, -8],
            opacity: 1,
            sticky: true,
          });
          marker.on('click', () => onAirportPick?.('arrival', destination));
          marker.addTo(group);
        }
      }

      group.addTo(map);
      routeLayerRef.current = group;
      return () => {
        group.remove();
        if (routeLayerRef.current === group) routeLayerRef.current = null;
      };
    }

    if (resolvedRouteHasDrawablePath(resolvedRoute)) {
      for (const segment of resolvedRoute?.segments ?? []) {
        const segmentPoints = navdataPointsToCoordinates(segment.points);
        if (segmentPoints.length <= 1) continue;
        const isAirway = segment.kind.toUpperCase() === 'AIRWAY';
        drawLineCopies(segmentPoints, {
          color: isAirway ? '#FF746D' : '#F2B6AF',
          opacity: isAirway ? 0.88 : 0.62,
          weight: isAirway ? 2.1 : 1.5,
          glowColor: '#FFE4DF',
          glowOpacity: isAirway ? 0.08 : 0.045,
        });
        if (routePointInfoEnabled) {
          drawRoutePointHoverCopies(segment.points, segment);
        }
      }

      const resolvedPoints = navdataPointsToCoordinates(resolvedRoute?.points ?? []);
      const departureCoordinate = airportToRouteCoordinate(departureAirport);
      const arrivalCoordinate = airportToRouteCoordinate(arrivalAirport);
      const firstResolvedPoint = resolvedPoints[0] ?? null;
      const lastResolvedPoint = resolvedPoints[resolvedPoints.length - 1] ?? null;

      if (
        departureCoordinate &&
        firstResolvedPoint &&
        routeCoordinateDistanceNm(departureCoordinate, firstResolvedPoint) > 0.25
      ) {
        drawLineCopies([departureCoordinate, firstResolvedPoint], {
          color: '#F2B6AF',
          opacity: 0.58,
          weight: 1.6,
          glowColor: '#FFE4DF',
          glowOpacity: 0.045,
        });
      }

      if (
        arrivalCoordinate &&
        lastResolvedPoint &&
        routeCoordinateDistanceNm(lastResolvedPoint, arrivalCoordinate) > 0.25
      ) {
        drawLineCopies([lastResolvedPoint, arrivalCoordinate], {
          color: '#F2B6AF',
          opacity: 0.58,
          weight: 1.6,
          glowColor: '#FFE4DF',
          glowOpacity: 0.045,
        });
      }

      if (resolvedPoints.length > 1 && (resolvedRoute?.segments ?? []).length === 0) {
        drawLineCopies(resolvedPoints, {
          color: '#FF746D',
          opacity: 0.86,
          weight: 2,
          glowColor: '#FFE4DF',
          glowOpacity: 0.08,
        });
        if (routePointInfoEnabled) {
          drawRoutePointHoverCopies(resolvedRoute?.points ?? []);
        }
      }
      endpointPoints =
        departureCoordinate && arrivalCoordinate
          ? [departureCoordinate, arrivalCoordinate]
          : resolvedPoints.length > 1
            ? [resolvedPoints[0], resolvedPoints[resolvedPoints.length - 1]]
            : [];
    } else {
      const points = buildGreatCirclePoints(departureAirport, arrivalAirport);
      if (points.length <= 1) return;
      drawLineCopies(points, {
        color: '#FF6B63',
        opacity: 0.82,
        weight: 2,
        glowColor: '#FFE4DF',
        glowOpacity: 0.08,
      });
      endpointPoints = [points[0], points[points.length - 1]];
    }

    for (const longitudeOffset of [-360, 0, 360]) {
      for (const [lat, lon] of endpointPoints) {
        L.circleMarker([lat, lon + longitudeOffset], {
          pane: 'home-route-overlay',
          radius: 4.5,
          color: '#FFD8D2',
          weight: 1,
          fillColor: '#FF6B63',
          fillOpacity: 0.7,
          opacity: 0.88,
          interactive: false,
        }).addTo(group);
      }
    }

    group.addTo(map);
    routeLayerRef.current = group;
    return () => {
      group.remove();
      if (routeLayerRef.current === group) routeLayerRef.current = null;
    };
  }, [airportPoints, arrivalAirport, departureAirport, departureRouteNetwork?.routes, mapReadyTick, onAirportPick, resolvedRoute, routePointInfoEnabled]);

  useEffect(() => {
    if (!windRequested) {
      windInitRetryCountRef.current = 0;
      stopWindLayer();
      if (!vatsimLayerEnabled && (!airportGroundLayerEnabled || !airportGroundInZoomRange)) {
        disposeMapTilerOverlay();
      }
      return;
    }
    if (!mapReadyTick) return;
    let cancelled = false;
    let loadHandler: (() => void) | null = null;
    const failWindLayer = (error: unknown) => {
      if (cancelled) return;
      console.warn('[home-v2] wind layer failed', error);
      stopWindLayer();
      if (!vatsimLayerEnabled && (!airportGroundLayerEnabled || !airportGroundInZoomRange)) {
        disposeMapTilerOverlay();
      }
      if (windInitRetryCountRef.current < 2) {
        windInitRetryCountRef.current += 1;
        window.setTimeout(() => {
          if (!cancelled && useHomeV2UiStore.getState().windRequested) {
            setWindInitRetryTick((value) => value + 1);
          }
        }, 180);
        return;
      }
      windInitRetryCountRef.current = 0;
      setWindRequested(false);
    };
    const initWind = async () => {
      if (!HOME_MAPTILER_KEY) {
        failWindLayer('Missing VITE_MAPTILER_KEY');
        return;
      }
      try {
        const [maptilersdk, maptilerweather] = await Promise.all([import('@maptiler/sdk'), import('@maptiler/weather')]);
        if (cancelled) return;
        const mapTiler = ensureMapTilerMap(maptilersdk);
        if (!mapTiler) return;
        const finalizeWindLayer = () => {
          try {
            if (cancelled || !mapTilerRef.current?.windLayer) return;
            syncMapTilerToLeaflet(mapTilerRef.current);
            // MapTiler WindLayer can occasionally fail to render on the first real
            // activation unless its animation pipeline has been warmed once.
            mapTilerRef.current.windLayer.setOpacity?.(0);
            mapTilerRef.current.windLayer.animate?.(1);
            mapTilerRef.current.windLayer.animate?.(0);
            window.requestAnimationFrame(() => {
              try {
                if (cancelled) return;
                syncMapTilerToLeaflet(mapTilerRef.current);
                mapTilerRef.current?.windLayer?.setOpacity?.(0);
                mapTilerRef.current?.windLayer?.animate?.(1);
                mapTilerRef.current?.windLayer?.animate?.(0);
                window.requestAnimationFrame(() => {
                  try {
                    if (cancelled) return;
                    syncMapTilerToLeaflet(mapTilerRef.current);
                    mapTilerRef.current?.windLayer?.setOpacity?.(windOpacity / 100);
                    mapTilerRef.current?.windLayer?.animate?.(1);
                    windInitRetryCountRef.current = 0;
                    setWindLayerVisible(true);
                    setWindLayerReadyTick((value) => value + 1);
                  } catch (error) {
                    failWindLayer(error);
                  }
                });
              } catch (error) {
                failWindLayer(error);
              }
            });
          } catch (error) {
            failWindLayer(error);
          }
        };
        const attachWindLayer = () => {
          try {
            if (cancelled || mapTiler.windLayer) return;
            const windLayer = new maptilerweather.WindLayer({
              opacity: windOpacity / 100,
              color: [201, 230, 255, 204],
              fastColor: [126, 245, 255, 235],
              density: 1.8,
              size: 1.35,
              speed: 0.0012,
              fadeFactor: 0.08,
            });
            mapTiler.map.addLayer(windLayer);
            mapTiler.windLayer = windLayer;
            finalizeWindLayer();
          } catch (error) {
            failWindLayer(error);
          }
        };
        if (!mapTiler.windLayer) {
          if (!mapTiler.map.loaded()) {
            loadHandler = attachWindLayer;
            mapTiler.map.once('load', loadHandler);
            return;
          }
          attachWindLayer();
          return;
        }
        finalizeWindLayer();
      } catch (error) {
        failWindLayer(error);
      }
    };
    void initWind();
    return () => {
      cancelled = true;
      if (loadHandler && mapTilerRef.current?.map?.off) {
        try {
          mapTilerRef.current.map.off('load', loadHandler);
        } catch {
          // MapTiler may already be disposed.
        }
      }
    };
  }, [airportGroundInZoomRange, airportGroundLayerEnabled, disposeMapTilerOverlay, ensureMapTilerMap, mapReadyTick, setWindRequested, stopWindLayer, syncMapTilerToLeaflet, vatsimLayerEnabled, windInitRetryTick, windOpacity, windRequested]);

  useEffect(() => {
    const map = mapRef.current;
    const mapTiler = mapTilerRef.current;
    if (!mapTilerOverlayVisible || !map || !mapTiler) return;
    let zoomAnimationTimer: number | null = null;
    let zoomAnimating = false;
    const syncView = () => syncMapTilerToLeaflet(mapTiler);
    const syncPanTransform = () => {
      if (!zoomAnimating) applyMapTilerCanvasPanTransform(map, mapTiler);
    };
    const syncZoomStart = () => {
      zoomAnimating = true;
      resetMapTilerCanvasTransform(mapTiler);
    };
    const syncZoomAnim = (event: import('leaflet').ZoomAnimEvent) => {
      zoomAnimating = true;
      if (zoomAnimationTimer != null) window.clearTimeout(zoomAnimationTimer);
      applyMapTilerCanvasZoomTransform(map, mapTiler, event);
      zoomAnimationTimer = window.setTimeout(() => {
        zoomAnimating = false;
        syncView();
      }, LEAFLET_ZOOM_ANIMATION_MS + 50);
    };
    const syncZoomEnd = () => {
      zoomAnimating = false;
      if (zoomAnimationTimer != null) {
        window.clearTimeout(zoomAnimationTimer);
        zoomAnimationTimer = null;
      }
      syncView();
    };
    map.on('move', syncPanTransform);
    map.on('zoomstart', syncZoomStart);
    map.on('zoomanim', syncZoomAnim);
    map.on('moveend', syncView);
    map.on('zoomend', syncZoomEnd);
    syncView();
    return () => {
      if (zoomAnimationTimer != null) window.clearTimeout(zoomAnimationTimer);
      map.off('move', syncPanTransform);
      map.off('zoomstart', syncZoomStart);
      map.off('zoomanim', syncZoomAnim);
      map.off('moveend', syncView);
      map.off('zoomend', syncZoomEnd);
    };
  }, [airportGroundLayerReady, mapReadyTick, mapTilerOverlayVisible, syncMapTilerToLeaflet, vatsimWebglLayerVisible, windLayerReadyTick]);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!map || !container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false, animate: false });
      mapTilerRef.current?.map.resize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    layerGroupRef.current?.remove();
    layerGroupRef.current = L.layerGroup().addTo(map);
  }, [mapReadyTick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    liveTrafficLayerRef.current?.remove();
    liveTrafficLayerRef.current = null;
    if (liveTraffic.length === 0) return;

    const group = L.layerGroup();
    for (const flight of liveTraffic) {
      if (!Number.isFinite(flight.latitude) || !Number.isFinite(flight.longitude)) continue;
      const isSelected = selectedLiveTraffic?.public_id === flight.public_id;
      const heading = toNumber(flight.heading_deg, 0);
      const tooltip = buildLivePilotCardTooltip(flight, {
        departureName: airportNameFor(flight.departure_icao),
        arrivalName: airportNameFor(flight.arrival_icao),
      });

      for (const longitudeOffset of [-360, 0, 360]) {
        const marker = L.marker([flight.latitude, flight.longitude + longitudeOffset], {
          pane: 'home-live-traffic-overlay',
          icon: createRemoteAircraftIcon(L, heading, isSelected),
          interactive: Boolean(onLiveTrafficSelect),
          keyboard: false,
          zIndexOffset: isSelected ? 980 : 820,
        }).addTo(group);
        marker.bindTooltip(tooltip, {
          className: 'live-acars-leaflet-tooltip',
          direction: 'right',
          offset: [18, 0],
          opacity: 1,
        });
        if (onLiveTrafficSelect) {
          marker.on('click', () => onLiveTrafficSelect(flight));
        }
      }
    }

    group.addTo(map);
    liveTrafficLayerRef.current = group;
    return () => {
      group.remove();
      if (liveTrafficLayerRef.current === group) liveTrafficLayerRef.current = null;
    };
  }, [airportNameFor, liveTraffic, mapReadyTick, onLiveTrafficSelect, selectedLiveTraffic?.public_id]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    selectedLiveTrackLayerRef.current?.remove();
    selectedLiveTrackLayerRef.current = null;
    const validPoints = selectedLiveTrack.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
    if (validPoints.length <= 1) return;

    const group = L.layerGroup();
    const altitudes = validPoints.map((point) => toNumber(point.altitude_ft, 0));
    const minAltitude = Math.min(...altitudes);
    const maxAltitude = Math.max(...altitudes);
    const coordinates = validPoints.map((point) => [point.latitude, point.longitude] as [number, number]);
    const unwrapped = unwrapRouteCoordinates(coordinates);

    for (const longitudeOffset of [-360, 0, 360]) {
      for (let index = 1; index < validPoints.length; index += 1) {
        const previous = validPoints[index - 1];
        const current = validPoints[index];
        const segmentAltitude = (toNumber(previous.altitude_ft, 0) + toNumber(current.altitude_ft, 0)) / 2;
        const segmentColor = altitudeTrackColor(segmentAltitude, minAltitude, maxAltitude);
        const previousPoint = unwrapped[index - 1];
        const currentPoint = unwrapped[index];
        const segmentLatLngs = [
          [previousPoint[0], previousPoint[1] + longitudeOffset],
          [currentPoint[0], currentPoint[1] + longitudeOffset],
        ] as [number, number][];

        L.polyline(segmentLatLngs, {
          pane: 'home-live-track-overlay',
          color: '#5EDBFF',
          weight: 8,
          opacity: 0.08,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
        L.polyline(segmentLatLngs, {
          pane: 'home-live-track-overlay',
          color: segmentColor,
          weight: 2.8,
          opacity: 0.86,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);
      }
    }

    group.addTo(map);
    selectedLiveTrackLayerRef.current = group;
    return () => {
      group.remove();
      if (selectedLiveTrackLayerRef.current === group) selectedLiveTrackLayerRef.current = null;
    };
  }, [mapReadyTick, selectedLiveTrack]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!L || !map || !group) return;
    group.clearLayers();
    if (!acarsActive) return;

    const validPoints = trackPoints.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
    if (validPoints.length > 1) {
      const altitudes = validPoints.map((point) => toNumber(point.altitude, 0));
      const minAltitude = Math.min(...altitudes);
      const maxAltitude = Math.max(...altitudes);
      for (const longitudeOffset of [-360, 0, 360]) {
        for (let index = 1; index < validPoints.length; index += 1) {
          const previous = validPoints[index - 1];
          const current = validPoints[index];
          const segmentAltitude = (toNumber(previous.altitude, 0) + toNumber(current.altitude, 0)) / 2;
          const segmentColor = altitudeTrackColor(segmentAltitude, minAltitude, maxAltitude);
          const segmentLatLngs = [
            [previous.latitude, previous.longitude + longitudeOffset],
            [current.latitude, current.longitude + longitudeOffset],
          ] as [number, number][];

          L.polyline(segmentLatLngs, {
            pane: 'home-route-overlay',
            color: segmentColor,
            weight: 7,
            opacity: 0.1,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
          L.polyline(segmentLatLngs, {
            pane: 'home-route-overlay',
            color: segmentColor,
            weight: 3.2,
            opacity: 0.92,
            lineCap: 'round',
            lineJoin: 'round',
            interactive: false,
          }).addTo(group);
        }
      }
    }

    const latest = liveAircraft && Number.isFinite(liveAircraft.latitude) && Number.isFinite(liveAircraft.longitude)
      ? liveAircraft
      : validPoints[validPoints.length - 1];
    if (!latest) return;
    const latestTelemetry = latest as Partial<PositionReport> & {
      timestamp?: number | string;
      altitude?: number;
      ground_speed?: number;
      indicated_airspeed?: number;
      vertical_speed?: number;
      fuel_on_board?: number;
      on_ground?: boolean;
    };
    const latestHeading = toNumber(latest.heading, 0);
    const sampledAt = typeof latestTelemetry.timestamp === 'number' && Number.isFinite(latestTelemetry.timestamp)
      ? new Date(latestTelemetry.timestamp).toISOString()
      : typeof latestTelemetry.timestamp === 'string' && latestTelemetry.timestamp
        ? latestTelemetry.timestamp
        : new Date().toISOString();
    const ownshipTooltip = buildLivePilotCardTooltip({
      public_id: 'local-ownship',
      client_flight_id: 'local-ownship',
      callsign: localPilotCard?.callsign ?? localPilotCard?.flight_number ?? 'ACARS',
      flight_number: localPilotCard?.flight_number ?? localPilotCard?.callsign ?? 'ACARS',
      departure_icao: localPilotCard?.departure_icao ?? null,
      arrival_icao: localPilotCard?.arrival_icao ?? null,
      aircraft_type: localPilotCard?.aircraft_type ?? null,
      aircraft_registration: localPilotCard?.aircraft_registration ?? null,
      pilot_username: localPilotCard?.pilot_username ?? null,
      pilot_display_name: localPilotCard?.pilot_display_name ?? 'You',
      pilot_avatar_url: localPilotCard?.pilot_avatar_url ?? null,
      pilot_signature: localPilotCard?.pilot_signature ?? 'Flying live on Ciallo ACARS.',
      pilot_rank: localPilotCard?.pilot_rank ?? 'Local Pilot',
      pilot_career_label: localPilotCard?.pilot_career_label ?? null,
      pilot_reputation_label: localPilotCard?.pilot_reputation_label ?? null,
      pilot_total_hours: localPilotCard?.pilot_total_hours ?? null,
      pilot_total_flights: localPilotCard?.pilot_total_flights ?? null,
      pilot_badges: localPilotCard?.pilot_badges ?? null,
      phase: localPilotCard?.phase ?? null,
      latitude: latest.latitude,
      longitude: latest.longitude,
      altitude_ft: toNumber(latestTelemetry.altitude, 0),
      ground_speed_kts: toNumber(latestTelemetry.ground_speed, 0),
      indicated_airspeed_kts: toNumber(latestTelemetry.indicated_airspeed, 0),
      heading_deg: latestHeading,
      vertical_speed_fpm: toNumber(latestTelemetry.vertical_speed, 0),
      fuel_on_board_lbs: toNumber(latestTelemetry.fuel_on_board, 0),
      on_ground: latestTelemetry.on_ground ?? null,
      sampled_at: sampledAt,
      last_seen_at: sampledAt,
    }, {
      departureName: airportNameFor(localPilotCard?.departure_icao ?? null),
      arrivalName: airportNameFor(localPilotCard?.arrival_icao ?? null),
    });
    for (const longitudeOffset of [-360, 0, 360]) {
      const marker = L.marker([latest.latitude, latest.longitude + longitudeOffset], {
        pane: 'home-ownship-overlay',
        icon: createLiveAircraftIcon(L, latestHeading),
        interactive: true,
        keyboard: false,
        zIndexOffset: 900,
      }).addTo(group);
      marker.bindTooltip(ownshipTooltip, {
        className: 'live-acars-leaflet-tooltip',
        direction: 'right',
        offset: [18, 0],
        opacity: 1,
      });
    }
  }, [acarsActive, airportNameFor, liveAircraft, localPilotCard, mapReadyTick, trackPoints]);

  return (
    <div className={cn('relative mt-4 min-h-0 flex-1 overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A]', className)}>
      <div ref={containerRef} className="absolute inset-0 h-full w-full" style={{ zIndex: 260 }} />
      <div
        ref={mapTilerContainerRef}
        className={cn(
          'maptiler-wind-overlay pointer-events-none absolute inset-0 transition-opacity duration-150 ease-out',
          mapTilerOverlayVisible ? 'opacity-100' : 'opacity-0'
        )}
        style={{ zIndex: 320 }}
      />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_48%_42%,rgba(255,99,99,0.09),transparent_34%)]" />
      <HomeMapControls
        liveFlightCount={liveFlightCount ?? liveTraffic.length}
        weatherEnabled={weatherEnabled}
        windRequested={windRequested}
        windOpacity={windOpacity}
        airportLayerEnabled={airportLayerEnabled}
        airportGroundLayerEnabled={airportGroundLayerEnabled}
        vatsimLayerEnabled={vatsimLayerEnabled}
        vatsimControllerCount={vatsimSnapshot?.controllers.length ?? 0}
        routePointInfoEnabled={routePointInfoEnabled}
        labelsEnabled={labelsEnabled}
        simulatorStatus={simulatorStatus}
        onToggleWeather={() => setWeatherEnabled(!weatherEnabled)}
        onToggleWind={handleWindToggle}
        onWindOpacityChange={setWindOpacity}
        onToggleAirportLayer={() => setAirportLayerEnabled(!airportLayerEnabled)}
        onToggleAirportGroundLayer={() => setAirportGroundLayerEnabled(!airportGroundLayerEnabled)}
        onToggleVatsimLayer={() => setVatsimLayerEnabled(!vatsimLayerEnabled)}
        onToggleRoutePointInfo={() => setRoutePointInfoEnabled(!routePointInfoEnabled)}
        onToggleLabels={() => setLabelsEnabled(!labelsEnabled)}
      />
    </div>
  );
}
