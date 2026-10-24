import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Search } from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import { cn } from '@/lib/utils';
import {
  createAccountAircraft,
  importAccountAircraft,
  listAccountAircraft,
  listAirlineAircraft,
  listRouteAircraftOptions,
  listRouteFleetTypes,
} from '@/features/dispatch/api';
import type {
  AccountAircraftApiRecord,
  AccountAircraftApiResponse,
  AirlineAircraftApiRecord,
  AirlineAircraftApiResponse,
  RouteFleetTypesApiResponse,
} from '@/features/dispatch/types';
import { formatCopy, useI18n } from '@/i18n';

export type AccountAircraftItem = {
  id: number;
  registration: string;
  aircraftTypeIcao: string;
  nickname: string | null;
  sourceType: string | null;
  sourceAircraftId: string | null;
  sourceAircraftExternalId: string | null;
  sourceAircraftRegistration: string | null;
};

export type AirlineAircraftItem = {
  id: string;
  sourceAircraftId: string | null;
  name: string;
  registration: string;
  selcal: string | null;
  passengers: number | null;
  sourceFleetId: number | null;
  fleetName: string | null;
  fleetTypeCode: string | null;
};

type VccaFleetTypeOption = {
  typeCode: string;
  fleetName: string | null;
  sourceFleetIds: number[];
  aircraftCountHint: number;
};

function isTauriRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function terminalDebugLog(label: string, payload: Record<string, unknown>) {
  console.info(`[${label}]`, payload);
  if (!isTauriRuntime()) return;
  void invoke('debug_log', { label, payload }).catch(() => undefined);
}

