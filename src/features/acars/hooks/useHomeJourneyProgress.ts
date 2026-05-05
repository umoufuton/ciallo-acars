import { useMemo, useRef } from 'react';
import { createJourneyEteState, estimateJourneyRemainingSeconds } from '@/lib/journey-ete';
import { formatFlightLevel, formatHeading, formatVerticalSpeed, parseDurationTextToSeconds } from '@/features/acars/lib/duration';
import { distanceNmBetweenAirports, haversineDistanceNm } from '@/features/maps/lib/routeGeometry';
import type { SelectedAirport } from '@/features/dispatch/uiTypes';
import type { DispatchedFlight } from '@/stores/dispatch';
import type { FlightData } from '@/stores/flight';
import type { AircraftData } from '@/types/aircraft';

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
  flightData: FlightData | null;
  aircraftData: AircraftData | null;
  acarsPhase: string;
  isTracking: boolean;
}) {
  const { dispatch, departureAirport, arrivalAirport, flightData, aircraftData, acarsPhase, isTracking } = params;
  const journeyEteStateRef = useRef(createJourneyEteState());

  const journeyProgress = useMemo(() => {
    const totalDistance =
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
    const realtimeRemainingDistanceNm =
      totalDistance && currentPosition && arrivalPosition
        ? Math.min(totalDistance, haversineDistanceNm(currentPosition, arrivalPosition))
        : null;
    const remainingDistanceNm =
      realtimeRemainingDistanceNm ??
      (totalDistance == null ? null : Math.max(0, totalDistance - flownDistance));
    const progressValue =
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
    const routeKey = `${dispatch?.departureIcao ?? departureAirport?.icao ?? flightData?.departure_icao ?? '----'}-${dispatch?.arrivalIcao ?? arrivalAirport?.icao ?? flightData?.arrival_icao ?? '----'}-${Math.round(totalDistance ?? 0)}`;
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
    markerLeft: `${3 + routeProgress * 0.94}%`,
    activeDistance: dispatch?.distanceNm ? `${Math.round(dispatch.distanceNm).toLocaleString('en-US')} nm` : '-- nm',
  };
}
