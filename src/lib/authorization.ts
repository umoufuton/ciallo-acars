import { invoke } from '@tauri-apps/api/core';

export async function launchAuthorization(url: string) {
  try {
    await invoke('plugin:opener|open_url', { url });
    return;
  } catch {
    // Fallback below.
  }

  try {
    const opener = await import('@tauri-apps/plugin-opener');
    await opener.openUrl(url);
    return;
  } catch {
    // Fallback below.
  }

  const popup = window.open(url, '_blank', 'noopener,noreferrer');
  if (!popup) {
    window.location.href = url;
  }
}
