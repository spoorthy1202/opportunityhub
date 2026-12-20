import bcrypt from 'bcryptjs';
import { pool, withTx } from './pool';

const SEED_ADVISORY_LOCK_ID = 84291042;

async function ensureCompany(name: string): Promise<string> {
  await pool.query(`INSERT INTO companies (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`, [name]);
  const { rows } = await pool.query<{ id: string }>(`SELECT id FROM companies WHERE name = $1`, [name]);
  return rows[0].id;
}

/**
 * Inserts a user only if the email does not already exist.
 * Existing users (and their passwords/roles) are NEVER overwritten on re-seed.
 */
async function ensureUser(params: {
  email: string;
  passwordHash: string;
  name: string;
  role: 'student' | 'recruiter' | 'admin';
  companyId?: string | null;
}): Promise<string> {
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role, company_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO NOTHING`,
    [params.email.toLowerCase(), params.passwordHash, params.name, params.role, params.companyId ?? null]
  );
  const { rows } = await pool.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [
    params.email.toLowerCase(),
  ]);
  return rows[0].id;
}

async function ensureStudent(params: {
  email: string;
  passwordHash: string;
  name: string;
  branch: string;
  cgpa: number;
  backlogs: number;
}): Promise<string> {
  const userId = await ensureUser({
    email: params.email,
    passwordHash: params.passwordHash,
    name: params.name,
    role: 'student',
  });
  await pool.query(
    `INSERT INTO student_profiles (user_id, branch, cgpa, backlogs)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, params.branch, params.cgpa, params.backlogs]
  );
  return userId;
}

async function ensureJob(params: {
  companyId: string;
  createdBy: string;
  title: string;
  description: string;
  type: 'placement' | 'internship';
  minCgpa: number;
  maxBacklogs: number;
  allowedBranches: string[];
  deadlineDaysFromNow: number;
  isOpen?: boolean;
  preferenceMode?: 'none' | 'single' | 'ranked_two';
  profiles?: Array<{ title: string; compensation: string | null; description: string }>;
  rounds?: Array<{ name: string; daysFromNow: number | null; details: string }>;
}): Promise<string> {
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM jobs WHERE company_id = $1 AND title = $2 LIMIT 1`,
    [params.companyId, params.title]
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const deadline = new Date(Date.now() + params.deadlineDaysFromNow * 86400_000).toISOString();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO jobs (company_id, created_by, title, description, type, min_cgpa, max_backlogs, allowed_branches, deadline, is_open, preference_mode)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING id`,
    [
      params.companyId,
      params.createdBy,
      params.title,
      params.description,
      params.type,
      params.minCgpa,
      params.maxBacklogs,
      params.allowedBranches,
      deadline,
      params.isOpen ?? true,
      params.preferenceMode ?? 'none',
    ]
  );
  const jobId = rows[0].id;

  if (params.profiles) {
    for (let i = 0; i < params.profiles.length; i++) {
      const p = params.profiles[i];
      await pool.query(
        `INSERT INTO job_profiles (job_id, title, compensation, description, sort_order)
         VALUES ($1, $2, $3, $4, $5)`,
        [jobId, p.title, p.compensation, p.description, i]
      );
    }
  }

  if (params.rounds) {
    for (let i = 0; i < params.rounds.length; i++) {
      const r = params.rounds[i];
      const scheduledAt =
        r.daysFromNow === null ? null : new Date(Date.now() + r.daysFromNow * 86400_000).toISOString();
      await pool.query(
        `INSERT INTO job_rounds (job_id, name, scheduled_at, details, sort_order)
         VALUES ($1, $2, $3, $4, $5)`,
        [jobId, r.name, scheduledAt, r.details, i]
      );
    }
  }

  return jobId;
}

/**
 * Inserts a demo application + its chronological audit events ONLY when the
 * (job_id, student_id) pair does not already exist, guaranteeing zero duplicate
 * applications or events across repeated seed runs.
 */
