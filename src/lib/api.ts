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

type AuthRefreshHandler = () => Promise<string | null>;

let authRefreshHandler: AuthRefreshHandler | null = null;

export function setAuthRefreshHandler(handler: AuthRefreshHandler | null) {
  authRefreshHandler = handler;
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

async function performApiRequest<T>(path: string, init?: RequestInitWithBody): Promise<T> {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(init?.headers ?? {}),
  };
  const serializedBody = init?.body === undefined ? undefined : JSON.stringify(init.body);
  const url = `${API_BASE_URL}${path}`;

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
