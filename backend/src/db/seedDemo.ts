import bcrypt from 'bcryptjs';
import { pool, withTx } from './pool';
import { buildDemoDataset } from './demo/catalog';
import {
  ensureDemoPdfFile,
  generateCgpaSupportingPdf,
  generateJdPdf,
  generateResumePdf,
} from './demo/pdfGenerator';

const DEMO_ADVISORY_LOCK_KEY = 781234901;

function offsetDate(anchorMs: number, offsetDays: number): Date {
  return new Date(anchorMs + offsetDays * 86400_000);
}

function offsetHoursDate(anchorMs: number, offsetHours: number): Date {
  return new Date(anchorMs + offsetHours * 3600_000);
}

export interface RunDemoSeedOptions {
  demoPassword?: string;
}

/**
 * Seeds the rich, realistic university demonstration dataset (~250 students, 20 companies,
 * 28 recruiters, 40 drives, ~65 job profiles, ~650-750 applications, ~36 CGPA change requests).
 *
 * Safeguards:
 *  - Refuses to execute in production unless `ALLOW_DEMO_SEED=true` is explicitly set.
 *  - Refuses to execute unless the connected PostgreSQL database name includes `demo`
 *    (or `CONFIRM_DEMO_SEED_DB=true` is explicitly passed) so local dev/prod databases
 *    like `opportunityhub` cannot be touched accidentally.
 *  - Completely idempotent: never resets existing user passwords or rewrites historical
 *    dates/records on repeated execution.
 */
