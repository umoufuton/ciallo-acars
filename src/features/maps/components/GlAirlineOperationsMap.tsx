import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GeoJsonLayer, IconLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { Layer, PickingInfo } from '@deck.gl/core';
import type { PositionReport } from '@/stores/flight';
import { cn } from '@/lib/utils';
import { useHomeV2UiStore } from '@/stores/homeV2Ui';
import { HomeMapControls } from '@/features/maps/components/HomeMapControls';
import type { DepartureRouteNetwork, SelectedAirport } from '@/features/dispatch/uiTypes';
import { routeCallsign } from '@/features/dispatch/lib/routeRecords';
import { fetchAirportMapIndex } from '@/features/maps/api';
import {
  AIRPORT_DECK_ICON_ATLAS,
  AIRPORT_DECK_ICON_MAPPING,
  airportDeckLodForZoom,
  buildAirportDeckData,
  type AirportDeckLodId,
  type AirportDeckDatum,
} from '@/features/maps/lib/airportDeckLayer';
import {
  buildVatsimSectorFeatureCollection,
  buildVatsimSectorLabelData,
  buildVatsimStationBadgeData,
  vatsimFacilityColor,
  vatsimSectorTooltip,
  vatsimStationBadgeTooltip,
  type VatsimStationBadgeDatum,
  type VatsimStationBadgeAnchor,
} from '@/features/maps/lib/vatsimDeckLayer';
import { resolvedRouteHasDrawablePath, navdataPointsToCoordinates } from '@/features/maps/lib/routeOverlay';
import { resolveRainViewerLatestTile } from '@/features/maps/lib/weatherTiles';
import {
  airportToRouteCoordinate,
  buildGreatCirclePoints,
  shiftCoordinates,
  unwrapRouteCoordinates,
} from '@/features/maps/lib/routeGeometry';
import { fetchVatsimSnapshot } from '@/features/vatsim/api';
import type { AirportMapPoint } from '@/features/maps/types';
import type { LiveAcarsFlight, LiveAcarsTrackPoint } from '@/features/acars/types/live';
import type { NavdataResolvedRoute, NavdataRoutePoint, NavdataRouteSegment } from '@/features/navdata/types';
import type { VatsimActiveSector, VatsimSnapshot } from '@/features/vatsim/types';
import { formatHeading } from '@/features/acars/lib/duration';
import '@maptiler/sdk/dist/maptiler-sdk.css';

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

type GlTooltip = {
  x: number;
  y: number;
  html: string;
  className?: string;
};

type AirportMenu = {
  x: number;
  y: number;
  airport: AirportMapPoint;
};

type RoutePathDatum = {
  id: string;
  path: Array<[number, number]>;
  color: [number, number, number, number];
  width: number;
  dash?: boolean;
};

type RoutePointDatum = {
  point: NavdataRoutePoint;
  segment?: NavdataRouteSegment;
  index: number;
};

type MapDiagnostics = {
  stage: string;
  containerSize: string;
  canvasSize: string;
  styleLoaded: boolean;
  baseSourceLoaded: boolean;
  labelSourceLoaded: boolean;
  tilesLoaded: boolean;
  sourceEvents: number;
  tileEvents: number;
  renderFrames: number;
  lastEvent: string | null;
  lastError: string | null;
};

const BASE_TILE_CARTO_URLS = ['a', 'b', 'c'].map(
  (subdomain) => `https://${subdomain}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png`,
);
const LABELS_TILE_CARTO_URLS = ['a', 'b', 'c'].map(
  (subdomain) => `https://${subdomain}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}.png`,
);
const HOME_MAPTILER_KEY = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim() ?? '';
const HOME_MAP_MIN_ZOOM = 1;
const WEATHER_MAX_SUPPORTED_ZOOM = 6;
const AIRPORT_GROUND_MIN_ZOOM = 12;
const AIRPORT_GROUND_SOURCE_ID = 'gl-airport-ground-planet';
const AIRPORT_GROUND_SOURCE_LAYER = 'aeroway';
const WEATHER_SOURCE_ID = 'gl-rainviewer-source';
const WEATHER_LAYER_ID = 'gl-rainviewer-layer';
const LABELS_LAYER_ID = 'gl-carto-labels';
const VATSIM_REFRESH_INTERVAL_MS = 60_000;
const AIRPORT_GROUND_LAYER_IDS = [
  'gl-airport-ground-apron',
  'gl-airport-ground-runway',
  'gl-airport-ground-taxiway',
  'gl-airport-ground-gate',
  'gl-airport-ground-runway-outline',
  'gl-airport-ground-taxiway-outline',
  'gl-airport-ground-labels',
];

const EMPTY_LAYERS: Layer[] = [];
const VATSIM_FACILITY_DIAGNOSTIC_ORDER = ['CTR', 'FSS', 'APP', 'DEP', 'TWR', 'GND', 'DEL'];

function formatErrorForDisplay(error: unknown, stage: string) {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error);
  return `[${stage}] ${detail}`;
}

function formatFacilityCounts(counts: Record<string, number> | null | undefined) {
  if (!counts || Object.keys(counts).length === 0) return '--';
  const orderedKeys = [
    ...VATSIM_FACILITY_DIAGNOSTIC_ORDER,
    ...Object.keys(counts).filter((key) => !VATSIM_FACILITY_DIAGNOSTIC_ORDER.includes(key)).sort(),
  ];
  const parts = orderedKeys
    .filter((key, index) => orderedKeys.indexOf(key) === index)
    .map((key) => [key, counts[key] ?? 0] as const)
    .filter(([, count]) => count > 0)
    .map(([key, count]) => `${key} ${count}`);
  return parts.length > 0 ? parts.join(', ') : '--';
}

function mapEventErrorMessage(event: unknown) {
  if (!event || typeof event !== 'object') return String(event);
  const error = (event as { error?: unknown }).error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message?: unknown }).message);
  return String(error ?? event);
}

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

function normalizeInitialMapView(view: unknown) {
  if (!view || typeof view !== 'object') {
    throw new Error(`Invalid home map view: ${JSON.stringify(view)}`);
  }

  const { center, zoom } = view as { center?: unknown; zoom?: unknown };
  if (!Array.isArray(center) || center.length < 2) {
    throw new Error(`Invalid home map center: ${JSON.stringify(center)}`);
  }

  const latitude = center[0];
  const longitude = center[1];
  if (!isFiniteCoordinate(latitude, longitude)) {
    throw new Error(`Invalid home map coordinate: ${JSON.stringify(center)}`);
  }

  if (typeof zoom !== 'number' || !Number.isFinite(zoom)) {
    throw new Error(`Invalid home map zoom: ${JSON.stringify(zoom)}`);
  }

  return {
    center: [longitude, latitude] as [number, number],
    zoom,
  };
}

