import { useEffect, useRef } from 'react';
import { endLiveAcarsFlight, updateLiveAcarsPosition } from '@/features/acars/api/live';
import type { LiveAcarsPositionPayload } from '@/features/acars/types/live';
import { dispatchScopeFor } from '@/features/dispatch/lib/currentDispatch';
import type { DispatchedFlight } from '@/stores/dispatch';
import type { AircraftData } from '@/types/aircraft';
import type { FlightData } from '@/stores/flight';

const REPORT_INTERVAL_MS = 5000;
const MAX_SAMPLE_AGE_MS = 30_000;
const ERROR_LOG_THROTTLE_MS = 30_000;

type ReporterParams = {
  token: string | null;
  enabled: boolean;
  flightData: FlightData | null;
  aircraftData: AircraftData | null;
  dispatch: DispatchedFlight | null;
};

type ActiveLiveFlight = {
  token: string;
  clientFlightId: string;
};

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonEmptyText(value: string | null | undefined) {
  const text = value?.trim();
  return text ? text : null;
}

function normalizedAircraftText(value: string | null | undefined) {
  const text = nonEmptyText(value)?.toUpperCase();
  if (!text || text === 'TBD' || text === 'UNK' || text === '--') return null;
  return text;
}

function latestPositionReport(flightData: FlightData | null) {
  const reports = flightData?.position_reports ?? [];
  for (let index = reports.length - 1; index >= 0; index -= 1) {
    const report = reports[index];
    if (Number.isFinite(report.latitude) && Number.isFinite(report.longitude)) return report;
  }
  return null;
}

function aircraftSampleTime(aircraftData: AircraftData | null) {
  const timestamp = aircraftData?.timestamp;
  return typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
}

