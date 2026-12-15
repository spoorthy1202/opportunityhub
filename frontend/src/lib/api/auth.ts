import type { AuthResponse, SessionUser } from '@/types/domain';
import { api, clearSession, setAccessToken } from './client';

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
  branch: string;
  cgpa: number;
  backlogs: number;
}

export async function login(email: string, password: string): Promise<SessionUser> {
  const res = await api<AuthResponse>('/auth/login', { method: 'POST', json: { email, password } });
  setAccessToken(res.accessToken);
  return res.user;
}

export async function registerStudent(payload: RegisterPayload): Promise<AuthResponse> {
  const res = await api<AuthResponse>('/auth/register', { method: 'POST', json: payload });
  setAccessToken(res.accessToken);
  return res;
}

export async function logout(): Promise<void> {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  clearSession();
}

export function getMe(): Promise<SessionUser> {
  return api<SessionUser>('/auth/me');
}
