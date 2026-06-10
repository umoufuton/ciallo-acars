import { useState, type CSSProperties } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useHomeV2UiStore } from '@/stores/homeV2Ui';
import type { DispatchProcedureSelection, DispatchedFlight } from '@/stores/dispatch';
import { AircraftSelectorOverlay } from '@/features/dispatch/components/AircraftSelectorOverlay';
import { DispatchBriefingPanel } from '@/features/dispatch/components/DispatchBriefingPanel';
import { SimbriefOfpPanel } from '@/features/dispatch/components/SimbriefOfpPanel';
import { VccaFlightSelectorOverlay } from '@/features/dispatch/components/VccaFlightSelectorOverlay';
import {
  normalizeRouteFleetIds,
  routeCallsign,
  routeCostIndex,
  routeFlightLevel,
  routeKey,
  routeOperatorCode,
  routeRoutingText,
  routeScheduleTime,
} from '@/features/dispatch/lib/routeRecords';
import { isCompleteVccaFlightSelection } from '@/features/dispatch/lib/flightSelection';
import { quickDispatchDockGap, quickDispatchWorkspaceWidth } from '@/features/dispatch/lib/workspaceLayout';
import type { RouteApiRecord } from '@/features/dispatch/types';
import type { RouteAvailability, SelectedAirport } from '@/features/dispatch/uiTypes';
import { ProcedureSelectorOverlay } from '@/features/navdata/components/ProcedureSelectorOverlay';
import type { ProcedureCatalogState } from '@/features/navdata/types';
import type { AirportMetarStatus } from '@/features/weather/types';
import { useI18n } from '@/i18n';

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  const parsed = toNumber(value, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function procedureSelectionLabel(selection: DispatchProcedureSelection | null | undefined) {
  if (!selection?.name) return '';
  return `${selection.name}${selection.transitionName ? ` via ${selection.transitionName}` : ''}`;
}

function procedureBundleLabel(params: {
  side: 'departure' | 'arrival';
  runway?: string | null;
  procedure?: DispatchProcedureSelection | null;
  approach?: DispatchProcedureSelection | null;
}) {
  const runway = params.runway ? `RWY ${params.runway}` : 'RWY --';
  const procedure = procedureSelectionLabel(params.procedure) || (params.side === 'departure' ? 'SID --' : 'STAR --');
  if (params.side === 'departure') return `${runway} / ${procedure}`;
  const approach = params.approach?.name ? ` / ${params.approach.name}` : '';
  return `${runway} / ${procedure}${approach}`;
}

export function QuickDispatchHud({
  open,
  collapsed,
  availableWidth,
  dispatch,
  departureAirport,
  arrivalAirport,
  departureMetar,
  arrivalMetar,
  routeAvailability,
  departureProcedures,
  arrivalProcedures,
  locked,
  cruiseLevelLocked,
  missingRequiredFields,
  simbriefImporting,
  onImportSimbrief,
  onUpdateDispatch,
  onCruiseLevelCommit,
  onRouteCommit,
  onCollapse,
  onExpand,
}: {
  open: boolean;
  collapsed: boolean;
  availableWidth?: number;
  dispatch: DispatchedFlight | null;
  departureAirport: SelectedAirport | null;
  arrivalAirport: SelectedAirport | null;
  departureMetar: AirportMetarStatus;
  arrivalMetar: AirportMetarStatus;
  routeAvailability: RouteAvailability;
  departureProcedures: ProcedureCatalogState;
  arrivalProcedures: ProcedureCatalogState;
  locked: boolean;
  cruiseLevelLocked: boolean;
  missingRequiredFields: string[];
  simbriefImporting: boolean;
  onImportSimbrief: () => void;
  onUpdateDispatch: (patch: Partial<DispatchedFlight>) => void;
  onCruiseLevelCommit: (value: string) => void;
  onRouteCommit: (routeText?: string, patch?: Partial<DispatchedFlight>) => void;
  onCollapse: () => void;
  onExpand: () => void;
}) {
  const { copy, locale } = useI18n();
  const [aircraftPickerOpen, setAircraftPickerOpen] = useState(false);
  const [flightPickerOpen, setFlightPickerOpen] = useState(false);
  const [departureProcedurePickerOpen, setDepartureProcedurePickerOpen] = useState(false);
  const [arrivalProcedurePickerOpen, setArrivalProcedurePickerOpen] = useState(false);
  const workspaceTab = useHomeV2UiStore((state) => state.quickDispatchWorkspaceTab);
  const setWorkspaceTab = useHomeV2UiStore((state) => state.setQuickDispatchWorkspaceTab);

  if (!open) return null;

  const dep = departureAirport?.icao ?? '----';
  const arr = arrivalAirport?.icao ?? '----';
  const distanceLabel = dispatch?.distanceNm ? `${Math.round(dispatch.distanceNm).toLocaleString(locale)} ${copy.common.units.nm}` : `-- ${copy.common.units.nm}`;
  const estimatedTime = dispatch?.estimatedTime || '--:--';
  const selectedFlight = dispatch?.selectedFlight;
  const flightNumber = selectedFlight?.callsign || selectedFlight?.flightNumber || '';
  const plannedDeparture = dispatch?.localPlannedDepartureTime ?? '';
  const plannedArrival = dispatch?.localPlannedArrivalTime ?? '';
  const passengerCount = String(dispatch?.passengerCount || '');
  const zfwKg = String(dispatch?.localZfwKg || '');
  const fuelKg = String(dispatch?.localFuelKg || '');
  const takeoffWeightKg = String(dispatch?.localTakeoffWeightKg || '');
  const aircraftType = dispatch?.selectedAircraftType ?? '';
  const registration = dispatch?.selectedRegistration ?? '';
  const aircraftSelection = [aircraftType, registration]
    .filter((item) => {
      const normalized = item.trim().toUpperCase();
      return normalized && normalized !== '--' && normalized !== 'TBD' && normalized !== 'UNK';
    })
    .join(' / ');
  const routeText = dispatch?.route ?? '';
  const cruiseLevel = dispatch?.flightLevel ?? '';
  const costIndex = String(dispatch?.costIndex ?? '');
  const departureRunway = dispatch?.departureRunway ?? '';
  const arrivalRunway = dispatch?.arrivalRunway ?? '';
  const departureSid = dispatch?.departureSid ?? null;
  const arrivalStar = dispatch?.arrivalStar ?? null;
  const arrivalApproach = dispatch?.arrivalApproach ?? null;
  const isVccaDispatch = dispatch?.localDispatchSource === 'vcca';
  const identityLocked = locked && isVccaDispatch;
  const hasSelectedFlightNumber = isVccaDispatch
    ? isCompleteVccaFlightSelection(selectedFlight)
    : Boolean((selectedFlight?.callsign || selectedFlight?.flightNumber || '').trim());
  const aircraftSelectionEnabled = !isVccaDispatch || hasSelectedFlightNumber;
  const missingFlightNumber = missingRequiredFields.includes('航班号');
  const missingAircraft = missingRequiredFields.includes('机型') || missingRequiredFields.includes('飞机');
  const hasSimbriefOfp = Boolean(dispatch?.simbriefOfp?.html.trim() || dispatch?.simbriefOfp?.text.trim());
  const workspaceWidth = quickDispatchWorkspaceWidth(workspaceTab, availableWidth);
  const workspaceGap = quickDispatchDockGap(availableWidth);
  const collapsedOffset = -(workspaceWidth + 18);
  const responsiveStyle = {
    '--quick-dispatch-workspace-width': `${workspaceWidth}px`,
  } as CSSProperties;

  const handleSelectVccaRoute = (route: RouteApiRecord) => {
    if (!dispatch || !selectedFlight) return;
    const operator = routeOperatorCode(route);
    const callsign = routeCallsign(route);
    const fleetSourceIds = normalizeRouteFleetIds(route);
    const costIndex = routeCostIndex(route);
    const flightLevel = routeFlightLevel(route);
    const nextRouteText = routeRoutingText(route) || dispatch.route;
    const patch: Partial<DispatchedFlight> = {
      vccaRouteId: routeKey(route),
      vccaFleetSourceIds: fleetSourceIds,
      routeId: toNullableNumber(route.id),
      selectedFlight: {
        ...selectedFlight,
        id: routeKey(route),
        flightNumber: callsign,
        operator,
        callsign,
        fleetSourceIds,
      },
      operators: [operator],
      estimatedTime: route.flight_length || dispatch.estimatedTime,
      distanceNm: route.flight_distance_nm ?? dispatch.distanceNm,
      costIndex: costIndex ?? dispatch.costIndex,
      flightLevel: flightLevel || dispatch.flightLevel,
      route: nextRouteText,
      localPlannedDepartureTime: routeScheduleTime(route.departure_time) || dispatch.localPlannedDepartureTime,
      localPlannedArrivalTime: routeScheduleTime(route.arrival_time) || dispatch.localPlannedArrivalTime,
      selectedAircraftType: fleetSourceIds.length ? 'TBD' : dispatch.selectedAircraftType,
      selectedRegistration: fleetSourceIds.length ? '--' : dispatch.selectedRegistration,
      accountAircraftId: fleetSourceIds.length ? undefined : dispatch.accountAircraftId,
      aircraftId: fleetSourceIds.length ? null : dispatch.aircraftId,
      fleetId: fleetSourceIds.length ? null : dispatch.fleetId,
    };
    onUpdateDispatch(patch);
    onRouteCommit(nextRouteText, patch);
  };

  const applyDispatchPatch = (patch: Partial<DispatchedFlight>) => {
    onUpdateDispatch(patch);
    onRouteCommit(undefined, patch);
  };
  const departureProcedureLabel = procedureBundleLabel({
    side: 'departure',
    runway: departureRunway,
    procedure: departureSid,
  });
  const arrivalProcedureLabel = procedureBundleLabel({
    side: 'arrival',
    runway: arrivalRunway,
    procedure: arrivalStar,
    approach: arrivalApproach,
  });

  return (
    <div className="pointer-events-none absolute inset-0 z-[1250] p-4" style={responsiveStyle}>
      <div
        className="relative grid h-full min-h-0 transition-[grid-template-columns,column-gap] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          gridTemplateColumns: collapsed ? '0px minmax(0,1fr)' : `${workspaceWidth}px minmax(0,1fr)`,
          columnGap: collapsed ? '0px' : `${Math.max(10, Math.round(workspaceGap / 4))}px`,
        }}
      >
        <div className="relative min-h-0 overflow-visible rounded-[12px] bg-transparent">
          <div
            className="group relative h-full min-h-0 overflow-visible rounded-[12px] bg-transparent will-change-transform"
            style={{
              width: workspaceWidth,
              opacity: collapsed ? 0 : 1,
              filter: collapsed ? 'blur(1px)' : 'blur(0px)',
              pointerEvents: collapsed ? 'none' : 'auto',
              transform: collapsed ? `translate3d(${collapsedOffset}px,0,0)` : 'translate3d(0,0,0)',
              transition:
                'width 500ms cubic-bezier(0.22,1,0.36,1), transform 520ms cubic-bezier(0.22,1,0.36,1), opacity 260ms ease-out, filter 520ms cubic-bezier(0.22,1,0.36,1)',
            }}
          >
            <button
              type="button"
              onClick={onCollapse}
              className="pointer-events-auto absolute -right-3 top-1/2 z-[1300] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-black/55 text-[#dce6f3] opacity-0 shadow-[0_10px_24px_rgba(0,0,0,0.36)] backdrop-blur-md transition-[opacity,transform,background-color] duration-200 ease-out hover:bg-white/[0.08] group-hover:translate-x-0.5 group-hover:opacity-100 focus-visible:opacity-100"
              title={copy.dispatch.collapseQuickDispatch}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <div className="h-full min-h-0 overflow-hidden rounded-[12px] bg-transparent">
              <div className="flex h-full min-h-0 flex-col">
                <div className="mb-2 flex shrink-0 items-center rounded-[10px] border border-white/[0.11] bg-black/35 p-1 shadow-[0_10px_24px_rgba(0,0,0,0.28)] backdrop-blur-xl">
                  {(['dispatch', 'ofp'] as const).map((tab) => {
                    const active = workspaceTab === tab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setWorkspaceTab(tab)}
                        className={`pointer-events-auto flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[7px] font-mono text-[9px] uppercase tracking-[0.14em] transition-colors ${
                          active
                            ? 'bg-[#FF6363]/16 text-[#ffe3df] shadow-[inset_0_0_0_1px_rgba(255,99,99,0.18)]'
                            : 'text-[#778292] hover:bg-white/[0.045] hover:text-[#dce5f2]'
                        }`}
                      >
                        {tab === 'dispatch' ? copy.dispatch.dispatchTab : copy.dispatch.ofpTab}
                        {tab === 'ofp' && hasSimbriefOfp ? <span className="h-1.5 w-1.5 rounded-full bg-[#FF9C96] shadow-[0_0_10px_rgba(255,99,99,0.7)]" /> : null}
                      </button>
                    );
                  })}
                </div>
                {workspaceTab === 'dispatch' ? (
                  <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1 opacity-100 transition-opacity duration-300 ease-out [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
                    <DispatchBriefingPanel
                      simbriefImporting={simbriefImporting}
                      onImportSimbrief={onImportSimbrief}
                      isVccaDispatch={isVccaDispatch}
                      selectedFlight={selectedFlight}
                      hasVccaRouteOptions={routeAvailability.routes.length > 0}
                      locked={identityLocked}
                      missingFlightNumber={missingFlightNumber}
                      flightNumber={flightNumber}
                      onFlightNumberChange={(value) => {
                        if (!dispatch || !selectedFlight) return;
                        onUpdateDispatch({
                          selectedFlight: {
                            ...selectedFlight,
                            flightNumber: value,
                            callsign: value,
                          },
                        });
                      }}
                      onOpenFlightPicker={() => {
                        if (identityLocked) return;
                        setAircraftPickerOpen(false);
                        setDepartureProcedurePickerOpen(false);
                        setArrivalProcedurePickerOpen(false);
                        setFlightPickerOpen(true);
                      }}
                      plannedDeparture={plannedDeparture}
                      plannedArrival={plannedArrival}
                      onPlannedDepartureChange={(value) => onUpdateDispatch({ localPlannedDepartureTime: value })}
                      onPlannedArrivalChange={(value) => onUpdateDispatch({ localPlannedArrivalTime: value })}
                      dep={dep}
                      arr={arr}
                      departureName={departureAirport?.name ?? '--'}
                      arrivalName={arrivalAirport?.name ?? '--'}
                      distanceLabel={distanceLabel}
                      estimatedTime={estimatedTime}
                      aircraftSelection={aircraftSelection}
                      aircraftSelectionEnabled={aircraftSelectionEnabled}
                      missingAircraft={missingAircraft}
                      onOpenAircraftPicker={() => {
                        if (identityLocked || !aircraftSelectionEnabled) return;
                        setFlightPickerOpen(false);
                        setDepartureProcedurePickerOpen(false);
                        setArrivalProcedurePickerOpen(false);
                        setAircraftPickerOpen(true);
                      }}
                      routeText={routeText}
                      routePlaceholder={`${dep} DCT ${arr}`}
                      onRouteChange={(value) => onUpdateDispatch({ route: value })}
                      onRouteCommit={(value) => onRouteCommit(value)}
                      departureProcedureLabel={departureProcedureLabel}
                      arrivalProcedureLabel={arrivalProcedureLabel}
                      onOpenDepartureProcedurePicker={() => {
                        setAircraftPickerOpen(false);
                        setFlightPickerOpen(false);
                        setArrivalProcedurePickerOpen(false);
                        setDepartureProcedurePickerOpen(true);
                      }}
                      onOpenArrivalProcedurePicker={() => {
                        setAircraftPickerOpen(false);
                        setFlightPickerOpen(false);
                        setDepartureProcedurePickerOpen(false);
                        setArrivalProcedurePickerOpen(true);
                      }}
                      cruiseLevel={cruiseLevel}
                      onCruiseLevelChange={(value) => onUpdateDispatch({ flightLevel: value })}
                      onCruiseLevelCommit={onCruiseLevelCommit}
                      cruiseLevelLocked={cruiseLevelLocked}
                      costIndex={costIndex}
                      onCostIndexChange={(value) => onUpdateDispatch({ costIndex: Number(value) || 0 })}
                      passengerCount={passengerCount}
                      onPassengerCountChange={(value) => onUpdateDispatch({ passengerCount: Number(value) || 0 })}
                      zfwKg={zfwKg}
                      onZfwKgChange={(value) => onUpdateDispatch({ localZfwKg: Number(value) || 0 })}
                      fuelKg={fuelKg}
                      onFuelKgChange={(value) => onUpdateDispatch({ localFuelKg: Number(value) || 0 })}
                      takeoffWeightKg={takeoffWeightKg}
                      onTakeoffWeightKgChange={(value) => onUpdateDispatch({ localTakeoffWeightKg: Number(value) || 0 })}
                      departureMetar={departureMetar}
                      arrivalMetar={arrivalMetar}
                      routeAvailability={routeAvailability}
                    />
                  </div>
                ) : (
                  <div className="min-h-0 flex-1 opacity-100 transition-opacity duration-300 ease-out">
                    <SimbriefOfpPanel
                      ofp={dispatch?.simbriefOfp}
                      importing={simbriefImporting}
                      onImportSimbrief={onImportSimbrief}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        {collapsed ? (
          <button
            type="button"
            onClick={onExpand}
            className="pointer-events-auto absolute left-0 top-1/2 z-[1300] flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-black/55 text-[#dce6f3] shadow-[0_10px_24px_rgba(0,0,0,0.36)] backdrop-blur-md transition-[transform,background-color,box-shadow] duration-200 ease-out hover:translate-x-0.5 hover:bg-white/[0.08] hover:shadow-[0_12px_28px_rgba(0,0,0,0.42)]"
            title={copy.dispatch.expandQuickDispatch}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        ) : null}
        <AircraftSelectorOverlay
          open={aircraftPickerOpen && !collapsed && !identityLocked && aircraftSelectionEnabled}
          mode={isVccaDispatch ? 'vcca' : 'personal'}
          selectedAircraftId={dispatch?.accountAircraftId}
          selectedAircraftType={aircraftType}
          selectedRegistration={registration}
          vccaRouteIdentifier={dispatch?.vccaRouteId ?? dispatch?.selectedFlight.id ?? null}
          vccaOperatorCode={dispatch?.selectedFlight.operator ?? null}
          vccaCallsign={dispatch?.selectedFlight.callsign ?? dispatch?.selectedFlight.flightNumber ?? null}
          onSelect={(aircraft) => {
            onUpdateDispatch({
              accountAircraftId: aircraft.id,
              selectedAircraftType: aircraft.aircraftTypeIcao,
              selectedRegistration: aircraft.registration,
            });
          }}
          onSelectVcca={(aircraft) => {
            onUpdateDispatch({
              accountAircraftId: undefined,
              aircraftId: toNullableNumber(aircraft.sourceAircraftId ?? aircraft.id),
              fleetId: aircraft.sourceFleetId,
              selectedAircraftType: aircraft.fleetTypeCode ?? aircraftType,
              selectedRegistration: aircraft.registration,
            });
          }}
          onClose={() => setAircraftPickerOpen(false)}
        />
        <VccaFlightSelectorOverlay
          open={flightPickerOpen && !collapsed && isVccaDispatch && !identityLocked}
          routes={routeAvailability.routes}
          selectedFlight={selectedFlight}
          onSelectRoute={handleSelectVccaRoute}
          onClose={() => setFlightPickerOpen(false)}
        />
        <ProcedureSelectorOverlay
          open={departureProcedurePickerOpen && !collapsed}
          side="departure"
          catalog={departureProcedures}
          routeText={routeText}
          departureIcao={dep}
          arrivalIcao={arr}
          runway={departureRunway}
          procedure={departureSid}
          onPatch={applyDispatchPatch}
          onClose={() => setDepartureProcedurePickerOpen(false)}
        />
        <ProcedureSelectorOverlay
          open={arrivalProcedurePickerOpen && !collapsed}
          side="arrival"
          catalog={arrivalProcedures}
          routeText={routeText}
          departureIcao={dep}
          arrivalIcao={arr}
          runway={arrivalRunway}
          procedure={arrivalStar}
          approach={arrivalApproach}
          onPatch={applyDispatchPatch}
          onClose={() => setArrivalProcedurePickerOpen(false)}
        />
      </div>
    </div>
  );
}
