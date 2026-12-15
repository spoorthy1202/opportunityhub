import { query, queryOne } from '../db/pool';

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

export interface PerJobFunnelRow {
  jobId: string;
  title: string;
  companyName: string;
  deadline: string;
  eligible: number;
  applied: number;
  shortlisted: number;
  interview: number;
  selected: number;
}

interface OverviewRow {
  students: number;
  companies: number;
  openJobs: number;
  applications: number;
  studentsPlaced: number;
}

interface BranchPlacementRow {
  branch: string;
  students: number;
  placed: number;
}

interface OverrideRow {
  id: string;
  from: string | null;
  to: string;
  note: string;
  at: string;
  actorName: string;
  studentName: string;
  jobTitle: string;
}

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
   ORDER BY j.created_at DESC, j.id DESC`;

export async function getRecruiterAnalytics(companyId: string | null) {
  const perJob = await query<PerJobFunnelRow>(
    PER_JOB_SQL.replace('{{WHERE}}', 'WHERE j.company_id = $1'),
    [companyId]
  );

  // Count distinct students eligible for at least one of this company's jobs so
  // overlapping eligibility across multiple roles is never double-counted.
  const distinctEligibleRow = await queryOne<{ eligible: number }>(
    `SELECT COUNT(DISTINCT sp.user_id)::int AS eligible
       FROM student_profiles sp
      WHERE EXISTS (
        SELECT 1
          FROM jobs j
         WHERE j.company_id = $1
           AND ${ELIGIBILITY_SQL_PREDICATE}
      )`,
    [companyId]
  );

  const totals = perJob.reduce(
    (acc, row) => ({
      eligible: acc.eligible,
      applied: acc.applied + row.applied,
      selected: acc.selected + row.selected,
    }),
    { eligible: distinctEligibleRow?.eligible ?? 0, applied: 0, selected: 0 }
  );

  return { totals, perJob };
}

export async function getAdminAnalytics() {
  const perJob = await query<PerJobFunnelRow>(PER_JOB_SQL.replace('{{WHERE}}', ''));

  const [overview] = await query<OverviewRow>(
    `SELECT (SELECT COUNT(*)::int FROM users WHERE role = 'student') AS students,
            (SELECT COUNT(*)::int FROM companies) AS companies,
            (SELECT COUNT(*)::int FROM jobs WHERE is_open) AS "openJobs",
            (SELECT COUNT(*)::int FROM applications WHERE status <> 'withdrawn') AS applications,
            (SELECT COUNT(DISTINCT student_id)::int FROM applications WHERE status = 'selected') AS "studentsPlaced"`
  );

  const byBranch = await query<BranchPlacementRow>(
    `SELECT sp.branch,
            COUNT(DISTINCT sp.user_id)::int AS students,
            COUNT(DISTINCT a.student_id) FILTER (WHERE a.status = 'selected')::int AS placed
       FROM student_profiles sp
       LEFT JOIN applications a ON a.student_id = sp.user_id
      GROUP BY sp.branch
      ORDER BY sp.branch ASC`
  );

  const overrides = await query<OverrideRow>(
    `SELECT e.id, e.from_status AS "from", e.to_status AS "to", e.note, e.created_at AS "at",
            u.name AS "actorName", s.name AS "studentName", j.title AS "jobTitle"
       FROM application_events e
       JOIN users u ON u.id = e.actor_id
       JOIN applications a ON a.id = e.application_id
       JOIN users s ON s.id = a.student_id
       JOIN jobs j ON j.id = a.job_id
      WHERE e.is_override = true
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT 20`
  );

  return { overview, perJob, byBranch, overrides };
}
