import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

// Guard: only register the Tauri event listener once across the app lifetime
let listenersInitialized = false;

export interface FlightData {
  id: string;
  flight_number: string;
  departure_icao: string;
  arrival_icao: string;
  aircraft_icao: string;
  phase: string;
  fuel_used: number;
  distance: number;
  max_altitude: number;
  cruise_altitude: number;
  planned_cruise_altitude: number;
  landing_vs: number | null;
  landing_g: number | null;
  position_reports: PositionReport[];
  events: FlightEvent[];
  environment: {
    aircraft_type: string;
    aircraft_title: string;
    simulator: string;
    simulator_version: string;
    os: string;
    addon_name: string | null;
  };
  scheduled_off: string;
  actual_off: string | null;
  actual_on: string | null;
  actual_in: string | null;
}

export interface PositionReport {
  timestamp: string;
  phase: string;
  latitude: number;
  longitude: number;
  altitude: number;
  indicated_airspeed: number;
  ground_speed: number;
  vertical_speed: number;
  heading: number;
  fuel_on_board: number;
  on_ground: boolean;
}

export interface FlightEvent {
  kind: string;
  description: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

interface FlightStore {
  flightId: string | null;
  flightData: FlightData | null;
  events: FlightEvent[];
  isTracking: boolean;

  startFlight: (params: {
    flightNumber: string;
    departureIcao: string;
    arrivalIcao: string;
    plannedCruiseAltitude: number;
  }) => Promise<void>;

  stopFlight: () => Promise<FlightData | null>;
  refreshStatus: () => Promise<void>;
  initListeners: () => void;
}

export const useFlightStore = create<FlightStore>((set, get) => ({
  flightId: null,
  flightData: null,
  events: [],
  isTracking: false,

  startFlight: async ({ flightNumber, departureIcao, arrivalIcao, plannedCruiseAltitude }) => {
    const id = await invoke<string>('start_flight', {
      flightNumber,
      departureIcao,
      arrivalIcao,
      plannedCruiseAltitude,
    });
    set({ flightId: id, isTracking: true, events: [], flightData: null });
  },

  stopFlight: async () => {
    const data = await invoke<FlightData>('stop_flight');
    set({ flightId: null, isTracking: false, flightData: data });
    return data;
  },

  refreshStatus: async () => {
    const data = await invoke<FlightData | null>('get_flight_status');
    if (data) {
      set({ flightData: data });
    }
  },

  initListeners: () => {
    if (listenersInitialized) return;
    listenersInitialized = true;

    listen<FlightEvent>('flight-event', (event) => {
      set((state) => ({ events: [...state.events, event.payload] }));
      if (event.payload.kind === 'PHASE_CHANGE') {
        get().refreshStatus();
      }
    });
  },
}));