export async function runDemoSeed(opts: RunDemoSeedOptions = {}) {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error(
      'Refusing to seed the rich demonstration dataset in production. Set ALLOW_DEMO_SEED=true only for an explicitly designated demo sandbox.'
    );
  }

  const dbCheck = await pool.query<{ db: string }>('SELECT current_database() AS db');
  const dbName = dbCheck.rows[0]?.db ?? '';
  if (!dbName.toLowerCase().includes('demo') && process.env.CONFIRM_DEMO_SEED_DB !== 'true') {
    throw new Error(
      `Refusing to seed rich demo dataset into database "${dbName}". Target a dedicated demo database (e.g. opportunityhub_demo) or set CONFIRM_DEMO_SEED_DB=true.`
    );
  }

  const demoPassword = opts.demoPassword ?? process.env.DEMO_SEED_PASSWORD ?? 'Password@123';
  const passwordHash = await bcrypt.hash(demoPassword, 10);
  const anchorMs = Date.now();

  const { dataset, summary } = await withTx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [DEMO_ADVISORY_LOCK_KEY]);

    // Explicitly check existing administrator accounts to guarantee zero duplicate admins
    // and preserve admin@oh.dev's existing ID, password_hash, permissions, and records.
    const { rows: existingAdmins } = await db.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE role = 'admin' ORDER BY created_at ASC, id ASC`
    );
    const existingTargetAdmin = existingAdmins.find(
      (row) => row.email.toLowerCase() === 'admin@oh.dev'
    );
    if (!existingTargetAdmin && existingAdmins.length > 0) {
      const foundEmails = existingAdmins.map((row) => row.email).join(', ');
      throw new Error(
        `Found existing administrator account(s) (${foundEmails}) without admin@oh.dev. ` +
          `Refusing to create a duplicate admin account. Rename the existing administrator to admin@oh.dev first, then re-run seedDemo.`
      );
    }
    if (existingTargetAdmin && existingAdmins.length > 1) {
      const foundEmails = existingAdmins.map((row) => row.email).join(', ');
      throw new Error(
        `Found multiple administrator accounts (${foundEmails}). Resolve duplicate administrators before running seedDemo.`
      );
    }

    const dataset = buildDemoDataset({ adminId: existingTargetAdmin?.id });
    const adminPreserved = Boolean(existingTargetAdmin);

    let insertedCompanies = 0;
    let insertedUsers = 0;
    let insertedDrives = 0;
    let insertedProfiles = 0;
    let insertedRounds = 0;
    let insertedApps = 0;
    let insertedEvents = 0;
    let insertedCgpaReqs = 0;

    // 1. Companies
    for (const c of dataset.companies) {
      const r = await db.query(
        `INSERT INTO companies (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [c.id, c.name]
      );
      insertedCompanies += r.rowCount ?? 0;
    }

    // 2. Placement Administrator (preserve existing admin@oh.dev ID, password, permissions & records;
    //    only create admin@oh.dev when seeding into an empty database with zero existing admins)
    if (!existingTargetAdmin) {
      const r = await db.query(
        `INSERT INTO users (id, email, password_hash, name, role)
         VALUES ($1, $2, $3, $4, 'admin')
         ON CONFLICT DO NOTHING`,
        [dataset.admin.id, dataset.admin.email, passwordHash, dataset.admin.name]
      );
      insertedUsers += r.rowCount ?? 0;
    }

    // 3. Recruiters
    for (const rec of dataset.recruiters) {
      const r = await db.query(
        `INSERT INTO users (id, email, password_hash, name, role, company_id)
         VALUES ($1, $2, $3, $4, 'recruiter', $5)
         ON CONFLICT DO NOTHING`,
        [rec.id, rec.email, passwordHash, rec.name, rec.companyId]
      );
      insertedUsers += r.rowCount ?? 0;
    }

    // 4. Students & Profiles
    for (const s of dataset.students) {
      const uRes = await db.query(
        `INSERT INTO users (id, email, password_hash, name, role)
         VALUES ($1, $2, $3, $4, 'student')
         ON CONFLICT DO NOTHING`,
        [s.id, s.email, passwordHash, s.name]
      );
      insertedUsers += uRes.rowCount ?? 0;

      await db.query(
        `INSERT INTO student_profiles (user_id, branch, cgpa, backlogs, resume_key, registration_number, graduation_year)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT DO NOTHING`,
        [
          s.id,
          s.branch,
          s.verifiedCgpa,
          s.backlogs,
          s.resumeKey,
          s.registrationNumber,
          s.graduationYear,
        ]
      );
    }

    // 5. Drives, Job Profiles, and Selection Rounds
    for (const d of dataset.drives) {
      const jRes = await db.query(
        `INSERT INTO jobs (
           id, company_id, created_by, title, description, type, min_cgpa, max_backlogs,
           allowed_branches, deadline, is_open, preference_mode, jd_key, created_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO NOTHING`,
        [
          d.id,
          d.companyId,
          d.createdByRecruiterId,
          d.title,
          d.description,
          d.type,
          d.minCgpa,
          d.maxBacklogs,
          d.allowedBranches,
          offsetDate(anchorMs, d.deadlineOffsetDays),
          d.isOpen,
          d.preferenceMode,
          d.jdKey,
          offsetDate(anchorMs, d.createdAtOffsetDays),
        ]
      );
      insertedDrives += jRes.rowCount ?? 0;

      for (const p of d.profiles) {
        const pRes = await db.query(
          `INSERT INTO job_profiles (id, job_id, title, compensation, description, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [p.id, d.id, p.title, p.compensation, p.description, p.sortOrder]
        );
        insertedProfiles += pRes.rowCount ?? 0;
      }

      for (const round of d.rounds) {
        const rRes = await db.query(
          `INSERT INTO job_rounds (id, job_id, name, scheduled_at, details, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [
            round.id,
            d.id,
            round.name,
            round.scheduledAtOffsetDays !== null
              ? offsetDate(anchorMs, round.scheduledAtOffsetDays)
              : null,
            round.details,
            round.sortOrder,
          ]
        );
        insertedRounds += rRes.rowCount ?? 0;
      }
    }

    // 6. Applications & Chronological Application Events
    for (const a of dataset.applications) {
      const aRes = await db.query(
        `INSERT INTO applications (
           id, job_id, student_id, status, resume_key, cgpa_snapshot,
           first_preference_profile_id, second_preference_profile_id,
           first_preference_title_snapshot, second_preference_title_snapshot,
           created_at, updated_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT DO NOTHING`,
        [
          a.id,
          a.jobId,
          a.studentId,
          a.status,
          a.resumeKey,
          a.cgpaSnapshot,
          a.firstPreferenceProfileId,
          a.secondPreferenceProfileId,
          a.firstPreferenceTitleSnapshot,
          a.secondPreferenceTitleSnapshot,
          offsetHoursDate(anchorMs, a.createdAtOffsetHours),
          offsetHoursDate(anchorMs, a.updatedAtOffsetHours),
        ]
      );
      if ((aRes.rowCount ?? 0) > 0) {
        insertedApps += 1;
        for (const ev of a.events) {
          const evRes = await db.query(
            `INSERT INTO application_events (
               application_id, from_status, to_status, actor_id, is_override, note, created_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              a.id,
              ev.fromStatus,
              ev.toStatus,
              ev.actorId,
              ev.isOverride,
              ev.note,
              offsetHoursDate(anchorMs, ev.atOffsetHours),
            ]
          );
          insertedEvents += evRes.rowCount ?? 0;
        }
      }
    }

    // 7. CGPA Change Requests
    for (const req of dataset.cgpaRequests) {
      const createdAt = offsetDate(anchorMs, req.createdAtOffsetDays);
      const reviewedAt =
        req.reviewedAtOffsetDays !== null ? offsetDate(anchorMs, req.reviewedAtOffsetDays) : null;
      const updatedAt = reviewedAt ?? createdAt;

      const rRes = await db.query(
        `INSERT INTO cgpa_change_requests (
           id, student_id, previous_cgpa, requested_cgpa, reason, document_key,
           status, reviewed_by, review_note, created_at, reviewed_at, updated_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT DO NOTHING`,
        [
          req.id,
          req.studentId,
          req.previousCgpa,
          req.requestedCgpa,
          req.reason,
          req.documentKey,
          req.status,
          req.reviewedById,
          req.reviewNote,
          createdAt,
          reviewedAt,
          updatedAt,
        ]
      );
      insertedCgpaReqs += rRes.rowCount ?? 0;
    }

    return {
      dataset,
      summary: {
        dbName,
        adminId: dataset.admin.id,
        adminEmail: dataset.admin.email,
        adminPreserved,
        insertedCompanies,
        insertedUsers,
        insertedDrives,
        insertedProfiles,
        insertedRounds,
        insertedApps,
        insertedEvents,
        insertedCgpaReqs,
      },
    };
  });

  // 8. Materialize compact synthetic PDFs into configured storage (PostgreSQL BYTEA or local) idempotently
  const studentById = new Map(dataset.students.map((s) => [s.id, s]));
  let pdfCount = 0;

  for (const s of dataset.students) {
    if (!s.resumeKey) continue;
    await ensureDemoPdfFile(
      s.resumeKey,
      generateResumePdf({
        name: s.name,
        registrationNumber: s.registrationNumber,
        branch: s.branch,
        graduationYear: s.graduationYear,
        cgpa: s.verifiedCgpa,
        backlogs: s.backlogs,
      })
    );
    pdfCount++;
  }

  for (const d of dataset.drives) {
    if (!d.jdKey) continue;
    await ensureDemoPdfFile(
      d.jdKey,
      generateJdPdf({
        companyName: d.companyName,
        title: d.title,
        type: d.type,
        description: d.description,
        minCgpa: d.minCgpa,
        maxBacklogs: d.maxBacklogs,
        allowedBranches: d.allowedBranches,
        profiles: d.profiles,
        rounds: d.rounds,
      })
    );
    pdfCount++;
  }

  for (const req of dataset.cgpaRequests) {
    if (!req.documentKey) continue;
    const stu = studentById.get(req.studentId);
    if (!stu) continue;
    await ensureDemoPdfFile(
      req.documentKey,
      generateCgpaSupportingPdf({
        studentName: stu.name,
        registrationNumber: stu.registrationNumber,
        branch: stu.branch,
        previousCgpa: req.previousCgpa,
        requestedCgpa: req.requestedCgpa,
        reason: req.reason,
      })
    );
    pdfCount++;
  }

  console.log(
    `Rich demo seed completed against "${summary.dbName}" (new rows: ${summary.insertedCompanies} companies, ${summary.insertedUsers} users, ${summary.insertedDrives} drives, ${summary.insertedProfiles} profiles, ${summary.insertedRounds} rounds, ${summary.insertedApps} applications, ${summary.insertedEvents} events, ${summary.insertedCgpaReqs} CGPA requests; verified ${pdfCount} synthetic PDFs).`
  );
  console.log('Designated demo accounts:');
  console.log(
    summary.adminPreserved
      ? `  Admin:      ${dataset.admin.email} (preserved existing account ID, permissions, and private password)`
      : `  Admin:      ${dataset.admin.email} (created for empty demo DB)`
  );
  console.log('  Recruiters: recruiter@oh.dev | ananya.menon@kaveri-demo.example (Kaveri Cloud Systems) | vikram.kulkarni@aranya-demo.example');
  console.log('  Students:   asha@oh.dev (CSE 8.70) | ben@oh.dev (ECE 7.10, 1 backlog) | chitra@oh.dev (CSE 6.40)');
  console.log('              aarav.sharma@campus-demo.edu (active) | meera.nair@campus-demo.edu (pending CGPA)');
  console.log('              karthik.reddy@campus-demo.edu (approved CGPA) | divya.krishnan@campus-demo.edu (rejected CGPA)');
  console.log('              rohit.patel@campus-demo.edu (limited eligibility)');

  return summary;
}

if (require.main === module) {
  runDemoSeed()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
