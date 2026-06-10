import { useState, type ReactNode } from 'react';
import { AlertCircle, Check, FileText, Pencil, Route, Search } from 'lucide-react';
import type { DispatchFlightOption } from '@/stores/dispatch';
import type { RouteAvailability } from '@/features/dispatch/uiTypes';
import { WeatherHudBlock } from '@/features/weather/components/WeatherHudBlock';
import type { AirportMetarStatus } from '@/features/weather/types';
import {
  AircraftSelectButton,
  FlightLevelInput,
  HudInput,
  HudTextarea,
  ProcedureSelectButton,
} from '@/features/dispatch/components/QuickDispatchFields';
import { selectedFlightDisplayValue } from '@/features/dispatch/lib/flightSelection';
import { cn } from '@/lib/utils';
import { formatCopy, useI18n } from '@/i18n';

function BriefingSection({
  eyebrow,
  title,
  action,
  children,
}: {
  eyebrow?: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-[10px] border border-white/[0.12] bg-[rgba(12,12,12,0.88)] p-3.5 shadow-[0_14px_30px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-2xl backdrop-saturate-150">
      <div className="mb-2.5 flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
          {eyebrow ? <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#6f7784]">{eyebrow}</div> : null}
          <div className="mt-0.5 truncate text-[12px] font-medium text-[#f2f6fb]">{title}</div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function RequiredItem({ label, done }: { label: string; done: boolean }) {
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-[7px] border px-2 py-1.5',
        done
          ? 'border-emerald-200/14 bg-emerald-200/[0.045] text-emerald-50/90'
          : 'border-[#FF6363]/26 bg-[#FF6363]/[0.07] text-rose-50 shadow-[0_0_16px_rgba(255,99,99,0.12)]'
      )}
    >
      <span
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
          done ? 'border-emerald-200/30 bg-emerald-200/10' : 'border-[#FF9C96]/38 bg-[#FF6363]/10'
        )}
      >
        {done ? <Check className="h-2.5 w-2.5" /> : <AlertCircle className="h-2.5 w-2.5" />}
      </span>
      <span className="truncate font-mono text-[9px] uppercase tracking-[0.08em]">{label}</span>
    </div>
  );
}

function MetricInput({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1 rounded-[8px] border border-white/[0.1] bg-[rgba(255,255,255,0.06)] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
      <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#7f8794]">{label}</span>
      {children}
    </label>
  );
}

function RouteSourcePill({ routeAvailability }: { routeAvailability: RouteAvailability }) {
  const { copy } = useI18n();
  const routeLabel =
    routeAvailability.status === 'checking'
      ? copy.dispatch.routeSourceChecking
      : routeAvailability.status === 'available'
        ? formatCopy(copy.dispatch.routeSourceAvailable, { count: routeAvailability.routeCount })
        : routeAvailability.status === 'empty'
          ? copy.dispatch.routeSourceEmpty
          : routeAvailability.status === 'error'
            ? copy.dispatch.routeSourceError
            : copy.dispatch.routeSourceSelectAirports;
  const routeTone =
    routeAvailability.status === 'available'
      ? 'border-[#FF6363]/30 bg-[#FF6363]/12 text-rose-100'
      : routeAvailability.status === 'checking'
        ? 'border-amber-200/25 bg-amber-200/10 text-amber-100'
        : 'border-white/[0.08] bg-white/[0.025] text-[#8A94A3]';

  return <span className={cn('rounded-full border px-2 py-1 font-mono text-[8px] uppercase tracking-[0.1em]', routeTone)}>{routeLabel}</span>;
}

