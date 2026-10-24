import { useSimulatorStore } from '@/stores/simulator';
import { useI18n } from '@/i18n';
import { eventTone } from '@/features/acars/lib/events';
import { useState } from 'react';

export function SimulatorMonitorStatus() {
  const { copy, format } = useI18n();
  const { status, environment, monitoring, coverage, scenery, monitoringEnabled, connect, disconnect } = useSimulatorStore();
  const [changing, setChanging] = useState(false);
  const changeMonitoring = async (enabled: boolean) => {
    setChanging(true);
    try { await (enabled ? connect() : disconnect()); }
    finally { setChanging(false); }
  };
  const state = monitoring?.state;
  const suspended = state === 'paused' || state === 'replay' || state === 'missing' || state === 'different_instance';
  const label = status === 'error' ? copy.simulator.connectionError
    : !monitoringEnabled ? copy.simulator.stopped
    : state === 'paused' ? copy.simulator.paused
    : state === 'replay' ? copy.simulator.replay
    : state === 'missing' ? copy.simulator.missing
    : state === 'different_instance' ? copy.simulator.differentInstance
    : status === 'connected' ? copy.simulator.monitoring : copy.simulator.watching;
  return (
    <div role="status" aria-live="polite" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/5 bg-[var(--app-bg)] px-4 py-1.5 text-[11px] text-[var(--text-secondary)]">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${status === 'error' ? 'bg-red-400' : suspended ? 'bg-amber-400' : status === 'connected' ? 'bg-emerald-400' : 'bg-slate-500'}`} aria-hidden="true" />
      <span>{environment?.simulator || copy.simulator.source}</span>
      <span>{label}</span>
      {environment?.simulator.startsWith('X-Plane') && scenery && (
        <span>{scenery.state === 'ready' ? copy.simulator.sceneryReady
          : scenery.state === 'loading' ? copy.simulator.sceneryLoading
          : scenery.state === 'failed' ? copy.simulator.sceneryFailed : copy.simulator.sceneryUnavailable}</span>
      )}
      {environment?.simulator.startsWith('X-Plane') && (
        <span className="text-amber-300">{copy.simulator.partialCoverage}</span>
      )}
      {environment?.simulator.startsWith('X-Plane') && coverage && (
        <details className="relative">
          <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-2">
            {format(copy.simulator.coverageSummary, { available: coverage.available, partial: coverage.partial, unavailable: coverage.unavailable })}
          </summary>
          <ul className="absolute right-0 z-50 mt-2 max-h-64 w-72 overflow-y-auto rounded-lg border border-white/10 bg-[var(--app-bg)] p-3 shadow-xl">
            {coverage.events.map((event) => (
              <li key={event.event} className="flex justify-between gap-3 py-1">
                <span>{eventTone(event.event).label}</span>
                <span className={event.availability === 'available' ? 'text-emerald-300' : 'text-amber-300'}>
                  {event.availability === 'available' ? copy.simulator.coverageAvailable
                    : event.availability === 'partial' ? copy.simulator.coveragePartial : copy.simulator.coverageUnavailable}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-3">
        {status === 'error' && !monitoringEnabled && (
          <button type="button" disabled={changing} onClick={() => void changeMonitoring(false)}
            className="rounded hover:text-white focus-visible:outline focus-visible:outline-2 disabled:opacity-50">
            {copy.simulator.retryStop}
          </button>
        )}
        <button type="button" disabled={changing} onClick={() => void changeMonitoring(!monitoringEnabled)}
          className="rounded hover:text-white focus-visible:outline focus-visible:outline-2 disabled:opacity-50">
          {changing ? copy.simulator.changing : monitoringEnabled ? copy.simulator.stopMonitoring : copy.simulator.startMonitoring}
        </button>
      </div>
    </div>
  );
}
