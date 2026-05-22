import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom';
import { Sidebar } from '@/components/Sidebar';
import { TitleBar, WindowResizeFrame } from '@/components/TitleBar';
import { HomeV2Page } from '@/pages/HomeV2Page';
import { SettingsPage } from '@/pages/SettingsPage';
import { PirepsPage } from '@/pages/PirepsPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { LoginPage } from '@/pages/LoginPage';
import { FlightCompanionDemoPage } from '@/pages/FlightCompanionDemoPage';
import { useSimConnectStore } from '@/stores/simconnect';
import { useFlightStore } from '@/stores/flight';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import { useWindowStatePersistence } from '@/hooks/useWindowStatePersistence';
import {
  checkClientUpdate,
  startClientUpdateDownload,
  type ClientUpdateCheckResponse,
} from '@/lib/client-updater';
import './App.css';

type UpdateDialogState = {
  visible: boolean;
  checking: boolean;
  installing: boolean;
  installProgress: number | null;
  error: string | null;
  payload: Extract<ClientUpdateCheckResponse, { hasUpdate: true }> | null;
};

type NavdataSource = 'navigraph' | 'msfs_stock' | 'third_party' | 'none';

type NavdataStatus = {
  available: boolean;
  source: NavdataSource;
  cycle?: string | null;
  schemaVersion?: string | null;
  warnings?: string[];
};

type NavdataPackage = {
  path: string;
  source: NavdataSource;
  cycle?: string | null;
};

type NavdataScanResult = {
  selectedPackagesPath?: string | null;
  packages?: NavdataPackage[];
  warnings?: string[];
};

function normalizeNavdataCycle(value: string | null | undefined) {
  const normalized = value?.trim().toUpperCase();
  return normalized ? normalized : null;
}

function pickAutoNavdataPackage(scan: NavdataScanResult) {
  const packages = Array.isArray(scan.packages) ? scan.packages : [];
  if (packages.length === 0) return null;

  const selectedRoot = scan.selectedPackagesPath?.trim().toLowerCase();
  if (!selectedRoot) return packages[0] ?? null;

  return (
    packages.find((pkg) => {
      const packagePath = pkg.path.trim().toLowerCase();
      return (
        packagePath === selectedRoot ||
        packagePath.startsWith(selectedRoot) ||
        selectedRoot.startsWith(packagePath)
      );
    }) ??
    packages[0] ??
    null
  );
}

