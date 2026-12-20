import { z } from 'zod';
import { query, queryOne, withTx } from '../db/pool';
import { AuthUser } from '../utils/jwt';
import {
  badRequest,
  conflict,
  forbidden,
  getPgConstraintName,
  isPgUniqueViolation,
  notFound,
  parse,
  parseUuid,
} from '../utils/errors';
import { paginated, parsePagination } from '../utils/pagination';
import {
  isStagedCgpaDocKey,
  newCgpaDocKey,
  promoteStagedPdf,
} from './storage';

export type CgpaRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export const ALL_CGPA_REQUEST_STATUSES: CgpaRequestStatus[] = [
  'pending',
  'approved',
  'rejected',
  'withdrawn',
];

export interface StudentCgpaRequestRow {
  id: string;
  previousCgpa: number;
  requestedCgpa: number;
  reason: string;
  hasDocument: boolean;
  status: CgpaRequestStatus;
  reviewNote: string | null;
  reviewedByName: string | null;
  createdAt: string;
  reviewedAt: string | null;
  updatedAt: string;
}

export interface AdminCgpaRequestRow extends StudentCgpaRequestRow {
  studentId: string;
  studentName: string;
  studentEmail: string;
  registrationNumber: string | null;
  branch: string;
  graduationYear: number | null;
  currentVerifiedCgpa: number;
}

/**
 * Pure validator (exported for unit tests) checking CGPA bounds [0, 10] and
 * maximum 2-decimal precision matching PostgreSQL `numeric(4,2)`.
 */
export function normalizeCgpaValue(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw badRequest('CGPA must be a valid number between 0.00 and 10.00', undefined, 'INVALID_CGPA');
  }
  if (raw < 0 || raw > 10) {
    throw badRequest('CGPA must be between 0.00 and 10.00', undefined, 'INVALID_CGPA');
  }
  const rounded = Math.round(raw * 100) / 100;
  if (Math.abs(raw - rounded) > 1e-9) {
    throw badRequest('CGPA may have at most 2 decimal places', undefined, 'INVALID_CGPA');
  }
  return rounded;
}

/**
 * Pure check ensuring a requested CGPA actually differs from the verified baseline.
 */
export function assertCgpaChanged(currentVerifiedCgpa: number, requestedCgpa: number): void {
  const cur = Math.round(currentVerifiedCgpa * 100);
  const req = Math.round(requestedCgpa * 100);
  if (cur === req) {
    throw badRequest(
      'Requested CGPA matches your current verified CGPA; enter a different value',
      undefined,
      'CGPA_UNCHANGED'
    );
  }
}

const submitRequestSchema = z.object({
  requestedCgpa: z.unknown(),
  reason: z
    .string()
    .trim()
    .min(5, 'Provide a reason of at least 5 characters explaining the CGPA change')
    .max(500, 'Reason must be 500 characters or fewer'),
  documentKey: z.string().trim().min(1).nullable().optional(),
});

const optionalTrimmed = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
  z.string().max(200).optional()
);

const adminListQuerySchema = z.object({
  status: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(ALL_CGPA_REQUEST_STATUSES as [CgpaRequestStatus, ...CgpaRequestStatus[]]).optional()
  ),
  search: optionalTrimmed,
});

const approveBodySchema = z.object({
  note: z.string().trim().max(500).optional(),
});

const rejectBodySchema = z.object({
  note: z.string().optional(),
});

/**
 * Student submits a CGPA change request.
 * Enforces:
 *  - valid CGPA precision & range (`400 INVALID_CGPA`)
 *  - requested !== verified (`400 CGPA_UNCHANGED`)
 *  - max 1 pending request per student via `FOR UPDATE` + DB partial unique index (`409 CGPA_REQUEST_ALREADY_PENDING`)
 *  - optional private supporting PDF verified & atomically promoted from `staging/cgpa-docs/*` -> `cgpa-docs/*`
 */