async function ensureApplication(params: {
  jobId: string;
  studentId: string;
  finalStatus: 'applied' | 'shortlisted' | 'interview' | 'selected' | 'rejected' | 'withdrawn';
  events: Array<{
    from: string | null;
    to: string;
    actorId: string;
    isOverride?: boolean;
    note: string;
  }>;
}) {
  await withTx(async (db) => {
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO applications (job_id, student_id, status)
       VALUES ($1, $2, $3)
       ON CONFLICT (job_id, student_id) DO NOTHING
       RETURNING id`,
      [params.jobId, params.studentId, params.finalStatus]
    );
    if (!inserted.rows[0]) return;

    const applicationId = inserted.rows[0].id;
    for (const ev of params.events) {
      await db.query(
        `INSERT INTO application_events (application_id, from_status, to_status, actor_id, is_override, note)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [applicationId, ev.from, ev.to, ev.actorId, ev.isOverride ?? false, ev.note]
      );
    }
  });
}

export async function runSeed() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error(
      'Refusing to seed demo accounts with known passwords in production. Use db:bootstrap-admin for production initialization (or set ALLOW_DEMO_SEED=true only for explicit demo environments).'
    );
  }

  // Acquire a dedicated session-level advisory lock so concurrent seed invocations
  // serialize cleanly and cannot create duplicate jobs, profiles, or rounds.
  const lockClient = await pool.connect();
  await lockClient.query('SELECT pg_advisory_lock($1)', [SEED_ADVISORY_LOCK_ID]);
  try {
    await runSeedUnlocked();
  } finally {
    await lockClient.query('SELECT pg_advisory_unlock($1)', [SEED_ADVISORY_LOCK_ID]);
    lockClient.release();
  }
}

