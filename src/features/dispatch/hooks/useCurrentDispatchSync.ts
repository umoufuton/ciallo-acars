import { useCallback, useEffect, useRef } from 'react';
import { ApiError } from '@/lib/api';
import {
  createCurrentDispatch,
  deleteDispatchAtEndpoint,
  fetchCurrentDispatch,
  lockCurrentDispatch,
  updateCurrentDispatch,
} from '@/features/dispatch/api';
import {
  dispatchDeleteEndpoint,
  dispatchMutationBody,
  dispatchScopeFor,
  isLockedDispatchIdentityPatch,
  mergeRemoteDispatch,
  toDispatchedFlight,
  unwrapDispatch,
} from '@/features/dispatch/lib/currentDispatch';
import type { DispatchedFlight } from '@/stores/dispatch';

type Notice = {
  title: string;
  body: string;
};

type UseCurrentDispatchSyncParams = {
  token: string | null;
  setDispatch: (dispatch: DispatchedFlight) => void;
  setCurrentAirportIcao: (icao: string | null) => void;
  getCurrentDispatch: () => DispatchedFlight | null;
  isSessionLocked: () => boolean;
  onNotice: (notice: Notice) => void;
};

export function useCurrentDispatchSync({
  token,
  setDispatch,
  setCurrentAirportIcao,
  getCurrentDispatch,
  isSessionLocked,
  onNotice,
}: UseCurrentDispatchSyncParams) {
  const dispatchPatchTimerRef = useRef<number | null>(null);

  const clearPendingPatch = useCallback(() => {
    if (dispatchPatchTimerRef.current == null) return;
    window.clearTimeout(dispatchPatchTimerRef.current);
    dispatchPatchTimerRef.current = null;
  }, []);

  const applyRemoteAirport = useCallback((icao: string | null | undefined) => {
    if (icao) setCurrentAirportIcao(icao);
  }, [setCurrentAirportIcao]);

  const persistDraft = useCallback(async (flight: DispatchedFlight) => {
    if (!token || !flight.dispatchId || flight.dispatchStatus === 'IN_PROGRESS') return null;
    const response = await updateCurrentDispatch(
      token,
      dispatchMutationBody(flight, {
        status: flight.dispatchStatus ?? 'DRAFT',
        replace_dispatch_payload: true,
      })
    );
    const current = unwrapDispatch(response);
    applyRemoteAirport(current.currentAirportIcao);
    return current;
  }, [applyRemoteAirport, token]);

  const persistRouteOverlayDispatch = useCallback((patchedDispatch: DispatchedFlight) => {
    void persistDraft(patchedDispatch).catch(() => undefined);
  }, [persistDraft]);

  const createRemoteDraft = useCallback(async (draft: DispatchedFlight) => {
    if (!token) return draft;
    const response = await createCurrentDispatch(token, dispatchMutationBody(draft, { status: 'DRAFT' }));
    const current = unwrapDispatch(response);
    applyRemoteAirport(current.currentAirportIcao);
    const merged = mergeRemoteDispatch(draft, current.dispatch);
    setDispatch(merged);
    return merged;
  }, [applyRemoteAirport, setDispatch, token]);

  const updateLocalDispatch = useCallback((patch: Partial<DispatchedFlight>) => {
    const current = getCurrentDispatch();
    if (!current?.localOnly) return;
    const sessionLocked = isSessionLocked() || current.dispatchStatus === 'IN_PROGRESS';
    const identityPatch = isLockedDispatchIdentityPatch(patch);
    if (sessionLocked && identityPatch && current.localDispatchSource !== 'quick') return;
    const nextDispatch = {
      ...current,
      ...patch,
    };
    setDispatch(nextDispatch);
    if (!token || !nextDispatch.dispatchId || sessionLocked || nextDispatch.dispatchStatus === 'IN_PROGRESS') return;
    clearPendingPatch();
    dispatchPatchTimerRef.current = window.setTimeout(() => {
      dispatchPatchTimerRef.current = null;
      void persistDraft(nextDispatch).catch((error) => {
        if (error instanceof ApiError && error.status === 409) {
          onNotice({
            title: '签派已锁定',
            body: '这条签派已经进入执飞流程，服务端不再接受草稿修改。',
          });
        }
      });
    }, 450);
  }, [clearPendingPatch, getCurrentDispatch, isSessionLocked, onNotice, persistDraft, setDispatch, token]);

  const lockDispatchBeforeStart = useCallback(async (flight: DispatchedFlight) => {
    if (!token || !flight.dispatchId || flight.dispatchStatus === 'IN_PROGRESS') return flight;
    clearPendingPatch();
    await persistDraft(flight);
    const response = await lockCurrentDispatch(token, {
      dispatch_id: flight.dispatchId,
      dispatch_scope: dispatchScopeFor(flight),
      airline_membership_id: flight.airlineMembershipId ?? null,
    });
    const current = unwrapDispatch(response);
    applyRemoteAirport(current.currentAirportIcao);
    const lockedDispatch = mergeRemoteDispatch(flight, current.dispatch);
    setDispatch(lockedDispatch);
    return lockedDispatch;
  }, [applyRemoteAirport, clearPendingPatch, persistDraft, setDispatch, token]);

  const deleteRemoteDispatch = useCallback(async (flight: DispatchedFlight | null) => {
    if (!token || !flight?.dispatchId) return;
    try {
      const response = await deleteDispatchAtEndpoint(token, dispatchDeleteEndpoint(flight));
      const currentAirport = response.current_airport_icao ?? response.data?.current_airport_icao ?? null;
      applyRemoteAirport(currentAirport);
    } catch {
      // Remote cleanup is best-effort; local UI should remain responsive.
    }
  }, [applyRemoteAirport, token]);

  useEffect(() => {
    return clearPendingPatch;
  }, [clearPendingPatch]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    const run = async () => {
      try {
        const dispatchResponse = await fetchCurrentDispatch(token);
        if (cancelled) return;

        const current = unwrapDispatch(dispatchResponse);
        applyRemoteAirport(current.currentAirportIcao);
        if (current.dispatch) setDispatch(toDispatchedFlight(current.dispatch));
      } catch {
        // Keep the dashboard usable even when this background source is unavailable.
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [applyRemoteAirport, setDispatch, token]);

  return {
    clearPendingPatch,
    createRemoteDraft,
    deleteRemoteDispatch,
    lockDispatchBeforeStart,
    persistDraft,
    persistRouteOverlayDispatch,
    updateLocalDispatch,
  };
}
