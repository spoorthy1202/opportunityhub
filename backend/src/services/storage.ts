import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env';
import {
  HttpError,
  badRequest,
  conflict,
  payloadTooLarge,
  serviceUnavailable,
} from '../utils/errors';

/**
 * Dual-provider PDF storage supporting:
 *  - `local` (default for local dev & CI): HMAC-signed local disk routes with atomic write-once (`wx`).
 *  - `s3` (AWS/S3-compatible production): S3 presigned URLs via `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`.
 *
 * Strictly isolated document prefixes:
 *  - Resumes:           `staging/resumes/<studentId>/<uuid>.pdf` -> `resumes/<studentId>/<uuid>.pdf`
 *  - Job Descriptions:  `staging/jds/<companyId>/<uuid>.pdf`     -> `jds/<companyId>/<uuid>.pdf`
 *  - CGPA Support Docs: `staging/cgpa-docs/<studentId>/<uuid>.pdf` -> `cgpa-docs/<studentId>/<uuid>.pdf`
 *
 * Upload immutability & verification-race protection:
 *  1. Presigned PUT URLs are ONLY ever issued for temporary `staging/*` keys.
 *  2. On S3, presigned PUT signs `IfNoneMatch: '*'` (write-once) AND promotion pins the
 *     exact `ETag` across `HeadObject` -> `GetObject(Range: 'bytes=0-3', IfMatch: etag)`
 *     -> `CopyObject(CopySourceIfMatch: etag)` into a fresh immutable confirmed key.
 *     On local storage, `PUT /uploads/local` uses atomic `wx` exclusive creation (`409` on reuse).
 */
export type Method = 'PUT' | 'GET';

export const MAX_PDF_BYTES = 5 * 1024 * 1024;

const CONFIRMED_RESUME_PATTERN = /^resumes\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;
const STAGING_RESUME_PATTERN = /^staging\/resumes\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;
const CONFIRMED_JD_PATTERN = /^jds\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;
const STAGING_JD_PATTERN = /^staging\/jds\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;
const CONFIRMED_CGPA_DOC_PATTERN = /^cgpa-docs\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;
const STAGING_CGPA_DOC_PATTERN = /^staging\/cgpa-docs\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;

export function isConfirmedResumeKey(key: string): boolean {
  return CONFIRMED_RESUME_PATTERN.test(key);
}

export function isStagedResumeKey(key: string): boolean {
  return STAGING_RESUME_PATTERN.test(key);
}

export function isConfirmedJdKey(key: string): boolean {
  return CONFIRMED_JD_PATTERN.test(key);
}

export function isStagedJdKey(key: string): boolean {
  return STAGING_JD_PATTERN.test(key);
}

export function isJdKey(key: string): boolean {
  return CONFIRMED_JD_PATTERN.test(key) || STAGING_JD_PATTERN.test(key);
}

export function isConfirmedCgpaDocKey(key: string): boolean {
  return CONFIRMED_CGPA_DOC_PATTERN.test(key);
}

export function isStagedCgpaDocKey(key: string): boolean {
  return STAGING_CGPA_DOC_PATTERN.test(key);
}

export function isCgpaDocKey(key: string): boolean {
  return CONFIRMED_CGPA_DOC_PATTERN.test(key) || STAGING_CGPA_DOC_PATTERN.test(key);
}

export function downloadFilenameForKey(key: string): string {
  if (isJdKey(key)) return 'job-description.pdf';
  if (isCgpaDocKey(key)) return 'cgpa-supporting-document.pdf';
  return 'resume.pdf';
}

export function assertValidResumeKey(key: string) {
  if (!CONFIRMED_RESUME_PATTERN.test(key)) throw badRequest('Invalid resume file key');
}

export function assertValidStagedResumeKey(key: string) {
  if (!STAGING_RESUME_PATTERN.test(key)) throw badRequest('Invalid staged resume file key');
}

export function assertValidJdKey(key: string) {
  if (!CONFIRMED_JD_PATTERN.test(key)) throw badRequest('Invalid job description file key');
}

export function assertValidStagedJdKey(key: string) {
  if (!STAGING_JD_PATTERN.test(key)) throw badRequest('Invalid staged job description file key');
}

export function assertValidCgpaDocKey(key: string) {
  if (!CONFIRMED_CGPA_DOC_PATTERN.test(key)) throw badRequest('Invalid supporting document file key');
}

