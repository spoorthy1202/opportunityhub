import { withTx } from '../db/pool';
import { AuthUser } from '../utils/jwt';
import { badRequest, conflict, forbidden, isPgUniqueViolation, notFound } from '../utils/errors';
import { evaluateEligibility } from './eligibility';

export type Status = 'applied' | 'shortlisted' | 'interview' | 'selected' | 'rejected' | 'withdrawn';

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

/** Student applies; enforces open job, deadline, eligibility and one application per job. */
export async function applyToJob(student: AuthUser, jobId: string) {
  return withTx(async (db) => {
    const { rows: jobRows } = await db.query(
      `SELECT *, min_cgpa::float AS min_cgpa FROM jobs WHERE id = $1 FOR SHARE`,
      [jobId]
    );
    const job = jobRows[0];
    if (!job) throw notFound('Job not found');
    if (!job.is_open) throw badRequest('This job is closed');
    if (new Date(job.deadline) < new Date()) throw badRequest('The application deadline has passed');

    const { rows: pRows } = await db.query(
      `SELECT branch, cgpa::float AS cgpa, backlogs, resume_key FROM student_profiles WHERE user_id = $1`,
      [student.id]
    );
    const profile = pRows[0];
    if (!profile) throw badRequest('Complete your profile before applying');
    if (!profile.resume_key) throw badRequest('Upload your resume before applying');

    const verdict = evaluateEligibility(profile, job);
    if (!verdict.eligible) throw forbidden(verdict.summary);

    const { rows: existing } = await db.query(
      `SELECT id FROM applications WHERE job_id = $1 AND student_id = $2`,
      [jobId, student.id]
    );
    if (existing.length) throw conflict('You have already applied to this job');

    let rows;
    try {
      ({ rows } = await db.query(
        `INSERT INTO applications (job_id, student_id, resume_key) VALUES ($1, $2, $3) RETURNING *`,
        [jobId, student.id, profile.resume_key]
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
 * flag and eligibility. Always recorded in the audit trail with a mandatory note.
 */
export async function adminApplyOnBehalf(admin: AuthUser, jobId: string, studentId: string, note: string) {
  return withTx(async (db) => {
    const { rows: jr } = await db.query(`SELECT id FROM jobs WHERE id = $1`, [jobId]);
    if (!jr[0]) throw notFound('Job not found');
    const { rows: sr } = await db.query(
      `SELECT user_id, resume_key FROM student_profiles WHERE user_id = $1`,
      [studentId]
    );
    if (!sr[0]) throw notFound('Student profile not found');

    const { rows: existing } = await db.query(
      `SELECT id FROM applications WHERE job_id = $1 AND student_id = $2`,
      [jobId, studentId]
    );
    if (existing.length) throw conflict('Student has already applied to this job');

    let rows;
    try {
      ({ rows } = await db.query(
        `INSERT INTO applications (job_id, student_id, resume_key) VALUES ($1, $2, $3) RETURNING *`,
        [jobId, studentId, sr[0].resume_key]
      ));
    } catch (err) {
      if (isPgUniqueViolation(err)) throw conflict('Student has already applied to this job');
      throw err;
    }
    await db.query(
      `INSERT INTO application_events (application_id, from_status, to_status, actor_id, is_override, note)
       VALUES ($1, NULL, 'applied', $2, true, $3)`,
      [rows[0].id, admin.id, `Admin override: ${note}`]
    );
    return rows[0];
  });
}

/**
 * Moves an application to a new status.
 *  - student: may only withdraw their own application, before the deadline
 *  - recruiter: may follow the lifecycle graph for jobs of their own company
 *  - admin: same as recruiter, plus `override` to force any transition (note required)
 */
export async function changeStatus(
  actor: AuthUser,
  applicationId: string,
  to: Status,
  opts: { note?: string; override?: boolean } = {}
) {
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

    if (!canTransition(from, to)) {
      if (actor.role === 'admin' && opts.override) {
        if (!opts.note?.trim()) throw badRequest('A note is required for an administrative override');
        isOverride = true;
      } else {
        throw badRequest(`Invalid transition: ${from} → ${to}`, { allowed: TRANSITIONS[from] });
      }
    } else if (actor.role === 'admin' && opts.override) {
      isOverride = true;
    }

    await db.query(`UPDATE applications SET status = $2, updated_at = now() WHERE id = $1`, [applicationId, to]);
    await db.query(
      `INSERT INTO application_events (application_id, from_status, to_status, actor_id, is_override, note)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [applicationId, from, to, actor.id, isOverride, opts.note ?? null]
    );
    return { id: applicationId, from, to, override: isOverride };
  });
}
