import { computeAirborneSeconds, computeBlockSeconds, eventTime, isActiveEvent, landingRateFromEvent } from '@/features/acars/lib/events';
import { haversineDistanceNm } from '@/features/maps/lib/routeGeometry';
import type { DispatchedFlight } from '@/stores/dispatch';
import type { FlightData, FlightEvent, PositionReport } from '@/stores/flight';
import type { PublicPilot } from '@/types/auth';

const MAX_UPLOAD_TRACK_FALLBACK_POINTS = 280;
const MAX_UPLOAD_LANDING_TELEMETRY_SAMPLES = 220;

export function buildVamsysPirepPayload(params: {
  flightData: FlightData;
  events: FlightEvent[];
  pilot: PublicPilot | null;
  dispatch: DispatchedFlight | null;
}) {
  const { flightData, events, pilot, dispatch } = params;
  const sourceEvents = (flightData.events ?? events ?? []).filter(isActiveEvent);
  const positionReports = flightData.position_reports ?? [];
  const uploadEvents = buildUploadEvents(sourceEvents);
  const callsign = dispatch?.selectedFlight.callsign || flightData.flight_number || null;
  const flightNumber = flightData.flight_number || dispatch?.selectedFlight.flightNumber || null;
  const departureIcao = (flightData.departure_icao || dispatch?.departureIcao || '').toUpperCase() || null;
  const plannedArrivalIcao = (flightData.arrival_icao || dispatch?.arrivalIcao || '').toUpperCase() || null;
  const diversion = findDiversionInfo(sourceEvents);
  const arrivalIcao = diversion?.actualArrivalIcao || plannedArrivalIcao;
  const selectedRegistration = dispatch?.selectedRegistration || null;
  const aircraftType = dispatch?.selectedAircraftType || flightData.environment.aircraft_type || flightData.aircraft_icao || null;
  const plannedRoute = dispatch?.route?.trim() || null;
  const airborneSeconds = computeAirborneSeconds(sourceEvents);
  const blockSeconds = computeBlockSeconds(sourceEvents);
  const primaryLandingRate = pickPrimaryLandingRate(sourceEvents, flightData.landing_vs);
  const takeoffTimestamp = firstEventTimestamp(sourceEvents, 'LIFTOFF') ?? flightData.actual_off;
  const nowIso = new Date().toISOString();
  const flightScope = dispatch ? dispatchScopeFor(dispatch) : 'OFFLINE';
  const flightDistance = resolvePirepFlightDistance(flightData, dispatch);

  return {
    id: null,
    source_system: 'client',
    flight_scope: flightScope,
    client_flight_id: flightData.id,
    airline_id: flightScope === 'AIRLINE' ? dispatch?.airlineId ?? pilot?.airline_id ?? null : pilot?.airline_id ?? null,
    airline_membership_id: flightScope === 'AIRLINE' ? dispatch?.airlineMembershipId ?? null : null,
    pilot_id: pilot?.source_pilot_id ?? pilot?.id ?? null,
    user_id: pilot?.user_id ?? null,
    username: pilot?.username ?? null,
    booking_id: dispatch?.dispatchId ?? null,
    route_id: dispatch?.routeId ?? null,
    departure_airport_id: null,
    arrival_airport_id: null,
    aircraft_id: dispatch?.aircraftId ?? null,
    fleet_id: dispatch?.fleetId ?? null,
    livery_id: null,
    callsign,
    flight_number: flightNumber,
    status: 'accepted',
    type: dispatch ? 'scheduled' : 'manual',
    need_reply: false,
    route: plannedRoute,
    pilot_route: plannedRoute,
    landing_rate: primaryLandingRate,
    landing_g: flightData.landing_g ?? null,
    flight_distance: flightDistance,
    flight_distance_nm: flightDistance,
    flight_length: airborneSeconds,
    block_length: blockSeconds,
    credited_time: blockSeconds,
    fuel_used: Number.isFinite(flightData.fuel_used) ? Math.round(flightData.fuel_used) : null,
    points: 0,
    bonus_sum: 0,
    booking_type: dispatch ? 'scheduled' : 'manual',
    network: dispatch?.network ?? 'Offline',
    internal_note: null,
    simulator_version: flightData.environment.simulator_version || flightData.environment.simulator || null,
    acars_version: 'CialloACARS',
    departure_icao: departureIcao,
    arrival_icao: arrivalIcao,
    planned_arrival_icao: diversion ? plannedArrivalIcao : null,
    actual_arrival_icao: diversion?.actualArrivalIcao ?? null,
    diverted: Boolean(diversion),
    diversion_distance_from_planned_nm: diversion?.distanceFromPlannedNm ?? null,
    diversion_distance_to_actual_nm: diversion?.distanceToActualNm ?? null,
    departure_airport: departureIcao ? { icao: departureIcao } : null,
    arrival_airport: arrivalIcao ? { icao: arrivalIcao } : null,
    aircraft_type: aircraftType,
    registration: selectedRegistration,
    aircraft: {
      registration: selectedRegistration,
      icao: aircraftType,
      name: flightData.environment.aircraft_title || null,
    },
    off_blocks_time: formatVamsysTimestamp(flightData.actual_off),
    departure_time: formatVamsysTimestamp(takeoffTimestamp),
    landing_time: formatVamsysTimestamp(flightData.actual_on),
    on_blocks_time: formatVamsysTimestamp(flightData.actual_in),
    created_at: formatVamsysTimestamp(flightData.actual_in || flightData.actual_on || nowIso),
    updated_at: formatVamsysTimestamp(nowIso),
    track_source: 'live_acars',
    track_ref: flightData.id,
    position_report_count: positionReports.length,
    track_first_report_at: positionReports[0]?.timestamp ?? null,
    track_last_report_at: positionReports[positionReports.length - 1]?.timestamp ?? null,
    track_points_schema: 'ciallo-track-compact-v1',
    track_points: buildUploadTrackPoints(positionReports),
    events: uploadEvents,
    log: uploadEvents.map((event) => ({
      kind: event.kind,
      description: event.description,
      timestamp: event.timestamp,
      payload: event.payload,
    })),
    pirep_data: buildVamsysPirepDataFromEvents(flightData, sourceEvents, selectedRegistration),
    dispatch_id: dispatch?.dispatchId ?? null,
  };
}

