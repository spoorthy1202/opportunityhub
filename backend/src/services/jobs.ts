import { z } from 'zod';
import { query, queryOne, withTx } from '../db/pool';
import { AuthUser } from '../utils/jwt';
import { badRequest, conflict, forbidden, notFound, parse, parseUuid } from '../utils/errors';
import { paginated, parsePagination } from '../utils/pagination';
import { ALL_STATUSES, Status } from './applications';
import { evaluateEligibility } from './eligibility';
import {
  confirmedFileExists,
  isConfirmedJdKey,
  isStagedJdKey,
  newJdKey,
  promoteStagedPdf,
} from './storage';

export type RolePreferenceMode = 'none' | 'single' | 'ranked_two';

export interface JobProfileItem {
  id: string;
  title: string;
  compensation: string | null;
  description: string;
  sortOrder: number;
}

export interface JobRoundItem {
  id: string;
  name: string;
  scheduledAt: string | null;
  details: string;
  sortOrder: number;
}

const JOB_COLS = `j.id, j.title, j.description, j.type, j.min_cgpa::float AS "minCgpa",
  j.max_backlogs AS "maxBacklogs", j.allowed_branches AS "allowedBranches", j.deadline,
  j.is_open AS "isOpen", j.created_at AS "createdAt", j.company_id AS "companyId", c.name AS "companyName",
  j.preference_mode AS "preferenceMode", (j.jd_key IS NOT NULL) AS "hasJd"`;

interface JobRow {
  id: string;
  title: string;
  description: string;
  type: 'placement' | 'internship';
  minCgpa: number;
  maxBacklogs: number;
  allowedBranches: string[];
  deadline: string;
  isOpen: boolean;
  createdAt: string;
  companyId: string;
  companyName: string;
  preferenceMode: RolePreferenceMode;
  hasJd: boolean;
}

interface StudentJobRow extends JobRow {
  applicationStatus: Status | null;
}

interface StudentFactsRow {
  branch: string;
  cgpa: number;
  backlogs: number;
}

interface ApplicantRow {
  id: string;
  status: Status;
  appliedAt: string;
  updatedAt: string;
  studentId: string;
  name: string;
  email: string;
  branch: string;
  cgpa: number;
  appliedCgpa: number | null;
  backlogs: number;
  hasResume: boolean;
  firstPreferenceProfileId: string | null;
  firstPreferenceTitle: string | null;
  secondPreferenceProfileId: string | null;
  secondPreferenceTitle: string | null;
}

const optionalTrimmed = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : typeof v === 'string' ? v.trim() : v),
  z.string().max(200).optional()
);

const nullableCompensation = z.preprocess(
  (v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string') {
      const t = v.trim();
      return t === '' ? null : t;
    }
    return v;
  },
  z.string().max(120).nullable()
);

const nullableDateTime = z.preprocess(
  (v) => (v === '' || v === undefined ? null : v),
  z.string().datetime({ offset: true }).nullable()
);

const profileInputSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(120),
  compensation: nullableCompensation.default(null),
  description: z.string().trim().max(2000).default(''),
});

const roundInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(120),
  scheduledAt: nullableDateTime.default(null),
  details: z.string().trim().max(500).default(''),
});

const preferenceModeSchema = z.enum(['none', 'single', 'ranked_two']);

const listJobsQuerySchema = z.object({
  search: optionalTrimmed,
  type: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['placement', 'internship']).optional()
  ),
  status: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['open', 'closed']).optional()
  ),
  sort: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['deadline_asc', 'deadline_desc', 'created_desc']).optional()
  ),
});

const listApplicantsQuerySchema = z.object({
  status: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(ALL_STATUSES as [Status, ...Status[]]).optional()
  ),
  branch: optionalTrimmed,
  search: optionalTrimmed,
  sort: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.enum(['applied_asc', 'applied_desc', 'cgpa_desc', 'cgpa_asc']).optional()
  ),
});

