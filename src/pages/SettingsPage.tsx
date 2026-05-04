import { useEffect, useMemo, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { useNavigate } from 'react-router-dom';
import {
  checkClientUpdate,
  startClientUpdateDownload,
  type ClientUpdateCheckResponse,
} from '@/lib/client-updater';
import { useAuthStore } from '@/stores/auth';
import { useDispatchStore } from '@/stores/dispatch';
import { useFlightStore } from '@/stores/flight';
import { usePreferencesStore, type TimeDisplayMode } from '@/stores/preferences';
import { useSimConnectStore } from '@/stores/simconnect';

type UpdateCheckState = {
  checking: boolean;
  installing: boolean;
  progress: number | null;
  error: string | null;
  appVersion: string;
  result: ClientUpdateCheckResponse | null;
};

type NavdataSource = 'navigraph' | 'msfs_stock' | 'third_party' | 'none';

type NavdataPackage = {
  path: string;
  folderName: string;
  title?: string | null;
  creator?: string | null;
  source: NavdataSource;
  cycle?: string | null;
  manifestPath?: string | null;
  layoutPath?: string | null;
  supportedFiles: number;
  unsupportedFiles: number;
};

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

type NavdataScanResult = {
  packagesPaths: string[];
  selectedPackagesPath?: string | null;
  packages: NavdataPackage[];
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

type NavdataFixResult = {
  ident: string;
  kind: string;
  region?: string | null;
  name?: string | null;
  lat: number;
  lon: number;
  source?: string | null;
  cycle?: string | null;
};

type NavdataResolvedRoute = {
  ok: boolean;
  source: NavdataSource;
  cycle?: string | null;
  points: Array<{ ident: string; kind: string; lat: number; lon: number }>;
  segments: Array<{ kind: string; name?: string | null; from: string; to: string; points: unknown[] }>;
  warnings: Array<{ code: string; token?: string | null; message: string }>;
};

type NavdataAirwayDebugResult = {
  name: string;
  edgeCount: number;
  relatedEdges: Array<{ from: string; to: string }>;
};

type NavdataProcedureDebugResult = {
  name: string;
  procedureType?: string | null;
  pointCount: number;
  points: Array<{ sequence: number; fixIdent: string; resolved: boolean }>;
  variants?: Array<{
    variantKey: string;
    transitionName?: string | null;
    runwayIdent?: string | null;
    routeKind: string;
    pointCount: number;
    points: Array<{ sequence: number; fixIdent: string; resolved: boolean }>;
  }>;
};

type NavdataDiagnosticsState = {
  loading: boolean;
  action: string | null;
  error: string | null;
  status: NavdataStatus | null;
  scan: NavdataScanResult | null;
  index: NavdataIndexResult | null;
  search: NavdataFixResult[] | null;
  airwayDebug: NavdataAirwayDebugResult | null;
  procedureDebug: NavdataProcedureDebugResult | null;
  route: NavdataResolvedRoute | null;
};

export function SettingsPage() {
  const navigate = useNavigate();
  const logout = useAuthStore((state) => state.logout);
  const authStatus = useAuthStore((state) => state.status);
  const token = useAuthStore((state) => state.token);
  const pilot = useAuthStore((state) => state.pilot);
  const account = useAuthStore((state) => state.account);
  const memberships = useAuthStore((state) => state.memberships);
  const lastAuthDebug = useAuthStore((state) => state.lastAuthDebug);
  const pilotUsername = useAuthStore((state) => state.pilot?.username ?? '');
  const simconnectStatus = useSimConnectStore((state) => state.status);
  const { isTracking, startFlight } = useFlightStore();
  const { dispatchedFlight, currentAirportIcao, activateAcars } = useDispatchStore();
  const timeDisplayMode = usePreferencesStore((state) => state.timeDisplayMode);
  const setTimeDisplayMode = usePreferencesStore((state) => state.setTimeDisplayMode);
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
  const [debugMessage, setDebugMessage] = useState<string | null>(null);
  const [debugStarting, setDebugStarting] = useState(false);
  const [navdataState, setNavdataState] = useState<NavdataDiagnosticsState>({
    loading: false,
    action: null,
    error: null,
    status: null,
    scan: null,
    index: null,
    search: null,
    airwayDebug: null,
    procedureDebug: null,
    route: null,
  });
  const [navdataSearchQuery, setNavdataSearchQuery] = useState('ZBAA');
  const [navdataAirwayQuery, setNavdataAirwayQuery] = useState('W131');
  const [navdataAirwayFixes, setNavdataAirwayFixes] = useState('NXD AKDIM');
  const [navdataProcedureQuery, setNavdataProcedureQuery] = useState('LAM82D');
  const [navdataRouteText, setNavdataRouteText] = useState('ZBAA DCT SADLI A461 LAMEN DCT ZSPD');

  const isDebugPilot = pilotUsername.trim().toUpperCase() === 'CCA0002';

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
          setUpdateState((prev) => ({ ...prev, appVersion: 'unknown' }));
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
        error: error instanceof Error ? error.message : 'Update check failed',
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
        error: error instanceof Error ? error.message : 'Failed to install update',
      }));
    }
  };

  const updateSummary = useMemo(() => {
    const result = updateState.result;
    if (!result) return null;

    if (!result.hasUpdate) {
      return `No update available. Source: ${result.source}. Checked at ${new Date(result.checkedAt).toLocaleString(
        'zh-CN',
      )}.`;
    }

    return `Latest version ${result.release.version}. Source: ${result.source}. Checked at ${new Date(
      result.checkedAt,
    ).toLocaleString('zh-CN')}.`;
  }, [updateState.result]);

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

  const handleNavdataStatus = async () => {
    const status = await runNavdataAction('status', () => invoke<NavdataStatus>('navdata_status'));
    if (status) {
      setNavdataState((prev) => ({ ...prev, status }));
    }
  };

  const handleNavdataScan = async () => {
    const scan = await runNavdataAction('scan', () => invoke<NavdataScanResult>('navdata_scan'));
    if (scan) {
      setNavdataState((prev) => ({ ...prev, scan }));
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

  const handleNavdataSearch = async () => {
    const search = await runNavdataAction('search', () =>
      invoke<NavdataFixResult[]>('navdata_search_fix', {
        query: navdataSearchQuery,
        limit: 20,
      }),
    );
    if (search) {
      setNavdataState((prev) => ({ ...prev, search }));
    }
  };

  const handleNavdataDebugAirway = async () => {
    const fixes = navdataAirwayFixes
      .split(/[,\s]+/)
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean);
    const airwayDebug = await runNavdataAction('airway-debug', () =>
      invoke<NavdataAirwayDebugResult>('navdata_debug_airway', {
        airway: navdataAirwayQuery,
        fixes,
      }),
    );
    if (airwayDebug) {
      setNavdataState((prev) => ({ ...prev, airwayDebug }));
    }
  };

  const handleNavdataDebugProcedure = async () => {
    const procedureDebug = await runNavdataAction('procedure-debug', () =>
      invoke<NavdataProcedureDebugResult>('navdata_debug_procedure', {
        procedure: navdataProcedureQuery,
      }),
    );
    if (procedureDebug) {
      setNavdataState((prev) => ({ ...prev, procedureDebug }));
    }
  };

  const handleNavdataResolveRoute = async () => {
    const route = await runNavdataAction('resolve', () =>
      invoke<NavdataResolvedRoute>('navdata_resolve_route', {
        route: navdataRouteText,
      }),
    );
    if (route) {
      setNavdataState((prev) => ({ ...prev, route }));
    }
  };

  const handleSaveSimbrief = () => {
    setSimbriefUsername(simbriefInput);
    setSimbriefSaved(true);
  };

  const simbriefDirty = simbriefInput.trim() !== simbriefUsername.trim();
  const authDebugPayload = useMemo(
    () => ({
      status: authStatus,
      tokenPreview: token ? `${token.slice(0, 18)}...${token.slice(-10)}` : null,
      account,
      memberships,
      pilot,
      lastAuthDebug,
    }),
    [account, authStatus, lastAuthDebug, memberships, pilot, token],
  );

  const parseFlightLevelToFeet = (flightLevelText: string | null | undefined) => {
    const normalized = (flightLevelText || '').trim().toUpperCase();
    if (!normalized) return 35000;
    const digits = normalized.startsWith('FL') ? normalized.slice(2).trim() : normalized;
    const parsed = Number.parseInt(digits, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return 35000;
    return parsed <= 600 ? parsed * 100 : parsed;
  };

  const handleDebugBypassStart = async () => {
    setDebugMessage(null);
    if (simconnectStatus !== 'connected') {
      setDebugMessage('SimConnect 当前未在线，无法使用 Debug 直通执飞。');
      return;
    }
    if (debugStarting) return;

    const departureIcao = dispatchedFlight?.departureIcao || currentAirportIcao || 'ZZZZ';
    const arrivalIcao = dispatchedFlight?.arrivalIcao || departureIcao || 'ZZZZ';
    const flightNumber = dispatchedFlight?.selectedFlight.flightNumber || 'DEBUG0001';
    const plannedCruiseAltitude = parseFlightLevelToFeet(dispatchedFlight?.flightLevel);

    setDebugStarting(true);
    try {
      if (!isTracking) {
        await startFlight({
          flightNumber,
          departureIcao,
          arrivalIcao,
          plannedCruiseAltitude,
        });
      }
      try {
        localStorage.setItem('ciallo_debug_mock_replay', '1');
      } catch {
        // ignore storage failures
      }
      activateAcars();
      navigate('/acars');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setDebugMessage(`Debug 执飞启动失败：${message}`);
    } finally {
      setDebugStarting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl bg-[var(--app-bg)] p-10">
      <div className="mb-10">
        <p className="text-[10px] uppercase tracking-[0.29em] text-[#6b7280]">Settings</p>
        <h1 className="mt-2 text-[24px] font-semibold text-[#e5e7eb]">Settings</h1>
        <p className="mt-1 text-[12px] text-[#8b93a1]">Application preferences, update diagnostics, and account actions.</p>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <p className="text-[12px] text-[#8b93a1]">Time display preference for ACARS and PIREP timestamps.</p>
          <div className="flex items-center gap-2">
            {renderModeButton('local', 'Local')}
            {renderModeButton('utc', 'UTC')}
          </div>
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-[12px] text-[#8b93a1]">Account Context Debug</p>
            <p className="mt-1 text-[12px] text-[#69707d]">
              临时调试信息：用于确认服务端迁移后的 account / memberships 是否已下发到客户端。
            </p>
          </div>

          <div className="grid gap-3 text-[12px] text-[#c9d1dc] md:grid-cols-3">
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Account</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">
                {account ? `${account.id} / ${account.username}` : 'null'}
              </div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Memberships</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{memberships.length}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Legacy Pilot</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">
                {pilot ? `${pilot.id} / ${pilot.username}` : 'null'}
              </div>
            </div>
          </div>

          <pre className="max-h-[360px] overflow-auto rounded-[8px] border border-white/[0.06] bg-[#0b0c0e] p-3 text-[11px] leading-5 text-[#aab4c3]">
            {JSON.stringify(authDebugPayload, null, 2)}
          </pre>
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-[12px] text-[#8b93a1]">SimBrief</p>
            <p className="mt-1 text-[12px] text-[#69707d]">Configure the username used for future dispatch import and route generation.</p>
          </div>

          <label className="block rounded-[10px] bg-[#111214] px-4 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
            <span className="block text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">SimBrief Username</span>
            <input
              type="text"
              value={simbriefInput}
              onChange={(event) => {
                setSimbriefInput(event.target.value);
                setSimbriefSaved(false);
              }}
              placeholder={pilotUsername || 'Username'}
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
              保存 SimBrief Username
            </button>

            <div className="text-[12px] text-[#8b93a1]">
              {simbriefSaved
                ? '已保存，将用于后续的 SimBrief 签派获取。'
                : simbriefUsername.trim()
                  ? `当前已保存：${simbriefUsername}`
                  : '当前尚未设置。'}
            </div>
          </div>
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-[12px] text-[#8b93a1]">Client updates</p>
            <p className="mt-1 text-[12px] text-[#69707d]">Current version: {updateState.appVersion}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCheckUpdate()}
              disabled={updateState.checking}
              className="w-fit rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {updateState.checking ? 'Checking...' : 'Check for Updates'}
            </button>

            {updateState.result?.hasUpdate ? (
              <button
                type="button"
                onClick={() => void handleStartUpdate()}
                disabled={updateState.installing}
                className="w-fit rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {updateState.installing ? 'Updating...' : `Install ${updateState.result.release.version}`}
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
              <div>Published: {updateState.result.release.pubDate ? new Date(updateState.result.release.pubDate).toLocaleString('zh-CN') : '--'}</div>
              <div className="mt-2 whitespace-pre-wrap text-[#d9deea]">{updateState.result.release.notes || 'No release notes.'}</div>
            </div>
          ) : null}

          {updateState.result?.debug ? (
            <div className="rounded-[8px] border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-[12px] text-amber-100">
              Debug: {updateState.result.debug}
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
                ? `Downloading update... ${updateState.progress}%`
                : 'Downloading update...'}
            </div>
          ) : null}
        </div>
      </div>

      <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-[12px] text-[#8b93a1]">Navigation Data Diagnostics</p>
            <p className="mt-1 text-[12px] text-[#69707d]">
              扫描本机 MSFS / Navigraph 导航数据，构建本地 SQLite 索引。数据只保存在本机，不上传服务器。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleNavdataStatus()}
              disabled={navdataState.loading}
              className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Status
            </button>
            <button
              type="button"
              onClick={() => void handleNavdataScan()}
              disabled={navdataState.loading}
              className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Scan Packages
            </button>
            <button
              type="button"
              onClick={() => void handleNavdataRebuild()}
              disabled={navdataState.loading}
              className="rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Rebuild Index
            </button>
            {navdataState.loading ? (
              <span className="text-[12px] text-[#8b93a1]">Running {navdataState.action}...</span>
            ) : null}
          </div>

          {navdataState.status ? (
            <div className="grid gap-3 text-[12px] text-[#c9d1dc] md:grid-cols-4">
              <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
                <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Source</div>
                <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataState.status.source}</div>
              </div>
              <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
                <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Cycle</div>
                <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataState.status.cycle ?? '--'}</div>
              </div>
              <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
                <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Fixes</div>
                <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">
                  {navdataState.status.airports + navdataState.status.waypoints + navdataState.status.navaids}
                </div>
              </div>
              <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
                <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Airways</div>
                <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataState.status.airways}</div>
              </div>
            </div>
          ) : null}

          {navdataState.status ? (
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-3 text-[11px] leading-5 text-[#aab4c3]">
              <div>DB: {navdataState.status.databasePath}</div>
              <div>Packages: {navdataState.status.packagesPath ?? '--'}</div>
              <div>Package: {navdataState.status.sourcePackage ?? '--'}</div>
              <div>Indexed: {navdataState.status.indexedAt ?? '--'}</div>
            </div>
          ) : null}

          {navdataState.index ? (
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-3 text-[11px] leading-5 text-[#aab4c3]">
              <div>
                Indexed files: {navdataState.index.counts.parsedFiles} parsed / {navdataState.index.counts.unsupportedFiles}{' '}
                unsupported
              </div>
              <div>
                Rows: {navdataState.index.counts.airports} airports / {navdataState.index.counts.waypoints} waypoints /{' '}
                {navdataState.index.counts.navaids} navaids / {navdataState.index.counts.airways} airway points
              </div>
            </div>
          ) : null}

          {navdataState.scan ? (
            <div className="rounded-[8px] border border-white/[0.06] bg-[#0b0c0e] p-3 text-[11px] text-[#aab4c3]">
              <div className="mb-2 text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">
                Found Packages: {navdataState.scan.packages.length}
              </div>
              <div className="max-h-[220px] space-y-2 overflow-auto">
                {navdataState.scan.packages.length > 0 ? (
                  navdataState.scan.packages.map((pkg) => (
                    <div key={pkg.path} className="rounded-[6px] border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                      <div className="font-mono text-[#e5e7eb]">
                        {pkg.source} / {pkg.cycle ?? '--'} / {pkg.folderName}
                      </div>
                      <div className="mt-1 truncate text-[#7f8794]">{pkg.title ?? pkg.creator ?? pkg.path}</div>
                      <div className="mt-1 text-[#69707d]">
                        supported={pkg.supportedFiles} unsupported={pkg.unsupportedFiles}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-[#7f8794]">没有发现可识别的导航数据包。</div>
                )}
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <label className="block rounded-[10px] bg-[#111214] px-4 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Search Fix</span>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={navdataSearchQuery}
                  onChange={(event) => setNavdataSearchQuery(event.target.value.toUpperCase())}
                  className="h-8 min-w-0 flex-1 rounded-[6px] border border-white/[0.08] bg-[#0b0c0e] px-3 text-[12px] text-[#e5e7eb] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleNavdataSearch()}
                  disabled={navdataState.loading}
                  className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-3 text-[12px] text-[#e5e7eb] disabled:opacity-60"
                >
                  Run
                </button>
              </div>
            </label>
            <label className="block rounded-[10px] bg-[#111214] px-4 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Query Airway</span>
              <div className="mt-2 grid grid-cols-[0.55fr_1fr_auto] gap-2">
                <input
                  type="text"
                  value={navdataAirwayQuery}
                  onChange={(event) => setNavdataAirwayQuery(event.target.value.toUpperCase())}
                  placeholder="W131"
                  className="h-8 min-w-0 rounded-[6px] border border-white/[0.08] bg-[#0b0c0e] px-3 text-[12px] text-[#e5e7eb] outline-none"
                />
                <input
                  type="text"
                  value={navdataAirwayFixes}
                  onChange={(event) => setNavdataAirwayFixes(event.target.value.toUpperCase())}
                  placeholder="NXD AKDIM"
                  className="h-8 min-w-0 rounded-[6px] border border-white/[0.08] bg-[#0b0c0e] px-3 text-[12px] text-[#e5e7eb] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleNavdataDebugAirway()}
                  disabled={navdataState.loading}
                  className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-3 text-[12px] text-[#e5e7eb] disabled:opacity-60"
                >
                  Run
                </button>
              </div>
            </label>
            <label className="block rounded-[10px] bg-[#111214] px-4 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Resolve Route</span>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={navdataRouteText}
                  onChange={(event) => setNavdataRouteText(event.target.value.toUpperCase())}
                  className="h-8 min-w-0 flex-1 rounded-[6px] border border-white/[0.08] bg-[#0b0c0e] px-3 text-[12px] text-[#e5e7eb] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleNavdataResolveRoute()}
                  disabled={navdataState.loading}
                  className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-3 text-[12px] text-[#e5e7eb] disabled:opacity-60"
                >
                  Run
                </button>
              </div>
            </label>
            <label className="block rounded-[10px] bg-[#111214] px-4 py-3 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]">
              <span className="block text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Query Procedure</span>
              <div className="mt-2 flex gap-2">
                <input
                  type="text"
                  value={navdataProcedureQuery}
                  onChange={(event) => setNavdataProcedureQuery(event.target.value.toUpperCase())}
                  placeholder="LAM82D"
                  className="h-8 min-w-0 flex-1 rounded-[6px] border border-white/[0.08] bg-[#0b0c0e] px-3 text-[12px] text-[#e5e7eb] outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleNavdataDebugProcedure()}
                  disabled={navdataState.loading}
                  className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-3 text-[12px] text-[#e5e7eb] disabled:opacity-60"
                >
                  Run
                </button>
              </div>
            </label>
          </div>

          {navdataState.search ? (
            <pre className="max-h-[180px] overflow-auto rounded-[8px] border border-white/[0.06] bg-[#0b0c0e] p-3 text-[11px] leading-5 text-[#aab4c3]">
              {JSON.stringify(navdataState.search, null, 2)}
            </pre>
          ) : null}

          {navdataState.airwayDebug ? (
            <pre className="max-h-[180px] overflow-auto rounded-[8px] border border-white/[0.06] bg-[#0b0c0e] p-3 text-[11px] leading-5 text-[#aab4c3]">
              {JSON.stringify(navdataState.airwayDebug, null, 2)}
            </pre>
          ) : null}

          {navdataState.procedureDebug ? (
            <pre className="max-h-[180px] overflow-auto rounded-[8px] border border-white/[0.06] bg-[#0b0c0e] p-3 text-[11px] leading-5 text-[#aab4c3]">
              {JSON.stringify(navdataState.procedureDebug, null, 2)}
            </pre>
          ) : null}

          {navdataState.route ? (
            <pre className="max-h-[220px] overflow-auto rounded-[8px] border border-white/[0.06] bg-[#0b0c0e] p-3 text-[11px] leading-5 text-[#aab4c3]">
              {JSON.stringify(navdataState.route, null, 2)}
            </pre>
          ) : null}

          {navdataState.scan?.warnings?.length || navdataState.index?.warnings?.length || navdataState.status?.warnings?.length ? (
            <pre className="max-h-[180px] overflow-auto rounded-[8px] border border-amber-300/20 bg-amber-300/10 p-3 text-[11px] leading-5 text-amber-100">
              {JSON.stringify(
                {
                  status: navdataState.status?.warnings ?? [],
                  scan: navdataState.scan?.warnings ?? [],
                  index: navdataState.index?.warnings ?? [],
                },
                null,
                2,
              )}
            </pre>
          ) : null}

          {navdataState.error ? (
            <div className="rounded-[8px] border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[12px] text-rose-100">
              {navdataState.error}
            </div>
          ) : null}
        </div>
      </div>

      {isDebugPilot ? (
        <div className="mb-4 rounded-[10px] bg-[#161616] px-10 py-8 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
          <div className="flex flex-col gap-4">
            <div>
              <p className="text-[12px] text-[#8b93a1]">Debug</p>
              <p className="mt-1 text-[12px] text-[#69707d]">
                仅 CCA0002 可见。SimConnect ONLINE 时可直接进入 ACARS 执飞，跳过主页前置条件判断。
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void handleDebugBypassStart()}
                disabled={debugStarting || simconnectStatus !== 'connected'}
                className="w-fit rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {debugStarting ? '启动中...' : 'Debug 直通执飞'}
              </button>
              <span className="text-[12px] text-[#8b93a1]">
                SimConnect: {simconnectStatus === 'connected' ? 'ONLINE' : simconnectStatus.toUpperCase()}
              </span>
            </div>
            {debugMessage ? (
              <div className="rounded-[8px] border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[12px] text-rose-100">
                {debugMessage}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="rounded-[10px] bg-[#161616] px-10 py-10 shadow-[0_14px_28px_rgba(0,0,0,0.22),inset_0_0_0_1px_rgba(255,255,255,0.05)]">
        <div className="flex flex-col gap-4">
          <p className="text-[12px] text-[#8b93a1]">Sign out of the current pilot session and return to the login screen.</p>
          <button
            type="button"
            onClick={logout}
            className="w-fit rounded-[6px] border border-[#ef4444]/40 bg-[#3b1f1f] px-4 py-2 text-[12px] text-[#fecaca] transition-colors hover:bg-[#4a2525] hover:text-[#fee2e2]"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
