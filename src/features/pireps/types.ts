export type PirepsListApiResponse = {
  data?: unknown[] | null;
} & Record<string, unknown>;

export type PilotHubFlightsApiResponse = {
  data?: unknown[] | null;
  count?: number | null;
  total?: number | string | null;
  limit?: number | null;
  offset?: number | null;
};

export type PilotHubPassportSummary = {
  visitedCountries?: number | string | null;
  visitedRegions?: number | string | null;
  visitedAirports?: number | string | null;
  totalCountries?: number | string | null;
  totalRegions?: number | string | null;
  totalAirports?: number | string | null;
  availableCountries?: number | string | null;
  availableAirports?: number | string | null;
  firstDepartureAirport?: string | null;
  firstArrivalAirport?: string | null;
  latestVisitedAirport?: string | null;
};

export type PilotHubPassportCountry = {
  code?: string | null;
  name?: string | null;
  airportCount?: number | string | null;
  flightCount?: number | string | null;
  firstVisitedAt?: string | null;
  latestVisitedAt?: string | null;
  geometry?: Record<string, unknown> | null;
  geojson?: Record<string, unknown> | null;
  feature?: Record<string, unknown> | null;
  boundary?: Record<string, unknown> | null;
};

export type PilotHubPassportAirport = {
  icao?: string | null;
  iata?: string | null;
  name?: string | null;
  countryCode?: string | null;
  countryName?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  visitCount?: number | string | null;
  departureCount?: number | string | null;
  arrivalCount?: number | string | null;
  firstVisitedAt?: string | null;
  latestVisitedAt?: string | null;
  averageLandingRateFpm?: number | string | null;
  isFirstDeparture?: boolean | null;
  isFirstArrival?: boolean | null;
  isBase?: boolean | null;
};

export type PilotHubPassportPayload = {
  summary?: PilotHubPassportSummary | null;
  countries?: PilotHubPassportCountry[] | null;
  airports?: PilotHubPassportAirport[] | null;
};

export type PilotHubPassportApiResponse = {
  data?: PilotHubPassportPayload | null;
};

export type PirepUploadResponse = {
  ok?: boolean;
  pirep?: { id?: string | number };
  current_airport_icao?: string | null;
  progression?: unknown | null;
  track_archive?: {
    archived?: number | null;
    source?: string | null;
  } | null;
  warning?: string | null;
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
  progression?: unknown | null;
};

export type ProgressionBackfillStatus = {
  accountId?: number | null;
  pilotId?: number | null;
  acceptedPireps?: number | null;
  awardedPireps?: number | null;
  missingAwards?: number | null;
  outdatedAwards?: number | null;
  hasProgression?: boolean | null;
  needsBackfill?: boolean | null;
  running?: boolean | null;
  lastCalculatedAt?: string | null;
};

export type ProgressionBackfillStatusApiResponse = {
  data?: ProgressionBackfillStatus | null;
};

export type ProgressionBackfillTriggerPayload = {
  started?: boolean | null;
  reason?: string | null;
  status?: ProgressionBackfillStatus | null;
};

export type ProgressionBackfillTriggerApiResponse = {
  data?: ProgressionBackfillTriggerPayload | null;
};
