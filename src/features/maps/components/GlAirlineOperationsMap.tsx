import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GeoJsonLayer, IconLayer, TextLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { Layer, PickingInfo } from '@deck.gl/core';
import type { PositionReport } from '@/stores/flight';
import { cn } from '@/lib/utils';
import { useHomeV2UiStore } from '@/stores/homeV2Ui';
import { HomeMapControls } from '@/features/maps/components/HomeMapControls';
import type { DepartureRouteNetwork, SelectedAirport } from '@/features/dispatch/uiTypes';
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
  type VatsimSectorLabelDatum,
  type VatsimStationBadgeDatum,
  type VatsimStationBadgeAnchor,
} from '@/features/maps/lib/vatsimDeckLayer';
import {
  buildRoutePathData,
  buildRoutePointData,
  buildTrackPathData,
  type RoutePointDatum,
} from '@/features/maps/lib/routeDeckLayer';
import { buildRouteDeckLayers, buildTrackDeckLayers } from '@/features/maps/lib/routeDeckLayers';
import {
  buildLiveTrafficAircraftData,
  buildOwnshipAircraftData,
  type LiveTrafficAircraftDatum,
  type OwnshipAircraftDatum,
} from '@/features/maps/lib/trafficDeckLayer';
import { buildLiveTrafficDeckLayers, buildOwnshipDeckLayers } from '@/features/maps/lib/trafficDeckLayers';
import { CARTO_DARK_BASE_TILE_URLS, CARTO_DARK_LABELS_TILE_URLS } from '@/features/maps/lib/cartoTiles';
import { resolveRainViewerLatestTile } from '@/features/maps/lib/weatherTiles';
import { fetchVatsimSnapshot } from '@/features/vatsim/api';
import type { AirportMapPoint } from '@/features/maps/types';
import type { LiveAcarsFlight, LiveAcarsTrackPoint } from '@/features/acars/types/live';
import type { AircraftData } from '@/types/aircraft';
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

type ScreenPosition = {
  x: number;
  y: number;
};

type AirportMenu = {
  x: number;
  y: number;
  airport: AirportMapPoint;
};

const LIVE_TRAFFIC_TOOLTIP_CLASS = 'translate-x-[18px] -translate-y-1/2';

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

