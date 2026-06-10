import { useEffect, useMemo, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import {
  checkClientUpdate,
  startClientUpdateDownload,
  type ClientUpdateCheckResponse,
} from '@/lib/client-updater';
import { localeOptions, useI18n, type SupportedLocale } from '@/i18n';
import { launchAuthorization } from '@/lib/authorization';
import { API_BASE_URL } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore, type TimeDisplayMode } from '@/stores/preferences';

type UpdateCheckState = {
  checking: boolean;
  installing: boolean;
  progress: number | null;
  error: string | null;
  appVersion: string;
  result: ClientUpdateCheckResponse | null;
};

type NavdataSource = 'navigraph' | 'msfs_stock' | 'third_party' | 'none';

type NavdataStatus = {
  available: boolean;
  source: NavdataSource;
  cycle?: string | null;
  packagesPath?: string | null;
  indexedAt?: string | null;
  databasePath: string;
  sourcePackage?: string | null;
  schemaVersion?: string | null;
  airports: number;
  waypoints: number;
  navaids: number;
  airways: number;
  warnings: string[];
};

type NavdataIndexResult = {
  ok: boolean;
  source: NavdataSource;
  cycle?: string | null;
  packagesPath?: string | null;
  sourcePackage?: string | null;
  databasePath: string;
  indexedAt: string;
  counts: {
    airports: number;
    waypoints: number;
    navaids: number;
    airways: number;
    runways: number;
    parsedFiles: number;
    unsupportedFiles: number;
  };
  warnings: string[];
};

type NavdataDeleteIndexResult = {
  deleted: boolean;
  databasePath: string;
  removedFiles: string[];
  warnings: string[];
};

type NavdataDiagnosticsState = {
  loading: boolean;
  action: string | null;
  error: string | null;
  status: NavdataStatus | null;
  index: NavdataIndexResult | null;
};

type PirepUploadProbeResult = {
  label: string;
  method: 'fetch' | 'tauri';
  requestMethod: 'GET' | 'POST';
  url: string;
  bodyBytes: number;
  elapsedMs: number;
  status: number | null;
  ok: boolean;
  responsePreview: string | null;
  error: string | null;
};

type PirepUploadDiagnosticsState = {
  running: boolean;
  startedAt: string | null;
  results: PirepUploadProbeResult[];
  error: string | null;
};

type ExternalAirlineCode = 'vcca';

type ExternalAirlineImportState = {
  status: 'idle' | 'opening' | 'waiting' | 'importing' | 'imported' | 'failed';
  oauthState: string | null;
  message: string | null;
  importedReports: number | null;
};