export function assertValidStagedCgpaDocKey(key: string) {
  if (!STAGING_CGPA_DOC_PATTERN.test(key)) throw badRequest('Invalid staged supporting document file key');
}

export function assertValidStagingKey(key: string) {
  if (
    !STAGING_RESUME_PATTERN.test(key) &&
    !STAGING_JD_PATTERN.test(key) &&
    !STAGING_CGPA_DOC_PATTERN.test(key)
  ) {
    throw badRequest('Invalid staging upload key');
  }
}

export function assertValidConfirmedKey(key: string) {
  if (
    !CONFIRMED_RESUME_PATTERN.test(key) &&
    !CONFIRMED_JD_PATTERN.test(key) &&
    !CONFIRMED_CGPA_DOC_PATTERN.test(key)
  ) {
    throw badRequest('Invalid confirmed file key');
  }
}

export function assertValidKey(key: string) {
  if (
    !CONFIRMED_RESUME_PATTERN.test(key) &&
    !STAGING_RESUME_PATTERN.test(key) &&
    !CONFIRMED_JD_PATTERN.test(key) &&
    !STAGING_JD_PATTERN.test(key) &&
    !CONFIRMED_CGPA_DOC_PATTERN.test(key) &&
    !STAGING_CGPA_DOC_PATTERN.test(key)
  ) {
    throw badRequest('Invalid file key');
  }
}

export function newResumeKey(userId: string) {
  return `resumes/${userId}/${crypto.randomUUID()}.pdf`;
}

export function newStagedResumeKey(userId: string) {
  return `staging/resumes/${userId}/${crypto.randomUUID()}.pdf`;
}

export function newJdKey(companyId: string) {
  return `jds/${companyId}/${crypto.randomUUID()}.pdf`;
}

export function newStagedJdKey(companyId: string) {
  return `staging/jds/${companyId}/${crypto.randomUUID()}.pdf`;
}

export function newCgpaDocKey(userId: string) {
  return `cgpa-docs/${userId}/${crypto.randomUUID()}.pdf`;
}

export function newStagedCgpaDocKey(userId: string) {
  return `staging/cgpa-docs/${userId}/${crypto.randomUUID()}.pdf`;
}

function sign(method: Method, key: string, expires: number) {
  return crypto
    .createHmac('sha256', env.UPLOAD_SIGNING_SECRET)
    .update(`${method}:${key}:${expires}`)
    .digest('hex');
}

export function createSignedUrl(method: Method, key: string, ttlSeconds = 300) {
  assertValidKey(key);
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = sign(method, key, expires);
  const qs = new URLSearchParams({ key, expires: String(expires), sig });
  return `${env.PUBLIC_API_URL}/uploads/local?${qs.toString()}`;
}