type DiversionInfo = {
  actualArrivalIcao: string | null;
  distanceFromPlannedNm: number | null;
  distanceToActualNm: number | null;
};

function findDiversionInfo(events: FlightEvent[]): DiversionInfo | null {
  const diverted = [...events].reverse().find((event) => String(event.kind ?? '').toUpperCase() === 'DIVERTED');
  if (!diverted) return null;

  const payload = diverted.payload ?? {};
  return {
    actualArrivalIcao: normalizeIcaoPayload(payload.actual_arrival_icao),
    distanceFromPlannedNm: finitePayloadNumber(payload.distance_from_planned_nm),
    distanceToActualNm: finitePayloadNumber(payload.distance_to_actual_nm),
  };
}

function normalizeIcaoPayload(value: unknown) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  return /^[A-Z0-9]{4}$/.test(normalized) ? normalized : null;
}

function finitePayloadNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function firstEventTimestamp(events: FlightEvent[], kind: string) {
  const normalizedKind = kind.toUpperCase();
  let selected: { timestamp: string; ms: number } | null = null;

  for (const event of events) {
    if (String(event.kind ?? '').toUpperCase() !== normalizedKind) continue;
    const ms = eventTime(event.timestamp);
    if (ms == null) continue;
    if (!selected || ms < selected.ms) selected = { timestamp: event.timestamp, ms };
  }

  return selected?.timestamp ?? null;
}

function buildUploadEvents(events: FlightEvent[]) {
  const landingTelemetry = selectLandingTelemetry(events);
  const landingTelemetryTargetIndex = findLandingTelemetryTargetIndex(events);

  return events.map((event, index) => {
    const payload = { ...(event.payload ?? {}) };
    delete payload.landing_telemetry;
    delete payload.landingTelemetry;

    if (landingTelemetry && index === landingTelemetryTargetIndex) {
      payload.landing_telemetry = landingTelemetry;
    }

    return {
      kind: event.kind,
      description: event.description,
      timestamp: event.timestamp,
      payload,
    };
  });
}

function buildUploadTrackPoints(reports: PositionReport[]) {
  return decimateSamples(reports, MAX_UPLOAD_TRACK_FALLBACK_POINTS).map((report) => ({
    t: report.timestamp,
    p: report.phase,
    lat: roundNumber(report.latitude, 5),
    lon: roundNumber(report.longitude, 5),
    alt: roundNumber(report.altitude, 0),
    ias: roundNumber(report.indicated_airspeed, 0),
    gs: roundNumber(report.ground_speed, 0),
    vs: roundNumber(report.vertical_speed, 0),
    hdg: roundNumber(report.heading, 0),
    fob: roundNumber(report.fuel_on_board, 0),
    og: report.on_ground ? 1 : 0,
  }));
}

