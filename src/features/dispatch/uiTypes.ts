import type { RouteApiRecord } from '@/features/dispatch/types';

export type SelectedAirport = {
  icao: string;
  iata: string | null;
  name: string;
  latitude: number | null;
  longitude: number | null;
  category: string | null;
  countryName: string | null;
  isBase: boolean;
};

export type RouteAvailability = {
  status: 'idle' | 'checking' | 'available' | 'empty' | 'error';
  departureIcao: string | null;
  arrivalIcao: string | null;
  routeCount: number;
  routes: RouteApiRecord[];
};

export type DepartureRouteNetwork = {
  status: 'idle' | 'checking' | 'available' | 'empty' | 'error';
  departureIcao: string | null;
  routeCount: number;
  routes: RouteApiRecord[];
};