function deckColor(hex: string, alpha = 255): [number, number, number, number] {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
    alpha,
  ];
}

function mapStyle(labelsEnabled: boolean) {
  const style = {
    version: 8 as const,
    sources: {
      'carto-base': {
        type: 'raster',
        tiles: BASE_TILE_CARTO_URLS,
        tileSize: 256,
        attribution: '&copy; CARTO',
      },
      'carto-labels': {
        type: 'raster',
        tiles: LABELS_TILE_CARTO_URLS,
        tileSize: 256,
      },
    },
    layers: [
      {
        id: 'gl-debug-background',
        type: 'background',
        paint: {
          'background-color': '#101417',
        },
      },
      {
        id: 'gl-carto-base',
        type: 'raster',
        source: 'carto-base',
        minzoom: 0,
        paint: {
          'raster-opacity': 1,
        },
      },
      {
        id: LABELS_LAYER_ID,
        type: 'raster',
        source: 'carto-labels',
        minzoom: 0,
        layout: {
          visibility: labelsEnabled ? 'visible' : 'none',
        },
        paint: {
          'raster-opacity': 0.5,
        },
      },
    ],
  };

  if (HOME_MAPTILER_KEY) {
    return {
      ...style,
      glyphs: `https://api.maptiler.com/fonts/{fontstack}/{range}.pbf?key=${encodeURIComponent(HOME_MAPTILER_KEY)}`,
    };
  }

  return style;
}

function removeMapLayer(map: any, layerId: string) {
  if (map.getLayer?.(layerId)) map.removeLayer(layerId);
}

function removeMapSource(map: any, sourceId: string) {
  if (map.getSource?.(sourceId)) map.removeSource(sourceId);
}

function isMapSourceLoaded(map: any, sourceId: string) {
  if (!map.getSource?.(sourceId)) return false;
  try {
    return Boolean(map.isSourceLoaded?.(sourceId));
  } catch {
    return false;
  }
}

function setMapLayerVisibility(map: any, layerId: string, visible: boolean) {
  if (!map.getLayer?.(layerId)) return;
  map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
}

function upsertWeatherLayer(map: any, tileUrl: string | null, enabled: boolean, zoom: number) {
  removeMapLayer(map, WEATHER_LAYER_ID);
  removeMapSource(map, WEATHER_SOURCE_ID);
  if (!enabled || !tileUrl || zoom > WEATHER_MAX_SUPPORTED_ZOOM) return;

  map.addSource(WEATHER_SOURCE_ID, {
    type: 'raster',
    tiles: [tileUrl],
    tileSize: 256,
    maxzoom: WEATHER_MAX_SUPPORTED_ZOOM,
  });
  map.addLayer({
    id: WEATHER_LAYER_ID,
    type: 'raster',
    source: WEATHER_SOURCE_ID,
    paint: {
      'raster-opacity': 0.5,
    },
  });
}

function addAirportGroundLayers(map: any) {
  if (!HOME_MAPTILER_KEY || map.getSource?.(AIRPORT_GROUND_SOURCE_ID)) return;

  map.addSource(AIRPORT_GROUND_SOURCE_ID, {
    type: 'vector',
    url: `https://api.maptiler.com/tiles/v3/tiles.json?key=${encodeURIComponent(HOME_MAPTILER_KEY)}`,
  });

  const minZoom = AIRPORT_GROUND_MIN_ZOOM;
  const layers = [
    {
      id: 'gl-airport-ground-apron',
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
      id: 'gl-airport-ground-runway',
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
      id: 'gl-airport-ground-taxiway',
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
      id: 'gl-airport-ground-gate',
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
      id: 'gl-airport-ground-runway-outline',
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
      id: 'gl-airport-ground-taxiway-outline',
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
      id: 'gl-airport-ground-labels',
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
    if (!map.getLayer?.(layer.id)) map.addLayer(layer);
  }
}

function setAirportGroundVisible(map: any, visible: boolean) {
  for (const layerId of AIRPORT_GROUND_LAYER_IDS) {
    setMapLayerVisibility(map, layerId, visible);
  }
}

function airportTooltip(airport: AirportMapPoint) {
  const subtitle = airportSubtitle(airport);
  return `
    <div class="airport-tooltip-grid">
      <b>${escapeHtml(subtitle)}</b>
      <span>${escapeHtml(airport.name ?? 'Airport')}</span>
    </div>
  `;
}

function liveTrafficTooltip(flight: LiveAcarsFlight, airportNameFor: (icao: string | null | undefined) => string | null) {
  const callsign = flight.callsign || flight.flight_number || flight.client_flight_id || 'LIVE';
  const departure = (flight.departure_icao || '----').toUpperCase();
  const arrival = (flight.arrival_icao || '----').toUpperCase();
  const departureName = airportNameFor(departure);
  const arrivalName = airportNameFor(arrival);
  const heading = flight.heading_deg == null ? '--' : formatHeading(flight.heading_deg);
  const altitude = flight.altitude_ft == null ? '--' : `${Math.round(flight.altitude_ft).toLocaleString('en-US')} ft`;
  const speed = flight.ground_speed_kts == null ? '--' : `${Math.round(flight.ground_speed_kts)} kt`;

  return `
    <div class="live-pilot-card">
      <div class="live-pilot-card__header">
        <div>
          <b>${escapeHtml(callsign)}</b>
          <span>${escapeHtml(flight.aircraft_type ?? 'ACFT')}</span>
        </div>
      </div>
      <div class="live-pilot-card__route-flow">
        <div class="live-pilot-card__airport live-pilot-card__airport--departure">
          <b>${escapeHtml(departure)}</b>
          ${departureName ? `<small>${escapeHtml(departureName)}</small>` : ''}
        </div>
        <div class="live-pilot-card__route-line" aria-hidden="true">
          <span></span><i>▲</i><span></span>
        </div>
        <div class="live-pilot-card__airport live-pilot-card__airport--arrival">
          <b>${escapeHtml(arrival)}</b>
          ${arrivalName ? `<small>${escapeHtml(arrivalName)}</small>` : ''}
        </div>
      </div>
      <div class="live-pilot-card__telemetry">
        <div><span>SPD</span><b>${escapeHtml(speed)}</b></div>
        <div><span>ALT</span><b>${escapeHtml(altitude)}</b></div>
        <div><span>HDG</span><b>${escapeHtml(heading)}</b></div>
      </div>
    </div>
  `;
}

function routePointTooltip(point: NavdataRoutePoint, segment?: NavdataRouteSegment) {
  const segmentLabel = segment ? `${segment.kind}${segment.name ? ` · ${segment.name}` : ''}` : point.kind || 'ROUTE';
  return `
    <div class="vatsim-tooltip">
      <div class="vatsim-tooltip__head">
        <b>${escapeHtml(point.ident)}</b>
        <span>${escapeHtml(point.kind || 'FIX')}</span>
      </div>
      <div class="vatsim-tooltip__title">${escapeHtml(segmentLabel)}</div>
    </div>
  `;
}

function airportSubtitle(airport: AirportMapPoint) {
  return airport.iata ? `${airport.icao} / ${airport.iata}` : airport.icao;
}

function deckPosition(lat: number, lon: number): [number, number] {
  return [lon, lat];
}

function latLonPathToDeckPath(points: Array<[number, number]>) {
  return points
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon))
    .map(([lat, lon]) => deckPosition(lat, lon));
}

