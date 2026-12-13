import test from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../utils/errors';

process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/opportunityhub_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-16-chars';
process.env.UPLOAD_SIGNING_SECRET ??= 'test-upload-secret-at-least-16-chars';

function runMiddleware(mw: (req: Request, res: Response, next: NextFunction) => void, req: Partial<Request>) {
  return new Promise<unknown>((resolve) => {
    mw(req as Request, {} as Response, (err?: unknown) => resolve(err ?? null));
  });
}

test('authenticate rejects missing or malformed Authorization header with 401', async () => {
  const { authenticate } = await import('./auth');
  const err1 = await runMiddleware(authenticate, { headers: {} });
  assert.ok(err1 instanceof HttpError && err1.status === 401);

  const err2 = await runMiddleware(authenticate, { headers: { authorization: 'Bearer invalid.jwt.token' } });
  assert.ok(err2 instanceof HttpError && err2.status === 401);
});

test('authenticate attaches user for a valid signed access token', async () => {
  const { authenticate } = await import('./auth');
  const { signAccessToken } = await import('../utils/jwt');

  const token = signAccessToken({ id: 'u-1', role: 'recruiter', companyId: 'c-1' });
  const req: Partial<Request> = { headers: { authorization: `Bearer ${token}` } };
  const err = await runMiddleware(authenticate, req);
  assert.equal(err, null);
  assert.deepEqual(req.user, { id: 'u-1', role: 'recruiter', companyId: 'c-1' });
});

test('requireRole enforces RBAC roles cleanly', async () => {
  const { requireRole } = await import('./auth');

  const unauthErr = await runMiddleware(requireRole('admin'), {});
  assert.ok(unauthErr instanceof HttpError && unauthErr.status === 401);

  const forbiddenErr = await runMiddleware(requireRole('admin', 'recruiter'), {
    user: { id: 'u-2', role: 'student', companyId: null },
  });
  assert.ok(forbiddenErr instanceof HttpError && forbiddenErr.status === 403);

  const okErr = await runMiddleware(requireRole('admin', 'recruiter'), {
    user: { id: 'u-3', role: 'recruiter', companyId: 'c-1' },
  });
  assert.equal(okErr, null);
});