async function runSeedUnlocked() {
  const hash = await bcrypt.hash('Password@123', 10);

  // Companies
  const acmeId = await ensureCompany('Acme Technologies');
  const northstarId = await ensureCompany('Northstar Systems');
  const meridianId = await ensureCompany('Meridian Analytics');

  // Core demo admin & recruiters (preserving exact existing demo emails)
  const adminId = await ensureUser({
    email: 'admin@oh.dev',
    passwordHash: hash,
    name: 'Placement Admin',
    role: 'admin',
  });

  const acmeRecId = await ensureUser({
    email: 'recruiter@oh.dev',
    passwordHash: hash,
    name: 'Rita Recruiter',
    role: 'recruiter',
    companyId: acmeId,
  });

  const northstarRecId = await ensureUser({
    email: 'recruiter@northstar.dev',
    passwordHash: hash,
    name: 'Nikhil Verma',
    role: 'recruiter',
    companyId: northstarId,
  });

  const meridianRecId = await ensureUser({
    email: 'recruiter@meridian.dev',
    passwordHash: hash,
    name: 'Meera Kulkarni',
    role: 'recruiter',
    companyId: meridianId,
  });

  // Core 3 demo students + additional cohort across branches for realistic filters & branch analytics
  const studentSpecs = [
    ['asha@oh.dev', 'Asha Rao', 'CSE', 8.7, 0],
    ['ben@oh.dev', 'Ben Thomas', 'ECE', 7.1, 1],
    ['chitra@oh.dev', 'Chitra Nair', 'CSE', 6.4, 0],
    ['dev@oh.dev', 'Dev Patel', 'ISE', 8.3, 0],
    ['elena@oh.dev', 'Elena George', 'CSE', 9.1, 0],
    ['farhan@oh.dev', 'Farhan Shaikh', 'ECE', 7.8, 0],
    ['gargi@oh.dev', 'Gargi Deshmukh', 'ISE', 7.6, 0],
    ['hari@oh.dev', 'Hari Krishnan', 'MECH', 7.9, 0],
    ['isha@oh.dev', 'Isha Sen', 'CSE', 8.1, 1],
    ['jay@oh.dev', 'Jay Menon', 'MECH', 6.8, 2],
    ['kavya@oh.dev', 'Kavya Reddy', 'ECE', 8.4, 0],
    ['liam@oh.dev', 'Liam Dsouza', 'ISE', 7.2, 0],
  ] as const;

  const studentIds: Record<string, string> = {};
  for (const [email, name, branch, cgpa, backlogs] of studentSpecs) {
    studentIds[email] = await ensureStudent({ email, passwordHash: hash, name, branch, cgpa, backlogs });
  }

  // Jobs across companies (preserving Acme's Software Engineer role)
  const acmeSweId = await ensureJob({
    companyId: acmeId,
    createdBy: acmeRecId,
    title: 'Software Engineer',
    description: 'Backend role on the platform team',
    type: 'placement',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'ISE'],
    deadlineDaysFromNow: 14,
  });

  const acmeInternId = await ensureJob({
    companyId: acmeId,
    createdBy: acmeRecId,
    title: 'Summer Engineering Intern',
    description: '10-week full-stack engineering internship with mentorship',
    type: 'internship',
    minCgpa: 7.0,
    maxBacklogs: 1,
    allowedBranches: ['CSE', 'ISE', 'ECE'],
    deadlineDaysFromNow: 21,
  });

  const northstarSdeId = await ensureJob({
    companyId: northstarId,
    createdBy: northstarRecId,
    title: 'Systems Engineer',
    description: 'Embedded Linux, telemetry pipelines, and reliability engineering',
    type: 'placement',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'ECE', 'MECH'],
    deadlineDaysFromNow: 10,
  });

  const northstarClosedId = await ensureJob({
    companyId: northstarId,
    createdBy: northstarRecId,
    title: 'Firmware Intern (Spring)',
    description: 'Closed spring cohort role retained for historical funnel reporting',
    type: 'internship',
    minCgpa: 7.0,
    maxBacklogs: 0,
    allowedBranches: ['ECE', 'CSE'],
    deadlineDaysFromNow: -5,
    isOpen: false,
  });

  const meridianAnalystId = await ensureJob({
    companyId: meridianId,
    createdBy: meridianRecId,
    title: 'Data Analyst',
    description: 'SQL reporting, forecasting, and experimentation across product lines',
    type: 'placement',
    minCgpa: 7.0,
    maxBacklogs: 0,
    allowedBranches: [],
    deadlineDaysFromNow: 18,
  });

  const meridianInternId = await ensureJob({
    companyId: meridianId,
    createdBy: meridianRecId,
    title: 'Analytics Intern',
    description: 'Summer data engineering and BI internship open to all branches',
    type: 'internship',
    minCgpa: 6.5,
    maxBacklogs: 1,
    allowedBranches: [],
    deadlineDaysFromNow: 25,
  });

  await ensureJob({
    companyId: meridianId,
    createdBy: meridianRecId,
    title: 'Associate QA Engineer',
    description: 'Automated regression testing, API contract verification, and release readiness open to 6.0+ CGPA students',
    type: 'placement',
    minCgpa: 6.0,
    maxBacklogs: 1,
    allowedBranches: [],
    deadlineDaysFromNow: 22,
  });

  // One idempotent multi-profile demonstration drive (leaves all 6 legacy jobs untouched)
  await ensureJob({
    companyId: acmeId,
    createdBy: acmeRecId,
    title: 'Campus Engineering Drive',
    description:
      'Annual full-time engineering hiring drive across platform and product engineering tracks. Students submit ranked first and second role preferences in a single application.',
    type: 'placement',
    minCgpa: 7.5,
    maxBacklogs: 0,
    allowedBranches: ['CSE', 'ISE', 'ECE'],
    deadlineDaysFromNow: 20,
    preferenceMode: 'ranked_two',
    profiles: [
      {
        title: 'Backend Systems Engineer',
        compensation: '14 - 16 LPA',
        description: 'Distributed services, PostgreSQL data modeling, and API reliability.',
      },
      {
        title: 'Product Frontend Engineer',
        compensation: '12 - 14 LPA',
        description: 'TypeScript web applications, accessibility, and design system engineering.',
      },
    ],
    rounds: [
      {
        name: 'Online Coding Assessment',
        daysFromNow: 22,
        details: '90-minute proctored online test covering DSA and SQL.',
      },
      {
        name: 'Technical Panel Interview',
        daysFromNow: 26,
        details: 'On-campus Seminar Hall B; bring resume copy.',
      },
      {
        name: 'HR & Offer Discussion',
        daysFromNow: null,
        details: 'Shortlisted candidates will be notified after technical panels.',
      },
    ],
  });

  // Sample applications & audit history (leaving asha@oh.dev unapplied to Acme SWE so demo users can test Apply!)
  await ensureApplication({
    jobId: acmeSweId,
    studentId: studentIds['elena@oh.dev'],
    finalStatus: 'selected',
    events: [
      { from: null, to: 'applied', actorId: studentIds['elena@oh.dev'], note: 'Student applied' },
      { from: 'applied', to: 'shortlisted', actorId: acmeRecId, note: 'Strong systems portfolio' },
      { from: 'shortlisted', to: 'interview', actorId: acmeRecId, note: 'Technical round scheduled' },
      { from: 'interview', to: 'selected', actorId: acmeRecId, note: 'Offer extended' },
    ],
  });

  await ensureApplication({
    jobId: acmeSweId,
    studentId: studentIds['dev@oh.dev'],
    finalStatus: 'interview',
    events: [
      { from: null, to: 'applied', actorId: studentIds['dev@oh.dev'], note: 'Student applied' },
      { from: 'applied', to: 'shortlisted', actorId: acmeRecId, note: 'Cleared online assessment' },
      { from: 'shortlisted', to: 'interview', actorId: acmeRecId, note: 'Panel interview scheduled' },
    ],
  });

  await ensureApplication({
    jobId: acmeSweId,
    studentId: studentIds['gargi@oh.dev'],
    finalStatus: 'shortlisted',
    events: [
      { from: null, to: 'applied', actorId: studentIds['gargi@oh.dev'], note: 'Student applied' },
      { from: 'applied', to: 'shortlisted', actorId: acmeRecId, note: 'Shortlisted for assessment' },
    ],
  });

  await ensureApplication({
    jobId: acmeInternId,
    studentId: studentIds['farhan@oh.dev'],
    finalStatus: 'applied',
    events: [{ from: null, to: 'applied', actorId: studentIds['farhan@oh.dev'], note: 'Student applied' }],
  });

  await ensureApplication({
    jobId: northstarSdeId,
    studentId: studentIds['kavya@oh.dev'],
    finalStatus: 'selected',
    events: [
      { from: null, to: 'applied', actorId: studentIds['kavya@oh.dev'], note: 'Student applied' },
      { from: 'applied', to: 'shortlisted', actorId: northstarRecId, note: 'Resume screened' },
      { from: 'shortlisted', to: 'interview', actorId: northstarRecId, note: 'Hardware round passed' },
      { from: 'interview', to: 'selected', actorId: northstarRecId, note: 'Final selection confirmed' },
    ],
  });

  await ensureApplication({
    jobId: northstarSdeId,
    studentId: studentIds['hari@oh.dev'],
    finalStatus: 'shortlisted',
    events: [
      { from: null, to: 'applied', actorId: studentIds['hari@oh.dev'], note: 'Student applied' },
      { from: 'applied', to: 'shortlisted', actorId: northstarRecId, note: 'Invited to technical interview' },
    ],
  });

  await ensureApplication({
    jobId: northstarClosedId,
    studentId: studentIds['ben@oh.dev'],
    finalStatus: 'rejected',
    events: [
      { from: null, to: 'applied', actorId: adminId, isOverride: true, note: 'Admin override: Late registration exception' },
      { from: 'applied', to: 'rejected', actorId: northstarRecId, note: 'Position filled' },
    ],
  });

  await ensureApplication({
    jobId: meridianAnalystId,
    studentId: studentIds['liam@oh.dev'],
    finalStatus: 'withdrawn',
    events: [
      { from: null, to: 'applied', actorId: studentIds['liam@oh.dev'], note: 'Student applied' },
      { from: 'applied', to: 'withdrawn', actorId: studentIds['liam@oh.dev'], note: 'Pursuing internship track' },
    ],
  });

  await ensureApplication({
    jobId: meridianInternId,
    studentId: studentIds['isha@oh.dev'],
    finalStatus: 'applied',
    events: [{ from: null, to: 'applied', actorId: studentIds['isha@oh.dev'], note: 'Student applied' }],
  });

  console.log('Seeded idempotently. Demo accounts use password: Password@123');
  console.log('admin@oh.dev | recruiter@oh.dev | asha@oh.dev | ben@oh.dev | chitra@oh.dev');
}

if (require.main === module) {
  runSeed()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
