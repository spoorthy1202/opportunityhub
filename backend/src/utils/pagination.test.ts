import test from 'node:test';
import assert from 'node:assert/strict';
import { paginated, parsePagination } from './pagination';
import { HttpError } from './errors';

test('parsePagination applies defaults when query params are omitted', () => {
  assert.deepEqual(parsePagination({}), { page: 1, limit: 20, offset: 0 });
  assert.deepEqual(parsePagination({ page: '', limit: '' }), { page: 1, limit: 20, offset: 0 });
});

test('parsePagination computes offset for valid page and limit', () => {
  assert.deepEqual(parsePagination({ page: '3', limit: '15' }), { page: 3, limit: 15, offset: 30 });
});

test('parsePagination rejects out-of-range or non-numeric values with 400', () => {
  assert.throws(() => parsePagination({ page: '0' }), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => parsePagination({ limit: '101' }), (err) => err instanceof HttpError && err.status === 400);
  assert.throws(() => parsePagination({ page: 'abc' }), (err) => err instanceof HttpError && err.status === 400);
});

test('paginated computes totalPages accurately including empty sets', () => {
  assert.deepEqual(paginated([], 0, { page: 1, limit: 20 }), {
    data: [],
    pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
  });
  assert.deepEqual(paginated(['a', 'b'], 5, { page: 1, limit: 2 }), {
    data: ['a', 'b'],
    pagination: { page: 1, limit: 2, total: 5, totalPages: 3 },
  });
});