export function SettingsPage() {
  const { copy, format, locale } = useI18n();
  const logout = useAuthStore((state) => state.logout);
  const authToken = useAuthStore((state) => state.token);
  const hydrateSession = useAuthStore((state) => state.hydrateSession);
  const startExternalAirlineImport = useAuthStore((state) => state.startExternalAirlineImport);
  const pollExternalAirlineImport = useAuthStore((state) => state.pollExternalAirlineImport);
  const pilotUsername = useAuthStore((state) => state.pilot?.username ?? '');
  const timeDisplayMode = usePreferencesStore((state) => state.timeDisplayMode);
  const setTimeDisplayMode = usePreferencesStore((state) => state.setTimeDisplayMode);
  const language = usePreferencesStore((state) => state.language);
  const setLanguage = usePreferencesStore((state) => state.setLanguage);
  const simbriefUsername = usePreferencesStore((state) => state.simbriefUsername);
  const setSimbriefUsername = usePreferencesStore((state) => state.setSimbriefUsername);
  const [updateState, setUpdateState] = useState<UpdateCheckState>({
    checking: false,
    installing: false,
    progress: null,
    error: null,
    appVersion: '--',
    result: null,
  });
  const [simbriefInput, setSimbriefInput] = useState(simbriefUsername);
  const [simbriefSaved, setSimbriefSaved] = useState(false);
  const [navdataDeleteConfirmOpen, setNavdataDeleteConfirmOpen] = useState(false);
  const [navdataState, setNavdataState] = useState<NavdataDiagnosticsState>({
    loading: false,
    action: null,
    error: null,
    status: null,
    index: null,
  });
  const [pirepDiagnostics, setPirepDiagnostics] = useState<PirepUploadDiagnosticsState>({
    running: false,
    startedAt: null,
    results: [],
    error: null,
  });
  const [externalAirlineCode, setExternalAirlineCode] = useState<ExternalAirlineCode>('vcca');
  const [externalAirlineImport, setExternalAirlineImport] = useState<ExternalAirlineImportState>({
    status: 'idle',
    oauthState: null,
    message: null,
    importedReports: null,
  });

  useEffect(() => {
    setSimbriefInput(simbriefUsername);
    setSimbriefSaved(false);
  }, [simbriefUsername]);

  useEffect(() => {
    let cancelled = false;

    const loadVersion = async () => {
      try {
        const version = await getVersion();
        if (!cancelled) {
          setUpdateState((prev) => ({ ...prev, appVersion: version }));
        }
      } catch {
        if (!cancelled) {
          setUpdateState((prev) => ({ ...prev, appVersion: copy.common.unknown }));
        }
      }
    };

    void loadVersion();
    return () => {
      cancelled = true;
    };
  }, []);

  const renderModeButton = (mode: TimeDisplayMode, label: string) => (
    <button
      type="button"
      onClick={() => setTimeDisplayMode(mode)}
      className={`rounded-[8px] border px-3 py-1.5 text-[12px] transition-colors ${
        timeDisplayMode === mode
          ? 'border-white/[0.16] bg-white/[0.08] text-[#e5e7eb]'
          : 'border-white/[0.08] bg-[#121212] text-[#9ca3af] hover:bg-white/[0.04] hover:text-[#d1d5db]'
      }`}
    >
      {label}
    </button>
  );

  const renderLanguageButton = (targetLanguage: SupportedLocale, label: string) => (
    <button
      type="button"
      onClick={() => setLanguage(targetLanguage)}
      className={`rounded-[8px] border px-3 py-1.5 text-[12px] transition-colors ${
        language === targetLanguage
          ? 'border-white/[0.16] bg-white/[0.08] text-[#e5e7eb]'
          : 'border-white/[0.08] bg-[#121212] text-[#9ca3af] hover:bg-white/[0.04] hover:text-[#d1d5db]'
      }`}
    >
      {label}
    </button>
  );

  const handleCheckUpdate = async () => {
    setUpdateState((prev) => ({
      ...prev,
      checking: true,
      error: null,
      result: null,
      progress: null,
    }));

    try {
      const result = await checkClientUpdate();
      setUpdateState((prev) => ({
        ...prev,
        checking: false,
        result,
      }));
    } catch (error) {
      setUpdateState((prev) => ({
        ...prev,
        checking: false,
        error: error instanceof Error ? error.message : copy.settings.updates.checkFailed,
      }));
    }
  };

  const handleStartUpdate = async () => {
    const result = updateState.result;
    if (!result?.hasUpdate) return;

    setUpdateState((prev) => ({
      ...prev,
      installing: true,
      progress: 0,
      error: null,
    }));

    try {
      await startClientUpdateDownload(result, (percent) => {
        setUpdateState((prev) => ({ ...prev, progress: percent }));
      });
      setUpdateState((prev) => ({
        ...prev,
        installing: false,
      }));
    } catch (error) {
      setUpdateState((prev) => ({
        ...prev,
        installing: false,
        error: error instanceof Error ? error.message : copy.settings.updates.installFailed,
      }));
    }
  };

  const updateSummary = useMemo(() => {
    const result = updateState.result;
    if (!result) return null;

    if (!result.hasUpdate) {
      return format(copy.settings.updates.noUpdate, {
        source: result.source,
        checkedAt: new Date(result.checkedAt).toLocaleString(locale),
      });
    }

    return format(copy.settings.updates.latestVersion, {
      version: result.release.version,
      source: result.source,
      checkedAt: new Date(result.checkedAt).toLocaleString(locale),
    });
  }, [copy.settings.updates.latestVersion, copy.settings.updates.noUpdate, format, locale, updateState.result]);

  const externalImportBusy = ['opening', 'waiting', 'importing'].includes(externalAirlineImport.status);

  const handleStartExternalAirlineImport = async () => {
    if (externalImportBusy) return;

    setExternalAirlineImport({
      status: 'opening',
      oauthState: null,
      message: copy.settings.externalAirlineImport.opening,
      importedReports: null,
    });

    try {
      const started = await startExternalAirlineImport(externalAirlineCode);
      setExternalAirlineImport({
        status: 'waiting',
        oauthState: started.state,
        message: copy.settings.externalAirlineImport.waiting,
        importedReports: null,
      });
      await launchAuthorization(started.authorizeUrl);
    } catch (error) {
      setExternalAirlineImport({
        status: 'failed',
        oauthState: null,
        message: format(copy.settings.externalAirlineImport.failed, {
          message: error instanceof Error ? error.message : String(error),
        }),
        importedReports: null,
      });
    }
  };

  useEffect(() => {
    const oauthState = externalAirlineImport.oauthState;
    if (!oauthState || !['waiting', 'importing'].includes(externalAirlineImport.status)) return;

    let cancelled = false;
    let timeoutId: number | null = null;

    const poll = async () => {
      if (cancelled) return;
      setExternalAirlineImport((prev) => ({
        ...prev,
        status: 'importing',
        message: copy.settings.externalAirlineImport.importing,
      }));

      try {
        const result = await pollExternalAirlineImport(externalAirlineCode, oauthState);
        if (cancelled) return;

        if (result.status === 'pending') {
          setExternalAirlineImport((prev) => ({
            ...prev,
            status: 'waiting',
            message: copy.settings.externalAirlineImport.waiting,
          }));
          timeoutId = window.setTimeout(poll, 1800);
          return;
        }

        if (result.status === 'imported') {
          await hydrateSession().catch(() => undefined);
          if (cancelled) return;
          const sync = result.pirepSync ?? null;
          const syncStarted = sync && !sync.initialBackfillDone && ['QUEUED', 'RUNNING'].includes(sync.status);
          const syncedFlights = sync?.importedCount ?? result.reports.imported;
          setExternalAirlineImport({
            status: 'imported',
            oauthState: null,
            message: syncStarted
              ? copy.settings.externalAirlineImport.syncQueued
              : format(copy.settings.externalAirlineImport.success, {
                  count: syncedFlights,
                }),
            importedReports: syncedFlights,
          });
          return;
        }

        setExternalAirlineImport({
          status: 'failed',
          oauthState: null,
          message: format(copy.settings.externalAirlineImport.failed, {
            message: result.error ?? copy.settings.externalAirlineImport.failedFallback,
          }),
          importedReports: null,
        });
      } catch (error) {
        if (cancelled) return;
        setExternalAirlineImport({
          status: 'failed',
          oauthState: null,
          message: format(copy.settings.externalAirlineImport.failed, {
            message: error instanceof Error ? error.message : String(error),
          }),
          importedReports: null,
        });
      }
    };

    timeoutId = window.setTimeout(poll, externalAirlineImport.status === 'waiting' ? 1400 : 2200);

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [
    copy.settings.externalAirlineImport.failed,
    copy.settings.externalAirlineImport.failedFallback,
    copy.settings.externalAirlineImport.importing,
    copy.settings.externalAirlineImport.syncQueued,
    copy.settings.externalAirlineImport.success,
    copy.settings.externalAirlineImport.waiting,
    externalAirlineCode,
    externalAirlineImport.oauthState,
    externalAirlineImport.status,
    format,
    hydrateSession,
    pollExternalAirlineImport,
  ]);

  const runNavdataAction = async <T,>(action: string, task: () => Promise<T>): Promise<T | null> => {
    setNavdataState((prev) => ({ ...prev, loading: true, action, error: null }));
    try {
      const result = await task();
      setNavdataState((prev) => ({ ...prev, loading: false, action: null }));
      return result;
    } catch (error) {
      setNavdataState((prev) => ({
        ...prev,
        loading: false,
        action: null,
        error: error instanceof Error ? error.message : String(error),
      }));
      return null;
    }
  };

  const handleNavdataRebuild = async () => {
    const index = await runNavdataAction('rebuild', () =>
      invoke<NavdataIndexResult>('navdata_rebuild_index', { packagesPath: null }),
    );
    if (index) {
      await runNavdataAction('airport-cache', () => invoke<number>('navdata_prefetch_backend_airports'));
      const status = await invoke<NavdataStatus>('navdata_status').catch(() => null);
      setNavdataState((prev) => ({ ...prev, index, status: status ?? prev.status }));
    }
  };

  const handleNavdataStatus = async () => {
    const status = await runNavdataAction('status', () => invoke<NavdataStatus>('navdata_status'));
    if (status) {
      setNavdataState((prev) => ({ ...prev, status }));
    }
  };

  const handleConfirmNavdataDeleteIndex = async () => {
    const result = await runNavdataAction('delete-index', () =>
      invoke<NavdataDeleteIndexResult>('navdata_delete_index'),
    );
    if (result) {
      setNavdataDeleteConfirmOpen(false);
      const status = await invoke<NavdataStatus>('navdata_status').catch(() => null);
      setNavdataState((prev) => ({
        ...prev,
        index: null,
        status: status ?? {
          available: false,
          source: 'none',
          cycle: null,
          packagesPath: null,
          indexedAt: null,
          databasePath: result.databasePath,
          sourcePackage: null,
          schemaVersion: null,
          airports: 0,
          waypoints: 0,
          navaids: 0,
          airways: 0,
          warnings: result.deleted ? [] : [copy.settings.navdata.alreadyEmptyWarning],
        },
      }));
    }
  };

  const makePirepProbePayload = () => {
    const now = new Date();
    const started = new Date(now.getTime() - 18 * 60_000);
    const airborne = new Date(now.getTime() - 15 * 60_000);
    const landed = new Date(now.getTime() - 4 * 60_000);
    const ended = new Date(now.getTime() - 2 * 60_000);
    const stamp = now
      .toISOString()
      .replace(/[-:.TZ]/g, '')
      .slice(4, 12);
    const callsign = `DIAG${stamp.slice(-4)}`;
    const positionReports = [
      { timestamp: started.toISOString(), latitude: 31.1434, longitude: 121.805, altitude: 0, ground_speed: 0 },
      { timestamp: airborne.toISOString(), latitude: 31.42, longitude: 121.5, altitude: 12000, ground_speed: 280 },
      { timestamp: landed.toISOString(), latitude: 31.78, longitude: 121.0, altitude: 2500, ground_speed: 190 },
      { timestamp: ended.toISOString(), latitude: 31.8976, longitude: 120.578, altitude: 0, ground_speed: 20 },
    ];

    return {
      id: null,
      source_system: 'client',
      flight_scope: 'OFFLINE',
      client_flight_id: `diagnostic-${now.getTime()}`,
      username: pilotUsername || null,
      callsign,
      flight_number: callsign,
      status: 'accepted',
      type: 'diagnostic',
      booking_type: 'manual',
      network: 'Offline',
      route: 'ZSPD DCT ZSNT',
      pilot_route: 'ZSPD DCT ZSNT',
      departure_icao: 'ZSPD',
      arrival_icao: 'ZSNT',
      departure_airport: { icao: 'ZSPD' },
      arrival_airport: { icao: 'ZSNT' },
      aircraft_type: 'A320',
      registration: 'B-DIAG',
      aircraft: {
        registration: 'B-DIAG',
        icao: 'A320',
        name: 'Diagnostic Airbus A320',
      },
      landing_rate: -123,
      landing_g: 1.12,
      flight_distance: 54,
      flight_distance_nm: 54,
      flight_length: 11 * 60,
      block_length: 16 * 60,
      credited_time: 16 * 60,
      fuel_used: 1200,
      points: 0,
      bonus_sum: 0,
      simulator_version: 'Diagnostic',
      acars_version: `CialloACARS ${updateState.appVersion}`,
      off_blocks_time: started.toISOString(),
      departure_time: airborne.toISOString(),
      landing_time: landed.toISOString(),
      on_blocks_time: ended.toISOString(),
      created_at: ended.toISOString(),
      updated_at: now.toISOString(),
      position_reports: positionReports,
      events: [
        {
          kind: 'DIAGNOSTIC',
          description: 'PIREP upload diagnostic record created from Settings.',
          timestamp: now.toISOString(),
          payload: {
            app_version: updateState.appVersion,
            api_base_url: API_BASE_URL,
          },
        },
        {
          kind: 'TOUCHDOWN',
          description: 'Diagnostic touchdown',
          timestamp: landed.toISOString(),
          payload: {
            vertical_speed_fpm: -123,
            ground_speed_kts: 128,
            pitch_degrees: 3,
          },
        },
        {
          kind: 'LANDED',
          description: 'Diagnostic landing',
          timestamp: landed.toISOString(),
          payload: {
            fuel_remaining_lbs: 8000,
          },
        },
      ],
      log: [
        {
          kind: 'DIAGNOSTIC',
          description: 'PIREP upload diagnostic record created from Settings.',
          timestamp: now.toISOString(),
          payload: {
            app_version: updateState.appVersion,
            api_base_url: API_BASE_URL,
          },
        },
      ],
      pirep_data: {
        takeoffs: [{ time: airborne.toISOString() }],
        touchdowns: [{ time: landed.toISOString(), rate: '-123', pitch: '3', speed: '128', gear: 'down' }],
        landings: [{ time: landed.toISOString(), fuel: '8000', fuel_unit: 'lbs' }],
        engines: [],
        pauses: [],
        flap_changes: [],
        simulators: [{ time: started.toISOString(), simulator: 'Diagnostic' }],
        aircrafts: [{ time: started.toISOString(), name: 'Diagnostic Airbus A320' }],
        scores: [],
        bonus_scores: [],
      },
      internal_note: 'Diagnostic PIREP upload test. Safe to delete.',
      remarks: 'Diagnostic PIREP upload test. Safe to delete.',
    };
  };

  const runPirepProbe = async (
    label: string,
    method: 'fetch' | 'tauri',
    token: string,
    payload: unknown,
  ): Promise<PirepUploadProbeResult> => {
    const url = `${API_BASE_URL}/api/pireps`;
    const body = JSON.stringify({ data: payload });
    const bodyBytes = new TextEncoder().encode(body).byteLength;
    const started = performance.now();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': `diagnostic-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    };

    try {
      if (method === 'fetch') {
        const response = await fetch(url, {
          method: 'POST',
          headers,
          body,
        });
        const text = await response.text().catch((error) => `failed to read response body: ${String(error)}`);
        return {
          label,
          method,
          requestMethod: 'POST',
          url,
          bodyBytes,
          elapsedMs: Math.round(performance.now() - started),
          status: response.status,
          ok: response.ok,
          responsePreview: text.slice(0, 600),
          error: response.ok ? null : `HTTP ${response.status}`,
        };
      }

      const response = await invoke<{ status: number; body: string }>('api_request', {
        method: 'POST',
        url,
        headers,
        body,
      });
      return {
        label,
        method,
        requestMethod: 'POST',
        url,
        bodyBytes,
        elapsedMs: Math.round(performance.now() - started),
        status: response.status,
        ok: response.status >= 200 && response.status < 300,
        responsePreview: response.body.slice(0, 600),
        error: response.status >= 200 && response.status < 300 ? null : `HTTP ${response.status}`,
      };
    } catch (error) {
      return {
        label,
        method,
        requestMethod: 'POST',
        url,
        bodyBytes,
        elapsedMs: Math.round(performance.now() - started),
        status: null,
        ok: false,
        responsePreview: null,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      };
    }
  };

  const runHealthProbe = async (method: 'fetch' | 'tauri'): Promise<PirepUploadProbeResult> => {
    const url = `${API_BASE_URL}/api/health`;
    const started = performance.now();
    try {
      if (method === 'fetch') {
        const response = await fetch(url, { method: 'GET' });
        const text = await response.text().catch((error) => `failed to read response body: ${String(error)}`);
        return {
          label: 'health',
          method,
          requestMethod: 'GET',
          url,
          bodyBytes: 0,
          elapsedMs: Math.round(performance.now() - started),
          status: response.status,
          ok: true,
          responsePreview: text.slice(0, 600),
          error: null,
        };
      }

      const response = await invoke<{ status: number; body: string }>('api_request', {
        method: 'GET',
        url,
        headers: null,
        body: null,
      });
      return {
        label: 'health',
        method,
        requestMethod: 'GET',
        url,
        bodyBytes: 0,
        elapsedMs: Math.round(performance.now() - started),
        status: response.status,
        ok: true,
        responsePreview: response.body.slice(0, 600),
        error: null,
      };
    } catch (error) {
      return {
        label: 'health',
        method,
        requestMethod: 'GET',
        url,
        bodyBytes: 0,
        elapsedMs: Math.round(performance.now() - started),
        status: null,
        ok: false,
        responsePreview: null,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      };
    }
  };

  const handleRunPirepUploadDiagnostics = async () => {
    const token = authToken?.trim();
    if (!token) {
      setPirepDiagnostics({
        running: false,
        startedAt: new Date().toISOString(),
        results: [],
        error: copy.settings.pirepDiagnostics.unauthenticatedError,
      });
      return;
    }

    setPirepDiagnostics({
      running: true,
      startedAt: new Date().toISOString(),
      results: [],
      error: null,
    });

    const results: PirepUploadProbeResult[] = [];
    for (const method of ['fetch', 'tauri'] as const) {
      const result = await runHealthProbe(method);
      results.push(result);
      setPirepDiagnostics((prev) => ({ ...prev, results: [...results] }));
    }

    const payload = makePirepProbePayload();
    const probes: Array<{
      label: string;
      method: 'fetch' | 'tauri';
      payload: unknown;
    }> = [
      {
        label: 'create-diagnostic-pirep',
        method: 'fetch',
        payload,
      },
    ];

    for (const probe of probes) {
      const result = await runPirepProbe(probe.label, probe.method, token, probe.payload);
      results.push(result);
      setPirepDiagnostics((prev) => ({ ...prev, results: [...results] }));
    }

    setPirepDiagnostics((prev) => ({ ...prev, running: false }));
  };

  const pirepDiagnosticsText = useMemo(() => {
    if (!pirepDiagnostics.startedAt && pirepDiagnostics.results.length === 0 && !pirepDiagnostics.error) return '';
    return JSON.stringify(
      {
        type: 'pirep-upload-diagnostics',
        apiBaseUrl: API_BASE_URL,
        startedAt: pirepDiagnostics.startedAt,
        clientTime: new Date().toISOString(),
        appVersion: updateState.appVersion,
        pilotUsername,
        error: pirepDiagnostics.error,
        results: pirepDiagnostics.results,
      },
      null,
      2,
    );
  }, [pirepDiagnostics, pilotUsername, updateState.appVersion]);

  const handleCopyPirepDiagnostics = async () => {
    if (!pirepDiagnosticsText) return;
    try {
      await navigator.clipboard.writeText(pirepDiagnosticsText);
      setPirepDiagnostics((prev) => ({ ...prev, error: null }));
    } catch (error) {
      setPirepDiagnostics((prev) => ({
        ...prev,
        error: format(copy.settings.pirepDiagnostics.clipboardFailed, {
          message: error instanceof Error ? error.message : String(error),
        }),
      }));
    }
  };

  const handleSaveSimbrief = () => {
    setSimbriefUsername(simbriefInput);
    setSimbriefSaved(true);
  };

  const simbriefDirty = simbriefInput.trim() !== simbriefUsername.trim();

  const navdataStatus = navdataState.status;
  const navdataAvailable = navdataStatus?.available === true;
  const navdataSourceLabel =
    navdataStatus?.source === 'navigraph'
      ? copy.settings.navdata.sources.navigraph
      : navdataStatus?.source === 'third_party'
        ? copy.settings.navdata.sources.thirdParty
        : navdataStatus?.source === 'msfs_stock'
          ? copy.settings.navdata.sources.msfsStock
          : copy.settings.navdata.sources.none;
  const navdataTotalFixes = navdataStatus
    ? navdataStatus.airports + navdataStatus.waypoints + navdataStatus.navaids
    : 0;
  const navdataIndexedAt = navdataStatus?.indexedAt
    ? new Date(navdataStatus.indexedAt).toLocaleString(locale)
    : copy.common.unavailable;
  const navdataLastRebuild = navdataState.index?.indexedAt
    ? new Date(navdataState.index.indexedAt).toLocaleString(locale)
    : null;
  const navdataStatusWarning = navdataStatus?.warnings?.[0] ?? null;
  const externalImportButtonLabel =
    externalAirlineImport.status === 'opening'
      ? copy.settings.externalAirlineImport.openingAction
      : externalAirlineImport.status === 'waiting'
        ? copy.settings.externalAirlineImport.waitingAction
        : externalAirlineImport.status === 'importing'
          ? copy.settings.externalAirlineImport.importingAction
          : copy.settings.externalAirlineImport.action;

  return (
    <div className="mx-auto max-w-4xl bg-[var(--app-bg)] p-10">
      <div className="mb-10">
        <p className="text-[10px] uppercase tracking-[0.29em] text-[#6b7280]">{copy.settings.title}</p>
        <h1 className="mt-2 text-[24px] font-semibold text-[#e5e7eb]">{copy.settings.title}</h1>
        <p className="mt-1 text-[12px] text-[#8b93a1]">{copy.settings.description}</p>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-[12px] text-[#8b93a1]">{copy.language.sectionTitle}</p>
            <p className="mt-1 text-[12px] text-[#69707d]">{copy.language.sectionDescription}</p>
          </div>
          <div className="flex items-center gap-2">
            {localeOptions.map((option) => (
              <span key={option.value}>{renderLanguageButton(option.value, copy.language.options[option.labelKey])}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <p className="text-[12px] text-[#8b93a1]">{copy.settings.timeDisplay.description}</p>
          <div className="flex items-center gap-2">
            {renderModeButton('local', copy.settings.timeDisplay.local)}
            {renderModeButton('utc', copy.settings.timeDisplay.utc)}
          </div>
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[12px] text-[#8b93a1]">{copy.settings.externalAirlineImport.title}</p>
              <p className="mt-1 text-[12px] leading-5 text-[#69707d]">
                {copy.settings.externalAirlineImport.description}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleStartExternalAirlineImport()}
              disabled={!authToken || externalImportBusy}
              className="rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {externalImportButtonLabel}
            </button>
          </div>

          <label className="block rounded-[10px] bg-[#111214] px-4 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
            <span className="block text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">
              {copy.settings.externalAirlineImport.airline}
            </span>
            <select
              value={externalAirlineCode}
              onChange={(event) => setExternalAirlineCode(event.target.value as ExternalAirlineCode)}
              disabled={externalImportBusy}
              className="mt-2 h-9 w-full rounded-[8px] border border-white/[0.08] bg-[#17181a] px-3 text-[12px] text-[#e5e7eb] outline-none transition-colors focus:border-sky-300/35 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="vcca">{copy.settings.externalAirlineImport.vcca}</option>
            </select>
          </label>

          {!authToken ? (
            <div className="rounded-[8px] border border-amber-300/16 bg-amber-300/8 px-3 py-2 text-[12px] text-amber-100/90">
              {copy.settings.externalAirlineImport.loginRequired}
            </div>
          ) : null}

          {externalAirlineImport.message ? (
            <div
              className={`rounded-[8px] border px-3 py-2 text-[12px] ${
                externalAirlineImport.status === 'failed'
                  ? 'border-rose-300/20 bg-rose-300/10 text-rose-100'
                  : externalAirlineImport.status === 'imported'
                    ? 'border-emerald-300/14 bg-emerald-300/8 text-emerald-100'
                    : 'border-sky-300/20 bg-sky-300/10 text-sky-100'
              }`}
            >
              {externalAirlineImport.message}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[12px] text-[#8b93a1]">{copy.settings.pirepDiagnostics.title}</p>
              <p className="mt-1 text-[12px] leading-5 text-[#69707d]">
                {copy.settings.pirepDiagnostics.description}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRunPirepUploadDiagnostics()}
                disabled={pirepDiagnostics.running || !authToken}
                className="rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {pirepDiagnostics.running ? copy.settings.pirepDiagnostics.running : copy.settings.pirepDiagnostics.run}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPirepDiagnostics()}
                disabled={!pirepDiagnosticsText}
                className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {copy.settings.pirepDiagnostics.copyLog}
              </button>
            </div>
          </div>

          {!authToken ? (
            <div className="rounded-[8px] border border-amber-300/16 bg-amber-300/8 px-3 py-2 text-[12px] text-amber-100/90">
              {copy.settings.pirepDiagnostics.loginRequired}
            </div>
          ) : null}

          {pirepDiagnostics.results.length > 0 ? (
            <div className="grid gap-2 text-[12px] md:grid-cols-2">
              {pirepDiagnostics.results.map((result) => (
                <div
                  key={`${result.label}-${result.method}`}
                  className={`rounded-[8px] border px-3 py-2 ${
                    result.ok
                      ? 'border-emerald-300/14 bg-emerald-300/8 text-emerald-100'
                      : 'border-rose-300/20 bg-rose-300/10 text-rose-100'
                  }`}
                >
                  <div className="font-mono text-[11px] uppercase tracking-[0.12em]">
                    {result.method} / {result.requestMethod} / {result.label}
                  </div>
                  <div className="mt-1 font-mono text-[11px]">
                    {format(copy.settings.pirepDiagnostics.resultMeta, {
                      status: result.status ?? copy.common.unavailable,
                      size: (result.bodyBytes / 1024).toFixed(1),
                      elapsedMs: result.elapsedMs,
                    })}
                  </div>
                  {result.error ? <div className="mt-1 break-words text-[11px]">{result.error}</div> : null}
                </div>
              ))}
            </div>
          ) : null}

          {pirepDiagnosticsText ? (
            <textarea
              readOnly
              value={pirepDiagnosticsText}
              className="min-h-[220px] w-full resize-y rounded-[8px] border border-white/[0.06] bg-[#0d0e10] p-3 font-mono text-[11px] leading-5 text-[#cbd5e1] outline-none"
            />
          ) : null}

          {pirepDiagnostics.error ? (
            <div className="rounded-[8px] border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[12px] text-rose-100">
              {pirepDiagnostics.error}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-[12px] text-[#8b93a1]">{copy.settings.simbrief.title}</p>
            <p className="mt-1 text-[12px] text-[#69707d]">{copy.settings.simbrief.description}</p>
          </div>

          <label className="block rounded-[10px] bg-[#111214] px-4 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
            <span className="block text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.simbrief.username}</span>
            <input
              type="text"
              value={simbriefInput}
              onChange={(event) => {
                setSimbriefInput(event.target.value);
                setSimbriefSaved(false);
              }}
              placeholder={pilotUsername || copy.login.usernamePlaceholder}
              className="mt-1 h-7 w-full border-0 bg-transparent p-0 text-[13px] text-[#e5e7eb] outline-none placeholder:text-[#525864]"
            />
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleSaveSimbrief}
              disabled={!simbriefDirty}
              className="w-fit rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {copy.settings.simbrief.save}
            </button>

            <div className="text-[12px] text-[#8b93a1]">
              {simbriefSaved
                ? copy.settings.simbrief.saved
                : simbriefUsername.trim()
                  ? format(copy.settings.simbrief.current, { username: simbriefUsername })
                  : copy.settings.simbrief.empty}
            </div>
          </div>
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-[12px] text-[#8b93a1]">{copy.settings.updates.title}</p>
            <p className="mt-1 text-[12px] text-[#69707d]">
              {format(copy.settings.updates.currentVersion, { version: updateState.appVersion })}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCheckUpdate()}
              disabled={updateState.checking}
              className="w-fit rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {updateState.checking ? copy.settings.updates.checking : copy.settings.updates.check}
            </button>

            {updateState.result?.hasUpdate ? (
              <button
                type="button"
                onClick={() => void handleStartUpdate()}
                disabled={updateState.installing}
                className="w-fit rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {updateState.installing
                  ? copy.settings.updates.installing
                  : format(copy.settings.updates.install, { version: updateState.result.release.version })}
              </button>
            ) : null}
          </div>

          {updateSummary ? (
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2 text-[12px] text-[#d5d9e1]">
              {updateSummary}
            </div>
          ) : null}

          {updateState.result?.hasUpdate ? (
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-3 text-[12px] text-[#c4ccd9]">
              <div>
                {format(copy.settings.updates.published, {
                  publishedAt: updateState.result.release.pubDate
                    ? new Date(updateState.result.release.pubDate).toLocaleString(locale)
                    : copy.common.unavailable,
                })}
              </div>
              <div className="mt-2 whitespace-pre-wrap text-[#d9deea]">
                {updateState.result.release.notes || copy.settings.updates.noReleaseNotes}
              </div>
            </div>
          ) : null}

          {updateState.error ? (
            <div className="rounded-[8px] border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[12px] text-rose-100">
              {updateState.error}
            </div>
          ) : null}

          {updateState.installing ? (
            <div className="rounded-[8px] border border-sky-300/20 bg-sky-300/10 px-3 py-2 text-[12px] text-sky-100">
              {typeof updateState.progress === 'number'
                ? format(copy.settings.updates.downloadingProgress, { progress: updateState.progress })
                : copy.settings.updates.downloading}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[12px] text-[#8b93a1]">{copy.settings.navdata.title}</p>
              <p className="mt-1 text-[12px] text-[#69707d]">
                {copy.settings.navdata.description}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleNavdataStatus()}
                disabled={navdataState.loading}
                className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'status'
                  ? copy.common.checking
                  : copy.settings.navdata.refreshStatus}
              </button>
              <button
                type="button"
                onClick={() => setNavdataDeleteConfirmOpen(true)}
                disabled={navdataState.loading}
                className="rounded-[6px] border border-rose-300/25 bg-rose-300/8 px-4 py-2 text-[12px] text-rose-100 transition-colors hover:bg-rose-300/15 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'delete-index'
                  ? copy.settings.navdata.deleting
                  : copy.settings.navdata.deleteIndex}
              </button>
              <button
                type="button"
                onClick={() => void handleNavdataRebuild()}
                disabled={navdataState.loading}
                className="rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'rebuild'
                  ? copy.settings.navdata.rebuilding
                  : copy.settings.navdata.rebuildIndex}
              </button>
            </div>
          </div>

          <div className="grid gap-3 text-[12px] text-[#c9d1dc] md:grid-cols-4">
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.navdata.status}</div>
              <div className={navdataAvailable ? 'mt-1 font-mono text-[12px] text-emerald-100' : 'mt-1 font-mono text-[12px] text-amber-100'}>
                {navdataState.loading && navdataState.action === 'status'
                  ? copy.common.checking
                  : navdataStatus
                    ? navdataAvailable
                      ? copy.common.ready
                      : copy.common.needsIndex
                    : copy.common.notChecked}
              </div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.navdata.source}</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataSourceLabel}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.navdata.cycle}</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataStatus?.cycle ?? copy.common.unavailable}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.navdata.indexed}</div>
              <div className="mt-1 truncate font-mono text-[12px] text-[#e5e7eb]">{navdataIndexedAt}</div>
            </div>
          </div>

          <div className="grid gap-3 text-[12px] text-[#c9d1dc] md:grid-cols-3">
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.navdata.airports}</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{(navdataStatus?.airports ?? 0).toLocaleString(locale)}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.navdata.fixes}</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataTotalFixes.toLocaleString(locale)}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.settings.navdata.airwayPoints}</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{(navdataStatus?.airways ?? 0).toLocaleString(locale)}</div>
            </div>
          </div>

          {navdataLastRebuild ? (
            <div className="rounded-[8px] border border-emerald-300/14 bg-emerald-300/8 px-3 py-2 text-[12px] text-emerald-100">
              {format(copy.settings.navdata.rebuildCompleted, { time: navdataLastRebuild })}
            </div>
          ) : null}

          {navdataStatusWarning ? (
            <div className="rounded-[8px] border border-amber-300/16 bg-amber-300/8 px-3 py-2 text-[12px] text-amber-100/90">
              {navdataStatusWarning}
            </div>
          ) : null}

          {navdataState.loading && navdataState.action !== 'status' ? (
            <div className="rounded-[8px] border border-sky-300/20 bg-sky-300/10 px-3 py-2 text-[12px] text-sky-100">
              {navdataState.action === 'airport-cache'
                ? copy.settings.navdata.updatingAirportCache
                : navdataState.action === 'delete-index'
                  ? copy.settings.navdata.deletingLocalIndex
                  : copy.settings.navdata.buildingLocalIndex}
            </div>
          ) : null}

          {navdataState.error ? (
            <div className="rounded-[8px] border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[12px] text-rose-100">
              {navdataState.error}
            </div>
          ) : null}
        </div>
      </div>

      <div className="rounded-[10px] bg-[#161616] px-10 py-10 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <p className="text-[12px] text-[#8b93a1]">{copy.settings.signOut.description}</p>
          <button
            type="button"
            onClick={logout}
            className="w-fit rounded-[6px] border border-[#ef4444]/40 bg-[#3b1f1f] px-4 py-2 text-[12px] text-[#fecaca] transition-colors hover:bg-[#4a2525] hover:text-[#fee2e2]"
          >
            {copy.settings.signOut.button}
          </button>
        </div>
      </div>

      {navdataDeleteConfirmOpen ? (
        <div className="fixed inset-0 z-[1400] flex items-center justify-center bg-black/55 px-6 backdrop-blur-[2px]">
          <div className="w-[min(92vw,460px)] rounded-[12px] border border-rose-300/16 bg-[#151515] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
            <div className="text-[10px] uppercase tracking-[0.22em] text-rose-200/70">
              {copy.settings.navdata.deleteDialog.eyebrow}
            </div>
            <div className="mt-2 text-[16px] font-medium text-[#f3f4f6]">{copy.settings.navdata.deleteDialog.title}</div>
            <p className="mt-2 text-[12px] leading-5 text-[#9ca3af]">
              {copy.settings.navdata.deleteDialog.body}
            </p>
            <div className="mt-3 rounded-[8px] border border-amber-300/16 bg-amber-300/8 px-3 py-2 text-[12px] leading-5 text-amber-100/90">
              {copy.settings.navdata.deleteDialog.warning}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setNavdataDeleteConfirmOpen(false)}
                disabled={navdataState.loading && navdataState.action === 'delete-index'}
                className="rounded-[8px] border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 text-[12px] text-[#cbd5e1] transition-colors hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {copy.common.actions.cancel}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmNavdataDeleteIndex()}
                disabled={navdataState.loading}
                className="rounded-[8px] border border-rose-300/25 bg-rose-300/12 px-3 py-1.5 text-[12px] text-rose-100 transition-colors hover:bg-rose-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'delete-index'
                  ? copy.settings.navdata.deleting
                  : copy.settings.navdata.deleteIndex}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
