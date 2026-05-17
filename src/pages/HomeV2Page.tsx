import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { invoke } from '@tauri-apps/api/core';
import { useAuthStore } from '@/stores/auth';
import { useDispatchStore } from '@/stores/dispatch';
import { useFlightStore } from '@/stores/flight';
import { usePreferencesStore } from '@/stores/preferences';
import { useSimConnectStore } from '@/stores/simconnect';
import { useHomeV2UiStore } from '@/stores/homeV2Ui';
import { cn } from '@/lib/utils';
import { toRecord } from '@/lib/nestedRecords';
import { NoticeDialog } from '@/shared/ui/NoticeDialog';
import { AcarsSessionOverlays } from '@/features/acars/components/AcarsSessionOverlays';
import { HomeJourneyProgress, MissionDock } from '@/features/acars/components/MissionDock';
import { useAcarsEntryGate } from '@/features/acars/hooks/useAcarsEntryGate';
import { useLiveAcarsPositionReporter } from '@/features/acars/hooks/useLiveAcarsPositionReporter';
import { useHomeJourneyProgress } from '@/features/acars/hooks/useHomeJourneyProgress';
import { useAcarsSummaryUpload } from '@/features/acars/hooks/useAcarsSummaryUpload';
import { AirportSearchOverlay } from '@/features/dispatch/components/AirportSearchOverlay';
import { QuickDispatchHud } from '@/features/dispatch/components/QuickDispatchHud';
import { useCurrentDispatchSync } from '@/features/dispatch/hooks/useCurrentDispatchSync';
import { useDepartureRouteNetwork } from '@/features/dispatch/hooks/useDepartureRouteNetwork';
import { useHomeAirportSelection } from '@/features/dispatch/hooks/useHomeAirportSelection';
import { useRouteAvailability } from '@/features/dispatch/hooks/useRouteAvailability';
import { createLocalQuickDispatch, createLocalVccaDispatch, pickAirlineMembership, pickRouteOperatorCode } from '@/features/dispatch/lib/localDispatch';
import { normalizeFlightLevelText } from '@/features/dispatch/lib/routeRecords';
import { quickDispatchDockOffset } from '@/features/dispatch/lib/workspaceLayout';
import { AirlineOperationsMap } from '@/features/maps/components/AirlineOperationsMap';
import { useLiveAcarsTraffic } from '@/features/maps/hooks/useLiveAcarsTraffic';
import { useProcedureCatalogs } from '@/features/navdata/hooks/useProcedureCatalogs';
import { useRouteOverlayResolver } from '@/features/navdata/hooks/useRouteOverlayResolver';
import { fetchPirepsList, fetchPirepStats } from '@/features/pireps/api';
import { pickLatestPirepTimestamp } from '@/features/pireps/lib/pirepList';
import type { PirepStatsPayload } from '@/features/pireps/types';
import { useSimbriefDispatchImport } from '@/features/simbrief/hooks/useSimbriefDispatchImport';

type Notice = {
  id: string;
  title: string;
  body: string;
  tag: string;
  time: string;
};

const NOTICES: Notice[] = [
  {
    id: 'ops-001',
    title: '华东区域运行提示',
    body: '晚高峰时段建议预留额外滑行与放行时间。',
    tag: 'OPS',
    time: 'Today',
  },
  {
    id: 'fleet-001',
    title: '宽体机队排班更新',
    body: 'A359 与 B77W 长程任务注册号将动态调整。',
    tag: 'FLEET',
    time: 'Apr 28',
  },
  {
    id: 'event-001',
    title: '周末活动窗口开放',
    body: '香港方向预计有更完整管制覆盖。',
    tag: 'EVENT',
    time: 'Apr 27',
  },
  {
    id: 'training-001',
    title: '新人签派训练建议',
    body: '推荐优先选择两小时以内主干航线。',
    tag: 'TRAIN',
    time: 'Apr 26',
  },
];

function parseFlightLevelToFeet(value: string | null | undefined) {
  const normalized = normalizeFlightLevelText(value);
  const digits = normalized.startsWith('FL') ? normalized.slice(2) : normalized;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 35000;
  return parsed <= 600 ? parsed * 100 : parsed;
}

