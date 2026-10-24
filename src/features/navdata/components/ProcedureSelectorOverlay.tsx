import type { DispatchProcedureSelection, DispatchedFlight } from '@/stores/dispatch';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';
import type { NavdataProcedureSummary, NavdataProcedureVariant, ProcedureCatalogState } from '@/features/navdata/types';

function normalizeRouteTokenForNavdata(token: string) {
  return token.trim().toUpperCase().replace(/\/.*$/, '').replace(/[^A-Z0-9]/g, '');
}

function normalizeRunwayText(value: string | null | undefined) {
  const raw = value?.trim().toUpperCase() || '';
  if (!raw) return '';
  return raw.replace(/^RWY\s*/i, '').replace(/^RUNWAY\s*/i, '');
}

function routeTokensForRecommendation(routeText: string | null | undefined, departureIcao?: string | null, arrivalIcao?: string | null) {
  const dep = departureIcao?.trim().toUpperCase() || '';
  const arr = arrivalIcao?.trim().toUpperCase() || '';
  return (routeText ?? '')
    .toUpperCase()
    .split(/\s+/)
    .map((token) => normalizeRouteTokenForNavdata(token))
    .filter((token) => token && token !== 'DCT' && token !== 'DIRECT' && token !== dep && token !== arr);
}

function procedureSelectionFromVariant(procedure: NavdataProcedureSummary, variant?: NavdataProcedureVariant | null): DispatchProcedureSelection {
  const inferredTransition = procedure.procedureType === 'SID'
    ? variant?.lastFix
    : procedure.procedureType === 'STAR'
      ? variant?.firstFix
      : null;
  return {
    name: procedure.name.toUpperCase(),
    transitionName: variant?.transitionName ?? inferredTransition ?? null,
    runwayIdent: variant?.runwayIdent ?? null,
    variantKey: variant?.variantKey ?? null,
  };
}

function procedureSelectionFromProcedure(procedure: NavdataProcedureSummary, runway?: string | null): DispatchProcedureSelection {
  const normalizedRunway = normalizeRunwayText(runway);
  const matchingVariant = normalizedRunway
    ? procedure.variants.find((variant) => normalizeRunwayText(variant.runwayIdent) === normalizedRunway)
    : null;
  const fallbackVariant = procedure.variants[0] ?? null;
  return {
    name: procedure.name.toUpperCase(),
    transitionName: null,
    runwayIdent: matchingVariant?.runwayIdent ?? fallbackVariant?.runwayIdent ?? normalizedRunway ?? null,
    variantKey: null,
  };
}

function findRecommendedProcedure(
  procedures: NavdataProcedureSummary[],
  routeText: string | null | undefined,
  role: 'sid' | 'star',
  departureIcao?: string | null,
  arrivalIcao?: string | null,
) {
  const tokens = routeTokensForRecommendation(routeText, departureIcao, arrivalIcao);
  const anchor = role === 'sid' ? tokens[0] : tokens[tokens.length - 1];
  let best: { procedure: NavdataProcedureSummary; variant: NavdataProcedureVariant; score: number } | null = null;

  for (const procedure of procedures) {
    for (const variant of procedure.variants) {
      let score = variant.minDistanceNm ?? 999;
      if (anchor) {
        const transition = normalizeRouteTokenForNavdata(variant.transitionName ?? '');
        const first = normalizeRouteTokenForNavdata(variant.firstFix ?? '');
        const last = normalizeRouteTokenForNavdata(variant.lastFix ?? '');
        if (transition === anchor) score -= 500;
        if (role === 'sid' && last === anchor) score -= 260;
        if (role === 'sid' && first === anchor) score -= 80;
        if (role === 'star' && first === anchor) score -= 260;
        if (role === 'star' && last === anchor) score -= 80;
        if (procedure.name.toUpperCase() === anchor) score -= 40;
      }
      score += Math.max(0, 12 - variant.pointCount) * 0.1;
      if (!best || score < best.score) best = { procedure, variant, score };
    }
  }

  return best;
}

function findRecommendedApproach(procedures: NavdataProcedureSummary[], arrivalRunway?: string | null) {
  const runway = normalizeRunwayText(arrivalRunway);
  if (!runway) return null;
  const runwayDigits = runway.replace(/^0/, '');
  const runwayPattern = new RegExp(`(?:ILS|RNAV|RNP|LOC|VOR).*0?${runwayDigits}$|0?${runwayDigits}$`, 'i');
  return (
    procedures.find((procedure) => procedure.variants.some((variant) => normalizeRunwayText(variant.runwayIdent) === runway)) ??
    procedures.find((procedure) => runwayPattern.test(procedure.name)) ??
    procedures.find((procedure) => procedure.name.toUpperCase().includes(runway)) ??
    procedures.find((procedure) => /^(ILS|RNAV|RNP|LOC|VOR)/i.test(procedure.name)) ??
    null
  );
}

