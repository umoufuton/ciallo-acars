import { create } from 'zustand';
import { apiRequest } from '@/lib/api';
import { backfillUnscoredPireps } from '@/features/pireps/api';
import type {
  AuthMeResponse,
  ExternalOauthPollResponse,
  ExternalOauthStartResponse,
  AccountContext,
  AirlineMembershipContext,
  LoginResponse,
  PrecheckResponse,
  PublicPilot,
  RegisterResponse,
  SendEmailVerificationCodeResponse,
  UpdateAvatarResponse,
  VerifyEmailCodeResponse,
} from '@/types/auth';

type AuthStatus = 'hydrating' | 'unauthenticated' | 'authenticated';

type AuthStore = {
  status: AuthStatus;
  token: string | null;
  pilot: PublicPilot | null;
  account: AccountContext | null;
  memberships: AirlineMembershipContext[];
  lastAuthDebug: unknown | null;
  hydrateSession: () => Promise<void>;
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

const STORAGE_KEY = 'ciallo_auth_token';

function readTokenFromStorage() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeTokenToStorage(token: string | null) {
  try {
    if (!token) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    localStorage.setItem(STORAGE_KEY, token);
  } catch {
    // Ignore storage errors.
  }
}

function kickPirepScoreBackfill(token: string) {
  void backfillUnscoredPireps(token).catch((error) => {
    console.error('[auth.scoreBackfill] failed', error);
  });
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  status: 'hydrating',
  token: null,
  pilot: null,
  account: null,
  memberships: [],
  lastAuthDebug: null,

  hydrateSession: async () => {
    const token = readTokenFromStorage();
    if (!token) {
      set({ status: 'unauthenticated', token: null, pilot: null, account: null, memberships: [], lastAuthDebug: null });
      return;
    }

    try {
      const me = await apiRequest<AuthMeResponse>('/api/auth/me', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      console.log('[auth.hydrateSession]', me);
      set({
        status: 'authenticated',
        token,
        pilot: me.pilot,
        account: me.account ?? null,
        memberships: me.memberships ?? [],
        lastAuthDebug: me,
      });
      kickPirepScoreBackfill(token);
    } catch {
      writeTokenToStorage(null);
      set({ status: 'unauthenticated', token: null, pilot: null, account: null, memberships: [], lastAuthDebug: null });
    }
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
    writeTokenToStorage(data.token);
    set({
      status: 'authenticated',
      token: data.token,
      pilot: data.pilot,
      account: data.account ?? null,
      memberships: data.memberships ?? [],
      lastAuthDebug: data,
    });
    kickPirepScoreBackfill(data.token);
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
    writeTokenToStorage(data.token);
    set({
      status: 'authenticated',
      token: data.token,
      pilot: data.pilot,
      account: data.account ?? null,
      memberships: data.memberships ?? [],
      lastAuthDebug: data,
    });
    kickPirepScoreBackfill(data.token);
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
    writeTokenToStorage(passwordSet.token);
    set({
      status: 'authenticated',
      token: passwordSet.token,
      pilot: passwordSet.pilot,
      account: passwordSet.account ?? null,
      memberships: passwordSet.memberships ?? [],
      lastAuthDebug: passwordSet,
    });
    kickPirepScoreBackfill(passwordSet.token);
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
    const token = get().token;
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
    writeTokenToStorage(null);
    if (get().status !== 'unauthenticated') {
      set({ status: 'unauthenticated', token: null, pilot: null, account: null, memberships: [], lastAuthDebug: null });
    }
  },
}));
