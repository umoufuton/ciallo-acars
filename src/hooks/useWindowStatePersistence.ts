import { useEffect } from 'react';
import { PhysicalPosition, PhysicalSize } from '@tauri-apps/api/dpi';
import { getCurrentWindow } from '@tauri-apps/api/window';

const WINDOW_STATE_STORAGE_KEY = 'ciallo:window-state:v1';
const SAVE_DEBOUNCE_MS = 180;

type PersistedWindowState = {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  updatedAt: number;
};

function isTauriRuntime() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function finiteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeWindowState(value: unknown): PersistedWindowState | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const x = finiteNumber(record.x);
  const y = finiteNumber(record.y);
  const width = finiteNumber(record.width);
  const height = finiteNumber(record.height);
  const updatedAt = finiteNumber(record.updatedAt) ?? Date.now();

  if (x == null || y == null || width == null || height == null) return null;
  if (width < 320 || height < 240) return null;

  return {
    x,
    y,
    width,
    height,
    maximized: record.maximized === true,
    updatedAt,
  };
}

function readWindowState() {
  try {
    return normalizeWindowState(JSON.parse(window.localStorage.getItem(WINDOW_STATE_STORAGE_KEY) ?? 'null'));
  } catch {
    return null;
  }
}

function writeWindowState(state: PersistedWindowState) {
  try {
    window.localStorage.setItem(WINDOW_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable in some preview contexts.
  }
}

export function useWindowStatePersistence(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return undefined;
    if (!isTauriRuntime()) return undefined;

    const appWindow = getCurrentWindow();
    let cancelled = false;
    let saveTimer: number | null = null;
    const unlistenFns: Array<() => void> = [];

    const persistWindowState = async () => {
      try {
        const maximized = await appWindow.isMaximized();
        const previous = readWindowState();

        if (maximized && previous) {
          writeWindowState({
            ...previous,
            maximized: true,
            updatedAt: Date.now(),
          });
          return;
        }

        const [position, size] = await Promise.all([
          appWindow.outerPosition(),
          appWindow.outerSize(),
        ]);

        writeWindowState({
          x: position.x,
          y: position.y,
          width: size.width,
          height: size.height,
          maximized,
          updatedAt: Date.now(),
        });
      } catch {
        // Window state persistence is a convenience; never block the app on it.
      }
    };

    const scheduleSave = () => {
      if (saveTimer != null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveTimer = null;
        void persistWindowState();
      }, SAVE_DEBOUNCE_MS);
    };

    const restoreWindowState = async () => {
      const state = readWindowState();
      if (!state) return;

      try {
        await appWindow.setSize(new PhysicalSize(state.width, state.height));
        await appWindow.setPosition(new PhysicalPosition(state.x, state.y));
        if (state.maximized) {
          await appWindow.maximize();
        }
      } catch {
        // Ignore stale monitor/position data and keep the configured default.
      }
    };

    const run = async () => {
      await restoreWindowState();
      if (cancelled) return;

      const [unlistenResize, unlistenMove] = await Promise.all([
        appWindow.onResized(scheduleSave),
        appWindow.onMoved(scheduleSave),
      ]);

      if (cancelled) {
        unlistenResize();
        unlistenMove();
        return;
      }

      unlistenFns.push(unlistenResize, unlistenMove);
      scheduleSave();
    };

    void run();

    return () => {
      cancelled = true;
      if (saveTimer != null) window.clearTimeout(saveTimer);
      for (const unlisten of unlistenFns) unlisten();
    };
  }, [enabled]);
}