function formatFeetToFlightLevel(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return `FL${Math.round(value / 100)}`;
}

function formatUnknownError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;

    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      setSize({
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    };

    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateSize);
      observer.observe(node);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  return [ref, size] as const;
}

function isCruiseLevelLockedPhase(phase: string | null | undefined) {
  const normalized = phase?.trim().toUpperCase() ?? '';
  return ['CRUISING', 'STEP_CLIMB', 'STEPCLIMB', 'DESCENDING', 'APPROACHING', 'TAXIING_IN', 'TAXIINGIN', 'ARRIVING', 'ARRIVED'].includes(normalized);
}

function MapAdvisory({ advisory }: { advisory: Notice }) {
  return (
    <div className="codex-float-sheen pointer-events-auto flex w-[min(520px,calc(100vw-172px))] min-w-0 items-center overflow-hidden rounded-[8px] border border-[#2A2B2B]/90 bg-[#101010]/74 px-3 py-2.5 shadow-[0_14px_44px_rgba(0,0,0,0.34)] backdrop-blur-md">
      <div className="mr-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[#FF6363]/20 bg-[#FF6363]/8">
        <span className="h-1.5 w-1.5 rounded-full bg-[#FF6363] shadow-[0_0_12px_rgba(255,99,99,0.55)]" />
      </div>
      <div key={advisory.id} className="codex-advisory-swap min-w-0 flex-1">
        <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#9A9A9A]">
          Advisory // {advisory.tag} // {advisory.time}
        </div>
        <div className="mt-1 flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[11px] text-[#FEFEFE]">{advisory.title}</span>
          <span className="h-1 w-1 shrink-0 rounded-full bg-[#444]" />
          <span className="truncate text-[11px] text-[#A0A0A0]">{advisory.body}</span>
        </div>
      </div>
    </div>
  );
}

