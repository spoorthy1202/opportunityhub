export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export type Role = 'student' | 'recruiter' | 'admin';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  companyId: string | null;
}

export interface AuthResponse {
  accessToken: string;
  user: SessionUser;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: PaginationMeta;
}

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
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

let refreshing: Promise<AuthResponse | null> | null = null;

/** Exchanges the httpOnly refresh cookie for a fresh access token + rotated cookie. */
export async function refreshSession(): Promise<AuthResponse | null> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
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
  } catch {
    throw new ApiError(0, `Unable to reach the API server at ${API_URL}. Ensure the backend is running.`);
  }
  const isAuthEndpoint = path.startsWith('/auth/login') || path.startsWith('/auth/register') || path.startsWith('/auth/refresh');
  if (res.status === 401 && !isAuthEndpoint && (await refreshSession())) {
    try {
      res = await run();
    } catch {
      throw new ApiError(0, `Unable to reach the API server at ${API_URL}. Ensure the backend is running.`);
    }
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Request failed', data.details);
  return data as T;
}

export async function login(email: string, password: string) {
  const res = await api<AuthResponse>('/auth/login', { method: 'POST', json: { email, password } });
  setAccessToken(res.accessToken);
  return res.user;
}

export async function logout() {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  clearSession();
}

/** Resume upload via signed URL: sign -> PUT straight to storage -> confirm. */
export async function uploadResume(file: File) {
  if (file.type !== 'application/pdf') throw new ApiError(400, 'Resume must be a PDF');
  const { key, uploadUrl } = await api<{ key: string; uploadUrl: string }>('/uploads/resume/sign', { method: 'POST' });
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: file });
  if (!put.ok) throw new ApiError(put.status, (await put.json().catch(() => ({}))).error ?? 'Upload failed');
  await api('/uploads/resume/confirm', { method: 'POST', json: { key } });
}

export async function openResume(studentId: string) {
  const { url } = await api<{ url: string }>(`/uploads/resume/${studentId}/url`);
  window.open(url, '_blank', 'noopener');
}
