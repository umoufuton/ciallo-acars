import { invoke } from '@tauri-apps/api/core';

const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || 'https://api.virtualcca.org';

type RequestInitWithBody = Omit<RequestInit, 'body'> & {
  body?: unknown;
  skipAuthRetry?: boolean;
};

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type ApiProxyResponse = {
  status: number;
  body: string;
};

type AuthRefreshHandler = () => Promise<string | null>;

let authRefreshHandler: AuthRefreshHandler | null = null;

export function setAuthRefreshHandler(handler: AuthRefreshHandler | null) {
  authRefreshHandler = handler;
}

function isTauriRuntime() {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

function normalizeHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {};

  if (headers instanceof Headers) {
    const result: Record<string, string> = {};
    headers.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }

  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }

  return headers as Record<string, string>;
}

function findHeaderName(headers: Record<string, string>, name: string) {
  const target = name.toLowerCase();
  return Object.keys(headers).find((key) => key.toLowerCase() === target) ?? null;
}

function readHeader(headers: HeadersInit | undefined, name: string) {
  const normalized = normalizeHeaders(headers);
  const key = findHeaderName(normalized, name);
  return key ? normalized[key] : null;
}

function hasBearerAuthorization(headers: HeadersInit | undefined) {
  const value = readHeader(headers, 'Authorization');
  return typeof value === 'string' && /^Bearer\s+\S+/i.test(value.trim());
}

function withBearerAuthorization(headers: HeadersInit | undefined, token: string): Record<string, string> {
  const normalized = normalizeHeaders(headers);
  const existingName = findHeaderName(normalized, 'Authorization');
  if (existingName) {
    normalized[existingName] = `Bearer ${token.trim()}`;
    return normalized;
  }
  return {
    ...normalized,
    Authorization: `Bearer ${token.trim()}`,
  };
}

async function parseErrorMessageFromBody(body: string, status: number) {
  try {
    const payload = JSON.parse(body) as { error?: string; detail?: string; warning?: string };
    if (payload?.error) {
      const extras = [payload.detail, payload.warning].filter((item): item is string => Boolean(item && item.trim()));
      if (extras.length > 0) return `${payload.error} | ${extras.join(' | ')}`;
      return payload.error;
    }
  } catch {
    // Keep default when body is not JSON.
  }
  return `HTTP ${status}`;
}

async function performApiRequest<T>(path: string, init?: RequestInitWithBody): Promise<T> {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(init?.headers ?? {}),
  };
  const serializedBody = init?.body === undefined ? undefined : JSON.stringify(init.body);
  const url = `${API_BASE_URL}${path}`;

  try {
    const response = await fetch(url, {
      ...init,
      headers,
      body: serializedBody,
    });

    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const payload = (await response.json()) as { error?: string; detail?: string; warning?: string };
        if (payload?.error) {
          const extras = [payload.detail, payload.warning].filter((item): item is string => Boolean(item && item.trim()));
          message = extras.length > 0 ? `${payload.error} | ${extras.join(' | ')}` : payload.error;
        }
      } catch {
        // Keep default message when response body is not JSON.
      }
      throw new ApiError(message, response.status);
    }

    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof ApiError) {
      // HTTP response reached server and returned an application error.
      // Do not fallback to Tauri proxy in this case, otherwise we mask the real backend error.
      throw error;
    }

    // Respect caller-side cancellation. If this is an aborted request, do not
    // fallback to the Tauri proxy (that would effectively "uncancel" it).
    if (error instanceof Error && error.name === 'AbortError') {
      throw error;
    }

    if (!isTauriRuntime()) throw error;

    const primaryErrorText =
      error instanceof Error
        ? `${error.name}: ${error.message}`
        : String(error);

    let proxy: ApiProxyResponse;
    try {
      proxy = await invoke<ApiProxyResponse>('api_request', {
        method: (init?.method ?? 'GET').toUpperCase(),
        url,
        headers: normalizeHeaders(headers),
        body: serializedBody ?? null,
      });
    } catch (fallbackError) {
      const fallbackText =
        fallbackError instanceof Error
          ? `${fallbackError.name}: ${fallbackError.message}`
          : String(fallbackError);
      throw new Error(
        `Primary fetch failed: ${primaryErrorText}; Tauri fallback failed: ${fallbackText}`
      );
    }

    if (proxy.status < 200 || proxy.status >= 300) {
      const message = await parseErrorMessageFromBody(proxy.body, proxy.status);
      throw new ApiError(message, proxy.status);
    }

    return JSON.parse(proxy.body) as T;
  }
}

export async function apiRequest<T>(path: string, init?: RequestInitWithBody): Promise<T> {
  try {
    return await performApiRequest<T>(path, init);
  } catch (error) {
    const refreshHandler = authRefreshHandler;
    const canRefreshAndRetry =
      !init?.skipAuthRetry &&
      error instanceof ApiError &&
      error.status === 401 &&
      refreshHandler !== null &&
      hasBearerAuthorization(init?.headers);

    if (!canRefreshAndRetry) {
      throw error;
    }

    const refreshedToken = await refreshHandler();
    if (!refreshedToken) {
      throw error;
    }

    return performApiRequest<T>(path, {
      ...init,
      headers: withBearerAuthorization(init?.headers, refreshedToken),
      skipAuthRetry: true,
    });
  }
}

export { API_BASE_URL };
