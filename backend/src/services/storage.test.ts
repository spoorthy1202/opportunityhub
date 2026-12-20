import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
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

test('local signed URLs verify method, key, expiry, and signature', async () => {
  const { createSignedUrl, newStagedResumeKey, verifySignature } = await import('./storage');

  const key = newStagedResumeKey(crypto.randomUUID());
  const signed = new URL(createSignedUrl('PUT', key, 120));
  const expires = Number(signed.searchParams.get('expires'));
  const sig = String(signed.searchParams.get('sig'));

  assert.equal(verifySignature('PUT', key, expires, sig), true);
  assert.equal(verifySignature('GET', key, expires, sig), false);
  assert.equal(verifySignature('PUT', newStagedResumeKey(crypto.randomUUID()), expires, sig), false);
  assert.equal(verifySignature('PUT', key, expires - 10_000, sig), false);
  assert.equal(verifySignature('PUT', key, expires, '0'.repeat(sig.length)), false);
});

test('[MOCKED S3] presigned PUT uses IfNoneMatch:* on staging keys only and presigned GET sets inline PDF headers', async () => {
  const { createS3Adapter, newJdKey, newResumeKey, newStagedResumeKey } = await import('./storage');

  const presignedCommands: Array<{ cmd: unknown; expiresIn: number }> = [];
  const adapter = createS3Adapter({
    bucket: 'test-oh-bucket',
    client: { send: async () => ({}) },
    presign: async (_client, cmd, opts) => {
      presignedCommands.push({ cmd, expiresIn: opts.expiresIn });
      return 'https://s3.mock.local/presigned';
    },
  });

  const userId = crypto.randomUUID();
  const staged = newStagedResumeKey(userId);
  const putRes = await adapter.createSignedUpload(staged, 300);
  assert.equal(putRes.uploadUrl, 'https://s3.mock.local/presigned');
  assert.deepEqual(putRes.headers, {
    'Content-Type': 'application/pdf',
    'If-None-Match': '*',
  });
  const putCmd = presignedCommands[0].cmd as PutObjectCommand;
  assert.ok(putCmd instanceof PutObjectCommand);
  assert.equal(putCmd.input.Bucket, 'test-oh-bucket');
  assert.equal(putCmd.input.Key, staged);
  assert.equal(putCmd.input.IfNoneMatch, '*');

  // Confirmed keys MUST NOT be presigned for PUT
  await assert.rejects(
    () => adapter.createSignedUpload(newResumeKey(userId), 300),
    (err) => err instanceof HttpError && err.status === 400
  );

  // Confirmed JD GET sets job-description.pdf & no-store headers
  const jdKey = newJdKey(crypto.randomUUID());
  await adapter.createSignedDownloadUrl(jdKey, 120);
  const getCmd = presignedCommands[1].cmd as GetObjectCommand;
  assert.ok(getCmd instanceof GetObjectCommand);
  assert.equal(getCmd.input.ResponseContentDisposition, 'inline; filename="job-description.pdf"');
  assert.equal(getCmd.input.ResponseCacheControl, 'private, no-store');
});

