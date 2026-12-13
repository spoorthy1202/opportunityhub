import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { query, queryOne } from '../db/pool';
import { unauthorized } from './errors';

export type Role = 'student' | 'recruiter' | 'admin';

export interface AuthUser {
  id: string;
  role: Role;
  companyId: string | null;
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export function signAccessToken(user: AuthUser): string {
  return jwt.sign({ role: user.role, companyId: user.companyId }, env.JWT_ACCESS_SECRET, {
    subject: user.id,
    expiresIn: env.ACCESS_TTL as SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AuthUser {
  try {
    const p = jwt.verify(token, env.JWT_ACCESS_SECRET) as jwt.JwtPayload;
    return { id: p.sub as string, role: p.role as Role, companyId: (p.companyId as string) ?? null };
  } catch {
    throw unauthorized('Invalid or expired access token');
  }
}

/** Issues a refresh token and stores only its hash, so a DB leak can't be replayed. */
export async function issueRefreshToken(userId: string): Promise<string> {
  const token = jwt.sign({ jti: crypto.randomUUID() }, env.JWT_REFRESH_SECRET, {
    subject: userId,
    expiresIn: `${env.REFRESH_TTL_DAYS}d` as SignOptions['expiresIn'],
  });
  const expires = new Date(Date.now() + env.REFRESH_TTL_DAYS * 86400_000);
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, sha256(token), expires]
  );
  return token;
}

/** Rotation: the presented token is revoked and a new pair is returned. */
export async function rotateRefreshToken(token: string) {
  let sub: string;
  try {
    sub = (jwt.verify(token, env.JWT_REFRESH_SECRET) as jwt.JwtPayload).sub as string;
  } catch {
    throw unauthorized('Invalid refresh token');
  }

  const row = await queryOne<{ id: string; revoked: boolean; expires_at: Date }>(
    `SELECT id, revoked, expires_at FROM refresh_tokens WHERE token_hash = $1`,
    [sha256(token)]
  );

  if (!row) throw unauthorized('Unknown refresh token');
  if (row.revoked) {
    // Reuse of a rotated token suggests theft: kill every session for this user.
    await query(`UPDATE refresh_tokens SET revoked = true WHERE user_id = $1`, [sub]);
    throw unauthorized('Refresh token reuse detected; please sign in again');
  }
  if (row.expires_at < new Date()) throw unauthorized('Refresh token expired');

  await query(`UPDATE refresh_tokens SET revoked = true WHERE id = $1`, [row.id]);
  return sub;
}

export async function revokeRefreshToken(token: string) {
  await query(`UPDATE refresh_tokens SET revoked = true WHERE token_hash = $1`, [sha256(token)]);
}
