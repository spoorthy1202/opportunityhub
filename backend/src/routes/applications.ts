import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler, forbidden, notFound, parse, parseUuid } from '../utils/errors';
import { paginated, parsePagination } from '../utils/pagination';
import { ALL_STATUSES, Status, adminApplyOnBehalf, changeStatus } from '../services/applications';

const router = Router();
router.use(authenticate);

const mineFilterSchema = z.object({
  status: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(ALL_STATUSES as [Status, ...Status[]]).optional()
  ),
});

// Student: my applications with job info (paginated + optional status filter).
router.get(
  '/mine',
  requireRole('student'),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query as Record<string, unknown>);
    const filters = parse(mineFilterSchema, req.query);
    const studentId = currentUser(req).id;

    const conditions = ['a.student_id = $1'];
    const params: unknown[] = [studentId];
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`a.status = $${params.length}`);
    }
    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM applications a ${whereClause}`,
      params
    );
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rows = await query(
      `SELECT a.id, a.status, a.created_at AS "appliedAt", a.updated_at AS "updatedAt",
              j.id AS "jobId", j.title, j.type, j.deadline, c.name AS "companyName",
              a.first_preference_profile_id AS "firstPreferenceProfileId",
              COALESCE(a.first_preference_title_snapshot, fp.title) AS "firstPreferenceTitle",
              a.second_preference_profile_id AS "secondPreferenceProfileId",
              COALESCE(a.second_preference_title_snapshot, sp2.title) AS "secondPreferenceTitle"
         FROM applications a
         JOIN jobs j ON j.id = a.job_id
         JOIN companies c ON c.id = j.company_id
         LEFT JOIN job_profiles fp ON fp.id = a.first_preference_profile_id
         LEFT JOIN job_profiles sp2 ON sp2.id = a.second_preference_profile_id
        ${whereClause}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, pg.limit, pg.offset]
    );
    res.json(paginated(rows, countRow?.total ?? 0, pg));
  })
);

const statusSchema = z.object({
  status: z.enum(ALL_STATUSES as [Status, ...Status[]]),
  note: z.string().trim().max(500).optional(),
  override: z.boolean().optional(),
});

// Recruiter/admin move applications along the lifecycle; student may withdraw.
router.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const applicationId = parseUuid(req.params.id, 'application ID');
    const b = parse(statusSchema, req.body);
    if (b.override && currentUser(req).role !== 'admin') throw forbidden('Only admins can override');
    res.json(await changeStatus(currentUser(req), applicationId, b.status, { note: b.note, override: b.override }));
  })
);

// Audit trail. Student: own; recruiter: own company; admin: all.
router.get(
  '/:id/history',
  asyncHandler(async (req, res) => {
    const applicationId = parseUuid(req.params.id, 'application ID');
    const user = currentUser(req);
    const app = await queryOne<{ student_id: string; company_id: string }>(
      `SELECT a.student_id, j.company_id FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = $1`,
      [applicationId]
    );
    if (!app) throw notFound('Application not found');
    if (user.role === 'student' && app.student_id !== user.id) throw forbidden();
    if (user.role === 'recruiter' && app.company_id !== user.companyId) throw forbidden();

    res.json(
      await query(
        `SELECT e.from_status AS "from", e.to_status AS "to", e.is_override AS "isOverride", e.note,
                e.created_at AS "at", u.name AS "actorName", u.role AS "actorRole"
           FROM application_events e JOIN users u ON u.id = e.actor_id
          WHERE e.application_id = $1
          ORDER BY e.created_at ASC, e.id ASC`,
        [applicationId]
      )
    );
  })
);

const onBehalfSchema = z.object({
  jobId: z.string().uuid(),
  studentId: z.string().uuid(),
  note: z.string().trim().min(3),
  firstPreferenceProfileId: z.string().uuid().nullable().optional(),
  secondPreferenceProfileId: z.string().uuid().nullable().optional(),
});

// Admin override: add a student to a job bypassing deadline/eligibility,
// while enforcing valid drive preferences when configured.
router.post(
  '/override',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const b = parse(onBehalfSchema, req.body);
    res.status(201).json(
      await adminApplyOnBehalf(currentUser(req), b.jobId, b.studentId, b.note, {
        firstPreferenceProfileId: b.firstPreferenceProfileId,
        secondPreferenceProfileId: b.secondPreferenceProfileId,
      })
    );
  })
);

export default router;