test('[MOCKED S3] promoteStagedPdf pins ETag across Head -> Range Get -> Copy and rejects 412 race, >5MB, and non-PDF', async () => {
  const { MAX_PDF_BYTES, createS3Adapter, newResumeKey, newStagedResumeKey } = await import('./storage');

  const userId = crypto.randomUUID();
  const staged = newStagedResumeKey(userId);
  const target = newResumeKey(userId);

  // 1. Happy path: HeadObject -> GetObject(Range + IfMatch) -> CopyObject(CopySourceIfMatch) -> DeleteObject(staging)
  const sent: unknown[] = [];
  const okAdapter = createS3Adapter({
    bucket: 'test-oh-bucket',
    client: {
      send: async (cmd: unknown) => {
        sent.push(cmd);
        if (cmd instanceof HeadObjectCommand) return { ContentLength: 1024, ETag: '"etag-v1"' };
        if (cmd instanceof GetObjectCommand) return { Body: Buffer.from('%PDF') };
        return {};
      },
    },
    presign: async () => 'https://s3.mock.local/unused',
  });

  const promoted = await okAdapter.promoteStagedPdf(staged, target);
  assert.equal(promoted, target);
  assert.ok(sent[0] instanceof HeadObjectCommand);
  assert.ok(sent[1] instanceof GetObjectCommand);
  assert.equal((sent[1] as GetObjectCommand).input.Range, 'bytes=0-3');
  assert.equal((sent[1] as GetObjectCommand).input.IfMatch, '"etag-v1"');
  assert.ok(sent[2] instanceof CopyObjectCommand);
  assert.equal((sent[2] as CopyObjectCommand).input.CopySourceIfMatch, '"etag-v1"');
  assert.equal((sent[2] as CopyObjectCommand).input.Key, target);
  assert.ok(sent[3] instanceof DeleteObjectCommand);
  assert.equal((sent[3] as DeleteObjectCommand).input.Key, staged);

  // 2. Concurrent overwrite race during CopyObject -> S3 412 PreconditionFailed maps to 409 Conflict
  const raceAdapter = createS3Adapter({
    bucket: 'test-oh-bucket',
    client: {
      send: async (cmd: unknown) => {
        if (cmd instanceof HeadObjectCommand) return { ContentLength: 1024, ETag: '"etag-v1"' };
        if (cmd instanceof GetObjectCommand) return { Body: Buffer.from('%PDF') };
        if (cmd instanceof CopyObjectCommand) {
          const err: any = new Error('PreconditionFailed');
          err.name = 'PreconditionFailed';
          err.$metadata = { httpStatusCode: 412 };
          throw err;
        }
        return {};
      },
    },
    presign: async () => 'https://s3.mock.local/unused',
  });
  await assert.rejects(
    () => raceAdapter.promoteStagedPdf(staged, target),
    (err) => err instanceof HttpError && err.status === 409
  );

  // 3. Oversized file (> 5 MB) rejected with 413 FILE_TOO_LARGE
  const bigAdapter = createS3Adapter({
    bucket: 'test-oh-bucket',
    client: {
      send: async (cmd: unknown) => {
        if (cmd instanceof HeadObjectCommand) return { ContentLength: MAX_PDF_BYTES + 1, ETag: '"etag-big"' };
        return {};
      },
    },
    presign: async () => 'https://s3.mock.local/unused',
  });
  await assert.rejects(
    () => bigAdapter.promoteStagedPdf(staged, target),
    (err) => err instanceof HttpError && err.status === 413 && err.code === 'FILE_TOO_LARGE'
  );

  // 4. Non-PDF magic bytes rejected with 400 INVALID_PDF
  const badMagicAdapter = createS3Adapter({
    bucket: 'test-oh-bucket',
    client: {
      send: async (cmd: unknown) => {
        if (cmd instanceof HeadObjectCommand) return { ContentLength: 200, ETag: '"etag-html"' };
        if (cmd instanceof GetObjectCommand) return { Body: Buffer.from('<htm') };
        return {};
      },
    },
    presign: async () => 'https://s3.mock.local/unused',
  });
  await assert.rejects(
    () => badMagicAdapter.promoteStagedPdf(staged, target),
    (err) => err instanceof HttpError && err.status === 400 && err.code === 'INVALID_PDF'
  );

  // 5. Unexpected S3 outage maps to 503 STORAGE_UNAVAILABLE
  const outageAdapter = createS3Adapter({
    bucket: 'test-oh-bucket',
    client: {
      send: async () => {
        const err: any = new Error('NetworkingError');
        err.$metadata = { httpStatusCode: 503 };
        throw err;
      },
    },
    presign: async () => 'https://s3.mock.local/unused',
  });
  await assert.rejects(
    () => outageAdapter.promoteStagedPdf(staged, target),
    (err) => err instanceof HttpError && err.status === 503 && err.code === 'STORAGE_UNAVAILABLE'
  );
});

test('parseEnv enforces S3 config, SameSite=none + Secure invariant, and buildPgSslConfig modes', async () => {
  const { parseEnv } = await import('../config/env');
  const { buildPgSslConfig } = await import('../db/pool');

  const base: NodeJS.ProcessEnv = {
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    JWT_ACCESS_SECRET: '0123456789abcdef',
    JWT_REFRESH_SECRET: '0123456789abcdef',
    UPLOAD_SIGNING_SECRET: '0123456789abcdef',
  };

  // S3 requires AWS_REGION and S3_BUCKET
  assert.throws(() => parseEnv({ ...base, STORAGE_PROVIDER: 's3' }));
  const s3Cfg = parseEnv({
    ...base,
    STORAGE_PROVIDER: 's3',
    AWS_REGION: 'ap-south-1',
    S3_BUCKET: 'oh-prod-pdfs',
    DATABASE_SSL: 'verify-full',
  });
  assert.equal(s3Cfg.STORAGE_PROVIDER, 's3');
  assert.equal(s3Cfg.S3_BUCKET, 'oh-prod-pdfs');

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
