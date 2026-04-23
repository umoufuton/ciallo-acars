import { create } from 'zustand';

export type TimeDisplayMode = 'local' | 'utc';

type PersistedPreferences = {
  timeModeByUser?: Record<string, TimeDisplayMode>;
};

type PreferencesStore = {
  currentUserKey: string;
  timeDisplayMode: TimeDisplayMode;
  setCurrentUser: (username: string | null | undefined) => void;
  setTimeDisplayMode: (mode: TimeDisplayMode) => void;
};

const STORAGE_KEY = 'ciallo_preferences_v1';
const GUEST_KEY = '__guest__';

function toUserKey(username: string | null | undefined) {
  const normalized = username?.trim().toLowerCase();
  return normalized && normalized.length > 0 ? normalized : GUEST_KEY;
}

function readPersisted(): PersistedPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PersistedPreferences;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writePersisted(value: PersistedPreferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function readUserMode(userKey: string): TimeDisplayMode {
  const persisted = readPersisted();
  const next = persisted.timeModeByUser?.[userKey];
  return next === 'utc' ? 'utc' : 'local';
}

export const usePreferencesStore = create<PreferencesStore>((set, get) => ({
  currentUserKey: GUEST_KEY,
  timeDisplayMode: readUserMode(GUEST_KEY),

  setCurrentUser: (username) => {
    const userKey = toUserKey(username);
    const mode = readUserMode(userKey);
    set({ currentUserKey: userKey, timeDisplayMode: mode });
  },

  setTimeDisplayMode: (mode) => {
    const nextMode: TimeDisplayMode = mode === 'utc' ? 'utc' : 'local';
    const userKey = get().currentUserKey || GUEST_KEY;
    const persisted = readPersisted();
    const currentMap = persisted.timeModeByUser ?? {};
    writePersisted({
      ...persisted,
      timeModeByUser: {
        ...currentMap,
        [userKey]: nextMode,
      },
    });
    set({ timeDisplayMode: nextMode });
  },
}));

