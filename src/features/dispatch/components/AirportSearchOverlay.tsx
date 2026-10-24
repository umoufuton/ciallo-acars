import { ArrowRight, Search } from 'lucide-react';
import type { SelectedAirport } from '@/features/dispatch/uiTypes';
import { useI18n } from '@/i18n';

type AirportPickerRole = 'departure' | 'arrival';

export function AirportSearchOverlay({
  open,
  role,
  query,
  results,
  loading,
  error,
  onQueryChange,
  onSelect,
  onClose,
}: {
  open: boolean;
  role: AirportPickerRole;
  query: string;
  results: SelectedAirport[];
  loading: boolean;
  error: string | null;
  onQueryChange: (value: string) => void;
  onSelect: (airport: SelectedAirport) => void;
  onClose: () => void;
}) {
  const { copy } = useI18n();
  if (!open) return null;

  return (
    <div className="absolute inset-0 z-[1600]">
      <button type="button" aria-label={copy.dispatch.airportSearch.closeLabel} className="absolute inset-0 cursor-default bg-black/16" onClick={onClose} />
      <section className="absolute bottom-[150px] left-1/2 w-[min(620px,calc(100vw-64px))] -translate-x-1/2 overflow-hidden rounded-[8px] border border-[#2A2B2B]/95 bg-[#101010]/92 shadow-[0_22px_70px_rgba(0,0,0,0.48)] backdrop-blur-md">
        <div className="border-b border-white/[0.07] px-4 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">
                {role === 'departure' ? copy.common.fields.departure : copy.common.fields.arrival}
              </div>
              <div className="mt-1 text-[13px] font-medium text-[#FEFEFE]">{copy.dispatch.airportSearch.title}</div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-[5px] border border-white/[0.08] bg-white/[0.025] px-2.5 py-1.5 font-mono text-[8px] uppercase tracking-[0.12em] text-[#A0A0A0] hover:bg-white/[0.05]"
            >
              {copy.common.actions.close}
            </button>
          </div>

          <label className="mt-3 grid h-10 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-[#2A2B2B] bg-[#080808]/82 px-3 transition-colors focus-within:border-[#FF6363]/50">
            <Search className="h-3.5 w-3.5 text-[#8A8A8A]" />
            <input
              autoFocus
              value={query}
              onChange={(event) => onQueryChange(event.target.value.toUpperCase())}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && results[0]) onSelect(results[0]);
                if (event.key === 'Escape') onClose();
              }}
              className="h-full min-w-0 border-0 bg-transparent p-0 font-mono text-[13px] text-[#FEFEFE] outline-none placeholder:text-[#565656]"
              placeholder={copy.dispatch.airportSearch.placeholder}
            />
          </label>
        </div>

        <div className="max-h-[310px] overflow-auto p-2">
          {loading ? <div className="px-3 py-8 text-center text-[11px] text-[#858585]">{copy.dispatch.airportSearch.searching}</div> : null}
          {!loading && error ? <div className="px-3 py-8 text-center text-[11px] text-rose-200/80">{error}</div> : null}
          {!loading && !error && results.length === 0 ? (
            <div className="px-3 py-8 text-center text-[11px] text-[#858585]">{copy.dispatch.airportSearch.emptyHint}</div>
          ) : null}
          {!loading && !error
            ? results.map((airport) => (
                <button
                  key={airport.icao}
                  type="button"
                  onClick={() => onSelect(airport)}
                  className="grid w-full min-w-0 grid-cols-[78px_minmax(0,1fr)_auto] items-center gap-3 rounded-[6px] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.045]"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[14px] leading-none text-[#FEFEFE]">{airport.icao}</div>
                    <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-[#858585]">{airport.iata ?? '--'}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-[#dfe7f2]">{airport.name}</div>
                    <div className="mt-1 truncate text-[10px] text-[#7f8794]">{[airport.countryName, airport.category].filter(Boolean).join(' · ') || 'Airport'}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {airport.isBase ? <span className="rounded-full border border-amber-200/20 bg-amber-200/10 px-2 py-0.5 font-mono text-[8px] uppercase text-amber-100">{copy.dispatch.airportSearch.base}</span> : null}
                    <ArrowRight className="h-3.5 w-3.5 text-[#FF736D]" />
                  </div>
                </button>
              ))
            : null}
        </div>
      </section>
    </div>
  );
}
