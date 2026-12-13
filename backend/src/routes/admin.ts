import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, queryOne, withTx } from '../db/pool';
import { authenticate, requireRole } from '../middleware/auth';
import { asyncHandler, conflict, isPgUniqueViolation, parse } from '../utils/errors';
import { paginated, parsePagination } from '../utils/pagination';

const router = Router();
router.use(authenticate, requireRole('admin'));

const recruiterSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  companyName: z.string().min(2),
});

// Create a recruiter account (and its company if new).
router.post(
  '/recruiters',
  asyncHandler(async (req, res) => {
    const b = parse(recruiterSchema, req.body);
    if (await queryOne(`SELECT 1 FROM users WHERE email = $1`, [b.email.toLowerCase()])) {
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
          [b.email.toLowerCase(), hash, b.name, c.rows[0].id]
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

// All students (paginated, for the override-apply picker).
router.get(
  '/students',
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query as Record<string, unknown>, { defaultLimit: 50 });
    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM users u JOIN student_profiles sp ON sp.user_id = u.id`
    );
    const rows = await query(
      `SELECT u.id, u.name, u.email, sp.branch, sp.cgpa::float AS cgpa, sp.backlogs
         FROM users u JOIN student_profiles sp ON sp.user_id = u.id
        ORDER BY u.name
        LIMIT $1 OFFSET $2`,
      [pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

// Every application (paginated, for the admin status-override table).
router.get(
  '/applications',
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query as Record<string, unknown>);
    const countRow = await queryOne<{ total: number }>(`SELECT COUNT(*)::int AS total FROM applications`);
    const rows = await query(
      `SELECT a.id, a.status, u.name AS "studentName", j.title AS "jobTitle", c.name AS "companyName"
         FROM applications a
         JOIN users u ON u.id = a.student_id
         JOIN jobs j ON j.id = a.job_id
         JOIN companies c ON c.id = j.company_id
        ORDER BY a.updated_at DESC
        LIMIT $1 OFFSET $2`,
      [pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

export default router;