export const createJobSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).default(''),
  type: z.enum(['placement', 'internship']),
  minCgpa: z.number().min(0).max(10),
  maxBacklogs: z.number().int().min(0),
  allowedBranches: z.array(z.string().trim().min(1)).default([]),
  deadline: z.string().datetime({ offset: true }),
  companyId: z.string().uuid().optional(),
  preferenceMode: preferenceModeSchema.default('none'),
  jdKey: z.string().nullable().optional(),
  profiles: z.array(profileInputSchema).max(20).optional(),
  rounds: z.array(roundInputSchema).max(20).optional(),
});

export const patchJobSchema = z
  .object({
    isOpen: z.boolean().optional(),
    deadline: z.string().datetime({ offset: true }).optional(),
    title: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().max(5000).optional(),
    type: z.enum(['placement', 'internship']).optional(),
    minCgpa: z.number().min(0).max(10).optional(),
    maxBacklogs: z.number().int().min(0).optional(),
    allowedBranches: z.array(z.string().trim().min(1)).optional(),
    preferenceMode: preferenceModeSchema.optional(),
    jdKey: z.string().nullable().optional(),
    profiles: z.array(profileInputSchema).max(20).optional(),
    rounds: z.array(roundInputSchema).max(20).optional(),
  })
  .refine(
    (v) =>
      v.isOpen !== undefined ||
      v.deadline !== undefined ||
      v.title !== undefined ||
      v.description !== undefined ||
      v.type !== undefined ||
      v.minCgpa !== undefined ||
      v.maxBacklogs !== undefined ||
      v.allowedBranches !== undefined ||
      v.preferenceMode !== undefined ||
      v.jdKey !== undefined ||
      v.profiles !== undefined ||
      v.rounds !== undefined,
    {
      message: 'Provide at least one field to update',
    }
  );

const JOB_SORT_SQL: Record<'deadline_asc' | 'deadline_desc' | 'created_desc', string> = {
  deadline_asc: 'j.deadline ASC, j.id ASC',
  deadline_desc: 'j.deadline DESC, j.id DESC',
  created_desc: 'j.created_at DESC, j.id DESC',
};

const APPLICANT_SORT_SQL: Record<'applied_asc' | 'applied_desc' | 'cgpa_desc' | 'cgpa_asc', string> = {
  applied_asc: 'a.created_at ASC, a.id ASC',
  applied_desc: 'a.created_at DESC, a.id DESC',
  cgpa_desc: 'sp.cgpa DESC, a.created_at ASC, a.id ASC',
  cgpa_asc: 'sp.cgpa ASC, a.created_at ASC, a.id ASC',
};

/**
 * Pure domain invariant check (exported for unit tests):
 *  - 0 or 1 profile -> preferenceMode must be 'none'
 *  - 2+ profiles    -> preferenceMode must be 'single' or 'ranked_two'
 */
export function validatePreferenceModeForProfiles(
  preferenceMode: RolePreferenceMode,
  profileCount: number
) {
  if (profileCount <= 1 && preferenceMode !== 'none') {
    throw badRequest('Role preference selection requires at least two profiles in the drive');
  }
  if (profileCount >= 2 && preferenceMode === 'none') {
    throw badRequest('Multi-profile drives must specify single or ranked role preferences');
  }
}

/**
 * Pure compensation normalizer (exported for unit tests):
 * Trims realistic strings (fixed CTC, range, stipend, or explicit "0") and maps
 * empty/whitespace/null values to `null` (undisclosed).
 */
