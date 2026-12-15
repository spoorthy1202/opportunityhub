import crypto from 'crypto';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { query, withTx } from '../db/pool';
import { unauthorized } from './errors';

export type Role = 'student' | 'recruiter' | 'admin';

export interface AuthUser {
  id: string;
  role: Role;
  companyId: string | null;
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function signRefreshJwt(userId: string): string {
  return jwt.sign({ jti: crypto.randomUUID() }, env.JWT_REFRESH_SECRET, {
    subject: userId,
    expiresIn: `${env.REFRESH_TTL_DAYS}d` as SignOptions['expiresIn'],
  });
}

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
  const token = signRefreshJwt(userId);
  const expires = new Date(Date.now() + env.REFRESH_TTL_DAYS * 86400_000);
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [userId, sha256(token), expires]
  );
  return token;
}

type RotationOutcome =
  | { kind: 'rotated'; userId: string; refreshToken: string }
  | { kind: 'unknown' }
  | { kind: 'reuse' }
  | { kind: 'expired' };

/**
 * Atomic single-use refresh-token rotation using a row-level `FOR UPDATE` lock.
 *
 * Concurrency & reuse semantics:
 * - Concurrent requests presenting the same refresh token serialize on the row
 *   lock. Exactly one winner revokes the presented token and inserts its
 *   successor in the same transaction.
 * - Any subsequent or concurrent duplicate caller observes `revoked = true`,
 *   executes a family-wide revocation (`UPDATE refresh_tokens SET revoked = true
 *   WHERE user_id = $1`), and RETURNS cleanly from `withTx` so PostgreSQL COMMITs
 *   the revocation before this function throws `401 Unauthorized`.
 * - Fail-closed consequence: when a duplicate request races with a winning
 *   refresh, the family-wide revocation also revokes the winner's newly issued
 *   refresh token, requiring re-authentication. Browser clients avoid benign
 *   same-tab races via single-flight refresh deduplication in `api.ts`.
 */
export async function rotateRefreshToken(token: string): Promise<{ userId: string; refreshToken: string }> {
  try {
    jwt.verify(token, env.JWT_REFRESH_SECRET);
  } catch {
    throw unauthorized('Invalid refresh token');
  }

  const outcome = await withTx<RotationOutcome>(async (db) => {
    const { rows } = await db.query<{ id: string; user_id: string; revoked: boolean; expires_at: Date }>(
      `SELECT id, user_id, revoked, expires_at
         FROM refresh_tokens
        WHERE token_hash = $1
          FOR UPDATE`,
      [sha256(token)]
    );

    const row = rows[0];
    if (!row) return { kind: 'unknown' };

    if (row.revoked) {
      // Reuse of a rotated token indicates replay or a concurrent duplicate:
      // revoke every refresh token for this user and commit before throwing 401.
      await db.query(`UPDATE refresh_tokens SET revoked = true WHERE user_id = $1`, [row.user_id]);
      return { kind: 'reuse' };
    }

    if (row.expires_at < new Date()) return { kind: 'expired' };

    await db.query(`UPDATE refresh_tokens SET revoked = true WHERE id = $1`, [row.id]);

    const nextToken = signRefreshJwt(row.user_id);
    const expires = new Date(Date.now() + env.REFRESH_TTL_DAYS * 86400_000);
    await db.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [row.user_id, sha256(nextToken), expires]
    );

    return { kind: 'rotated', userId: row.user_id, refreshToken: nextToken };
  });

  if (outcome.kind === 'unknown') throw unauthorized('Unknown refresh token');
  if (outcome.kind === 'reuse') throw unauthorized('Refresh token reuse detected; please sign in again');
  if (outcome.kind === 'expired') throw unauthorized('Refresh token expired');

  return { userId: outcome.userId, refreshToken: outcome.refreshToken };
}

export async function revokeRefreshToken(token: string) {
  await query(`UPDATE refresh_tokens SET revoked = true WHERE token_hash = $1`, [sha256(token)]);
}