function App() {
  useWindowStatePersistence();
  const initSimListeners = useSimConnectStore((state) => state.initListeners);
  const initFlightListeners = useFlightStore((state) => state.initListeners);
  const authStatus = useAuthStore((state) => state.status);
  const pilotUsername = useAuthStore((state) => state.pilot?.username ?? null);
  const hydrateSession = useAuthStore((state) => state.hydrateSession);
  const hydratePreferences = usePreferencesStore((state) => state.hydrate);
  const setCurrentUser = usePreferencesStore((state) => state.setCurrentUser);
  const isAuthenticated = authStatus === 'authenticated';
  const canViewProfilePage = pilotUsername?.trim().toUpperCase() === 'CCA0002';
  const navdataAutoCheckStartedRef = useRef(false);
  const [updateDialog, setUpdateDialog] = useState<UpdateDialogState>({
    visible: false,
    checking: true,
    installing: false,
    installProgress: null,
    error: null,
    payload: null,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const applyResolutionTier = () => {
      const dpr = Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1;
      const physicalWidth = Math.round(window.screen.width * dpr);
      const physicalHeight = Math.round(window.screen.height * dpr);
      const longEdge = Math.max(physicalWidth, physicalHeight);
      const shortEdge = Math.min(physicalWidth, physicalHeight);

      let tier: '4k' | '2k' | 'fhd' | 'hd' = '4k';
      if (longEdge >= 3840 || shortEdge >= 2160) {
        tier = '4k';
      } else if (longEdge >= 2560 || shortEdge >= 1440) {
        tier = '2k';
      } else if (longEdge >= 1920 || shortEdge >= 1080) {
        tier = 'fhd';
      } else {
        tier = 'hd';
      }

      document.documentElement.setAttribute('data-resolution-tier', tier);
    };

    applyResolutionTier();
    window.addEventListener('resize', applyResolutionTier);
    return () => window.removeEventListener('resize', applyResolutionTier);
  }, []);

  useEffect(() => {
    void hydrateSession();
  }, [hydrateSession]);

  useEffect(() => {
    void hydratePreferences();
  }, [hydratePreferences]);

  useEffect(() => {
    if (!isAuthenticated) return;
    initSimListeners();
    initFlightListeners();
  }, [initSimListeners, initFlightListeners, isAuthenticated]);

  useEffect(() => {
    setCurrentUser(pilotUsername);
  }, [pilotUsername, setCurrentUser]);

  useEffect(() => {
    if (!isAuthenticated || navdataAutoCheckStartedRef.current) return;

    navdataAutoCheckStartedRef.current = true;
    let cancelled = false;

    const run = async () => {
      try {
        const [status, scan] = await Promise.all([
          invoke<NavdataStatus>('navdata_status'),
          invoke<NavdataScanResult>('navdata_scan').catch((error) => {
            console.warn('[navdata] auto scan failed', error);
            return { packages: [], warnings: [] } satisfies NavdataScanResult;
          }),
        ]);
        if (cancelled) return;

        const selectedPackage = pickAutoNavdataPackage(scan);
        const indexCycle = normalizeNavdataCycle(status.cycle);
        const packageCycle = normalizeNavdataCycle(selectedPackage?.cycle);
        const missingIndex = !status.available || status.source === 'none';
        const schemaNeedsRebuild = (status.warnings ?? []).some((warning) => {
          const normalized = warning.toLowerCase();
          return normalized.includes('schema') && normalized.includes('rebuild');
        });
        const cycleMismatch = Boolean(packageCycle && indexCycle !== packageCycle);

        if (!missingIndex && !schemaNeedsRebuild && !cycleMismatch) {
          console.info('[navdata] auto check skipped', {
            cycle: indexCycle,
            source: status.source,
          });
          return;
        }

        console.info('[navdata] auto rebuild started', {
          missingIndex,
          schemaNeedsRebuild,
          indexCycle,
          packageCycle,
          packagePath: selectedPackage?.path ?? null,
        });

        await invoke('navdata_rebuild_index', { packagesPath: null });
        if (cancelled) return;

        await invoke('navdata_prefetch_backend_airports').catch((error) => {
          console.warn('[navdata] airport cache prefetch failed after auto rebuild', error);
        });

        console.info('[navdata] auto rebuild completed');
      } catch (error) {
        console.warn('[navdata] auto check failed', error);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setUpdateDialog((prev) => ({
        ...prev,
        visible: false,
        checking: false,
        installing: false,
        installProgress: null,
        error: null,
        payload: null,
      }));
      return;
    }

    let cancelled = false;

    const run = async () => {
      setUpdateDialog((prev) => ({
        ...prev,
        checking: true,
        error: null,
      }));

      try {
        const result = await checkClientUpdate();
        if (cancelled) return;

        if (!result.hasUpdate) {
          setUpdateDialog((prev) => ({
            ...prev,
            checking: false,
          }));
          return;
        }

        const shouldShow = true;

        setUpdateDialog({
          visible: shouldShow,
          checking: false,
          installing: false,
          installProgress: null,
          error: null,
          payload: result,
        });
      } catch (error) {
        if (cancelled) return;
        setUpdateDialog((prev) => ({
          ...prev,
          checking: false,
          error: error instanceof Error ? error.message : 'Update check failed',
        }));
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const updateNotes = useMemo(() => {
    const notes = updateDialog.payload?.release.notes ?? '';
    if (!notes) return 'No release notes.';
    return notes;
  }, [updateDialog.payload?.release.notes]);

  const closeUpdateDialog = () => {
    if (!updateDialog.payload) return;
    if (updateDialog.payload.release.mandatory) return;
    setUpdateDialog((prev) => ({ ...prev, visible: false }));
  };

  const handleStartUpdate = async () => {
    if (!updateDialog.payload) return;
    setUpdateDialog((prev) => ({ ...prev, installing: true, installProgress: 0, error: null }));
    try {
      await startClientUpdateDownload(updateDialog.payload, (percent) => {
        setUpdateDialog((prev) => ({ ...prev, installProgress: percent }));
      });
      setUpdateDialog((prev) => ({
        ...prev,
        installing: false,
      }));
    } catch (error) {
      setUpdateDialog((prev) => ({
        ...prev,
        installing: false,
        error: error instanceof Error ? error.message : 'Failed to install update',
      }));
    }
  };

  if (authStatus === 'hydrating') {
    return (
      <div className="flex h-screen flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--text-primary)]">
        <WindowResizeFrame />
        <TitleBar />
        <div className="flex flex-1 items-center justify-center">
          <div className="rounded-[10px] border border-white/[0.06] bg-[#151515] px-4 py-3 text-[12px] text-[#9ca3af]">
            正在验证会话...
          </div>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <div className="flex h-screen flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--text-primary)]">
        <WindowResizeFrame />
        <TitleBar />
        {isAuthenticated ? (
          <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--app-bg)]">
            <Sidebar />
            <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--app-bg)]">
              <Routes>
                <Route path="/" element={<HomeV2Page />} />
                <Route path="/home-v2" element={<Navigate to="/" replace />} />
                <Route path="/acars" element={<Navigate to="/" replace />} />
                <Route path="/companion-demo" element={<FlightCompanionDemoPage />} />
                <Route path="/profile" element={canViewProfilePage ? <ProfilePage /> : <Navigate to="/" replace />} />
                <Route path="/pireps" element={<PirepsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
              </Routes>
            </main>
          </div>
        ) : (
          <LoginPage />
        )}

        {updateDialog.visible && updateDialog.payload ? (
          <div className="fixed inset-0 z-[1500] flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
            <div className="w-[min(92vw,620px)] rounded-[12px] border border-white/[0.08] bg-[#151515] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
              <div className="text-[11px] uppercase tracking-[0.18em] text-[#6b7280]">Client Update</div>
              <div className="mt-2 text-[16px] font-medium text-[#e5e7eb]">
                New version {updateDialog.payload.release.version} is available
              </div>
              <div className="mt-1 text-[12px] text-[#9ca3af]">
                Current: {updateDialog.payload.currentVersion}
                {' | '}Published:{' '}
                {updateDialog.payload.release.pubDate ? new Date(updateDialog.payload.release.pubDate).toLocaleString('zh-CN') : '--'}
                {' | '}Source: {updateDialog.payload.source === 'tauri' ? 'In-app' : 'External'}
              </div>

              <div className="mt-3 rounded-[10px] border border-white/[0.08] bg-[#101114] p-3">
                <div className="text-[10px] uppercase tracking-[0.18em] text-[#7a818e]">Release Notes</div>
                <pre className="mt-2 max-h-[240px] overflow-auto whitespace-pre-wrap text-[12px] leading-5 text-[#d4dae5]">
                  {updateNotes}
                </pre>
              </div>

              {updateDialog.error ? (
                <div className="mt-3 rounded-[8px] border border-rose-300/20 bg-rose-300/10 px-3 py-2 text-[12px] text-rose-200/90">
                  {updateDialog.error}
                </div>
              ) : null}

              {updateDialog.payload.debug ? (
                <div className="mt-3 rounded-[8px] border border-amber-300/20 bg-amber-300/10 px-3 py-2 text-[12px] text-amber-100">
                  Debug: {updateDialog.payload.debug}
                </div>
              ) : null}

              {updateDialog.installing ? (
                <div className="mt-3 rounded-[8px] border border-sky-300/20 bg-sky-300/10 px-3 py-2 text-[12px] text-sky-100">
                  {typeof updateDialog.installProgress === 'number'
                    ? `Downloading update... ${updateDialog.installProgress}%`
                    : 'Downloading update...'}
                </div>
              ) : null}

              <div className="mt-4 flex items-center justify-end gap-2">
                {!updateDialog.payload.release.mandatory ? (
                  <button
                    onClick={closeUpdateDialog}
                    className="rounded-[8px] border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 text-[12px] text-[#cbd5e1] hover:bg-white/[0.06]"
                  >
                    Later
                  </button>
                ) : null}
                <button
                  onClick={() => void handleStartUpdate()}
                  disabled={updateDialog.installing}
                  className="rounded-[8px] border border-sky-300/20 bg-sky-300/10 px-3 py-1.5 text-[12px] text-sky-100 hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {updateDialog.installing ? 'Updating...' : 'Update now'}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </BrowserRouter>
  );
}

export default App;
