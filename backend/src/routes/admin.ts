import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, queryOne, withTx } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, conflict, isPgUniqueViolation, parse } from '../utils/errors';
import { paginated, parsePagination } from '../utils/pagination';
import { ALL_STATUSES, Status } from '../services/applications';
import {
  approveCgpaRequest,
  getAdminCgpaRequestById,
  listAdminCgpaRequests,
  rejectCgpaRequest,
} from '../services/cgpaRequests';

const router = Router();
router.use(authenticate, requireRole('admin'));

const optionalTrimmed = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
  z.string().max(200).optional()
);

const recruiterSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().trim().email(),
  password: z.string().min(8),
  companyName: z.string().trim().min(2),
});

const studentsFilterSchema = z.object({
  branch: optionalTrimmed,
  search: optionalTrimmed,
});

const applicationsFilterSchema = z.object({
  status: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(ALL_STATUSES as [Status, ...Status[]]).optional()
  ),
  search: optionalTrimmed,
});

// Create a recruiter account (and its company if new).
router.post(
  '/recruiters',
  asyncHandler(async (req, res) => {
    const b = parse(recruiterSchema, req.body);
    const email = b.email.toLowerCase();
    if (await queryOne(`SELECT 1 FROM users WHERE email = $1`, [email])) {
      throw conflict('Email already registered');
    }
    const hash = await bcrypt.hash(b.password, 10);
    let id: string;
    try {
      id = await withTx(async (db) => {
        const c = await db.query(
          `INSERT INTO companies (name) VALUES ($1)
           ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [b.companyName]
        );
        const u = await db.query(
          `INSERT INTO users (email, password_hash, name, role, company_id)
           VALUES ($1, $2, $3, 'recruiter', $4) RETURNING id`,
          [email, hash, b.name, c.rows[0].id]
        );
        return u.rows[0].id as string;
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) throw conflict('Email already registered');
      throw err;
    }
    res.status(201).json({ id });
  })
);

// All students (paginated, default limit 20, max 100, optional branch/search filters).
router.get(
  '/students',
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query as Record<string, unknown>);
    const filters = parse(studentsFilterSchema, req.query);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.branch) {
      params.push(filters.branch);
      conditions.push(`lower(btrim(sp.branch)) = lower(btrim($${params.length}))`);
    }
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(
        `(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR coalesce(sp.registration_number, '') ILIKE $${params.length})`
      );
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM users u JOIN student_profiles sp ON sp.user_id = u.id
        ${whereClause}`,
      params
    );
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rows = await query(
      `SELECT u.id, u.name, u.email, sp.branch, sp.cgpa::float AS cgpa, sp.backlogs,
              sp.registration_number AS "registrationNumber",
              sp.graduation_year AS "graduationYear"
         FROM users u JOIN student_profiles sp ON sp.user_id = u.id
        ${whereClause}
        ORDER BY u.name ASC, u.id ASC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

// Every application (paginated, default limit 20, max 100, optional status/search filters).
router.get(
  '/applications',
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query as Record<string, unknown>);
    const filters = parse(applicationsFilterSchema, req.query);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.status) {
      params.push(filters.status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (filters.search) {
      params.push(`%${filters.search}%`);
      conditions.push(
        `(u.name ILIKE $${params.length} OR j.title ILIKE $${params.length} OR c.name ILIKE $${params.length})`
      );
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
         FROM applications a
         JOIN users u ON u.id = a.student_id
         JOIN jobs j ON j.id = a.job_id
         JOIN companies c ON c.id = j.company_id
        ${whereClause}`,
      params
    );
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rows = await query(
      `SELECT a.id, a.status, a.student_id AS "studentId", (a.resume_key IS NOT NULL) AS "hasResume",
              u.name AS "studentName", j.title AS "jobTitle", c.name AS "companyName",
              a.first_preference_profile_id AS "firstPreferenceProfileId",
              COALESCE(a.first_preference_title_snapshot, fp.title) AS "firstPreferenceTitle",
              a.second_preference_profile_id AS "secondPreferenceProfileId",
              COALESCE(a.second_preference_title_snapshot, sp2.title) AS "secondPreferenceTitle"
         FROM applications a
         JOIN users u ON u.id = a.student_id
         JOIN jobs j ON j.id = a.job_id
         JOIN companies c ON c.id = j.company_id
         LEFT JOIN job_profiles fp ON fp.id = a.first_preference_profile_id
         LEFT JOIN job_profiles sp2 ON sp2.id = a.second_preference_profile_id
        ${whereClause}
        ORDER BY a.updated_at DESC, a.id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

// CGPA change requests queue (paginated + status/search filters + pendingCount).
router.get(
  '/cgpa-requests',
  asyncHandler(async (req, res) => {
    res.json(await listAdminCgpaRequests(req.query as Record<string, unknown>));
  })
);

router.get(
  '/cgpa-requests/:id',
  asyncHandler(async (req, res) => {
    res.json(await getAdminCgpaRequestById(req.params.id));
  })
);

router.post(
  '/cgpa-requests/:id/approve',
  asyncHandler(async (req, res) => {
    res.json(await approveCgpaRequest(currentUser(req), req.params.id, req.body));
  })
);

router.post(
  '/cgpa-requests/:id/reject',
  asyncHandler(async (req, res) => {
    res.json(await rejectCgpaRequest(currentUser(req), req.params.id, req.body));
  })
);

export default router;
