import { Router } from 'express';
import { query } from '../db/pool';
import { authenticate, currentUser, requireRole } from '../middleware/auth';
import { asyncHandler } from '../utils/errors';

const router = Router();
router.use(authenticate);

/**
 * SQL predicate mirroring services/eligibility.ts (`evaluateEligibility`).
 * Cross-checked against `evaluateEligibility` in integration tests so the two
 * cannot silently drift apart.
 */
export const ELIGIBILITY_SQL_PREDICATE = `
  sp.cgpa >= j.min_cgpa
  AND sp.backlogs <= j.max_backlogs
  AND (cardinality(j.allowed_branches) = 0
       OR lower(btrim(sp.branch)) = ANY (SELECT lower(btrim(b)) FROM unnest(j.allowed_branches) AS b))
`;

/**
 * Eligible = students whose profile satisfies the job's criteria, computed in SQL.
 * Applied excludes withdrawn applications.
 */
const PER_JOB_SQL = `
  SELECT j.id AS "jobId", j.title, c.name AS "companyName", j.deadline,
         (SELECT COUNT(*)::int FROM student_profiles sp
           WHERE ${ELIGIBILITY_SQL_PREDICATE}
         ) AS eligible,
         COUNT(a.id) FILTER (WHERE a.status <> 'withdrawn')::int AS applied,
         COUNT(a.id) FILTER (WHERE a.status = 'shortlisted')::int AS shortlisted,
         COUNT(a.id) FILTER (WHERE a.status = 'interview')::int AS interview,
         COUNT(a.id) FILTER (WHERE a.status = 'selected')::int AS selected
    FROM jobs j
    JOIN companies c ON c.id = j.company_id
    LEFT JOIN applications a ON a.job_id = j.id
   {{WHERE}}
   GROUP BY j.id, c.name
   ORDER BY j.created_at DESC`;

router.get(
  '/recruiter',
  requireRole('recruiter'),
  asyncHandler(async (req, res) => {
    const user = currentUser(req);
    const perJob = await query(PER_JOB_SQL.replace('{{WHERE}}', 'WHERE j.company_id = $1'), [user.companyId]);
    const totals = perJob.reduce(
      (t, r: any) => ({
        eligible: t.eligible + r.eligible,
        applied: t.applied + r.applied,
        selected: t.selected + r.selected,
      }),
      { eligible: 0, applied: 0, selected: 0 }
    );
    res.json({ totals, perJob });
  })
);

router.get(
  '/admin',
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    const perJob = await query(PER_JOB_SQL.replace('{{WHERE}}', ''));

    const [overview] = await query(
      `SELECT (SELECT COUNT(*)::int FROM users WHERE role = 'student') AS students,
              (SELECT COUNT(*)::int FROM companies) AS companies,
              (SELECT COUNT(*)::int FROM jobs WHERE is_open) AS "openJobs",
              (SELECT COUNT(*)::int FROM applications WHERE status <> 'withdrawn') AS applications,
              (SELECT COUNT(DISTINCT student_id)::int FROM applications WHERE status = 'selected') AS "studentsPlaced"`
    );

    const byBranch = await query(
      `SELECT sp.branch,
              COUNT(DISTINCT sp.user_id)::int AS students,
              COUNT(DISTINCT a.student_id) FILTER (WHERE a.status = 'selected')::int AS placed
         FROM student_profiles sp
         LEFT JOIN applications a ON a.student_id = sp.user_id
        GROUP BY sp.branch
        ORDER BY sp.branch`
    );

    const overrides = await query(
      `SELECT e.id, e.from_status AS "from", e.to_status AS "to", e.note, e.created_at AS "at",
              u.name AS "actorName", s.name AS "studentName", j.title AS "jobTitle"
         FROM application_events e
         JOIN users u ON u.id = e.actor_id
         JOIN applications a ON a.id = e.application_id
         JOIN users s ON s.id = a.student_id
         JOIN jobs j ON j.id = a.job_id
        WHERE e.is_override = true
        ORDER BY e.created_at DESC LIMIT 20`
    );

    res.json({ overview, perJob, byBranch, overrides });
  })
);

export default router;
