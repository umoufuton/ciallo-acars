import { toRecord } from '@/lib/nestedRecords';
import type { DispatchFlightOption, DispatchProcedureSelection, DispatchedFlight, NetworkMode, SimbriefOfpDocument } from '@/stores/dispatch';
import type { DispatchApiRecord, DispatchCurrentApi } from '@/features/dispatch/types';
import type { SelectedAirport } from '@/features/dispatch/uiTypes';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  const parsed = toNumber(value, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function selectedAirportFromPayload(value: unknown): SelectedAirport | undefined {
  const record = toRecord(value);
  const icao = normalizeIcao(record.icao as string | null | undefined);
  if (icao.length !== 4) return undefined;
  const iata = typeof record.iata === 'string' && record.iata.trim() ? record.iata.trim().toUpperCase() : null;
  const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : icao;
  return {
    icao,
    iata,
    name,
    latitude: toNullableNumber(record.latitude),
    longitude: toNullableNumber(record.longitude),
    category: typeof record.category === 'string' && record.category.trim() ? record.category.trim() : null,
    countryName: typeof record.countryName === 'string' && record.countryName.trim() ? record.countryName.trim() : null,
    isBase: record.isBase === true,
  };
}

function simbriefOfpFromPayload(value: unknown): SimbriefOfpDocument | null {
  const record = toRecord(value);
  const html = typeof record.html === 'string' ? record.html : '';
  const text = typeof record.text === 'string' ? record.text : '';
  const generatedAtMs = toNumber(record.generatedAtMs, 0);
  const importedAt = typeof record.importedAt === 'string' && record.importedAt.trim() ? record.importedAt : '';
  if (!html.trim() && !text.trim()) return null;
  return {
    html,
    text,
    generatedAtMs,
    importedAt,
    source: 'simbrief',
  };
}

export function unwrapDispatch(response: DispatchCurrentApi) {
  return {
    currentAirportIcao: normalizeIcao(response.current_airport_icao ?? response.data?.current_airport_icao),
    dispatch: response.dispatch ?? response.data?.dispatch ?? null,
  };
}

export function toDispatchedFlight(record: DispatchApiRecord): DispatchedFlight {
  const payload = toRecord(record.dispatch_payload);
  const form = toRecord(payload.form);
  const selected = toRecord(form.selectedFlight ?? payload.selectedFlight);
  const operator = String(record.operator_code || selected.operator || 'CCA');
  const flightNumber = String(record.flight_number || selected.flightNumber || record.callsign || 'UNKNOWN');
  const callsign = String(record.callsign || selected.callsign || `${operator}${flightNumber.replace(/\D/g, '')}`);
  const routeId = toNullableNumber(record.route_id);
  const fleetSourceIds = Array.isArray(selected.fleetSourceIds)
    ? selected.fleetSourceIds.map((value) => toNullableNumber(value)).filter((value): value is number => value != null)
    : [];
  const aircraftTypes = Array.isArray(form.aircraftTypes)
    ? form.aircraftTypes.map((value) => String(value)).filter(Boolean)
    : [];
  const selectedFlight: DispatchFlightOption = {
    id: String(record.route_id ?? selected.id ?? record.id),
    flightNumber,
    operator,
    callsign,
    fleetSourceIds,
    aircraftTypes,
  };
  const dispatchScope = typeof record.dispatch_scope === 'string' && record.dispatch_scope.trim() ? record.dispatch_scope.trim().toUpperCase() : undefined;
  const localDispatchSource = dispatchScope === 'AIRLINE' ? 'vcca' : dispatchScope === 'OFFLINE' ? 'quick' : undefined;

  return {
    id: String(record.id),
    dispatchId: record.id,
    dispatchStatus: typeof record.status === 'string' && record.status.trim() ? record.status.trim().toUpperCase() : undefined,
    dispatchScope,
    localOnly: true,
    localDispatchSource,
    vccaRouteId: record.route_id == null ? undefined : String(record.route_id),
    vccaFleetSourceIds: fleetSourceIds,
    airlineId: toNullableNumber(record.airline_id),
    airlineMembershipId: toNullableNumber(record.airline_membership_id),
    routeId,
    fleetId: toNullableNumber(record.fleet_id),
    aircraftId: toNullableNumber(record.aircraft_id),
    accountAircraftId: toNullableNumber(record.account_aircraft_id) ?? undefined,
    localDepartureAirport: selectedAirportFromPayload(form.localDepartureAirport),
    localArrivalAirport: selectedAirportFromPayload(form.localArrivalAirport),
    localPlannedDepartureTime: typeof form.localPlannedDepartureTime === 'string' ? form.localPlannedDepartureTime : '',
    localPlannedArrivalTime: typeof form.localPlannedArrivalTime === 'string' ? form.localPlannedArrivalTime : '',
    localZfwKg: toNumber(form.localZfwKg, 0),
    localFuelKg: toNumber(form.localFuelKg, 0),
    localTakeoffWeightKg: toNumber(form.localTakeoffWeightKg, 0),
    createdAt: record.created_at || new Date().toISOString(),
    departureIcao: normalizeIcao(record.departure_icao) || '----',
    arrivalIcao: normalizeIcao(record.arrival_icao) || '----',
    departureRunway: typeof form.departureRunway === 'string' ? form.departureRunway : '',
    arrivalRunway: typeof form.arrivalRunway === 'string' ? form.arrivalRunway : '',
    departureSid: (form.departureSid as DispatchProcedureSelection | null | undefined) ?? null,
    arrivalStar: (form.arrivalStar as DispatchProcedureSelection | null | undefined) ?? null,
    arrivalApproach: (form.arrivalApproach as DispatchProcedureSelection | null | undefined) ?? null,
    operators: Array.isArray(form.operators) ? form.operators.map((value) => String(value)).filter(Boolean) : [operator],
    estimatedTime: String(form.estimatedTime || payload.estimatedTime || '00:00'),
    distanceNm: toNumber(form.distanceNm ?? payload.distanceNm, 0),
    aircraftTypes: aircraftTypes.length ? aircraftTypes : [String(record.aircraft_type || form.selectedAircraftType || 'UNK')],
    selectedFlight,
    selectedAircraftType: String(record.aircraft_type || form.selectedAircraftType || 'UNK'),
    selectedRegistration: String(record.registration || form.selectedRegistration || '--'),
    costIndex: toNumber(form.costIndex, 0),
    flightLevel: String(form.flightLevel || 'FL350'),
    route: String(form.route || payload.route || ''),
    passengerCount: toNumber(form.passengerCount, 0),
    bagPassengerCount: toNumber(form.bagPassengerCount, 0),
    payloadKg: toNumber(form.payloadKg, 0),
    network: ((form.network ?? payload.network) === 'VATSIM' ? 'VATSIM' : 'Offline') as NetworkMode,
    simbriefOfp: simbriefOfpFromPayload(form.simbriefOfp ?? payload.simbriefOfp),
  };
}

export function dispatchScopeFor(flight: DispatchedFlight) {
  const explicit = typeof flight.dispatchScope === 'string' && flight.dispatchScope.trim() ? flight.dispatchScope.trim().toUpperCase() : '';
  if (explicit) return explicit;
  return flight.localDispatchSource === 'vcca' ? 'AIRLINE' : 'OFFLINE';
}

function selectedAirportPayload(airport: SelectedAirport | undefined) {
  if (!airport) return null;
  return {
    icao: airport.icao,
    iata: airport.iata,
    name: airport.name,
    latitude: airport.latitude,
    longitude: airport.longitude,
    category: airport.category,
    countryName: airport.countryName,
    isBase: airport.isBase,
  };
}

function dispatchFormPayload(flight: DispatchedFlight) {
  return {
    localDepartureAirport: selectedAirportPayload(flight.localDepartureAirport),
    localArrivalAirport: selectedAirportPayload(flight.localArrivalAirport),
    localPlannedDepartureTime: flight.localPlannedDepartureTime ?? '',
    localPlannedArrivalTime: flight.localPlannedArrivalTime ?? '',
    localZfwKg: flight.localZfwKg ?? 0,
    localFuelKg: flight.localFuelKg ?? 0,
    localTakeoffWeightKg: flight.localTakeoffWeightKg ?? 0,
    departureRunway: flight.departureRunway ?? '',
    arrivalRunway: flight.arrivalRunway ?? '',
    departureSid: flight.departureSid ?? null,
    arrivalStar: flight.arrivalStar ?? null,
    arrivalApproach: flight.arrivalApproach ?? null,
    operators: flight.operators,
    estimatedTime: flight.estimatedTime,
    distanceNm: flight.distanceNm,
    aircraftTypes: flight.aircraftTypes,
    selectedFlight: flight.selectedFlight,
    selectedAircraftType: flight.selectedAircraftType,
    selectedRegistration: flight.selectedRegistration,
    costIndex: flight.costIndex,
    flightLevel: flight.flightLevel,
    route: flight.route,
    passengerCount: flight.passengerCount,
    bagPassengerCount: flight.bagPassengerCount,
    payloadKg: flight.payloadKg,
    network: flight.network,
    simbriefOfp: flight.simbriefOfp ?? null,
  };
}

export function dispatchMutationBody(flight: DispatchedFlight, overrides: Record<string, unknown> = {}) {
  const scope = dispatchScopeFor(flight);
  const selectedFlight = flight.selectedFlight;
  const body: Record<string, unknown> = {
    dispatch_scope: scope,
    airline_id: scope === 'AIRLINE' ? flight.airlineId ?? null : null,
    airline_membership_id: scope === 'AIRLINE' ? flight.airlineMembershipId ?? null : null,
    account_aircraft_id: flight.accountAircraftId ?? null,
    departure_icao: flight.departureIcao,
    arrival_icao: flight.arrivalIcao,
    flight_number: selectedFlight.flightNumber || selectedFlight.callsign || null,
    callsign: selectedFlight.callsign || selectedFlight.flightNumber || null,
    operator_code: selectedFlight.operator || flight.operators[0] || null,
    route_id: flight.routeId ?? toNullableNumber(flight.vccaRouteId) ?? null,
    fleet_id: flight.fleetId ?? null,
    aircraft_id: flight.aircraftId ?? null,
    aircraft_type: flight.selectedAircraftType && !['TBD', 'UNK'].includes(flight.selectedAircraftType) ? flight.selectedAircraftType : null,
    registration: flight.selectedRegistration && flight.selectedRegistration !== '--' ? flight.selectedRegistration : null,
    route: flight.route,
    procedures: {
      sid: flight.departureSid ?? null,
      star: flight.arrivalStar ?? null,
      approach: flight.arrivalApproach ?? null,
    },
    form: dispatchFormPayload(flight),
    status: flight.dispatchStatus ?? 'DRAFT',
  };
  if (flight.dispatchId != null) body.dispatch_id = flight.dispatchId;
  return { ...body, ...overrides };
}

export function dispatchDeleteEndpoint(flight: DispatchedFlight | null) {
  if (!flight) return '/api/dispatch/current';
  const params = new URLSearchParams({ scope: dispatchScopeFor(flight) });
  if (flight.airlineMembershipId != null) params.set('airlineMembershipId', String(flight.airlineMembershipId));
  return `/api/dispatch/current?${params.toString()}`;
}

export function isLockedDispatchIdentityPatch(patch: Partial<DispatchedFlight>) {
  return (
    patch.selectedFlight != null ||
    patch.selectedAircraftType != null ||
    patch.selectedRegistration != null ||
    patch.accountAircraftId != null ||
    patch.aircraftId != null ||
    patch.fleetId != null ||
    patch.routeId != null ||
    patch.vccaRouteId != null ||
    patch.vccaFleetSourceIds != null
  );
}

function isPlaceholderAircraftType(value: string | null | undefined) {
  const normalized = value?.trim().toUpperCase() ?? '';
  return !normalized || normalized === 'TBD' || normalized === 'UNK';
}

function isPlaceholderRegistration(value: string | null | undefined) {
  const normalized = value?.trim().toUpperCase() ?? '';
  return !normalized || normalized === '--';
}

export function mergeRemoteDispatch(local: DispatchedFlight, remote: DispatchApiRecord | null | undefined): DispatchedFlight {
  if (!remote) return local;
  const remoteFlight = toDispatchedFlight(remote);
  return {
    ...local,
    ...remoteFlight,
    selectedAircraftType:
      isPlaceholderAircraftType(remoteFlight.selectedAircraftType) && !isPlaceholderAircraftType(local.selectedAircraftType)
        ? local.selectedAircraftType
        : remoteFlight.selectedAircraftType,
    selectedRegistration:
      isPlaceholderRegistration(remoteFlight.selectedRegistration) && !isPlaceholderRegistration(local.selectedRegistration)
        ? local.selectedRegistration
        : remoteFlight.selectedRegistration,
    aircraftId: remoteFlight.aircraftId ?? local.aircraftId,
    fleetId: remoteFlight.fleetId ?? local.fleetId,
    accountAircraftId: remoteFlight.accountAircraftId ?? local.accountAircraftId,
    localDepartureAirport: local.localDepartureAirport,
    localArrivalAirport: local.localArrivalAirport,
    simbriefOfp: remoteFlight.simbriefOfp ?? local.simbriefOfp ?? null,
  };
}
