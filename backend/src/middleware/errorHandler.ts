import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import {
  HttpError,
  isPgCheckViolation,
  isPgConcurrencyError,
  isPgConnectionError,
  isPgForeignKeyViolation,
  isPgInvalidTextRepresentation,
  isPgUniqueViolation,
} from '../utils/errors';

interface ErrorResponseBody {
  error: string;
  code: string;
  details?: unknown;
  requestId?: string;
}

function sendError(
  req: Request,
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
) {
  res.locals.errorCode = code;
  const payload: ErrorResponseBody = {
    error: message,
    code,
    ...(details !== undefined ? { details } : {}),
    ...(req.requestId ? { requestId: req.requestId } : {}),
  };
  return res.status(status).json(payload);
}

export function notFoundHandler(req: Request, res: Response) {
  return sendError(req, res, 404, 'NOT_FOUND', 'Route not found');
}

function isBodyParserTooLarge(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { type?: unknown; status?: unknown; statusCode?: unknown };
  return e.type === 'entity.too.large' || e.status === 413 || e.statusCode === 413;
}

function isMalformedJsonError(err: unknown): boolean {
  if (!(err instanceof SyntaxError)) return false;
  const e = err as SyntaxError & { status?: unknown; body?: unknown; type?: unknown };
  return e.type === 'entity.parse.failed' || (e.status === 400 && 'body' in e);
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return sendError(req, res, err.status, err.code, err.message, err.details);
  }

  if (isBodyParserTooLarge(err)) {
    return sendError(req, res, 413, 'FILE_TOO_LARGE', 'Request payload exceeds the maximum allowed size');
  }

  if (isMalformedJsonError(err)) {
    return sendError(req, res, 400, 'INVALID_JSON', 'Malformed JSON in request body');
  }

  if (isPgInvalidTextRepresentation(err)) {
    return sendError(req, res, 400, 'INVALID_ID', 'Invalid identifier or input format');
  }

  if (isPgUniqueViolation(err)) {
    return sendError(req, res, 409, 'CONFLICT', 'A conflicting record already exists');
  }

  if (isPgForeignKeyViolation(err)) {
    return sendError(
      req,
      res,
      409,
      'CONFLICT',
      'Operation cannot be completed because referenced records exist or are missing'
    );
  }

  if (isPgCheckViolation(err)) {
    return sendError(
      req,
      res,
      400,
      'VALIDATION_ERROR',
      'Submitted values violate domain validation constraints'
    );
  }

  if (isPgConcurrencyError(err)) {
    return sendError(
      req,
      res,
      409,
      'CONFLICT',
      'Concurrent update conflict; please refresh and try again'
    );
  }

  if (isPgConnectionError(err)) {
    logUnexpectedError(req, err, 'DATABASE_UNAVAILABLE');
    return sendError(
      req,
      res,
      503,
      'DATABASE_UNAVAILABLE',
      'Database service is temporarily unavailable; please try again shortly'
    );
  }

  logUnexpectedError(req, err, 'INTERNAL_ERROR');
  return sendError(req, res, 500, 'INTERNAL_ERROR', 'Internal server error');
}

/**
 * Safe structured diagnostic log for unexpected server exceptions.
 * Never logs headers, cookies, tokens, credentials, signed URLs, or request bodies.
 */
function logUnexpectedError(req: Request, err: unknown, errorCode: string) {
  const errName = err instanceof Error ? err.name : 'UnknownError';
  const rawMessage = err instanceof Error ? err.message : 'Unknown error';
  // Redact any accidental connection-string credentials or bearer tokens in third-party messages.
  const safeMessage = rawMessage
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, 'postgres://[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');

  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : undefined;

  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      requestId: req.requestId,
      method: req.method,
      route: req.baseUrl ? `${req.baseUrl}${req.route?.path ?? ''}` : req.path,
      errorCode,
      errorName: errName,
      ...(pgCode ? { pgCode } : {}),
      message: safeMessage,
      ...(env.NODE_ENV !== 'production' && err instanceof Error && err.stack
        ? { stack: err.stack.split('\n').slice(0, 6).join('\n') }
        : {}),
    })
  );
}
