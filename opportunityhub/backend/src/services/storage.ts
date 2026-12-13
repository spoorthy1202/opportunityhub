import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import { badRequest } from '../utils/errors';

/**
 * Signed-URL storage. This build stores files on local disk, but the contract
 * (short-lived URL that authorises exactly one method on exactly one key) is
 * the same as S3/GCS presigned URLs. To go to production, replace
 * `createSignedUrl` with `getSignedUrl(...)` from @aws-sdk/s3-request-presigner
 * and drop the /uploads/local routes.
 */
export type Method = 'PUT' | 'GET';

const KEY_PATTERN = /^resumes\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;

export function assertValidKey(key: string) {
  if (!KEY_PATTERN.test(key)) throw badRequest('Invalid file key');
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

export function newResumeKey(userId: string) {
  return `resumes/${userId}/${crypto.randomUUID()}.pdf`;
}

export function filePathFor(key: string) {
  assertValidKey(key);
  return path.resolve(env.UPLOAD_DIR, key);
}

export function saveFile(key: string, data: Buffer) {
  const p = filePathFor(key);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
}

export const fileExists = (key: string) => fs.existsSync(filePathFor(key));
