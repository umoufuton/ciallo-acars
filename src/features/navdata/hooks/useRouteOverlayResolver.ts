import { useCallback, useEffect, useRef, useState } from 'react';
import type { DispatchProcedureSelection, DispatchedFlight } from '@/stores/dispatch';
import { resolvedRouteHasDrawablePath } from '@/features/maps/lib/routeOverlay';
import { resolveNavdataStructuredRoute } from '@/features/navdata/api';
import type {
  NavdataProcedureSummary,
  NavdataProcedureVariant,
  NavdataResolvedRoute,
  NavdataRouteOverlayState,
  NavdataRouteSegment,
  NavdataStructuredRoutePayload,
  ProcedureCatalogState,
} from '@/features/navdata/types';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

function normalizeRouteTokenForNavdata(token: string) {
  return token.trim().toUpperCase().replace(/\/.*$/, '').replace(/[^A-Z0-9]/g, '');
}

function procedureSelectionFromVariant(procedure: NavdataProcedureSummary, variant?: NavdataProcedureVariant | null): DispatchProcedureSelection {
  return {
    name: procedure.name.toUpperCase(),
    transitionName: variant?.transitionName ?? null,
    runwayIdent: variant?.runwayIdent ?? null,
    variantKey: variant?.variantKey ?? null,
  };
}

function routeBodyForStructuredResolver(
  routeText: string | null | undefined,
  departureIcao?: string | null,
  arrivalIcao?: string | null,
  sid?: DispatchProcedureSelection | null,
  star?: DispatchProcedureSelection | null
) {
  const dep = normalizeIcao(departureIcao);
  const arr = normalizeIcao(arrivalIcao);
  const tokens = (routeText ?? '')
    .toUpperCase()
    .split(/\s+/)
    .map((token) => normalizeRouteTokenForNavdata(token))
    .filter(Boolean);
  while (tokens[0] === dep) tokens.shift();
  while (tokens[tokens.length - 1] === arr) tokens.pop();
  for (const token of [sid?.name, sid?.transitionName].map((value) => normalizeRouteTokenForNavdata(value ?? '')).filter(Boolean)) {
    if (tokens[0] === token) tokens.shift();
  }
  for (const token of [star?.name, star?.transitionName].map((value) => normalizeRouteTokenForNavdata(value ?? '')).filter(Boolean)) {
    if (tokens[tokens.length - 1] === token) tokens.pop();
  }
  return tokens.join(' ');
}

function navdataStructuredPayloadFromDispatch(dispatch: DispatchedFlight | null | undefined, routeText?: string | null): NavdataStructuredRoutePayload | null {
  if (!dispatch) return null;
  const departure = normalizeIcao(dispatch.departureIcao);
  const arrival = normalizeIcao(dispatch.arrivalIcao);
  if (departure.length !== 4 || arrival.length !== 4 || departure === arrival) return null;
  const sid = dispatch.departureSid
    ? {
        ...dispatch.departureSid,
        runwayIdent: dispatch.departureSid.runwayIdent ?? null,
      }
    : null;
  const star = dispatch.arrivalStar
    ? {
        ...dispatch.arrivalStar,
        runwayIdent: dispatch.arrivalStar.runwayIdent ?? null,
      }
    : null;
  return {
    departure,
    arrival,
    route: routeBodyForStructuredResolver(routeText ?? dispatch.route, departure, arrival, sid, star),
    sid,
    star,
    approach: dispatch.arrivalApproach ?? null,
  };
}

function navdataStructuredRouteKey(dispatch: DispatchedFlight | null | undefined, routeText?: string | null) {
  const payload = navdataStructuredPayloadFromDispatch(dispatch, routeText);
  return payload ? JSON.stringify(payload) : null;
}

function procedureSelectionFromResolvedSegment(
  segment: NavdataRouteSegment | null | undefined,
  catalog: NavdataProcedureSummary[],
  role: 'sid' | 'star'
): DispatchProcedureSelection | null {
  const name = normalizeRouteTokenForNavdata(segment?.name ?? '');
  if (!segment || !name) return null;
  const procedure = catalog.find((item) => normalizeRouteTokenForNavdata(item.name) === name) ?? null;
  const anchorPoint = role === 'sid' ? segment.points[segment.points.length - 1] : segment.points[0];
  const transitionName = normalizeRouteTokenForNavdata(anchorPoint?.ident ?? '');
  if (procedure) {
    const variant =
      procedure.variants.find((item) => normalizeRouteTokenForNavdata(item.transitionName ?? '') === transitionName) ??
      procedure.variants.find((item) =>
        role === 'sid'
          ? normalizeRouteTokenForNavdata(item.lastFix ?? '') === transitionName
          : normalizeRouteTokenForNavdata(item.firstFix ?? '') === transitionName
      ) ??
      procedure.variants[0] ??
      null;
    return procedureSelectionFromVariant(procedure, variant);
  }

  return {
    name,
    transitionName: transitionName || null,
    runwayIdent: null,
    variantKey: null,
  };
}

