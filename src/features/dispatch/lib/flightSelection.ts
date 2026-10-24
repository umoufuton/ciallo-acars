import type { DispatchFlightOption } from '@/stores/dispatch';
import { normalizeOperatorCode } from '@/features/dispatch/lib/routeRecords';

export function selectedFlightIdentity(selectedFlight: DispatchFlightOption | null | undefined) {
  return (selectedFlight?.callsign || selectedFlight?.flightNumber || '').trim().toUpperCase();
}

export function isCompleteVccaFlightSelection(selectedFlight: DispatchFlightOption | null | undefined) {
  const identity = selectedFlightIdentity(selectedFlight);
  if (!identity) return false;

  const operator = normalizeOperatorCode(selectedFlight?.operator);
  if (operator && identity === operator) return false;

  return /\d/.test(identity);
}

export function selectedFlightDisplayValue(selectedFlight: DispatchFlightOption | null | undefined, isVccaDispatch: boolean) {
  if (isVccaDispatch && !isCompleteVccaFlightSelection(selectedFlight)) return '';
  return selectedFlightIdentity(selectedFlight);
}