export async function submitCgpaRequest(student: AuthUser, rawBody: unknown) {
  const b = parse(submitRequestSchema, rawBody);
  const requestedCgpa = normalizeCgpaValue(b.requestedCgpa);

  if (b.documentKey) {
    if (!isStagedCgpaDocKey(b.documentKey)) {
      throw badRequest('Invalid supporting document file key');
    }
    if (!b.documentKey.startsWith(`staging/cgpa-docs/${student.id}/`)) {
      throw forbidden(
        'Supporting document does not belong to your account',
        'CGPA_DOCUMENT_ACCESS_DENIED'
      );
    }
  }

  // Pre-check before promoting staged PDF so obvious rejections don't consume the staging upload.
  const preProfile = await queryOne<{ cgpa: number }>(
    `SELECT cgpa::float AS cgpa FROM student_profiles WHERE user_id = $1`,
    [student.id]
  );
  if (!preProfile) throw notFound('Student profile not found');
  assertCgpaChanged(preProfile.cgpa, requestedCgpa);

  const prePending = await queryOne<{ id: string }>(
    `SELECT id FROM cgpa_change_requests WHERE student_id = $1 AND status = 'pending' LIMIT 1`,
    [student.id]
  );
  if (prePending) {
    throw conflict(
      'You already have a CGPA change request in progress. Withdraw it first to submit a new request.',
      'CGPA_REQUEST_ALREADY_PENDING'
    );
  }

  let confirmedDocKey: string | null = null;
  if (b.documentKey) {
    confirmedDocKey = await promoteStagedPdf(b.documentKey, newCgpaDocKey(student.id));
  }

  return withTx(async (db) => {
    const { rows: pRows } = await db.query<{ cgpa: number }>(
      `SELECT cgpa::float AS cgpa FROM student_profiles WHERE user_id = $1 FOR UPDATE`,
      [student.id]
    );
    const profile = pRows[0];
    if (!profile) throw notFound('Student profile not found');

    assertCgpaChanged(profile.cgpa, requestedCgpa);

    const { rows: existingPending } = await db.query<{ id: string }>(
      `SELECT id FROM cgpa_change_requests WHERE student_id = $1 AND status = 'pending' LIMIT 1`,
      [student.id]
    );
    if (existingPending.length > 0) {
      throw conflict(
        'You already have a CGPA change request in progress. Withdraw it first to submit a new request.',
        'CGPA_REQUEST_ALREADY_PENDING'
      );
    }

    try {
      const { rows } = await db.query<StudentCgpaRequestRow>(
        `INSERT INTO cgpa_change_requests (student_id, previous_cgpa, requested_cgpa, reason, document_key, status)
         VALUES ($1, $2, $3, $4, $5, 'pending')
         RETURNING id,
                   previous_cgpa::float AS "previousCgpa",
                   requested_cgpa::float AS "requestedCgpa",
                   reason,
                   (document_key IS NOT NULL) AS "hasDocument",
                   status,
                   review_note AS "reviewNote",
                   NULL::text AS "reviewedByName",
                   created_at AS "createdAt",
                   reviewed_at AS "reviewedAt",
                   updated_at AS "updatedAt"`,
        [student.id, profile.cgpa, requestedCgpa, b.reason, confirmedDocKey]
      );
      return rows[0];
    } catch (err) {
      if (
        isPgUniqueViolation(err) &&
        getPgConstraintName(err) === 'uq_cgpa_req_one_pending_per_student'
      ) {
        throw conflict(
          'You already have a CGPA change request in progress. Withdraw it first to submit a new request.',
          'CGPA_REQUEST_ALREADY_PENDING'
        );
      }
      throw err;
    }
  });
}

