import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, forbidden, notFound, parse } from '../utils/errors';
import { paginated, parsePagination } from '../utils/pagination';
import { ALL_STATUSES, Status, adminApplyOnBehalf, changeStatus } from '../services/applications';

const router = Router();
router.use(authenticate);

// Student: my applications with job info (paginated).
router.get(
  '/mine',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query as Record<string, unknown>);
    const studentId = currentUser(req).id;
    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM applications WHERE student_id = $1`,
      [studentId]
    );
    const rows = await query(
      `SELECT a.id, a.status, a.created_at AS "appliedAt", a.updated_at AS "updatedAt",
              j.id AS "jobId", j.title, j.type, j.deadline, c.name AS "companyName"
         FROM applications a
         JOIN jobs j ON j.id = a.job_id
         JOIN companies c ON c.id = j.company_id
        WHERE a.student_id = $1
        ORDER BY a.created_at DESC
        LIMIT $2 OFFSET $3`,
      [studentId, pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

const statusSchema = z.object({
  status: z.enum(ALL_STATUSES as [Status, ...Status[]]),
  note: z.string().max(500).optional(),
  override: z.boolean().optional(),
});

// Recruiter/admin move applications along the lifecycle; student may withdraw.
router.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const b = parse(statusSchema, req.body);
    if (b.override && currentUser(req).role !== 'admin') throw forbidden('Only admins can override');
    res.json(await changeStatus(currentUser(req), req.params.id, b.status, { note: b.note, override: b.override }));
  })
);

// Audit trail. Student: own; recruiter: own company; admin: all.
router.get(
  '/:id/history',
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const app = await queryOne<{ student_id: string; company_id: string }>(
      `SELECT a.student_id, j.company_id FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = $1`,
      [req.params.id]
    );
    if (!app) throw notFound('Application not found');
    if (user.role === 'student' && app.student_id !== user.id) throw forbidden();
    if (user.role === 'recruiter' && app.company_id !== user.companyId) throw forbidden();

    res.json(
      await query(
        `SELECT e.from_status AS "from", e.to_status AS "to", e.is_override AS "isOverride", e.note,
                e.created_at AS "at", u.name AS "actorName", u.role AS "actorRole"
           FROM application_events e JOIN users u ON u.id = e.actor_id
          WHERE e.application_id = $1 ORDER BY e.created_at ASC`,
        [req.params.id]
      )
    );
  })
);

const onBehalfSchema = z.object({
  jobId: z.string().uuid(),
  studentId: z.string().uuid(),
  note: z.string().min(3),
});

// Admin override: add a student to a job bypassing deadline/eligibility.
router.post(
  '/override',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const b = parse(onBehalfSchema, req.body);
    res.status(201).json(await adminApplyOnBehalf(currentUser(req), b.jobId, b.studentId, b.note));
  })
);

export default router;
