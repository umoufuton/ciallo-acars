import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AircraftData, ConnectionStatus } from '@/types/aircraft';

let listenersInitialized = false;
let reconnectLoopInitialized = false;
let monitoringEnabled = true;
let intentRevision = 0;
let statusRequest = 0;
let commandQueue: Promise<unknown> = Promise.resolve();
let pendingConnect: { revision: number; promise: Promise<void> } | null = null;
let lastAircraftDataAt = 0;

// Backend commands must retain click order even when a previous invoke is pending.
function enqueueCommand(command: () => Promise<void>): Promise<void> {
  const result = commandQueue.then(command);
  commandQueue = result.catch(() => {});
  return result;
}

const disconnectedState = {
  status: 'disconnected' as const, aircraftData: null, environment: null,
  monitoring: null, coverage: null, scenery: null, error: null,
};

const AIRCRAFT_DATA_UI_STALE_MS = 3000;

export type MonitoringState = { state: 'ready' | 'paused' | 'replay' | 'duplicate' | 'different_instance' }
  | { state: 'missing'; field: string };
interface SimulatorEnvironment { simulator: string; simulator_version: string; aircraft_title: string }
type SceneryStatus = { state: 'unavailable' | 'loading' | 'failed' } | { state: 'ready'; airports: number };
export interface MonitoringCoverage {
  available: number;
  partial: number;
  unavailable: number;
  events: Array<{ event: string; availability: 'available' | 'partial' | 'unavailable'; reason: string }>;
}
interface SimulatorSnapshot {
  scenery?: SceneryStatus | null;
  connected: boolean;
  environment: SimulatorEnvironment | null;
  monitoring: MonitoringState | null;
  coverage: MonitoringCoverage | null;
}

interface SimulatorStore {
  monitoringEnabled: boolean;
  scenery: SceneryStatus | null;
  coverage: MonitoringCoverage | null;
  status: ConnectionStatus;
  aircraftData: AircraftData | null;
  error: string | null;
  environment: SimulatorEnvironment | null;
  monitoring: MonitoringState | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  syncStatus: () => Promise<void>;
  initListeners: () => void;
}

export const useSimulatorStore = create<SimulatorStore>((set) => ({
  monitoringEnabled: true,
  scenery: null,
  status: 'disconnected',
  aircraftData: null,
  error: null,
  environment: null,
  monitoring: null,
  coverage: null,

  connect: async () => {
    if (!monitoringEnabled) {
      monitoringEnabled = true;
      intentRevision++;
      set({ monitoringEnabled: true });
    }
    const revision = intentRevision;
    if (pendingConnect?.revision === revision) return pendingConnect.promise;
    const promise = enqueueCommand(async () => {
      if (!monitoringEnabled || revision !== intentRevision) return;
      try {
        await invoke('connect_simulator');
        if (monitoringEnabled && revision === intentRevision) {
          await useSimulatorStore.getState().syncStatus();
        }
      } catch {
        if (revision === intentRevision) set({ ...disconnectedState,
          status: 'error', error: 'Simulator monitoring could not be started.' });
      }
    });
    pendingConnect = { revision, promise };
    try { await promise; } finally {
      if (pendingConnect?.promise === promise) pendingConnect = null;
    }
  },

  disconnect: async () => {
    monitoringEnabled = false;
    const revision = ++intentRevision;
    lastAircraftDataAt = 0;
    set({ ...disconnectedState, monitoringEnabled: false });
    await enqueueCommand(async () => {
      try { await invoke('disconnect_simulator'); } catch {
        if (revision === intentRevision) {
          set({ error: 'Simulator monitoring could not be stopped.', status: 'error' });
        }
      }
    });
  },

  syncStatus: async () => {
    if (!monitoringEnabled) return;
    const revision = intentRevision;
    const request = ++statusRequest;
    const current = () => monitoringEnabled && revision === intentRevision && request === statusRequest;
    try {
      const snapshot = await invoke<SimulatorSnapshot>('get_simulator_status');
      if (!current()) return;
      const isConnected = snapshot.connected;
      if (!isConnected) {
        lastAircraftDataAt = 0;
      }
      set((state) => ({
        status: isConnected ? 'connected' : 'disconnected',
        aircraftData: isConnected ? state.aircraftData : null,
        environment: snapshot.environment,
        monitoring: snapshot.monitoring,
        coverage: snapshot.coverage,
        scenery: snapshot.scenery ?? null,
        error: null,
      }));
    } catch {
      if (!current()) return;
      lastAircraftDataAt = 0;
      set({ ...disconnectedState, status: 'error', error: 'Simulator monitoring status is unavailable.' });
    }
  },

  initListeners: () => {
    if (listenersInitialized) return;
    listenersInitialized = true;

    listen<AircraftData>('aircraft-data', (event) => {
      if (!monitoringEnabled) return;
      lastAircraftDataAt = Date.now();
      set({ aircraftData: event.payload, status: 'connected', error: null });
    });

    listen<boolean>('simulator-connected', () => {
      if (!monitoringEnabled) return;
      set((state) => ({ status: 'connected', aircraftData: state.aircraftData, error: null }));
    });

    listen<MonitoringState>('simulator-monitor-state', (event) => {
      if (!monitoringEnabled) return;
      set({ monitoring: event.payload });
    });

    listen<string>('simulator-error', () => {
      if (!monitoringEnabled) return;
      lastAircraftDataAt = 0;
      set({ aircraftData: null, error: null, status: 'disconnected' });
    });

    if (!reconnectLoopInitialized) {
      reconnectLoopInitialized = true;
      window.setInterval(async () => {
        if (!monitoringEnabled) return;
        const state = useSimulatorStore.getState();
        await state.syncStatus();
        if (!monitoringEnabled) return;
        const nextState = useSimulatorStore.getState();
        if (nextState.status !== 'connected') {
          await nextState.connect();
          return;
        }

        const now = Date.now();
        const uiDataStale = lastAircraftDataAt > 0 && now - lastAircraftDataAt > AIRCRAFT_DATA_UI_STALE_MS;

        if (uiDataStale && nextState.aircraftData && nextState.monitoring?.state !== 'paused') {
          set({ aircraftData: null });
        }

      }, 2000);
    }
  },
}));