export async function listMyCgpaRequests(student: AuthUser, rawQuery: Record<string, unknown>) {
  const pg = parsePagination(rawQuery);
  const countRow = await queryOne<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM cgpa_change_requests WHERE student_id = $1`,
    [student.id]
  );

  const rows = await query<StudentCgpaRequestRow>(
    `SELECT r.id,
            r.previous_cgpa::float AS "previousCgpa",
            r.requested_cgpa::float AS "requestedCgpa",
            r.reason,
            (r.document_key IS NOT NULL) AS "hasDocument",
            r.status,
            r.review_note AS "reviewNote",
            adm.name AS "reviewedByName",
            r.created_at AS "createdAt",
            r.reviewed_at AS "reviewedAt",
            r.updated_at AS "updatedAt"
       FROM cgpa_change_requests r
       LEFT JOIN users adm ON adm.id = r.reviewed_by
      WHERE r.student_id = $1
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT $2 OFFSET $3`,
    [student.id, pg.limit, pg.offset]
  );

  return paginated(rows, countRow?.total ?? 0, pg);
}

/**
 * Student withdraws their own pending CGPA change request.
 * Locks `student_profiles` -> `cgpa_change_requests` to serialize cleanly with
 * concurrent administrator approve/reject operations.
 */
export async function withdrawCgpaRequest(student: AuthUser, rawRequestId: string) {
  const requestId = parseUuid(rawRequestId, 'CGPA request ID');

  return withTx(async (db) => {
    const ownerRow = await db.query<{ student_id: string }>(
      `SELECT student_id FROM cgpa_change_requests WHERE id = $1`,
      [requestId]
    );
    if (!ownerRow.rows[0]) {
      throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');
    }
    if (ownerRow.rows[0].student_id !== student.id) {
      throw forbidden('You can only withdraw your own CGPA change requests');
    }

    await db.query(`SELECT 1 FROM student_profiles WHERE user_id = $1 FOR UPDATE`, [student.id]);
    const { rows } = await db.query<{ id: string; status: CgpaRequestStatus }>(
      `SELECT id, status FROM cgpa_change_requests WHERE id = $1 FOR UPDATE`,
      [requestId]
    );
    const req = rows[0];
    if (!req) throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');
    if (req.status !== 'pending') {
      throw conflict(
        `CGPA change request has already been ${req.status} and cannot be withdrawn`,
        'CGPA_REQUEST_ALREADY_RESOLVED'
      );
    }

    const updated = await db.query<{ id: string; status: CgpaRequestStatus; updatedAt: string }>(
      `UPDATE cgpa_change_requests
          SET status = 'withdrawn', updated_at = now()
        WHERE id = $1
        RETURNING id, status, updated_at AS "updatedAt"`,
      [requestId]
    );
    return updated.rows[0];
  });
}

export async function listAdminCgpaRequests(rawQuery: Record<string, unknown>) {
  const pg = parsePagination(rawQuery);
  const filters = parse(adminListQuerySchema, rawQuery);

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.status) {
    params.push(filters.status);
    conditions.push(`r.status = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search}%`);
    conditions.push(
      `(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR coalesce(sp.registration_number, '') ILIKE $${params.length})`
    );
  }
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [countRow, pendingRow] = await Promise.all([
    queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM cgpa_change_requests r
         JOIN users u ON u.id = r.student_id
         JOIN student_profiles sp ON sp.user_id = r.student_id
        ${whereClause}`,
      params
    ),
    queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM cgpa_change_requests WHERE status = 'pending'`
    ),
  ]);

  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;

  const rows = await query<AdminCgpaRequestRow>(
    `SELECT r.id,
            r.student_id AS "studentId",
            u.name AS "studentName",
            u.email AS "studentEmail",
            sp.registration_number AS "registrationNumber",
            sp.branch,
            sp.graduation_year AS "graduationYear",
            sp.cgpa::float AS "currentVerifiedCgpa",
            r.previous_cgpa::float AS "previousCgpa",
            r.requested_cgpa::float AS "requestedCgpa",
            r.reason,
            (r.document_key IS NOT NULL) AS "hasDocument",
            r.status,
            r.review_note AS "reviewNote",
            adm.name AS "reviewedByName",
            r.created_at AS "createdAt",
            r.reviewed_at AS "reviewedAt",
            r.updated_at AS "updatedAt"
       FROM cgpa_change_requests r
       JOIN users u ON u.id = r.student_id
       JOIN student_profiles sp ON sp.user_id = r.student_id
       LEFT JOIN users adm ON adm.id = r.reviewed_by
      ${whereClause}
      ORDER BY (CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END) ASC,
               r.created_at DESC,
               r.id DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...params, pg.limit, pg.offset]
  );

  return {
    ...paginated(rows, countRow?.total ?? 0, pg),
    pendingCount: pendingRow?.total ?? 0,
  };
}