export function verifySignature(method: Method, key: string, expires: number, sig: string) {
  if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(sign(method, key, expires));
  const given = Buffer.from(sig);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

export function filePathFor(key: string) {
  assertValidKey(key);
  return path.resolve(env.UPLOAD_DIR, key);
}

/**
 * Atomic exclusive write for local staging uploads.
 * Rejects reusing a previously used staging key with `409 Conflict`.
 */
export function saveStagedFileOnce(key: string, data: Buffer) {
  assertValidStagingKey(key);
  const p = filePathFor(key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  try {
    fs.writeFileSync(p, data, { flag: 'wx' });
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw conflict('Upload URL has already been used');
    }
    throw err;
  }
}

export function saveFile(key: string, data: Buffer) {
  const p = filePathFor(key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

export const fileExists = (key: string) => fs.existsSync(filePathFor(key));

/* ---- S3 Adapter (injectable client + presigner for clean unit testing) ---- */

export interface S3LikeClient {
  send(command: unknown): Promise<any>;
}

export type PresignFn = (
  client: S3LikeClient,
  command: unknown,
  options: { expiresIn: number }
) => Promise<string>;

export interface S3StorageDeps {
  bucket: string;
  client: S3LikeClient;
  presign: PresignFn;
}

let cachedS3Deps: S3StorageDeps | null = null;

function getS3Deps(): S3StorageDeps {
  if (cachedS3Deps) return cachedS3Deps;
  if (!env.S3_BUCKET || !env.AWS_REGION) {
    throw serviceUnavailable('Document storage is not configured', 'STORAGE_UNAVAILABLE');
  }
  const client = new S3Client({
    region: env.AWS_REGION,
    ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
    ...(env.S3_FORCE_PATH_STYLE ? { forcePathStyle: true } : {}),
  });
  cachedS3Deps = {
    bucket: env.S3_BUCKET,
    client,
    presign: (c, cmd, opts) => getSignedUrl(c as S3Client, cmd as any, opts),
  };
  return cachedS3Deps;
}

async function readBodyBytes(body: any): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof body.transformToByteArray === 'function') {
    return Buffer.from(await body.transformToByteArray());
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function isS3NotFound(err: any): boolean {
  const code = err?.name ?? err?.Code ?? err?.code;
  const status = err?.$metadata?.httpStatusCode;
  return status === 404 || code === 'NotFound' || code === 'NoSuchKey';
}

function isS3PreconditionFailed(err: any): boolean {
  const code = err?.name ?? err?.Code ?? err?.code;
  const status = err?.$metadata?.httpStatusCode;
  return status === 412 || code === 'PreconditionFailed';
}

function mapUnexpectedStorageError(err: unknown): never {
  if (err instanceof HttpError) throw err;
  throw serviceUnavailable(
    'Document storage is temporarily unavailable; please try again shortly',
    'STORAGE_UNAVAILABLE'
  );
}

function encodeCopySource(bucket: string, key: string): string {
  return `${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

export function createS3Adapter(deps: S3StorageDeps) {
  return {
    async createSignedUpload(stagingKey: string, ttlSeconds = 300) {
      assertValidStagingKey(stagingKey);
      const cmd = new PutObjectCommand({
        Bucket: deps.bucket,
        Key: stagingKey,
        ContentType: 'application/pdf',
        IfNoneMatch: '*',
      });
      try {
        const uploadUrl = await deps.presign(deps.client, cmd, { expiresIn: ttlSeconds });
        return {
          uploadUrl,
          headers: {
            'Content-Type': 'application/pdf',
            'If-None-Match': '*',
          },
        };
      } catch (err) {
        mapUnexpectedStorageError(err);
      }
    },

    async createSignedDownloadUrl(confirmedKey: string, ttlSeconds = 120) {
      assertValidConfirmedKey(confirmedKey);
      const filename = downloadFilenameForKey(confirmedKey);
      const cmd = new GetObjectCommand({
        Bucket: deps.bucket,
        Key: confirmedKey,
        ResponseContentType: 'application/pdf',
        ResponseContentDisposition: `inline; filename="${filename}"`,
        ResponseCacheControl: 'private, no-store',
      });
      try {
        return await deps.presign(deps.client, cmd, { expiresIn: ttlSeconds });
      } catch (err) {
        mapUnexpectedStorageError(err);
      }
    },

    async confirmedFileExists(confirmedKey: string): Promise<boolean> {
      assertValidConfirmedKey(confirmedKey);
      try {
        await deps.client.send(
          new HeadObjectCommand({ Bucket: deps.bucket, Key: confirmedKey })
        );
        return true;
      } catch (err) {
        if (isS3NotFound(err)) return false;
        mapUnexpectedStorageError(err);
      }
    },

    /**
     * ETag-pinned verification & atomic promotion from `staging/*` -> immutable confirmed key.
     * Prevents both non-PDF uploads and concurrent overwrite races during verification.
     */
    async promoteStagedPdf(stagingKey: string, targetConfirmedKey: string): Promise<string> {
      assertValidStagingKey(stagingKey);
      assertValidConfirmedKey(targetConfirmedKey);

      let head: any;
      try {
        head = await deps.client.send(
          new HeadObjectCommand({ Bucket: deps.bucket, Key: stagingKey })
        );
      } catch (err) {
        if (isS3NotFound(err)) throw badRequest('File was not uploaded');
        mapUnexpectedStorageError(err);
      }

      const contentLength = Number(head?.ContentLength ?? 0);
      const etag = typeof head?.ETag === 'string' && head.ETag.length > 0 ? head.ETag : null;
      if (!etag) throw badRequest('Uploaded file could not be verified');
      if (contentLength <= 0) throw badRequest('Uploaded file is empty', undefined, 'INVALID_PDF');
      if (contentLength > MAX_PDF_BYTES) {
        throw payloadTooLarge('Uploaded PDF exceeds the 5 MB size limit', 'FILE_TOO_LARGE');
      }

      let getRes: any;
      try {
        getRes = await deps.client.send(
          new GetObjectCommand({
            Bucket: deps.bucket,
            Key: stagingKey,
            Range: 'bytes=0-3',
            IfMatch: etag,
          })
        );
      } catch (err) {
        if (isS3PreconditionFailed(err)) {
          throw conflict('Uploaded file changed during verification; please upload again');
        }
        if (isS3NotFound(err)) throw badRequest('File was not uploaded');
        mapUnexpectedStorageError(err);
      }

      const magic = await readBodyBytes(getRes?.Body);
      if (magic.subarray(0, 4).toString() !== '%PDF') {
        throw badRequest('File is not a valid PDF', undefined, 'INVALID_PDF');
      }

      try {
        await deps.client.send(
          new CopyObjectCommand({
            Bucket: deps.bucket,
            Key: targetConfirmedKey,
            CopySource: encodeCopySource(deps.bucket, stagingKey),
            CopySourceIfMatch: etag,
            MetadataDirective: 'REPLACE',
            ContentType: 'application/pdf',
          })
        );
      } catch (err) {
        if (isS3PreconditionFailed(err)) {
          throw conflict('Uploaded file changed during confirmation; please upload again');
        }
        mapUnexpectedStorageError(err);
      }

      // Best-effort cleanup of the consumed temporary staging object.
      // Confirmed prefixes (`resumes/*`, `jds/*`, `cgpa-docs/*`) are never deleted.
      try {
        await deps.client.send(
          new DeleteObjectCommand({ Bucket: deps.bucket, Key: stagingKey })
        );
      } catch {
        // Ignored; staging lifecycle policy cleans up any leftovers.
      }

      return targetConfirmedKey;
    },
  };
}

export async function createSignedUpload(
  stagingKey: string,
  ttlSeconds = 300
): Promise<{ uploadUrl: string; headers: Record<string, string> }> {
  assertValidStagingKey(stagingKey);
  if (env.STORAGE_PROVIDER === 's3') {
    return createS3Adapter(getS3Deps()).createSignedUpload(stagingKey, ttlSeconds);
  }
  return {
    uploadUrl: createSignedUrl('PUT', stagingKey, ttlSeconds),
    headers: { 'Content-Type': 'application/pdf' },
  };
}

export async function createSignedDownloadUrl(
  confirmedKey: string,
  ttlSeconds = 120
): Promise<string> {
  assertValidConfirmedKey(confirmedKey);
  if (env.STORAGE_PROVIDER === 's3') {
    return createS3Adapter(getS3Deps()).createSignedDownloadUrl(confirmedKey, ttlSeconds);
  }
  return createSignedUrl('GET', confirmedKey, ttlSeconds);
}

export async function confirmedFileExists(confirmedKey: string): Promise<boolean> {
  assertValidConfirmedKey(confirmedKey);
  if (env.STORAGE_PROVIDER === 's3') {
    return createS3Adapter(getS3Deps()).confirmedFileExists(confirmedKey);
  }
  return fs.existsSync(filePathFor(confirmedKey));
}

export async function promoteStagedPdf(
  stagingKey: string,
  targetConfirmedKey: string
): Promise<string> {
  assertValidStagingKey(stagingKey);
  assertValidConfirmedKey(targetConfirmedKey);

  if (env.STORAGE_PROVIDER === 's3') {
    return createS3Adapter(getS3Deps()).promoteStagedPdf(stagingKey, targetConfirmedKey);
  }

  const srcPath = filePathFor(stagingKey);
  if (!fs.existsSync(srcPath)) throw badRequest('File was not uploaded');
  const data = fs.readFileSync(srcPath);
  if (data.length === 0) throw badRequest('Uploaded file is empty', undefined, 'INVALID_PDF');
  if (data.length > MAX_PDF_BYTES) {
    throw payloadTooLarge('Uploaded PDF exceeds the 5 MB size limit', 'FILE_TOO_LARGE');
  }
  if (data.subarray(0, 4).toString() !== '%PDF') {
    throw badRequest('File is not a valid PDF', undefined, 'INVALID_PDF');
  }

  const dstPath = filePathFor(targetConfirmedKey);
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  try {
    fs.writeFileSync(dstPath, data, { flag: 'wx' });
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      throw conflict('Target file key already exists');
    }
    throw err;
  }

  // Consume temporary staging file so the same staging key cannot be re-promoted
  try {
    fs.unlinkSync(srcPath);
  } catch {
    // Ignore best-effort cleanup failure
  }

  return targetConfirmedKey;
}
