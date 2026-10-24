import type { DepartureRouteNetwork, SelectedAirport } from '@/features/dispatch/uiTypes';
import { routeCallsign } from '@/features/dispatch/lib/routeRecords';
import type { AirportMapPoint } from '@/features/maps/types';
import { resolvedRouteHasDrawablePath, navdataPointsToCoordinates } from '@/features/maps/lib/routeOverlay';
import {
  airportToRouteCoordinate,
  buildGreatCirclePoints,
  shiftCoordinates,
  unwrapRouteCoordinates,
} from '@/features/maps/lib/routeGeometry';
import { altitudeTrackDeckColor, type TrackDeckColor } from '@/features/maps/lib/trackStyle';
import type { NavdataResolvedRoute, NavdataRoutePoint, NavdataRouteSegment } from '@/features/navdata/types';

export type RoutePathDatum = {
  id: string;
  path: Array<[number, number]>;
  color: [number, number, number, number];
  width: number;
  dash?: boolean;
};

export type RoutePointDatum = {
  point: NavdataRoutePoint;
  segment?: NavdataRouteSegment;
  index: number;
  position: [number, number];
};

export type TrackPathDatum = {
  id: string;
  path: Array<[number, number]>;
  color: TrackDeckColor;
  glowColor: TrackDeckColor;
};

type RoutePathOptions = {
  departureAirport?: SelectedAirport | null;
  arrivalAirport?: SelectedAirport | null;
  departureRouteNetwork?: DepartureRouteNetwork | null;
  resolvedRoute?: NavdataResolvedRoute | null;
  airportByIcao: Map<string, AirportMapPoint>;
};

type TrackPointLike = {
  latitude: number;
  longitude: number;
  altitude?: number | null;
  altitude_ft?: number | null;
};

type TrackPathOptions = {
  altitudeField?: 'altitude' | 'altitude_ft';
  coreAlpha?: number;
  glowAlpha?: number;
  glowColor?: TrackDeckColor;
};

function deckColor(hex: string, alpha = 255): [number, number, number, number] {
  const value = hex.replace('#', '');
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
    alpha,
  ];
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

function routeNetworkPaths(
  departureAirport: SelectedAirport | null | undefined,
  departureRouteNetwork: DepartureRouteNetwork | null | undefined,
  airportByIcao: Map<string, AirportMapPoint>,
) {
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

export function buildRoutePathData({
  departureAirport,
  arrivalAirport,
  departureRouteNetwork,
  resolvedRoute,
  airportByIcao,
}: RoutePathOptions) {
  const paths: RoutePathDatum[] = [];
  paths.push(...routeNetworkPaths(departureAirport, departureRouteNetwork, airportByIcao));
  if (resolvedRouteHasDrawablePath(resolvedRoute)) {
    paths.push(...resolvedRoutePaths(resolvedRoute));
  } else {
    paths.push(...directRoutePaths(departureAirport, arrivalAirport));
  }
  return paths;
}

export function buildTrackPathData(points: TrackPointLike[], options: TrackPathOptions = {}): TrackPathDatum[] {
  const valid = points.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
  if (valid.length < 2) return [];

  const altitudeFor = (point: TrackPointLike) => {
    const value = options.altitudeField ? point[options.altitudeField] : point.altitude ?? point.altitude_ft;
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  const altitudes = valid.map(altitudeFor);
  const minAltitude = Math.min(...altitudes);
  const maxAltitude = Math.max(...altitudes);
  const unwrapped = unwrapRouteCoordinates(valid.map((point) => [point.latitude, point.longitude] as [number, number]));
  const segments: TrackPathDatum[] = [];
  const coreAlpha = options.coreAlpha ?? 232;
  const glowAlpha = options.glowAlpha ?? 26;

  [-360, 0, 360].forEach((longitudeOffset) => {
    for (let index = 1; index < valid.length; index += 1) {
      const previous = valid[index - 1];
      const current = valid[index];
      const previousPoint = unwrapped[index - 1];
      const currentPoint = unwrapped[index];
      const segmentAltitude = (altitudeFor(previous) + altitudeFor(current)) / 2;
      const color = altitudeTrackDeckColor(segmentAltitude, minAltitude, maxAltitude, coreAlpha);
      segments.push({
        id: `track-${longitudeOffset}-${index}`,
        path: latLonPathToDeckPath([
          [previousPoint[0], previousPoint[1] + longitudeOffset],
          [currentPoint[0], currentPoint[1] + longitudeOffset],
        ]),
        color,
        glowColor: options.glowColor ?? altitudeTrackDeckColor(segmentAltitude, minAltitude, maxAltitude, glowAlpha),
      });
    }
  });

  return segments;
}

export function buildRoutePointData(route: NavdataResolvedRoute | null | undefined): RoutePointDatum[] {
  if (!route?.ok) return [];
  const data: RoutePointDatum[] = [];
  if (route.segments.length > 0) {
    route.segments.forEach((segment) => {
      segment.points.forEach((point, index) => {
        if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) {
          data.push({ point, segment, index, position: deckPosition(point.lat, point.lon) });
        }
      });
    });
    return data;
  }
  route.points.forEach((point, index) => {
    if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) {
      data.push({ point, index, position: deckPosition(point.lat, point.lon) });
    }
  });
  return data;
}
