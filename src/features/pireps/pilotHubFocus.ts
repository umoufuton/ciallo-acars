export const PILOT_HUB_FOCUS_STORAGE_KEY = 'ciallo_pilot_hub_focus_id';

export function normalizePilotHubFocusId(pirepId: string | number | null | undefined) {
  return String(pirepId ?? '').trim();
}

export function pilotHubDetailPath(pirepId: string | number | null | undefined) {
  const normalizedId = normalizePilotHubFocusId(pirepId);
  return normalizedId ? `/pilot-hub?pirep=${encodeURIComponent(normalizedId)}` : '/pilot-hub';
}

export function rememberPilotHubFocus(pirepId: string | number | null | undefined) {
  const normalizedId = normalizePilotHubFocusId(pirepId);
  if (!normalizedId) return;
  try {
    localStorage.setItem(PILOT_HUB_FOCUS_STORAGE_KEY, normalizedId);
  } catch {
    // ignore storage failures
  }
}
