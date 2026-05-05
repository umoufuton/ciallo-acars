import type { DispatchFlightOption, DispatchedFlight } from '@/stores/dispatch';
import type { AirlineMembershipContext } from '@/types/auth';
import type { RouteApiRecord } from '@/features/dispatch/types';
import type { RouteAvailability, SelectedAirport } from '@/features/dispatch/uiTypes';
import { distanceNmBetweenAirports } from '@/features/maps/lib/routeGeometry';
import {
  normalizeOperatorCode,
  normalizeRouteFleetIds,
  routeCallsign,
  routeCostIndex,
  routeFlightLevel,
  routeOperatorCode,
  routeRoutingText,
  routeScheduleTime,
} from '@/features/dispatch/lib/routeRecords';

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

export function createLocalQuickDispatch(params: {
  departureAirport: SelectedAirport;
  arrivalAirport: SelectedAirport;
  routeAvailability: RouteAvailability;
}): DispatchedFlight {
  const { departureAirport, arrivalAirport, routeAvailability } = params;
  const dep = departureAirport.icao;
  const arr = arrivalAirport.icao;
  const routeId = `local-quick-${dep}-${arr}-${Date.now()}`;
  const distanceNm = distanceNmBetweenAirports(departureAirport, arrivalAirport);
  const selectedFlight: DispatchFlightOption = {
    id: routeId,
    flightNumber: 'QUICK',
    operator: 'CCA',
    callsign: `CCA${Math.floor(1000 + Math.random() * 9000)}`,
    fleetSourceIds: [],
    aircraftTypes: [],
  };

  return {
    id: routeId,
    localOnly: true,
    localDispatchSource: 'quick',
    localDepartureAirport: departureAirport,
    localArrivalAirport: arrivalAirport,
    localPlannedDepartureTime: '',
    localPlannedArrivalTime: '',
    localZfwKg: 0,
    localFuelKg: 0,
    localTakeoffWeightKg: 0,
    createdAt: new Date().toISOString(),
    departureIcao: dep,
    arrivalIcao: arr,
    departureRunway: '',
    arrivalRunway: '',
    departureSid: null,
    arrivalStar: null,
    arrivalApproach: null,
    operators: ['CCA'],
    estimatedTime: '00:00',
    distanceNm,
    aircraftTypes: [],
    selectedFlight,
    selectedAircraftType: 'TBD',
    selectedRegistration: '--',
    costIndex: 0,
    flightLevel: 'TBD',
    route: routeAvailability.status === 'available' ? `${dep} DCT ${arr}` : `${dep} DCT ${arr}`,
    passengerCount: 0,
    bagPassengerCount: 0,
    payloadKg: 0,
    network: 'Offline',
  };
}

export function createLocalVccaDispatch(params: {
  departureAirport: SelectedAirport;
  arrivalAirport: SelectedAirport;
  route: RouteApiRecord;
  membership?: AirlineMembershipContext | null;
}): DispatchedFlight {
  const { departureAirport, arrivalAirport, route, membership } = params;
  const dep = departureAirport.icao;
  const arr = arrivalAirport.icao;
  const routeId = String(route.id ?? route.source_route_id ?? `vcca-${dep}-${arr}-${Date.now()}`);
  const routeNumberId = toNullableNumber(route.id);
  const fleetSourceIds = normalizeRouteFleetIds(route);
  const callsign = routeCallsign(route);
  const operator = normalizeOperatorCode(callsign) || 'CCA';
  const costIndex = routeCostIndex(route);
  const flightLevel = routeFlightLevel(route);
  const selectedFlight: DispatchFlightOption = {
    id: routeId,
    flightNumber: '',
    operator,
    callsign: '',
    fleetSourceIds,
    aircraftTypes: [],
  };

  return {
    id: `local-vcca-${routeId}-${Date.now()}`,
    localOnly: true,
    localDispatchSource: 'vcca',
    dispatchStatus: 'DRAFT',
    dispatchScope: 'AIRLINE',
    vccaRouteId: routeId,
    vccaFleetSourceIds: fleetSourceIds,
    airlineId: membership?.airline_id ?? null,
    airlineMembershipId: membership?.id ?? null,
    routeId: routeNumberId,
    fleetId: null,
    aircraftId: null,
    localDepartureAirport: departureAirport,
    localArrivalAirport: arrivalAirport,
    localPlannedDepartureTime: routeScheduleTime(route.departure_time),
    localPlannedArrivalTime: routeScheduleTime(route.arrival_time),
    localZfwKg: 0,
    localFuelKg: 0,
    localTakeoffWeightKg: 0,
    createdAt: new Date().toISOString(),
    departureIcao: dep,
    arrivalIcao: arr,
    departureRunway: '',
    arrivalRunway: '',
    departureSid: null,
    arrivalStar: null,
    arrivalApproach: null,
    operators: [operator],
    estimatedTime: route.flight_length || '00:00',
    distanceNm: route.flight_distance_nm ?? distanceNmBetweenAirports(departureAirport, arrivalAirport),
    aircraftTypes: [],
    selectedFlight,
    selectedAircraftType: 'TBD',
    selectedRegistration: '--',
    costIndex: costIndex ?? 0,
    flightLevel: flightLevel || 'FL350',
    route: routeRoutingText(route),
    passengerCount: 0,
    bagPassengerCount: 0,
    payloadKg: 0,
    network: 'Offline',
  };
}

export function pickAirlineMembership(memberships: AirlineMembershipContext[], operator?: string | null) {
  const wanted = typeof operator === 'string' ? operator.trim().toUpperCase() : '';
  const active = memberships.filter((membership) => membership.status !== 'inactive' && membership.airline_id);
  if (wanted) {
    const matched = active.find((membership) => membership.airline?.code?.trim().toUpperCase() === wanted);
    if (matched) return matched;
  }
  return active[0] ?? memberships[0] ?? null;
}

export function pickRouteOperatorCode(route: RouteApiRecord) {
  return routeOperatorCode(route);
}
