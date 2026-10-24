import { create } from 'zustand';
import {
  loadNativePreferences,
  readLocalPreferences,
  saveNativePreferences,
  writeLocalPreferences,
  type PersistedPreferences,
  type AppLanguage,
  type TimeDisplayMode,
} from '@/lib/preferences-storage';

export type { TimeDisplayMode } from '@/lib/preferences-storage';
export type { AppLanguage } from '@/lib/preferences-storage';

type PreferencesStore = {
  hydrated: boolean;
  currentUserKey: string;
  timeDisplayMode: TimeDisplayMode;
  language: AppLanguage;
  simbriefUsername: string;
  hydrate: () => Promise<void>;
  setCurrentUser: (username: string | null | undefined) => void;
  setTimeDisplayMode: (mode: TimeDisplayMode) => void;
  setLanguage: (language: AppLanguage) => void;
  setSimbriefUsername: (username: string) => void;
};

const GUEST_KEY = '__guest__';
let persistedCache: PersistedPreferences = readLocalPreferences();

function toUserKey(username: string | null | undefined) {
  const normalized = username?.trim().toLowerCase();
  return normalized && normalized.length > 0 ? normalized : GUEST_KEY;
}

function commitPersisted(next: PersistedPreferences) {
  persistedCache = next;
  writeLocalPreferences(next);
  void saveNativePreferences(next);
}

function readUserMode(userKey: string): TimeDisplayMode {
  const next = persistedCache.timeModeByUser?.[userKey];
  return next === 'utc' ? 'utc' : 'local';
}

function readSimbriefUsername(userKey: string): string {
  const next = persistedCache.simbriefUsernameByUser?.[userKey];
  return typeof next === 'string' ? next : '';
}

export const usePreferencesStore = create<PreferencesStore>((set, get) => ({
  hydrated: false,
  currentUserKey: GUEST_KEY,
  timeDisplayMode: readUserMode(GUEST_KEY),
  language: persistedCache.language === 'en-US' ? 'en-US' : 'zh-CN',
  simbriefUsername: readSimbriefUsername(GUEST_KEY),

  hydrate: async () => {
    const localPersisted = readLocalPreferences();
    const nativePersisted = await loadNativePreferences();
    const hasNativeData = Boolean(
      nativePersisted &&
        (Object.keys(nativePersisted.timeModeByUser ?? {}).length > 0 ||
          Object.keys(nativePersisted.simbriefUsernameByUser ?? {}).length > 0 ||
          Boolean(nativePersisted.language)),
    );

    const nextPersisted = hasNativeData ? nativePersisted! : localPersisted;
    persistedCache = nextPersisted;
    writeLocalPreferences(nextPersisted);

    if (!hasNativeData) {
      void saveNativePreferences(nextPersisted);
    }

    const userKey = get().currentUserKey || GUEST_KEY;
    set({
      hydrated: true,
      timeDisplayMode: readUserMode(userKey),
      language: nextPersisted.language === 'en-US' ? 'en-US' : 'zh-CN',
      simbriefUsername: readSimbriefUsername(userKey),
    });
  },

  setCurrentUser: (username) => {
    const userKey = toUserKey(username);
    const mode = readUserMode(userKey);
    const simbriefUsername = readSimbriefUsername(userKey);
    set({ currentUserKey: userKey, timeDisplayMode: mode, simbriefUsername });
  },

  setTimeDisplayMode: (mode) => {
    const nextMode: TimeDisplayMode = mode === 'utc' ? 'utc' : 'local';
    const userKey = get().currentUserKey || GUEST_KEY;
    const currentMap = persistedCache.timeModeByUser ?? {};
    commitPersisted({
      ...persistedCache,
      timeModeByUser: {
        ...currentMap,
        [userKey]: nextMode,
      },
    });
    set({ timeDisplayMode: nextMode });
  },

  setLanguage: (language) => {
    const nextLanguage: AppLanguage = language === 'en-US' ? 'en-US' : 'zh-CN';
    commitPersisted({
      ...persistedCache,
      language: nextLanguage,
    });
    set({ language: nextLanguage });
  },

  setSimbriefUsername: (username) => {
    const userKey = get().currentUserKey || GUEST_KEY;
    const nextUsername = username.trim();
    const currentMap = persistedCache.simbriefUsernameByUser ?? {};
    commitPersisted({
      ...persistedCache,
      simbriefUsernameByUser: {
        ...currentMap,
        [userKey]: nextUsername,
      },
    });
    set({ simbriefUsername: nextUsername });
  },
}));
