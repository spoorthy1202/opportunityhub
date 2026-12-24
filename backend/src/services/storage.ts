import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import { query, queryOne, withTx } from '../db/pool';
import {
  badRequest,
  conflict,
  isPgUniqueViolation,
  payloadTooLarge,
} from '../utils/errors';

/**
 * Dual-provider PDF storage supporting:
 *  - `postgres` (default & production): Persistent binary `BYTEA` storage in `stored_files`
 *    (never Base64; ordinary metadata/listing queries never load binary payloads).
 *  - `local` (optional local-disk dev fallback): HMAC-signed local disk storage with atomic `wx`.
 *
 * Strictly isolated document prefixes:
 *  - Resumes:           `staging/resumes/<studentId>/<uuid>.pdf`   -> `resumes/<studentId>/<uuid>.pdf`
 *  - Job Descriptions:  `staging/jds/<companyId>/<uuid>.pdf`       -> `jds/<companyId>/<uuid>.pdf`
 *  - CGPA Support Docs: `staging/cgpa-docs/<studentId>/<uuid>.pdf` -> `cgpa-docs/<studentId>/<uuid>.pdf`
 *
 * Upload immutability & race protection:
 *  1. Signed PUT URLs are ONLY ever issued for temporary `staging/*` keys.
 *  2. Staging writes are write-once (UNIQUE `file_key` in PostgreSQL / `wx` on local disk -> `409` on reuse).
 *  3. Promotion validates size + `%PDF` magic bytes and atomically renames the staged row into a fresh
 *     immutable confirmed key (`is_staged = false`). Confirmed rows are never overwritten or deleted so
 *     historical application snapshots remain permanently intact.
 */
export type Method = 'PUT' | 'GET';

export const MAX_PDF_BYTES = Math.round(env.MAX_UPLOAD_MB * 1024 * 1024);

export function getMaxPdfBytes(): number {
  return MAX_PDF_BYTES;
}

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