function isoFromAircraftSample(aircraftData: AircraftData | null) {
  const timestamp = aircraftSampleTime(aircraftData);
  if (!timestamp) return null;
  const date = new Date(timestamp);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function buildPayload(params: ReporterParams): LiveAcarsPositionPayload | null {
  const { token, enabled, flightData, aircraftData, dispatch } = params;
  if (!token || !enabled || !flightData?.id) return null;

  const aircraftLat = finiteNumber(aircraftData?.latitude);
  const aircraftLon = finiteNumber(aircraftData?.longitude);
  const aircraftTimestamp = aircraftSampleTime(aircraftData);
  const aircraftFresh = aircraftTimestamp != null && Date.now() - aircraftTimestamp <= MAX_SAMPLE_AGE_MS;
  const report = latestPositionReport(flightData);
  const useAircraft = aircraftFresh && aircraftLat != null && aircraftLon != null;

  const latitude = useAircraft ? aircraftLat : finiteNumber(report?.latitude);
  const longitude = useAircraft ? aircraftLon : finiteNumber(report?.longitude);
  if (latitude == null || longitude == null) return null;

  const selectedFlight = dispatch?.selectedFlight;
  const aircraftType =
    normalizedAircraftText(dispatch?.selectedAircraftType) ??
    normalizedAircraftText(flightData.environment?.aircraft_type) ??
    normalizedAircraftText(flightData.aircraft_icao);

  return {
    client_flight_id: flightData.id,
    dispatch_id: dispatch?.dispatchId ?? null,
    dispatch_scope: dispatch ? dispatchScopeFor(dispatch) : 'OFFLINE',
    callsign: nonEmptyText(selectedFlight?.callsign) ?? nonEmptyText(selectedFlight?.flightNumber) ?? nonEmptyText(flightData.flight_number),
    flight_number: nonEmptyText(selectedFlight?.flightNumber) ?? nonEmptyText(selectedFlight?.callsign) ?? nonEmptyText(flightData.flight_number),
    departure_icao: nonEmptyText(dispatch?.departureIcao) ?? nonEmptyText(flightData.departure_icao),
    arrival_icao: nonEmptyText(dispatch?.arrivalIcao) ?? nonEmptyText(flightData.arrival_icao),
    aircraft_type: aircraftType,
    aircraft_registration: normalizedAircraftText(dispatch?.selectedRegistration),
    sampled_at: (useAircraft ? isoFromAircraftSample(aircraftData) : report?.timestamp) ?? new Date().toISOString(),
    phase: nonEmptyText(flightData.phase) ?? (useAircraft ? null : nonEmptyText(report?.phase)),
    latitude,
    longitude,
    altitude_ft: useAircraft ? finiteNumber(aircraftData?.altitude) : finiteNumber(report?.altitude),
    ground_speed_kts: useAircraft ? finiteNumber(aircraftData?.ground_speed) : finiteNumber(report?.ground_speed),
    indicated_airspeed_kts: useAircraft ? finiteNumber(aircraftData?.indicated_airspeed) : finiteNumber(report?.indicated_airspeed),
    heading_deg: useAircraft ? finiteNumber(aircraftData?.heading) : finiteNumber(report?.heading),
    vertical_speed_fpm: useAircraft ? finiteNumber(aircraftData?.vertical_speed) : finiteNumber(report?.vertical_speed),
    fuel_on_board_lbs: useAircraft ? finiteNumber(aircraftData?.fuel_on_board) : finiteNumber(report?.fuel_on_board),
    on_ground: useAircraft ? aircraftData?.on_ground ?? null : report?.on_ground ?? null,
  };
}

function endActiveFlight(flight: ActiveLiveFlight | null) {
  if (!flight) return;
  void endLiveAcarsFlight(flight.token, flight.clientFlightId).catch((error) => {
    console.warn('[acars.liveReporter] failed to end live ACARS flight', error);
  });
}

export function useLiveAcarsPositionReporter(params: ReporterParams) {
  const latestParamsRef = useRef(params);
  const activeLiveFlightRef = useRef<ActiveLiveFlight | null>(null);
  const uploadInFlightRef = useRef(false);
  const lastErrorLogAtRef = useRef(0);

  useEffect(() => {
    latestParamsRef.current = params;
  }, [params]);

  const currentToken = params.token?.trim() || null;
  const currentFlightId = params.enabled && currentToken && params.flightData?.id ? params.flightData.id : null;

  useEffect(() => {
    const active = activeLiveFlightRef.current;
    if (active && (!currentToken || !currentFlightId || active.clientFlightId !== currentFlightId || active.token !== currentToken)) {
      endActiveFlight(active);
      activeLiveFlightRef.current = null;
    }

    if (currentToken && currentFlightId) {
      activeLiveFlightRef.current = {
        token: currentToken,
        clientFlightId: currentFlightId,
      };
    }
  }, [currentFlightId, currentToken]);

  useEffect(() => {
    if (!currentToken || !currentFlightId) return undefined;

    let cancelled = false;
    const controller = new AbortController();

    const sendPosition = async () => {
      if (cancelled || uploadInFlightRef.current) return;
      const payload = buildPayload(latestParamsRef.current);
      if (!payload) return;

      uploadInFlightRef.current = true;
      try {
        await updateLiveAcarsPosition(currentToken, payload, controller.signal);
      } catch (error) {
        if (cancelled || (error instanceof Error && error.name === 'AbortError')) return;
        const now = Date.now();
        if (now - lastErrorLogAtRef.current > ERROR_LOG_THROTTLE_MS) {
          lastErrorLogAtRef.current = now;
          console.warn('[acars.liveReporter] failed to update live ACARS position', error);
        }
      } finally {
        uploadInFlightRef.current = false;
      }
    };

    void sendPosition();
    const timer = window.setInterval(() => {
      void sendPosition();
    }, REPORT_INTERVAL_MS);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [currentFlightId, currentToken]);

  useEffect(() => {
    return () => {
      endActiveFlight(activeLiveFlightRef.current);
      activeLiveFlightRef.current = null;
    };
  }, []);
}
