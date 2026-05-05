import { useCallback, useEffect, useRef, useState } from 'react';
import type { PositionReport } from '@/stores/flight';
import { cn } from '@/lib/utils';
import { useHomeV2UiStore } from '@/stores/homeV2Ui';
import { HomeMapControls } from '@/features/maps/components/HomeMapControls';
import type { SelectedAirport } from '@/features/dispatch/uiTypes';
import { fetchAirportMapIndex } from '@/features/maps/api';
import { pickVisibleAirportPoints } from '@/features/maps/lib/airportLayer';
import { createAirportChartIcon, createLiveAircraftIcon } from '@/features/maps/lib/leafletIcons';
import { resolvedRouteHasDrawablePath, navdataPointsToCoordinates } from '@/features/maps/lib/routeOverlay';
import { altitudeTrackColor } from '@/features/maps/lib/trackStyle';
import { leafletZoomToMapTilerZoom, resolveRainViewerLatestTile } from '@/features/maps/lib/weatherTiles';
import {
  airportToRouteCoordinate,
  buildGreatCirclePoints,
  distanceKmBetween,
  routeCoordinateDistanceNm,
  shiftCoordinates,
  unwrapRouteCoordinates,
} from '@/features/maps/lib/routeGeometry';
import type { AirportMapPoint } from '@/features/maps/types';
import type { NavdataResolvedRoute, NavdataRoutePoint, NavdataRouteSegment } from '@/features/navdata/types';
import { formatHeading } from '@/features/acars/lib/duration';
import 'leaflet/dist/leaflet.css';
import '@maptiler/sdk/dist/maptiler-sdk.css';

type LeafletModule = typeof import('leaflet');
type AirportPickerRole = 'departure' | 'arrival';

