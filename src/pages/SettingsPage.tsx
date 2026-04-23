import { useEffect, useMemo, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import {
  checkClientUpdate,
  startClientUpdateDownload,
  type ClientUpdateCheckResponse,
} from '@/lib/client-updater';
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

export function SettingsPage() {
  const logout = useAuthStore((state) => state.logout);
  const timeDisplayMode = usePreferencesStore((state) => state.timeDisplayMode);
  const setTimeDisplayMode = usePreferencesStore((state) => state.setTimeDisplayMode);
  const [updateState, setUpdateState] = useState<UpdateCheckState>({
    checking: false,
    installing: false,
    progress: null,
    error: null,
    appVersion: '--',
    result: null,
  });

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