export function ProcedureSelectorOverlay({
  open,
  side,
  catalog,
  routeText,
  departureIcao,
  arrivalIcao,
  runway,
  procedure,
  approach,
  onPatch,
  onClose,
}: {
  open: boolean;
  side: 'departure' | 'arrival';
  catalog: ProcedureCatalogState;
  routeText: string;
  departureIcao: string;
  arrivalIcao: string;
  runway: string;
  procedure: DispatchProcedureSelection | null;
  approach?: DispatchProcedureSelection | null;
  onPatch: (patch: Partial<DispatchedFlight>) => void;
  onClose: () => void;
}) {
  const { copy, format } = useI18n();
  const procedures = side === 'departure' ? catalog.sids : catalog.stars;
  const procedureRole = side === 'departure' ? 'sid' : 'star';
  const normalizedRunway = normalizeRunwayText(runway);
  const availableProcedures = procedures
    .map((item) => ({
      ...item,
      variants: item.variants.filter((variant) => !normalizedRunway || normalizeRunwayText(variant.runwayIdent) === normalizedRunway),
    }))
    .filter((item) => item.variants.length > 0);
  const activeProcedure = availableProcedures.find((item) => item.name === procedure?.name) ?? availableProcedures[0] ?? null;
  const transitionOptions = activeProcedure
    ? activeProcedure.variants.map((variant) => ({
        key: `${activeProcedure.name}::${variant.variantKey}`,
        label: variant.transitionName
          ?? (activeProcedure.procedureType === 'SID' ? variant.lastFix : variant.firstFix)
          ?? variant.variantKey,
        selection: procedureSelectionFromVariant(activeProcedure, variant),
      }))
    : [];
  const selectedTransitionKey = procedure?.name ? `${procedure.name}::${procedure.variantKey ?? ''}` : '';
  const normalizedArrivalRunway = normalizedRunway;
  const approachOptions = catalog.approaches
    .filter((item) => {
      if (!normalizedArrivalRunway) return true;
      return item.variants.some((variant) => normalizeRunwayText(variant.runwayIdent) === normalizedArrivalRunway);
    })
    .flatMap((item) => {
      const variants = item.variants.filter((variant) => !normalizedArrivalRunway || normalizeRunwayText(variant.runwayIdent) === normalizedArrivalRunway);
      return variants.map((variant) => ({
        key: `${item.name}::${variant.variantKey}`,
        label: variant.transitionName ? `${item.name} via ${variant.transitionName}` : item.name,
        selection: procedureSelectionFromVariant(item, variant),
      }));
    });
  const selectedApproachKey = approach?.name ? `${approach.name}::${approach.variantKey ?? ''}` : '';

  if (!open) return null;

  const applyProcedure = (nextProcedure: NavdataProcedureSummary | null) => {
    if (!nextProcedure) {
      onPatch(side === 'departure' ? { departureSid: null } : { arrivalStar: null });
      return;
    }
    const recommended = findRecommendedProcedure([nextProcedure], routeText, procedureRole, departureIcao, arrivalIcao);
    const selection = procedureSelectionFromVariant(nextProcedure, recommended?.variant ?? nextProcedure.variants[0] ?? null);
    onPatch(
      side === 'departure'
        ? { departureSid: selection, departureRunway: selection.runwayIdent ?? runway }
        : { arrivalStar: selection, arrivalRunway: selection.runwayIdent ?? runway }
    );
  };

  const applyTransition = (selection: DispatchProcedureSelection | null) => {
    onPatch(
      side === 'departure'
        ? { departureSid: selection, departureRunway: selection?.runwayIdent ?? runway }
        : { arrivalStar: selection, arrivalRunway: selection?.runwayIdent ?? runway }
    );
  };

  const applyRunway = (ident: string) => {
    if (side === 'departure') {
      onPatch({ departureRunway: ident });
      return;
    }
    const recommendedApproach = findRecommendedApproach(catalog.approaches, ident);
    onPatch({
      arrivalRunway: ident,
      arrivalApproach: recommendedApproach ? procedureSelectionFromProcedure(recommendedApproach, ident) : null,
    });
  };

  return (
    <section className="quick-dispatch-overlay quick-dispatch-overlay--procedure pointer-events-auto overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
      <div className="border-b border-white/[0.07] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">
              {side === 'departure' ? copy.navdata.procedureSelector.departureTitle : copy.navdata.procedureSelector.arrivalTitle}
            </div>
            <div className="mt-1 text-[13px] font-medium text-white">
              {side === 'departure'
                ? copy.navdata.procedureSelector.departureDescription
                : copy.navdata.procedureSelector.arrivalDescription}
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
            {copy.common.actions.close}
          </button>
        </div>
      </div>

      <div className={cn('grid min-h-[360px]', side === 'departure' ? 'grid-cols-[108px_minmax(0,1fr)_150px]' : 'grid-cols-[96px_minmax(0,1fr)_132px_132px]')}>
        <div className="border-r border-white/[0.07] bg-black/20 p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">{copy.navdata.procedureSelector.runway}</div>
          <div className="max-h-[314px] space-y-1 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {catalog.loading ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">{copy.navdata.procedureSelector.loading}</div> : null}
            {!catalog.loading && catalog.runways.length === 0 ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">{copy.navdata.procedureSelector.noRunway}</div> : null}
            {catalog.runways.map((item) => (
              <button
                key={item.ident}
                type="button"
                onClick={() => applyRunway(item.ident)}
                className={cn(
                  'grid w-full grid-cols-[minmax(0,1fr)] rounded-[7px] border px-2 py-2 text-left transition-colors',
                  runway === item.ident ? 'border-[#FF6363]/34 bg-[#FF6363]/10 text-white' : 'border-white/[0.06] bg-white/[0.02] text-[#9aa3af] hover:border-[#FF6363]/22 hover:bg-[#FF6363]/[0.05]'
                )}
              >
                <span className="flex items-center justify-between gap-1.5">
                  <span className="font-mono text-[10px]">{item.ident}</span>
                  {item.operationStatus ? (
                    <span
                      className={cn(
                        'rounded-[4px] border px-1 py-0.5 font-mono text-[7px] font-semibold uppercase tracking-[0.04em]',
                        item.operationStatus === 'departure' || item.operationStatus === 'arrival' || item.operationStatus === 'both'
                          ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                          : 'border-red-400/25 bg-red-500/12 text-red-300'
                      )}
                      title={item.operationSource === 'vatsim_atis' ? 'VATSIM ATIS' : undefined}
                    >
                      {item.operationStatus === 'departure' ? 'DEP' : item.operationStatus === 'arrival' ? 'ARR' : item.operationStatus === 'both' ? 'DEP/ARR' : 'NOT USED'}
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 font-mono text-[8px] text-[#69707d]">{item.heading != null ? `${Math.round(item.heading)}°` : '--'}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 border-r border-white/[0.07] p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">{side === 'departure' ? 'SID' : 'STAR'}</div>
          <div className="max-h-[314px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {catalog.loading ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.navdata.procedureSelector.loadingProcedures}</div> : null}
            {!catalog.loading && availableProcedures.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.navdata.procedureSelector.noProcedure}</div> : null}
            {availableProcedures.map((item) => {
              const recommended = findRecommendedProcedure([item], routeText, procedureRole, departureIcao, arrivalIcao);
              return (
                <button
                  key={item.name}
                  type="button"
                  onClick={() => applyProcedure(item)}
                  className={cn(
                    'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                    procedure?.name === item.name ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-[11px] text-white">{item.name}</span>
                    <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">
                      {recommended?.variant.transitionName
                        ? format(copy.navdata.procedureSelector.via, { name: recommended.variant.transitionName })
                        : `${item.variants.length} ${copy.navdata.procedureSelector.variants}`}
                    </span>
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">
                    {recommended ? copy.navdata.procedureSelector.recommended : copy.common.actions.select}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0 border-r border-white/[0.07] p-2">
          <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">{copy.navdata.procedureSelector.transition}</div>
          <div className="max-h-[314px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {!activeProcedure ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.navdata.procedureSelector.selectProcedure}</div> : null}
            {transitionOptions.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => applyTransition(option.selection)}
                className={cn(
                  'grid w-full min-w-0 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                  selectedTransitionKey === option.key ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                )}
              >
                <span className="truncate font-mono text-[10px] text-white">{option.label}</span>
                <span className="mt-0.5 truncate text-[8px] text-[#7f8794]">
                  {option.selection.runwayIdent ? `RWY ${option.selection.runwayIdent}` : copy.navdata.procedureSelector.common}
                </span>
              </button>
            ))}
          </div>
        </div>

        {side === 'arrival' ? (
          <div className="min-w-0 p-2">
            <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">{copy.navdata.procedureSelector.approach}</div>
            <div className="max-h-[314px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
              {!runway ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.navdata.procedureSelector.selectRunwayFirst}</div> : null}
              {runway && !catalog.loading && approachOptions.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.navdata.procedureSelector.noApproach}</div> : null}
              {runway
                ? approachOptions.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => onPatch({ arrivalApproach: option.selection })}
                      className={cn(
                        'grid w-full min-w-0 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                        selectedApproachKey === option.key ? 'border-[#FF6363]/34 bg-[#FF6363]/10' : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                      )}
                    >
                      <span className="truncate font-mono text-[10px] text-white">{option.label}</span>
                      <span className="mt-0.5 truncate text-[8px] text-[#7f8794]">
                        {option.selection.runwayIdent ? `RWY ${option.selection.runwayIdent}` : copy.navdata.procedureSelector.procedure}
                      </span>
                    </button>
                  ))
                : null}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
