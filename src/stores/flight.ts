import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getVersion as getClientVersion } from '@tauri-apps/api/app';

// Guard: only register the Tauri event listener once across the app lifetime
let listenersInitialized = false;

export interface FlightData {
  monitoring_evidence?: {
    source: string;
    first_observed_at: string;
    last_observed_at: string;
    observed_frames: number;
    usable_frames: number;
    suspended_frames: number;
    discontinuities: number;
    connection_interruptions?: number;
    complete_event_coverage: boolean;
    partial_events: string[];
    unavailable_events: string[];
  };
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
  flaps_index?: number | null;
  gear_down?: boolean;
  sim_rate?: number;
  on_any_runway?: boolean;
  surface_type?: number | null;
  surface_info_valid?: boolean;
  stall_warning?: boolean | null;
  overspeed_warning?: boolean | null;
}

export interface FlightEvent {
  id?: string;
  kind: string;
  description: string;
  timestamp: string;
  payload: Record<string, unknown>;
  status?: 'ACTIVE' | 'RETRACTING' | 'RETRACTED';
  retraction?: {
    reason: string;
    retracted_at: string;
  } | null;
}

interface FlightEventUpdate {
  event_id: string;
  status: 'ACTIVE' | 'RETRACTED';
  retraction?: FlightEvent['retraction'];
  event?: FlightEvent | null;
}

function safeString(value: string | null | undefined) {
  if (!value || value.trim().length === 0) return 'Unknown';
  return value;
}

function cleanString(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function formatSimulatorMetadata(simulator: string | null | undefined, simulatorVersion: string | null | undefined) {
  const simulatorName = safeString(simulator);
  const version = cleanString(simulatorVersion);
  return version ? `${simulatorName} ${version}` : simulatorName;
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
    const environment = data?.environment;
    const addonName = cleanString(environment?.addon_name);
    const aircraft = cleanString(environment?.aircraft_type) ?? cleanString(environment?.aircraft_title);
    const metadataEvent: FlightEvent = {
      kind: 'METADATA',
      timestamp: new Date().toISOString(),
      description: [
        `Client ${safeString(clientVersion)}`,
        `Simulator ${formatSimulatorMetadata(environment?.simulator, environment?.simulator_version)}`,
        `OS ${safeString(environment?.os)}`,
        addonName ? `Addon ${addonName}` : null,
        `Aircraft ${safeString(aircraft)}`,
      ]
        .filter(Boolean)
        .join(' | '),
      payload: {
        client_version: clientVersion,
        simulator: cleanString(environment?.simulator),
        simulator_version: cleanString(environment?.simulator_version),
        os: cleanString(environment?.os),
        addon_name: addonName,
        fsuipc_version: null,
        aircraft,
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

    listen<FlightEventUpdate>('flight-event-update', (event) => {
      const eventId = event.payload.event_id;
      const target = get().events.find((item) => item.id === eventId);
      if (!target) return;

      if (event.payload.event) {
        set((state) => ({
          events: state.events.map((item) => (item.id === eventId ? event.payload.event! : item)),
        }));
        return;
      }

      if (event.payload.status !== 'RETRACTED') return;

      set((state) => ({
        events: state.events.map((item) =>
          item.id === eventId
            ? { ...item, status: 'RETRACTING', retraction: event.payload.retraction ?? null }
            : item
        ),
      }));

      const animationMs = Math.min(2_400, Math.max(450, target.description.length * 16 + 250));
      window.setTimeout(() => {
        set((state) => ({ events: state.events.filter((item) => item.id !== eventId) }));
      }, animationMs);
    });
  },
}));
