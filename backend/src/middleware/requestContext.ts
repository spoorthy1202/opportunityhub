import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9._-]{8,64}$/;

/**
 * Attaches a safe correlation ID (`req.requestId` and `X-Request-Id` response header)
 * and emits lightweight structured JSON request logs (never logging headers, cookies,
 * tokens, query secrets, or request bodies).
 */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.get('x-request-id');
  const requestId =
    incoming && SAFE_REQUEST_ID_PATTERN.test(incoming) ? incoming : crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    if (env.NODE_ENV === 'test') return;
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const status = res.statusCode;
    const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
    const route = req.baseUrl ? `${req.baseUrl}${req.route?.path ?? ''}` : req.path;
    const errorCode =
      typeof res.locals.errorCode === 'string' ? res.locals.errorCode : undefined;

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      requestId,
      method: req.method,
      route,
      status,
      durationMs: Math.round(durationMs * 100) / 100,
      ...(errorCode ? { errorCode } : {}),
    };

    if (level === 'error') {
      console.error(JSON.stringify(entry));
    } else if (level === 'warn') {
      console.warn(JSON.stringify(entry));
    } else {
      console.log(JSON.stringify(entry));
    }
  });

  next();
}
