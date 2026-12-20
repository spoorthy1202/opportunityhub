import fs from 'fs';
import { pool } from './pool';
import { filePathFor } from '../services/storage';
import { canTransition, Status } from '../services/applications';
import { evaluateEligibility } from '../services/eligibility';

/**
 * Verifies record counts, realistic application distributions, referential integrity,
 * eligibility & transition rules, CGPA consistency, and synthetic PDF accessibility
 * in the target demonstration database.
 */
export async function verifyDemoDatabase() {
  const { rows: dbRows } = await pool.query<{ db: string }>('SELECT current_database() AS db');
  const dbName = dbRows[0].db;

  const { rows: countsRows } = await pool.query<{
    students: number;
    companies: number;
    recruiters: number;
    admins: number;
    total_drives: number;
    placement_drives: number;
    internship_drives: number;
    job_profiles: number;
    job_rounds: number;
    applications: number;
    application_events: number;
    cgpa_requests: number;
  }>(`
    SELECT
      (SELECT COUNT(*)::int FROM student_profiles) AS students,
      (SELECT COUNT(*)::int FROM companies) AS companies,
      (SELECT COUNT(*)::int FROM users WHERE role = 'recruiter') AS recruiters,
      (SELECT COUNT(*)::int FROM users WHERE role = 'admin') AS admins,
      (SELECT COUNT(*)::int FROM jobs) AS total_drives,
      (SELECT COUNT(*)::int FROM jobs WHERE type = 'placement') AS placement_drives,
      (SELECT COUNT(*)::int FROM jobs WHERE type = 'internship') AS internship_drives,
      (SELECT COUNT(*)::int FROM job_profiles) AS job_profiles,
      (SELECT COUNT(*)::int FROM job_rounds) AS job_rounds,
      (SELECT COUNT(*)::int FROM applications) AS applications,
      (SELECT COUNT(*)::int FROM application_events) AS application_events,
      (SELECT COUNT(*)::int FROM cgpa_change_requests) AS cgpa_requests
  `);
  const counts = countsRows[0];

  const { rows: distRows } = await pool.query<{
    unique_applicants: number;
    zero_app_students: number;
    placement_apps: number;
    internship_apps: number;
    override_apps: number;
  }>(`
    SELECT
      (SELECT COUNT(DISTINCT student_id)::int FROM applications) AS unique_applicants,
      (SELECT COUNT(*)::int FROM student_profiles sp
        WHERE NOT EXISTS (SELECT 1 FROM applications a WHERE a.student_id = sp.user_id)) AS zero_app_students,
      (SELECT COUNT(*)::int FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.type = 'placement') AS placement_apps,
      (SELECT COUNT(*)::int FROM applications a JOIN jobs j ON j.id = a.job_id WHERE j.type = 'internship') AS internship_apps,
      (SELECT COUNT(DISTINCT application_id)::int FROM application_events WHERE is_override = true) AS override_apps
  `);
  const dist = distRows[0];

  const { rows: byStatus } = await pool.query<{ status: string; count: number }>(
    `SELECT status::text AS status, COUNT(*)::int AS count FROM applications GROUP BY status ORDER BY count DESC`
  );

  const { rows: cgpaByStatus } = await pool.query<{ status: string; count: number }>(
    `SELECT status::text AS status, COUNT(*)::int AS count FROM cgpa_change_requests GROUP BY status ORDER BY status`
  );

  const { rows: perDrive } = await pool.query<{ title: string; company: string; type: string; apps: number }>(`
    SELECT j.title, c.name AS company, j.type::text AS type, COUNT(a.id)::int AS apps
      FROM jobs j
      JOIN companies c ON c.id = j.company_id
      LEFT JOIN applications a ON a.job_id = j.id
     GROUP BY j.id, c.name
     ORDER BY apps DESC, j.title ASC
  `);

  const driveAppCounts = perDrive.map((r) => r.apps).sort((a, b) => a - b);
  const medianAppsPerDrive =
    driveAppCounts.length > 0 ? driveAppCounts[Math.floor(driveAppCounts.length / 2)] : 0;

  // Integrity Check 1: Application status transitions & chronological event ordering
  const { rows: allEvents } = await pool.query<{
    application_id: string;
    from_status: Status | null;
    to_status: Status;
    is_override: boolean;
    created_at: Date;
    app_status: Status;
    job_created_at: Date;
  }>(`
    SELECT e.application_id, e.from_status, e.to_status, e.is_override, e.created_at,
           a.status AS app_status, j.created_at AS job_created_at
      FROM application_events e
      JOIN applications a ON a.id = e.application_id
      JOIN jobs j ON j.id = a.job_id
     ORDER BY e.application_id, e.created_at ASC, e.id ASC
  `);

  const eventsByApp = new Map<string, typeof allEvents>();
  for (const ev of allEvents) {
    const arr = eventsByApp.get(ev.application_id) ?? [];
    arr.push(ev);
    eventsByApp.set(ev.application_id, arr);
  }

  let invalidTransitions = 0;
  let timestampViolations = 0;
  for (const [, evs] of eventsByApp) {
    let prevTime = 0;
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      const t = new Date(ev.created_at).getTime();
      if (t < new Date(ev.job_created_at).getTime()) timestampViolations++;
      if (i > 0 && t < prevTime) timestampViolations++;
      prevTime = t;
      if (ev.from_status !== null && !ev.is_override && !canTransition(ev.from_status, ev.to_status)) {
        invalidTransitions++;
      }
    }
    if (evs[evs.length - 1].to_status !== evs[0].app_status) {
      invalidTransitions++;
    }
  }

  // Integrity Check 2: Eligibility parity (every non-override application must pass evaluateEligibility)
  const { rows: nonOverrideApps } = await pool.query<{
    id: string;
    branch: string;
    cgpa: number;
    backlogs: number;
    min_cgpa: number;
    max_backlogs: number;
    allowed_branches: string[];
  }>(`
    SELECT a.id, sp.branch, COALESCE(a.cgpa_snapshot, sp.cgpa)::float AS cgpa, sp.backlogs,
           j.min_cgpa::float AS min_cgpa, j.max_backlogs, j.allowed_branches
      FROM applications a
      JOIN student_profiles sp ON sp.user_id = a.student_id
      JOIN jobs j ON j.id = a.job_id
     WHERE NOT EXISTS (
       SELECT 1 FROM application_events e WHERE e.application_id = a.id AND e.is_override = true
     )
  `);
  let eligibilityViolations = 0;
  for (const row of nonOverrideApps) {
    const v = evaluateEligibility(
      { branch: row.branch, cgpa: row.cgpa, backlogs: row.backlogs },
      { min_cgpa: row.min_cgpa, max_backlogs: row.max_backlogs, allowed_branches: row.allowed_branches }
    );
    if (!v.eligible) eligibilityViolations++;
  }

  // Integrity Check 3: CGPA request consistency
  const { rows: cgpaIntegrity } = await pool.query<{
    duplicate_pending: number;
    approved_mismatch: number;
    pending_modified_verified: number;
  }>(`
    SELECT
      (SELECT COUNT(*)::int FROM (
         SELECT student_id FROM cgpa_change_requests WHERE status = 'pending' GROUP BY student_id HAVING COUNT(*) > 1
       ) dup) AS duplicate_pending,
      (SELECT COUNT(*)::int FROM cgpa_change_requests r
         JOIN student_profiles sp ON sp.user_id = r.student_id
        WHERE r.status = 'approved'
          AND r.reviewed_at = (SELECT MAX(r2.reviewed_at) FROM cgpa_change_requests r2 WHERE r2.student_id = r.student_id AND r2.status = 'approved')
          AND sp.cgpa <> r.requested_cgpa) AS approved_mismatch,
      (SELECT COUNT(*)::int FROM cgpa_change_requests r
         JOIN student_profiles sp ON sp.user_id = r.student_id
        WHERE r.status = 'pending' AND sp.cgpa <> r.previous_cgpa) AS pending_modified_verified
  `);

  // Integrity Check 4: Referenced PDF files exist and begin with %PDF
  const { rows: fileKeys } = await pool.query<{ key: string }>(`
    SELECT resume_key AS key FROM student_profiles WHERE resume_key IS NOT NULL
    UNION
    SELECT resume_key AS key FROM applications WHERE resume_key IS NOT NULL
    UNION
    SELECT jd_key AS key FROM jobs WHERE jd_key IS NOT NULL
    UNION
    SELECT document_key AS key FROM cgpa_change_requests WHERE document_key IS NOT NULL
  `);

  let missingFiles = 0;
  let invalidPdfFiles = 0;
  for (const { key } of fileKeys) {
    const p = filePathFor(key);
    if (!fs.existsSync(p)) {
      missingFiles++;
      continue;
    }
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    if (buf.toString('utf8') !== '%PDF') invalidPdfFiles++;
  }

  const report = {
    database: dbName,
    counts,
    applicationDistribution: {
      totalStudents: counts.students,
      uniqueApplicants: dist.unique_applicants,
      studentsWithNoApplications: dist.zero_app_students,
      totalApplications: counts.applications,
      averageApplicationsPerStudent: Number((counts.applications / Math.max(1, counts.students)).toFixed(2)),
      averageApplicationsPerActiveApplicant: Number(
        (counts.applications / Math.max(1, dist.unique_applicants)).toFixed(2)
      ),
      applicationsPerDrive: {
        min: driveAppCounts[0] ?? 0,
        median: medianAppsPerDrive,
        max: driveAppCounts[driveAppCounts.length - 1] ?? 0,
        top5: perDrive.slice(0, 5),
      },
      byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.count])),
      placementApplications: dist.placement_apps,
      internshipApplications: dist.internship_apps,
      adminOverrideApplications: dist.override_apps,
    },
    cgpaRequestsByStatus: Object.fromEntries(cgpaByStatus.map((r) => [r.status, r.count])),
    integrity: {
      invalidTransitions,
      timestampViolations,
      eligibilityViolations,
      duplicatePendingCgpaRequests: cgpaIntegrity[0].duplicate_pending,
      approvedCgpaMismatches: cgpaIntegrity[0].approved_mismatch,
      pendingModifiedVerifiedCgpa: cgpaIntegrity[0].pending_modified_verified,
      referencedPdfFiles: fileKeys.length,
      missingFiles,
      invalidPdfFiles,
    },
  };

  console.log(JSON.stringify(report, null, 2));

  const failures: string[] = [];
  if (invalidTransitions > 0) failures.push(`${invalidTransitions} invalid transitions`);
  if (timestampViolations > 0) failures.push(`${timestampViolations} timestamp violations`);
  if (eligibilityViolations > 0) failures.push(`${eligibilityViolations} eligibility violations`);
  if (cgpaIntegrity[0].duplicate_pending > 0) failures.push('duplicate pending CGPA requests');
  if (cgpaIntegrity[0].approved_mismatch > 0) failures.push('approved CGPA mismatch');
  if (cgpaIntegrity[0].pending_modified_verified > 0) failures.push('pending CGPA modified verified baseline');
  if (missingFiles > 0) failures.push(`${missingFiles} missing PDF files`);
  if (invalidPdfFiles > 0) failures.push(`${invalidPdfFiles} invalid PDF files`);

  if (failures.length > 0) {
    throw new Error(`Demo dataset verification failed: ${failures.join(', ')}`);
  }

  return report;
}

if (require.main === module) {
  verifyDemoDatabase()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