function selectLandingTelemetry(events: FlightEvent[]) {
  const candidates = events
    .map((event, index) => ({
      index,
      kind: String(event.kind ?? '').toUpperCase(),
      telemetry: Array.isArray(event.payload?.landing_telemetry)
        ? event.payload.landing_telemetry
        : Array.isArray(event.payload?.landingTelemetry)
          ? event.payload.landingTelemetry
          : null,
    }))
    .filter((item): item is { index: number; kind: string; telemetry: unknown[] } => Boolean(item.telemetry?.length));

  if (candidates.length === 0) return null;

  const landed = [...candidates].reverse().find((item) => item.kind === 'LANDED');
  const touchdown = [...candidates].reverse().find((item) => item.kind === 'TOUCHDOWN' || item.kind === 'BOUNCE');
  const selected = landed ?? touchdown ?? candidates[candidates.length - 1];

  return decimateSamples(selected.telemetry, MAX_UPLOAD_LANDING_TELEMETRY_SAMPLES).map(compactLandingTelemetrySample);
}

function compactLandingTelemetrySample(sample: unknown) {
  const source = sample && typeof sample === 'object' && !Array.isArray(sample) ? (sample as Record<string, unknown>) : {};
  return {
    t: roundNumber(readNumeric(source.timestamp_ms ?? source.timestampMs ?? source.timestamp), 0),
    og: source.on_ground === true || source.onGround === true ? 1 : 0,
    ra: roundNumber(readNumeric(source.radio_altitude_ft ?? source.radioAltitudeFt ?? source.radio_altitude), 0),
    alt: roundNumber(readNumeric(source.altitude_ft ?? source.altitudeFt ?? source.altitude), 0),
    vs: roundNumber(readNumeric(source.vertical_speed_fpm ?? source.verticalSpeedFpm ?? source.vertical_speed), 0),
    g: roundNumber(readNumeric(source.g_force ?? source.gForce), 2),
    pitch: roundNumber(readNumeric(source.pitch_degrees ?? source.pitchDegrees), 1),
    bank: roundNumber(readNumeric(source.bank_degrees ?? source.bankDegrees), 1),
    hdg: roundNumber(readNumeric(source.heading_degrees ?? source.headingDegrees ?? source.heading), 0),
    ias: roundNumber(readNumeric(source.indicated_airspeed_kts ?? source.indicatedAirspeedKts ?? source.indicated_airspeed), 0),
    gs: roundNumber(readNumeric(source.ground_speed_kts ?? source.groundSpeedKts ?? source.ground_speed), 0),
    n1: roundNumber(maxNumericArray(source.engine_n1_percent ?? source.engineN1Percent), 1),
    rev: roundNumber(maxNumericArray(source.reverse_nozzle_percent ?? source.reverseNozzlePercent), 1),
  };
}

function readNumeric(value: unknown) {
  return toNumeric(value) ?? 0;
}

function roundNumber(value: number, decimals: number) {
  const multiplier = 10 ** decimals;
  return Math.round(value * multiplier) / multiplier;
}

function maxNumericArray(value: unknown) {
  if (!Array.isArray(value)) return 0;
  return value.reduce((max, item) => {
    const parsed = toNumeric(item);
    return parsed == null ? max : Math.max(max, parsed);
  }, 0);
}

function findLandingTelemetryTargetIndex(events: FlightEvent[]) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (String(events[index]?.kind ?? '').toUpperCase() === 'LANDED') return index;
  }

  for (let index = events.length - 1; index >= 0; index -= 1) {
    const kind = String(events[index]?.kind ?? '').toUpperCase();
    if (kind === 'TOUCHDOWN' || kind === 'BOUNCE') return index;
  }

  return -1;
}

function decimateSamples<T>(samples: T[], maxSamples: number) {
  if (samples.length <= maxSamples) return samples;
  if (maxSamples <= 2) return [samples[0], samples[samples.length - 1]];

  const result: T[] = [];
  const step = (samples.length - 1) / (maxSamples - 1);
  let previousIndex = -1;

  for (let outputIndex = 0; outputIndex < maxSamples; outputIndex += 1) {
    const sourceIndex = Math.min(samples.length - 1, Math.round(outputIndex * step));
    if (sourceIndex === previousIndex) continue;
    result.push(samples[sourceIndex]);
    previousIndex = sourceIndex;
  }

  return result;
}

function dispatchScopeFor(flight: DispatchedFlight) {
  const explicit = typeof flight.dispatchScope === 'string' && flight.dispatchScope.trim() ? flight.dispatchScope.trim().toUpperCase() : '';
  if (explicit) return explicit;
  return flight.localDispatchSource === 'vcca' ? 'AIRLINE' : 'OFFLINE';
}

