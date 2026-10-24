import type { DispatchFlightOption } from '@/stores/dispatch';
import {
  EditableFieldLabel,
  HomeMapDataPanel,
  HudInfoRow,
  HudInput,
  SelectableFieldLabel,
  VccaFlightSelectButton,
} from '@/features/dispatch/components/QuickDispatchFields';
import { selectedFlightDisplayValue } from '@/features/dispatch/lib/flightSelection';
import { useI18n } from '@/i18n';

export function FlightInfoCard({
  simbriefImporting,
  onImportSimbrief,
  isVccaDispatch,
  selectedFlight,
  hasVccaRouteOptions,
  locked,
  missingFlightNumber,
  flightNumber,
  onFlightNumberChange,
  onOpenFlightPicker,
  plannedDeparture,
  plannedArrival,
  onPlannedDepartureChange,
  onPlannedArrivalChange,
  dep,
  arr,
  departureName,
  arrivalName,
  distanceLabel,
  estimatedTime,
}: {
  simbriefImporting: boolean;
  onImportSimbrief: () => void;
  isVccaDispatch: boolean;
  selectedFlight: DispatchFlightOption | undefined;
  hasVccaRouteOptions: boolean;
  locked: boolean;
  missingFlightNumber: boolean;
  flightNumber: string;
  onFlightNumberChange: (value: string) => void;
  onOpenFlightPicker: () => void;
  plannedDeparture: string;
  plannedArrival: string;
  onPlannedDepartureChange: (value: string) => void;
  onPlannedArrivalChange: (value: string) => void;
  dep: string;
  arr: string;
  departureName: string;
  arrivalName: string;
  distanceLabel: string;
  estimatedTime: string;
}) {
  const { copy } = useI18n();
  const useVccaSelector = isVccaDispatch && selectedFlight && hasVccaRouteOptions;

  return (
    <HomeMapDataPanel
      title={copy.dispatch.flightInfo}
      action={
        <button
          type="button"
          onClick={onImportSimbrief}
          disabled={simbriefImporting}
          className="pointer-events-auto rounded-[7px] border border-[#FF6363]/24 bg-[#FF6363]/8 px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] text-rose-100 transition-colors hover:bg-[#FF6363]/14 disabled:cursor-wait disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#7f8794]"
        >
          {simbriefImporting ? copy.dispatch.importingSimbrief : copy.dispatch.importFromSimbrief}
        </button>
      }
    >
      <div className="rounded-[9px] border border-white/[0.09] bg-black/35 px-2.5 py-2.5">
        <div className="mb-2 rounded-[7px] border border-[#FF6363]/14 bg-[#FF6363]/[0.035] px-2 py-1.5 text-[9px] leading-3 text-[#aab3c2]">
          {copy.dispatch.editableHint}
        </div>
        <div className="grid gap-2">
          <label className="grid gap-1">
            {useVccaSelector ? <SelectableFieldLabel>{copy.common.fields.flightNo}</SelectableFieldLabel> : <EditableFieldLabel>{copy.common.fields.flightNo}</EditableFieldLabel>}
            {useVccaSelector ? (
              <VccaFlightSelectButton
                value={selectedFlightDisplayValue(selectedFlight, true)}
                disabled={locked}
                requiredMissing={missingFlightNumber}
                onClick={onOpenFlightPicker}
              />
            ) : (
              <HudInput
                value={flightNumber}
                placeholder="QUICK"
                disabled={locked}
                onChange={(value) => onFlightNumberChange(value.toUpperCase())}
              />
            )}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              <EditableFieldLabel>STD</EditableFieldLabel>
              <HudInput value={plannedDeparture} type="time" disabled={false} onChange={onPlannedDepartureChange} />
            </label>
            <label className="grid gap-1">
              <EditableFieldLabel>STA</EditableFieldLabel>
              <HudInput value={plannedArrival} type="time" disabled={false} onChange={onPlannedArrivalChange} />
            </label>
          </div>
          <div className="grid gap-1.5">
            <HudInfoRow label={copy.common.fields.route} value={<>{dep} → {arr}</>} />
            <HudInfoRow label={copy.common.fields.departure} value={departureName} />
            <HudInfoRow label={copy.common.fields.arrival} value={arrivalName} />
            <HudInfoRow label={copy.common.fields.distance} value={distanceLabel} />
            <HudInfoRow label={copy.common.fields.ete} value={estimatedTime} />
          </div>
        </div>
      </div>
    </HomeMapDataPanel>
  );
}