export function normalizeCompensation(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

async function resolveJdKeyForCompany(jdKey: string, companyId: string): Promise<string> {
  if (isStagedJdKey(jdKey)) {
    if (!jdKey.startsWith(`staging/jds/${companyId}/`)) {
      throw forbidden('Job description does not belong to this company');
    }
    return promoteStagedPdf(jdKey, newJdKey(companyId));
  }
  if (isConfirmedJdKey(jdKey)) {
    if (!jdKey.startsWith(`jds/${companyId}/`)) {
      throw forbidden('Job description does not belong to this company');
    }
    if (!(await confirmedFileExists(jdKey))) {
      throw badRequest('Job description PDF was not uploaded');
    }
    return jdKey;
  }
  throw badRequest('Invalid job description file key');
}

async function studentFacts(userId: string) {
  return queryOne<StudentFactsRow>(
    `SELECT branch, cgpa::float AS cgpa, backlogs FROM student_profiles WHERE user_id = $1`,
    [userId]
  );
}

function toCriteria(j: Pick<JobRow, 'minCgpa' | 'maxBacklogs' | 'allowedBranches'>) {
  return {
    min_cgpa: j.minCgpa,
    max_backlogs: j.maxBacklogs,
    allowed_branches: j.allowedBranches,
  };
}

async function fetchDriveDetailsForJobs(jobIds: string[], includeAppCounts: boolean) {
  const profilesMap = new Map<string, JobProfileItem[]>();
  const roundsMap = new Map<string, JobRoundItem[]>();
  const appCountsMap = new Map<string, number>();

  if (jobIds.length === 0) {
    return { profilesMap, roundsMap, appCountsMap };
  }

  const [profileRows, roundRows, countRows] = await Promise.all([
    query<{
      id: string;
      jobId: string;
      title: string;
      compensation: string | null;
      description: string;
      sortOrder: number;
    }>(
      `SELECT id, job_id AS "jobId", title, compensation, description, sort_order AS "sortOrder"
         FROM job_profiles
        WHERE job_id = ANY($1::uuid[])
        ORDER BY sort_order ASC, created_at ASC, id ASC`,
      [jobIds]
    ),
    query<{
      id: string;
      jobId: string;
      name: string;
      scheduledAt: string | null;
      details: string;
      sortOrder: number;
    }>(
      `SELECT id, job_id AS "jobId", name, scheduled_at AS "scheduledAt", details, sort_order AS "sortOrder"
         FROM job_rounds
        WHERE job_id = ANY($1::uuid[])
        ORDER BY sort_order ASC, created_at ASC, id ASC`,
      [jobIds]
    ),
    includeAppCounts
      ? query<{ jobId: string; count: number }>(
          `SELECT job_id AS "jobId", COUNT(*)::int AS count
             FROM applications
            WHERE job_id = ANY($1::uuid[])
            GROUP BY job_id`,
          [jobIds]
        )
      : Promise.resolve([]),
  ]);

  for (const row of profileRows) {
    const arr = profilesMap.get(row.jobId) ?? [];
    arr.push({
      id: row.id,
      title: row.title,
      compensation: row.compensation,
      description: row.description,
      sortOrder: row.sortOrder,
    });
    profilesMap.set(row.jobId, arr);
  }

  for (const row of roundRows) {
    const arr = roundsMap.get(row.jobId) ?? [];
    arr.push({
      id: row.id,
      name: row.name,
      scheduledAt: row.scheduledAt,
      details: row.details,
      sortOrder: row.sortOrder,
    });
    roundsMap.set(row.jobId, arr);
  }

  for (const row of countRows) {
    appCountsMap.set(row.jobId, row.count);
  }

  return { profilesMap, roundsMap, appCountsMap };
}

export async function listJobsForUser(user: AuthUser, rawQuery: Record<string, unknown>) {
  const pg = parsePagination(rawQuery);
  const filters = parse(listJobsQuerySchema, rawQuery);

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (user.role === 'student') {
    conditions.push('j.is_open = true');
  } else if (user.role === 'recruiter') {
    params.push(user.companyId);
    conditions.push(`j.company_id = $${params.length}`);
  }

  if (user.role !== 'student' && filters.status) {
    conditions.push(filters.status === 'open' ? 'j.is_open = true' : 'j.is_open = false');
  }

  if (filters.type) {
    params.push(filters.type);
    conditions.push(`j.type = $${params.length}`);
  }

  if (filters.search) {
    params.push(`%${filters.search}%`);
    conditions.push(`(j.title ILIKE $${params.length} OR c.name ILIKE $${params.length})`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderSql = JOB_SORT_SQL[filters.sort ?? (user.role === 'student' ? 'deadline_asc' : 'created_desc')];

  const countRow = await queryOne<{ total: number }>(
    `SELECT COUNT(*)::int AS total
       FROM jobs j
       JOIN companies c ON c.id = j.company_id
      ${whereClause}`,
    params
  );

  if (user.role === 'student') {
    const studentParamIdx = params.length + 1;
    const limitIdx = params.length + 2;
    const offsetIdx = params.length + 3;

    const jobs = await query<StudentJobRow>(
      `SELECT ${JOB_COLS},
              a.status AS "applicationStatus"
         FROM jobs j
         JOIN companies c ON c.id = j.company_id
         LEFT JOIN applications a ON a.job_id = j.id AND a.student_id = $${studentParamIdx}
        ${whereClause}
        ORDER BY ${orderSql}
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...params, user.id, pg.limit, pg.offset]
    );
    const [facts, details] = await Promise.all([
      studentFacts(user.id),
      fetchDriveDetailsForJobs(
        jobs.map((j) => j.id),
        false
      ),
    ]);
    return paginated(
      jobs.map((j) => ({
        ...j,
        profiles: details.profilesMap.get(j.id) ?? [],
        rounds: details.roundsMap.get(j.id) ?? [],
        hasApplied: j.applicationStatus !== null,
        deadlinePassed: new Date(j.deadline) < new Date(),
        eligibility: facts ? evaluateEligibility(facts, toCriteria(j)) : null,
      })),
      countRow?.total ?? 0,
      pg
    );
  }

  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;
  const rows = await query<JobRow>(
    `SELECT ${JOB_COLS}
       FROM jobs j
       JOIN companies c ON c.id = j.company_id
      ${whereClause}
      ORDER BY ${orderSql}
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...params, pg.limit, pg.offset]
  );

  const details = await fetchDriveDetailsForJobs(
    rows.map((j) => j.id),
    true
  );

  return paginated(
    rows.map((j) => ({
      ...j,
      profiles: details.profilesMap.get(j.id) ?? [],
      rounds: details.roundsMap.get(j.id) ?? [],
      applicationCount: details.appCountsMap.get(j.id) ?? 0,
    })),
    countRow?.total ?? 0,
    pg
  );
}

export async function createJobForUser(user: AuthUser, rawBody: unknown) {
  const b = parse(createJobSchema, rawBody);
  const companyId = user.role === 'recruiter' ? user.companyId : b.companyId;
  if (!companyId) throw forbidden('A company is required to post a job');

  const profiles = b.profiles ?? [];
  const rounds = b.rounds ?? [];
  validatePreferenceModeForProfiles(b.preferenceMode, profiles.length);

  let confirmedJdKey: string | null = null;
  if (b.jdKey) {
    confirmedJdKey = await resolveJdKeyForCompany(b.jdKey, companyId);
  }

  return withTx(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO jobs (
         company_id, created_by, title, description, type, min_cgpa, max_backlogs,
         allowed_branches, deadline, preference_mode, jd_key
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id`,
      [
        companyId,
        user.id,
        b.title,
        b.description,
        b.type,
        b.minCgpa,
        b.maxBacklogs,
        b.allowedBranches,
        b.deadline,
        b.preferenceMode,
        confirmedJdKey,
      ]
    );
    const jobId = rows[0].id;

    for (let i = 0; i < profiles.length; i++) {
      const p = profiles[i];
      await db.query(
        `INSERT INTO job_profiles (job_id, title, compensation, description, sort_order)
         VALUES ($1, $2, $3, $4, $5)`,
        [jobId, p.title, normalizeCompensation(p.compensation), p.description, i]
      );
    }

    for (let i = 0; i < rounds.length; i++) {
      const r = rounds[i];
      await db.query(
        `INSERT INTO job_rounds (job_id, name, scheduled_at, details, sort_order)
         VALUES ($1, $2, $3, $4, $5)`,
        [jobId, r.name, r.scheduledAt, r.details, i]
      );
    }

    return { id: jobId };
  });
}

function assertUniqueOptionalIds(ids: Array<string | undefined>, label: string) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id) continue;
    if (seen.has(id)) throw badRequest(`Duplicate ${label} ID in request`);
    seen.add(id);
  }
}

export async function patchJobForUser(user: AuthUser, rawJobId: string, rawBody: unknown) {
  const jobId = parseUuid(rawJobId, 'job ID');
  const b = parse(patchJobSchema, rawBody);

  return withTx(async (db) => {
    // Lock job row FOR UPDATE so concurrent applyToJob / adminApplyOnBehalf (FOR SHARE)
    // serialize cleanly against drive edits with zero race corruption or deadlocks.
    const { rows: jobRows } = await db.query<{
      id: string;
      company_id: string;
      type: 'placement' | 'internship';
      preference_mode: RolePreferenceMode;
      jd_key: string | null;
    }>(
      `SELECT id, company_id, type, preference_mode, jd_key
         FROM jobs
        WHERE id = $1
          FOR UPDATE`,
      [jobId]
    );
    const job = jobRows[0];
    if (!job) throw notFound('Job not found');
    if (user.role === 'recruiter' && job.company_id !== user.companyId) {
      throw forbidden('Not your company');
    }
    if (user.role === 'recruiter' && b.deadline !== undefined) {
      throw forbidden('Only admins can change deadlines');
    }

    let resolvedJdKey: string | null | undefined = undefined;
    if (b.jdKey !== undefined) {
      resolvedJdKey = b.jdKey === null ? null : await resolveJdKeyForCompany(b.jdKey, job.company_id);
    }

    const { rows: appExistsRows } = await db.query<{ has_apps: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM applications WHERE job_id = $1) AS has_apps`,
      [jobId]
    );
    const hasApplications = Boolean(appExistsRows[0]?.has_apps);

    const { rows: existingProfiles } = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM job_profiles WHERE job_id = $1`,
      [jobId]
    );
    const existingProfileById = new Map(existingProfiles.map((p) => [p.id, p]));

    const nextPreferenceMode = b.preferenceMode ?? job.preference_mode;

    if (b.preferenceMode !== undefined && b.preferenceMode !== job.preference_mode && hasApplications) {
      throw conflict('Preference mode cannot be changed after applications have been submitted');
    }

    if (b.type !== undefined && b.type !== job.type && hasApplications) {
      throw conflict('Opportunity type cannot be changed after applications have been submitted');
    }

    // Validate profile count vs preferenceMode whenever either changes
    const targetProfileCount = b.profiles !== undefined ? b.profiles.length : existingProfiles.length;
    if (b.profiles !== undefined || b.preferenceMode !== undefined) {
      validatePreferenceModeForProfiles(nextPreferenceMode, targetProfileCount);
    }

    if (b.profiles !== undefined) {
      assertUniqueOptionalIds(
        b.profiles.map((p) => p.id),
        'profile'
      );

      for (const p of b.profiles) {
        if (p.id && !existingProfileById.has(p.id)) {
          throw badRequest('Profile ID does not belong to this opportunity');
        }
      }

      const incomingIds = new Set(b.profiles.map((p) => p.id).filter(Boolean) as string[]);
      const removedIds = existingProfiles.map((p) => p.id).filter((id) => !incomingIds.has(id));

      if (hasApplications && removedIds.length > 0) {
        // Protect single-profile drives from profile deletion or replacement even when preference IDs are NULL
        if (job.preference_mode === 'none') {
          throw conflict(
            'Existing profile cannot be deleted or replaced after applications have been submitted'
          );
        }

        // Protect multi-profile drives from deleting any profile referenced by existing applications
        const { rows: refRows } = await db.query<{ title: string }>(
          `SELECT DISTINCT p.title
             FROM job_profiles p
            WHERE p.id = ANY($1::uuid[])
              AND EXISTS (
                SELECT 1 FROM applications a
                 WHERE a.job_id = $2
                   AND (a.first_preference_profile_id = p.id OR a.second_preference_profile_id = p.id)
              )`,
          [removedIds, jobId]
        );
        if (refRows.length > 0) {
          const names = refRows.map((r) => r.title).join(', ');
          throw conflict(`Cannot delete profile(s) referenced by existing applications: ${names}`);
        }
      }

      if (removedIds.length > 0) {
        await db.query(`DELETE FROM job_profiles WHERE job_id = $1 AND id = ANY($2::uuid[])`, [
          jobId,
          removedIds,
        ]);
      }

      for (let i = 0; i < b.profiles.length; i++) {
        const p = b.profiles[i];
        const comp = normalizeCompensation(p.compensation);
        if (p.id) {
          await db.query(
            `UPDATE job_profiles
                SET title = $3, compensation = $4, description = $5, sort_order = $6, updated_at = now()
              WHERE id = $1 AND job_id = $2`,
            [p.id, jobId, p.title, comp, p.description, i]
          );
        } else {
          await db.query(
            `INSERT INTO job_profiles (job_id, title, compensation, description, sort_order)
             VALUES ($1, $2, $3, $4, $5)`,
            [jobId, p.title, comp, p.description, i]
          );
        }
      }
    }

    if (b.rounds !== undefined) {
      assertUniqueOptionalIds(
        b.rounds.map((r) => r.id),
        'round'
      );

      const { rows: existingRounds } = await db.query<{ id: string }>(
        `SELECT id FROM job_rounds WHERE job_id = $1`,
        [jobId]
      );
      const existingRoundIds = new Set(existingRounds.map((r) => r.id));

      for (const r of b.rounds) {
        if (r.id && !existingRoundIds.has(r.id)) {
          throw badRequest('Round ID does not belong to this opportunity');
        }
      }

      const incomingRoundIds = new Set(b.rounds.map((r) => r.id).filter(Boolean) as string[]);
      const removedRoundIds = existingRounds.map((r) => r.id).filter((id) => !incomingRoundIds.has(id));

      if (removedRoundIds.length > 0) {
        await db.query(`DELETE FROM job_rounds WHERE job_id = $1 AND id = ANY($2::uuid[])`, [
          jobId,
          removedRoundIds,
        ]);
      }

      for (let i = 0; i < b.rounds.length; i++) {
        const r = b.rounds[i];
        if (r.id) {
          await db.query(
            `UPDATE job_rounds
                SET name = $3, scheduled_at = $4, details = $5, sort_order = $6, updated_at = now()
              WHERE id = $1 AND job_id = $2`,
            [r.id, jobId, r.name, r.scheduledAt, r.details, i]
          );
        } else {
          await db.query(
            `INSERT INTO job_rounds (job_id, name, scheduled_at, details, sort_order)
             VALUES ($1, $2, $3, $4, $5)`,
            [jobId, r.name, r.scheduledAt, r.details, i]
          );
        }
      }
    }

    const nextJdKey = resolvedJdKey !== undefined ? resolvedJdKey : job.jd_key;

    await db.query(
      `UPDATE jobs
          SET is_open = COALESCE($2, is_open),
              deadline = COALESCE($3, deadline),
              title = COALESCE($4, title),
              description = COALESCE($5, description),
              type = COALESCE($6, type),
              min_cgpa = COALESCE($7, min_cgpa),
              max_backlogs = COALESCE($8, max_backlogs),
              allowed_branches = COALESCE($9, allowed_branches),
              preference_mode = $10,
              jd_key = $11
        WHERE id = $1`,
      [
        jobId,
        b.isOpen ?? null,
        b.deadline ?? null,
        b.title ?? null,
        b.description ?? null,
        b.type ?? null,
        b.minCgpa ?? null,
        b.maxBacklogs ?? null,
        b.allowedBranches ?? null,
        nextPreferenceMode,
        nextJdKey,
      ]
    );

    return { ok: true };
  });
}

export async function getJobEligibilityForStudent(user: AuthUser, rawJobId: string) {
  const jobId = parseUuid(rawJobId, 'job ID');
  const job = await queryOne<JobRow>(
    `SELECT ${JOB_COLS} FROM jobs j JOIN companies c ON c.id = j.company_id WHERE j.id = $1`,
    [jobId]
  );
  if (!job) throw notFound('Job not found');
  const facts = await studentFacts(user.id);
  if (!facts) throw notFound('Student profile not found');
  return evaluateEligibility(facts, toCriteria(job));
}

export async function listApplicantsForJob(user: AuthUser, rawJobId: string, rawQuery: Record<string, unknown>) {
  const jobId = parseUuid(rawJobId, 'job ID');
  const pg = parsePagination(rawQuery);
  const filters = parse(listApplicantsQuerySchema, rawQuery);

  const job = await queryOne<{ company_id: string }>(`SELECT company_id FROM jobs WHERE id = $1`, [jobId]);
  if (!job) throw notFound('Job not found');
  if (user.role === 'recruiter' && job.company_id !== user.companyId) throw forbidden('Not your company');

  const conditions: string[] = ['a.job_id = $1'];
  const params: unknown[] = [jobId];

  if (filters.status) {
    params.push(filters.status);
    conditions.push(`a.status = $${params.length}`);
  }

  if (filters.branch) {
    params.push(filters.branch);
    conditions.push(`lower(btrim(sp.branch)) = lower(btrim($${params.length}))`);
  }

  if (filters.search) {
    params.push(`%${filters.search}%`);
    conditions.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const orderSql = APPLICANT_SORT_SQL[filters.sort ?? 'applied_asc'];

  const countRow = await queryOne<{ total: number }>(
    `SELECT COUNT(*)::int AS total
       FROM applications a
       JOIN users u ON u.id = a.student_id
       JOIN student_profiles sp ON sp.user_id = a.student_id
      ${whereClause}`,
    params
  );

  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;

  // hasResume strictly reflects the authoritative applications.resume_key snapshot.
  // Role preference titles preserve the submitted snapshot (with COALESCE fallback).
  const rows = await query<ApplicantRow>(
    `SELECT a.id, a.status, a.created_at AS "appliedAt", a.updated_at AS "updatedAt",
            u.id AS "studentId", u.name, u.email, sp.branch, sp.cgpa::float AS cgpa,
            a.cgpa_snapshot::float AS "appliedCgpa", sp.backlogs,
            (a.resume_key IS NOT NULL) AS "hasResume",
            a.first_preference_profile_id AS "firstPreferenceProfileId",
            COALESCE(a.first_preference_title_snapshot, fp.title) AS "firstPreferenceTitle",
            a.second_preference_profile_id AS "secondPreferenceProfileId",
            COALESCE(a.second_preference_title_snapshot, sp2.title) AS "secondPreferenceTitle"
       FROM applications a
       JOIN users u ON u.id = a.student_id
       JOIN student_profiles sp ON sp.user_id = a.student_id
       LEFT JOIN job_profiles fp ON fp.id = a.first_preference_profile_id
       LEFT JOIN job_profiles sp2 ON sp2.id = a.second_preference_profile_id
      ${whereClause}
      ORDER BY ${orderSql}
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    [...params, pg.limit, pg.offset]
  );

  if (pg.page < 1) throw badRequest('Invalid page');
  return paginated(rows, countRow?.total ?? 0, pg);
}
