import { PoolClient } from 'pg';
import { withTx } from '../db/pool';
import { AuthUser } from '../utils/jwt';
import { badRequest, conflict, forbidden, isPgUniqueViolation, notFound } from '../utils/errors';
import { evaluateEligibility } from './eligibility';
import type { RolePreferenceMode } from './jobs';

export type Status = 'applied' | 'shortlisted' | 'interview' | 'selected' | 'rejected' | 'withdrawn';

export interface RolePreferenceInput {
  firstPreferenceProfileId?: string | null;
  secondPreferenceProfileId?: string | null;
}

interface ResolvedPreferences {
  firstId: string | null;
  firstTitle: string | null;
  secondId: string | null;
  secondTitle: string | null;
}

/** Allowed lifecycle transitions. Terminal states have no outgoing edges. */
export const TRANSITIONS: Record<Status, Status[]> = {
  applied: ['shortlisted', 'rejected', 'withdrawn'],
  shortlisted: ['interview', 'rejected', 'withdrawn'],
  interview: ['selected', 'rejected', 'withdrawn'],
  selected: [],
  rejected: [],
  withdrawn: [],
};

export const ALL_STATUSES = Object.keys(TRANSITIONS) as Status[];

export function canTransition(from: Status, to: Status) {
  return TRANSITIONS[from].includes(to);
}

/**
 * Validates submitted role preferences against the drive's configured
 * `preference_mode` and returns authoritative profile title snapshots to store
 * immutably on the application row.
 */
async function resolveAndValidatePreferences(
  db: PoolClient,
  jobId: string,
  preferenceMode: RolePreferenceMode,
  input: RolePreferenceInput = {}
): Promise<ResolvedPreferences> {
  const firstId = input.firstPreferenceProfileId ?? null;
  const secondId = input.secondPreferenceProfileId ?? null;

  if (preferenceMode === 'none') {
    if (firstId || secondId) {
      throw badRequest('This opportunity does not accept role preferences');
    }
    return { firstId: null, firstTitle: null, secondId: null, secondTitle: null };
  }

  if (preferenceMode === 'single') {
    if (!firstId) {
      throw badRequest('Select a preferred role profile for this opportunity');
    }
    if (secondId) {
      throw badRequest('This opportunity accepts only a single preferred role');
    }
    const { rows } = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM job_profiles WHERE id = $1 AND job_id = $2`,
      [firstId, jobId]
    );
    if (!rows[0]) {
      throw badRequest('Selected profile does not belong to this opportunity');
    }
    return {
      firstId: rows[0].id,
      firstTitle: rows[0].title,
      secondId: null,
      secondTitle: null,
    };
  }

  // preferenceMode === 'ranked_two'
  if (!firstId || !secondId) {
    throw badRequest('Select both first and second role preferences for this opportunity');
  }
  if (firstId === secondId) {
    throw badRequest('First and second role preferences must be different');
  }

  const { rows } = await db.query<{ id: string; title: string }>(
    `SELECT id, title FROM job_profiles WHERE job_id = $1 AND id = ANY($2::uuid[])`,
    [jobId, [firstId, secondId]]
  );
  const byId = new Map(rows.map((r) => [r.id, r.title]));
  const firstTitle = byId.get(firstId);
  const secondTitle = byId.get(secondId);
  if (!firstTitle || !secondTitle) {
    throw badRequest('Selected role preferences must belong to this opportunity');
  }

  return { firstId, firstTitle, secondId, secondTitle };
}

/** Student applies; enforces open job, deadline, eligibility, preferences, and one application per drive. */
export async function applyToJob(student: AuthUser, jobId: string, prefs: RolePreferenceInput = {}) {
  return withTx(async (db) => {
    const { rows: jobRows } = await db.query(
      `SELECT *, min_cgpa::float AS min_cgpa FROM jobs WHERE id = $1 FOR SHARE`,
      [jobId]
    );
    const job = jobRows[0];
    if (!job) throw notFound('Job not found');
    if (!job.is_open) throw badRequest('This job is closed');
    if (new Date(job.deadline) < new Date()) throw badRequest('The application deadline has passed');

    // FOR SHARE coordinates with FOR UPDATE in POST /uploads/resume/confirm so an
    // old resume file can never be unlinked while an application is snapshotting it.
    const { rows: pRows } = await db.query(
      `SELECT branch, cgpa::float AS cgpa, backlogs, resume_key
         FROM student_profiles
        WHERE user_id = $1
          FOR SHARE`,
      [student.id]
    );
    const profile = pRows[0];
    if (!profile) throw badRequest('Complete your profile before applying');
    if (!profile.resume_key) throw badRequest('Upload your resume before applying');

    const verdict = evaluateEligibility(profile, job);
    if (!verdict.eligible) throw forbidden(verdict.summary);

    const resolvedPrefs = await resolveAndValidatePreferences(
      db,
      jobId,
      job.preference_mode as RolePreferenceMode,
      prefs
    );

    const { rows: existing } = await db.query(
      `SELECT id FROM applications WHERE job_id = $1 AND student_id = $2`,
      [jobId, student.id]
    );
    if (existing.length) throw conflict('You have already applied to this job');

    let rows;
    try {
      ({ rows } = await db.query(
        `INSERT INTO applications (
           job_id, student_id, resume_key, cgpa_snapshot,
           first_preference_profile_id, second_preference_profile_id,
           first_preference_title_snapshot, second_preference_title_snapshot
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          jobId,
          student.id,
          profile.resume_key,
          profile.cgpa,
          resolvedPrefs.firstId,
          resolvedPrefs.secondId,
          resolvedPrefs.firstTitle,
          resolvedPrefs.secondTitle,
        ]
      ));
    } catch (err) {
      // Handles concurrent apply requests racing past the existence check above.
      if (isPgUniqueViolation(err)) throw conflict('You have already applied to this job');
      throw err;
    }
    await db.query(
      `INSERT INTO application_events (application_id, from_status, to_status, actor_id, note)
       VALUES ($1, NULL, 'applied', $2, 'Student applied')`,
      [rows[0].id, student.id]
    );
    return rows[0];
  });
}

