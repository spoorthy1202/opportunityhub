import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { HttpError } from '../utils/errors';

process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/opportunityhub_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-16-chars';
process.env.UPLOAD_SIGNING_SECRET ??= 'test-upload-secret-at-least-16-chars';

test('assertValidKey rejects path traversal and non-PDF keys', async () => {
  const { assertValidKey, newResumeKey } = await import('./storage');

  const valid = newResumeKey(crypto.randomUUID());
  assert.doesNotThrow(() => assertValidKey(valid));

  for (const bad of ['../etc/passwd', 'resumes/../../secret.pdf', 'resumes/not-a-uuid/file.pdf', 'resumes/a/b.txt']) {
    assert.throws(() => assertValidKey(bad), (err) => err instanceof HttpError && err.status === 400);
  }
});

test('signed URLs verify method, key, expiry, and signature', async () => {
  const { createSignedUrl, newResumeKey, verifySignature } = await import('./storage');

  const key = newResumeKey(crypto.randomUUID());
  const signed = new URL(createSignedUrl('PUT', key, 120));
  const expires = Number(signed.searchParams.get('expires'));
  const sig = String(signed.searchParams.get('sig'));

  assert.equal(verifySignature('PUT', key, expires, sig), true);
  assert.equal(verifySignature('GET', key, expires, sig), false);
  assert.equal(verifySignature('PUT', newResumeKey(crypto.randomUUID()), expires, sig), false);
  assert.equal(verifySignature('PUT', key, expires - 10_000, sig), false);
  assert.equal(verifySignature('PUT', key, expires, '0'.repeat(sig.length)), false);
});
