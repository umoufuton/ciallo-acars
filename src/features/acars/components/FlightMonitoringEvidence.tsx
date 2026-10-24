import type { FlightData } from '@/stores/flight';
import { useI18n } from '@/i18n';
import { eventTone } from '../lib/events';

export function FlightMonitoringEvidence({ flight }: { flight: FlightData | null }) {
  const { copy } = useI18n();
  if (!flight) return null;
  const evidence = flight.monitoring_evidence;
  if (!evidence && !flight.environment.simulator.startsWith('X-Plane')) return null;
  if (evidence?.complete_event_coverage && evidence.usable_frames > 0) return null;
  const events = [...new Set([...(evidence?.partial_events ?? []), ...(evidence?.unavailable_events ?? [])])];
  return (
    <div className="rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-[11px] leading-5 text-amber-200" role="note">
      <p>{evidence ? copy.simulator.evidenceIncomplete : copy.simulator.evidenceUnknown}</p>
      {evidence && (evidence.suspended_frames > 0 || evidence.discontinuities > 0 || (evidence.connection_interruptions ?? 0) > 0) && (
        <p>{copy.simulator.evidenceInterrupted}</p>
      )}
      {events.length > 0 && (
        <details>
          <summary className="cursor-pointer">{copy.simulator.evidenceDetails}</summary>
          <p className="max-h-24 overflow-y-auto">{events.map((event) => eventTone(event).label).join('、')}</p>
        </details>
      )}
    </div>
  );
}
