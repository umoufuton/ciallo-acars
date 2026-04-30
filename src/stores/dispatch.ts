import { create } from 'zustand';

export type NetworkMode = 'VATSIM' | 'Offline';

export interface DispatchFlightOption {
  id: string;
  flightNumber: string;
  operator: string;
  callsign: string;
  fleetSourceIds: number[];
  aircraftTypes: string[];
}

export interface DispatchAircraftOption {
  type: string;
  registrations: string[];
}

export interface DispatchBaseInfo {
  departureIcao: string;
  arrivalIcao: string;
  operators: string[];
  estimatedTime: string;
  distanceNm: number;
  aircraftTypes: string[];
  flightOptions: DispatchFlightOption[];
}

export interface DispatchedFlight {
  id: string;
  dispatchId?: number;
  localOnly?: boolean;
  localDepartureAirport?: {
    icao: string;
    iata: string | null;
    name: string;
    latitude: number | null;
    longitude: number | null;
    category: string | null;
    countryName: string | null;
    isBase: boolean;
  };
  localArrivalAirport?: {
    icao: string;
    iata: string | null;
    name: string;
    latitude: number | null;
    longitude: number | null;
    category: string | null;
    countryName: string | null;
    isBase: boolean;
  };
  localPlannedDepartureTime?: string;
  localPlannedArrivalTime?: string;
  localZfwKg?: number;
  localFuelKg?: number;
  localTakeoffWeightKg?: number;
  accountAircraftId?: number;
  createdAt: string;
  departureIcao: string;
  arrivalIcao: string;
  departureRunway?: string;
  arrivalRunway?: string;
  operators: string[];
  estimatedTime: string;
  distanceNm: number;
  aircraftTypes: string[];
  selectedFlight: DispatchFlightOption;
  selectedAircraftType: string;
  selectedRegistration: string;
  costIndex: number;
  flightLevel: string;
  route: string;
  passengerCount: number;
  bagPassengerCount: number;
  payloadKg: number;
  network: NetworkMode;
}

interface DispatchStore {
  dispatchedFlight: DispatchedFlight | null;
  acarsActivated: boolean;
  currentAirportIcao: string | null;
  setDispatch: (flight: DispatchedFlight) => void;
  clearDispatch: () => void;
  setCurrentAirportIcao: (icao: string | null) => void;
  activateAcars: () => void;
  resetAcars: () => void;
}

export const useDispatchStore = create<DispatchStore>((set) => ({
  dispatchedFlight: null,
  acarsActivated: false,
  currentAirportIcao: null,

  setDispatch: (flight) => set({ dispatchedFlight: flight, acarsActivated: false }),
  clearDispatch: () => set({ dispatchedFlight: null, acarsActivated: false }),
  setCurrentAirportIcao: (icao) =>
    set({
      currentAirportIcao: icao?.trim().toUpperCase() || null,
    }),
  activateAcars: () => set({ acarsActivated: true }),
  resetAcars: () => set({ acarsActivated: false }),
}));
