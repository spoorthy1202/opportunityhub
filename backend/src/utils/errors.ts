import { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, ZodTypeAny, z } from 'zod';

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'INVALID_ID'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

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
    case 429:
      return 'RATE_LIMITED';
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

export const badRequest = (m: string, d?: unknown, code?: ErrorCode) => new HttpError(400, m, d, code);
export const unauthorized = (m = 'Unauthorized') => new HttpError(401, m, undefined, 'UNAUTHORIZED');
export const forbidden = (m = 'Forbidden') => new HttpError(403, m, undefined, 'FORBIDDEN');
export const notFound = (m = 'Not found') => new HttpError(404, m, undefined, 'NOT_FOUND');
export const conflict = (m: string) => new HttpError(409, m, undefined, 'CONFLICT');

/** PostgreSQL unique_violation SQLSTATE (23505). */
export function isPgUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === '23505';
}

/** PostgreSQL invalid_text_representation SQLSTATE (22P02), e.g. invalid UUID syntax. */
export function isPgInvalidTextRepresentation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === '22P02';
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
    if (err instanceof ZodError) throw badRequest('Validation failed', err.flatten().fieldErrors, 'VALIDATION_ERROR');
    throw err;
  }
}
