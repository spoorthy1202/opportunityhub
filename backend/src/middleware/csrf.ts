import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { forbidden } from '../utils/errors';

export const CSRF_HEADER_NAME = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'OpportunityHub';

export interface CsrfOptions {
  trustedOrigin?: string;
  enforceHeaderWithoutOrigin?: boolean;
}

function parseOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * CSRF protection for cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`):
 * 1. If `Origin` is present, its parsed origin MUST strictly match `CORS_ORIGIN`.
 *    Custom headers never bypass an untrusted or malformed `Origin`.
 * 2. Else if `Referer` is present, its parsed origin MUST strictly match `CORS_ORIGIN`.
 * 3. If neither `Origin` nor `Referer` is present, production mode requires the
 *    `X-Requested-With: OpportunityHub` custom header (triggering CORS preflight).
 */
export function createTrustedOriginMiddleware(opts: CsrfOptions = {}) {
  const expectedOrigin = parseOrigin(opts.trustedOrigin ?? env.CORS_ORIGIN);
  if (!expectedOrigin) {
    throw new Error(`Invalid CORS_ORIGIN configuration: ${opts.trustedOrigin ?? env.CORS_ORIGIN}`);
  }
  const requireHeaderWhenNoOrigin = opts.enforceHeaderWithoutOrigin ?? env.NODE_ENV === 'production';

  return function requireTrustedOrigin(req: Request, _res: Response, next: NextFunction) {
    const originHeader = req.get('origin');
    if (originHeader !== undefined) {
      const parsed = parseOrigin(originHeader);
      if (!parsed || parsed !== expectedOrigin) {
        return next(forbidden('Untrusted request origin'));
      }
      return next();
    }

    const refererHeader = req.get('referer');
    if (refererHeader !== undefined) {
      const parsed = parseOrigin(refererHeader);
      if (!parsed || parsed !== expectedOrigin) {
        return next(forbidden('Untrusted request referer'));
      }
      return next();
    }

    if (requireHeaderWhenNoOrigin) {
      if (req.get(CSRF_HEADER_NAME) !== CSRF_HEADER_VALUE) {
        return next(forbidden('Missing required anti-CSRF header'));
      }
    }

    return next();
  };
}
