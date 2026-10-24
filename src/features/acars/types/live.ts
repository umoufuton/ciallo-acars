export type LiveAcarsFlight = {
  public_id: string;
  client_flight_id: string;
  callsign: string | null;
  flight_number: string | null;
  departure_icao: string | null;
  arrival_icao: string | null;
  aircraft_type: string | null;
  aircraft_registration: string | null;
  pilot_username?: string | null;
  pilot_display_name?: string | null;
  pilot_avatar_url?: string | null;
  pilot_signature?: string | null;
  pilot_rank?: string | null;
  pilot_career_label?: string | null;
  pilot_reputation_label?: string | null;
  pilot_total_hours?: number | null;
  pilot_total_flights?: number | null;
  pilot_badges?: string[] | null;
  phase: string | null;
  latitude: number;
  longitude: number;
  altitude_ft: number | null;
  ground_speed_kts: number | null;
  indicated_airspeed_kts: number | null;
  heading_deg: number | null;
  vertical_speed_fpm: number | null;
  fuel_on_board_lbs: number | null;
  on_ground: boolean | null;
  sampled_at: string | null;
  last_seen_at: string;
};

export type LiveAcarsTrackPoint = {
  sampled_at: string;
  phase: string | null;
  latitude: number;
  longitude: number;
  altitude_ft: number | null;
  ground_speed_kts: number | null;
  indicated_airspeed_kts: number | null;
  heading_deg: number | null;
  vertical_speed_fpm: number | null;
  fuel_on_board_lbs: number | null;
  on_ground: boolean | null;
};

export type LiveAcarsFlightsResponse = {
  data?: LiveAcarsFlight[] | null;
  count?: number;
  stale_after_seconds?: number;
};

export type LiveAcarsTrackResponse = {
  flight?: LiveAcarsFlight | null;
  data?: LiveAcarsTrackPoint[] | null;
  count?: number;
  next_since?: string | null;
  simplified?: boolean;
};

export type LiveAcarsPositionPayload = {
  client_flight_id: string;
  dispatch_id?: number | null;
  dispatch_scope?: string | null;
  airline_id?: number | null;
  airline_membership_id?: number | null;
  account_aircraft_id?: number | null;
  callsign?: string | null;
  flight_number?: string | null;
  departure_icao?: string | null;
  arrival_icao?: string | null;
  aircraft_type?: string | null;
  aircraft_registration?: string | null;
  sampled_at: string;
  phase?: string | null;
  latitude: number;
  longitude: number;
  altitude_ft?: number | null;
  ground_speed_kts?: number | null;
  indicated_airspeed_kts?: number | null;
  heading_deg?: number | null;
  vertical_speed_fpm?: number | null;
  fuel_on_board_lbs?: number | null;
  on_ground?: boolean | null;
};

export type LiveAcarsPositionResponse = {
  ok?: boolean;
  flight?: {
    public_id?: string;
    client_flight_id?: string;
    last_seen_at?: string;
  } | null;
  track_point_inserted?: boolean;
};

export type LiveAcarsEndResponse = {
  ok?: boolean;
  flight?: {
    public_id?: string;
    client_flight_id?: string;
    ended_at?: string | null;
  } | null;
};