function toNumber(value: unknown, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  const parsed = toNumber(value, Number.NaN);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeOperatorCode(value: string | null | undefined) {
  const normalized = value?.trim().toUpperCase() ?? '';
  const match = normalized.match(/^[A-Z]{3}/);
  return match?.[0] ?? '';
}

function normalizeAccountAircraft(record: AccountAircraftApiRecord): AccountAircraftItem | null {
  const id = toNumber(record.id, Number.NaN);
  const registration = typeof record.registration === 'string' ? record.registration.trim().toUpperCase() : '';
  const aircraftTypeIcao = typeof record.aircraft_type_icao === 'string' ? record.aircraft_type_icao.trim().toUpperCase() : '';
  if (!Number.isFinite(id) || !registration || !aircraftTypeIcao) return null;
  return {
    id,
    registration,
    aircraftTypeIcao,
    nickname: typeof record.nickname === 'string' && record.nickname.trim() ? record.nickname.trim() : null,
    sourceType: typeof record.source_type === 'string' && record.source_type.trim() ? record.source_type.trim() : null,
    sourceAircraftId: record.source_aircraft_id == null ? null : String(record.source_aircraft_id),
    sourceAircraftExternalId: record.source_aircraft_external_id == null ? null : String(record.source_aircraft_external_id),
    sourceAircraftRegistration:
      typeof record.source_aircraft_registration === 'string' && record.source_aircraft_registration.trim()
        ? record.source_aircraft_registration.trim().toUpperCase()
        : null,
  };
}

function normalizeAccountAircraftPayload(payload: AccountAircraftApiResponse): AccountAircraftItem[] {
  const data = payload.data;
  const records = Array.isArray(data) ? data : data ? [data] : [];
  return records
    .map(normalizeAccountAircraft)
    .filter((aircraft): aircraft is AccountAircraftItem => aircraft != null);
}

function normalizeAirlineAircraft(record: AirlineAircraftApiRecord): AirlineAircraftItem | null {
  const registration = typeof record.registration === 'string' ? record.registration.trim().toUpperCase() : '';
  if (!registration) return null;
  const id = record.id == null ? record.source_aircraft_id : record.id;
  const sourceAircraftId = record.source_aircraft_id == null ? null : String(record.source_aircraft_id);
  return {
    id: id == null ? registration : String(id),
    sourceAircraftId,
    name: typeof record.name === 'string' && record.name.trim() ? record.name.trim() : registration,
    registration,
    selcal: typeof record.selcal === 'string' && record.selcal.trim() ? record.selcal.trim().toUpperCase() : null,
    passengers: typeof record.passengers === 'number' && Number.isFinite(record.passengers) ? record.passengers : null,
    sourceFleetId: toNullableNumber(record.fleet_source_fleet_id ?? record.source_fleet_id),
    fleetName: typeof record.fleet_name === 'string' && record.fleet_name.trim() ? record.fleet_name.trim() : null,
    fleetTypeCode: typeof record.fleet_type_code === 'string' && record.fleet_type_code.trim() ? record.fleet_type_code.trim().toUpperCase() : null,
  };
}

function normalizeAirlineAircraftPayload(payload: AirlineAircraftApiResponse): AirlineAircraftItem[] {
  return (payload.data ?? [])
    .map(normalizeAirlineAircraft)
    .filter((aircraft): aircraft is AirlineAircraftItem => aircraft != null);
}

function normalizeRouteFleetTypePayload(payload: RouteFleetTypesApiResponse): VccaFleetTypeOption[] {
  return (payload.data ?? [])
    .map((record) => {
      const typeCode = typeof record.type_code === 'string' ? record.type_code.trim().toUpperCase() : '';
      const sourceFleetIds = Array.from(
        new Set(
          (record.source_fleet_ids ?? [])
            .map((value) => (typeof value === 'number' ? value : Number(value)))
            .filter((value) => Number.isFinite(value))
        )
      );
      if (!typeCode || sourceFleetIds.length === 0) return null;
      return {
        typeCode,
        fleetName: typeof record.display_name === 'string' && record.display_name.trim() ? record.display_name.trim() : null,
        sourceFleetIds,
        aircraftCountHint: sourceFleetIds.length,
      };
    })
    .filter((type): type is VccaFleetTypeOption => type != null);
}

function accountAircraftSourceKeys(aircraft: AccountAircraftItem) {
  return [aircraft.sourceAircraftId, aircraft.sourceAircraftExternalId].filter((value): value is string => Boolean(value));
}

export function AircraftSelectorOverlay({
  open,
  mode = 'personal',
  selectedAircraftId,
  selectedAircraftType,
  selectedRegistration,
  vccaRouteIdentifier,
  vccaOperatorCode,
  vccaCallsign,
  onSelect,
  onSelectVcca,
  onClose,
}: {
  open: boolean;
  mode?: 'personal' | 'vcca';
  selectedAircraftId?: number;
  selectedAircraftType?: string;
  selectedRegistration: string;
  vccaRouteIdentifier?: string | null;
  vccaOperatorCode?: string | null;
  vccaCallsign?: string | null;
  onSelect: (aircraft: AccountAircraftItem) => void;
  onSelectVcca?: (aircraft: AirlineAircraftItem) => void;
  onClose: () => void;
}) {
  const { copy } = useI18n();
  const token = useAuthStore((state) => state.token);
  const [createOpen, setCreateOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [accountAircraft, setAccountAircraft] = useState<AccountAircraftItem[]>([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [manualRegistration, setManualRegistration] = useState('');
  const [manualType, setManualType] = useState('');
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [importQuery, setImportQuery] = useState('');
  const [airlineAircraft, setAirlineAircraft] = useState<AirlineAircraftItem[]>([]);
  const [airlineLoading, setAirlineLoading] = useState(false);
  const [airlineError, setAirlineError] = useState<string | null>(null);
  const [vccaFleetTypes, setVccaFleetTypes] = useState<VccaFleetTypeOption[]>([]);
  const [vccaFleetTypesLoading, setVccaFleetTypesLoading] = useState(false);
  const [selectedVccaType, setSelectedVccaType] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);
  const vccaRouteKey = vccaRouteIdentifier?.trim() ?? '';
  const vccaOperatorKey = normalizeOperatorCode(vccaOperatorCode) || normalizeOperatorCode(vccaCallsign);

  const loadAccountAircraft = useCallback(async (search = query) => {
    if (!token) {
      setAccountAircraft([]);
      setAccountError(copy.dispatch.aircraftSelector.loginRequired);
      return;
    }
    setAccountLoading(true);
    setAccountError(null);
    try {
      const payload = await listAccountAircraft(token, search);
      setAccountAircraft(normalizeAccountAircraftPayload(payload));
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : copy.dispatch.aircraftSelector.personalLoadFailed);
    } finally {
      setAccountLoading(false);
    }
  }, [copy.dispatch.aircraftSelector.loginRequired, copy.dispatch.aircraftSelector.personalLoadFailed, query, token]);

  useEffect(() => {
    if (!open || mode !== 'personal') return;
    void loadAccountAircraft('');
  }, [loadAccountAircraft, mode, open]);

  useEffect(() => {
    if (!open || mode !== 'personal') return;
    const timeout = window.setTimeout(() => void loadAccountAircraft(query), 220);
    return () => window.clearTimeout(timeout);
  }, [loadAccountAircraft, mode, open, query]);

  useEffect(() => {
    if (!open || (mode === 'personal' && !createOpen)) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setAirlineLoading(true);
      setAirlineError(null);
      try {
        const q = importQuery.trim().toUpperCase();
        const selectedType = selectedVccaType?.trim().toUpperCase() || '';
        if (mode === 'vcca' && selectedType && vccaRouteKey) {
          const payload = await listRouteAircraftOptions({
            routeIdentifier: vccaRouteKey,
            typeCode: selectedType,
            operatorCode: vccaOperatorKey,
            query: q,
            signal: controller.signal,
          });
          terminalDebugLog('home-v2:vcca-aircraft-options', {
            route: vccaRouteKey,
            operatorCode: vccaOperatorKey,
            typeCode: selectedType,
            query: q || null,
            count: payload.count ?? payload.data?.length ?? 0,
            debug: (payload as Record<string, unknown>).debug ?? null,
          });
          setAirlineAircraft(normalizeAirlineAircraftPayload(payload));
        } else if (mode === 'vcca') {
          setAirlineAircraft([]);
        } else {
          const payload = await listAirlineAircraft(q, controller.signal);
          setAirlineAircraft(normalizeAirlineAircraftPayload(payload));
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setAirlineError(error instanceof Error ? error.message : copy.dispatch.aircraftSelector.fleetLoadFailed);
      } finally {
        setAirlineLoading(false);
      }
    }, 220);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [copy.dispatch.aircraftSelector.fleetLoadFailed, createOpen, importQuery, mode, open, selectedVccaType, vccaOperatorKey, vccaRouteKey]);

  useEffect(() => {
    if (!open || mode !== 'vcca') return;
    const identifier = vccaRouteKey;
    if (!identifier) {
      setVccaFleetTypes([]);
      setSelectedVccaType(null);
      setAirlineAircraft([]);
      return;
    }
    const controller = new AbortController();
    const run = async () => {
      setVccaFleetTypesLoading(true);
      setAirlineError(null);
      try {
        const payload = await listRouteFleetTypes(identifier, vccaOperatorKey, controller.signal);
        terminalDebugLog('home-v2:vcca-fleet-types', {
          route: identifier,
          operatorCode: vccaOperatorKey || null,
          count: payload.count ?? payload.data?.length ?? 0,
          debug: (payload as Record<string, unknown>).debug ?? null,
        });
        const nextTypes = normalizeRouteFleetTypePayload(payload);
        setVccaFleetTypes(nextTypes);
        setSelectedVccaType((current) => (current && nextTypes.some((type) => type.typeCode === current) ? current : nextTypes[0]?.typeCode ?? null));
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setVccaFleetTypes([]);
        setSelectedVccaType(null);
        setAirlineError(error instanceof Error ? error.message : copy.dispatch.aircraftSelector.typeListLoadFailed);
      } finally {
        setVccaFleetTypesLoading(false);
      }
    };
    void run();
    return () => controller.abort();
  }, [copy.dispatch.aircraftSelector.typeListLoadFailed, mode, open, vccaOperatorKey, vccaRouteKey]);

  const resetCreateFlow = useCallback(() => {
    setCreateOpen(false);
    setManualRegistration('');
    setManualType('');
    setManualError(null);
    setImportQuery('');
    setImportError(null);
    setAirlineError(null);
    setImportingId(null);
    setSelectedVccaType(null);
    setAirlineAircraft([]);
  }, []);

  const closeSelector = useCallback(() => {
    resetCreateFlow();
    onClose();
  }, [onClose, resetCreateFlow]);

  if (!open) return null;

  const importedSourceKeys = new Set(accountAircraft.flatMap(accountAircraftSourceKeys));
  const importedRegistrations = new Set(accountAircraft.map((aircraft) => aircraft.registration));

  const handleCreateManual = async () => {
    const registration = manualRegistration.trim().toUpperCase();
    const aircraftTypeIcao = manualType.trim().toUpperCase();
    if (!registration || !aircraftTypeIcao || !token) return;
    setManualSaving(true);
    setManualError(null);
    try {
      const payload = await createAccountAircraft(token, { registration, aircraft_type_icao: aircraftTypeIcao });
      const created = normalizeAccountAircraftPayload(payload)[0];
      if (created) {
        setManualRegistration('');
        setManualType('');
        setAccountAircraft((current) => [created, ...current.filter((aircraft) => aircraft.id !== created.id)]);
        onSelect(created);
        closeSelector();
      } else {
        await loadAccountAircraft('');
      }
    } catch (error) {
      setManualError(error instanceof Error ? error.message : copy.dispatch.aircraftSelector.createFailed);
    } finally {
      setManualSaving(false);
    }
  };

  const handleImport = async (aircraft: AirlineAircraftItem) => {
    if (!token) return;
    const sourceAircraftId = aircraft.sourceAircraftId ? Number(aircraft.sourceAircraftId) : null;
    const internalAircraftId = Number(aircraft.id);
    const importBody =
      sourceAircraftId != null && Number.isFinite(sourceAircraftId)
        ? { source_aircraft_id: sourceAircraftId, source_airline_id: 265 }
        : Number.isFinite(internalAircraftId)
          ? { aircraft_id: internalAircraftId, source_airline_id: 265 }
          : null;
    if (!importBody) {
      setImportError(copy.dispatch.aircraftSelector.missingImportSource);
      return;
    }
    setImportingId(aircraft.id);
    setImportError(null);
    try {
      const payload = await importAccountAircraft(token, importBody);
      const imported = normalizeAccountAircraftPayload(payload)[0];
      if (imported) {
        setAccountAircraft((current) => [imported, ...current.filter((item) => item.id !== imported.id)]);
        onSelect(imported);
        closeSelector();
      } else {
        await loadAccountAircraft('');
      }
    } catch (error) {
      setImportError(error instanceof Error ? error.message : copy.dispatch.aircraftSelector.importFailed);
      await loadAccountAircraft('');
    } finally {
      setImportingId(null);
    }
  };

  if (mode === 'vcca') {
    return (
      <section className="quick-dispatch-overlay quick-dispatch-overlay--vcca-aircraft pointer-events-auto overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
        <div className="border-b border-white/[0.07] px-3.5 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">{copy.dispatch.aircraftSelector.title}</div>
              <div className="mt-1 text-[13px] font-medium text-white">{copy.dispatch.aircraftSelector.description}</div>
            </div>
            <button type="button" onClick={closeSelector} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
              {copy.common.actions.close}
            </button>
          </div>
        </div>
        <div className="grid min-h-[382px] grid-cols-[132px_minmax(0,1fr)]">
          <div className="border-r border-white/[0.07] bg-black/20 p-2">
            <div className="mb-2 px-1 font-mono text-[8px] uppercase tracking-[0.16em] text-[#69707d]">{copy.dispatch.aircraftSelector.aircraftType}</div>
            <div className="max-h-[330px] space-y-1 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
              {vccaFleetTypesLoading ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">{copy.common.loading}</div> : null}
              {!vccaFleetTypesLoading && vccaFleetTypes.length === 0 ? <div className="px-1 py-8 text-center text-[10px] text-[#7f8794]">{copy.dispatch.aircraftSelector.noAircraftTypes}</div> : null}
              {!vccaFleetTypesLoading
                ? vccaFleetTypes.map((type) => (
                    <button
                      key={type.typeCode}
                      type="button"
                      onClick={() => {
                        setSelectedVccaType(type.typeCode);
                        setImportQuery('');
                      }}
                      className={cn(
                        'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[7px] border px-2 py-2 text-left transition-colors',
                        selectedVccaType === type.typeCode ? 'border-[#FF6363]/34 bg-[#FF6363]/10 text-white' : 'border-white/[0.06] bg-white/[0.02] text-[#9aa3af] hover:border-[#FF6363]/22 hover:bg-[#FF6363]/[0.05]'
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[10px]">{type.typeCode}</span>
                        <span className="mt-0.5 block truncate text-[8px] text-[#69707d]">{type.fleetName ?? copy.dispatch.aircraftSelector.fleetNameFallback}</span>
                      </span>
                      <span className="font-mono text-[8px] text-[#69707d]">{type.sourceFleetIds.length}</span>
                    </button>
                  ))
                : null}
            </div>
          </div>
          <div className="min-w-0 p-3">
            <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
              <Search className="h-3 w-3 text-[#7f8794]" />
              <input
                value={importQuery}
                onChange={(event) => setImportQuery(event.target.value.toUpperCase())}
                className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
                placeholder={
                  selectedVccaType
                    ? formatCopy(copy.dispatch.aircraftSelector.searchVccaPlaceholder, { type: selectedVccaType })
                    : copy.dispatch.aircraftSelector.selectTypeFirstPlaceholder
                }
                disabled={!selectedVccaType}
              />
            </label>
            <div className="mt-2 rounded-[7px] border border-[#FF6363]/12 bg-[#FF6363]/[0.035] px-2.5 py-2 text-[9px] leading-3 text-[#aab3c2]">
              {copy.dispatch.aircraftSelector.loadHint}
            </div>
            <div className="mt-2.5 max-h-[286px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
              {airlineLoading ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{formatCopy(copy.dispatch.aircraftSelector.loadingAircraft, { type: selectedVccaType ?? '' })}</div> : null}
              {!airlineLoading && airlineError ? <div className="py-6 text-center text-[11px] text-rose-200/80">{airlineError}</div> : null}
              {!airlineLoading && !airlineError && !selectedVccaType ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.dispatch.aircraftSelector.chooseTypeFirst}</div> : null}
              {!airlineLoading && !airlineError && selectedVccaType && airlineAircraft.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.dispatch.aircraftSelector.emptyForType}</div> : null}
              {!airlineLoading && !airlineError
                ? airlineAircraft.map((aircraft) => (
                    <button
                      key={`${aircraft.id}-${aircraft.registration}`}
                      type="button"
                      disabled={!aircraft.fleetTypeCode}
                      onClick={() => {
                        onSelectVcca?.(aircraft);
                        closeSelector();
                      }}
                      className={cn(
                        'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed',
                        selectedRegistration === aircraft.registration || selectedAircraftType === aircraft.fleetTypeCode
                          ? 'border-[#FF6363]/34 bg-[#FF6363]/10'
                          : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[11px] text-white">{aircraft.registration}</span>
                        <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">{aircraft.fleetTypeCode ?? 'TYPE --'} · {aircraft.name}</span>
                      </span>
                      <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">{copy.common.actions.select}</span>
                    </button>
                  ))
                : null}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="quick-dispatch-overlay quick-dispatch-overlay--aircraft pointer-events-auto overflow-hidden rounded-[10px] border border-[#2A2B2B]/95 bg-[#101010]/94 shadow-[0_22px_70px_rgba(0,0,0,0.5)] backdrop-blur-xl">
      <div className="border-b border-white/[0.07] px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[8px] uppercase tracking-[0.2em] text-[#6f7784]">{copy.dispatch.aircraftSelector.aircraftAsset}</div>
            <div className="mt-1 text-[13px] font-medium text-white">{createOpen ? copy.dispatch.aircraftSelector.createTitle : copy.dispatch.aircraftSelector.selectTitle}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {createOpen ? (
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
                {copy.common.actions.back}
              </button>
            ) : null}
            <button type="button" onClick={closeSelector} className="rounded-[6px] border border-white/[0.08] bg-white/[0.025] px-2 py-1 font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] hover:bg-white/[0.05]">
              {copy.common.actions.close}
            </button>
          </div>
        </div>
      </div>

      {!createOpen ? (
        <div className="p-3">
          <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
            <Search className="h-3 w-3 text-[#7f8794]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value.toUpperCase())}
              className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
              placeholder={copy.dispatch.aircraftSelector.searchAssetPlaceholder}
            />
          </label>

          <div className="mt-2.5 max-h-[192px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {accountLoading ? <div className="py-8 text-center text-[11px] text-[#7f8794]">{copy.dispatch.aircraftSelector.loadingPersonalAircraft}</div> : null}
            {!accountLoading && accountError ? <div className="py-8 text-center text-[11px] text-rose-200/80">{accountError}</div> : null}
            {!accountLoading && !accountError && accountAircraft.length === 0 ? (
              <div className="py-8 text-center text-[11px] text-[#7f8794]">
                {copy.dispatch.aircraftSelector.noPersonalAircraftPrefix}
                <button type="button" onClick={() => setCreateOpen(true)} className="mx-1 text-rose-100 underline decoration-[#FF6363]/45 underline-offset-4 hover:text-white">
                  {copy.dispatch.aircraftSelector.quickCreateLink}
                </button>
                {copy.dispatch.aircraftSelector.noPersonalAircraftSuffix}
              </div>
            ) : null}
            {!accountLoading && !accountError
              ? accountAircraft.map((aircraft) => (
                  <button
                    key={aircraft.id}
                    type="button"
                    onClick={() => {
                      onSelect(aircraft);
                      closeSelector();
                    }}
                    className={cn(
                      'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors',
                      selectedAircraftId === aircraft.id || selectedRegistration === aircraft.registration
                        ? 'border-[#FF6363]/34 bg-[#FF6363]/10'
                        : 'border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.05]'
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-[11px] text-white">{aircraft.registration}</span>
                      <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">{aircraft.aircraftTypeIcao}{aircraft.nickname ? ` · ${aircraft.nickname}` : ''}</span>
                    </span>
                    <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">{aircraft.sourceType === 'airline_import' ? copy.dispatch.aircraftSelector.imported : copy.dispatch.aircraftSelector.manual}</span>
                  </button>
                ))
              : null}
          </div>
          {accountAircraft.length > 0 ? (
            <button type="button" onClick={() => setCreateOpen(true)} className="mt-3 h-8 w-full rounded-[6px] border border-white/[0.08] bg-white/[0.025] font-mono text-[8px] uppercase tracking-[0.12em] text-[#9aa3af] transition-colors hover:border-[#FF6363]/25 hover:bg-[#FF6363]/[0.06] hover:text-white">
              {copy.dispatch.aircraftSelector.quickCreate}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="p-3">
          <div className="rounded-[8px] border border-white/[0.08] bg-black/20 p-2.5">
            <div className="font-mono text-[8px] uppercase tracking-[0.16em] text-[#7f8794]">{copy.dispatch.aircraftSelector.manualAircraft}</div>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)_84px_auto] gap-1.5">
              <input value={manualRegistration} onChange={(event) => setManualRegistration(event.target.value.toUpperCase())} className="h-8 min-w-0 rounded-[6px] border border-white/[0.08] bg-black/24 px-2 font-mono text-[10px] text-white outline-none focus:border-[#FF6363]/45" placeholder="B-308M" />
              <input value={manualType} onChange={(event) => setManualType(event.target.value.toUpperCase())} className="h-8 min-w-0 rounded-[6px] border border-white/[0.08] bg-black/24 px-2 font-mono text-[10px] text-white outline-none focus:border-[#FF6363]/45" placeholder="B738" />
              <button type="button" disabled={manualSaving || !manualRegistration.trim() || !manualType.trim()} onClick={() => void handleCreateManual()} className="h-8 rounded-[6px] border border-[#FF6363]/30 bg-[#FF6363]/10 px-2 font-mono text-[8px] uppercase tracking-[0.1em] text-rose-100 transition-colors hover:bg-[#FF6363]/16 disabled:cursor-not-allowed disabled:border-white/[0.06] disabled:bg-white/[0.02] disabled:text-[#565f6b]">
                {copy.common.actions.create}
              </button>
            </div>
            {manualError ? <div className="mt-2 text-[9px] text-rose-200/80">{manualError}</div> : null}
          </div>

          <div className="mt-3 font-mono text-[8px] uppercase tracking-[0.16em] text-[#7f8794]">{copy.dispatch.aircraftSelector.importFromFleet}</div>
          <label className="grid h-8 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-[6px] border border-white/[0.08] bg-black/20 px-2.5">
            <Search className="h-3 w-3 text-[#7f8794]" />
            <input
              value={importQuery}
              onChange={(event) => setImportQuery(event.target.value.toUpperCase())}
              className="h-full min-w-0 bg-transparent font-mono text-[10px] text-white outline-none placeholder:text-[#565f6b]"
              placeholder={copy.dispatch.aircraftSelector.searchFleetPlaceholder}
            />
          </label>
          <div className="mt-2.5 max-h-[300px] space-y-1.5 overflow-auto pr-1 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]">
            {airlineLoading ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.dispatch.aircraftSelector.loadingFleet}</div> : null}
            {!airlineLoading && airlineError ? <div className="py-6 text-center text-[11px] text-rose-200/80">{airlineError}</div> : null}
            {!airlineLoading && !airlineError && importError ? <div className="rounded-[7px] border border-rose-300/18 bg-rose-300/[0.06] px-2.5 py-2 text-[10px] text-rose-100/85">{importError}</div> : null}
            {!airlineLoading && !airlineError && airlineAircraft.length === 0 ? <div className="py-10 text-center text-[11px] text-[#7f8794]">{copy.dispatch.aircraftSelector.noFleetMatch}</div> : null}
            {!airlineLoading && !airlineError
              ? airlineAircraft.map((aircraft) => {
                  const sourceKeys = [aircraft.id, aircraft.sourceAircraftId].filter((value): value is string => Boolean(value));
                  const alreadyImported =
                    sourceKeys.some((key) => importedSourceKeys.has(key)) || importedRegistrations.has(aircraft.registration);
                  return (
                    <button
                      key={`${aircraft.id}-${aircraft.registration}`}
                      type="button"
                      disabled={alreadyImported || importingId === aircraft.id || !aircraft.fleetTypeCode}
                      onClick={() => void handleImport(aircraft)}
                      className={cn(
                        'grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[7px] border px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed',
                        alreadyImported
                          ? 'border-white/[0.05] bg-white/[0.015] opacity-55'
                          : 'border-white/[0.07] bg-white/[0.025] hover:border-[#FF6363]/24 hover:bg-[#FF6363]/[0.055]'
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-mono text-[11px] text-white">{aircraft.registration}</span>
                        <span className="mt-0.5 block truncate text-[9px] text-[#7f8794]">{aircraft.fleetTypeCode ?? 'TYPE --'} · {aircraft.name}</span>
                      </span>
                      <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-[#8b95a4]">
                        {alreadyImported ? copy.dispatch.aircraftSelector.imported : importingId === aircraft.id ? copy.dispatch.aircraftSelector.importing : copy.dispatch.aircraftSelector.import}
                      </span>
                    </button>
                  );
                })
              : null}
          </div>
        </div>
      )}
    </section>
  );
}
