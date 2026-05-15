import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { isArrivingPhase } from '@/features/acars/lib/phase';
import { triggerPirepScoring, uploadPirepWithFallback } from '@/features/pireps/api';
import { buildVamsysPirepPayload } from '@/features/pireps/lib/vamsysPayload';
import { useAuthStore } from '@/stores/auth';
import type { DispatchedFlight } from '@/stores/dispatch';
import type { FlightData, FlightEvent } from '@/stores/flight';
import type { PublicPilot } from '@/types/auth';

const PIREP_FOCUS_STORAGE_KEY = 'ciallo_pirep_focus_id';
const ACARS_SUMMARY_STATE_KEY = 'ciallo_acars_summary_state';

function readAcarsSummaryState(flightId: string | null | undefined) {
  if (!flightId) return null;
  try {
    const raw = sessionStorage.getItem(ACARS_SUMMARY_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { flightId?: string; deadlineAt?: number; cancelled?: boolean };
    if (parsed.flightId !== flightId) return null;
    return {
      deadlineAt: typeof parsed.deadlineAt === 'number' ? parsed.deadlineAt : null,
      cancelled: parsed.cancelled === true,
    };
  } catch {
    return null;
  }
}

function writeAcarsSummaryState(flightId: string | null | undefined, state: { deadlineAt: number | null; cancelled: boolean }) {
  if (!flightId) return;
  try {
    sessionStorage.setItem(
      ACARS_SUMMARY_STATE_KEY,
      JSON.stringify({
        flightId,
        deadlineAt: state.deadlineAt,
        cancelled: state.cancelled,
      })
    );
  } catch {
    // ignore session storage failures
  }
}

function clearAcarsSummaryState() {
  try {
    sessionStorage.removeItem(ACARS_SUMMARY_STATE_KEY);
  } catch {
    // ignore session storage failures
  }
}

type UseAcarsSummaryUploadParams = {
  token: string | null;
  flightData: FlightData | null;
  events: FlightEvent[];
  pilot: PublicPilot | null;
  dispatch: DispatchedFlight | null;
  isTracking: boolean;
  acarsPhase: string;
  stopFlight: () => Promise<FlightData | null>;
  clearSession: () => void;
  clearDispatch: () => void;
  resetAcars: () => void;
  resetRouteOverlay: () => void;
  setCurrentAirportIcao: (icao: string) => void;
  navigateToPireps: () => void;
  onResetDispatchUi: () => void;
};

export function useAcarsSummaryUpload({
  token,
  flightData,
  events,
  pilot,
  dispatch,
  isTracking,
  acarsPhase,
  stopFlight,
  clearSession,
  clearDispatch,
  resetAcars,
  resetRouteOverlay,
  setCurrentAirportIcao,
  navigateToPireps,
  onResetDispatchUi,
}: UseAcarsSummaryUploadParams) {
  const initialSummaryState = readAcarsSummaryState(flightData?.id);
  const [showAcarsSummary, setShowAcarsSummary] = useState(() => Boolean(flightData && !isTracking));
  const [uploadingPirep, setUploadingPirep] = useState(false);
  const [uploadMessage, setUploadMessage] = useState('');
  const [uploadSuccessModalOpen, setUploadSuccessModalOpen] = useState(false);
  const [uploadedPirepId, setUploadedPirepId] = useState<string | null>(null);
  const [autoUploadCountdown, setAutoUploadCountdown] = useState(() =>
    initialSummaryState?.deadlineAt ? Math.max(0, Math.ceil((initialSummaryState.deadlineAt - Date.now()) / 1000)) : 60
  );
  const [autoUploadCancelled, setAutoUploadCancelled] = useState(() => initialSummaryState?.cancelled ?? false);
  const autoStopInFlightRef = useRef(false);

  const resetSummaryUpload = useCallback(() => {
    clearAcarsSummaryState();
    setShowAcarsSummary(false);
    setUploadMessage('');
    setUploadSuccessModalOpen(false);
    setUploadedPirepId(null);
    setAutoUploadCancelled(false);
    setAutoUploadCountdown(60);
  }, []);

  const handleUploadPirep = useCallback(async () => {
    if (!flightData) {
      setUploadMessage('没有可上传的飞行日志。');
      return;
    }
    const uploadToken = (useAuthStore.getState().token ?? token ?? '').trim();
    if (!uploadToken) {
      setUploadMessage('未登录，无法上传 PIREP。');
      return;
    }

    setUploadingPirep(true);
    setUploadMessage('');
    try {
      const pirepPayload = buildVamsysPirepPayload({
        flightData,
        events,
        pilot,
        dispatch,
      });

      const response = await uploadPirepWithFallback(uploadToken, pirepPayload);

      const nextId = response?.pirep?.id;
      setUploadedPirepId(nextId == null ? null : String(nextId));
      if (nextId != null) {
        void triggerPirepScoring(uploadToken, nextId).catch((scoreError) => {
          console.error('PIREP scoring trigger failed', {
            pirepId: nextId,
            error: scoreError,
          });
        });
      }
      clearAcarsSummaryState();
      clearDispatch();
      resetAcars();
      onResetDispatchUi();
      resetRouteOverlay();
      if (response.current_airport_icao) {
        setCurrentAirportIcao(response.current_airport_icao);
      }
      setUploadSuccessModalOpen(true);
      setUploadMessage('');
    } catch (error) {
      const detail = (() => {
        if (error instanceof ApiError) {
          if (error.status === 401) return `登录状态已失效，请重新登录后再提交。${error.message ? ` ${error.message}` : ''} (HTTP 401)`;
          return `${error.message} (HTTP ${error.status})`;
        }
        if (error instanceof Error) {
          const firstStackLine = error.stack?.split('\n')[0]?.trim();
          return firstStackLine ? `${error.message} | ${firstStackLine}` : error.message;
        }
        try {
          const json = JSON.stringify(error);
          if (json && json !== '{}') return json;
        } catch {
          // ignore stringify failures
        }
        return String(error);
      })();

      console.error('PIREP upload failed', {
        error,
        dispatchId: dispatch?.dispatchId ?? null,
        flightNumber: flightData.flight_number ?? dispatch?.selectedFlight.flightNumber ?? null,
        departure: flightData.departure_icao ?? dispatch?.departureIcao ?? null,
        arrival: flightData.arrival_icao ?? dispatch?.arrivalIcao ?? null,
      });
      setUploadMessage(`PIREP 上传失败：${detail}`);
    } finally {
      setUploadingPirep(false);
    }
  }, [
    clearDispatch,
    dispatch,
    events,
    flightData,
    onResetDispatchUi,
    pilot,
    resetAcars,
    resetRouteOverlay,
    setCurrentAirportIcao,
    token,
  ]);

  const handleCancelAutoUpload = useCallback(() => {
    setAutoUploadCancelled(true);
    writeAcarsSummaryState(flightData?.id, { deadlineAt: null, cancelled: true });
  }, [flightData?.id]);

  const handleCloseUploadSuccessModal = useCallback(() => {
    setUploadSuccessModalOpen(false);
    clearAcarsSummaryState();
    clearSession();
    if (uploadedPirepId) {
      try {
        localStorage.setItem(PIREP_FOCUS_STORAGE_KEY, uploadedPirepId);
      } catch {
        // ignore storage failures
      }
    }
    navigateToPireps();
  }, [clearSession, navigateToPireps, uploadedPirepId]);

  const summaryVisible = !!flightData && !isTracking && showAcarsSummary;

  useEffect(() => {
    if (!isTracking || !flightData) return;
    if (autoStopInFlightRef.current) return;
    if (!isArrivingPhase(flightData.phase) && !isArrivingPhase(acarsPhase)) return;

    autoStopInFlightRef.current = true;
    void (async () => {
      try {
        const stoppedData = await stopFlight();
        if (stoppedData) {
          const deadlineAt = Date.now() + 60_000;
          writeAcarsSummaryState(stoppedData.id, { deadlineAt, cancelled: false });
          setShowAcarsSummary(true);
          setAutoUploadCountdown(60);
          setAutoUploadCancelled(false);
          setUploadMessage('');
        }
      } finally {
        autoStopInFlightRef.current = false;
      }
    })();
  }, [acarsPhase, flightData, isTracking, stopFlight]);

  useEffect(() => {
    if (!flightData || isTracking || showAcarsSummary) return;
    setShowAcarsSummary(true);
    const stored = readAcarsSummaryState(flightData.id);
    if (stored?.cancelled) {
      setAutoUploadCancelled(true);
      return;
    }
    if (stored?.deadlineAt) {
      setAutoUploadCountdown(Math.max(0, Math.ceil((stored.deadlineAt - Date.now()) / 1000)));
    }
  }, [flightData, isTracking, showAcarsSummary]);

  useEffect(() => {
    if (!summaryVisible || autoUploadCancelled || uploadingPirep || uploadSuccessModalOpen) return;
    if (autoUploadCountdown <= 0) return;
    const timer = window.setTimeout(() => {
      setAutoUploadCountdown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoUploadCancelled, autoUploadCountdown, summaryVisible, uploadSuccessModalOpen, uploadingPirep]);

  useEffect(() => {
    if (!summaryVisible || autoUploadCancelled || uploadingPirep || uploadSuccessModalOpen) return;
    if (autoUploadCountdown !== 0) return;
    setAutoUploadCountdown(-1);
    void handleUploadPirep();
  }, [autoUploadCancelled, autoUploadCountdown, handleUploadPirep, summaryVisible, uploadSuccessModalOpen, uploadingPirep]);

  useEffect(() => {
    if (!uploadSuccessModalOpen) return;
    const timer = window.setTimeout(handleCloseUploadSuccessModal, 1200);
    return () => window.clearTimeout(timer);
  }, [handleCloseUploadSuccessModal, uploadSuccessModalOpen]);

  return {
    summaryVisible,
    uploadingPirep,
    uploadMessage,
    uploadSuccessModalOpen,
    autoUploadCountdown,
    autoUploadCancelled,
    handleUploadPirep,
    handleCancelAutoUpload,
    handleCloseUploadSuccessModal,
    resetSummaryUpload,
  };
}