export async function getAdminCgpaRequestById(rawRequestId: string) {
  const requestId = parseUuid(rawRequestId, 'CGPA request ID');
  const row = await queryOne<AdminCgpaRequestRow>(
    `SELECT r.id,
            r.student_id AS "studentId",
            u.name AS "studentName",
            u.email AS "studentEmail",
            sp.registration_number AS "registrationNumber",
            sp.branch,
            sp.graduation_year AS "graduationYear",
            sp.cgpa::float AS "currentVerifiedCgpa",
            r.previous_cgpa::float AS "previousCgpa",
            r.requested_cgpa::float AS "requestedCgpa",
            r.reason,
            (r.document_key IS NOT NULL) AS "hasDocument",
            r.status,
            r.review_note AS "reviewNote",
            adm.name AS "reviewedByName",
            r.created_at AS "createdAt",
            r.reviewed_at AS "reviewedAt",
            r.updated_at AS "updatedAt"
       FROM cgpa_change_requests r
       JOIN users u ON u.id = r.student_id
       JOIN student_profiles sp ON sp.user_id = r.student_id
       LEFT JOIN users adm ON adm.id = r.reviewed_by
      WHERE r.id = $1`,
    [requestId]
  );
  if (!row) throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');
  return row;
}

/**
 * Administrator approves a pending CGPA change request.
 * Atomically updates `student_profiles.cgpa` and resolves the request in one transaction.
 * Protects against double approvals, concurrent reject/withdraw conflicts, and stale requests
 * where the student's verified CGPA has changed since submission.
 */
export async function approveCgpaRequest(admin: AuthUser, rawRequestId: string, rawBody: unknown) {
  const requestId = parseUuid(rawRequestId, 'CGPA request ID');
  const b = parse(approveBodySchema, rawBody ?? {});
  const reviewNote = b.note && b.note.length > 0 ? b.note : null;

  return withTx(async (db) => {
    const lookup = await db.query<{ student_id: string }>(
      `SELECT student_id FROM cgpa_change_requests WHERE id = $1`,
      [requestId]
    );
    if (!lookup.rows[0]) {
      throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');
    }
    const studentId = lookup.rows[0].student_id;

    // Consistent acyclic lock order: student_profiles -> cgpa_change_requests
    const { rows: pRows } = await db.query<{ cgpa: number }>(
      `SELECT cgpa::float AS cgpa FROM student_profiles WHERE user_id = $1 FOR UPDATE`,
      [studentId]
    );
    if (!pRows[0]) throw notFound('Student profile not found');

    const { rows: rRows } = await db.query<{
      id: string;
      status: CgpaRequestStatus;
      previous_cgpa: number;
      requested_cgpa: number;
    }>(
      `SELECT id, status, previous_cgpa::float AS previous_cgpa, requested_cgpa::float AS requested_cgpa
         FROM cgpa_change_requests
        WHERE id = $1
          FOR UPDATE`,
      [requestId]
    );
    const req = rRows[0];
    if (!req) throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');

    if (req.status !== 'pending') {
      throw conflict(
        `CGPA change request has already been ${req.status}`,
        'CGPA_REQUEST_ALREADY_RESOLVED'
      );
    }

    // Stale baseline protection: prevent overwriting a newer verified CGPA
    if (Math.round(pRows[0].cgpa * 100) !== Math.round(req.previous_cgpa * 100)) {
      throw conflict(
        'The student’s verified CGPA has changed since this request was submitted. Ask the student to submit a new request.',
        'CGPA_REQUEST_STALE'
      );
    }

    await db.query(
      `UPDATE student_profiles SET cgpa = $2, updated_at = now() WHERE user_id = $1`,
      [studentId, req.requested_cgpa]
    );

    const { rows: updated } = await db.query<{
      id: string;
      status: CgpaRequestStatus;
      reviewedAt: string;
    }>(
      `UPDATE cgpa_change_requests
          SET status = 'approved',
              reviewed_by = $2,
              reviewed_at = now(),
              review_note = $3,
              updated_at = now()
        WHERE id = $1
        RETURNING id, status, reviewed_at AS "reviewedAt"`,
      [requestId, admin.id, reviewNote]
    );

    return {
      id: updated[0].id,
      studentId,
      previousCgpa: req.previous_cgpa,
      verifiedCgpa: req.requested_cgpa,
      status: updated[0].status,
      reviewNote,
      reviewedAt: updated[0].reviewedAt,
    };
  });
}

