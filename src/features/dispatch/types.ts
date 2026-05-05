export type DispatchCurrentApi = {
  current_airport_icao?: string | null;
  dispatch?: DispatchApiRecord | null;
  data?: {
    current_airport_icao?: string | null;
    dispatch?: DispatchApiRecord | null;
  } | null;
};

export type DispatchDeleteApi = {
  ok?: boolean;
  current_airport_icao?: string | null;
  data?: {
    current_airport_icao?: string | null;
  } | null;
};

export type DispatchApiRecord = {
  id: number;
  status?: string | null;
  dispatch_scope?: string | null;
  airline_id?: number | string | null;
  airline_membership_id?: number | string | null;
  departure_icao?: string | null;
  arrival_icao?: string | null;
  flight_number?: string | null;
  callsign?: string | null;
  operator_code?: string | null;
  route_id?: number | string | null;
  fleet_id?: number | string | null;
  aircraft_id?: number | string | null;
  account_aircraft_id?: number | string | null;
  aircraft_type?: string | null;
  registration?: string | null;
  dispatch_payload?: unknown;
  created_at?: string | null;
  updated_at?: string | null;
};

export type AirportSearchApiRecord = {
  id?: number | string | null;
  icao_code?: string | null;
  iata_code?: string | null;
  name?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  category?: string | null;
  is_base?: boolean | null;
  country_iso2?: string | null;
  country_name?: string | null;
};

export type AirportSearchApiResponse = {
  data?: AirportSearchApiRecord[] | null;
  count?: number | null;
};

export type RouteApiRecord = {
  id?: string | number | null;
  source_route_id?: string | number | null;
  departure_airport_code?: string | null;
  arrival_airport_code?: string | null;
  callsign?: string | null;
  flight_number?: string | null;
  operator_code?: string | null;
  altitude?: string | number | null;
  cost_index?: number | string | null;
  departure_time?: string | null;
  arrival_time?: string | null;
  flight_length?: string | null;
  flight_distance_nm?: number | null;
  routing?: string | null;
  route?: string | null;
  flight_route?: string | null;
  route_text?: string | null;
  fleet_source_ids?: Array<number | string> | null;
  available_fleet_ids?: Array<number | string> | null;
  fleet_ids?: Array<number | string> | null;
};

export type RoutesApiResponse = {
  data?: RouteApiRecord[] | null;
};

export type AccountAircraftApiRecord = {
  id?: number | string | null;
  registration?: string | null;
  aircraft_type_icao?: string | null;
  nickname?: string | null;
  source_type?: string | null;
  source_aircraft_id?: number | string | null;
  source_aircraft_external_id?: number | string | null;
  source_aircraft_registration?: string | null;
  is_active?: boolean | null;
};

export type AccountAircraftApiResponse = {
  data?: AccountAircraftApiRecord[] | AccountAircraftApiRecord | null;
  count?: number | null;
  ok?: boolean;
};

export type AirlineAircraftApiRecord = {
  id?: number | string | null;
  source_aircraft_id?: number | string | null;
  name?: string | null;
  registration?: string | null;
  selcal?: string | null;
  passengers?: number | null;
  fleet_id?: number | string | null;
  source_fleet_id?: number | string | null;
  fleet_source_fleet_id?: number | string | null;
  fleet_name?: string | null;
  fleet_type_code?: string | null;
};

export type AirlineAircraftApiResponse = {
  data?: AirlineAircraftApiRecord[] | null;
  count?: number | null;
};

export type RouteFleetTypeApiRecord = {
  type_code?: string | null;
  display_name?: string | null;
  source_fleet_ids?: Array<number | string> | null;
};

export type RouteFleetTypesApiResponse = {
  data?: RouteFleetTypeApiRecord[] | null;
  count?: number | null;
};

export type AccountAircraftImportBody =
  | {
      source_aircraft_id: number;
      source_airline_id: number;
    }
  | {
      aircraft_id: number;
      source_airline_id: number;
    };
