import { create } from 'zustand';
import { ApiError, apiRequest, setAuthRefreshHandler } from '@/lib/api';
import { backfillUnscoredPireps, ensureProgressionBackfill } from '@/features/pireps/api';
import { flushPendingPirepUploads } from '@/features/pireps/pendingUploads';
import type {
  AuthMeResponse,
  AuthProgressionSummary,
  ExternalAirlineImportPollResponse,
  ExternalAirlineImportStartResponse,
  ExternalOauthPollResponse,
  ExternalOauthStartResponse,
  AccountContext,
  AirlineMembershipContext,
  LoginResponse,
  PrecheckResponse,
  PublicPilot,
  RefreshTokenResponse,
  RegisterResponse,
  SendEmailVerificationCodeResponse,
  UpdateAvatarResponse,
  VerifyEmailCodeResponse,
} from '@/types/auth';

type AuthStatus = 'hydrating' | 'unauthenticated' | 'authenticated';

type AuthSession = {
  token: string;
  refreshToken: string | null;
  tokenExpiresAt: number | null;
};

type AuthStore = {
  status: AuthStatus;
  token: string | null;
  refreshToken: string | null;
  tokenExpiresAt: number | null;
  pilot: PublicPilot | null;
  account: AccountContext | null;
  memberships: AirlineMembershipContext[];
  progression: AuthProgressionSummary | null;
  lastAuthDebug: unknown | null;
  hydrateSession: () => Promise<void>;
  refreshSession: () => Promise<string | null>;
  ensureFreshToken: () => Promise<string | null>;
  precheck: (username: string) => Promise<PrecheckResponse>;
  loginWithPassword: (email: string, password: string) => Promise<void>;
  registerLocal: (params: { username: string; email: string; password: string }) => Promise<void>;
  sendRegisterVerificationCode: (params: {
    username: string;
    email: string;
  }) => Promise<SendEmailVerificationCodeResponse>;
  verifyRegisterVerificationCode: (params: {
    username: string;
    email: string;
    code: string;
  }) => Promise<void>;
  startExternalOauth: (username: string) => Promise<ExternalOauthStartResponse>;
  pollExternalOauth: (username: string, state: string) => Promise<ExternalOauthPollResponse>;
  startExternalAirlineImport: (airlineCode: string) => Promise<ExternalAirlineImportStartResponse>;
  pollExternalAirlineImport: (airlineCode: string, state: string) => Promise<ExternalAirlineImportPollResponse>;
  bootstrapAndSetPassword: (params: {
    username: string;
    bootstrapToken: string;
    newPassword: string;
  }) => Promise<void>;
  sendEmailVerificationCode: (params: {
    username: string;
    bootstrapToken: string;
    email: string;
  }) => Promise<SendEmailVerificationCodeResponse>;
  verifyEmailCode: (params: {
    username: string;
    bootstrapToken: string;
    email: string;
    code: string;
  }) => Promise<void>;
  updateAvatar: (imageDataUrl: string) => Promise<AccountContext>;
  logout: () => void;
};

const LEGACY_TOKEN_STORAGE_KEY = 'ciallo_auth_token';
const SESSION_STORAGE_KEY = 'ciallo_auth_session';
const TOKEN_REFRESH_LEEWAY_MS = 5 * 60 * 1000;

let refreshInFlight: Promise<string | null> | null = null;

function emptyAuthState() {
  return {
    status: 'unauthenticated' as AuthStatus,
    token: null,
    refreshToken: null,
    tokenExpiresAt: null,
    pilot: null,
    account: null,
    memberships: [],
    progression: null,
    lastAuthDebug: null,
  };
}

function readStoredAuthSession(): AuthSession | null {
  try {
    const rawSession = localStorage.getItem(SESSION_STORAGE_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession) as Partial<AuthSession>;
      const token = typeof parsed.token === 'string' ? parsed.token.trim() : '';
      if (token) {
        return {
          token,
          refreshToken: typeof parsed.refreshToken === 'string' && parsed.refreshToken.trim() ? parsed.refreshToken.trim() : null,
          tokenExpiresAt: typeof parsed.tokenExpiresAt === 'number' && Number.isFinite(parsed.tokenExpiresAt) ? parsed.tokenExpiresAt : null,
        };
      }
    }

    const legacyToken = localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY)?.trim();
    if (legacyToken) {
      return {
        token: legacyToken,
        refreshToken: null,
        tokenExpiresAt: null,
      };
    }
  } catch {
    // Ignore storage errors.
  }

  return null;
}

