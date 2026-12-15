import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  api,
  clearSession,
  getAccessToken,
  login,
  logout,
  setAccessToken,
} from './api';

describe('api client (httpOnly cookie auth + in-memory access token)', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    clearSession();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('stores access token only in memory (never localStorage) and includes credentials', async () => {
    const setItemSpy = vi.spyOn(window.Storage.prototype, 'setItem');
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          accessToken: 'mem-token-1',
          user: { id: 'u1', name: 'Asha', email: 'asha@oh.dev', role: 'student', companyId: null },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const user = await login('asha@oh.dev', 'Password@123');
    expect(user.email).toBe('asha@oh.dev');
    expect(getAccessToken()).toBe('mem-token-1');
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/auth/login'),
      expect.objectContaining({ credentials: 'include' })
    );
  });

  it('automatically refreshes via httpOnly cookie with CSRF header on 401 and retries once', async () => {
    setAccessToken('expired-token');

    // 1. Initial /jobs returns 401
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Expired' }), { status: 401 }));
    // 2. /auth/refresh succeeds using httpOnly cookie + anti-CSRF header
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          accessToken: 'fresh-token-2',
          user: { id: 'u1', name: 'Asha', email: 'asha@oh.dev', role: 'student', companyId: null },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    // 3. Retried /jobs succeeds with fresh token
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ data: [{ id: 'j1' }], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res = await api('/jobs');
    expect(res.data).toEqual([{ id: 'j1' }]);
    expect(getAccessToken()).toBe('fresh-token-2');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/auth\/refresh$/);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: { [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE },
    });
  });

  it('sends anti-CSRF header on /auth/logout and clears in-memory access token', async () => {
    setAccessToken('active-token');
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await logout();
    expect(getAccessToken()).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/auth\/logout$/);
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    });
  });
});
