export type AirportMapApiRecord = {
  icao?: string | null;
  iata?: string | null;
  icao_code?: string | null;
  iata_code?: string | null;
  name?: string | null;
  lat?: number | string | null;
  lon?: number | string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  base?: boolean | null;
  is_base?: boolean | null;
  category?: string | null;
  updated_at?: string | null;
};

export type AirportMapApiResponse = {
  data?: AirportMapApiRecord[] | null;
  count?: number;
  version?: string | null;
  updatedAt?: string | null;
  truncated?: boolean;
};

export type AirportMapPoint = {
  icao: string;
  iata: string | null;
  name: string | null;
  latitude: number;
  longitude: number;
  displayLongitude?: number;
  isBase: boolean;
  category: string | null;
  updatedAt: string | null;
};

export type RainViewerFrame = {
  time?: number;
  path?: string;
};

export type RainViewerPayload = {
  host?: string;
  radar?: {
    past?: RainViewerFrame[];
    nowcast?: RainViewerFrame[];
  };
};
