import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { z } from 'zod';
import { HttpError, isPgInvalidTextRepresentation, isPgUniqueViolation, parse, parseUuid } from './errors';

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

test('PostgreSQL error code helpers detect 23505 and 22P02 cleanly', () => {
  assert.equal(isPgUniqueViolation({ code: '23505' }), true);
  assert.equal(isPgUniqueViolation({ code: '22P02' }), false);
  assert.equal(isPgInvalidTextRepresentation({ code: '22P02' }), true);
  assert.equal(isPgInvalidTextRepresentation(null), false);
});