/**
 * Admin override: applies on behalf of a student, bypassing deadline, closed
 * flag and eligibility, while still enforcing valid drive role preferences when
 * the drive requires them. Always recorded in the audit trail with a mandatory note.
 */
export async function adminApplyOnBehalf(
  admin: AuthUser,
  jobId: string,
  studentId: string,
  note: string,
  prefs: RolePreferenceInput = {}
) {
  const trimmedNote = note.trim();
  if (trimmedNote.length < 3) throw badRequest('A note of at least 3 characters is required for an override');

  return withTx(async (db) => {
    const { rows: jr } = await db.query<{ id: string; preference_mode: RolePreferenceMode }>(
      `SELECT id, preference_mode FROM jobs WHERE id = $1 FOR SHARE`,
      [jobId]
    );
    if (!jr[0]) throw notFound('Job not found');
    const { rows: sr } = await db.query<{ user_id: string; resume_key: string | null; cgpa: number }>(
      `SELECT user_id, resume_key, cgpa::float AS cgpa FROM student_profiles WHERE user_id = $1 FOR SHARE`,
      [studentId]
    );
    if (!sr[0]) throw notFound('Student profile not found');

    const resolvedPrefs = await resolveAndValidatePreferences(
      db,
      jobId,
      jr[0].preference_mode,
      prefs
    );

    const { rows: existing } = await db.query(
      `SELECT id FROM applications WHERE job_id = $1 AND student_id = $2`,
      [jobId, studentId]
    );
    if (existing.length) throw conflict('Student has already applied to this job');

    let rows;
    try {
      ({ rows } = await db.query(
        `INSERT INTO applications (
           job_id, student_id, resume_key, cgpa_snapshot,
           first_preference_profile_id, second_preference_profile_id,
           first_preference_title_snapshot, second_preference_title_snapshot
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          jobId,
          studentId,
          sr[0].resume_key,
          sr[0].cgpa,
          resolvedPrefs.firstId,
          resolvedPrefs.secondId,
          resolvedPrefs.firstTitle,
          resolvedPrefs.secondTitle,
        ]
      ));
    } catch (err) {
      if (isPgUniqueViolation(err)) throw conflict('Student has already applied to this job');
      throw err;
    }
    await db.query(
      `INSERT INTO application_events (application_id, from_status, to_status, actor_id, is_override, note)
       VALUES ($1, NULL, 'applied', $2, true, $3)`,
      [rows[0].id, admin.id, `Admin override: ${trimmedNote}`]
    );
    return rows[0];
  });
}

/**
 * Moves an application to a new status.
 *  - student: may only withdraw their own application, before the deadline
 *  - recruiter: may follow the lifecycle graph for jobs of their own company
 *  - admin: same as recruiter, plus `override` to force any transition (note ALWAYS required)
 */
export async function changeStatus(
  actor: AuthUser,
  applicationId: string,
  to: Status,
  opts: { note?: string; override?: boolean } = {}
) {
  const trimmedNote = opts.note?.trim() || null;

  return withTx(async (db) => {
    const { rows } = await db.query(
      `SELECT a.*, j.company_id, j.deadline
         FROM applications a JOIN jobs j ON j.id = a.job_id
        WHERE a.id = $1 FOR UPDATE OF a`,
      [applicationId]
    );
    const app = rows[0];
    if (!app) throw notFound('Application not found');

    const from = app.status as Status;
    let isOverride = false;

    if (actor.role === 'student') {
      if (app.student_id !== actor.id) throw forbidden('Not your application');
      if (to !== 'withdrawn') throw forbidden('Students can only withdraw');
      if (new Date(app.deadline) < new Date()) throw badRequest('Cannot withdraw after the deadline');
    } else if (actor.role === 'recruiter') {
      if (app.company_id !== actor.companyId) throw forbidden('Application belongs to another company');
      if (to === 'withdrawn') throw forbidden('Only the student can withdraw');
    }

    if (opts.override) {
      if (actor.role !== 'admin') throw forbidden('Only admins can override');
      if (!trimmedNote) throw badRequest('A note is required for an administrative override');
      isOverride = true;
    } else if (!canTransition(from, to)) {
      throw badRequest(`Cannot transition from "${from}" to "${to}"`, { allowed: TRANSITIONS[from] });
    }

    await db.query(`UPDATE applications SET status = $2, updated_at = now() WHERE id = $1`, [applicationId, to]);
    await db.query(
      `INSERT INTO application_events (application_id, from_status, to_status, actor_id, is_override, note)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [applicationId, from, to, actor.id, isOverride, trimmedNote]
    );
    return { id: applicationId, from, to, override: isOverride };
  });
}