function writeStoredAuthSession(session: AuthSession | null) {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
      return;
    }

    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    localStorage.setItem(LEGACY_TOKEN_STORAGE_KEY, session.token);
  } catch {
    // Ignore storage errors.
  }
}

function readAccessToken(payload: { token?: string | null; accessToken?: string | null }) {
  const token = payload.token?.trim() || payload.accessToken?.trim() || '';
  if (!token) {
    throw new Error('auth response did not include an access token');
  }
  return token;
}

function expiresAtFromSeconds(expiresInSeconds: number | null | undefined) {
  if (typeof expiresInSeconds !== 'number' || !Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    return null;
  }
  return Date.now() + expiresInSeconds * 1000;
}

function sessionFromLoginResponse(data: LoginResponse, fallbackRefreshToken: string | null = null): AuthSession {
  return {
    token: readAccessToken(data),
    refreshToken: data.refreshToken?.trim() || fallbackRefreshToken,
    tokenExpiresAt: expiresAtFromSeconds(data.expiresInSeconds),
  };
}

function sessionFromRefreshResponse(data: RefreshTokenResponse, fallbackRefreshToken: string): AuthSession {
  return {
    token: readAccessToken(data),
    refreshToken: data.refreshToken?.trim() || fallbackRefreshToken,
    tokenExpiresAt: expiresAtFromSeconds(data.expiresInSeconds),
  };
}

function shouldRefreshToken(tokenExpiresAt: number | null) {
  if (tokenExpiresAt == null) return false;
  return Date.now() + TOKEN_REFRESH_LEEWAY_MS >= tokenExpiresAt;
}

function isTokenExpired(tokenExpiresAt: number | null) {
  return tokenExpiresAt != null && Date.now() >= tokenExpiresAt;
}

function kickPirepScoreBackfill(token: string) {
  void backfillUnscoredPireps(token).catch((error) => {
    console.error('[auth.scoreBackfill] failed', error);
  });
}

function kickProgressionBackfill(token: string) {
  return ensureProgressionBackfill(token)
    .then((result) => {
      if (result.started || result.reason === 'already_running') {
        console.log('[auth.progressionBackfill] queued', result);
      }
      return result;
    })
    .catch((error) => {
      console.error('[auth.progressionBackfill] failed', error);
      return null;
    });
}

function kickPendingPirepFlush(token: string) {
  void flushPendingPirepUploads(token)
    .then((result) => {
      if (result.uploaded > 0 || result.failed > 0) {
        console.log('[auth.pendingPireps] flush complete', result);
      }
    })
    .catch((error) => {
      console.error('[auth.pendingPireps] flush failed', error);
    });
}

function kickAuthenticatedBackgroundWork(token: string) {
  void kickProgressionBackfill(token).finally(() => {
    kickPirepScoreBackfill(token);
  });
  kickPendingPirepFlush(token);
}

