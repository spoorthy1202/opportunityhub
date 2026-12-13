import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/opportunityhub_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-16-chars';
process.env.UPLOAD_SIGNING_SECRET ??= 'test-upload-secret-at-least-16-chars';

test('application status transition graph enforces exact allowed edges', async () => {
  const { ALL_STATUSES, TRANSITIONS, canTransition } = await import('./applications');

  const expected: Record<string, string[]> = {
    applied: ['shortlisted', 'rejected', 'withdrawn'],
    shortlisted: ['interview', 'rejected', 'withdrawn'],
    interview: ['selected', 'rejected', 'withdrawn'],
    selected: [],
    rejected: [],
    withdrawn: [],
  };

  assert.deepEqual(TRANSITIONS, expected);

  for (const from of ALL_STATUSES) {
    for (const to of ALL_STATUSES) {
      const shouldAllow = expected[from].includes(to);
      assert.equal(
        canTransition(from, to),
        shouldAllow,
        `Expected canTransition(${from} -> ${to}) to be ${shouldAllow}`
      );
    }
  }
});

test('terminal states have no outgoing transitions', async () => {
  const { ALL_STATUSES, canTransition } = await import('./applications');
  for (const terminal of ['selected', 'rejected', 'withdrawn'] as const) {
    for (const target of ALL_STATUSES) {
      assert.equal(canTransition(terminal, target), false);
    }
  }
});

test('stage skipping is disallowed without admin override', async () => {
  const { canTransition } = await import('./applications');
  assert.equal(canTransition('applied', 'interview'), false);
  assert.equal(canTransition('applied', 'selected'), false);
  assert.equal(canTransition('shortlisted', 'selected'), false);
  assert.equal(canTransition('interview', 'shortlisted'), false);
});
