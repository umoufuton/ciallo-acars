import { useMemo, useRef } from 'react';
import { createJourneyEteState, estimateJourneyRemainingSeconds } from '@/lib/journey-ete';
import { formatFlightLevel, formatHeading, formatVerticalSpeed, parseDurationTextToSeconds } from '@/features/acars/lib/duration';
import { distanceNmBetweenAirports, haversineDistanceNm, projectPointOntoRoutePolyline, routeCoordinateDistanceNm, unwrapRouteCoordinates } from '@/features/maps/lib/routeGeometry';
import { navdataPointsToCoordinates } from '@/features/maps/lib/routeOverlay';
import type { SelectedAirport } from '@/features/dispatch/uiTypes';
import type { DispatchedFlight } from '@/stores/dispatch';
import type { FlightData } from '@/stores/flight';
import type { AircraftData } from '@/types/aircraft';
import type { NavdataResolvedRoute } from '@/features/navdata/types';

export function formatDurationFromSeconds(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function useHomeJourneyProgress(params: {
  dispatch: DispatchedFlight | null;
  departureAirport: SelectedAirport | null;
  arrivalAirport: SelectedAirport | null;
  resolvedRoute: NavdataResolvedRoute | null;
  flightData: FlightData | null;
  aircraftData: AircraftData | null;
  acarsPhase: string;
  isTracking: boolean;
}) {
  const { dispatch, departureAirport, arrivalAirport, resolvedRoute, flightData, aircraftData, acarsPhase, isTracking } = params;
  const journeyEteStateRef = useRef(createJourneyEteState());

  const journeyProgress = useMemo(() => {
    const routeCoordinates = buildJourneyRouteCoordinates(resolvedRoute, departureAirport, arrivalAirport);
    const routeProjection = routeCoordinates.length >= 2 && aircraftData && Number.isFinite(aircraftData.latitude) && Number.isFinite(aircraftData.longitude)
      ? projectPointOntoRoutePolyline({ lat: aircraftData.latitude, lon: aircraftData.longitude }, routeCoordinates)
      : null;
    const routeDistance = routeProjection?.totalDistanceNm ?? routePolylineDistance(routeCoordinates);
    const totalDistance =
      routeDistance && routeDistance > 0
        ? routeDistance
        :
      typeof dispatch?.distanceNm === 'number' && dispatch.distanceNm > 0
        ? dispatch.distanceNm
        : departureAirport && arrivalAirport
          ? distanceNmBetweenAirports(departureAirport, arrivalAirport)
          : typeof flightData?.distance === 'number' && flightData.distance > 0
            ? flightData.distance
            : null;
    const latestPoint = flightData?.position_reports?.length
      ? flightData.position_reports[flightData.position_reports.length - 1]
      : null;
    const currentPosition =
      aircraftData && Number.isFinite(aircraftData.latitude) && Number.isFinite(aircraftData.longitude)
        ? { lat: aircraftData.latitude, lon: aircraftData.longitude }
        : latestPoint && Number.isFinite(latestPoint.latitude) && Number.isFinite(latestPoint.longitude)
          ? { lat: latestPoint.latitude, lon: latestPoint.longitude }
          : null;
    const arrivalPosition =
      arrivalAirport?.latitude != null &&
      arrivalAirport.longitude != null &&
      Number.isFinite(arrivalAirport.latitude) &&
      Number.isFinite(arrivalAirport.longitude)
        ? { lat: arrivalAirport.latitude, lon: arrivalAirport.longitude }
        : dispatch?.localArrivalAirport?.latitude != null &&
            dispatch.localArrivalAirport.longitude != null &&
            Number.isFinite(dispatch.localArrivalAirport.latitude) &&
            Number.isFinite(dispatch.localArrivalAirport.longitude)
          ? { lat: dispatch.localArrivalAirport.latitude, lon: dispatch.localArrivalAirport.longitude }
          : null;
    const flownDistance = Math.max(0, flightData?.distance ?? 0);
    const realtimeRemainingDistanceNm = routeProjection
      ? routeProjection.remainingDistanceNm
      : totalDistance && currentPosition && arrivalPosition
        ? Math.min(totalDistance, haversineDistanceNm(currentPosition, arrivalPosition))
        : null;
    const remainingDistanceNm =
      realtimeRemainingDistanceNm ??
      (totalDistance == null ? null : Math.max(0, totalDistance - flownDistance));
    const normalizedPhase = acarsPhase.trim().toUpperCase();
    const isPreflightPhase = normalizedPhase === 'PREFLIGHT' || normalizedPhase === 'STANDBY';
    const progressValue = isPreflightPhase
      ? 0
      :
      totalDistance && remainingDistanceNm != null
        ? Math.min(1, Math.max(0, 1 - remainingDistanceNm / totalDistance))
        : 0;
    const scheduledSeconds = parseDurationTextToSeconds(dispatch?.estimatedTime);
    const latestPointTimeMs =
      typeof latestPoint?.timestamp === 'string'
        ? new Date(latestPoint.timestamp).getTime()
        : null;
    const timestampMs =
      typeof aircraftData?.timestamp === 'number' && Number.isFinite(aircraftData.timestamp)
        ? aircraftData.timestamp
        : latestPointTimeMs != null && Number.isFinite(latestPointTimeMs)
          ? latestPointTimeMs
          : Date.now();
    const routeKey = `${dispatch?.departureIcao ?? departureAirport?.icao ?? flightData?.departure_icao ?? '----'}-${dispatch?.arrivalIcao ?? arrivalAirport?.icao ?? flightData?.arrival_icao ?? '----'}-${Math.round(totalDistance ?? 0)}-${routeCoordinates.length}`;
    const remainingSeconds = estimateJourneyRemainingSeconds(
      {
        phase: acarsPhase,
        routeKey,
        totalDistanceNm: totalDistance,
        remainingDistanceNm,
        scheduledSeconds,
        timestampMs,
      },
      journeyEteStateRef.current,
    );
    return {
      progress: progressValue,
      remainingDistanceNm,
      remainingSeconds,
    };
  }, [
    aircraftData,
    arrivalAirport,
    departureAirport,
    dispatch?.distanceNm,
    dispatch?.estimatedTime,
    dispatch?.arrivalIcao,
    dispatch?.departureIcao,
    dispatch?.localArrivalAirport,
    resolvedRoute,
    flightData?.arrival_icao,
    flightData?.distance,
    flightData?.departure_icao,
    flightData?.position_reports,
    acarsPhase,
  ]);

  const routeProgress = Math.round(Math.min(1, Math.max(0, journeyProgress.progress)) * 100);
  const latestPositionReport = flightData?.position_reports?.length
    ? flightData.position_reports[flightData.position_reports.length - 1]
    : null;
  const journeyTelemetry = useMemo(() => {
    const fallbackPoint = isTracking ? null : latestPositionReport;
    const altitude = aircraftData?.altitude ?? fallbackPoint?.altitude;
    const groundSpeed = aircraftData?.ground_speed ?? fallbackPoint?.ground_speed;
    const heading = aircraftData?.heading ?? fallbackPoint?.heading;
    const verticalSpeed = aircraftData?.vertical_speed ?? fallbackPoint?.vertical_speed;

    return {
      flightLevel: formatFlightLevel(altitude),
      groundSpeed: groundSpeed == null || !Number.isFinite(groundSpeed) ? '--- kt' : `${Math.max(0, Math.round(groundSpeed)).toLocaleString('en-US')} kt`,
      heading: formatHeading(heading),
      verticalSpeed: formatVerticalSpeed(verticalSpeed),
    };
  }, [
    aircraftData?.altitude,
    aircraftData?.ground_speed,
    aircraftData?.heading,
    aircraftData?.vertical_speed,
    isTracking,
    latestPositionReport?.altitude,
    latestPositionReport?.ground_speed,
    latestPositionReport?.heading,
    latestPositionReport?.vertical_speed,
  ]);

  return {
    journeyProgress,
    journeyTelemetry,
    routeProgress,
    markerLeft: `${routeProgress}%`,
    activeDistance: dispatch?.distanceNm ? `${Math.round(dispatch.distanceNm).toLocaleString('en-US')} nm` : '-- nm',
  };
}

function routePolylineDistance(points: Array<[number, number]>) {
  const route = unwrapRouteCoordinates(points);
  let distance = 0;
  for (let index = 1; index < route.length; index += 1) {
    distance += routeCoordinateDistanceNm(route[index - 1], route[index]);
  }
  return distance;
}

function selectedAirportCoordinate(airport: SelectedAirport | null | undefined) {
  if (airport?.latitude == null || airport.longitude == null) return null;
  if (!Number.isFinite(airport.latitude) || !Number.isFinite(airport.longitude)) return null;
  return [airport.latitude, airport.longitude] as [number, number];
}

function buildJourneyRouteCoordinates(
  resolvedRoute: NavdataResolvedRoute | null,
  departureAirport: SelectedAirport | null,
  arrivalAirport: SelectedAirport | null
) {
  const routePoints = resolvedRoute?.ok ? navdataPointsToCoordinates(resolvedRoute.points) : [];
  const coordinates = routePoints.length >= 2 ? [...routePoints] : [];
  const departure = selectedAirportCoordinate(departureAirport);
  const arrival = selectedAirportCoordinate(arrivalAirport);

  if (coordinates.length > 0) {
    if (departure) coordinates.unshift(departure);
    if (arrival) coordinates.push(arrival);
    return unwrapRouteCoordinates(coordinates);
  }

  return departure && arrival ? unwrapRouteCoordinates([departure, arrival]) : [];
}
