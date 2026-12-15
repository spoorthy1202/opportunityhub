import rateLimit from 'express-rate-limit';
import { env } from '../config/env';

export interface AuthRateLimitOptions {
  max?: number;
  windowMs?: number;
}

/**
 * Protects credential endpoints (/auth/login, /auth/register) from brute-force
 * and credential-stuffing attacks.
 */
export function createAuthRateLimiter(opts: AuthRateLimitOptions = {}) {
  return rateLimit({
    windowMs: opts.windowMs ?? env.LOGIN_RATE_LIMIT_WINDOW_MS,
    limit: opts.max ?? env.LOGIN_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many authentication attempts; please try again later',
      code: 'RATE_LIMITED',
    },
  });
}

/**
 * Limits signed-URL minting on /uploads/resume/sign to prevent unconfirmed upload spam.
 */
export function createUploadSignRateLimiter(opts: AuthRateLimitOptions = {}) {
  return rateLimit({
    windowMs: opts.windowMs ?? 15 * 60 * 1000,
    limit: opts.max ?? (env.NODE_ENV === 'test' ? 1000 : 20),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many resume upload requests; please try again later',
      code: 'RATE_LIMITED',
    },
  });
}
