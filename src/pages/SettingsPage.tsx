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

export function SettingsPage() {
  const navigate = useNavigate();
  const logout = useAuthStore((state) => state.logout);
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
  const [navdataDeleteConfirmOpen, setNavdataDeleteConfirmOpen] = useState(false);
  const [navdataState, setNavdataState] = useState<NavdataDiagnosticsState>({
    loading: false,
    action: null,
    error: null,
    status: null,
    index: null,
  });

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
          warnings: result.deleted ? [] : ['Navdata index was already empty.'],
        },
      }));
    }
  };

  const handleSaveSimbrief = () => {
    setSimbriefUsername(simbriefInput);
    setSimbriefSaved(true);
  };

  const simbriefDirty = simbriefInput.trim() !== simbriefUsername.trim();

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
      navigate('/');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setDebugMessage(`Debug 执飞启动失败：${message}`);
    } finally {
      setDebugStarting(false);
    }
  };

  const navdataStatus = navdataState.status;
  const navdataAvailable = navdataStatus?.available === true;
  const navdataSourceLabel =
    navdataStatus?.source === 'navigraph'
      ? 'Navigraph'
      : navdataStatus?.source === 'third_party'
        ? 'Third-party'
        : navdataStatus?.source === 'msfs_stock'
          ? 'MSFS stock'
          : 'Not indexed';
  const navdataTotalFixes = navdataStatus
    ? navdataStatus.airports + navdataStatus.waypoints + navdataStatus.navaids
    : 0;
  const navdataIndexedAt = navdataStatus?.indexedAt
    ? new Date(navdataStatus.indexedAt).toLocaleString('zh-CN')
    : '--';
  const navdataLastRebuild = navdataState.index?.indexedAt
    ? new Date(navdataState.index.indexedAt).toLocaleString('zh-CN')
    : null;
  const navdataStatusWarning = navdataStatus?.warnings?.[0] ?? null;

  return (
    <div className="mx-auto max-w-4xl bg-[var(--app-bg)] p-10">
      <div className="mb-10">
        <p className="text-[10px] uppercase tracking-[0.29em] text-[#6b7280]">Settings</p>
        <h1 className="mt-2 text-[24px] font-semibold text-[#e5e7eb]">Settings</h1>
        <p className="mt-1 text-[12px] text-[#8b93a1]">Application preferences, local navigation data, and account actions.</p>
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
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-[12px] text-[#8b93a1]">Navdata</p>
              <p className="mt-1 text-[12px] text-[#69707d]">
                本地导航数据库用于地图航路、进离场程序和航路点解析。数据只保存在本机。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleNavdataStatus()}
                disabled={navdataState.loading}
                className="rounded-[6px] border border-white/[0.12] bg-[#1c1c1c] px-4 py-2 text-[12px] text-[#e5e7eb] transition-colors hover:bg-[#252525] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'status' ? 'Checking...' : 'Refresh Status'}
              </button>
              <button
                type="button"
                onClick={() => setNavdataDeleteConfirmOpen(true)}
                disabled={navdataState.loading}
                className="rounded-[6px] border border-rose-300/25 bg-rose-300/8 px-4 py-2 text-[12px] text-rose-100 transition-colors hover:bg-rose-300/15 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'delete-index' ? 'Deleting...' : 'Delete Index'}
              </button>
              <button
                type="button"
                onClick={() => void handleNavdataRebuild()}
                disabled={navdataState.loading}
                className="rounded-[6px] border border-sky-300/30 bg-sky-300/10 px-4 py-2 text-[12px] text-sky-100 transition-colors hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'rebuild' ? 'Rebuilding...' : 'Rebuild Index'}
              </button>
            </div>
          </div>

          <div className="grid gap-3 text-[12px] text-[#c9d1dc] md:grid-cols-4">
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Status</div>
              <div className={navdataAvailable ? 'mt-1 font-mono text-[12px] text-emerald-100' : 'mt-1 font-mono text-[12px] text-amber-100'}>
                {navdataState.loading && navdataState.action === 'status'
                  ? 'Checking...'
                  : navdataStatus
                    ? navdataAvailable
                      ? 'Ready'
                      : 'Needs Index'
                    : 'Not checked'}
              </div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Source</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataSourceLabel}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Cycle</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataStatus?.cycle ?? '--'}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Indexed</div>
              <div className="mt-1 truncate font-mono text-[12px] text-[#e5e7eb]">{navdataIndexedAt}</div>
            </div>
          </div>

          <div className="grid gap-3 text-[12px] text-[#c9d1dc] md:grid-cols-3">
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Airports</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{(navdataStatus?.airports ?? 0).toLocaleString('en-US')}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Fixes</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{navdataTotalFixes.toLocaleString('en-US')}</div>
            </div>
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111214] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.18em] text-[#6b7280]">Airway Points</div>
              <div className="mt-1 font-mono text-[12px] text-[#e5e7eb]">{(navdataStatus?.airways ?? 0).toLocaleString('en-US')}</div>
            </div>
          </div>

          {navdataLastRebuild ? (
            <div className="rounded-[8px] border border-emerald-300/14 bg-emerald-300/8 px-3 py-2 text-[12px] text-emerald-100">
              Rebuild completed at {navdataLastRebuild}.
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
                ? 'Updating airport cache...'
                : navdataState.action === 'delete-index'
                  ? 'Deleting local navdata index...'
                  : 'Building local navdata index...'}
            </div>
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
                仅 CCA0002 可见。SimConnect ONLINE 时可直接进入 Home ACARS 执飞，跳过主页前置条件判断。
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

      {navdataDeleteConfirmOpen ? (
        <div className="fixed inset-0 z-[1400] flex items-center justify-center bg-black/55 px-6 backdrop-blur-[2px]">
          <div className="w-[min(92vw,460px)] rounded-[12px] border border-rose-300/16 bg-[#151515] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
            <div className="text-[10px] uppercase tracking-[0.22em] text-rose-200/70">Delete Navdata Index</div>
            <div className="mt-2 text-[16px] font-medium text-[#f3f4f6]">删除本地 Navdata Index？</div>
            <p className="mt-2 text-[12px] leading-5 text-[#9ca3af]">
              这只会删除本机的导航数据索引，不会影响 Navigraph/MSFS 原始数据。当前会话不会立刻重建；下次启动客户端时会自动检测并重新 build。
            </p>
            <div className="mt-3 rounded-[8px] border border-amber-300/16 bg-amber-300/8 px-3 py-2 text-[12px] leading-5 text-amber-100/90">
              删除后，依赖航路解析、进离场程序和航路点查询的功能会在重建完成前暂时不可用。
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setNavdataDeleteConfirmOpen(false)}
                disabled={navdataState.loading && navdataState.action === 'delete-index'}
                className="rounded-[8px] border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 text-[12px] text-[#cbd5e1] transition-colors hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmNavdataDeleteIndex()}
                disabled={navdataState.loading}
                className="rounded-[8px] border border-rose-300/25 bg-rose-300/12 px-3 py-1.5 text-[12px] text-rose-100 transition-colors hover:bg-rose-300/20 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {navdataState.loading && navdataState.action === 'delete-index' ? 'Deleting...' : 'Delete Index'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