function withWorldCopies(points: Array<[number, number]>) {
  const unwrapped = unwrapRouteCoordinates(points);
  return [-360, 0, 360].map((offset) => shiftCoordinates(unwrapped, offset));
}

function screenTooltip(info: PickingInfo, html: string, className?: string): GlTooltip | null {
  if (!info.object || typeof info.x !== 'number' || typeof info.y !== 'number') return null;
  return { x: info.x, y: info.y, html, className };
}

function setMapCanvasCursor(map: any, cursor: string) {
  const canvas = map?.getCanvas?.();
  if (canvas) canvas.style.cursor = cursor;
}

function stopDeckPointerEvent(info: PickingInfo) {
  const event = (info as { srcEvent?: unknown }).srcEvent;
  if (!event || typeof event !== 'object') return;

  const stoppable = event as {
    preventDefault?: () => void;
    stopPropagation?: () => void;
    srcEvent?: {
      preventDefault?: () => void;
      stopPropagation?: () => void;
    };
  };
  stoppable.preventDefault?.();
  stoppable.stopPropagation?.();
  stoppable.srcEvent?.preventDefault?.();
  stoppable.srcEvent?.stopPropagation?.();
}

function routeNetworkPaths(departureAirport: SelectedAirport | null | undefined, departureRouteNetwork: DepartureRouteNetwork | null | undefined, airportByIcao: Map<string, AirportMapPoint>) {
  const departure = airportToRouteCoordinate(departureAirport);
  if (!departure || !departureRouteNetwork?.routes.length) return [];

  const paths: RoutePathDatum[] = [];
  const seen = new Set<string>();
  for (const route of departureRouteNetwork.routes) {
    const arrivalIcao = route.arrival_airport_code?.trim().toUpperCase();
    if (!arrivalIcao || seen.has(arrivalIcao)) continue;
    const arrival = airportByIcao.get(arrivalIcao);
    if (!arrival) continue;
    seen.add(arrivalIcao);
    const greatCircle = buildGreatCirclePoints(departureAirport ?? {}, arrival, 42);
    if (greatCircle.length < 2) continue;
    paths.push({
      id: `network-${arrivalIcao}-${routeCallsign(route)}`,
      path: latLonPathToDeckPath(greatCircle),
      color: deckColor('#70d6ff', 64),
      width: 1.1,
      dash: true,
    });
  }
  return paths.slice(0, 80);
}

function resolvedRoutePaths(resolvedRoute: NavdataResolvedRoute | null | undefined) {
  if (!resolvedRouteHasDrawablePath(resolvedRoute)) return [];
  const paths: RoutePathDatum[] = [];
  const segments = resolvedRoute?.segments ?? [];
  if (segments.length > 0) {
    segments.forEach((segment, index) => {
      const coordinates = navdataPointsToCoordinates(segment.points);
      if (coordinates.length > 1) {
        paths.push({
          id: `resolved-segment-${index}-${segment.kind}-${segment.name ?? ''}`,
          path: latLonPathToDeckPath(coordinates),
          color: deckColor(segment.kind === 'AIRWAY' ? '#7dd3fc' : '#fda4af', segment.kind === 'AIRWAY' ? 190 : 175),
          width: segment.kind === 'AIRWAY' ? 2.2 : 1.8,
        });
      }
    });
    return paths;
  }

  const coordinates = navdataPointsToCoordinates(resolvedRoute?.points ?? []);
  if (coordinates.length > 1) {
    paths.push({
      id: 'resolved-route',
      path: latLonPathToDeckPath(coordinates),
      color: deckColor('#7dd3fc', 200),
      width: 2.4,
    });
  }
  return paths;
}

function directRoutePaths(departureAirport: SelectedAirport | null | undefined, arrivalAirport: SelectedAirport | null | undefined) {
  const departure = airportToRouteCoordinate(departureAirport);
  const arrival = airportToRouteCoordinate(arrivalAirport);
  if (!departure || !arrival) return [];

  return withWorldCopies(buildGreatCirclePoints(departureAirport ?? {}, arrivalAirport ?? {}, 96)).map((points, index) => ({
    id: `direct-route-${index}`,
    path: latLonPathToDeckPath(points),
    color: deckColor('#38bdf8', 160),
    width: 1.8,
  }));
}

function trackPath(points: Array<{ latitude: number; longitude: number }>) {
  const valid = points
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .map((point) => [point.latitude, point.longitude] as [number, number]);
  if (valid.length < 2) return [];
  return withWorldCopies(valid).map(latLonPathToDeckPath);
}

function routePointData(route: NavdataResolvedRoute | null | undefined): RoutePointDatum[] {
  if (!route?.ok) return [];
  const data: RoutePointDatum[] = [];
  if (route.segments.length > 0) {
    route.segments.forEach((segment) => {
      segment.points.forEach((point, index) => {
        if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) data.push({ point, segment, index });
      });
    });
    return data;
  }
  route.points.forEach((point, index) => {
    if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) data.push({ point, index });
  });
  return data;
}