function isInvalidRefreshError(error: unknown) {
  return error instanceof ApiError && [400, 401, 403, 404].includes(error.status);
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  status: 'hydrating',
  token: null,
  refreshToken: null,
  tokenExpiresAt: null,
  pilot: null,
  account: null,
  memberships: [],
  progression: null,
  lastAuthDebug: null,

  hydrateSession: async () => {
    const storedSession = readStoredAuthSession();
    if (!storedSession) {
      set(emptyAuthState());
      return;
    }

    set({
      token: storedSession.token,
      refreshToken: storedSession.refreshToken,
      tokenExpiresAt: storedSession.tokenExpiresAt,
    });

    let token = storedSession.token;
    if (shouldRefreshToken(storedSession.tokenExpiresAt)) {
      const refreshedToken = await get().refreshSession();
      if (refreshedToken) {
        token = refreshedToken;
      } else if (isTokenExpired(storedSession.tokenExpiresAt)) {
        set(emptyAuthState());
        return;
      }
    }

    try {
      const me = await apiRequest<AuthMeResponse>('/api/auth/me', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      console.log('[auth.hydrateSession]', me);
      const current = get();
      set({
        status: 'authenticated',
        token: current.token ?? token,
        refreshToken: current.refreshToken,
        tokenExpiresAt: current.tokenExpiresAt,
        pilot: me.pilot,
        account: me.account ?? null,
        memberships: me.memberships ?? [],
        progression: me.progression ?? null,
        lastAuthDebug: me,
      });
      kickAuthenticatedBackgroundWork(current.token ?? token);
    } catch {
      writeStoredAuthSession(null);
      set(emptyAuthState());
    }
  },

  refreshSession: async () => {
    if (refreshInFlight) return refreshInFlight;

    const refreshToken = get().refreshToken;
    if (!refreshToken) return null;

    refreshInFlight = (async () => {
      try {
        const data = await apiRequest<RefreshTokenResponse>('/api/auth/refresh', {
          method: 'POST',
          body: {
            refreshToken,
            refresh_token: refreshToken,
          },
          skipAuthRetry: true,
        });
        const session = sessionFromRefreshResponse(data, refreshToken);
        writeStoredAuthSession(session);
        set((state) => ({
          status: state.status,
          token: session.token,
          refreshToken: session.refreshToken,
          tokenExpiresAt: session.tokenExpiresAt,
        }));
        return session.token;
      } catch (error) {
        console.error('[auth.refreshSession] failed', error);
        if (isInvalidRefreshError(error)) {
          writeStoredAuthSession(null);
          set(emptyAuthState());
        }
        return null;
      } finally {
        refreshInFlight = null;
      }
    })();

    return refreshInFlight;
  },

  ensureFreshToken: async () => {
    const state = get();
    if (!state.token) return null;
    if (!shouldRefreshToken(state.tokenExpiresAt)) return state.token;

    const refreshedToken = await get().refreshSession();
    if (refreshedToken) return refreshedToken;
    return isTokenExpired(state.tokenExpiresAt) ? null : state.token;
  },

  precheck: async (username: string) => {
    return apiRequest<PrecheckResponse>('/api/auth/precheck', {
      method: 'POST',
      body: { username },
    });
  },

  loginWithPassword: async (email: string, password: string) => {
    const normalized = email.trim().toLowerCase();
    const data = await apiRequest<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: {
        email: normalized,
        password,
      },
    });

    console.log('[auth.loginWithPassword]', data);
    const session = sessionFromLoginResponse(data);
    writeStoredAuthSession(session);
    set({
      status: 'authenticated',
      token: session.token,
      refreshToken: session.refreshToken,
      tokenExpiresAt: session.tokenExpiresAt,
      pilot: data.pilot,
      account: data.account ?? null,
      memberships: data.memberships ?? [],
      progression: data.progression ?? null,
      lastAuthDebug: data,
    });
    kickAuthenticatedBackgroundWork(session.token);
  },

  registerLocal: async ({ username, email, password }) => {
    const data = await apiRequest<RegisterResponse>('/api/auth/register', {
      method: 'POST',
      body: {
        username: username.trim().toUpperCase(),
        email: email.trim(),
        password,
      },
    });
    console.log('[auth.registerLocal]', data);
    const session = sessionFromLoginResponse(data);
    writeStoredAuthSession(session);
    set({
      status: 'authenticated',
      token: session.token,
      refreshToken: session.refreshToken,
      tokenExpiresAt: session.tokenExpiresAt,
      pilot: data.pilot,
      account: data.account ?? null,
      memberships: data.memberships ?? [],
      progression: data.progression ?? null,
      lastAuthDebug: data,
    });
    kickAuthenticatedBackgroundWork(session.token);
  },

  sendRegisterVerificationCode: async ({ username, email }) => {
    return apiRequest<SendEmailVerificationCodeResponse>('/api/auth/register/send-code', {
      method: 'POST',
      body: {
        username: username.trim().toUpperCase(),
        email: email.trim(),
      },
    });
  },

  verifyRegisterVerificationCode: async ({ username, email, code }) => {
    await apiRequest<VerifyEmailCodeResponse>('/api/auth/register/verify-code', {
      method: 'POST',
      body: {
        username: username.trim().toUpperCase(),
        email: email.trim(),
        code: code.trim(),
      },
    });
  },

  startExternalOauth: async (username: string) => {
    return apiRequest<ExternalOauthStartResponse>('/api/auth/external/start', {
      method: 'POST',
      body: { username },
    });
  },

  pollExternalOauth: async (username: string, state: string) => {
    return apiRequest<ExternalOauthPollResponse>('/api/auth/external/poll', {
      method: 'POST',
      body: { username, state },
    });
  },

  startExternalAirlineImport: async (airlineCode: string) => {
    const token = await get().ensureFreshToken();
    if (!token) {
      throw new Error('not authenticated');
    }

    return apiRequest<ExternalAirlineImportStartResponse>('/api/me/external-airline-import/start', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: { airlineCode },
    });
  },

  pollExternalAirlineImport: async (airlineCode: string, state: string) => {
    const token = await get().ensureFreshToken();
    if (!token) {
      throw new Error('not authenticated');
    }

    const result = await apiRequest<ExternalAirlineImportPollResponse>('/api/me/external-airline-import/poll', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: { airlineCode, state },
    });

    if (result.status === 'imported') {
      set((storeState) => ({
        memberships: result.memberships,
        lastAuthDebug: storeState.lastAuthDebug && typeof storeState.lastAuthDebug === 'object'
          ? { ...storeState.lastAuthDebug, memberships: result.memberships }
          : storeState.lastAuthDebug,
      }));
    }

    return result;
  },

  bootstrapAndSetPassword: async ({ username, bootstrapToken, newPassword }) => {
    const passwordSet = await apiRequest<LoginResponse>('/api/auth/set-password', {
      method: 'POST',
      body: {
        username,
        password: newPassword,
        bootstrapToken,
      },
    });

    console.log('[auth.bootstrapAndSetPassword]', passwordSet);
    const session = sessionFromLoginResponse(passwordSet);
    writeStoredAuthSession(session);
    set({
      status: 'authenticated',
      token: session.token,
      refreshToken: session.refreshToken,
      tokenExpiresAt: session.tokenExpiresAt,
      pilot: passwordSet.pilot,
      account: passwordSet.account ?? null,
      memberships: passwordSet.memberships ?? [],
      progression: passwordSet.progression ?? null,
      lastAuthDebug: passwordSet,
    });
    kickAuthenticatedBackgroundWork(session.token);
  },

  sendEmailVerificationCode: async ({ username, bootstrapToken, email }) => {
    return apiRequest<SendEmailVerificationCodeResponse>('/api/auth/email/send-code', {
      method: 'POST',
      body: { username, bootstrapToken, email },
    });
  },

  verifyEmailCode: async ({ username, bootstrapToken, email, code }) => {
    const result = await apiRequest<VerifyEmailCodeResponse>('/api/auth/email/verify-code', {
      method: 'POST',
      body: { username, bootstrapToken, email, code },
    });

    set((state) => ({
      pilot: state.pilot?.id === result.pilot.id ? result.pilot : state.pilot,
    }));
  },

  updateAvatar: async (imageDataUrl: string) => {
    const token = await get().ensureFreshToken();
    if (!token) {
      throw new Error('not authenticated');
    }

    const result = await apiRequest<UpdateAvatarResponse>('/api/me/avatar', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: { imageDataUrl },
    });

    set((state) => ({
      account: result.account,
      lastAuthDebug: state.lastAuthDebug && typeof state.lastAuthDebug === 'object'
        ? { ...state.lastAuthDebug, account: result.account }
        : state.lastAuthDebug,
    }));

    return result.account;
  },

  logout: () => {
    writeStoredAuthSession(null);
    if (get().status !== 'unauthenticated') {
      set(emptyAuthState());
    }
  },
}));

setAuthRefreshHandler(() => useAuthStore.getState().refreshSession());
