import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { API_BASE_URL } from '@/lib/api';

export type ClientUpdateCheckResponse =
  | {
      hasUpdate: false;
      currentVersion: string;
      checkedAt: string;
      source: 'tauri' | 'http';
      debug?: string | null;
    }
  | {
      hasUpdate: true;
      currentVersion: string;
      checkedAt: string;
      source: 'tauri' | 'http';
      debug?: string | null;
      release: {
        version: string;
        notes: string;
        pubDate: string | null;
        mandatory: boolean;
      };
      download?: {
        url: string;
      };
    };

let cachedNativeUpdate: Update | null = null;
const UPDATER_MANIFEST_URL = 'https://ciallo-update.oss-cn-hangzhou.aliyuncs.com/latest.json';

const AUTO_PROXY_CANDIDATES = [
  'http://127.0.0.1:7890',
  'http://127.0.0.1:7897',
  'http://127.0.0.1:10809',
  'http://127.0.0.1:20171',
];

function formatUnknownError(error: unknown) {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
}

async function fetchManifestDiagnostics() {
  if (isTauriRuntime()) {
    try {
      const response = await invoke<{ status: number; body: string }>('api_request', {
        method: 'GET',
        url: UPDATER_MANIFEST_URL,
        headers: {
          Accept: 'application/json',
        },
        body: null,
      });

      const bodySnippet = response.body.replace(/\s+/g, ' ').slice(0, 240);
      return `manifest status=${response.status} body=${bodySnippet}`;
    } catch (error) {
      return `manifest invoke failed: ${formatUnknownError(error)}`;
    }
  }

  try {
    const response = await fetch(UPDATER_MANIFEST_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      cache: 'no-store',
    });

    const contentType = response.headers.get('content-type') ?? 'unknown';
    const body = await response.text().catch(() => '');
    const bodySnippet = body.replace(/\s+/g, ' ').slice(0, 240);
    return `manifest status=${response.status} content-type=${contentType} body=${bodySnippet}`;
  } catch (error) {
    return `manifest fetch failed: ${formatUnknownError(error)}`;
  }
}

function isTauriRuntime() {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

async function openExternalUrl(url: string) {
  try {
    await invoke('plugin:opener|open_url', { url });
    return;
  } catch {
    // fallback below
  }

  try {
    const opener = await import('@tauri-apps/plugin-opener');
    await opener.openUrl(url);
    return;
  } catch {
    // fallback below
  }

  const popup = window.open(url, '_blank', 'noopener,noreferrer');
  if (!popup) {
    window.location.href = url;
  }
}

async function checkHttpFallback(
  currentVersion: string,
  debugReason?: string | null,
): Promise<ClientUpdateCheckResponse> {
  const response = await fetch(
    `${API_BASE_URL}/api/client-updates/check?${new URLSearchParams({
      currentVersion,
      platform: 'windows',
      arch: 'x64',
      channel: 'stable',
      clientId: 'desktop-fallback',
    }).toString()}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    },
  );

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(text || `update check failed with status ${response.status}`);
  }

  const result = (await response.json()) as
    | {
        hasUpdate: false;
        currentVersion: string;
        checkedAt: string;
      }
    | {
        hasUpdate: true;
        currentVersion: string;
        checkedAt: string;
        release: {
          version: string;
          notes: string;
          pubDate: string;
          mandatory: boolean;
        };
        download: {
          url: string;
        };
      };

  if (!result.hasUpdate) {
    return {
      hasUpdate: false,
      currentVersion: result.currentVersion,
      checkedAt: result.checkedAt,
      source: 'http',
      debug: debugReason ?? null,
    };
  }

  return {
    hasUpdate: true,
    currentVersion: result.currentVersion,
    checkedAt: result.checkedAt,
    source: 'http',
    debug: debugReason ?? null,
    release: {
      version: result.release.version,
      notes: result.release.notes || '',
      pubDate: result.release.pubDate ?? null,
      mandatory: Boolean(result.release.mandatory),
    },
    download: { url: result.download.url },
  };
}

export async function checkClientUpdate(): Promise<ClientUpdateCheckResponse> {
  const currentVersion = await getVersion();

  if (!isTauriRuntime()) {
    return checkHttpFallback(currentVersion);
  }

  try {
    let nativeUpdate: Update | null = null;
    let matchedProxy: string | null = null;
    const nativeErrors: string[] = [];
    const attempts: Array<{ label: string; proxy?: string }> = [
      { label: 'direct' },
      ...AUTO_PROXY_CANDIDATES.map((proxy) => ({ label: `proxy:${proxy}`, proxy })),
    ];

    for (const attempt of attempts) {
      try {
        nativeUpdate = await check({
          timeout: 8000,
          proxy: attempt.proxy,
        });
        matchedProxy = attempt.proxy ?? null;
        break;
      } catch (error) {
        const message = formatUnknownError(error);
        nativeErrors.push(`${attempt.label} -> ${message}`);
      }
    }

    if (!nativeUpdate) {
      cachedNativeUpdate = null;
      const nativeErrorSummary =
        nativeErrors.length > 0 ? `native check attempts failed: ${nativeErrors.join(' | ')}` : null;

      if (!nativeErrorSummary) {
        return {
          hasUpdate: false,
          currentVersion,
          checkedAt: new Date().toISOString(),
          source: 'tauri',
          debug: null,
        };
      }

      const diagnostics = await fetchManifestDiagnostics();
      const debugMessage = `${nativeErrorSummary} | ${diagnostics}`;
      console.error('[updater] native check failed, falling back to HTTP check:', debugMessage);
      return checkHttpFallback(currentVersion, debugMessage);
    }

    cachedNativeUpdate = nativeUpdate;
    return {
      hasUpdate: true,
      currentVersion,
      checkedAt: new Date().toISOString(),
      source: 'tauri',
      debug: matchedProxy ? `native check via ${matchedProxy}` : null,
      release: {
        version: nativeUpdate.version,
        notes: nativeUpdate.body || '',
        pubDate: nativeUpdate.date ?? null,
        mandatory: false,
      },
    };
  } catch (error) {
    cachedNativeUpdate = null;
    const nativeError = formatUnknownError(error);
    const diagnostics = await fetchManifestDiagnostics();
    const debugMessage = `native check failed: ${nativeError} | ${diagnostics}`;
    console.error('[updater] native check failed, falling back to HTTP check:', debugMessage);
    return checkHttpFallback(currentVersion, debugMessage);
  }
}

export async function startClientUpdateDownload(
  payload: Extract<ClientUpdateCheckResponse, { hasUpdate: true }>,
  onProgress?: (percent: number | null) => void,
) {
  if (payload.source === 'tauri') {
    if (!cachedNativeUpdate || cachedNativeUpdate.version !== payload.release.version) {
      throw new Error('Updater state expired, please check for updates again.');
    }

    let totalSize: number | null = null;
    let downloaded = 0;

    await cachedNativeUpdate.downloadAndInstall((event: DownloadEvent) => {
      if (event.event === 'Started') {
        totalSize = event.data.contentLength ?? null;
        downloaded = 0;
        onProgress?.(0);
        return;
      }

      if (event.event === 'Progress') {
        downloaded += event.data.chunkLength;
        if (totalSize && totalSize > 0) {
          onProgress?.(Math.min(100, Math.round((downloaded / totalSize) * 100)));
        } else {
          onProgress?.(null);
        }
        return;
      }

      if (event.event === 'Finished') {
        onProgress?.(100);
      }
    });

    await relaunch();
    return;
  }

  if (!payload.download?.url) {
    throw new Error('Download URL not found.');
  }

  await openExternalUrl(payload.download.url);
}
