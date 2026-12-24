import type { AuthResponse, SessionUser } from '@/types/domain';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
export const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 4) || 4;
export const MAX_PDF_BYTES = Math.round(MAX_UPLOAD_MB * 1024 * 1024);
export const CSRF_HEADER_NAME = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'OpportunityHub';

/**
 * Access tokens live strictly in memory (never localStorage), while the
 * long-lived refresh token lives in an httpOnly cookie managed by the API.
 */
let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function clearSession() {
  accessToken = null;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
    public code?: string,
    public requestId?: string
  ) {
    super(message);
  }
}

export function getApiErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message || fallback;
  return fallback;
}

export function buildQueryString(params: Record<string, string | number | boolean | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

let refreshing: Promise<AuthResponse | null> | null = null;

/**
 * Exchanges the httpOnly refresh cookie for a fresh access token + rotated cookie.
 * Concurrent same-tab callers share a single in-flight request so they do not
 * race against the backend's strict single-use token rotation.
 */
export async function refreshSession(): Promise<AuthResponse | null> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
      });
      if (!res.ok) {
        clearSession();
        return null;
      }
      const data = (await res.json()) as AuthResponse;
      accessToken = data.accessToken;
      return data;
    } catch {
      clearSession();
      return null;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Bootstraps a browser session on page load using the httpOnly refresh cookie. */
export async function bootstrapSession(): Promise<SessionUser | null> {
  const data = await refreshSession();
  return data?.user ?? null;
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const run = async () => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
    if (init.json !== undefined) headers['Content-Type'] = 'application/json';
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (path.startsWith('/auth/logout') || path.startsWith('/auth/refresh')) {
      headers[CSRF_HEADER_NAME] = CSRF_HEADER_VALUE;
    }
    return fetch(`${API_URL}${path}`, {
      ...init,
      credentials: 'include',
      headers,
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    });
  };

  let res: Response;
  try {
    res = await run();
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new ApiError(0, `Unable to reach the API server at ${API_URL}. Ensure the backend is running.`);
  }
  const isAuthEndpoint =
    path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/refresh');
  if (res.status === 401 && !isAuthEndpoint && (await refreshSession())) {
    try {
      res = await run();
    } catch (err) {
      if (init.signal?.aborted) throw err;
      throw new ApiError(0, `Unable to reach the API server at ${API_URL}. Ensure the backend is running.`);
    }
  }

  if (res.status === 204) return undefined as T;
  const contentType = res.headers.get('content-type') ?? '';
  const requestId = res.headers.get('x-request-id') ?? undefined;
  const data = contentType.includes('application/json')
    ? await res.json().catch(() => null)
    : null;
  if (!res.ok) {
    const safeMsg =
      data && typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error
        : res.status === 401
          ? 'Your session has expired. Please sign in again.'
          : res.status === 403
            ? 'You do not have permission to perform this action.'
            : res.status === 413
              ? 'The uploaded file exceeds the maximum allowed size.'
              : res.status === 429
                ? 'Too many requests. Please wait a moment and try again.'
                : res.status >= 500
                  ? 'The server encountered an unexpected error. Please try again.'
                  : 'Request failed. Please check your input and try again.';
    throw new ApiError(
      res.status,
      safeMsg,
      data?.details,
      typeof data?.code === 'string' ? data.code : undefined,
      typeof data?.requestId === 'string' ? data.requestId : requestId
    );
  }
  return (data ?? {}) as T;
}
