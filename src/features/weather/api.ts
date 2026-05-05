import { invoke } from '@tauri-apps/api/core';

type ApiProxyResponse = {
  status: number;
  body: string;
};

function isTauriRuntime() {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

export async function requestTextFromUrl(url: string, accept = 'text/plain,*/*'): Promise<string> {
  const headers = { Accept: accept };
  try {
    const response = await fetch(url, { method: 'GET', headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${text || 'Request failed'}`);
    return text;
  } catch (error) {
    if (!isTauriRuntime()) throw error;

    const proxy = await invoke<ApiProxyResponse>('api_request', {
      method: 'GET',
      url,
      headers,
      body: null,
    });

    if (proxy.status < 200 || proxy.status >= 300) {
      throw new Error(`HTTP ${proxy.status}: ${proxy.body || 'Request failed'}`);
    }

    return proxy.body;
  }
}

export async function fetchMetarByIcao(icao: string): Promise<string | null> {
  const code = icao.trim().toUpperCase();
  if (code.length !== 4 || code === '----') return null;
  const text = await requestTextFromUrl(`https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(code)}`);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  return (lines.find((line) => line.toUpperCase().startsWith(code)) ?? lines[0]).replace(/\s+/g, ' ').trim();
}