function formatVamsysTimestamp(input: string | null | undefined): string | null {
  if (!input) return null;
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function pickPrimaryLandingRate(events: FlightEvent[], fallbackLandingVs: number | null): number | null {
  const touchdown = [...events]
    .filter((event) => event.kind === 'TOUCHDOWN' && eventTime(event.timestamp) != null)
    .sort((a, b) => (eventTime(a.timestamp) ?? 0) - (eventTime(b.timestamp) ?? 0))[0];

  if (touchdown) {
    const value = landingRateFromEvent(touchdown);
    return value != null ? Math.round(value) : null;
  }

  if (typeof fallbackLandingVs === 'number' && Number.isFinite(fallbackLandingVs)) {
    return Math.round(fallbackLandingVs);
  }

  return null;
}

function buildVamsysPirepDataFromEvents(
  flightData: FlightData,
  events: FlightEvent[],
  selectedRegistration: string | null
) {
  const takeoffs = events
    .filter((event) => event.kind === 'LIFTOFF')
    .map((event) => ({ time: formatVamsysTimestamp(event.timestamp) }))
    .filter((row): row is { time: string } => Boolean(row.time));

  const touchdowns = events
    .filter((event) => event.kind === 'TOUCHDOWN')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      rate: landingRateFromEvent(event) != null ? String(Math.round(landingRateFromEvent(event)!)) : '',
      pitch: event.payload.pitch_degrees != null ? String(Math.round(Number(event.payload.pitch_degrees))) : '',
      speed: event.payload.ground_speed_kts != null ? String(Math.round(Number(event.payload.ground_speed_kts))) : '',
      gear: 'down',
    }))
    .filter((row): row is { time: string; rate: string; pitch: string; speed: string; gear: string } => Boolean(row.time));

  const landings = events
    .filter((event) => event.kind === 'LANDED')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      fuel: event.payload.fuel_remaining_lbs != null ? String(Math.round(Number(event.payload.fuel_remaining_lbs))) : '',
      fuel_unit: 'lbs',
    }))
    .filter((row): row is { time: string; fuel: string; fuel_unit: string } => Boolean(row.time));

  const engines = events
    .filter((event) => event.kind === 'ENGINE_START' || event.kind === 'ENGINE_SHUTDOWN')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      engine: event.payload.engine_index != null ? String(event.payload.engine_index) : '',
      status: event.kind === 'ENGINE_START' ? 'on' : 'off',
    }))
    .filter((row): row is { time: string; engine: string; status: string } => Boolean(row.time));

  const pauses = events
    .filter((event) => event.kind === 'PAUSE' || event.kind === 'UNPAUSE')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      action: event.kind === 'PAUSE' ? 'paused' : 'unpaused',
    }))
    .filter((row): row is { time: string; action: string } => Boolean(row.time));

  const flapChanges = events
    .filter((event) => event.kind === 'FLAPS_CHANGED')
    .map((event) => ({
      time: formatVamsysTimestamp(event.timestamp),
      level: event.payload.flaps_index != null ? String(event.payload.flaps_index) : '',
    }))
    .filter((row): row is { time: string; level: string } => Boolean(row.time));

  const baseTime = formatVamsysTimestamp(flightData.scheduled_off || new Date().toISOString());
  const simulators = baseTime
    ? [{ time: baseTime, simulator: flightData.environment.simulator || '' }]
    : [];
  const aircrafts = baseTime
    ? [
        {
          time: baseTime,
          name: flightData.environment.aircraft_title || flightData.environment.aircraft_type || selectedRegistration || flightData.aircraft_icao || '',
        },
      ]
    : [];

  return {
    takeoffs,
    touchdowns,
    landings,
    engines,
    pauses,
    flap_changes: flapChanges,
    ...(flightData.monitoring_evidence ? { monitoring_evidence: flightData.monitoring_evidence } : {}),
    simulators,
    aircrafts,
    scores: [] as Array<{ name: string; points: number }>,
    bonus_scores: [] as Array<{ name: string; points: number }>,
  };
}

function resolvePirepFlightDistance(flightData: FlightData, dispatch: DispatchedFlight | null) {
  const reportedDistance = toNumeric(flightData.distance);
  if (reportedDistance != null && reportedDistance > 1) {
    return Math.round(reportedDistance);
  }

  const reports = flightData.position_reports ?? [];
  let trackDistanceNm = 0;
  let previous: { lat: number; lon: number } | null = null;
  for (const report of reports) {
    const latitude = toNumeric(report.latitude);
    const longitude = toNumeric(report.longitude);
    if (latitude == null || longitude == null) continue;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    const current = { lat: latitude, lon: longitude };
    if (previous) trackDistanceNm += haversineDistanceNm(previous, current);
    previous = current;
  }
  if (trackDistanceNm > 1) return Math.round(trackDistanceNm);

  const dispatchDistance = toNumeric(dispatch?.distanceNm);
  if (dispatchDistance != null && dispatchDistance > 0) {
    return Math.round(dispatchDistance);
  }

  return reportedDistance != null && reportedDistance > 0 ? Math.round(reportedDistance) : null;
}

function toNumeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}
