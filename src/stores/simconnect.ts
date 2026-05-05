import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AircraftData, ConnectionStatus } from '@/types/aircraft';

let listenersInitialized = false;
let reconnectLoopInitialized = false;
let connectInFlight = false;
let connectedSince = 0;
let lastAircraftDataAt = 0;
let lastSilentReconnectAt = 0;

const AIRCRAFT_DATA_GRACE_MS = 6000;
const AIRCRAFT_DATA_UI_STALE_MS = 3000;
const AIRCRAFT_DATA_STALE_MS = 5000;
const SILENT_RECONNECT_COOLDOWN_MS = 12000;

interface SimConnectStore {
  status: ConnectionStatus;
  aircraftData: AircraftData | null;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  syncStatus: () => Promise<void>;
  initListeners: () => void;
}

export const useSimConnectStore = create<SimConnectStore>((set) => ({
  status: 'disconnected',
  aircraftData: null,
  error: null,

  connect: async () => {
    if (connectInFlight) return;
    connectInFlight = true;
    try {
      await invoke('connect_simconnect');
      const isConnected = await invoke<boolean>('get_connection_status');
      if (isConnected && connectedSince === 0) connectedSince = Date.now();
      if (!isConnected) connectedSince = 0;
      set({ status: isConnected ? 'connected' : 'disconnected', error: null });
    } catch {
      connectedSince = 0;
      set({ status: 'disconnected', error: null });
    } finally {
      connectInFlight = false;
    }
  },

  disconnect: async () => {
    try {
      await invoke('disconnect_simconnect');
      connectedSince = 0;
      lastAircraftDataAt = 0;
      set({ status: 'disconnected', aircraftData: null, error: null });
    } catch {
      connectedSince = 0;
      lastAircraftDataAt = 0;
      set({ status: 'disconnected', aircraftData: null, error: null });
    }
  },

  syncStatus: async () => {
    try {
      const isConnected = await invoke<boolean>('get_connection_status');
      if (isConnected && connectedSince === 0) connectedSince = Date.now();
      if (!isConnected) {
        connectedSince = 0;
        lastAircraftDataAt = 0;
      }
      set((state) => ({
        status: isConnected ? 'connected' : 'disconnected',
        aircraftData: isConnected ? state.aircraftData : null,
        error: null,
      }));
    } catch {
      connectedSince = 0;
      lastAircraftDataAt = 0;
      set({ status: 'disconnected', aircraftData: null, error: null });
    }
  },

  initListeners: () => {
    if (listenersInitialized) return;
    listenersInitialized = true;

    listen<AircraftData>('aircraft-data', (event) => {
      lastAircraftDataAt = Date.now();
      if (connectedSince === 0) connectedSince = lastAircraftDataAt;
      set({ aircraftData: event.payload, status: 'connected', error: null });
    });

    listen<boolean>('simconnect-connected', () => {
      connectInFlight = false;
      connectedSince = Date.now();
      set((state) => ({ status: 'connected', aircraftData: state.aircraftData, error: null }));
    });

    listen<string>('simconnect-error', () => {
      connectInFlight = false;
      connectedSince = 0;
      lastAircraftDataAt = 0;
      set({ aircraftData: null, error: null, status: 'disconnected' });
    });

    if (!reconnectLoopInitialized) {
      reconnectLoopInitialized = true;
      window.setInterval(async () => {
        const state = useSimConnectStore.getState();
        await state.syncStatus();
        const nextState = useSimConnectStore.getState();
        if (nextState.status !== 'connected') {
          await nextState.connect();
          return;
        }

        const now = Date.now();
        const connectedLongEnough = connectedSince > 0 && now - connectedSince > AIRCRAFT_DATA_GRACE_MS;
        const hasNeverReceivedData = !nextState.aircraftData && lastAircraftDataAt === 0;
        const uiDataStale = lastAircraftDataAt > 0 && now - lastAircraftDataAt > AIRCRAFT_DATA_UI_STALE_MS;
        const dataStale = lastAircraftDataAt > 0 && now - lastAircraftDataAt > AIRCRAFT_DATA_STALE_MS;
        const canRetry = now - lastSilentReconnectAt > SILENT_RECONNECT_COOLDOWN_MS;

        if (uiDataStale && nextState.aircraftData) {
          set({ aircraftData: null });
        }

        if (connectedLongEnough && canRetry && (hasNeverReceivedData || dataStale)) {
          lastSilentReconnectAt = now;
          try {
            await invoke('disconnect_simconnect');
          } catch {
            // The retry is intentionally silent; the next connect attempt will refresh state.
          }
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          connectedSince = 0;
          lastAircraftDataAt = 0;
          set({ status: 'disconnected', aircraftData: null, error: null });
          await useSimConnectStore.getState().connect();
        }
      }, 2000);
    }
  },
}));