export function sanitizePdfFilename(raw: string | undefined, fallbackKey: string): string {
  const fallback = downloadFilenameForKey(fallbackKey);
  if (!raw || typeof raw !== 'string') return fallback;
  const base = path.basename(raw.trim()).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (base.length === 0 || base.length > 120) return fallback;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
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

/** Validates PDF payload bounds and `%PDF` magic header bytes. */
export function validatePdfBuffer(data: Buffer, maxBytes = getMaxPdfBytes()): void {
  if (!Buffer.isBuffer(data) || data.length === 0) {
    throw badRequest('Uploaded file is empty', undefined, 'INVALID_PDF');
  }
  if (data.length > maxBytes) {
    const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw payloadTooLarge(`Uploaded PDF exceeds the ${mb} MB size limit`, 'FILE_TOO_LARGE');
  }
  if (data.subarray(0, 4).toString('utf8') !== '%PDF') {
    throw badRequest('File is not a valid PDF', undefined, 'INVALID_PDF');
  }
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
  const base = env.PUBLIC_API_URL.replace(/\/+$/, '');
  return `${base}/uploads/file?${qs.toString()}`;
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

export interface StoredFileBinary {
  content: Buffer;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Atomic write-once storage for staging uploads.
 * Rejects reusing a previously used staging key with `409 Conflict`.
 */
export async function saveStagedFileOnce(
  key: string,
  data: Buffer,
  rawFilename?: string
): Promise<void> {
  assertValidStagingKey(key);
  validatePdfBuffer(data);

  if (env.STORAGE_PROVIDER === 'postgres') {
    const filename = sanitizePdfFilename(rawFilename, key);
    try {
      await query(
        `INSERT INTO stored_files (file_key, filename, mime_type, size_bytes, content, is_staged)
         VALUES ($1, $2, 'application/pdf', $3, $4, true)`,
        [key, filename, data.length, data]
      );
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflict('Upload URL has already been used');
      }
      throw err;
    }
    return;
  }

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

export async function createSignedUpload(
  stagingKey: string,
  ttlSeconds = 300
): Promise<{ uploadUrl: string; headers: Record<string, string> }> {
  assertValidStagingKey(stagingKey);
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
  return createSignedUrl('GET', confirmedKey, ttlSeconds);
}

/** Lightweight existence check — never fetches binary `BYTEA` payload. */
export async function confirmedFileExists(confirmedKey: string): Promise<boolean> {
  assertValidConfirmedKey(confirmedKey);
  if (env.STORAGE_PROVIDER === 'postgres') {
    const row = await queryOne<{ exists: number }>(
      `SELECT 1 AS exists FROM stored_files WHERE file_key = $1 AND is_staged = false`,
      [confirmedKey]
    );
    return Boolean(row);
  }
  return fs.existsSync(filePathFor(confirmedKey));
}

/**
 * Fetches binary PDF content for an already-authorized confirmed key.
 * Only called by the signed download handler (`GET /uploads/file`).
 */
export async function readConfirmedFile(confirmedKey: string): Promise<StoredFileBinary | null> {
  assertValidConfirmedKey(confirmedKey);
  if (env.STORAGE_PROVIDER === 'postgres') {
    const row = await queryOne<{
      filename: string;
      mime_type: string;
      size_bytes: number;
      content: Buffer;
    }>(
      `SELECT filename, mime_type, size_bytes, content
         FROM stored_files
        WHERE file_key = $1 AND is_staged = false`,
      [confirmedKey]
    );
    if (!row) return null;
    return {
      content: row.content,
      filename: row.filename,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
    };
  }

  const p = filePathFor(confirmedKey);
  if (!fs.existsSync(p)) return null;
  const content = fs.readFileSync(p);
  return {
    content,
    filename: downloadFilenameForKey(confirmedKey),
    mimeType: 'application/pdf',
    sizeBytes: content.length,
  };
}

/**
 * Atomically verifies and promotes a staged PDF (`staging/*`) to an immutable confirmed key.
 * Consumes the staging key so it cannot be re-promoted or overwritten.
 */
export async function promoteStagedPdf(
  stagingKey: string,
  targetConfirmedKey: string
): Promise<string> {
  assertValidStagingKey(stagingKey);
  assertValidConfirmedKey(targetConfirmedKey);

  if (env.STORAGE_PROVIDER === 'postgres') {
    return withTx(async (db) => {
      const { rows } = await db.query<{
        id: string;
        size_bytes: number;
        header: Buffer;
      }>(
        `SELECT id, size_bytes, substring(content from 1 for 4) AS header
           FROM stored_files
          WHERE file_key = $1 AND is_staged = true
            FOR UPDATE`,
        [stagingKey]
      );
      const staged = rows[0];
      if (!staged) throw badRequest('File was not uploaded');
      if (staged.size_bytes <= 0) {
        throw badRequest('Uploaded file is empty', undefined, 'INVALID_PDF');
      }
      if (staged.size_bytes > getMaxPdfBytes()) {
        const mb = Math.round((getMaxPdfBytes() / (1024 * 1024)) * 10) / 10;
        throw payloadTooLarge(`Uploaded PDF exceeds the ${mb} MB size limit`, 'FILE_TOO_LARGE');
      }
      if (!staged.header || staged.header.subarray(0, 4).toString('utf8') !== '%PDF') {
        throw badRequest('File is not a valid PDF', undefined, 'INVALID_PDF');
      }

      try {
        await db.query(
          `UPDATE stored_files
              SET file_key = $2, is_staged = false
            WHERE id = $1`,
          [staged.id, targetConfirmedKey]
        );
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw conflict('Target file key already exists');
        }
        throw err;
      }

      return targetConfirmedKey;
    });
  }

  const srcPath = filePathFor(stagingKey);
  if (!fs.existsSync(srcPath)) throw badRequest('File was not uploaded');
  const data = fs.readFileSync(srcPath);
  validatePdfBuffer(data);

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

  try {
    fs.unlinkSync(srcPath);
  } catch {
    // Ignore best-effort cleanup failure
  }

  return targetConfirmedKey;
}

/**
 * Idempotently writes a confirmed PDF for deterministic demo seeding (never overwrites).
 */
export async function ensureConfirmedFile(
  confirmedKey: string,
  data: Buffer,
  rawFilename?: string
): Promise<void> {
  assertValidConfirmedKey(confirmedKey);
  validatePdfBuffer(data);

  if (env.STORAGE_PROVIDER === 'postgres') {
    const filename = sanitizePdfFilename(rawFilename, confirmedKey);
    await query(
      `INSERT INTO stored_files (file_key, filename, mime_type, size_bytes, content, is_staged)
       VALUES ($1, $2, 'application/pdf', $3, $4, false)
       ON CONFLICT (file_key) DO NOTHING`,
      [confirmedKey, filename, data.length, data]
    );
    return;
  }

  const target = filePathFor(confirmedKey);
  if (fs.existsSync(target)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}

/**
 * Cleans up abandoned unconfirmed staging uploads older than `maxAgeMinutes`.
 * Confirmed files (`is_staged = false`) are NEVER deleted.
 */
export async function pruneExpiredStagedFiles(maxAgeMinutes = 60): Promise<number> {
  if (env.STORAGE_PROVIDER !== 'postgres') return 0;
  const rows = await query<{ id: string }>(
    `DELETE FROM stored_files
      WHERE is_staged = true
        AND created_at < now() - ($1::int * interval '1 minute')
      RETURNING id`,
    [Math.max(1, Math.floor(maxAgeMinutes))]
  );
  return rows.length;
}
