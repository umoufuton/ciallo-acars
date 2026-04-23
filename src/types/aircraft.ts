export interface AircraftData {
  latitude: number;
  longitude: number;
  altitude: number;
  radio_altitude: number;
  indicated_airspeed: number;
  ground_speed: number;
  heading: number;
  vertical_speed: number;
  timestamp: number;
  on_ground: boolean;
  bank_angle: number;
  pitch_angle: number;
  fuel_on_board: number;
  flaps_index: number;
  engine_count: number;
  engines_running: number;
  engine_n1: [number, number, number, number];
  landing_lights: boolean;
  strobe_lights: boolean;
  gear_down: boolean;
  g_force: number;
  is_slew_active: boolean;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
