import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { z } from 'zod';
import {
  HttpError,
  getPgConstraintName,
  isPgCheckViolation,
  isPgConcurrencyError,
  isPgConnectionError,
  isPgForeignKeyViolation,
  isPgInvalidTextRepresentation,
  isPgUniqueViolation,
  parse,
  parseUuid,
  payloadTooLarge,
  serviceUnavailable,
  unsupportedMediaType,
} from './errors';

test('parseUuid accepts valid UUIDs and rejects invalid values with 400 INVALID_ID', () => {
  const id = crypto.randomUUID();
  assert.equal(parseUuid(id, 'job ID'), id);

  for (const bad of ['not-a-uuid', '12345', '', null, undefined]) {
    assert.throws(
      () => parseUuid(bad, 'job ID'),
      (err) => err instanceof HttpError && err.status === 400 && err.code === 'INVALID_ID'
    );
  }
});

test('parse throws 400 VALIDATION_ERROR with fieldErrors details', () => {
  const schema = z.object({ name: z.string().trim().min(2) });
  assert.deepEqual(parse(schema, { name: '  Asha  ' }), { name: 'Asha' });

  assert.throws(
    () => parse(schema, { name: '   ' }),
    (err) => err instanceof HttpError && err.status === 400 && err.code === 'VALIDATION_ERROR' && Boolean(err.details)
  );
});

test('PostgreSQL error code helpers detect constraint, concurrency, and connection codes cleanly', () => {
  assert.equal(isPgUniqueViolation({ code: '23505', constraint: 'uq_test' }), true);
  assert.equal(isPgUniqueViolation({ code: '22P02' }), false);
  assert.equal(isPgForeignKeyViolation({ code: '23503' }), true);
  assert.equal(isPgCheckViolation({ code: '23514' }), true);
  assert.equal(isPgInvalidTextRepresentation({ code: '22P02' }), true);
  assert.equal(isPgInvalidTextRepresentation(null), false);
  assert.equal(isPgConcurrencyError({ code: '40001' }), true);
  assert.equal(isPgConcurrencyError({ code: '40P01' }), true);
  assert.equal(isPgConnectionError({ code: '08006' }), true);
  assert.equal(isPgConnectionError({ code: 'ECONNREFUSED' }), true);
  assert.equal(getPgConstraintName({ code: '23505', constraint: 'uq_cgpa_req_one_pending_per_student' }), 'uq_cgpa_req_one_pending_per_student');
  assert.equal(getPgConstraintName({}), undefined);
});

test('semantic HTTP helpers construct 413, 415, and 503 HttpErrors with stable codes', () => {
  const e413 = payloadTooLarge();
  assert.equal(e413.status, 413);
  assert.equal(e413.code, 'FILE_TOO_LARGE');

  const e415 = unsupportedMediaType();
  assert.equal(e415.status, 415);
  assert.equal(e415.code, 'UNSUPPORTED_MEDIA_TYPE');

  const e503 = serviceUnavailable('Storage temporarily down', 'STORAGE_UNAVAILABLE');
  assert.equal(e503.status, 503);
  assert.equal(e503.code, 'STORAGE_UNAVAILABLE');
});
