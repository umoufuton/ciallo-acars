export type PirepsListApiResponse = {
  data?: unknown[] | null;
} & Record<string, unknown>;

export type PirepUploadResponse = {
  ok?: boolean;
  pirep?: { id?: string | number };
  current_airport_icao?: string | null;
};

export type PirepStatsPayload = {
  total_flights: number;
  accepted_flights: number;
  rejected_flights: number;
  total_flight_seconds: number;
  total_block_seconds: number;
  total_credited_seconds: number;
  total_distance_nm: number;
  total_fuel_used: number;
  average_landing_rate: number | null;
  average_landing_g: number | null;
  average_distance_nm: number | null;
  average_flight_seconds: number | null;
  total_points: number;
  total_bonus_points: number;
  last_flight_time: string | null;
};

export type PirepStatsApiResponse = {
  pilotId?: number;
  days?: number | null;
  stats?: PirepStatsPayload | null;
};
