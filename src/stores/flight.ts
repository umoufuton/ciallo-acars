import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getVersion as getClientVersion } from '@tauri-apps/api/app';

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
  radio_altitude?: number;
  indicated_airspeed: number;
  mach?: number;
  ground_speed: number;
  vertical_speed: number;
  heading: number;
  bank_angle?: number;
  pitch_angle?: number;
  fuel_on_board: number;
  on_ground: boolean;
  g_force?: number;
  flaps_index?: number;
  gear_down?: boolean;
  sim_rate?: number;
  on_any_runway?: boolean;
  surface_type?: number;
  surface_info_valid?: boolean;
  stall_warning?: boolean;
  overspeed_warning?: boolean;
}

export interface FlightEvent {
  kind: string;
  description: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

function safeString(value: string | null | undefined) {
  if (!value || value.trim().length === 0) return 'Unknown';
  return value;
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
  updatePlannedCruiseAltitude: (plannedCruiseAltitude: number) => Promise<FlightData | null>;
  clearSession: () => void;
  refreshStatus: () => Promise<void>;
  initListeners: () => void;
}

export const useFlightStore = create<FlightStore>((set, get) => ({
  flightId: null,
  flightData: null,
  events: [],
  isTracking: false,

  startFlight: async ({ flightNumber, departureIcao, arrivalIcao, plannedCruiseAltitude }) => {
    // Defensive cleanup: if frontend session was cleared but backend tracker remained,
    // stop the stale backend flight before starting a new one.
    if (!get().isTracking) {
      try {
        await invoke<FlightData>('stop_flight');
      } catch {
        // ignore when there is no in-progress backend flight
      }
    }

    const id = await invoke<string>('start_flight', {
      flightNumber,
      departureIcao,
      arrivalIcao,
      plannedCruiseAltitude,
    });

    let clientVersion = 'Unknown';
    try {
      clientVersion = await getClientVersion();
    } catch {
      clientVersion = 'Unknown';
    }

    const data = await invoke<FlightData | null>('get_flight_status');
    const metadataEvent: FlightEvent = {
      kind: 'METADATA',
      timestamp: new Date().toISOString(),
      description: [
        `Client ${safeString(clientVersion)}`,
        `Simulator ${safeString(data?.environment?.simulator)} ${safeString(data?.environment?.simulator_version)}`,
        `OS ${safeString(data?.environment?.os)}`,
        `FSUIPC ${safeString(data?.environment?.addon_name)}`,
        `Aircraft ${safeString(data?.environment?.aircraft_type || data?.environment?.aircraft_title)}`,
      ].join(' | '),
      payload: {
        client_version: clientVersion,
        simulator: data?.environment?.simulator ?? null,
        simulator_version: data?.environment?.simulator_version ?? null,
        os: data?.environment?.os ?? null,
        fsuipc_version: data?.environment?.addon_name ?? null,
        aircraft: data?.environment?.aircraft_type ?? data?.environment?.aircraft_title ?? null,
      },
    };

    set({
      flightId: id,
      isTracking: true,
      events: [metadataEvent],
      flightData: data,
    });
  },

  stopFlight: async () => {
    const data = await invoke<FlightData>('stop_flight');
    set({ flightId: null, isTracking: false, flightData: data });
    return data;
  },

  updatePlannedCruiseAltitude: async (plannedCruiseAltitude) => {
    const data = await invoke<FlightData>('update_planned_cruise_altitude', {
      plannedCruiseAltitude,
    });
    set({ flightData: data });
    return data;
  },

  clearSession: () => {
    set({
      flightId: null,
      flightData: null,
      events: [],
      isTracking: false,
    });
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
      set((state) => {
        if (!state.isTracking) return state;
        return { events: [...state.events, event.payload] };
      });
      if (event.payload.kind === 'PHASE_CHANGE' && get().isTracking) {
        get().refreshStatus();
      }
    });
  },
}));
