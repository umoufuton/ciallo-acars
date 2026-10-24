import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { DispatchFlightOption } from '@/stores/dispatch';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';
import type { RouteApiRecord } from '@/features/dispatch/types';
import {
  normalizeOperatorCode,
  routeCallsign,
  routeFlightNumber,
  routeKey,
  routeOperatorCode,
} from '@/features/dispatch/lib/routeRecords';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

export function VccaFlightSelectorOverlay({
  open,
  routes,
  selectedFlight,
  onSelectRoute,
  onClose,
}: {
  open: boolean;
  routes: RouteApiRecord[];
  selectedFlight: DispatchFlightOption | undefined;
  onSelectRoute: (route: RouteApiRecord) => void;
  onClose: () => void;
}) {
  const { copy } = useI18n();
  const selectedOperator = normalizeOperatorCode(selectedFlight?.operator) || normalizeOperatorCode(selectedFlight?.callsign) || 'CCA';
  const operatorOptions = useMemo(() => Array.from(new Set(routes.map(routeOperatorCode))).sort(), [routes]);
  const [activeOperator, setActiveOperator] = useState(selectedOperator);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const nextOperator = operatorOptions.includes(selectedOperator) ? selectedOperator : operatorOptions[0] ?? selectedOperator;
    setActiveOperator(nextOperator);
    setQuery('');
  }, [open, operatorOptions, selectedOperator]);

  if (!open) return null;

  const visibleOperators = operatorOptions.length ? operatorOptions : [activeOperator];
  const normalizedQuery = query.trim().toUpperCase();
  const routeOptions = routes
    .filter((route) => routeOperatorCode(route) === activeOperator)
    .filter((route) => {
      if (!normalizedQuery) return true;
      return [routeCallsign(route), routeFlightNumber(route), route.departure_airport_code ?? '', route.arrival_airport_code ?? ''].some((item) =>
        item.toUpperCase().includes(normalizedQuery)
      );
    });
  const selectedKey = routeKey(routes.find((route) => routeCallsign(route) === selectedFlight?.callsign || routeFlightNumber(route) === selectedFlight?.flightNumber));

  return (
    <section className="quick-dispatch-overlay quick-dispatch-overlay--flight pointer-events-auto overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
      <div className="border-b border-white/[0.07] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">{copy.dispatch.vccaFlight.title}</div>
            <div className="mt-1 text-[13px] font-medium text-white">{copy.dispatch.vccaFlight.description}</div>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
            {copy.common.actions.close}
          </button>
        </div>
      </div>
      <div className="grid min-h-[340px] grid-cols-[104px_minmax(0,1fr)]">
        <div className="border-r border-white/[0.07] bg-black/20 p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">{copy.dispatch.vccaFlight.airline}</div>
          <div className="space-y-1">
            {visibleOperators.map((operator) => {
              const count = routes.filter((route) => routeOperatorCode(route) === operator).length;
              return (
                <button
                  key={operator}
                  type="button"
                  onClick={() => setActiveOperator(operator)}
                  className={cn(
                    'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border px-2 py-2 text-left transition-colors',
                    operator === activeOperator ? 'border-[#FF6363]/34 bg-[#FF6363]/10 text-white' : 'border-white/[0.06] bg-white/[0.02] text-[#9aa3af] hover:border-[#FF6363]/22 hover:bg-[#FF6363]/[0.05]'
                  )}
                >
                  <span className="font-mono text-[10px]">{operator}</span>
                  <span className="font-mono text-[8px] text-[#69707d]">{count}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="min-w-0 p-3">
          <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
            <Search className="h-3 w-3 text-[#7f8794]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value.toUpperCase())}
              className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
              placeholder={copy.dispatch.vccaFlight.searchPlaceholder}
            />
          </label>
          <div className="mt-2.5 max-h-[280px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {routeOptions.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.dispatch.vccaFlight.noMatch}</div> : null}
            {routeOptions.map((route) => {
              const callsign = routeCallsign(route);
              const commercialNumber = routeFlightNumber(route);
              const selected = selectedKey === routeKey(route);
              return (
                <button
                  key={routeKey(route)}
                  type="button"
                  onClick={() => {
                    onSelectRoute(route);
                    onClose();
                  }}
                  className={cn(
                    'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                    selected ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-[11px] text-white">{callsign}</span>
                    <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">
                      {commercialNumber !== callsign ? `${commercialNumber} · ` : ''}
                      {normalizeIcao(route.departure_airport_code)} → {normalizeIcao(route.arrival_airport_code)}
                    </span>
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">{copy.common.actions.select}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
