import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, forbidden, notFound, parse } from '../utils/errors';
import { paginated, parsePagination } from '../utils/pagination';
import { evaluateEligibility } from '../services/eligibility';
import { applyToJob } from '../services/applications';

const router = Router();
router.use(authenticate);

const JOB_COLS = `j.id, j.title, j.description, j.type, j.min_cgpa::float AS "minCgpa",
  j.max_backlogs AS "maxBacklogs", j.allowed_branches AS "allowedBranches", j.deadline,
  j.is_open AS "isOpen", j.created_at AS "createdAt", j.company_id AS "companyId", c.name AS "companyName"`;

async function studentFacts(userId: string) {
  return queryOne<{ branch: string; cgpa: number; backlogs: number }>(
    `SELECT branch, cgpa::float AS cgpa, backlogs FROM student_profiles WHERE user_id = $1`,
    [userId]
  );
}

const toCriteria = (j: any) => ({
  min_cgpa: j.minCgpa,
  max_backlogs: j.maxBacklogs,
  allowed_branches: j.allowedBranches as string[],
});

/**
 * Students: open jobs with an eligibility verdict and applied flag per job.
 * Recruiters: their company's jobs. Admins: everything.
 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const pg = parsePagination(req.query as Record<string, unknown>);

    if (user.role === 'student') {
      const countRow = await queryOne<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM jobs WHERE is_open = true`
      );
      const jobs = await query(
        `SELECT ${JOB_COLS},
                EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.student_id = $1) AS "hasApplied"
           FROM jobs j JOIN companies c ON c.id = j.company_id
          WHERE j.is_open = true
          ORDER BY j.deadline ASC
          LIMIT $2 OFFSET $3`,
        [user.id, pg.limit, pg.offset]
      );
      const facts = await studentFacts(user.id);
      return res.json(
        paginated(
          jobs.map((j) => ({
            ...j,
            deadlinePassed: new Date(j.deadline) < new Date(),
            eligibility: facts ? evaluateEligibility(facts, toCriteria(j)) : null,
          })),
          countRow?.total ?? 0,
          pg
        )
      );
    }

    const where = user.role === 'recruiter' ? 'WHERE j.company_id = $1' : '';
    const baseParams = user.role === 'recruiter' ? [user.companyId] : [];
    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM jobs j ${where}`,
      baseParams
    );
    const limitIdx = baseParams.length + 1;
    const offsetIdx = baseParams.length + 2;
    const rows = await query(
      `SELECT ${JOB_COLS} FROM jobs j JOIN companies c ON c.id = j.company_id ${where}
       ORDER BY j.created_at DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...baseParams, pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

const createSchema = z.object({
  title: z.string().min(2),
  description: z.string().default(''),
  type: z.enum(['placement', 'internship']),
  minCgpa: z.number().min(0).max(10),
  maxBacklogs: z.number().int().min(0),
  allowedBranches: z.array(z.string().min(1)).default([]),
  deadline: z.string().datetime({ offset: true }),
  companyId: z.string().uuid().optional(), // admins only
});

router.post(
  '/',
  requireRole('recruiter', 'admin'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const b = parse(createSchema, req.body);
    const companyId = user.role === 'recruiter' ? user.companyId : b.companyId;
    if (!companyId) throw forbidden('A company is required to post a job');

    const job = await queryOne(
      `INSERT INTO jobs (company_id, created_by, title, description, type, min_cgpa, max_backlogs, allowed_branches, deadline)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [companyId, user.id, b.title, b.description, b.type, b.minCgpa, b.maxBacklogs, b.allowedBranches, b.deadline]
    );
    res.status(201).json(job);
  })
);

const patchSchema = z.object({
  isOpen: z.boolean().optional(),
  deadline: z.string().datetime({ offset: true }).optional(),
});

// Recruiters can close their jobs; admins can additionally extend deadlines (override).
router.patch(
  '/:id',
  requireRole('recruiter', 'admin'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const b = parse(patchSchema, req.body);
    const job = await queryOne<{ company_id: string }>(`SELECT company_id FROM jobs WHERE id = $1`, [req.params.id]);
    if (!job) throw notFound('Job not found');
    if (user.role === 'recruiter' && job.company_id !== user.companyId) throw forbidden('Not your company');
    if (user.role === 'recruiter' && b.deadline) throw forbidden('Only admins can change deadlines');

    await query(
      `UPDATE jobs SET is_open = COALESCE($2, is_open), deadline = COALESCE($3, deadline) WHERE id = $1`,
      [req.params.id, b.isOpen ?? null, b.deadline ?? null]
    );
    res.json({ ok: true });
  })
);

// Eligibility preview for the logged-in student.
router.get(
  '/:id/eligibility',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const job = await queryOne(
      `SELECT ${JOB_COLS} FROM jobs j JOIN companies c ON c.id = j.company_id WHERE j.id = $1`,
      [req.params.id]
    );
    if (!job) throw notFound('Job not found');
    const facts = await studentFacts(user.id);
    if (!facts) throw notFound('Student profile not found');
    res.json(evaluateEligibility(facts, toCriteria(job)));
  })
);

router.post(
  '/:id/apply',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await applyToJob(currentUser(req), req.params.id));
  })
);

// Applicants for a job (recruiter of that company, or admin).
router.get(
  '/:id/applications',
  requireRole('recruiter', 'admin'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const pg = parsePagination(req.query as Record<string, unknown>);
    const job = await queryOne<{ company_id: string }>(`SELECT company_id FROM jobs WHERE id = $1`, [req.params.id]);
    if (!job) throw notFound('Job not found');
    if (user.role === 'recruiter' && job.company_id !== user.companyId) throw forbidden('Not your company');

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM applications WHERE job_id = $1`,
      [req.params.id]
    );
    const rows = await query(
      `SELECT a.id, a.status, a.created_at AS "appliedAt", a.updated_at AS "updatedAt",
              u.id AS "studentId", u.name, u.email, sp.branch, sp.cgpa::float AS cgpa, sp.backlogs
         FROM applications a
         JOIN users u ON u.id = a.student_id
         JOIN student_profiles sp ON sp.user_id = a.student_id
        WHERE a.job_id = $1
        ORDER BY a.created_at ASC
        LIMIT $2 OFFSET $3`,
      [req.params.id, pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

export default router;