function procedureSelectionsFromResolvedRoute(
  resolved: NavdataResolvedRoute,
  departureProcedures: ProcedureCatalogState,
  arrivalProcedures: ProcedureCatalogState
): Partial<DispatchedFlight> {
  const sidSegment = resolved.segments.find((segment) => segment.kind.toUpperCase() === 'SID') ?? null;
  const starSegment = [...resolved.segments].reverse().find((segment) => segment.kind.toUpperCase() === 'STAR') ?? null;
  const departureSid = procedureSelectionFromResolvedSegment(sidSegment, departureProcedures.sids, 'sid');
  const arrivalStar = procedureSelectionFromResolvedSegment(starSegment, arrivalProcedures.stars, 'star');
  const patch: Partial<DispatchedFlight> = {};
  if (departureSid) {
    patch.departureSid = departureSid;
    if (departureSid.runwayIdent) patch.departureRunway = departureSid.runwayIdent;
  }
  if (arrivalStar) {
    patch.arrivalStar = arrivalStar;
    if (arrivalStar.runwayIdent) patch.arrivalRunway = arrivalStar.runwayIdent;
  }
  return patch;
}

function fillMissingProcedureSelections(
  current: DispatchedFlight,
  inferredPatch: Partial<DispatchedFlight>
): Partial<DispatchedFlight> {
  const patch: Partial<DispatchedFlight> = {};
  if (!current.departureSid && inferredPatch.departureSid) {
    patch.departureSid = inferredPatch.departureSid;
    if (!current.departureRunway && inferredPatch.departureRunway) {
      patch.departureRunway = inferredPatch.departureRunway;
    }
  }
  if (!current.arrivalStar && inferredPatch.arrivalStar) {
    patch.arrivalStar = inferredPatch.arrivalStar;
    if (!current.arrivalRunway && inferredPatch.arrivalRunway) {
      patch.arrivalRunway = inferredPatch.arrivalRunway;
    }
  }
  return patch;
}

function dispatchProcedurePatchChanged(current: DispatchedFlight, missingPatch: Partial<DispatchedFlight>) {
  const currentSidKey = JSON.stringify(current.departureSid ?? null);
  const nextSidKey = JSON.stringify(missingPatch.departureSid ?? current.departureSid ?? null);
  const currentStarKey = JSON.stringify(current.arrivalStar ?? null);
  const nextStarKey = JSON.stringify(missingPatch.arrivalStar ?? current.arrivalStar ?? null);
  return (
    currentSidKey !== nextSidKey ||
    currentStarKey !== nextStarKey ||
    (missingPatch.departureRunway != null && missingPatch.departureRunway !== current.departureRunway) ||
    (missingPatch.arrivalRunway != null && missingPatch.arrivalRunway !== current.arrivalRunway)
  );
}

