export type LatLon = {
  lat: number;
  lon: number;
};

export type NullableCoordinate = {
  latitude?: number | null;
  longitude?: number | null;
};

const EARTH_RADIUS_NM = 3440.065;
const EARTH_RADIUS_KM = 6371;

export function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

export function toDegrees(value: number) {
  return (value * 180) / Math.PI;
}

export function distanceNmBetweenAirports(departure: NullableCoordinate, arrival: NullableCoordinate) {
  const depLat = departure.latitude;
  const depLon = departure.longitude;
  const arrLat = arrival.latitude;
  const arrLon = arrival.longitude;
  if (depLat == null || depLon == null || arrLat == null || arrLon == null) return 0;
  if (![depLat, depLon, arrLat, arrLon].every(Number.isFinite)) return 0;
  return Math.round(haversineDistanceNm({ lat: depLat, lon: depLon }, { lat: arrLat, lon: arrLon }));
}

export function haversineDistanceNm(a: LatLon, b: LatLon) {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const haversine =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(haversine)));
}

export function distanceKmBetween(lat1: number, lon1: number, lat2: number, lon2: number) {
  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);
  const deltaPhi = toRadians(lat2 - lat1);
  const deltaLambda = toRadians(lon2 - lon1);
  const haversine =
    Math.sin(deltaPhi / 2) ** 2 +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function buildGreatCirclePoints(departure: NullableCoordinate, arrival: NullableCoordinate, segments = 96) {
  const depLat = departure.latitude;
  const depLon = departure.longitude;
  const arrLat = arrival.latitude;
  const arrLon = arrival.longitude;
  if (depLat == null || depLon == null || arrLat == null || arrLon == null) return [];
  if (![depLat, depLon, arrLat, arrLon].every(Number.isFinite)) return [];

  const phi1 = toRadians(depLat);
  const lambda1 = toRadians(depLon);
  const phi2 = toRadians(arrLat);
  const lambda2 = toRadians(arrLon);
  const delta =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((phi2 - phi1) / 2) ** 2 +
          Math.cos(phi1) * Math.cos(phi2) * Math.sin((lambda2 - lambda1) / 2) ** 2
      )
    );

  if (!Number.isFinite(delta) || delta < 0.000001) return [[depLat, depLon] as [number, number]];

  const points: Array<[number, number]> = [];
  const sinDelta = Math.sin(delta);
  let previousLon: number | null = null;
  for (let index = 0; index <= segments; index += 1) {
    const fraction = index / segments;
    const a = Math.sin((1 - fraction) * delta) / sinDelta;
    const b = Math.sin(fraction * delta) / sinDelta;
    const x = a * Math.cos(phi1) * Math.cos(lambda1) + b * Math.cos(phi2) * Math.cos(lambda2);
    const y = a * Math.cos(phi1) * Math.sin(lambda1) + b * Math.cos(phi2) * Math.sin(lambda2);
    const z = a * Math.sin(phi1) + b * Math.sin(phi2);
    const lat = toDegrees(Math.atan2(z, Math.sqrt(x * x + y * y)));
    let lon = ((toDegrees(Math.atan2(y, x)) + 540) % 360) - 180;
    if (previousLon != null) {
      while (lon - previousLon > 180) lon -= 360;
      while (lon - previousLon < -180) lon += 360;
    }
    points.push([lat, lon]);
    previousLon = lon;
  }
  return points;
}

export function shiftCoordinates(points: Array<[number, number]>, longitudeOffset: number) {
  return points.map(([lat, lon]) => [lat, lon + longitudeOffset] as [number, number]);
}

export function unwrapRouteCoordinates(points: Array<[number, number]>) {
  const unwrapped: Array<[number, number]> = [];
  let previousLon: number | null = null;
  for (const [lat, sourceLon] of points) {
    let lon = sourceLon;
    if (previousLon != null) {
      while (lon - previousLon > 180) lon -= 360;
      while (lon - previousLon < -180) lon += 360;
    }
    unwrapped.push([lat, lon]);
    previousLon = lon;
  }
  return unwrapped;
}

export function airportToRouteCoordinate(airport: NullableCoordinate | null | undefined) {
  const lat = airport?.latitude;
  const lon = airport?.longitude;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return [lat, lon] as [number, number];
}

export function routeCoordinateDistanceNm(a: [number, number], b: [number, number]) {
  return haversineDistanceNm({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });
}
