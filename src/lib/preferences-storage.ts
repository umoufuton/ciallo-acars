import { invoke } from '@tauri-apps/api/core';

export type TimeDisplayMode = 'local' | 'utc';
export type AppLanguage = 'zh-CN' | 'en-US';

export type PersistedPreferences = {
  timeModeByUser?: Record<string, TimeDisplayMode>;
  simbriefUsernameByUser?: Record<string, string>;
  language?: AppLanguage;
};

const STORAGE_KEY = 'ciallo_preferences_v1';

function normalizePersisted(input: unknown): PersistedPreferences {
  if (!input || typeof input !== 'object') return {};
  const candidate = input as PersistedPreferences;
  return {
    timeModeByUser:
      candidate.timeModeByUser && typeof candidate.timeModeByUser === 'object'
        ? candidate.timeModeByUser
        : {},
    simbriefUsernameByUser:
      candidate.simbriefUsernameByUser && typeof candidate.simbriefUsernameByUser === 'object'
        ? candidate.simbriefUsernameByUser
        : {},
    language: candidate.language === 'en-US' ? 'en-US' : 'zh-CN',
  };
}

export function readLocalPreferences(): PersistedPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return normalizePersisted(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeLocalPreferences(value: PersistedPreferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

export async function loadNativePreferences(): Promise<PersistedPreferences | null> {
  try {
    const result = await invoke<PersistedPreferences | null>('load_preferences_store');
    return normalizePersisted(result);
  } catch {
    return null;
  }
}

export async function saveNativePreferences(value: PersistedPreferences): Promise<boolean> {
  try {
    await invoke('save_preferences_store', { payload: value });
    return true;
  } catch {
    return false;
  }
}
