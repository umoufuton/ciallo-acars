import type { NavdataResolvedRoute, NavdataRoutePoint } from '@/features/navdata/types';
import { unwrapRouteCoordinates } from '@/features/maps/lib/routeGeometry';

export function navdataPointsToCoordinates(points: NavdataRoutePoint[]) {
  return unwrapRouteCoordinates(
    points
      .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon))
      .map((point) => [point.lat, point.lon] as [number, number])
  );
}

export function resolvedRouteHasDrawablePath(route: NavdataResolvedRoute | null | undefined) {
  if (!route?.ok) return false;
  if (route.segments.some((segment) => navdataPointsToCoordinates(segment.points).length > 1)) return true;
  return navdataPointsToCoordinates(route.points).length > 1;
}
