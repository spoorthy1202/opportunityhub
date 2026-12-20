import { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, ZodTypeAny, z } from 'zod';

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'INVALID_ID'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'DATABASE_UNAVAILABLE'
  | 'STORAGE_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  // Document & PDF validation codes
  | 'INVALID_PDF'
  // CGPA approval workflow domain codes
  | 'INVALID_CGPA'
  | 'CGPA_UNCHANGED'
  | 'CGPA_DIRECT_UPDATE_FORBIDDEN'
  | 'CGPA_REQUEST_ALREADY_PENDING'
  | 'CGPA_REQUEST_NOT_FOUND'
  | 'CGPA_REQUEST_ALREADY_RESOLVED'
  | 'CGPA_REQUEST_STALE'
  | 'CGPA_REJECTION_REASON_REQUIRED'
  | 'CGPA_DOCUMENT_ACCESS_DENIED';

function defaultCodeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 413:
      return 'FILE_TOO_LARGE';
    case 415:
      return 'UNSUPPORTED_MEDIA_TYPE';
    case 429:
      return 'RATE_LIMITED';
    case 503:
      return 'SERVICE_UNAVAILABLE';
    default:
      return 'INTERNAL_ERROR';
  }
}

export class HttpError extends Error {
  public code: ErrorCode;
  constructor(public status: number, message: string, public details?: unknown, code?: ErrorCode) {
    super(message);
    this.code = code ?? defaultCodeForStatus(status);
  }
}

export const badRequest = (m: string, d?: unknown, code?: ErrorCode) =>
  new HttpError(400, m, d, code);
export const unauthorized = (m = 'Unauthorized', code: ErrorCode = 'UNAUTHORIZED') =>
  new HttpError(401, m, undefined, code);
export const forbidden = (m = 'Forbidden', code: ErrorCode = 'FORBIDDEN') =>
  new HttpError(403, m, undefined, code);
export const notFound = (m = 'Not found', code: ErrorCode = 'NOT_FOUND') =>
  new HttpError(404, m, undefined, code);
export const conflict = (m: string, code: ErrorCode = 'CONFLICT') =>
  new HttpError(409, m, undefined, code);
export const payloadTooLarge = (m = 'Payload too large', code: ErrorCode = 'FILE_TOO_LARGE') =>
  new HttpError(413, m, undefined, code);
export const unsupportedMediaType = (
  m = 'Unsupported media type',
  code: ErrorCode = 'UNSUPPORTED_MEDIA_TYPE'
) => new HttpError(415, m, undefined, code);
export const serviceUnavailable = (
  m = 'Service temporarily unavailable',
  code: ErrorCode = 'SERVICE_UNAVAILABLE'
) => new HttpError(503, m, undefined, code);

function getErrorCodeProp(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const val = (err as { code?: unknown }).code;
    return typeof val === 'string' ? val : undefined;
  }
  return undefined;
}

/** PostgreSQL unique_violation SQLSTATE (23505). */
export function isPgUniqueViolation(err: unknown): boolean {
  return getErrorCodeProp(err) === '23505';
}

/** PostgreSQL foreign_key_violation SQLSTATE (23503). */
export function isPgForeignKeyViolation(err: unknown): boolean {
  return getErrorCodeProp(err) === '23503';
}

/** PostgreSQL check_violation SQLSTATE (23514). */
export function isPgCheckViolation(err: unknown): boolean {
  return getErrorCodeProp(err) === '23514';
}

/** PostgreSQL invalid_text_representation SQLSTATE (22P02), e.g. invalid UUID syntax. */
export function isPgInvalidTextRepresentation(err: unknown): boolean {
  return getErrorCodeProp(err) === '22P02';
}

/** PostgreSQL serialization_failure (40001) or deadlock_detected (40P01). */
export function isPgConcurrencyError(err: unknown): boolean {
  const c = getErrorCodeProp(err);
  return c === '40001' || c === '40P01';
}

/** PostgreSQL or network connection failure indicating transient database unavailability. */
export function isPgConnectionError(err: unknown): boolean {
  const c = getErrorCodeProp(err);
  if (!c) return false;
  return (
    c.startsWith('08') ||
    c === '57P01' ||
    c === '57P02' ||
    c === '57P03' ||
    c === 'ECONNREFUSED' ||
    c === 'ETIMEDOUT' ||
    c === 'ENOTFOUND'
  );
}

/** Returns the PostgreSQL constraint name if attached to a pg DatabaseError. */
export function getPgConstraintName(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'constraint' in err) {
    const val = (err as { constraint?: unknown }).constraint;
    return typeof val === 'string' ? val : undefined;
  }
  return undefined;
}

const uuidSchema = z.string().uuid();

/** Validates a UUID path or query identifier and throws a 400 INVALID_ID error on mismatch. */
export function parseUuid(value: unknown, label = 'ID'): string {
  const res = uuidSchema.safeParse(value);
  if (!res.success) throw badRequest(`Invalid ${label}`, undefined, 'INVALID_ID');
  return res.data;
}

/** Wraps an async handler so rejected promises reach the error middleware. */
export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

/** Parses with zod and throws a 400 with field errors on failure. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  try {
    return schema.parse(data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw badRequest('Validation failed', err.flatten().fieldErrors, 'VALIDATION_ERROR');
    }
    throw err;
  }
}
