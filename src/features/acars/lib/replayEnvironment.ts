import type { FlightData, FlightEvent } from '@/stores/flight';

/** Historical replay must not claim the simulator or OS of the current client. */
export function replayEnvironment(
  events: FlightEvent[],
  aircraftType: string,
  aircraftTitle: string,
): FlightData['environment'] {
  const metadata = events.find((event) => event.kind === 'METADATA')?.payload;
  const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
  return {
    aircraft_type: aircraftType,
    aircraft_title: aircraftTitle,
    simulator: text(metadata?.simulator) ?? 'Historical replay (unknown simulator)',
    simulator_version: text(metadata?.simulator_version) ?? '',
    os: text(metadata?.os) ?? 'Unknown',
    addon_name: text(metadata?.addon_name),
  };
}