function formatErrorForDisplay(error: unknown, stage: string) {
  const detail = error instanceof Error ? error.stack ?? error.message : String(error);
  return `[${stage}] ${detail}`;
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

function mapStyle(labelsEnabled: boolean) {
  const style = {
    version: 8 as const,
    sources: {
      'carto-base': {
        type: 'raster',
        tiles: CARTO_DARK_BASE_TILE_URLS,
        tileSize: 256,
        attribution: '&copy; CARTO',
      },
      'carto-labels': {
        type: 'raster',
        tiles: CARTO_DARK_LABELS_TILE_URLS,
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

function liveTrafficTooltip(flight: LiveAcarsFlight, airportNameFor: (icao: string | null | undefined) => string | null) {
  const heading = ((toNumber(flight.heading_deg, 0) % 360) + 360) % 360;
  const statusAnimationDelayMs = -(Date.now() % 1800);
  const verticalSpeed = toNumber(flight.vertical_speed_fpm, Number.NaN);
  const callsign = escapeHtml(flight.callsign || flight.flight_number || 'ACARS');
  const flightNumber = flight.flight_number && flight.flight_number !== flight.callsign ? ` / ${flight.flight_number}` : '';
  const departure = escapeHtml(flight.departure_icao || '----');
  const arrival = escapeHtml(flight.arrival_icao || '----');
  const departureName = airportNameFor(flight.departure_icao)?.trim();
  const arrivalName = airportNameFor(flight.arrival_icao)?.trim();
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
            <span style="animation-delay:${statusAnimationDelayMs}ms"></span>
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
          ${departureName ? `<small>${escapeHtml(departureName)}</small>` : ''}
        </div>
        <div class="live-pilot-card__route-line" aria-hidden="true">
          <span></span>
          <i><svg viewBox="0 0 32 32" width="14" height="14" focusable="false" aria-hidden="true"><path fill="currentColor" d="M16 2.5c1.1 0 2 .9 2 2v8.2l9.4 5.6c.7.4 1.1 1.1 1.1 1.9v2.4L18 19.6v5.8l3.8 2.4v1.8L16 28.4l-5.8 1.2v-1.8l3.8-2.4v-5.8L3.5 22.6v-2.4c0-.8.4-1.5 1.1-1.9l9.4-5.6V4.5c0-1.1.9-2 2-2Z"/></svg></i>
          <span></span>
        </div>
        <div class="live-pilot-card__airport live-pilot-card__airport--arrival">
          <b>${arrival}</b>
          ${arrivalName ? `<small>${escapeHtml(arrivalName)}</small>` : ''}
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

function screenTooltip(info: PickingInfo, html: string, className?: string): GlTooltip | null {
  if (!info.object || typeof info.x !== 'number' || typeof info.y !== 'number') return null;
  return { x: info.x, y: info.y, html, className };
}

function liveTrafficScreenPosition(map: any, flight: LiveAcarsFlight | null | undefined): ScreenPosition | null {
  if (!map || !flight || !isFiniteCoordinate(flight.latitude, flight.longitude)) return null;
  const point = map.project?.([flight.longitude, flight.latitude]);
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  return { x: point.x, y: point.y };
}

type OwnshipTelemetrySample = {
  latitude: number;
  longitude: number;
  timestamp?: number | string;
  altitude?: number | null;
  ground_speed?: number | null;
  indicated_airspeed?: number | null;
  heading?: number | null;
  vertical_speed?: number | null;
  fuel_on_board?: number | null;
  on_ground?: boolean | null;
};

function finiteNumberOrNull(value: unknown) {
  const numberValue = toNumber(value, Number.NaN);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function ownshipSampleTime(sample: OwnshipTelemetrySample) {
  const timestamp = sample.timestamp;
  if (typeof timestamp === 'number' && Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  if (typeof timestamp === 'string' && timestamp.trim()) return timestamp;
  return new Date().toISOString();
}

function latestOwnshipTelemetry(
  liveAircraft: AircraftData | null | undefined,
  trackPoints: PositionReport[],
): OwnshipTelemetrySample | null {
  if (liveAircraft && isFiniteCoordinate(liveAircraft.latitude, liveAircraft.longitude)) return liveAircraft;
  for (let index = trackPoints.length - 1; index >= 0; index -= 1) {
    const point = trackPoints[index];
    if (point && isFiniteCoordinate(point.latitude, point.longitude)) return point;
  }
  return null;
}

function buildOwnshipLiveFlight(sample: OwnshipTelemetrySample, localPilotCard: LocalPilotCardInfo | null | undefined): LiveAcarsFlight {
  const sampledAt = ownshipSampleTime(sample);
  const callsign = localPilotCard?.callsign ?? localPilotCard?.flight_number ?? 'ACARS';
  return {
    public_id: 'local-ownship',
    client_flight_id: 'local-ownship',
    callsign,
    flight_number: localPilotCard?.flight_number ?? callsign,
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
    latitude: sample.latitude,
    longitude: sample.longitude,
    altitude_ft: finiteNumberOrNull(sample.altitude),
    ground_speed_kts: finiteNumberOrNull(sample.ground_speed),
    indicated_airspeed_kts: finiteNumberOrNull(sample.indicated_airspeed),
    heading_deg: finiteNumberOrNull(sample.heading),
    vertical_speed_fpm: finiteNumberOrNull(sample.vertical_speed),
    fuel_on_board_lbs: finiteNumberOrNull(sample.fuel_on_board),
    on_ground: typeof sample.on_ground === 'boolean' ? sample.on_ground : null,
    sampled_at: sampledAt,
    last_seen_at: sampledAt,
  };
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

export function GlAirlineOperationsMap({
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
  onLiveTrafficClear,
  onAirportPick,
}: {
  className?: string;
  simulatorStatus: string;
  departureAirport?: SelectedAirport | null;
  arrivalAirport?: SelectedAirport | null;
  departureRouteNetwork?: DepartureRouteNetwork | null;
  resolvedRoute?: NavdataResolvedRoute | null;
  trackPoints?: PositionReport[];
  liveAircraft?: AircraftData | null;
  acarsActive?: boolean;
  liveTraffic?: LiveAcarsFlight[];
  liveFlightCount?: number;
  localPilotCard?: LocalPilotCardInfo | null;
  selectedLiveTraffic?: LiveAcarsFlight | null;
  selectedLiveTrack?: LiveAcarsTrackPoint[];
  onLiveTrafficSelect?: (flight: LiveAcarsFlight) => void;
  onLiveTrafficClear?: () => void;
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
  const [, setMapDiagnostics] = useState<MapDiagnostics | null>(null);
  const [mapViewportTick, setMapViewportTick] = useState(0);
  const [airportViewportZoom, setAirportViewportZoom] = useState(() => useHomeV2UiStore.getState().mapView.zoom);
  const [airportLodId, setAirportLodId] = useState<AirportDeckLodId>(airportLodIdRef.current);
  const [airportPoints, setAirportPoints] = useState<AirportMapPoint[]>([]);
  const [vatsimSnapshot, setVatsimSnapshot] = useState<VatsimSnapshot | null>(null);
  const [weatherTileUrl, setWeatherTileUrl] = useState<string | null>(null);
  const [hoverTooltip, setHoverTooltip] = useState<GlTooltip | null>(null);
  const [pinnedLiveTrafficPosition, setPinnedLiveTrafficPosition] = useState<ScreenPosition | null>(null);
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

  const routePaths = useMemo(
    () => buildRoutePathData({
      departureAirport,
      arrivalAirport,
      departureRouteNetwork,
      resolvedRoute,
      airportByIcao,
    }),
    [airportByIcao, arrivalAirport, departureAirport, departureRouteNetwork, resolvedRoute],
  );
  const acarsTrackPaths = useMemo(
    () => buildTrackPathData(acarsActive ? trackPoints : [], {
      altitudeField: 'altitude',
      coreAlpha: 235,
      glowAlpha: 26,
    }),
    [acarsActive, trackPoints],
  );
  const selectedTrackPaths = useMemo(
    () => (selectedLiveTraffic
      ? buildTrackPathData(selectedLiveTrack, {
        altitudeField: 'altitude_ft',
        coreAlpha: 219,
        glowColor: [94, 219, 255, 20],
      })
      : []),
    [selectedLiveTraffic, selectedLiveTrack],
  );
  const routePoints = useMemo(() => buildRoutePointData(resolvedRoute), [resolvedRoute]);
  const liveTrafficAircraftData = useMemo(
    () => buildLiveTrafficAircraftData(liveTraffic, selectedLiveTraffic?.public_id),
    [liveTraffic, selectedLiveTraffic?.public_id],
  );
  const ownshipTelemetrySample = useMemo(
    () => (acarsActive ? latestOwnshipTelemetry(liveAircraft, trackPoints) : null),
    [acarsActive, liveAircraft, trackPoints],
  );
  const ownshipLiveFlight = useMemo(() => {
    return ownshipTelemetrySample ? buildOwnshipLiveFlight(ownshipTelemetrySample, localPilotCard) : null;
  }, [localPilotCard, ownshipTelemetrySample]);
  const ownshipAircraftData = useMemo(
    () => buildOwnshipAircraftData(ownshipLiveFlight),
    [ownshipLiveFlight],
  );
  const ownshipTooltipHtml = useMemo(
    () => (ownshipLiveFlight ? liveTrafficTooltip(ownshipLiveFlight, airportNameFor) : ''),
    [airportNameFor, ownshipLiveFlight],
  );
  const displayedLiveFlightCount = useMemo(
    () => Math.max(
      0,
      liveFlightCount ?? liveTraffic.length,
      liveTraffic.length + (ownshipAircraftData.length > 0 ? 1 : 0),
    ),
    [liveFlightCount, liveTraffic.length, ownshipAircraftData.length],
  );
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
  const pinnedLiveTrafficHtml = useMemo(
    () => (selectedLiveTraffic ? liveTrafficTooltip(selectedLiveTraffic, airportNameFor) : ''),
    [airportNameFor, selectedLiveTraffic],
  );
  const pinnedLiveTrafficInnerHtml = useMemo(
    () => ({ __html: pinnedLiveTrafficHtml }),
    [pinnedLiveTrafficHtml],
  );

  const updatePinnedLiveTrafficTooltip = useCallback(() => {
    const map = mapRef.current;
    setPinnedLiveTrafficPosition(liveTrafficScreenPosition(map, selectedLiveTraffic));
  }, [selectedLiveTraffic]);

  const clearLiveTrafficSelection = useCallback(() => {
    setHoverTooltip(null);
    setPinnedLiveTrafficPosition(null);
    onLiveTrafficClear?.();
  }, [onLiveTrafficClear]);

  useEffect(() => {
    if (!selectedLiveTraffic) {
      setPinnedLiveTrafficPosition(null);
      return;
    }
    setHoverTooltip(null);
    updatePinnedLiveTrafficTooltip();
  }, [selectedLiveTraffic, updatePinnedLiveTrafficTooltip]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !selectedLiveTraffic) return;

    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame != null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        updatePinnedLiveTrafficTooltip();
      });
    };

    map.on?.('move', scheduleUpdate);
    map.on?.('zoom', scheduleUpdate);
    map.on?.('resize', scheduleUpdate);
    map.on?.('moveend', scheduleUpdate);
    map.on?.('zoomend', scheduleUpdate);
    return () => {
      if (frame != null) window.cancelAnimationFrame(frame);
      map.off?.('move', scheduleUpdate);
      map.off?.('zoom', scheduleUpdate);
      map.off?.('resize', scheduleUpdate);
      map.off?.('moveend', scheduleUpdate);
      map.off?.('zoomend', scheduleUpdate);
    };
  }, [mapReady, selectedLiveTraffic, updatePinnedLiveTrafficTooltip]);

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
        new TextLayer<VatsimSectorLabelDatum>({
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
          getPixelOffset: (sector) => sector.labelOffset,
          fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
          fontWeight: 700,
          billboard: true,
          onHover: (info) => {
            const sector = info.object as VatsimSectorLabelDatum | undefined;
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

    nextLayers.push(
      ...buildRouteDeckLayers({
        routePaths,
        routePointInfoEnabled,
        routePoints,
        onRoutePointHover: (info) => {
          const datum = info.object as RoutePointDatum | undefined;
          setHoverTooltip(datum ? screenTooltip(info, routePointTooltip(datum.point, datum.segment)) : null);
        },
      }),
    );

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
            clearLiveTrafficSelection();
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

    nextLayers.push(
      ...buildLiveTrafficDeckLayers({
        liveTrafficAircraftData,
        onLiveTrafficHover: (info) => {
          const aircraft = info.object as LiveTrafficAircraftDatum | undefined;
          setMapCanvasCursor(mapRef.current, aircraft ? 'pointer' : '');
          if (selectedLiveTraffic) {
            setHoverTooltip(null);
            return;
          }
          setHoverTooltip(
            aircraft
              ? screenTooltip(info, liveTrafficTooltip(aircraft.flight, airportNameFor), LIVE_TRAFFIC_TOOLTIP_CLASS)
              : null,
          );
        },
        onLiveTrafficClick: (info) => {
          stopDeckPointerEvent(info);
          const aircraft = info.object as LiveTrafficAircraftDatum | undefined;
          setHoverTooltip(null);
          setPinnedLiveTrafficPosition(null);
          if (aircraft?.flight && onLiveTrafficSelect) onLiveTrafficSelect(aircraft.flight);
          return Boolean(aircraft?.flight && onLiveTrafficSelect);
        },
      }),
    );

    nextLayers.push(...buildTrackDeckLayers({ selectedTrackPaths, acarsTrackPaths }));
    nextLayers.push(
      ...buildOwnshipDeckLayers({
        ownshipAircraftData,
        onOwnshipHover: (info) => {
          const aircraft = info.object as OwnshipAircraftDatum | undefined;
          setMapCanvasCursor(mapRef.current, aircraft ? 'pointer' : '');
          if (selectedLiveTraffic) {
            setHoverTooltip(null);
            return;
          }
          setHoverTooltip(
            aircraft && ownshipTooltipHtml
              ? screenTooltip(info, ownshipTooltipHtml, LIVE_TRAFFIC_TOOLTIP_CLASS)
              : null,
          );
        },
      }),
    );

    return nextLayers;
  }, [
    acarsTrackPaths,
    airportLayerEnabled,
    airportNameFor,
    clearLiveTrafficSelection,
    liveTrafficAircraftData,
    onAirportPick,
    onLiveTrafficSelect,
    ownshipAircraftData,
    ownshipTooltipHtml,
    routePaths,
    routePointInfoEnabled,
    routePoints,
    selectedLiveTraffic,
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
        liveFlightCount={displayedLiveFlightCount}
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

      {hoverTooltip ? (
        <div
          className={cn('pointer-events-none absolute z-[1300]', hoverTooltip.className ?? 'max-w-[320px] translate-x-3 translate-y-3')}
          style={{ left: hoverTooltip.x, top: hoverTooltip.y }}
          dangerouslySetInnerHTML={{ __html: hoverTooltip.html }}
        />
      ) : null}

      {pinnedLiveTrafficPosition && pinnedLiveTrafficHtml ? (
        <div
          className={cn('pointer-events-auto absolute z-[1320]', LIVE_TRAFFIC_TOOLTIP_CLASS)}
          style={{ left: pinnedLiveTrafficPosition.x, top: pinnedLiveTrafficPosition.y }}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="absolute right-3 top-3 z-[3] grid h-7 w-7 place-items-center rounded-full border border-white/10 bg-black/45 font-mono text-[15px] leading-none text-zinc-200 shadow-[0_10px_24px_rgba(0,0,0,0.28)] transition hover:border-cyan-200/30 hover:bg-cyan-200/10 hover:text-white"
            aria-label="关闭航班卡片"
            onClick={(event) => {
              event.stopPropagation();
              clearLiveTrafficSelection();
            }}
          >
            x
          </button>
          <div dangerouslySetInnerHTML={pinnedLiveTrafficInnerHtml} />
        </div>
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
