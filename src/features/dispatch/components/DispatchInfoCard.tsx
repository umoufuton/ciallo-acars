import {
  AircraftSelectButton,
  EditableFieldLabel,
  FlightLevelInput,
  HomeMapDataPanel,
  HudInput,
  HudTextarea,
  ProcedureSelectButton,
  SelectableFieldLabel,
} from '@/features/dispatch/components/QuickDispatchFields';
import { useI18n } from '@/i18n';

export function DispatchInfoCard({
  aircraftSelection,
  aircraftSelectionEnabled,
  missingAircraft,
  locked,
  onOpenAircraftPicker,
  routeText,
  routePlaceholder,
  onRouteChange,
  onRouteCommit,
  departureProcedureLabel,
  arrivalProcedureLabel,
  onOpenDepartureProcedurePicker,
  onOpenArrivalProcedurePicker,
  cruiseLevel,
  onCruiseLevelChange,
  onCruiseLevelCommit,
  cruiseLevelLocked,
  costIndex,
  onCostIndexChange,
  passengerCount,
  onPassengerCountChange,
  zfwKg,
  onZfwKgChange,
  fuelKg,
  onFuelKgChange,
  takeoffWeightKg,
  onTakeoffWeightKgChange,
}: {
  aircraftSelection: string;
  aircraftSelectionEnabled: boolean;
  missingAircraft: boolean;
  locked: boolean;
  onOpenAircraftPicker: () => void;
  routeText: string;
  routePlaceholder: string;
  onRouteChange: (value: string) => void;
  onRouteCommit: (value: string) => void;
  departureProcedureLabel: string;
  arrivalProcedureLabel: string;
  onOpenDepartureProcedurePicker: () => void;
  onOpenArrivalProcedurePicker: () => void;
  cruiseLevel: string;
  onCruiseLevelChange: (value: string) => void;
  onCruiseLevelCommit: (value: string) => void;
  cruiseLevelLocked: boolean;
  costIndex: string;
  onCostIndexChange: (value: string) => void;
  passengerCount: string;
  onPassengerCountChange: (value: string) => void;
  zfwKg: string;
  onZfwKgChange: (value: string) => void;
  fuelKg: string;
  onFuelKgChange: (value: string) => void;
  takeoffWeightKg: string;
  onTakeoffWeightKgChange: (value: string) => void;
}) {
  const { copy } = useI18n();

  return (
    <HomeMapDataPanel title={copy.dispatch.dispatchInfo}>
      <div className="rounded-[9px] border border-white/[0.09] bg-black/35 px-2.5 py-2.5">
        <div className="grid gap-2">
          <label className="grid gap-1">
            <SelectableFieldLabel>{copy.common.fields.aircraft}</SelectableFieldLabel>
            <AircraftSelectButton
              value={aircraftSelection}
              disabled={locked || !aircraftSelectionEnabled}
              requiredMissing={missingAircraft && aircraftSelectionEnabled}
              placeholder={aircraftSelectionEnabled ? copy.dispatch.selectAircraft : copy.dispatch.selectFlightFirst}
              onClick={onOpenAircraftPicker}
            />
          </label>
          <label className="grid gap-1">
            <EditableFieldLabel>{copy.common.fields.route}</EditableFieldLabel>
            <HudTextarea
              value={routeText}
              disabled={false}
              placeholder={routePlaceholder}
              onChange={(value) => onRouteChange(value.toUpperCase())}
              onBlur={onRouteCommit}
            />
          </label>
          <div className="grid gap-2">
            <label className="grid gap-1">
              <SelectableFieldLabel>{copy.dispatch.departureProcedure}</SelectableFieldLabel>
              <ProcedureSelectButton
                label={copy.dispatch.fields.depProcedure}
                value={departureProcedureLabel}
                disabled={false}
                onClick={onOpenDepartureProcedurePicker}
              />
            </label>
            <label className="grid gap-1">
              <SelectableFieldLabel>{copy.dispatch.arrivalProcedure}</SelectableFieldLabel>
              <ProcedureSelectButton
                label={copy.dispatch.fields.arrProcedure}
                value={arrivalProcedureLabel}
                disabled={false}
                onClick={onOpenArrivalProcedurePicker}
              />
            </label>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="grid gap-1">
            <EditableFieldLabel>{copy.common.fields.cruise}</EditableFieldLabel>
            <FlightLevelInput
              value={cruiseLevel}
              disabled={cruiseLevelLocked}
              onChange={onCruiseLevelChange}
              onCommit={onCruiseLevelCommit}
            />
          </label>
          <label className="grid gap-1">
            <EditableFieldLabel>{copy.common.fields.costIndex}</EditableFieldLabel>
            <HudInput value={costIndex} disabled={false} onChange={onCostIndexChange} />
          </label>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="grid gap-1">
            <EditableFieldLabel>{copy.dispatch.fields.pax}</EditableFieldLabel>
            <HudInput value={passengerCount} icon="pax" disabled={false} onChange={onPassengerCountChange} />
          </label>
          <label className="grid gap-1">
            <EditableFieldLabel>{copy.dispatch.fields.zfwKg}</EditableFieldLabel>
            <HudInput value={zfwKg} disabled={false} onChange={onZfwKgChange} />
          </label>
          <label className="grid gap-1">
            <EditableFieldLabel>{copy.dispatch.fields.fuelKg}</EditableFieldLabel>
            <HudInput value={fuelKg} disabled={false} onChange={onFuelKgChange} />
          </label>
          <label className="grid gap-1">
            <EditableFieldLabel>{copy.dispatch.fields.towKg}</EditableFieldLabel>
            <HudInput value={takeoffWeightKg} disabled={false} onChange={onTakeoffWeightKgChange} />
          </label>
        </div>
      </div>
    </HomeMapDataPanel>
  );
}
