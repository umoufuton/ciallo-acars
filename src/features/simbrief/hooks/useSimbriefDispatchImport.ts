import { useCallback, useState } from 'react';
import { fetchLatestSimbriefOFP } from '@/features/simbrief/api';
import type { DispatchedFlight } from '@/stores/dispatch';

function normalizeIcao(value: string | null | undefined) {
  return value?.trim().toUpperCase() || '';
}

type Notice = {
  title: string;
  body: string;
};

type UseSimbriefDispatchImportParams = {
  simbriefUsername: string;
  getCurrentDispatch: () => DispatchedFlight | null;
  isSessionLocked: () => boolean;
  setDispatch: (dispatch: DispatchedFlight) => void;
  resolveRouteOverlay: (routeText: string, dispatch: DispatchedFlight | null) => void;
  persistDraft: (dispatch: DispatchedFlight) => Promise<unknown>;
};

export function useSimbriefDispatchImport({
  simbriefUsername,
  getCurrentDispatch,
  isSessionLocked,
  setDispatch,
  resolveRouteOverlay,
  persistDraft,
}: UseSimbriefDispatchImportParams) {
  const [simbriefImporting, setSimbriefImporting] = useState(false);
  const [simbriefNotice, setSimbriefNotice] = useState<Notice | null>(null);

  const handleImportSimbrief = useCallback(async () => {
    const current = getCurrentDispatch();
    if (!current?.localOnly) return;
    const sessionLocked = isSessionLocked() || current.dispatchStatus === 'IN_PROGRESS';
    const preserveIdentity = sessionLocked || current.localDispatchSource === 'vcca';

    if (!simbriefUsername.trim()) {
      setSimbriefNotice({
        title: '需要先配置 SimBrief',
        body: '请先前往设置页填写你的 SimBrief Username，之后才能从 SimBrief 获取签派单。',
      });
      return;
    }

    setSimbriefImporting(true);
    try {
      const imported = await fetchLatestSimbriefOFP(simbriefUsername);
      if (!imported) {
        setSimbriefNotice({
          title: '未找到可用签派单',
          body: '没有从 SimBrief 返回可解析的最新 OFP，请确认该账号最近生成过签派单。',
        });
        return;
      }

      if (Date.now() - imported.generatedAtMs > 24 * 60 * 60 * 1000) {
        setSimbriefNotice({
          title: '签派单已过期',
          body: '最近一份 SimBrief OFP 已超过 24 小时，暂时不能直接导入。',
        });
        return;
      }

      const dep = normalizeIcao(current.departureIcao);
      const arr = normalizeIcao(current.arrivalIcao);
      if (imported.departureIcao !== dep || imported.arrivalIcao !== arr) {
        setSimbriefNotice({
          title: '航线不匹配',
          body: `SimBrief 最近一份签派单是 ${imported.departureIcao} → ${imported.arrivalIcao}，与当前签派的 ${dep} → ${arr} 不一致。`,
        });
        return;
      }

      const selectedFlight = current.selectedFlight;
      const nextFlightNumber = imported.flightNumber || selectedFlight.flightNumber;
      const nextDispatch = {
        ...current,
        departureRunway: imported.departureRunway || current.departureRunway,
        arrivalRunway: imported.arrivalRunway || current.arrivalRunway,
        estimatedTime: imported.estimatedTime || current.estimatedTime,
        selectedFlight: preserveIdentity
          ? selectedFlight
          : {
              ...selectedFlight,
              flightNumber: nextFlightNumber,
              callsign: imported.callsign || nextFlightNumber || selectedFlight.callsign,
              operator: imported.operator || selectedFlight.operator,
            },
        selectedAircraftType: preserveIdentity ? current.selectedAircraftType : imported.aircraftType || current.selectedAircraftType,
        selectedRegistration: preserveIdentity ? current.selectedRegistration : imported.registration || current.selectedRegistration,
        costIndex: Number(imported.costIndex) || current.costIndex,
        flightLevel: imported.flightLevel || current.flightLevel,
        route: imported.route || current.route,
        passengerCount: imported.passengers || current.passengerCount,
        payloadKg: imported.passengers || imported.cargoKg ? imported.passengers * 84 + imported.cargoKg : current.payloadKg,
        localPlannedDepartureTime: imported.plannedDepartureTime || current.localPlannedDepartureTime,
        localPlannedArrivalTime: imported.plannedArrivalTime || current.localPlannedArrivalTime,
        localFuelKg: imported.fuelKg || current.localFuelKg,
        localZfwKg: imported.zfwKg || current.localZfwKg,
        localTakeoffWeightKg: imported.towKg || current.localTakeoffWeightKg,
        simbriefOfp: {
          html: imported.ofpHtml,
          text: imported.ofpText,
          generatedAtMs: imported.generatedAtMs,
          importedAt: new Date().toISOString(),
          source: 'simbrief' as const,
        },
      };
      setDispatch(nextDispatch);
      resolveRouteOverlay(nextDispatch.route, nextDispatch);
      if (nextDispatch.dispatchId && !sessionLocked && nextDispatch.dispatchStatus !== 'IN_PROGRESS') {
        void persistDraft(nextDispatch).catch(() => {
          // SimBrief import stays local if the draft sync is temporarily unavailable.
        });
      }
    } catch (error) {
      setSimbriefNotice({
        title: 'SimBrief 导入失败',
        body: error instanceof Error ? error.message : '暂时无法获取 SimBrief 签派单。',
      });
    } finally {
      setSimbriefImporting(false);
    }
  }, [getCurrentDispatch, isSessionLocked, persistDraft, resolveRouteOverlay, setDispatch, simbriefUsername]);

  return {
    handleImportSimbrief,
    setSimbriefNotice,
    simbriefImporting,
    simbriefNotice,
  };
}
