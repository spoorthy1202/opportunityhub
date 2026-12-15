import test from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import { HttpError } from '../utils/errors';

process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/opportunityhub_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-16-chars';
process.env.UPLOAD_SIGNING_SECRET ??= 'test-upload-secret-at-least-16-chars';

function makeReq(headers: Record<string, string | undefined>): Request {
  const lower = Object.fromEntries(
    Object.entries(headers)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k.toLowerCase(), v as string])
  );
  return {
    get(name: string) {
      return lower[name.toLowerCase()];
    },
  } as unknown as Request;
}

function runMw(mw: (req: Request, res: Response, next: NextFunction) => void, req: Request) {
  return new Promise<unknown>((resolve) => {
    mw(req, {} as Response, (err?: unknown) => resolve(err ?? null));
  });
}

test('rejects untrusted Origin even when X-Requested-With header is present', async () => {
  const { createTrustedOriginMiddleware, CSRF_HEADER_NAME, CSRF_HEADER_VALUE } = await import('./csrf');
  const mw = createTrustedOriginMiddleware({ trustedOrigin: 'https://app.example.com', enforceHeaderWithoutOrigin: true });

  const err = await runMw(
    mw,
    makeReq({
      Origin: 'https://evil.example.com',
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    })
  );
  assert.ok(err instanceof HttpError && err.status === 403);
});

test('rejects malformed Origin or untrusted Referer parsed origin', async () => {
  const { createTrustedOriginMiddleware, CSRF_HEADER_NAME, CSRF_HEADER_VALUE } = await import('./csrf');
  const mw = createTrustedOriginMiddleware({ trustedOrigin: 'https://app.example.com', enforceHeaderWithoutOrigin: true });

  const badOrigin = await runMw(mw, makeReq({ Origin: 'null' }));
  assert.ok(badOrigin instanceof HttpError && badOrigin.status === 403);

  const badReferer = await runMw(
    mw,
    makeReq({
      Referer: 'https://app.example.com.evil.test/login',
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    })
  );
  assert.ok(badReferer instanceof HttpError && badReferer.status === 403);
});

test('accepts matching Origin or Referer with matching parsed origin', async () => {
  const { createTrustedOriginMiddleware } = await import('./csrf');
  const mw = createTrustedOriginMiddleware({ trustedOrigin: 'https://app.example.com', enforceHeaderWithoutOrigin: true });

  assert.equal(await runMw(mw, makeReq({ Origin: 'https://app.example.com' })), null);
  assert.equal(await runMw(mw, makeReq({ Referer: 'https://app.example.com/student?page=2' })), null);
});

test('enforces custom-header fallback when Origin and Referer are both absent in production mode', async () => {
  const { createTrustedOriginMiddleware, CSRF_HEADER_NAME, CSRF_HEADER_VALUE } = await import('./csrf');
  const prodMw = createTrustedOriginMiddleware({
    trustedOrigin: 'https://app.example.com',
    enforceHeaderWithoutOrigin: true,
  });

  const missingHeader = await runMw(prodMw, makeReq({}));
  assert.ok(missingHeader instanceof HttpError && missingHeader.status === 403);

  const wrongHeader = await runMw(prodMw, makeReq({ [CSRF_HEADER_NAME]: 'OtherClient' }));
  assert.ok(wrongHeader instanceof HttpError && wrongHeader.status === 403);

  const validHeader = await runMw(prodMw, makeReq({ [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE }));
  assert.equal(validHeader, null);

  // Non-production mode allows headerless non-browser calls when Origin/Referer are absent.
  const devMw = createTrustedOriginMiddleware({
    trustedOrigin: 'http://localhost:3000',
    enforceHeaderWithoutOrigin: false,
  });
  assert.equal(await runMw(devMw, makeReq({})), null);
});
