import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AircraftData, ConnectionStatus } from '@/types/aircraft';

let listenersInitialized = false;
let reconnectLoopInitialized = false;
let connectInFlight = false;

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
      set({ status: isConnected ? 'connected' : 'disconnected', error: null });
    } catch {
      set({ status: 'disconnected', error: null });
    } finally {
      connectInFlight = false;
    }
  },

  disconnect: async () => {
    try {
      await invoke('disconnect_simconnect');
      set({ status: 'disconnected', aircraftData: null, error: null });
    } catch {
      set({ status: 'disconnected', error: null });
    }
  },

  syncStatus: async () => {
    try {
      const isConnected = await invoke<boolean>('get_connection_status');
      set((state) => ({
        status: isConnected ? 'connected' : 'disconnected',
        aircraftData: isConnected ? state.aircraftData : null,
        error: null,
      }));
    } catch {
      set({ status: 'disconnected', aircraftData: null, error: null });
    }
  },

  initListeners: () => {
    if (listenersInitialized) return;
    listenersInitialized = true;

    listen<AircraftData>('aircraft-data', (event) => {
      set({ aircraftData: event.payload, status: 'connected', error: null });
    });

    listen<boolean>('simconnect-connected', () => {
      connectInFlight = false;
      set((state) => ({ status: 'connected', aircraftData: state.aircraftData, error: null }));
    });

    listen<string>('simconnect-error', () => {
      connectInFlight = false;
      set({ aircraftData: null, error: null, status: 'disconnected' });
    });

    if (!reconnectLoopInitialized) {
      reconnectLoopInitialized = true;
      window.setInterval(async () => {
        const state = useSimConnectStore.getState();
        await state.syncStatus();
        if (useSimConnectStore.getState().status !== 'connected') {
          await useSimConnectStore.getState().connect();
        }
      }, 2000);
    }
  },
}));
