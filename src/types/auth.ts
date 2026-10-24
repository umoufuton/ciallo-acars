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

export type AccountContext = {
  id: number;
  username: string;
  email: string | null;
  email_verified_at: string | null;
  display_name: string | null;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
};

export type AirlineContext = {
  id: number;
  code: string;
  name: string;
  api_base_url: string | null;
  jwks_url: string | null;
  status: string;
  capabilities: unknown;
  created_at: string;
  updated_at: string;
};

export type AirlineMembershipContext = {
  id: number;
  account_id: number;
  airline_id: number;
  legacy_pilot_id: number | null;
  airline_pilot_id: string | null;
  callsign: string | null;
  rank_id: number | null;
  honorary_rank_id: number | null;
  prefer_honorary_rank: boolean;
  hub_id: number | null;
  location_id: number | null;
  current_airport_icao: string | null;
  status: string;
  profile_payload: unknown | null;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
  airline: AirlineContext | null;
};

export type AuthProgressionSummary = {
  prestige?: {
    tier?: string | null;
    subtier?: string | null;
    label?: string | null;
    xp?: number | string | null;
    next?: {
      tier?: string | null;
      subtier?: string | null;
      label?: string | null;
      xp?: number | string | null;
      remainingXp?: number | string | null;
      remainingBlockSeconds?: number | string | null;
    } | null;
  } | null;
  professionalReputation?: {
    rank?: string | null;
    label?: string | null;
  } | null;
  lifetime?: {
    blockSeconds?: number | string | null;
  } | null;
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
  accessToken?: string;
  refreshToken?: string | null;
  expiresInSeconds: number;
  pilot: PublicPilot;
  account?: AccountContext;
  memberships?: AirlineMembershipContext[];
  progression?: AuthProgressionSummary | null;
};

export type RegisterResponse = LoginResponse;

export type RefreshTokenResponse = {
  token?: string;
  accessToken?: string;
  refreshToken?: string | null;
  expiresInSeconds?: number | null;
};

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

export type ExternalAirlineImportStartResponse = ExternalOauthStartResponse & {
  airlineCode: string;
};

export type ExternalPirepSyncState = {
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
  initialBackfillDone: boolean;
  processedCount: number;
  importedCount: number;
  updatedCount: number;
  retryCount: number;
  queuedAt: string;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastError: string | null;
};

export type ExternalAirlineImportPollResponse =
  | { status: 'pending' }
  | { status: 'failed'; error?: string }
  | { status: 'expired'; error?: string }
  | {
      status: 'imported';
      airline: {
        code: string;
        airlineId: number;
        label: string;
      };
      membership: AirlineMembershipContext;
      memberships: AirlineMembershipContext[];
      pirepSync?: ExternalPirepSyncState | null;
      reports: {
        imported: number;
        source?: string;
        fetched?: number;
      };
    };

export type AuthMeResponse = {
  pilot: PublicPilot;
  account?: AccountContext;
  memberships?: AirlineMembershipContext[];
  progression?: AuthProgressionSummary | null;
};

export type UpdateAvatarResponse = {
  account: AccountContext;
  avatar_url: string;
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
