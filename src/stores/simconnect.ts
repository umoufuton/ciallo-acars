import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AircraftData, ConnectionStatus } from '@/types/aircraft';

let listenersInitialized = false;

interface SimConnectStore {
  status: ConnectionStatus;
  aircraftData: AircraftData | null;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  initListeners: () => void;
}

export const useSimConnectStore = create<SimConnectStore>((set) => ({
  status: 'disconnected',
  aircraftData: null,
  error: null,

  connect: async () => {
    set({ status: 'connecting', error: null });
    try {
      await invoke('connect_simconnect');
      set({ status: 'connected' });
    } catch (error) {
      const errMsg = String(error);
      set({ status: 'error', error: errMsg });
      throw new Error(errMsg);
    }
  },

  disconnect: async () => {
    try {
      await invoke('disconnect_simconnect');
      set({ status: 'disconnected', aircraftData: null });
    } catch (error) {
      set({ error: String(error) });
    }
  },

  initListeners: () => {
    if (listenersInitialized) return;
    listenersInitialized = true;

    listen<AircraftData>('aircraft-data', (event) => {
      set({ aircraftData: event.payload });
    });

    listen<string>('simconnect-error', (event) => {
      set({ error: event.payload, status: 'error' });
    });
  },
}));
