import { NextFunction, Request, Response } from 'express';
import { HttpError, isPgInvalidTextRepresentation } from '../utils/errors';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: 'Route not found', code: 'NOT_FOUND' });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    const payload: { error: string; code: string; details?: unknown } = {
      error: err.message,
      code: err.code,
    };
    if (err.details !== undefined) payload.details = err.details;
    return res.status(err.status).json(payload);
  }

  if (isPgInvalidTextRepresentation(err)) {
    return res.status(400).json({ error: 'Invalid identifier format', code: 'INVALID_ID' });
  }

  // Structured minimal log: never dump headers, cookies, request bodies, or secrets.
  const message = err instanceof Error ? err.message : 'Unknown error';
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : undefined;
  console.error(
    JSON.stringify({
      level: 'error',
      method: req.method,
      path: req.path,
      pgCode,
      message,
    })
  );

  res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
}