export function useRouteOverlayResolver({
  dispatch,
  departureProcedures,
  arrivalProcedures,
  getCurrentDispatch,
  isDispatchLocked,
  onApplyDispatch,
  onPersistDispatch,
}: {
  dispatch: DispatchedFlight | null;
  departureProcedures: ProcedureCatalogState;
  arrivalProcedures: ProcedureCatalogState;
  getCurrentDispatch: () => DispatchedFlight | null;
  isDispatchLocked: () => boolean;
  onApplyDispatch: (dispatch: DispatchedFlight) => void;
  onPersistDispatch?: (dispatch: DispatchedFlight) => void;
}) {
  const [routeOverlay, setRouteOverlay] = useState<NavdataRouteOverlayState>({
    status: 'idle',
    key: null,
    resolved: null,
    error: null,
  });
  const routeOverlayCacheRef = useRef<globalThis.Map<string, NavdataResolvedRoute>>(new globalThis.Map());
  const routeOverlayRequestRef = useRef(0);

  const resetRouteOverlay = useCallback(() => {
    setRouteOverlay({ status: 'idle', key: null, resolved: null, error: null });
  }, []);

  const applyInferredProcedurePatch = useCallback(
    (sourceDispatch: DispatchedFlight | null | undefined, resolved: NavdataResolvedRoute) => {
      const inferredPatch = procedureSelectionsFromResolvedRoute(resolved, departureProcedures, arrivalProcedures);
      if (Object.keys(inferredPatch).length === 0 || isDispatchLocked()) return;

      const current = getCurrentDispatch();
      if (!current?.localOnly || sourceDispatch?.id !== current.id) return;

      const missingPatch = fillMissingProcedureSelections(current, inferredPatch);
      if (!dispatchProcedurePatchChanged(current, missingPatch)) return;

      const patchedDispatch = {
        ...current,
        ...missingPatch,
      };
      onApplyDispatch(patchedDispatch);
      onPersistDispatch?.(patchedDispatch);
    },
    [arrivalProcedures, departureProcedures, getCurrentDispatch, isDispatchLocked, onApplyDispatch, onPersistDispatch]
  );

  const resolveRouteOverlay = useCallback(async (routeText?: string, dispatchOverride?: DispatchedFlight | null) => {
    const sourceDispatch = dispatchOverride ?? getCurrentDispatch();
    const payload = navdataStructuredPayloadFromDispatch(sourceDispatch, routeText);
    const key = payload ? JSON.stringify(payload) : null;
    if (!key || !payload) {
      resetRouteOverlay();
      return;
    }

    const cached = routeOverlayCacheRef.current.get(key);
    if (cached) {
      setRouteOverlay({ status: 'resolved', key, resolved: cached, error: null });
      applyInferredProcedurePatch(sourceDispatch, cached);
      return;
    }

    const requestId = routeOverlayRequestRef.current + 1;
    routeOverlayRequestRef.current = requestId;
    setRouteOverlay({ status: 'resolving', key, resolved: null, error: null });

    try {
      const resolved = await resolveNavdataStructuredRoute(payload);
      routeOverlayCacheRef.current.set(key, resolved);
      if (routeOverlayRequestRef.current === requestId) {
        setRouteOverlay({ status: 'resolved', key, resolved, error: null });
        applyInferredProcedurePatch(sourceDispatch, resolved);
      }
    } catch (error) {
      if (routeOverlayRequestRef.current === requestId) {
        setRouteOverlay({
          status: 'error',
          key,
          resolved: null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }, [applyInferredProcedurePatch, getCurrentDispatch, resetRouteOverlay]);

  useEffect(() => {
    if (!dispatch?.localOnly || !dispatch.route) {
      setRouteOverlay((current) => (current.status === 'idle' ? current : { status: 'idle', key: null, resolved: null, error: null }));
      return;
    }

    const key = navdataStructuredRouteKey(dispatch);
    if (!key || routeOverlay.key === key) return;
    if (routeOverlay.status === 'resolving') return;
    const cached = routeOverlayCacheRef.current.get(key);
    if (cached) {
      setRouteOverlay({ status: 'resolved', key, resolved: cached, error: null });
    }
  }, [dispatch, routeOverlay.key, routeOverlay.status]);

  useEffect(() => {
    if (!dispatch?.localOnly || !dispatch.route) return;
    const key = navdataStructuredRouteKey(dispatch);
    if (!key || routeOverlay.key === key || routeOverlay.status === 'resolving') return;
    void resolveRouteOverlay(undefined, dispatch);
  }, [
    dispatch?.arrivalApproach,
    dispatch?.arrivalIcao,
    dispatch?.arrivalRunway,
    dispatch?.arrivalStar,
    dispatch?.departureIcao,
    dispatch?.departureRunway,
    dispatch?.departureSid,
    dispatch?.localOnly,
    dispatch?.route,
    dispatch,
    resolveRouteOverlay,
    routeOverlay.key,
    routeOverlay.status,
  ]);

  const activeRouteOverlayKey = navdataStructuredRouteKey(dispatch);
  const activeResolvedRoute =
    routeOverlay.status === 'resolved' && routeOverlay.key === activeRouteOverlayKey && resolvedRouteHasDrawablePath(routeOverlay.resolved)
      ? routeOverlay.resolved
      : null;

  return {
    routeOverlay,
    activeRouteOverlayKey,
    activeResolvedRoute,
    resolveRouteOverlay,
    resetRouteOverlay,
  };
}