const WEATHER_MAX_SUPPORTED_ZOOM = 6;
const BASE_TILE_CARTO_URL = 'https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png';
const HOME_MAPTILER_KEY = (import.meta.env.VITE_MAPTILER_KEY as string | undefined)?.trim() ?? '';
const HOME_MAP_MIN_ZOOM = 3;
const HOME_MAP_MAX_BOUNDS: [[number, number], [number, number]] = [
  [-85.05112878, -540],
  [85.05112878, 540],
];
const EMPTY_MAPTILER_STYLE = {
  version: 8 as const,
  sources: {},
  layers: [],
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
export function AirlineOperationsMap({
  className,
  simconnectStatus,
  departureAirport,
  arrivalAirport,
  resolvedRoute,
  trackPoints = [],
  liveAircraft,
  acarsActive = false,
  onAirportPick,
}: {
  className?: string;
  simconnectStatus: string;
  departureAirport?: SelectedAirport | null;
  arrivalAirport?: SelectedAirport | null;
  resolvedRoute?: NavdataResolvedRoute | null;
  trackPoints?: PositionReport[];
  liveAircraft?: { latitude: number; longitude: number; heading?: number } | null;
  acarsActive?: boolean;
  onAirportPick?: (role: AirportPickerRole, airport: AirportMapPoint) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapTilerContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<LeafletModule | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);
  const weatherLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const labelsLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const airportLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const routeLayerRef = useRef<import('leaflet').LayerGroup | null>(null);
  const mapTilerRef = useRef<{ map: any; windLayer: any | null } | null>(null);
  const airportIndexLoadedRef = useRef(false);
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
  const routePointInfoEnabled = useHomeV2UiStore((state) => state.routePointInfoEnabled);
  const setRoutePointInfoEnabled = useHomeV2UiStore((state) => state.setRoutePointInfoEnabled);
  const [airportPoints, setAirportPoints] = useState<AirportMapPoint[]>([]);
  const [airportViewportTick, setAirportViewportTick] = useState(0);
  const mapZoom = mapView.zoom;

  const syncMapTilerToLeaflet = useCallback((mapTiler = mapTilerRef.current) => {
    const map = mapRef.current;
    if (!map || !mapTiler) return;
    try {
      const center = map.getCenter();
      mapTiler.map.resize?.();
      mapTiler.map.jumpTo({
        center: [center.lng, center.lat],
        zoom: leafletZoomToMapTilerZoom(map.getZoom()),
      });
      mapTiler.map.triggerRepaint?.();
    } catch (error) {
      console.warn('[home-v2] wind layer sync failed', error);
    }
  }, []);

  const handleWindToggle = useCallback(() => {
    setWindRequested(!windRequested);
  }, [setWindRequested, windRequested]);

  const disposeWindLayer = useCallback(() => {
    const mapTiler = mapTilerRef.current;
    mapTilerRef.current = null;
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
    try {
      mapTiler.map?.remove?.();
    } catch (error) {
      console.warn('[home-v2] wind map dispose failed', error);
    }
    setWindLayerVisible(false);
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
        worldCopyJump: true,
        preferCanvas: true,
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
      const routePointPane = map.createPane('home-route-point-overlay');
      routePointPane.style.zIndex = '545';
      const airportPane = map.createPane('home-airport-overlay');
      airportPane.style.zIndex = '560';

      L.tileLayer(BASE_TILE_CARTO_URL, {
        opacity: 1,
        minZoom: HOME_MAP_MIN_ZOOM,
        maxZoom: 20,
        subdomains: ['a', 'b', 'c'],
        updateWhenIdle: true,
        updateWhenZooming: false,
        keepBuffer: 1,
      }).addTo(map);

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
        setAirportViewportTick((value) => value + 1);
      });
      map.on('moveend', () => {
        rememberMapView();
        setAirportViewportTick((value) => value + 1);
      });
    })();

    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      leafletRef.current = null;
      layerGroupRef.current = null;
      weatherLayerRef.current = null;
      labelsLayerRef.current = null;
      airportLayerRef.current = null;
      routeLayerRef.current = null;
      disposeWindLayer();
    };
  }, [disposeWindLayer, setMapView]);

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
    const layer = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}.png', {
      pane: 'home-labels-overlay',
      opacity: 0.5,
      maxZoom: 20,
      subdomains: ['a', 'b', 'c'],
    });
    layer.addTo(map);
    labelsLayerRef.current = layer;
  }, [labelsEnabled, mapReadyTick]);

  useEffect(() => {
    if (!airportLayerEnabled || !mapReadyTick || airportIndexLoadedRef.current) return;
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
  }, [airportLayerEnabled, mapReadyTick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    airportLayerRef.current?.remove();
    airportLayerRef.current = null;
    if (!airportLayerEnabled || airportPoints.length === 0) return;

    const group = L.layerGroup();
    const visibleAirports = pickVisibleAirportPoints(airportPoints, map, L, map.getZoom());
    for (const airport of visibleAirports) {
      const marker = L.marker([airport.latitude, airport.longitude], {
        pane: 'home-airport-overlay',
        icon: createAirportChartIcon(L, airport),
        keyboard: false,
        title: airport.icao,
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
          .setLatLng([airport.latitude, airport.longitude])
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
  }, [airportLayerEnabled, airportPoints, airportViewportTick, mapReadyTick, mapZoom, onAirportPick]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    routeLayerRef.current?.remove();
    routeLayerRef.current = null;
    if (!departureAirport || !arrivalAirport) return;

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
        arrivalAirport.latitude != null && arrivalAirport.longitude != null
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
  }, [arrivalAirport, departureAirport, mapReadyTick, resolvedRoute, routePointInfoEnabled]);

  useEffect(() => {
    if (!windRequested) {
      windInitRetryCountRef.current = 0;
      disposeWindLayer();
      return;
    }
    const map = mapRef.current;
    const container = mapTilerContainerRef.current;
    if (!map || !container) return;
    let cancelled = false;
    let loadHandler: (() => void) | null = null;
    const failWindLayer = (error: unknown) => {
      if (cancelled) return;
      console.warn('[home-v2] wind layer failed', error);
      disposeWindLayer();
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
          mapTilerRef.current = { map: mtMap, windLayer: null };
        }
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
            if (cancelled || !mapTilerRef.current || mapTilerRef.current.windLayer) return;
            const windLayer = new maptilerweather.WindLayer({
              opacity: windOpacity / 100,
              color: [201, 230, 255, 204],
              fastColor: [126, 245, 255, 235],
              density: 1.8,
              size: 1.35,
              speed: 0.0012,
              fadeFactor: 0.08,
            });
            mapTilerRef.current.map.addLayer(windLayer);
            mapTilerRef.current.windLayer = windLayer;
            finalizeWindLayer();
          } catch (error) {
            failWindLayer(error);
          }
        };
        if (!mapTilerRef.current.windLayer) {
          if (!mapTilerRef.current.map.loaded()) {
            loadHandler = attachWindLayer;
            mapTilerRef.current.map.once('load', loadHandler);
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
  }, [disposeWindLayer, mapReadyTick, setWindRequested, syncMapTilerToLeaflet, windInitRetryTick, windOpacity, windRequested]);

  useEffect(() => {
    const map = mapRef.current;
    const mapTiler = mapTilerRef.current;
    if (!windRequested || !map || !mapTiler) return;
    let rafId: number | null = null;
    const syncView = () => {
      if (rafId != null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncMapTilerToLeaflet(mapTiler);
      });
    };
    map.on('move', syncView);
    map.on('zoom', syncView);
    map.on('moveend', syncView);
    map.on('zoomend', syncView);
    syncView();
    return () => {
      if (rafId != null) window.cancelAnimationFrame(rafId);
      map.off('move', syncView);
      map.off('zoom', syncView);
      map.off('moveend', syncView);
      map.off('zoomend', syncView);
    };
  }, [mapReadyTick, syncMapTilerToLeaflet, windLayerReadyTick, windRequested]);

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
    const latestHeading = toNumber(latest.heading, 0);
    for (const longitudeOffset of [-360, 0, 360]) {
      const marker = L.marker([latest.latitude, latest.longitude + longitudeOffset], {
        pane: 'home-route-overlay',
        icon: createLiveAircraftIcon(L, latestHeading),
        interactive: false,
        keyboard: false,
        zIndexOffset: 900,
      }).addTo(group);
      marker.bindTooltip(`ACARS · ${formatHeading(latestHeading)}`, {
        className: 'airport-chart-tooltip',
        direction: 'top',
        offset: [0, -12],
        opacity: 1,
      });
    }
  }, [acarsActive, liveAircraft, mapReadyTick, trackPoints]);

  return (
    <div className={cn('relative mt-4 min-h-0 flex-1 overflow-hidden rounded-[6px] border border-[#2A2B2B] bg-[#0A0A0A]', className)}>
      <div
        ref={mapTilerContainerRef}
        className={cn(
          'maptiler-wind-overlay pointer-events-none absolute inset-0 z-[320] transition-opacity duration-150 ease-out',
          windLayerVisible ? 'opacity-100' : 'opacity-0'
        )}
      />
      <div ref={containerRef} className="absolute inset-0 z-[260] h-full w-full" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_48%_42%,rgba(255,99,99,0.09),transparent_34%)]" />
      <HomeMapControls
        weatherEnabled={weatherEnabled}
        windRequested={windRequested}
        windOpacity={windOpacity}
        airportLayerEnabled={airportLayerEnabled}
        routePointInfoEnabled={routePointInfoEnabled}
        labelsEnabled={labelsEnabled}
        simconnectStatus={simconnectStatus}
        onToggleWeather={() => setWeatherEnabled(!weatherEnabled)}
        onToggleWind={handleWindToggle}
        onWindOpacityChange={setWindOpacity}
        onToggleAirportLayer={() => setAirportLayerEnabled(!airportLayerEnabled)}
        onToggleRoutePointInfo={() => setRoutePointInfoEnabled(!routePointInfoEnabled)}
        onToggleLabels={() => setLabelsEnabled(!labelsEnabled)}
      />
    </div>
  );
}