export function HomeV2Page() {
  const [homeShellRef, homeShellSize] = useElementSize<HTMLDivElement>();
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const account = useAuthStore((state) => state.account);
  const memberships = useAuthStore((state) => state.memberships);
  const updateAvatar = useAuthStore((state) => state.updateAvatar);
  const simbriefUsername = usePreferencesStore((state) => state.simbriefUsername);
  const dispatch = useDispatchStore((state) => state.dispatchedFlight);
  const acarsActivated = useDispatchStore((state) => state.acarsActivated);
  const setDispatch = useDispatchStore((state) => state.setDispatch);
  const clearDispatch = useDispatchStore((state) => state.clearDispatch);
  const setCurrentAirportIcao = useDispatchStore((state) => state.setCurrentAirportIcao);
  const activateAcars = useDispatchStore((state) => state.activateAcars);
  const resetAcars = useDispatchStore((state) => state.resetAcars);
  const simconnectStatus = useSimConnectStore((state) => state.status);
  const aircraftData = useSimConnectStore((state) => state.aircraftData);
  const isTracking = useFlightStore((state) => state.isTracking);
  const startFlight = useFlightStore((state) => state.startFlight);
  const stopFlight = useFlightStore((state) => state.stopFlight);
  const updatePlannedCruiseAltitude = useFlightStore((state) => state.updatePlannedCruiseAltitude);
  const clearSession = useFlightStore((state) => state.clearSession);
  const refreshStatus = useFlightStore((state) => state.refreshStatus);
  const events = useFlightStore((state) => state.events);
  const flightData = useFlightStore((state) => state.flightData);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingFlightCancel, setConfirmingFlightCancel] = useState(false);
  const quickDispatchHudOpen = useHomeV2UiStore((state) => state.quickDispatchHudOpen);
  const quickDispatchHudCollapsed = useHomeV2UiStore((state) => state.quickDispatchHudCollapsed);
  const quickDispatchWorkspaceTab = useHomeV2UiStore((state) => state.quickDispatchWorkspaceTab);
  const quickDispatchPreflight = useHomeV2UiStore((state) => state.quickDispatchPreflight);
  const setQuickDispatchHudOpen = useHomeV2UiStore((state) => state.setQuickDispatchHudOpen);
  const setQuickDispatchHudCollapsed = useHomeV2UiStore((state) => state.setQuickDispatchHudCollapsed);
  const setQuickDispatchPreflight = useHomeV2UiStore((state) => state.setQuickDispatchPreflight);
  const resetHomeDispatchUi = useHomeV2UiStore((state) => state.resetDispatchUi);
  const homeContentWidth = homeShellSize.width || 1440;
  const homeContentHeight = homeShellSize.height || 860;
  const localQuickDispatchActive = Boolean(dispatch?.localOnly) || quickDispatchPreflight;
  const acarsLogExpanded = useHomeV2UiStore((state) => state.acarsLogExpanded);
  const setAcarsLogExpanded = useHomeV2UiStore((state) => state.setAcarsLogExpanded);
  const [acarsStartNotice, setAcarsStartNotice] = useState<{ title: string; body: string } | null>(null);
  const [lastFlightTimestampMs, setLastFlightTimestampMs] = useState<number | null>(null);
  const [localPirepStats, setLocalPirepStats] = useState<PirepStatsPayload | null>(null);
  const simconnectReady = simconnectStatus === 'connected';
  const isDebugPilot = pilot?.username?.trim().toUpperCase() === 'CCA0002';
  const { departureProcedures, arrivalProcedures } = useProcedureCatalogs(dispatch);

  const {
    createRemoteDraft,
    deleteRemoteDispatch,
    lockDispatchBeforeStart,
    persistDraft,
    persistRouteOverlayDispatch,
    updateLocalDispatch: handleUpdateLocalDispatch,
  } = useCurrentDispatchSync({
    token,
    setDispatch,
    setCurrentAirportIcao,
    getCurrentDispatch: () => useDispatchStore.getState().dispatchedFlight,
    isSessionLocked: () => useDispatchStore.getState().acarsActivated || useFlightStore.getState().isTracking,
    onNotice: setAcarsStartNotice,
  });

  const {
    activeResolvedRoute,
    resolveRouteOverlay,
    resetRouteOverlay,
  } = useRouteOverlayResolver({
    dispatch,
    departureProcedures,
    arrivalProcedures,
    getCurrentDispatch: () => useDispatchStore.getState().dispatchedFlight,
    isDispatchLocked: () => useDispatchStore.getState().acarsActivated || useFlightStore.getState().isTracking,
    onApplyDispatch: setDispatch,
    onPersistDispatch: persistRouteOverlayDispatch,
  });

  const handleLocalDispatchRestored = useCallback(() => {
    setQuickDispatchPreflight(true);
    setQuickDispatchHudOpen(true);
    setQuickDispatchHudCollapsed(false);
  }, []);

  const handleAirportSelectionCleared = useCallback(() => {
    resetRouteOverlay();
    setQuickDispatchPreflight(false);
  }, [resetRouteOverlay]);

  const {
    departure,
    arrival,
    departureAirport,
    arrivalAirport,
    departureMetar,
    arrivalMetar,
    airportSearchRole,
    airportSearchQuery,
    airportSearchResults,
    airportSearchLoading,
    airportSearchError,
    openAirportSearch,
    setAirportSearchQuery,
    setAirportSearchRole,
    handleSelectAirport,
    handleMapAirportPick,
    handleClearAirport,
  } = useHomeAirportSelection({
    dispatch,
    localQuickDispatchActive,
    onLocalDispatchRestored: handleLocalDispatchRestored,
    onClearRouteDraft: handleAirportSelectionCleared,
  });
  const routeAvailability = useRouteAvailability(departureAirport, arrivalAirport);
  const departureRouteNetwork = useDepartureRouteNetwork(
    departureAirport,
    Boolean(departureAirport && !arrivalAirport && !dispatch && !localQuickDispatchActive && !acarsActivated && !isTracking)
  );

  const {
    handleImportSimbrief,
    setSimbriefNotice,
    simbriefImporting,
    simbriefNotice,
  } = useSimbriefDispatchImport({
    simbriefUsername,
    getCurrentDispatch: () => useDispatchStore.getState().dispatchedFlight,
    isSessionLocked: () => useDispatchStore.getState().acarsActivated || useFlightStore.getState().isTracking,
    setDispatch,
    resolveRouteOverlay: (routeText, nextDispatch) => {
      void resolveRouteOverlay(routeText, nextDispatch);
    },
    persistDraft,
  });

  const resetDispatchUiAfterPirepUpload = useCallback(() => {
    resetHomeDispatchUi();
  }, [resetHomeDispatchUi]);
  const navigateToPireps = useCallback(() => navigate('/pireps'), [navigate]);

  useEffect(() => {
    if (!token) {
      setLastFlightTimestampMs(null);
      setLocalPirepStats(null);
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        const response = await fetchPirepsList(token, 200);
        const root = toRecord(response);
        const rows = Array.isArray(root.data) ? root.data : [];
        const latestTimestamp = pickLatestPirepTimestamp(rows);
        if (!cancelled) setLastFlightTimestampMs(latestTimestamp);
        const statsResponse = await fetchPirepStats(token);
        if (!cancelled) setLocalPirepStats(statsResponse.stats ?? null);
      } catch {
        if (!cancelled) {
          setLastFlightTimestampMs(null);
          setLocalPirepStats(null);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const acarsPhase = flightData?.phase ?? (acarsActivated ? 'Preflight' : 'Standby');
  const cruiseLevelLocked = isCruiseLevelLockedPhase(acarsPhase);
  const {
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
  } = useAcarsSummaryUpload({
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
    onResetDispatchUi: resetDispatchUiAfterPirepUpload,
  });

  const {
    acarsEntryState,
    acarsStarting,
    dispatchLocked,
    setAcarsStarting,
    vccaMissingFields,
  } = useAcarsEntryGate({
    dispatch,
    departureAirport,
    aircraftData,
    simconnectReady,
    acarsActivated,
    isTracking,
    onMissingRequiredNotice: setAcarsStartNotice,
  });

  const {
    activeDistance,
    journeyProgress,
    journeyTelemetry,
  } = useHomeJourneyProgress({
    dispatch,
    departureAirport,
    arrivalAirport,
    resolvedRoute: activeResolvedRoute,
    flightData,
    aircraftData,
    acarsPhase,
    isTracking,
  });

  const welcomeName = pilot?.name || pilot?.username || 'Pilot';
  const currentAirport = pilot?.current_airport_icao || pilot?.location_airport_icao || '----';
  const lastFlightSince = useMemo(() => {
    if (lastFlightTimestampMs == null) return '还未执飞过航班';
    const diff = Date.now() - lastFlightTimestampMs;
    if (!Number.isFinite(diff) || diff < 0) return '刚刚';
    const dayMs = 24 * 60 * 60 * 1000;
    if (diff < dayMs) {
      const hours = Math.max(1, Math.floor(diff / (60 * 60 * 1000)));
      return `${hours}小时前`;
    }
    const days = Math.max(1, Math.floor(diff / dayMs));
    return `${days}天前`;
  }, [lastFlightTimestampMs]);
  useEffect(() => {
    if (!acarsActivated && !isTracking) {
      setAcarsLogExpanded(false);
    }
  }, [acarsActivated, isTracking]);

  const statusText = isTracking
    ? '正在执行航班，ACARS 正在记录飞行数据。'
    : acarsActivated
      ? 'ACARS Preflight 已建立，签派信息已锁定。'
    : localQuickDispatchActive
      ? acarsEntryState.hint || '等待您泊入机位...'
    : !dispatch
      ? '暂无签派任务。'
      : !simconnectReady
        ? '等待 SimConnect 连接。启动模拟器后系统会自动检测。'
        : !aircraftData
          ? 'SimConnect 已连接，正在等待飞机数据流。'
          : '签派已就绪。进入模拟器冷舱/静止状态后即可开始执飞。';
  const shouldShowWaitMotion = Boolean((dispatch || quickDispatchPreflight) && !isTracking);
  const shouldUseWaitingText = isTracking || shouldShowWaitMotion;
  const quickDispatchPanelOpen = quickDispatchHudOpen && !quickDispatchHudCollapsed;
  const quickDispatchDockOffsetPx = quickDispatchPanelOpen ? quickDispatchDockOffset(quickDispatchWorkspaceTab, homeContentWidth) : 350;
  const quickDispatchOFPActive = quickDispatchPanelOpen && quickDispatchWorkspaceTab === 'ofp';
  const missionDockLeftPx = quickDispatchPanelOpen ? quickDispatchDockOffsetPx : 20;
  const missionDockAvailableWidth = Math.max(0, homeContentWidth - missionDockLeftPx - 20);
  const compactMissionDock = quickDispatchOFPActive || missionDockAvailableWidth < 820;
  const denseMissionDock = missionDockAvailableWidth < 640 || homeContentHeight < 660;
  const [advisoryIndex, setAdvisoryIndex] = useState(0);
  const activeAdvisory = NOTICES[advisoryIndex % NOTICES.length] ?? NOTICES[0];
  const {
    traffic: liveAcarsTraffic,
    totalCount: liveAcarsTrafficCount,
    selectedTraffic: selectedLiveAcarsTraffic,
    selectedTrack: selectedLiveAcarsTrack,
    selectTraffic: handleSelectLiveAcarsTraffic,
  } = useLiveAcarsTraffic({
    token,
    localClientFlightId: flightData?.id,
  });
  useLiveAcarsPositionReporter({
    token,
    enabled: isTracking || (acarsActivated && acarsPhase === 'Preflight'),
    flightData,
    aircraftData,
    dispatch,
  });
  const localPilotCard = useMemo(() => {
    const membership = memberships.find((item) => item.status !== 'inactive') ?? memberships[0] ?? null;
    const callsign = dispatch?.selectedFlight.callsign || dispatch?.selectedFlight.flightNumber || flightData?.flight_number || pilot?.callsign || pilot?.username || 'ACARS';
    return {
      pilot_display_name: account?.display_name || pilot?.name || pilot?.username || 'You',
      pilot_username: account?.username || pilot?.username || null,
      pilot_avatar_url: account?.avatar_url ?? null,
      pilot_signature: null,
      pilot_rank: membership?.airline?.code ? `${membership.airline.code} Pilot` : 'Ciallo Pilot',
      pilot_total_hours: localPirepStats ? localPirepStats.total_flight_seconds / 3600 : null,
      pilot_total_flights: localPirepStats?.total_flights ?? null,
      pilot_badges: [dispatch?.selectedAircraftType, acarsPhase, 'Ownship'].filter((item): item is string => Boolean(item && item.trim())),
      callsign,
      flight_number: dispatch?.selectedFlight.flightNumber || flightData?.flight_number || callsign,
      departure_icao: dispatch?.departureIcao || flightData?.departure_icao || null,
      arrival_icao: dispatch?.arrivalIcao || flightData?.arrival_icao || null,
      aircraft_type: dispatch?.selectedAircraftType || flightData?.environment?.aircraft_type || flightData?.aircraft_icao || null,
      aircraft_registration: dispatch?.selectedRegistration && dispatch.selectedRegistration !== '--' ? dispatch.selectedRegistration : null,
      phase: acarsPhase,
    };
  }, [account?.avatar_url, account?.display_name, account?.username, acarsPhase, dispatch, flightData, localPirepStats, memberships, pilot]);

  useEffect(() => {
    if (NOTICES.length <= 1) return undefined;
    const timer = window.setInterval(() => {
      setAdvisoryIndex((current) => (current + 1) % NOTICES.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const handleQuickDispatch = useCallback(() => {
    if (!departureAirport || !arrivalAirport) {
      setQuickDispatchHudOpen(true);
      setQuickDispatchHudCollapsed(false);
      return;
    }
    const nextDispatch = createLocalQuickDispatch({
      departureAirport,
      arrivalAirport,
      routeAvailability,
    });
    setDispatch(nextDispatch);
    setCurrentAirportIcao(nextDispatch.departureIcao);
    setQuickDispatchPreflight(true);
    setQuickDispatchHudOpen(true);
    setQuickDispatchHudCollapsed(false);
    setAirportSearchRole(null);
    void resolveRouteOverlay(nextDispatch.route, nextDispatch);
  }, [arrivalAirport, departureAirport, resolveRouteOverlay, routeAvailability, setCurrentAirportIcao, setDispatch]);

  const handleVccaDispatch = useCallback(() => {
    if (!departureAirport || !arrivalAirport) return;
    const route = routeAvailability.routes[0];
    if (!route) return;
    const membership = pickAirlineMembership(memberships, pickRouteOperatorCode(route));
    const nextDispatch = createLocalVccaDispatch({
      departureAirport,
      arrivalAirport,
      route,
      membership,
    });
    setDispatch(nextDispatch);
    setCurrentAirportIcao(nextDispatch.departureIcao);
    setQuickDispatchPreflight(true);
    setQuickDispatchHudOpen(true);
    setQuickDispatchHudCollapsed(false);
    setAirportSearchRole(null);
    void resolveRouteOverlay(nextDispatch.route, nextDispatch);
    if (!token) return;
    void (async () => {
      try {
        await createRemoteDraft(nextDispatch);
      } catch (error) {
        setAcarsStartNotice({
          title: '签派草稿未同步',
          body: `本地已进入 Preflight，但服务端签派创建失败：${formatUnknownError(error)}`,
        });
      }
    })();
  }, [arrivalAirport, createRemoteDraft, departureAirport, memberships, resolveRouteOverlay, routeAvailability.routes, setCurrentAirportIcao, setDispatch, token]);

  const handleCruiseLevelCommit = useCallback((value: string) => {
    const normalized = normalizeFlightLevelText(value);
    if (!normalized || !dispatch) return;
    const plannedCruiseAltitude = parseFlightLevelToFeet(normalized);
    if (!Number.isFinite(plannedCruiseAltitude) || plannedCruiseAltitude <= 0) return;

    if (!acarsActivated && !isTracking) return;
    void (async () => {
      try {
        await updatePlannedCruiseAltitude(plannedCruiseAltitude);
      } catch (error) {
        const currentDispatch = useDispatchStore.getState().dispatchedFlight;
        const currentFlight = useFlightStore.getState().flightData;
        const restoredFlightLevel = formatFeetToFlightLevel(currentFlight?.planned_cruise_altitude);
        if (currentDispatch && restoredFlightLevel) {
          setDispatch({
            ...currentDispatch,
            flightLevel: restoredFlightLevel,
          });
        }
        setAcarsStartNotice({
          title: '巡航高度未更新',
          body: `ACARS 未接受新的目标巡航高度：${formatUnknownError(error)}`,
        });
        await refreshStatus();
      }
    })();
  }, [acarsActivated, dispatch, isTracking, refreshStatus, setDispatch, updatePlannedCruiseAltitude]);

  const handleDebugCruising = useCallback(() => {
    if (!isDebugPilot || !isTracking || !flightData) return;
    void (async () => {
      try {
        await invoke('debug_force_cruising');
        await refreshStatus();
      } catch (error) {
        setAcarsStartNotice({
          title: 'DEBUG CRUISING 失败',
          body: formatUnknownError(error),
        });
      }
    })();
  }, [flightData, isDebugPilot, isTracking, refreshStatus]);

  const handleAvatarChange = useCallback(async (imageDataUrl: string) => {
    try {
      await updateAvatar(imageDataUrl);
    } catch (error) {
      setAcarsStartNotice({
        title: '头像保存失败',
        body: formatUnknownError(error),
      });
      throw error;
    }
  }, [updateAvatar]);

  useEffect(() => {
    if (!dispatch || !acarsEntryState.canStart || acarsStarting || acarsActivated || isTracking) return;

    setAcarsStarting(true);
    void (async () => {
      try {
        let lockedDispatch = dispatch;
        lockedDispatch = await lockDispatchBeforeStart(dispatch);
        await startFlight({
          flightNumber: lockedDispatch.selectedFlight.callsign || lockedDispatch.selectedFlight.flightNumber,
          departureIcao: lockedDispatch.departureIcao,
          arrivalIcao: lockedDispatch.arrivalIcao,
          plannedCruiseAltitude: parseFlightLevelToFeet(lockedDispatch.flightLevel),
        });
        activateAcars();
      } catch (error) {
        setAcarsStartNotice({
          title: '无法进入 ACARS',
          body: `执飞会话初始化失败：${formatUnknownError(error)}`,
        });
      } finally {
        setAcarsStarting(false);
      }
    })();
  }, [acarsActivated, acarsEntryState.canStart, acarsStarting, activateAcars, dispatch, isTracking, lockDispatchBeforeStart, startFlight]);

  useEffect(() => {
    if (!acarsActivated && !isTracking && !flightData) return;
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [acarsActivated, flightData, isTracking, refreshStatus]);

  const handleDeleteDispatch = async () => {
    setConfirmingDelete(false);
    const currentDispatch = useDispatchStore.getState().dispatchedFlight;
    clearDispatch();
    resetHomeDispatchUi();
    resetRouteOverlay();
    await deleteRemoteDispatch(currentDispatch);
  };

  const handleConfirmCancelFlight = async () => {
    setConfirmingFlightCancel(false);
    const currentDispatch = useDispatchStore.getState().dispatchedFlight;
    try {
      if (useFlightStore.getState().isTracking) {
        await stopFlight();
      }
    } catch {
      // Even if backend stop fails, return the local workspace to an undispatched state.
    }
    clearSession();
    resetAcars();
    clearDispatch();
    resetHomeDispatchUi();
    setConfirmingDelete(false);
    resetSummaryUpload();
    resetRouteOverlay();
    await deleteRemoteDispatch(currentDispatch);
  };

  return (
    <div ref={homeShellRef} className="relative h-full min-h-0 w-full overflow-hidden bg-[#080808] text-[#FEFEFE]">
      <AirlineOperationsMap
        className="m-0 h-full min-h-0 rounded-none border-0"
        simconnectStatus={simconnectStatus}
        departureAirport={departureAirport}
        arrivalAirport={arrivalAirport}
        departureRouteNetwork={departureRouteNetwork}
        resolvedRoute={activeResolvedRoute}
        trackPoints={flightData?.position_reports ?? []}
        liveAircraft={aircraftData}
        acarsActive={acarsActivated || isTracking}
        liveTraffic={liveAcarsTraffic}
        liveFlightCount={liveAcarsTrafficCount}
        localPilotCard={localPilotCard}
        selectedLiveTraffic={selectedLiveAcarsTraffic}
        selectedLiveTrack={selectedLiveAcarsTrack}
        onLiveTrafficSelect={handleSelectLiveAcarsTraffic}
        onAirportPick={localQuickDispatchActive || dispatch ? undefined : handleMapAirportPick}
      />

      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(8,8,8,0.72)_0%,rgba(8,8,8,0.26)_28%,rgba(8,8,8,0.05)_54%,rgba(8,8,8,0.36)_100%)]" />

      <div className={cn('pointer-events-none absolute left-5 top-4 z-[500] transition-opacity duration-300', quickDispatchHudOpen && !quickDispatchHudCollapsed ? 'opacity-0' : 'opacity-100')}>
        <MapAdvisory advisory={activeAdvisory} />
      </div>

      <QuickDispatchHud
        open={quickDispatchHudOpen}
        collapsed={quickDispatchHudCollapsed}
        availableWidth={homeContentWidth}
        dispatch={dispatch}
        departureAirport={departureAirport}
        arrivalAirport={arrivalAirport}
        departureMetar={departureMetar}
        arrivalMetar={arrivalMetar}
        routeAvailability={routeAvailability}
        departureProcedures={departureProcedures}
        arrivalProcedures={arrivalProcedures}
        locked={dispatchLocked}
        cruiseLevelLocked={cruiseLevelLocked}
        missingRequiredFields={vccaMissingFields}
        simbriefImporting={simbriefImporting}
        onImportSimbrief={() => void handleImportSimbrief()}
        onUpdateDispatch={handleUpdateLocalDispatch}
        onCruiseLevelCommit={handleCruiseLevelCommit}
        onRouteCommit={(routeText, patch) => {
          const current = useDispatchStore.getState().dispatchedFlight;
          void resolveRouteOverlay(routeText, current && patch ? { ...current, ...patch } : current);
        }}
        onCollapse={() => setQuickDispatchHudCollapsed(true)}
        onExpand={() => setQuickDispatchHudCollapsed(false)}
      />

      <HomeJourneyProgress
        visible={Boolean(acarsActivated || isTracking || flightData)}
        departureIcao={(flightData?.departure_icao || dispatch?.departureIcao || departure || '----').toUpperCase()}
        arrivalIcao={(flightData?.arrival_icao || dispatch?.arrivalIcao || arrival || '----').toUpperCase()}
        progress={journeyProgress.progress}
        remainingDistanceNm={journeyProgress.remainingDistanceNm}
        remainingSeconds={journeyProgress.remainingSeconds}
        telemetry={journeyTelemetry}
        dockShifted={quickDispatchPanelOpen}
        dockOffsetPx={quickDispatchDockOffsetPx}
        compactLayout={compactMissionDock}
      />

      <MissionDock
        pilotName={welcomeName}
        pilotCode={pilot?.username || '----'}
        pilotAvatarUrl={account?.avatar_url ?? null}
        currentAirport={currentAirport}
        lastFlightSince={lastFlightSince}
        departure={departure}
        arrival={arrival}
        departureAirport={departureAirport}
        arrivalAirport={arrivalAirport}
        departureMetar={departureMetar}
        arrivalMetar={arrivalMetar}
        dispatch={dispatch}
        quickDispatchPreflight={localQuickDispatchActive}
        isTracking={isTracking || acarsActivated}
        activeDistance={activeDistance}
        acarsEvents={events}
        acarsPhase={acarsPhase}
        statusText={statusText}
        shouldUseWaitingText={shouldUseWaitingText}
        confirmingDelete={confirmingDelete}
        routeAvailability={routeAvailability}
        quickDispatchHudOpen={quickDispatchHudOpen}
        quickDispatchHudCollapsed={quickDispatchHudCollapsed}
        dockOffsetPx={quickDispatchDockOffsetPx}
        compactLeftSection={quickDispatchOFPActive || compactMissionDock}
        compactLayout={compactMissionDock}
        denseLayout={denseMissionDock}
        acarsLogExpanded={acarsLogExpanded}
        onOpenAirportSearch={openAirportSearch}
        onClearAirport={handleClearAirport}
        onPrimaryAction={() => setQuickDispatchHudOpen(true)}
        onSecondaryAction={dispatch || isTracking ? () => setQuickDispatchHudOpen(true) : handleQuickDispatch}
        onVccaDispatch={handleVccaDispatch}
        onCancelFlight={() => setConfirmingFlightCancel(true)}
        debugCruisingAvailable={isDebugPilot && isTracking && Boolean(flightData)}
        onDebugCruising={handleDebugCruising}
        onToggleAcarsLog={() => setAcarsLogExpanded((value) => !value)}
        onDeleteDispatch={() => void handleDeleteDispatch()}
        onStartDelete={() => setConfirmingDelete(true)}
        onCancelDelete={() => setConfirmingDelete(false)}
        onAvatarChange={handleAvatarChange}
      />

      <AcarsSessionOverlays
        summaryVisible={summaryVisible}
        autoUploadCancelled={autoUploadCancelled}
        uploadingPirep={uploadingPirep}
        autoUploadCountdown={autoUploadCountdown}
        uploadMessage={uploadMessage}
        uploadSuccessModalOpen={uploadSuccessModalOpen}
        confirmingFlightCancel={confirmingFlightCancel}
        onCancelAutoUpload={handleCancelAutoUpload}
        onUploadPirep={() => void handleUploadPirep()}
        onCloseUploadSuccessModal={handleCloseUploadSuccessModal}
        onDismissCancelFlight={() => setConfirmingFlightCancel(false)}
        onConfirmCancelFlight={() => void handleConfirmCancelFlight()}
      />
      <AirportSearchOverlay
        open={airportSearchRole != null}
        role={airportSearchRole ?? 'departure'}
        query={airportSearchQuery}
        results={airportSearchResults}
        loading={airportSearchLoading}
        error={airportSearchError}
        onQueryChange={setAirportSearchQuery}
        onSelect={handleSelectAirport}
        onClose={() => setAirportSearchRole(null)}
      />

      <NoticeDialog
        open={acarsStartNotice != null}
        eyebrow="ACARS"
        title={acarsStartNotice?.title ?? ''}
        body={acarsStartNotice?.body ?? ''}
        actionLabel="OK"
        onClose={() => setAcarsStartNotice(null)}
      />

      <NoticeDialog
        open={simbriefNotice != null}
        eyebrow="SimBrief"
        title={simbriefNotice?.title ?? ''}
        body={simbriefNotice?.body ?? ''}
        actionLabel="OK"
        onClose={() => setSimbriefNotice(null)}
      />
    </div>
  );
}