/**
 * Administrator rejects a pending CGPA change request with a mandatory reason.
 * Leaves `student_profiles.cgpa` completely untouched.
 */
export async function rejectCgpaRequest(admin: AuthUser, rawRequestId: string, rawBody: unknown) {
  const requestId = parseUuid(rawRequestId, 'CGPA request ID');
  const b = parse(rejectBodySchema, rawBody ?? {});
  const trimmedNote = (b.note ?? '').trim();
  if (trimmedNote.length < 3) {
    throw badRequest(
      'A rejection reason of at least 3 characters is required',
      { note: ['Provide a rejection reason of at least 3 characters'] },
      'CGPA_REJECTION_REASON_REQUIRED'
    );
  }
  if (trimmedNote.length > 500) {
    throw badRequest(
      'Rejection reason must be 500 characters or fewer',
      { note: ['Rejection reason must be 500 characters or fewer'] },
      'VALIDATION_ERROR'
    );
  }

  return withTx(async (db) => {
    const lookup = await db.query<{ student_id: string }>(
      `SELECT student_id FROM cgpa_change_requests WHERE id = $1`,
      [requestId]
    );
    if (!lookup.rows[0]) {
      throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');
    }
    const studentId = lookup.rows[0].student_id;

    await db.query(`SELECT 1 FROM student_profiles WHERE user_id = $1 FOR UPDATE`, [studentId]);
    const { rows: rRows } = await db.query<{ id: string; status: CgpaRequestStatus }>(
      `SELECT id, status FROM cgpa_change_requests WHERE id = $1 FOR UPDATE`,
      [requestId]
    );
    const req = rRows[0];
    if (!req) throw notFound('CGPA change request not found', 'CGPA_REQUEST_NOT_FOUND');

    if (req.status !== 'pending') {
      throw conflict(
        `CGPA change request has already been ${req.status}`,
        'CGPA_REQUEST_ALREADY_RESOLVED'
      );
    }

    const { rows: updated } = await db.query<{
      id: string;
      status: CgpaRequestStatus;
      reviewedAt: string;
    }>(
      `UPDATE cgpa_change_requests
          SET status = 'rejected',
              reviewed_by = $2,
              reviewed_at = now(),
              review_note = $3,
              updated_at = now()
        WHERE id = $1
        RETURNING id, status, reviewed_at AS "reviewedAt"`,
      [requestId, admin.id, trimmedNote]
    );

    return {
      id: updated[0].id,
      studentId,
      status: updated[0].status,
      reviewNote: trimmedNote,
      reviewedAt: updated[0].reviewedAt,
    };
  });
}
