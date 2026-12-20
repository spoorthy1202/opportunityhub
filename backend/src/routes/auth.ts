import { CookieOptions, Response, Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../config/env';
import { query, queryOne, withTx } from '../db/pool';
import { asyncHandler, conflict, isPgUniqueViolation, parse, unauthorized } from '../utils/errors';
import {
  AuthUser,
  issueRefreshToken,
  revokeRefreshToken,
  rotateRefreshToken,
  signAccessToken,
} from '../utils/jwt';
import { authenticate, currentUser } from '../middleware/auth';
import { CsrfOptions, createTrustedOriginMiddleware } from '../middleware/csrf';
import { AuthRateLimitOptions, createAuthRateLimiter } from '../middleware/rateLimit';

export const REFRESH_COOKIE = 'oh_refresh';

function refreshCookieOptions(cookiePath: string): CookieOptions {
  const secure = env.COOKIE_SECURE ?? env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    secure,
    sameSite: env.COOKIE_SAME_SITE,
    path: cookiePath,
    maxAge: env.REFRESH_TTL_DAYS * 86400_000,
  };
}

function setRefreshCookie(res: Response, token: string, cookiePath: string) {
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(cookiePath));
}

function clearRefreshCookie(res: Response, cookiePath: string) {
  const { maxAge: _maxAge, ...opts } = refreshCookieOptions(cookiePath);
  res.clearCookie(REFRESH_COOKIE, opts);
}

async function buildSessionResponse(
  res: Response,
  userId: string,
  cookiePath: string,
  preIssuedRefreshToken?: string
) {
  const u = await queryOne<{
    id: string;
    role: AuthUser['role'];
    company_id: string | null;
    name: string;
    email: string;
  }>(`SELECT id, role, company_id, name, email FROM users WHERE id = $1`, [userId]);
  if (!u) throw unauthorized('User no longer exists');
  const authUser: AuthUser = { id: u.id, role: u.role, companyId: u.company_id };
  const refreshToken = preIssuedRefreshToken ?? (await issueRefreshToken(u.id));
  setRefreshCookie(res, refreshToken, cookiePath);
  return {
    accessToken: signAccessToken(authUser),
    user: { id: u.id, name: u.name, email: u.email, role: u.role, companyId: u.company_id },
  };
}

// Design limitation (documented in README): self-registration accepts a
// client-supplied CGPA and backlog count without registrar/ERP verification.
// In a production campus deployment, academic records should be imported from
// the university ERP or require placement-cell verification before eligibility.
const registerSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().trim().email(),
  password: z.string().min(8),
  branch: z.string().trim().min(1),
  cgpa: z.number().min(0).max(10),
  backlogs: z.number().int().min(0).default(0),
});

const loginSchema = z.object({ email: z.string().trim().email(), password: z.string().min(1) });

export interface AuthRouterOptions {
  rateLimit?: AuthRateLimitOptions;
  csrf?: CsrfOptions;
  cookiePath?: string;
}

export function createAuthRouter(opts: AuthRouterOptions = {}) {
  const router = Router();
  const authLimiter = createAuthRateLimiter(opts.rateLimit);
  const requireTrustedOrigin = createTrustedOriginMiddleware(opts.csrf);
  const cookiePath = opts.cookiePath ?? env.COOKIE_PATH;

  // Self-registration is for students only. Recruiters/admins are created by an admin.
  router.post(
    '/register',
    authLimiter,
    asyncHandler(async (req, res) => {
      const b = parse(registerSchema, req.body);
      const email = b.email.toLowerCase();
      const exists = await queryOne(`SELECT 1 FROM users WHERE email = $1`, [email]);
      if (exists) throw conflict('Email already registered');

      const hash = await bcrypt.hash(b.password, 10);
      let userId: string;
      try {
        userId = await withTx(async (db) => {
          const { rows } = await db.query(
            `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, 'student') RETURNING id`,
            [email, hash, b.name]
          );
          await db.query(
            `INSERT INTO student_profiles (user_id, branch, cgpa, backlogs) VALUES ($1, $2, $3, $4)`,
            [rows[0].id, b.branch, b.cgpa, b.backlogs]
          );
          return rows[0].id as string;
        });
      } catch (err) {
        if (isPgUniqueViolation(err)) throw conflict('Email already registered');
        throw err;
      }
      res.status(201).json(await buildSessionResponse(res, userId, cookiePath));
    })
  );

  router.post(
    '/login',
    authLimiter,
    asyncHandler(async (req, res) => {
      const b = parse(loginSchema, req.body);
      const u = await queryOne<{ id: string; password_hash: string }>(
        `SELECT id, password_hash FROM users WHERE email = $1`,
        [b.email.toLowerCase()]
      );
      // Same error for unknown email and bad password to avoid user enumeration.
      if (!u || !(await bcrypt.compare(b.password, u.password_hash))) throw unauthorized('Invalid credentials');
      res.json(await buildSessionResponse(res, u.id, cookiePath));
    })
  );

  router.post(
    '/refresh',
    requireTrustedOrigin,
    asyncHandler(async (req, res) => {
      const refreshToken = req.cookies?.[REFRESH_COOKIE];
      if (typeof refreshToken !== 'string' || refreshToken.length < 10) {
        throw unauthorized('Missing refresh token');
      }
      try {
        const rotated = await rotateRefreshToken(refreshToken);
        res.json(await buildSessionResponse(res, rotated.userId, cookiePath, rotated.refreshToken));
      } catch (err) {
        clearRefreshCookie(res, cookiePath);
        throw err;
      }
    })
  );

  router.post(
    '/logout',
    requireTrustedOrigin,
    asyncHandler(async (req, res) => {
      const refreshToken = req.cookies?.[REFRESH_COOKIE];
      if (typeof refreshToken === 'string' && refreshToken.length >= 10) {
        await revokeRefreshToken(refreshToken);
      }
      clearRefreshCookie(res, cookiePath);
      res.status(204).end();
    })
  );

  router.get(
    '/me',
    authenticate,
    asyncHandler(async (req, res) => {
      const me = currentUser(req);
      const rows = await query(
        `SELECT u.id, u.name, u.email, u.role, u.company_id AS "companyId", c.name AS "companyName"
           FROM users u LEFT JOIN companies c ON c.id = u.company_id WHERE u.id = $1`,
        [me.id]
      );
      res.json(rows[0]);
    })
  );

  return router;
}

export default createAuthRouter();
