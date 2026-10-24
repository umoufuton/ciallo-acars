import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom';
import { Sidebar } from '@/components/Sidebar';
import { TitleBar, WindowResizeFrame } from '@/components/TitleBar';
import { HomeV2Page } from '@/pages/HomeV2Page';
import { SettingsPage } from '@/pages/SettingsPage';
import { PirepsPage } from '@/pages/PirepsPage';
import { PilotHubPage } from '@/pages/PilotHubPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { LoginPage } from '@/pages/LoginPage';
import { FlightCompanionDemoPage } from '@/pages/FlightCompanionDemoPage';
import { useSimulatorStore } from '@/stores/simulator';
import { SimulatorMonitorStatus } from '@/components/SimulatorMonitorStatus';
import { useFlightStore } from '@/stores/flight';
import { useDispatchStore } from '@/stores/dispatch';
import { useAuthStore } from '@/stores/auth';
import { usePreferencesStore } from '@/stores/preferences';
import { useWindowStatePersistence } from '@/hooks/useWindowStatePersistence';
import { useI18n } from '@/i18n';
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
  sourcePackage?: string | null;
  sourcePackageFingerprint?: string | null;
  schemaVersion?: string | null;
  warnings?: string[];
};

type NavdataPackage = {
  path: string;
  source: NavdataSource;
  cycle?: string | null;
  fingerprint?: string | null;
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

function normalizeNavdataFingerprint(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase();
  return normalized ? normalized : null;
}

function normalizeNavdataPath(value: string | null | undefined) {
  const normalized = value?.trim().replace(/\\/g, '/').toLowerCase();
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
  const { copy, format, locale } = useI18n();
  const initSimListeners = useSimulatorStore((state) => state.initListeners);
  const initFlightListeners = useFlightStore((state) => state.initListeners);
  const isTracking = useFlightStore((state) => state.isTracking);
  const acarsActivated = useDispatchStore((state) => state.acarsActivated);
  const authStatus = useAuthStore((state) => state.status);
  const pilotUsername = useAuthStore((state) => state.pilot?.username ?? null);
  const hydrateSession = useAuthStore((state) => state.hydrateSession);
  const hydratePreferences = usePreferencesStore((state) => state.hydrate);
  const setCurrentUser = usePreferencesStore((state) => state.setCurrentUser);
  const isAuthenticated = authStatus === 'authenticated';
  useWindowStatePersistence(isAuthenticated);
  const canViewProfilePage = pilotUsername?.trim().toUpperCase() === 'CCA0002';
  const navdataAutoCheckStartedRef = useRef(false);
  const allowWindowCloseRef = useRef(false);
  const [updateDialog, setUpdateDialog] = useState<UpdateDialogState>({
    visible: false,
    checking: true,
    installing: false,
    installProgress: null,
    error: null,
    payload: null,
  });
  const [closeConfirmVisible, setCloseConfirmVisible] = useState(false);
  const closeGuardActive = isTracking || acarsActivated;

  useEffect(() => {
    const preventContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    window.addEventListener('contextmenu', preventContextMenu, { capture: true });
    return () => window.removeEventListener('contextmenu', preventContextMenu, { capture: true });
  }, []);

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
    if (authStatus === 'hydrating') return;

    void invoke('set_window_auth_mode', { authenticated: isAuthenticated }).catch(() => {
      // Browser preview does not expose Tauri's window API.
    });
  }, [authStatus, isAuthenticated]);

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
    if (!closeGuardActive) {
      setCloseConfirmVisible(false);
      allowWindowCloseRef.current = false;
    }
  }, [closeGuardActive]);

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
        const indexPackagePath = normalizeNavdataPath(status.sourcePackage);
        const selectedPackagePath = normalizeNavdataPath(selectedPackage?.path);
        const indexFingerprint = normalizeNavdataFingerprint(status.sourcePackageFingerprint);
        const packageFingerprint = normalizeNavdataFingerprint(selectedPackage?.fingerprint);
        const missingIndex = !status.available || status.source === 'none';
        const schemaNeedsRebuild = (status.warnings ?? []).some((warning) => {
          const normalized = warning.toLowerCase();
          return normalized.includes('schema') && normalized.includes('rebuild');
        });
        const cycleMismatch = Boolean(packageCycle && indexCycle !== packageCycle);
        const sourceMismatch = Boolean(selectedPackage && status.source !== 'none' && status.source !== selectedPackage.source);
        const packagePathMismatch = Boolean(indexPackagePath && selectedPackagePath && indexPackagePath !== selectedPackagePath);
        const packageFingerprintMismatch = Boolean(packageFingerprint && indexFingerprint !== packageFingerprint);

        if (!missingIndex && !schemaNeedsRebuild && !cycleMismatch && !sourceMismatch && !packagePathMismatch && !packageFingerprintMismatch) {
          console.info('[navdata] auto check skipped', {
            cycle: indexCycle,
            source: status.source,
            packageFingerprint: indexFingerprint,
          });
          return;
        }

        console.info('[navdata] auto rebuild started', {
          missingIndex,
          schemaNeedsRebuild,
          sourceMismatch,
          packagePathMismatch,
          packageFingerprintMismatch,
          indexCycle,
          packageCycle,
          indexFingerprint,
          packageFingerprint,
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
          error: error instanceof Error ? error.message : copy.app.update.checkFailed,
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
    if (!notes) return copy.app.update.noReleaseNotes;
    return notes;
  }, [copy.app.update.noReleaseNotes, updateDialog.payload?.release.notes]);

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
        error: error instanceof Error ? error.message : copy.app.update.installFailed,
      }));
    }
  };

  const handleConfirmClose = async () => {
    allowWindowCloseRef.current = true;
    setCloseConfirmVisible(false);
    try {
      await getCurrentWindow().close();
    } catch {
      window.close();
    }
  };

  const handleWindowCloseRequest = () => {
    if (allowWindowCloseRef.current || !closeGuardActive) return true;
    setCloseConfirmVisible(true);
    return false;
  };

  if (authStatus === 'hydrating') {
    return (
      <div className="flex h-screen flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--text-primary)]">
        <TitleBar />
        <div className="flex flex-1 items-center justify-center">
          <div className="rounded-[10px] border border-white/[0.06] bg-[#151515] px-4 py-3 text-[12px] text-[#9ca3af]">
            {copy.app.hydratingSession}
          </div>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <div className="flex h-screen flex-col overflow-hidden bg-[var(--app-bg)] text-[var(--text-primary)]">
        {isAuthenticated ? <WindowResizeFrame /> : null}
        {isAuthenticated ? (
          <>
            <TitleBar onCloseRequest={handleWindowCloseRequest} />
            <SimulatorMonitorStatus />
            <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--app-bg)]">
              <Sidebar />
              <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--app-bg)]">
                <Routes>
                  <Route path="/" element={<HomeV2Page />} />
                  <Route path="/home-v2" element={<Navigate to="/" replace />} />
                  <Route path="/acars" element={<Navigate to="/" replace />} />
                  <Route path="/companion-demo" element={<FlightCompanionDemoPage />} />
                  <Route path="/profile" element={canViewProfilePage ? <ProfilePage /> : <Navigate to="/" replace />} />
                  <Route path="/pilot-hub" element={<PilotHubPage />} />
                  <Route path="/pireps" element={<PirepsPage />} />
                  <Route path="/settings" element={<SettingsPage />} />
                </Routes>
              </main>
            </div>
          </>
        ) : (
          <LoginPage />
        )}

        {updateDialog.visible && updateDialog.payload ? (
          <div className="fixed inset-0 z-[1500] flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
            <div className="w-[min(92vw,620px)] rounded-[12px] border border-white/[0.08] bg-[#151515] p-4 shadow-[0_20px_50px_rgba(0,0,0,0.45)]">
              <div className="text-[11px] uppercase tracking-[0.18em] text-[#6b7280]">{copy.app.update.eyebrow}</div>
              <div className="mt-2 text-[16px] font-medium text-[#e5e7eb]">
                {format(copy.app.update.title, { version: updateDialog.payload.release.version })}
              </div>
              <div className="mt-1 text-[12px] text-[#9ca3af]">
                {format(copy.app.update.meta, {
                  currentVersion: updateDialog.payload.currentVersion,
                  publishedAt: updateDialog.payload.release.pubDate
                    ? new Date(updateDialog.payload.release.pubDate).toLocaleString(locale)
                    : copy.common.unavailable,
                  source:
                    updateDialog.payload.source === 'tauri'
                      ? copy.app.update.sourceInApp
                      : copy.app.update.sourceExternal,
                })}
              </div>

              <div className="mt-3 rounded-[10px] border border-white/[0.08] bg-[#101114] p-3">
                <div className="text-[10px] uppercase tracking-[0.18em] text-[#7a818e]">{copy.app.update.releaseNotes}</div>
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
                  {format(copy.app.update.debug, { message: updateDialog.payload.debug })}
                </div>
              ) : null}

              {updateDialog.installing ? (
                <div className="mt-3 rounded-[8px] border border-sky-300/20 bg-sky-300/10 px-3 py-2 text-[12px] text-sky-100">
                  {typeof updateDialog.installProgress === 'number'
                    ? format(copy.app.update.downloadingProgress, { progress: updateDialog.installProgress })
                    : copy.app.update.downloading}
                </div>
              ) : null}

              <div className="mt-4 flex items-center justify-end gap-2">
                {!updateDialog.payload.release.mandatory ? (
                  <button
                    onClick={closeUpdateDialog}
                    className="rounded-[8px] border border-white/[0.08] bg-white/[0.02] px-3 py-1.5 text-[12px] text-[#cbd5e1] hover:bg-white/[0.06]"
                  >
                    {copy.app.update.later}
                  </button>
                ) : null}
                <button
                  onClick={() => void handleStartUpdate()}
                  disabled={updateDialog.installing}
                  className="rounded-[8px] border border-sky-300/20 bg-sky-300/10 px-3 py-1.5 text-[12px] text-sky-100 hover:bg-sky-300/20 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {updateDialog.installing ? copy.app.update.updating : copy.app.update.updateNow}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {closeConfirmVisible ? (
          <div className="fixed inset-0 z-[1600] flex items-center justify-center bg-black/60 px-6 backdrop-blur-[2px]">
            <div className="w-[min(92vw,420px)] rounded-[12px] border border-rose-200/14 bg-[#151515] p-4 shadow-[0_22px_60px_rgba(0,0,0,0.5)]">
              <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-rose-100/70">
                {copy.app.closeConfirm.eyebrow}
              </div>
              <div className="mt-2 text-[16px] font-medium text-[#f4f7fb]">{copy.app.closeConfirm.title}</div>
              <p className="mt-2 text-[12px] leading-5 text-[#9ca3af]">
                {copy.app.closeConfirm.body}
              </p>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCloseConfirmVisible(false)}
                  className="rounded-[8px] border border-white/[0.08] bg-white/[0.025] px-3 py-1.5 text-[12px] text-[#cbd5e1] transition-colors hover:bg-white/[0.06]"
                >
                  {copy.app.closeConfirm.keepFlying}
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmClose()}
                  className="rounded-[8px] border border-rose-300/28 bg-rose-300/10 px-3 py-1.5 text-[12px] text-rose-100 transition-colors hover:bg-rose-300/18"
                >
                  {copy.app.closeConfirm.closeClient}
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
