export type PirepsListApiResponse = {
  data?: unknown[] | null;
} & Record<string, unknown>;

export type PirepUploadResponse = {
  ok?: boolean;
  pirep?: { id?: string | number };
  current_airport_icao?: string | null;
};
