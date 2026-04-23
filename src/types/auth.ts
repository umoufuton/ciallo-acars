export type PublicPilot = {
  id: number;
  source_pilot_id: number;
  source_name: string;
  callsign?: string | null;
  airline_id: number;
  user_id: number | null;
  username: string;
  name: string;
  rank_id: number | null;
  hub_id: number | null;
  location_id: number | null;
  location_icao?: string | null;
  current_airport_icao?: string | null;
  location_airport_icao?: string | null;
  airline_ban: boolean;
  platform_ban: boolean;
  email?: string | null;
  email_verified_at?: string | null;
  created_at: string | null;
  updated_at: string | null;
  last_login_at: string | null;
};

export type PrecheckResponse = {
  exists: boolean;
  hasPassword: boolean;
  hasVerifiedEmail?: boolean;
  source?: string;
  pilot?: PublicPilot;
};

export type LoginResponse = {
  token: string;
  expiresInSeconds: number;
  pilot: PublicPilot;
};

export type RegisterResponse = LoginResponse;

export type ExternalVerifyResponse = {
  bootstrapToken: string;
  expiresInSeconds: number;
};

export type ExternalOauthStartResponse = {
  state: string;
  authorizeUrl: string;
  expiresInSeconds: number;
};

export type ExternalOauthPollResponse =
  | { status: 'pending' }
  | { status: 'failed'; error?: string }
  | { status: 'expired'; error?: string }
  | { status: 'verified'; bootstrapToken: string; expiresInSeconds?: number };

export type AuthMeResponse = {
  pilot: PublicPilot;
};

export type SendEmailVerificationCodeResponse = {
  sent: boolean;
  delivered: boolean;
  provider: string;
  expiresInSeconds: number;
};

export type VerifyEmailCodeResponse = {
  verified: boolean;
  pilot: PublicPilot;
};