function parseTimeToMinutes(value: string) {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function parseDurationToMinutes(value: string) {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours < 0 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function formatMinutesAsTime(value: number) {
  const normalized = ((Math.round(value) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function FlightTimeRail({
  plannedDeparture,
  plannedArrival,
  estimatedTime,
  onPlannedDepartureChange,
  onPlannedArrivalChange,
}: {
  plannedDeparture: string;
  plannedArrival: string;
  estimatedTime: string;
  onPlannedDepartureChange: (value: string) => void;
  onPlannedArrivalChange: (value: string) => void;
}) {
  const { copy } = useI18n();
  return (
    <div className="rounded-[9px] border border-white/[0.07] bg-white/[0.032] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        <TimeNode label="STD" value={plannedDeparture} onChange={onPlannedDepartureChange} />
        <div className="flex min-w-[62px] items-center justify-center gap-1.5">
          <span className="h-px w-3 bg-[#FF8A84]/28" />
          <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-[#8b95a4]">{copy.common.fields.ete} {estimatedTime || '--:--'}</span>
          <span className="h-px w-3 bg-[#FF8A84]/28" />
        </div>
        <TimeNode label="STA" value={plannedArrival} onChange={onPlannedArrivalChange} />
      </div>
    </div>
  );
}

function TimeNode({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label
      className="group/time grid min-w-0 gap-0.5 rounded-[7px] border border-transparent px-1.5 py-1 transition-[border-color,background-color] hover:border-white/[0.07] hover:bg-white/[0.028] focus-within:border-[#FF8A84]/28 focus-within:bg-[#FF6363]/[0.035]"
    >
      <span className="flex items-center gap-1.5 font-mono text-[8px] uppercase tracking-[0.18em] text-[#8b95a4]">
        <span>{label}</span>
        <Pencil className="h-3 w-3 text-[#FF9C96]/65 opacity-0 transition-opacity group-hover/time:opacity-100 group-focus-within/time:opacity-100" />
      </span>
      <input
        type="time"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-7 w-full min-w-[86px] bg-transparent p-0 font-mono text-[18px] leading-none text-[#FEFEFE] outline-none transition-colors placeholder:text-[#665f64] focus:text-[#ffd8d4] [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
      />
    </label>
  );
}

export function DispatchBriefingPanel({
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
  aircraftSelection,
  aircraftSelectionEnabled,
  missingAircraft,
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
  departureMetar,
  arrivalMetar,
  routeAvailability,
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
  aircraftSelection: string;
  aircraftSelectionEnabled: boolean;
  missingAircraft: boolean;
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
  departureMetar: AirportMetarStatus;
  arrivalMetar: AirportMetarStatus;
  routeAvailability: RouteAvailability;
}) {
  const { copy } = useI18n();
  const [routeExpanded, setRouteExpanded] = useState(false);
  const [flightNumberEditing, setFlightNumberEditing] = useState(false);
  const useVccaSelector = isVccaDispatch && selectedFlight && hasVccaRouteOptions;
  const callSignValue = isVccaDispatch
    ? selectedFlightDisplayValue(selectedFlight, true)
    : selectedFlight?.callsign || selectedFlight?.flightNumber || flightNumber;
  const hasAirports = dep !== '----' && arr !== '----';
  const hasRoute = routeText.trim().length > 0;
  const flightNumberReady = isVccaDispatch ? !missingFlightNumber && Boolean(callSignValue.trim()) : !missingFlightNumber;
  const aircraftReady = isVccaDispatch ? !missingAircraft && Boolean(aircraftSelection) : true;
  const eteMinutes = parseDurationToMinutes(estimatedTime);

  const handlePlannedDepartureChange = (value: string) => {
    onPlannedDepartureChange(value);
    const stdMinutes = parseTimeToMinutes(value);
    if (stdMinutes != null && eteMinutes != null) {
      onPlannedArrivalChange(formatMinutesAsTime(stdMinutes + eteMinutes));
    }
  };

  const handlePlannedArrivalChange = (value: string) => {
    onPlannedArrivalChange(value);
    const staMinutes = parseTimeToMinutes(value);
    if (staMinutes != null && eteMinutes != null) {
      onPlannedDepartureChange(formatMinutesAsTime(staMinutes - eteMinutes));
    }
  };

  return (
    <div className="space-y-2.5">
      <section className="rounded-[12px] border border-[#FF6363]/22 bg-[radial-gradient(circle_at_20%_0%,rgba(255,99,99,0.18),transparent_34%),linear-gradient(135deg,rgba(18,18,18,0.96),rgba(8,8,8,0.92))] p-4 shadow-[0_18px_38px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.055)] backdrop-blur-2xl backdrop-saturate-150">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[8px] uppercase tracking-[0.18em] text-[#8b95a4]">{copy.dispatch.flightIdentity}</div>
            <div className="group/flight mt-1.5 min-w-0">
              {!useVccaSelector && flightNumberEditing ? (
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[8px] border border-[#FF6363]/28 bg-[#FF6363]/[0.045] py-1 pr-1">
                  <input
                    autoFocus
                    value={flightNumber}
                    placeholder={copy.common.fields.flightNo}
                    disabled={locked}
                    onChange={(event) => onFlightNumberChange(event.target.value.toUpperCase())}
                    onBlur={() => setFlightNumberEditing(false)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                      if (event.key === 'Escape') {
                        setFlightNumberEditing(false);
                        event.currentTarget.blur();
                      }
                    }}
                    className="min-w-0 bg-transparent font-mono text-[24px] leading-none text-[#FEFEFE] outline-none placeholder:text-[#776a70] disabled:cursor-not-allowed disabled:text-[#8b95a4]"
                  />
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-white/[0.08] bg-black/30 text-[#dce5f2]">
                    <Pencil className="h-3.5 w-3.5" />
                  </span>
                </div>
              ) : (
                <div
                  className={cn(
                    'flex min-w-0 items-center gap-2 rounded-[8px] border border-transparent py-1 pr-1',
                    missingFlightNumber && !locked && 'animate-pulse'
                  )}
                >
                  <div className={cn('truncate font-mono text-[24px] leading-none', callSignValue ? 'text-[#FEFEFE]' : 'text-[#776a70]')}>
                    {callSignValue || copy.common.fields.flightNo}
                  </div>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      if (useVccaSelector) {
                        onOpenFlightPicker();
                        return;
                      }
                      setFlightNumberEditing(true);
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-white/[0.08] bg-black/30 text-[#8b95a4] opacity-0 transition-[opacity,background-color,border-color,color] hover:border-[#FF6363]/28 hover:bg-[#FF6363]/10 hover:text-[#ffd0ca] disabled:cursor-not-allowed group-hover/flight:opacity-100 focus-visible:opacity-100"
                    title={useVccaSelector ? copy.dispatch.selectFlightNumber : copy.dispatch.editFlightNumber}
                  >
                    {useVccaSelector ? <Search className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                  </button>
                </div>
              )}
            </div>
            <div className="mt-2 flex min-w-0 items-center gap-2 font-mono text-[13px] text-[#dfe7f2]">
              <span>{dep}</span>
              <span className="text-[#FF8A84]">→</span>
              <span>{arr}</span>
              <span className="h-1 w-1 shrink-0 rounded-full bg-white/25" />
              <span className="truncate text-[11px] text-[#9aa4b2]">{distanceLabel} · {estimatedTime}</span>
            </div>
            <div className="mt-1.5 truncate text-[11px] text-[#8f9aaa]">
              {departureName} → {arrivalName}
            </div>
          </div>
          <button
            type="button"
            onClick={onImportSimbrief}
            disabled={simbriefImporting}
            className="pointer-events-auto inline-flex shrink-0 items-center gap-1.5 rounded-[7px] border border-[#FF6363]/24 bg-[#FF6363]/8 px-2 py-1 font-mono text-[8px] uppercase tracking-[0.1em] text-rose-100 transition-colors hover:bg-[#FF6363]/14 disabled:cursor-wait disabled:border-white/[0.08] disabled:bg-white/[0.025] disabled:text-[#7f8794]"
          >
            <FileText className="h-3 w-3" />
            {simbriefImporting ? copy.dispatch.importingSimbrief : copy.dispatch.simbrief.title}
          </button>
        </div>

        <div className="mt-3 grid gap-2">
          <FlightTimeRail
            plannedDeparture={plannedDeparture}
            plannedArrival={plannedArrival}
            estimatedTime={estimatedTime}
            onPlannedDepartureChange={handlePlannedDepartureChange}
            onPlannedArrivalChange={handlePlannedArrivalChange}
          />
          <AircraftSelectButton
            value={aircraftSelection}
            disabled={locked || !aircraftSelectionEnabled}
            requiredMissing={missingAircraft && aircraftSelectionEnabled}
            placeholder={aircraftSelectionEnabled ? copy.dispatch.selectAircraft : copy.dispatch.selectFlightFirst}
            variant="identity"
            onClick={onOpenAircraftPicker}
          />
        </div>
      </section>

      <BriefingSection eyebrow={copy.dispatch.gate} title={copy.dispatch.requiredBeforeAcars}>
        <div className="grid grid-cols-2 gap-1.5">
          <RequiredItem label={copy.dispatch.fields.airports} done={hasAirports} />
          <RequiredItem label={copy.common.fields.flightNo} done={flightNumberReady} />
          <RequiredItem label={copy.common.fields.aircraft} done={aircraftReady} />
          <RequiredItem label={copy.common.fields.route} done={hasRoute} />
        </div>
      </BriefingSection>

      <BriefingSection
        eyebrow={copy.dispatch.plan}
        title={copy.dispatch.routeAndProcedures}
        action={<RouteSourcePill routeAvailability={routeAvailability} />}
      >
        <div className="grid gap-2">
          <ProcedureSelectButton label="DEP RWY / SID / TRANS" value={departureProcedureLabel} disabled={false} onClick={onOpenDepartureProcedurePicker} />
          <ProcedureSelectButton label="ARR RWY / STAR / APP" value={arrivalProcedureLabel} disabled={false} onClick={onOpenArrivalProcedurePicker} />
          <div className="rounded-[8px] border border-white/[0.1] bg-[rgba(255,255,255,0.06)] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
            <button
              type="button"
              onClick={() => setRouteExpanded((value) => !value)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <span className="inline-flex min-w-0 items-center gap-2">
                <Route className="h-3.5 w-3.5 shrink-0 text-[#FF9C96]/75" />
                <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-[#7f8794]">{copy.dispatch.enroute}</span>
              </span>
              <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-[#ffb0aa]">{routeExpanded ? copy.dispatch.hideRoute : copy.dispatch.editRoute}</span>
            </button>
            {routeExpanded ? (
              <div className="mt-2">
                <HudTextarea
                  value={routeText}
                  disabled={false}
                  placeholder={routePlaceholder}
                  onChange={(value) => onRouteChange(value.toUpperCase())}
                  onBlur={onRouteCommit}
                />
              </div>
            ) : (
              <div className={cn('mt-2 max-h-[48px] overflow-hidden whitespace-pre-wrap break-words font-mono text-[10px] leading-4', routeText ? 'text-[#dfe7f2]' : 'text-[#665f64]')}>
                {routeText || routePlaceholder}
              </div>
            )}
          </div>
        </div>
      </BriefingSection>

      <BriefingSection eyebrow={copy.dispatch.aircraft} title={copy.dispatch.performanceAndPayload}>
        <div className="grid grid-cols-2 gap-2">
          <MetricInput label="Cruise">
            <FlightLevelInput value={cruiseLevel} disabled={cruiseLevelLocked} onChange={onCruiseLevelChange} onCommit={onCruiseLevelCommit} />
          </MetricInput>
          <MetricInput label="Cost Index">
            <HudInput value={costIndex} disabled={false} onChange={onCostIndexChange} />
          </MetricInput>
          <MetricInput label="PAX">
            <HudInput value={passengerCount} icon="pax" disabled={false} onChange={onPassengerCountChange} />
          </MetricInput>
          <MetricInput label="ZFW KG">
            <HudInput value={zfwKg} disabled={false} onChange={onZfwKgChange} />
          </MetricInput>
          <MetricInput label="Fuel KG">
            <HudInput value={fuelKg} disabled={false} onChange={onFuelKgChange} />
          </MetricInput>
          <MetricInput label="TOW KG">
            <HudInput value={takeoffWeightKg} disabled={false} onChange={onTakeoffWeightKgChange} />
          </MetricInput>
        </div>
      </BriefingSection>

      <BriefingSection eyebrow={copy.dispatch.weatherSection} title={copy.dispatch.departureArrivalWeather}>
        <div className="space-y-2">
          <WeatherHudBlock label={copy.common.fields.departure} icao={dep} metar={departureMetar} />
          <WeatherHudBlock label={copy.common.fields.arrival} icao={arr} metar={arrivalMetar} />
        </div>
      </BriefingSection>
    </div>
  );
}
