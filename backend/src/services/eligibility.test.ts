import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEligibility } from './eligibility';

const job = { min_cgpa: 7.5, max_backlogs: 0, allowed_branches: ['CSE', 'ISE'] };

test('eligible student passes every criterion (case-insensitive branch)', () => {
  const v = evaluateEligibility({ branch: 'cse', cgpa: 8.7, backlogs: 0 }, job);
  assert.equal(v.eligible, true);
  assert.equal(v.criteria.every((c) => c.passed), true);
});

test('exact boundary CGPA and max backlogs are accepted', () => {
  const v = evaluateEligibility(
    { branch: '  ISE  ', cgpa: 7.5, backlogs: 1 },
    { min_cgpa: 7.5, max_backlogs: 1, allowed_branches: [' CSE ', 'ise'] }
  );
  assert.equal(v.eligible, true);
});

test('low CGPA is rejected with a readable reason', () => {
  const v = evaluateEligibility({ branch: 'CSE', cgpa: 7.0, backlogs: 0 }, job);
  assert.equal(v.eligible, false);
  assert.match(v.summary, /below the required 7.50/);
});

test('backlogs and branch failures are both reported', () => {
  const v = evaluateEligibility({ branch: 'ECE', cgpa: 8, backlogs: 2 }, job);
  assert.equal(v.eligible, false);
  assert.equal(v.criteria.filter((c) => !c.passed).length, 2);
});

test('empty allowed_branches means all branches', () => {
  const v = evaluateEligibility({ branch: 'MECH', cgpa: 8, backlogs: 0 }, { ...job, allowed_branches: [] });
  assert.equal(v.eligible, true);
});
