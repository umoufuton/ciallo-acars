import { useEffect, useMemo, useRef, useState } from 'react';
import { distanceKmBetween } from '@/features/maps/lib/routeGeometry';
import type { SelectedAirport } from '@/features/dispatch/uiTypes';
import type { DispatchedFlight } from '@/stores/dispatch';
import type { AircraftData } from '@/types/aircraft';
import { isCompleteVccaFlightSelection, selectedFlightIdentity } from '@/features/dispatch/lib/flightSelection';

function missingDispatchFields(dispatch: DispatchedFlight | null) {
  if (!dispatch) return [];
  const missing: string[] = [];
  if (dispatch.localDispatchSource === 'vcca') {
    if (!isCompleteVccaFlightSelection(dispatch.selectedFlight)) missing.push('航班号');
    if (!dispatch.selectedAircraftType || dispatch.selectedAircraftType === 'TBD' || dispatch.selectedAircraftType === 'UNK') missing.push('机型');
    if (!dispatch.selectedRegistration || dispatch.selectedRegistration === '--') missing.push('飞机');
    return missing;
  }

  if (!selectedFlightIdentity(dispatch.selectedFlight)) missing.push('航班号');
  return missing;
}

export function useAcarsEntryGate(params: {
  dispatch: DispatchedFlight | null;
  departureAirport: SelectedAirport | null;
  aircraftData: AircraftData | null;
  simconnectReady: boolean;
  acarsActivated: boolean;
  isTracking: boolean;
  onMissingRequiredNotice: (notice: { title: string; body: string }) => void;
}) {
  const { dispatch, departureAirport, aircraftData, simconnectReady, acarsActivated, isTracking, onMissingRequiredNotice } = params;
  const missingRequiredNoticeKeyRef = useRef<string | null>(null);
  const [acarsStarting, setAcarsStarting] = useState(false);
  const dispatchLocked = Boolean(acarsActivated || isTracking);

  const missingRequiredFields = useMemo(() => missingDispatchFields(dispatch), [dispatch]);
  const acarsEntryState = useMemo(() => {
    if (!dispatch) return { canStart: false, hint: '先创建一个签派航班。', reason: 'no_dispatch' as const };
    if (dispatchLocked) return { canStart: false, hint: 'ACARS 已进入执飞流程，签派信息已锁定。', reason: 'locked' as const };
    if (missingRequiredFields.length > 0) {
      return { canStart: false, hint: `请先补全 ${missingRequiredFields.join('、')}。`, reason: 'missing_required' as const };
    }
    if (!simconnectReady) return { canStart: false, hint: '等待 SimConnect 连接。', reason: 'simconnect' as const };
    if (!aircraftData) return { canStart: false, hint: '等待飞机数据流。', reason: 'no_data' as const };
    const depLat = departureAirport?.latitude ?? dispatch.localDepartureAirport?.latitude ?? null;
    const depLon = departureAirport?.longitude ?? dispatch.localDepartureAirport?.longitude ?? null;
    if (depLat == null || depLon == null || !Number.isFinite(depLat) || !Number.isFinite(depLon)) {
      return { canStart: false, hint: '起飞机场坐标不可用，暂时不能进入 ACARS。', reason: 'coord_unavailable' as const };
    }
    if (!Number.isFinite(aircraftData.latitude) || !Number.isFinite(aircraftData.longitude)) {
      return { canStart: false, hint: '未获取到游戏坐标。', reason: 'no_position' as const };
    }
    const distanceKm = distanceKmBetween(aircraftData.latitude, aircraftData.longitude, depLat, depLon);
    if (distanceKm > 8) return { canStart: false, hint: `当前位置距离起飞机场约 ${distanceKm.toFixed(1)} km。`, reason: 'out_of_range' as const };
    if (aircraftData.ground_speed > 1.8) return { canStart: false, hint: '飞机正在移动。', reason: 'moving' as const };
    if (!aircraftData.on_ground || aircraftData.radio_altitude > 50) return { canStart: false, hint: '飞机不在地面。', reason: 'airborne' as const };
    if (aircraftData.engines_running > 0) return { canStart: false, hint: '发动机已运转。', reason: 'engines_on' as const };
    return { canStart: true, hint: '条件满足，正在进入 ACARS Preflight。', reason: 'ready' as const };
  }, [aircraftData, departureAirport?.latitude, departureAirport?.longitude, dispatch, dispatchLocked, missingRequiredFields, simconnectReady]);

  useEffect(() => {
    if (!dispatch || acarsEntryState.reason !== 'missing_required') return;
    if (!simconnectReady || !aircraftData) return;
    if (missingRequiredFields.length === 0 || missingRequiredNoticeKeyRef.current === 'shown') return;
    missingRequiredNoticeKeyRef.current = 'shown';
    onMissingRequiredNotice({
      title: '签派信息未完成',
      body: `${acarsEntryState.hint}补全后才能进入 ACARS Preflight。`,
    });
  }, [acarsEntryState.hint, acarsEntryState.reason, aircraftData, dispatch, missingRequiredFields, onMissingRequiredNotice, simconnectReady]);

  useEffect(() => {
    if (!dispatch) {
      missingRequiredNoticeKeyRef.current = null;
    }
  }, [dispatch]);

  return {
    acarsEntryState,
    acarsStarting,
    dispatchLocked,
    setAcarsStarting,
    missingRequiredFields,
  };
}
