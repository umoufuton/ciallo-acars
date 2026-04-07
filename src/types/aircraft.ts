export interface AircraftData {
  latitude: number;
  longitude: number;
  altitude: number;
  indicated_airspeed: number;
  ground_speed: number;
  heading: number;
  vertical_speed: number;
  timestamp: number;
  on_ground: boolean;
  bank_angle: number;
  pitch_angle: number;
  fuel_on_board: number;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
