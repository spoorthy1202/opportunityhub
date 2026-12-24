import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { HttpError } from '../utils/errors';

process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/opportunityhub_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-16-chars';
process.env.UPLOAD_SIGNING_SECRET ??= 'test-upload-secret-at-least-16-chars';

test('key validators enforce strict staging vs confirmed and resume vs JD vs cgpa-docs prefix isolation', async () => {
  const {
    assertValidCgpaDocKey,
    assertValidConfirmedKey,
    assertValidJdKey,
    assertValidKey,
    assertValidResumeKey,
    assertValidStagingKey,
    downloadFilenameForKey,
    isCgpaDocKey,
    isJdKey,
    newCgpaDocKey,
    newJdKey,
    newResumeKey,
    newStagedCgpaDocKey,
    newStagedJdKey,
    newStagedResumeKey,
  } = await import('./storage');

  const resumeKey = newResumeKey(crypto.randomUUID());
  const stagedResumeKey = newStagedResumeKey(crypto.randomUUID());
  const jdKey = newJdKey(crypto.randomUUID());
  const stagedJdKey = newStagedJdKey(crypto.randomUUID());
  const cgpaDocKey = newCgpaDocKey(crypto.randomUUID());
  const stagedCgpaDocKey = newStagedCgpaDocKey(crypto.randomUUID());

  assert.doesNotThrow(() => assertValidKey(resumeKey));
  assert.doesNotThrow(() => assertValidKey(stagedResumeKey));
  assert.doesNotThrow(() => assertValidKey(jdKey));
  assert.doesNotThrow(() => assertValidKey(stagedJdKey));
  assert.doesNotThrow(() => assertValidKey(cgpaDocKey));
  assert.doesNotThrow(() => assertValidKey(stagedCgpaDocKey));

  assert.doesNotThrow(() => assertValidResumeKey(resumeKey));
  assert.doesNotThrow(() => assertValidJdKey(jdKey));
  assert.doesNotThrow(() => assertValidCgpaDocKey(cgpaDocKey));
  assert.doesNotThrow(() => assertValidStagingKey(stagedResumeKey));
  assert.doesNotThrow(() => assertValidStagingKey(stagedJdKey));
  assert.doesNotThrow(() => assertValidStagingKey(stagedCgpaDocKey));
  assert.doesNotThrow(() => assertValidConfirmedKey(resumeKey));
  assert.doesNotThrow(() => assertValidConfirmedKey(jdKey));
  assert.doesNotThrow(() => assertValidConfirmedKey(cgpaDocKey));

  assert.equal(isJdKey(jdKey), true);
  assert.equal(isJdKey(stagedJdKey), true);
  assert.equal(isJdKey(resumeKey), false);
  assert.equal(isCgpaDocKey(cgpaDocKey), true);
  assert.equal(isCgpaDocKey(stagedCgpaDocKey), true);
  assert.equal(isCgpaDocKey(resumeKey), false);
  assert.equal(downloadFilenameForKey(resumeKey), 'resume.pdf');
  assert.equal(downloadFilenameForKey(jdKey), 'job-description.pdf');
  assert.equal(downloadFilenameForKey(cgpaDocKey), 'cgpa-supporting-document.pdf');

  // Confirmed keys MUST be rejected as staging upload targets (prevents upload overwrite)
  assert.throws(() => assertValidStagingKey(resumeKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidStagingKey(jdKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidStagingKey(cgpaDocKey), (err) => err instanceof HttpError && err.status === 400);

  // Staging keys MUST be rejected as confirmed download targets
  assert.throws(() => assertValidConfirmedKey(stagedResumeKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidConfirmedKey(stagedJdKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidConfirmedKey(stagedCgpaDocKey), (err) => err instanceof HttpError && err.status === 400);

  // Cross-prefix isolation
  assert.throws(() => assertValidResumeKey(jdKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidResumeKey(cgpaDocKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidJdKey(resumeKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidJdKey(cgpaDocKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidCgpaDocKey(resumeKey), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => assertValidCgpaDocKey(jdKey), (err) => err instanceof HttpError && err.status === 400);

  for (const bad of [
    '../etc/passwd',
    'resumes/../../secret.pdf',
    'jds/../../secret.pdf',
    'staging/resumes/not-a-uuid/file.pdf',
    'resumes/not-a-uuid/file.pdf',
    'jds/not-a-uuid/file.pdf',
    'other/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002.pdf',
    'resumes/a/b.txt',
  ]) {
    assert.throws(() => assertValidKey(bad), (err) => err instanceof HttpError && err.status === 400);
  }
});

test('signed URLs verify method, key, expiry, and HMAC signature', async () => {
  const { createSignedUrl, newStagedResumeKey, verifySignature } = await import('./storage');

  const key = newStagedResumeKey(crypto.randomUUID());
  const signed = new URL(createSignedUrl('PUT', key, 120), 'http://localhost:4000');
  assert.equal(signed.pathname.endsWith('/uploads/file'), true);
  const expires = Number(signed.searchParams.get('expires'));
  const sig = String(signed.searchParams.get('sig'));

  assert.equal(verifySignature('PUT', key, expires, sig), true);
  assert.equal(verifySignature('GET', key, expires, sig), false);
  assert.equal(verifySignature('PUT', newStagedResumeKey(crypto.randomUUID()), expires, sig), false);
  assert.equal(verifySignature('PUT', key, expires - 10_000, sig), false);
  assert.equal(verifySignature('PUT', key, expires, '0'.repeat(sig.length)), false);
});

test('validatePdfBuffer and sanitizePdfFilename enforce magic bytes, configurable size cap, and safe filenames', async () => {
  const { newResumeKey, sanitizePdfFilename, validatePdfBuffer } = await import('./storage');

  assert.doesNotThrow(() => validatePdfBuffer(Buffer.from('%PDF-1.4\n%valid'), 1024));

  // Empty buffer -> 400 INVALID_PDF
  assert.throws(
    () => validatePdfBuffer(Buffer.alloc(0), 1024),
    (err) => err instanceof HttpError && err.status === 400 && err.code === 'INVALID_PDF'
  );

  // Oversized buffer -> 413 FILE_TOO_LARGE
  assert.throws(
    () => validatePdfBuffer(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2048)]), 1024),
    (err) => err instanceof HttpError && err.status === 413 && err.code === 'FILE_TOO_LARGE'
  );

  // Non-PDF magic bytes -> 400 INVALID_PDF
  assert.throws(
    () => validatePdfBuffer(Buffer.from('<html>not pdf</html>'), 1024),
    (err) => err instanceof HttpError && err.status === 400 && err.code === 'INVALID_PDF'
  );

  // Filename sanitization strips path traversal & unsafe characters
  const key = newResumeKey(crypto.randomUUID());
  assert.equal(sanitizePdfFilename('../../Asha Resume (2026).pdf', key), 'Asha_Resume__2026_.pdf');
  assert.equal(sanitizePdfFilename('   ', key), 'resume.pdf');
  assert.equal(sanitizePdfFilename('grades', key), 'grades.pdf');
});

test('parseEnv defaults to postgres storage, validates MAX_UPLOAD_MB, COOKIE_PATH, SameSite=none, and buildPgSslConfig', async () => {
  const { parseEnv } = await import('../config/env');
  const { buildPgSslConfig } = await import('../db/pool');

  const base: NodeJS.ProcessEnv = {
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    JWT_ACCESS_SECRET: '0123456789abcdef',
    JWT_REFRESH_SECRET: '0123456789abcdef',
    UPLOAD_SIGNING_SECRET: '0123456789abcdef',
  };

  // Defaults to postgres storage and 4 MB upload cap (safe under Vercel's 4.5 MB proxy limit)
  const defaults = parseEnv(base);
  assert.equal(defaults.STORAGE_PROVIDER, 'postgres');
  assert.equal(defaults.MAX_UPLOAD_MB, 4);
  assert.equal(defaults.COOKIE_PATH, '/auth');

  // Supports relative Vercel proxy PUBLIC_API_URL=/api & custom COOKIE_PATH=/api/auth
  const proxied = parseEnv({
    ...base,
    STORAGE_PROVIDER: 'postgres',
    PUBLIC_API_URL: '/api',
    COOKIE_PATH: '/api/auth',
    MAX_UPLOAD_MB: '4',
  });
  assert.equal(proxied.PUBLIC_API_URL, '/api');
  assert.equal(proxied.COOKIE_PATH, '/api/auth');

  // Rejects unsupported 's3' provider and out-of-range MAX_UPLOAD_MB
  assert.throws(() => parseEnv({ ...base, STORAGE_PROVIDER: 's3' }));
  assert.throws(() => parseEnv({ ...base, MAX_UPLOAD_MB: '0' }));
  assert.throws(() => parseEnv({ ...base, MAX_UPLOAD_MB: '25' }));

  // SameSite=none with COOKIE_SECURE=false rejected
  assert.throws(() => parseEnv({ ...base, COOKIE_SAME_SITE: 'none', COOKIE_SECURE: 'false' }));

  // TLS modes
  assert.equal(buildPgSslConfig({ DATABASE_SSL: 'disable', DATABASE_SSL_CA_PATH: undefined }), false);
  assert.deepEqual(buildPgSslConfig({ DATABASE_SSL: 'require', DATABASE_SSL_CA_PATH: undefined }), {
    rejectUnauthorized: false,
  });
  assert.deepEqual(buildPgSslConfig({ DATABASE_SSL: 'verify-full', DATABASE_SSL_CA_PATH: undefined }), {
    rejectUnauthorized: true,
  });
});