export function GlAirlineOperationsMap({
  className,
  simconnectStatus,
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
  simconnectStatus: string;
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
  const mapRef = useRef<any | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const airportIndexLoadedRef = useRef(false);
  const airportLodIdRef = useRef<AirportDeckLodId>(airportDeckLodForZoom(useHomeV2UiStore.getState().mapView.zoom).id);
  const airportMenuOpenedAtRef = useRef(0);
  const [mapReady, setMapReady] = useState(false);
  const [mapInitError, setMapInitError] = useState<string | null>(null);
  const [mapDiagnostics, setMapDiagnostics] = useState<MapDiagnostics | null>(null);
  const [mapViewportTick, setMapViewportTick] = useState(0);
  const [airportViewportZoom, setAirportViewportZoom] = useState(() => useHomeV2UiStore.getState().mapView.zoom);
  const [airportLodId, setAirportLodId] = useState<AirportDeckLodId>(airportLodIdRef.current);
  const [airportPoints, setAirportPoints] = useState<AirportMapPoint[]>([]);
  const [vatsimSnapshot, setVatsimSnapshot] = useState<VatsimSnapshot | null>(null);
  const [weatherTileUrl, setWeatherTileUrl] = useState<string | null>(null);
  const [hoverTooltip, setHoverTooltip] = useState<GlTooltip | null>(null);
  const [airportMenu, setAirportMenu] = useState<AirportMenu | null>(null);

  const mapView = useHomeV2UiStore((state) => state.mapView);
  const setMapView = useHomeV2UiStore((state) => state.setMapView);
  const weatherEnabled = useHomeV2UiStore((state) => state.weatherEnabled);
  const setWeatherEnabled = useHomeV2UiStore((state) => state.setWeatherEnabled);
  const windRequested = useHomeV2UiStore((state) => state.windRequested);
  const setWindRequested = useHomeV2UiStore((state) => state.setWindRequested);
  const windOpacity = useHomeV2UiStore((state) => state.windOpacity);
  const setWindOpacity = useHomeV2UiStore((state) => state.setWindOpacity);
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

  const mapZoom = mapView.zoom;
  const airportGroundVisible = airportGroundLayerEnabled && mapZoom >= AIRPORT_GROUND_MIN_ZOOM && Boolean(HOME_MAPTILER_KEY);

  const airportNameByIcao = useMemo(() => {
    const names = new Map<string, string>();
    for (const airport of airportPoints) {
      if (airport.name?.trim()) names.set(airport.icao.trim().toUpperCase(), airport.name.trim());
    }
    if (departureAirport?.name?.trim()) names.set(departureAirport.icao.trim().toUpperCase(), departureAirport.name.trim());
    if (arrivalAirport?.name?.trim()) names.set(arrivalAirport.icao.trim().toUpperCase(), arrivalAirport.name.trim());
    return names;
  }, [airportPoints, arrivalAirport, departureAirport]);

  const airportByIcao = useMemo(() => {
    const airports = new Map<string, AirportMapPoint>();
    for (const airport of airportPoints) airports.set(airport.icao.trim().toUpperCase(), airport);
    return airports;
  }, [airportPoints]);

  const airportNameFor = useCallback(
    (icao: string | null | undefined) => {
      const key = icao?.trim().toUpperCase();
      return key ? airportNameByIcao.get(key) ?? null : null;
    },
    [airportNameByIcao],
  );

  const vatsimBadgeAirportIcaos = useMemo(() => {
    const icaos = new Set<string>();
    if (!vatsimLayerEnabled) return icaos;
    for (const station of vatsimSnapshot?.stations ?? []) {
      if (station.facility !== 'TWR' && station.facility !== 'GND' && station.facility !== 'DEL') continue;
      const icao = station.airportIcao?.trim().toUpperCase();
      if (icao) icaos.add(icao);
    }
    return icaos;
  }, [vatsimLayerEnabled, vatsimSnapshot]);

  const visibleAirportDeckData = useMemo(() => {
    const map = mapRef.current;
    if (!airportLayerEnabled || !mapReady || !map || airportPoints.length === 0) return [];
    return buildAirportDeckData(airportPoints, map, airportLodId, { pinnedIcaos: vatsimBadgeAirportIcaos });
  }, [airportLayerEnabled, airportLodId, airportPoints, mapReady, mapViewportTick, vatsimBadgeAirportIcaos]);

  const visibleAirportLabelData = useMemo(
    () => (airportViewportZoom >= 6 ? visibleAirportDeckData.filter((airport) => airport.showLabel) : []),
    [airportViewportZoom, visibleAirportDeckData],
  );

  useEffect(() => {
    let cancelled = false;
    let map: any | null = null;
    let overlay: MapboxOverlay | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let viewportFrame: number | null = null;
    let pendingViewportPersist = false;
    let pendingViewportForce = false;
    let pendingViewportReason = 'viewport';
    let lastAirportViewportSignature = '';
    const counters = {
      sourceEvents: 0,
      tileEvents: 0,
      renderFrames: 0,
      lastEvent: null as string | null,
      lastError: null as string | null,
    };

    const updateDiagnostics = (stage: string) => {
      if (cancelled || !map) return;
      const container = containerRef.current;
      const canvas = map.getCanvas?.();
      let styleLoaded = false;
      let baseSourceLoaded = false;
      let labelSourceLoaded = false;
      let tilesLoaded = false;

      try {
        styleLoaded = Boolean(map.isStyleLoaded?.());
      } catch {
        styleLoaded = false;
      }
      baseSourceLoaded = isMapSourceLoaded(map, 'carto-base');
      labelSourceLoaded = isMapSourceLoaded(map, 'carto-labels');
      try {
        tilesLoaded = Boolean(map.areTilesLoaded?.());
      } catch {
        tilesLoaded = false;
      }

      setMapDiagnostics({
        stage,
        containerSize: container ? `${container.clientWidth}x${container.clientHeight}` : 'missing',
        canvasSize: canvas ? `${canvas.width}x${canvas.height}` : 'missing',
        styleLoaded,
        baseSourceLoaded,
        labelSourceLoaded,
        tilesLoaded,
        sourceEvents: counters.sourceEvents,
        tileEvents: counters.tileEvents,
        renderFrames: counters.renderFrames,
        lastEvent: counters.lastEvent,
        lastError: counters.lastError,
      });
    };

    const initMap = async () => {
      let stage = 'load map library';
      try {
        const maptilersdk = await import('@maptiler/sdk');
        if (cancelled || !containerRef.current) return;
        setMapInitError(null);
        maptilersdk.config.apiKey = HOME_MAPTILER_KEY;
        const MapLibreMap = maptilersdk.MapMLGL;
        if (!MapLibreMap) {
          throw new Error('MapMLGL is not exported by @maptiler/sdk');
        }
        stage = 'normalize initial map view';
        const initialView = normalizeInitialMapView(useHomeV2UiStore.getState().mapView);

        stage = 'construct maplibre map';
        map = new MapLibreMap({
          container: containerRef.current,
          style: mapStyle(labelsEnabled) as any,
          center: initialView.center,
          zoom: initialView.zoom,
          minZoom: HOME_MAP_MIN_ZOOM,
          maxZoom: 20,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
        } as any);

        mapRef.current = map;
        updateDiagnostics('map constructed');

        const resizeAfterLayout = (reason: string) => {
          if (cancelled || !map) return;
          try {
            map.resize?.();
          } finally {
            updateDiagnostics(reason);
          }
        };

        const airportViewportSignature = () => {
          if (!map) return '';
          const bounds = map.getBounds?.();
          const zoom = toNumber(map.getZoom?.(), 0);
          if (!bounds) return `${Math.round(zoom * 20)}`;
          return [
            Math.round(zoom * 20),
            Math.round(bounds.getWest() * 10),
            Math.round(bounds.getEast() * 10),
            Math.round(bounds.getSouth() * 10),
            Math.round(bounds.getNorth() * 10),
          ].join(':');
        };

        const syncViewportFromMap = (persist: boolean, reason: string, force: boolean) => {
          if (cancelled || !map) return;
          const center = map.getCenter();
          const zoom = map.getZoom();
          const signature = airportViewportSignature();
          if (!force && !persist && signature === lastAirportViewportSignature) return;
          lastAirportViewportSignature = signature;

          const nextLodId = airportDeckLodForZoom(zoom, airportLodIdRef.current).id;
          const lodChanged = nextLodId !== airportLodIdRef.current;
          if (lodChanged) {
            airportLodIdRef.current = nextLodId;
            setAirportLodId(nextLodId);
          }

          setAirportViewportZoom(zoom);
          if (force || persist || lodChanged) setMapViewportTick((tick) => tick + 1);
          if (persist) {
            setMapView({
              center: [center.lat, center.lng],
              zoom,
            });
          }
          if (persist || force || lodChanged) {
            counters.lastEvent = `viewport:${reason}:${nextLodId}:${zoom.toFixed(2)}`;
            updateDiagnostics('viewport sync');
          }
        };

        const scheduleViewportSync = (persist: boolean, reason: string, force = false) => {
          pendingViewportPersist ||= persist;
          pendingViewportForce ||= force;
          pendingViewportReason = reason;
          if (viewportFrame != null) return;
          viewportFrame = window.requestAnimationFrame(() => {
            viewportFrame = null;
            const shouldPersist = pendingViewportPersist;
            const shouldForce = pendingViewportForce;
            const nextReason = pendingViewportReason;
            pendingViewportPersist = false;
            pendingViewportForce = false;
            syncViewportFromMap(shouldPersist, nextReason, shouldForce);
          });
        };

        const closeAirportMenuForMapGesture = (event?: unknown, force = false) => {
          const originalEvent = event && typeof event === 'object' ? (event as { originalEvent?: unknown }).originalEvent : null;
          const recentlyOpened = window.performance.now() - airportMenuOpenedAtRef.current < 220;
          if (!force && (!originalEvent || recentlyOpened)) return;
          setAirportMenu(null);
          setHoverTooltip(null);
          setMapCanvasCursor(map, '');
        };

        window.requestAnimationFrame(() => {
          resizeAfterLayout('resize raf 1');
          window.requestAnimationFrame(() => resizeAfterLayout('resize raf 2'));
        });
        if ('ResizeObserver' in window) {
          resizeObserver = new ResizeObserver((entries) => {
            const box = entries[0]?.contentRect;
            counters.lastEvent = box ? `container:${Math.round(box.width)}x${Math.round(box.height)}` : 'container resized';
            resizeAfterLayout('container resize');
            scheduleViewportSync(false, 'container resize', true);
          });
          resizeObserver.observe(containerRef.current);
        }

        const markReady = () => {
          if (cancelled) return;
          if (!overlayRef.current) {
            try {
              stage = 'attach deck overlay';
              overlay = new MapboxOverlay({ interleaved: false, layers: EMPTY_LAYERS });
              map?.addControl(overlay as any);
              overlayRef.current = overlay;
            } catch (error) {
              console.warn('[home-v2-gl] deck overlay attach failed', error);
              setMapInitError(formatErrorForDisplay(error, stage));
              return;
            }
          }
          setMapReady(true);
          updateDiagnostics('map ready');
          scheduleViewportSync(true, 'ready', true);
        };

        stage = 'wire map events';
        map.once('style.load', markReady);
        map.once('load', markReady);
        map.on('error', (event: unknown) => {
          console.warn('[home-v2-gl] map resource error', event);
          counters.lastError = mapEventErrorMessage(event);
          updateDiagnostics('map error');
        });
        map.on('sourcedataloading', (event: any) => {
          if (event?.sourceId !== 'carto-base' && event?.sourceId !== 'carto-labels') return;
          counters.sourceEvents += 1;
          counters.lastEvent = `${event.sourceId}:${event.sourceDataType ?? 'loading'}`;
          updateDiagnostics('source loading');
        });
        map.on('sourcedata', (event: any) => {
          if (event?.sourceId !== 'carto-base' && event?.sourceId !== 'carto-labels') return;
          counters.sourceEvents += 1;
          if (event.sourceDataType === 'content' || event.sourceDataType === 'idle') counters.tileEvents += 1;
          counters.lastEvent = `${event.sourceId}:${event.sourceDataType ?? 'data'}:${event.isSourceLoaded ? 'loaded' : 'pending'}`;
          updateDiagnostics('source data');
        });
        map.on('idle', () => {
          counters.lastEvent = 'idle';
          updateDiagnostics('map idle');
          scheduleViewportSync(true, 'idle', true);
        });
        map.on('render', () => {
          counters.renderFrames += 1;
          if (counters.renderFrames <= 3 || counters.renderFrames % 30 === 0) updateDiagnostics('map render');
        });

        map.on('move', () => scheduleViewportSync(false, 'move'));
        map.on('zoom', () => scheduleViewportSync(false, 'zoom'));
        map.on('movestart', closeAirportMenuForMapGesture);
        map.on('zoomstart', closeAirportMenuForMapGesture);
        map.on('moveend', () => scheduleViewportSync(true, 'moveend', true));
        map.on('zoomend', () => scheduleViewportSync(true, 'zoomend', true));
        map.on('resize', () => {
          closeAirportMenuForMapGesture(undefined, true);
          updateDiagnostics('map resize');
          scheduleViewportSync(false, 'map resize', true);
        });
      } catch (error) {
        console.warn('[home-v2-gl] map init failed', error);
        if (cancelled) return;
        setMapInitError(formatErrorForDisplay(error, stage));
      }
    };

    void initMap();

    return () => {
      cancelled = true;
      setMapReady(false);
      setMapInitError(null);
      setMapDiagnostics(null);
      overlayRef.current = null;
      mapRef.current = null;
      resizeObserver?.disconnect();
      if (viewportFrame != null) window.cancelAnimationFrame(viewportFrame);
      try {
        overlay?.finalize?.();
      } catch {
        // Best effort cleanup.
      }
      try {
        map?.remove?.();
      } catch {
        // Best effort cleanup.
      }
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    setMapLayerVisibility(map, LABELS_LAYER_ID, labelsEnabled);
  }, [labelsEnabled, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    if (airportGroundVisible) {
      addAirportGroundLayers(map);
      setAirportGroundVisible(map, true);
      return;
    }
    setAirportGroundVisible(map, false);
  }, [airportGroundVisible, mapReady]);

  useEffect(() => {
    const needsAirportIndex = airportLayerEnabled || liveTraffic.length > 0 || (departureRouteNetwork?.routes.length ?? 0) > 0;
    if (!needsAirportIndex || !mapReady || airportIndexLoadedRef.current) return;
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
  }, [airportLayerEnabled, departureRouteNetwork?.routes.length, liveTraffic.length, mapReady]);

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
        if (!cancelled) setWeatherTileUrl(resolved.url);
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
    const map = mapRef.current;
    if (!mapReady || !map) return;
    upsertWeatherLayer(map, weatherTileUrl, weatherEnabled, mapZoom);
  }, [mapReady, mapZoom, weatherEnabled, weatherTileUrl]);

  useEffect(() => {
    if (!vatsimLayerEnabled || !mapReady) {
      setVatsimSnapshot(null);
      return;
    }

    let cancelled = false;
    const loadSnapshot = async () => {
      try {
        const snapshot = await fetchVatsimSnapshot();
        if (!cancelled) setVatsimSnapshot(snapshot);
      } catch (error) {
        console.warn('[home-v2-gl] VATSIM snapshot failed', error);
        if (!cancelled) setVatsimSnapshot(null);
      }
    };

    void loadSnapshot();
    const timer = window.setInterval(loadSnapshot, VATSIM_REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [mapReady, vatsimLayerEnabled]);

  const routePaths = useMemo(() => {
    const paths: RoutePathDatum[] = [];
    paths.push(...routeNetworkPaths(departureAirport, departureRouteNetwork, airportByIcao));
    if (resolvedRouteHasDrawablePath(resolvedRoute)) {
      paths.push(...resolvedRoutePaths(resolvedRoute));
    } else {
      paths.push(...directRoutePaths(departureAirport, arrivalAirport));
    }
    return paths;
  }, [airportByIcao, arrivalAirport, departureAirport, departureRouteNetwork, resolvedRoute]);

  const acarsTrackPaths = useMemo(() => trackPath(acarsActive ? trackPoints : []), [acarsActive, trackPoints]);
  const selectedTrackPaths = useMemo(() => trackPath(selectedLiveTrack), [selectedLiveTrack]);
  const routePoints = useMemo(() => routePointData(resolvedRoute), [resolvedRoute]);
  const vatsimStationBadgeAnchors = useMemo<VatsimStationBadgeAnchor[]>(
    () => visibleAirportDeckData.map((airport) => ({
      icao: airport.airport.icao,
      position: airport.position,
      iconSize: airport.iconSize,
      showAirportLabel: airportViewportZoom >= 6 && airport.showLabel,
      airportLabelOffsetY: airport.labelOffset[1],
    })),
    [airportViewportZoom, visibleAirportDeckData],
  );
  const vatsimStationBadges = useMemo(
    () => buildVatsimStationBadgeData(vatsimSnapshot?.stations ?? [], vatsimStationBadgeAnchors),
    [vatsimSnapshot, vatsimStationBadgeAnchors],
  );
  const vatsimSectorFeatureCollection = useMemo(
    () => buildVatsimSectorFeatureCollection(vatsimSnapshot?.sectors ?? []),
    [vatsimSnapshot],
  );
  const vatsimSectorLabelData = useMemo(() => buildVatsimSectorLabelData(vatsimSnapshot?.sectors ?? []), [vatsimSnapshot]);

  const layers = useMemo<Layer[]>(() => {
    const nextLayers: Layer[] = [];

    if (vatsimLayerEnabled && vatsimSnapshot?.sectors.length) {
      nextLayers.push(
        new GeoJsonLayer<any>({
          id: 'gl-vatsim-sectors',
          data: vatsimSectorFeatureCollection as any,
          pickable: true,
          stroked: true,
          filled: true,
          lineWidthUnits: 'pixels',
          getLineWidth: (feature) => (feature.properties.oceanic ? 0.8 : 1.15),
          getLineColor: (feature) => vatsimFacilityColor(feature.properties.facility).stroke,
          getFillColor: (feature) => vatsimFacilityColor(feature.properties.facility).fill,
          onHover: (info) => {
            const sector = (info.object as any)?.properties as VatsimActiveSector | undefined;
            setMapCanvasCursor(mapRef.current, sector ? 'pointer' : '');
            setHoverTooltip(sector ? screenTooltip(info, vatsimSectorTooltip(sector)) : null);
          },
          updateTriggers: {
            getLineColor: vatsimSnapshot.status.liveUpdatedAt,
            getFillColor: vatsimSnapshot.status.liveUpdatedAt,
          },
        }) as unknown as Layer,
      );

      nextLayers.push(
        new TextLayer<VatsimActiveSector>({
          id: 'gl-vatsim-sector-labels',
          data: vatsimSectorLabelData,
          pickable: true,
          getPosition: (sector) => deckPosition(sector.labelLatitude as number, sector.labelLongitude as number),
          getText: (sector) => sector.callsign,
          getSize: 11,
          getColor: [218, 255, 244, 220],
          getBackgroundColor: [2, 12, 18, 164],
          background: true,
          backgroundPadding: [5, 2],
          getBorderColor: [99, 240, 212, 74],
          getBorderWidth: 1,
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          fontWeight: 700,
          billboard: true,
          onHover: (info) => {
            const sector = info.object as VatsimActiveSector | undefined;
            setMapCanvasCursor(mapRef.current, sector ? 'pointer' : '');
            setHoverTooltip(sector ? screenTooltip(info, vatsimSectorTooltip(sector)) : null);
          },
        }) as unknown as Layer,
      );
    }

    if (vatsimLayerEnabled && vatsimStationBadges.length > 0) {
      nextLayers.push(
        new TextLayer<VatsimStationBadgeDatum>({
          id: 'gl-vatsim-station-badges',
          data: vatsimStationBadges,
          pickable: true,
          getPosition: (badge) => badge.position,
          getText: (badge) => badge.label,
          getSize: 9.4,
          getColor: [248, 250, 252, 236],
          background: true,
          backgroundPadding: [5, 3],
          getBackgroundColor: (badge) => badge.backgroundColor,
          getBorderColor: (badge) => badge.borderColor,
          getBorderWidth: 1,
          getPixelOffset: (badge) => badge.offset,
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          fontWeight: 800,
          billboard: true,
          parameters: { depthTest: false } as any,
          onHover: (info) => {
            const badge = info.object as VatsimStationBadgeDatum | undefined;
            setMapCanvasCursor(mapRef.current, badge ? 'pointer' : '');
            setHoverTooltip(badge ? screenTooltip(info, vatsimStationBadgeTooltip(badge)) : null);
          },
        }) as unknown as Layer,
      );
    }

    if (routePaths.length > 0) {
      nextLayers.push(
        new PathLayer<RoutePathDatum>({
          id: 'gl-route-paths',
          data: routePaths,
          getPath: (route) => route.path,
          getColor: (route) => route.color,
          getWidth: (route) => route.width,
          widthUnits: 'pixels',
          jointRounded: true,
          capRounded: true,
          parameters: { depthTest: false } as any,
        }) as unknown as Layer,
      );
    }

    if (routePointInfoEnabled && routePoints.length > 0) {
      nextLayers.push(
        new ScatterplotLayer<RoutePointDatum>({
          id: 'gl-route-points',
          data: routePoints,
          pickable: true,
          radiusUnits: 'pixels',
          getRadius: 4,
          getPosition: (datum) => deckPosition(datum.point.lat, datum.point.lon),
          getFillColor: [251, 113, 133, 190],
          getLineColor: [255, 228, 230, 220],
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1,
          onHover: (info) => {
            const datum = info.object as RoutePointDatum | undefined;
            setHoverTooltip(datum ? screenTooltip(info, routePointTooltip(datum.point, datum.segment)) : null);
          },
        }) as unknown as Layer,
      );
    }

    if (airportLayerEnabled && visibleAirportDeckData.length > 0) {
      nextLayers.push(
        new IconLayer<AirportDeckDatum>({
          id: 'gl-airport-icons',
          data: visibleAirportDeckData,
          iconAtlas: AIRPORT_DECK_ICON_ATLAS,
          iconMapping: AIRPORT_DECK_ICON_MAPPING,
          pickable: true,
          alphaCutoff: 0.02,
          billboard: true,
          sizeUnits: 'pixels',
          getIcon: () => 'airport',
          getSize: (airport) => airport.iconSize,
          getPosition: (airport) => airport.position,
          parameters: { depthTest: false } as any,
          onHover: (info) => {
            const airport = info.object as AirportDeckDatum | undefined;
            setMapCanvasCursor(mapRef.current, airport ? 'pointer' : '');
            setHoverTooltip(airport ? screenTooltip(info, airportTooltip(airport.airport), 'gl-airport-chart-tooltip') : null);
          },
          onClick: (info) => {
            stopDeckPointerEvent(info);
            const airport = info.object as AirportDeckDatum | undefined;
            if (!airport || !onAirportPick) return false;
            setHoverTooltip(null);
            airportMenuOpenedAtRef.current = window.performance.now();
            setAirportMenu({ airport: airport.airport, x: info.x, y: info.y });
            return true;
          },
        }) as unknown as Layer,
      );

      if (visibleAirportLabelData.length > 0) {
        nextLayers.push(
          new TextLayer<AirportDeckDatum>({
            id: 'gl-airport-labels',
            data: visibleAirportLabelData,
            pickable: false,
            getPosition: (airport) => airport.position,
            getText: (airport) => airport.airport.icao,
            getSize: (airport) => airport.labelSize,
            getColor: (airport) => airport.labelColor,
            getPixelOffset: (airport) => airport.labelOffset,
            fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
            fontWeight: 700,
            billboard: true,
            parameters: { depthTest: false } as any,
          }) as unknown as Layer,
        );
      }
    }

    if (liveTraffic.length > 0) {
      nextLayers.push(
        new ScatterplotLayer<LiveAcarsFlight>({
          id: 'gl-live-traffic-points',
          data: liveTraffic.filter((flight) => Number.isFinite(flight.latitude) && Number.isFinite(flight.longitude)),
          pickable: true,
          radiusUnits: 'pixels',
          getRadius: (flight) => (selectedLiveTraffic?.public_id === flight.public_id ? 8 : 5.6),
          getPosition: (flight) => deckPosition(flight.latitude, flight.longitude),
          getFillColor: (flight) => (selectedLiveTraffic?.public_id === flight.public_id ? [94, 234, 212, 240] : [56, 189, 248, 190]),
          getLineColor: [224, 242, 254, 230],
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1,
          onHover: (info) => {
            const flight = info.object as LiveAcarsFlight | undefined;
            setHoverTooltip(flight ? screenTooltip(info, liveTrafficTooltip(flight, airportNameFor)) : null);
          },
          onClick: (info) => {
            const flight = info.object as LiveAcarsFlight | undefined;
            if (flight && onLiveTrafficSelect) onLiveTrafficSelect(flight);
          },
        }) as unknown as Layer,
        new TextLayer<LiveAcarsFlight>({
          id: 'gl-live-traffic-heading',
          data: liveTraffic.filter((flight) => Number.isFinite(flight.latitude) && Number.isFinite(flight.longitude)),
          getPosition: (flight) => deckPosition(flight.latitude, flight.longitude),
          getText: () => '▲',
          getSize: 12,
          getAngle: (flight) => toNumber(flight.heading_deg, 0),
          getColor: [224, 242, 254, 232],
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          billboard: true,
        }) as unknown as Layer,
      );
    }

    if (selectedTrackPaths.length > 0) {
      nextLayers.push(
        new PathLayer<Array<[number, number]>>({
          id: 'gl-selected-live-track',
          data: selectedTrackPaths,
          getPath: (path) => path,
          getColor: [94, 219, 255, 222],
          getWidth: 2.8,
          widthUnits: 'pixels',
          jointRounded: true,
          capRounded: true,
          parameters: { depthTest: false } as any,
        }) as unknown as Layer,
      );
    }

    if (acarsTrackPaths.length > 0) {
      nextLayers.push(
        new PathLayer<Array<[number, number]>>({
          id: 'gl-local-acars-track',
          data: acarsTrackPaths,
          getPath: (path) => path,
          getColor: [125, 211, 252, 215],
          getWidth: 2.4,
          widthUnits: 'pixels',
          jointRounded: true,
          capRounded: true,
          parameters: { depthTest: false } as any,
        }) as unknown as Layer,
      );
    }

    if (liveAircraft && isFiniteCoordinate(liveAircraft.latitude, liveAircraft.longitude)) {
      nextLayers.push(
        new ScatterplotLayer<{ latitude: number; longitude: number; heading?: number }>({
          id: 'gl-ownship-dot',
          data: [liveAircraft],
          radiusUnits: 'pixels',
          getRadius: 8,
          getPosition: (aircraft) => deckPosition(aircraft.latitude, aircraft.longitude),
          getFillColor: [34, 211, 238, 236],
          getLineColor: [236, 254, 255, 245],
          stroked: true,
          lineWidthUnits: 'pixels',
          getLineWidth: 1.4,
        }) as unknown as Layer,
        new TextLayer<{ latitude: number; longitude: number; heading?: number }>({
          id: 'gl-ownship-heading',
          data: [liveAircraft],
          getPosition: (aircraft) => deckPosition(aircraft.latitude, aircraft.longitude),
          getText: () => '▲',
          getSize: 16,
          getAngle: (aircraft) => toNumber(aircraft.heading, 0),
          getColor: [236, 254, 255, 255],
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          billboard: true,
        }) as unknown as Layer,
      );
    }

    return nextLayers;
  }, [
    acarsTrackPaths,
    airportLayerEnabled,
    airportNameFor,
    labelsEnabled,
    liveAircraft,
    liveTraffic,
    mapZoom,
    onAirportPick,
    onLiveTrafficSelect,
    routePaths,
    routePointInfoEnabled,
    routePoints,
    selectedLiveTraffic?.public_id,
    selectedTrackPaths,
    vatsimSectorFeatureCollection,
    vatsimSectorLabelData,
    vatsimStationBadges,
    vatsimLayerEnabled,
    vatsimSnapshot,
    visibleAirportDeckData,
    visibleAirportLabelData,
  ]);

  useEffect(() => {
    overlayRef.current?.setProps({ layers });
  }, [layers]);

  useEffect(() => {
    return () => {
      overlayRef.current?.setProps({ layers: EMPTY_LAYERS });
    };
  }, []);

  return (
    <div className={cn('relative h-full min-h-[420px] w-full overflow-hidden rounded-[8px] border border-white/[0.08] bg-[#050505]', className)}>
      <div ref={containerRef} className="absolute inset-0 h-full w-full" />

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
        simconnectStatus={simconnectStatus}
        onToggleWeather={() => setWeatherEnabled(!weatherEnabled)}
        onToggleWind={() => setWindRequested(!windRequested)}
        onWindOpacityChange={setWindOpacity}
        onToggleAirportLayer={() => setAirportLayerEnabled(!airportLayerEnabled)}
        onToggleAirportGroundLayer={() => setAirportGroundLayerEnabled(!airportGroundLayerEnabled)}
        onToggleVatsimLayer={() => setVatsimLayerEnabled(!vatsimLayerEnabled)}
        onToggleRoutePointInfo={() => setRoutePointInfoEnabled(!routePointInfoEnabled)}
        onToggleLabels={() => setLabelsEnabled(!labelsEnabled)}
      />

      {mapInitError ? (
        <div className="absolute inset-0 z-[1100] grid place-items-center bg-black/35 px-6 text-slate-200">
          <div className="max-w-[520px] rounded border border-red-400/30 bg-[#140707]/90 p-4 shadow-[0_18px_60px_rgba(0,0,0,0.45)]">
            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-red-200">GPU map init failed</div>
            <div className="mt-3 break-words font-mono text-[12px] leading-5 text-red-100">{mapInitError}</div>
          </div>
        </div>
      ) : !mapReady ? (
        <div className="pointer-events-none absolute inset-0 z-[1100] grid place-items-center bg-black/20 text-[11px] uppercase tracking-[0.16em] text-slate-300">
          Loading GPU map
        </div>
      ) : null}

      {mapDiagnostics ? (
        <div className="pointer-events-none absolute left-24 top-24 z-[1200] max-w-[360px] rounded-[6px] border border-cyan-200/20 bg-[#031014]/90 px-3 py-2 font-mono text-[10px] leading-4 text-cyan-50 shadow-xl shadow-black/30">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-200">GL map diagnostics</div>
          <div>stage: {mapDiagnostics.stage}</div>
          <div>container/canvas: {mapDiagnostics.containerSize} / {mapDiagnostics.canvasSize}</div>
          <div>
            style/base/labels/tiles:{' '}
            {mapDiagnostics.styleLoaded ? 'Y' : 'N'} / {mapDiagnostics.baseSourceLoaded ? 'Y' : 'N'} /{' '}
            {mapDiagnostics.labelSourceLoaded ? 'Y' : 'N'} / {mapDiagnostics.tilesLoaded ? 'Y' : 'N'}
          </div>
          <div>events: source {mapDiagnostics.sourceEvents}, tile {mapDiagnostics.tileEvents}, render {mapDiagnostics.renderFrames}</div>
          <div>airport: tick {mapViewportTick}, lod {airportLodId}, zoom {airportViewportZoom.toFixed(2)}, count {visibleAirportDeckData.length}</div>
          <div>
            vatsim sectors: {formatFacilityCounts(vatsimSnapshot?.status.sectorFacilityCounts)}; stations:{' '}
            {formatFacilityCounts(vatsimSnapshot?.status.stationFacilityCounts)}; app/dep est{' '}
            {vatsimSnapshot?.status.estimatedTerminalCallsigns?.length ?? 0}; miss{' '}
            {vatsimSnapshot?.status.unmatchedTerminalCallsigns?.length ?? 0}
          </div>
          <div>last: {mapDiagnostics.lastEvent ?? 'none'}</div>
          {mapDiagnostics.lastError ? <div className="mt-1 break-words text-red-200">error: {mapDiagnostics.lastError}</div> : null}
        </div>
      ) : null}

      {hoverTooltip ? (
        <div
          className={cn('pointer-events-none absolute z-[1300]', hoverTooltip.className ?? 'max-w-[320px] translate-x-3 translate-y-3')}
          style={{ left: hoverTooltip.x, top: hoverTooltip.y }}
          dangerouslySetInnerHTML={{ __html: hoverTooltip.html }}
        />
      ) : null}

      {airportMenu && onAirportPick ? (
        <div
          className="gl-airport-action-popup pointer-events-auto absolute z-[1350]"
          style={{ left: airportMenu.x, top: airportMenu.y }}
        >
          <div className="gl-airport-action-popup__content">
            <div className="airport-action-menu">
              <div className="airport-action-menu__header">
                <span className="airport-action-menu__icao">{airportSubtitle(airportMenu.airport)}</span>
                <span className="airport-action-menu__name">{airportMenu.airport.name ?? 'Airport'}</span>
              </div>
              <div className="airport-action-menu__actions">
                <button
                  type="button"
                  onClick={() => {
                    onAirportPick('departure', airportMenu.airport);
                    setAirportMenu(null);
                  }}
                >
                  设置为起飞机场
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onAirportPick('arrival', airportMenu.airport);
                    setAirportMenu(null);
                  }}
                >
                  设置为落地机场
                </button>
              </div>
            </div>
          </div>
          <span className="gl-airport-action-popup__tip" aria-hidden="true" />
        </div>
      ) : null}

      {localPilotCard?.callsign ? (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[1150] rounded-[8px] border border-cyan-200/15 bg-black/45 px-2.5 py-1.5 text-[10px] text-cyan-50 backdrop-blur-sm">
          <span className="font-mono">{localPilotCard.callsign}</span>
        </div>
      ) : null}
    </div>
  );
}
