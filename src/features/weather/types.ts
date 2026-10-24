export type AirportMetarStatus = {
  loading: boolean;
  raw: string | null;
  summary: string | null;
  error: string | null;
  updatedAt: number | null;
};
