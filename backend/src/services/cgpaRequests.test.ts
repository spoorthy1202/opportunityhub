import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../utils/errors';
import { assertCgpaChanged, normalizeCgpaValue } from './cgpaRequests';

test('normalizeCgpaValue accepts valid 0.00-10.00 values up to 2 decimal places', () => {
  assert.equal(normalizeCgpaValue(0), 0);
  assert.equal(normalizeCgpaValue(10), 10);
  assert.equal(normalizeCgpaValue(7.82), 7.82);
  assert.equal(normalizeCgpaValue(8.5), 8.5);
  assert.equal(normalizeCgpaValue(9.99), 9.99);
});

test('normalizeCgpaValue rejects out-of-range, non-numeric, and >2-decimal values with 400 INVALID_CGPA', () => {
  for (const bad of [-0.01, 10.01, 11, Number.NaN, Number.POSITIVE_INFINITY, '8.5', null, undefined, 8.123, 7.999]) {
    assert.throws(
      () => normalizeCgpaValue(bad),
      (err) => err instanceof HttpError && err.status === 400 && err.code === 'INVALID_CGPA'
    );
  }
});

test('assertCgpaChanged rejects identical CGPA with 400 CGPA_UNCHANGED and allows increases or decreases', () => {
  assert.doesNotThrow(() => assertCgpaChanged(7.82, 8.34));
  assert.doesNotThrow(() => assertCgpaChanged(8.34, 7.82));
  assert.doesNotThrow(() => assertCgpaChanged(7.82, 7.83));

  assert.throws(
    () => assertCgpaChanged(7.82, 7.82),
    (err) => err instanceof HttpError && err.status === 400 && err.code === 'CGPA_UNCHANGED'
  );
  assert.throws(
    () => assertCgpaChanged(8.0, 8),
    (err) => err instanceof HttpError && err.status === 400 && err.code === 'CGPA_UNCHANGED'
  );
});
