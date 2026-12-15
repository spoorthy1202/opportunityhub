import test from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../utils/errors';

process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/opportunityhub_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-16-chars';
process.env.UPLOAD_SIGNING_SECRET ??= 'test-upload-secret-at-least-16-chars';

test('validatePreferenceModeForProfiles enforces single vs multi-profile invariants', async () => {
  const { validatePreferenceModeForProfiles } = await import('./jobs');

  // Legacy (0 profiles) and single-profile (1 profile) drives must use 'none'
  assert.doesNotThrow(() => validatePreferenceModeForProfiles('none', 0));
  assert.doesNotThrow(() => validatePreferenceModeForProfiles('none', 1));
  assert.throws(
    () => validatePreferenceModeForProfiles('single', 1),
    (err) => err instanceof HttpError && err.status === 400
  );
  assert.throws(
    () => validatePreferenceModeForProfiles('ranked_two', 1),
    (err) => err instanceof HttpError && err.status === 400
  );

  // Multi-profile drives (2+ profiles) must specify 'single' or 'ranked_two'
  assert.doesNotThrow(() => validatePreferenceModeForProfiles('single', 2));
  assert.doesNotThrow(() => validatePreferenceModeForProfiles('ranked_two', 2));
  assert.doesNotThrow(() => validatePreferenceModeForProfiles('ranked_two', 4));
  assert.throws(
    () => validatePreferenceModeForProfiles('none', 2),
    (err) => err instanceof HttpError && err.status === 400
  );
});

test('normalizeCompensation distinguishes undisclosed (null) from explicit values including zero', async () => {
  const { normalizeCompensation } = await import('./jobs');

  assert.equal(normalizeCompensation(null), null);
  assert.equal(normalizeCompensation(undefined), null);
  assert.equal(normalizeCompensation(''), null);
  assert.equal(normalizeCompensation('   '), null);
  assert.equal(normalizeCompensation(' 14 LPA '), '14 LPA');
  assert.equal(normalizeCompensation('12 - 16 LPA'), '12 - 16 LPA');
  assert.equal(normalizeCompensation('₹45,000 / month'), '₹45,000 / month');
  assert.equal(normalizeCompensation('0'), '0');
});
