import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import bcrypt from 'bcryptjs';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres:postgres@localhost:5432/opportunityhub_test';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-at-least-16-chars';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret-at-least-16-chars';
process.env.UPLOAD_SIGNING_SECRET ??= 'test-upload-secret-at-least-16-chars';
process.env.LOGIN_RATE_LIMIT_MAX ??= '1000';
const tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-uploads-'));
process.env.UPLOAD_DIR = tmpUploadDir;

let pool: typeof import('../db/pool').pool;
let createApp: typeof import('../app').createApp;
let app: ReturnType<typeof import('../app').createApp>;
let evaluateEligibility: typeof import('../services/eligibility').evaluateEligibility;

function extractCookies(res: request.Response): string[] {
  const header = res.headers['set-cookie'];
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

function cookieHeader(res: request.Response): string {
  return extractCookies(res)
    .map((c) => c.split(';')[0])
    .join('; ');
}

const futureIso = (days = 10) => new Date(Date.now() + days * 86400_000).toISOString();
const pastIso = (days = 2) => new Date(Date.now() - days * 86400_000).toISOString();

async function resetDb() {
  await pool.query(
    `TRUNCATE stored_files, cgpa_change_requests, application_events, applications, jobs, student_profiles, refresh_tokens, users, companies CASCADE`
  );
}

async function seedAdmin(email = 'admin@test.dev', password = 'Password@123') {
  const hash = await bcrypt.hash(password, 4);
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, 'Test Admin', 'admin') RETURNING id`,
    [email, hash]
  );
  return { id: rows[0].id as string, email, password };
}

async function loginAs(email: string, password = 'Password@123') {
  const res = await request(app).post('/auth/login').send({ email, password });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.body)}`);
  return {
    token: res.body.accessToken as string,
    user: res.body.user,
    cookies: cookieHeader(res),
    rawCookies: extractCookies(res),
    res,
  };
}

async function uploadResumeFor(token: string) {
  const signRes = await request(app)
    .post('/uploads/resume/sign')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(signRes.status, 200);
  const uploadPath = new URL(signRes.body.uploadUrl).pathname + new URL(signRes.body.uploadUrl).search;

  const putRes = await request(app)
    .put(uploadPath)
    .set('Content-Type', 'application/pdf')
    .send(Buffer.from('%PDF-1.4\n%test-resume\n'));
  assert.equal(putRes.status, 200);

  const confirmRes = await request(app)
    .post('/uploads/resume/confirm')
    .set('Authorization', `Bearer ${token}`)
    .send({ key: signRes.body.key });
  assert.equal(confirmRes.status, 200);
  return signRes.body.key as string;
}

before(async () => {
  ({ pool } = await import('../db/pool'));
  ({ createApp } = await import('../app'));
  ({ evaluateEligibility } = await import('../services/eligibility'));
  app = createApp({ authRateLimit: { max: 1000, windowMs: 60_000 } });

  const schemaSql = fs.readFileSync(path.resolve(__dirname, '../db/schema.sql'), 'utf8');
  await pool.query(schemaSql);
  await resetDb();
});

after(async () => {
  await pool.end();
  fs.rmSync(tmpUploadDir, { recursive: true, force: true });
});

test('1. Security hardening: Helmet headers are present on responses', async () => {
  const res = await request(app).get('/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.ok(res.headers['x-frame-options']);
  assert.equal(res.headers['x-powered-by'], undefined);
});

test('2. Auth lifecycle: httpOnly refresh cookie, rotation, reuse detection, and logout', async () => {
  await resetDb();

  // Register student
  const reg = await request(app).post('/auth/register').send({
    name: 'Asha Rao',
    email: 'asha@test.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.7,
    backlogs: 0,
  });
  assert.equal(reg.status, 201);
  assert.ok(reg.body.accessToken);
  assert.equal(reg.body.refreshToken, undefined, 'refreshToken must NOT be exposed in JSON body');

  const rawCookies = extractCookies(reg);
  const refreshCookie = rawCookies.find((c) => c.startsWith('oh_refresh='));
  assert.ok(refreshCookie, 'oh_refresh cookie should be set');
  assert.match(refreshCookie, /HttpOnly/i);
  assert.match(refreshCookie, /Path=\/auth/i);

  // Duplicate register -> 409
  const dup = await request(app).post('/auth/register').send({
    name: 'Asha Duplicate',
    email: 'asha@test.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.7,
    backlogs: 0,
  });
  assert.equal(dup.status, 409);

  // Refresh without cookie -> 401
  const noCookie = await request(app).post('/auth/refresh');
  assert.equal(noCookie.status, 401);

  // Refresh rotates cookie
  const firstCookie = cookieHeader(reg);
  const rotated = await request(app).post('/auth/refresh').set('Cookie', firstCookie);
  assert.equal(rotated.status, 200);
  assert.ok(rotated.body.accessToken);
  assert.equal(rotated.body.refreshToken, undefined);
  const secondCookie = cookieHeader(rotated);
  assert.notEqual(secondCookie, firstCookie);

  // Reusing the already-rotated cookie triggers reuse detection and kills all sessions
  const reuse = await request(app).post('/auth/refresh').set('Cookie', firstCookie);
  assert.equal(reuse.status, 401);
  assert.match(reuse.body.error, /reuse/i);

  // Second (previously valid) cookie is now also revoked
  const afterReuse = await request(app).post('/auth/refresh').set('Cookie', secondCookie);
  assert.equal(afterReuse.status, 401);

  // Login again and logout clears & revokes refresh cookie
  const loggedIn = await loginAs('asha@test.dev');
  const out = await request(app).post('/auth/logout').set('Cookie', loggedIn.cookies);
  assert.equal(out.status, 204);
  const afterLogout = await request(app).post('/auth/refresh').set('Cookie', loggedIn.cookies);
  assert.equal(afterLogout.status, 401);
});

test('3. Rate limiting: /auth/login returns 429 after exceeding max attempts', async () => {
  const limitedApp = createApp({ authRateLimit: { max: 3, windowMs: 60_000 } });

  for (let i = 0; i < 3; i++) {
    const res = await request(limitedApp)
      .post('/auth/login')
      .send({ email: 'nobody@test.dev', password: 'wrong' });
    assert.equal(res.status, 401);
  }

  const blocked = await request(limitedApp)
    .post('/auth/login')
    .send({ email: 'nobody@test.dev', password: 'wrong' });
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /too many/i);
  assert.ok(blocked.headers['ratelimit'] || blocked.headers['ratelimit-limit']);
});

test('4. RBAC & isolation: student, recruiter (multi-company), and admin permissions', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  // Unauthenticated access denied
  assert.equal((await request(app).get('/jobs')).status, 401);
  assert.equal((await request(app).get('/admin/students')).status, 401);

  // Admin creates Recruiter A (Acme) and Recruiter B (Globex)
  const recACreate = await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  assert.equal(recACreate.status, 201);

  const recBCreate = await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Bob', email: 'bob@globex.dev', password: 'Password@123', companyName: 'Globex' });
  assert.equal(recBCreate.status, 201);

  const recA = await loginAs('rita@acme.dev');
  const recB = await loginAs('bob@globex.dev');

  // Register two students
  const stuAReg = await request(app).post('/auth/register').send({
    name: 'Asha',
    email: 'asha@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  const stuBReg = await request(app).post('/auth/register').send({
    name: 'Vikram',
    email: 'vikram@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.2,
    backlogs: 0,
  });
  const stuAToken = stuAReg.body.accessToken as string;
  const stuBToken = stuBReg.body.accessToken as string;
  const stuAId = stuAReg.body.user.id as string;

  // Student cannot access recruiter/admin endpoints
  assert.equal(
    (await request(app).post('/jobs').set('Authorization', `Bearer ${stuAToken}`).send({ title: 'X' })).status,
    403
  );
  assert.equal((await request(app).get('/analytics/recruiter').set('Authorization', `Bearer ${stuAToken}`)).status, 403);
  assert.equal((await request(app).get('/analytics/admin').set('Authorization', `Bearer ${stuAToken}`)).status, 403);
  assert.equal((await request(app).get('/admin/students').set('Authorization', `Bearer ${stuAToken}`)).status, 403);

  // Recruiter A posts a job
  const jobRes = await request(app)
    .post('/jobs')
    .set('Authorization', `Bearer ${recA.token}`)
    .send({
      title: 'Backend Engineer',
      description: 'Node + Postgres',
      type: 'placement',
      minCgpa: 7.5,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
    });
  assert.equal(jobRes.status, 201);
  const jobId = jobRes.body.id as string;

  // Recruiter A cannot extend deadline (admin-only); Recruiter B cannot patch or view applicants of Acme's job
  assert.equal(
    (await request(app).patch(`/jobs/${jobId}`).set('Authorization', `Bearer ${recA.token}`).send({ deadline: futureIso(20) })).status,
    403
  );
  assert.equal(
    (await request(app).patch(`/jobs/${jobId}`).set('Authorization', `Bearer ${recB.token}`).send({ isOpen: false })).status,
    403
  );
  assert.equal(
    (await request(app).get(`/jobs/${jobId}/applications`).set('Authorization', `Bearer ${recB.token}`)).status,
    403
  );

  // Asha uploads resume and applies to Acme's job
  await uploadResumeFor(stuAToken);
  const applyRes = await request(app).post(`/jobs/${jobId}/apply`).set('Authorization', `Bearer ${stuAToken}`);
  assert.equal(applyRes.status, 201);
  const appId = applyRes.body.id as string;

  // Resume download RBAC: Asha (own) OK, Acme recruiter OK, Admin OK; Globex recruiter & Student B forbidden
  assert.equal((await request(app).get(`/uploads/resume/${stuAId}/url`).set('Authorization', `Bearer ${stuAToken}`)).status, 200);
  assert.equal((await request(app).get(`/uploads/resume/${stuAId}/url`).set('Authorization', `Bearer ${recA.token}`)).status, 200);
  assert.equal((await request(app).get(`/uploads/resume/${stuAId}/url`).set('Authorization', `Bearer ${adminAuth.token}`)).status, 200);
  assert.equal((await request(app).get(`/uploads/resume/${stuAId}/url`).set('Authorization', `Bearer ${recB.token}`)).status, 403);
  assert.equal((await request(app).get(`/uploads/resume/${stuAId}/url`).set('Authorization', `Bearer ${stuBToken}`)).status, 403);

  // Cross-company recruiter cannot change status or view history
  assert.equal(
    (await request(app).patch(`/applications/${appId}/status`).set('Authorization', `Bearer ${recB.token}`).send({ status: 'shortlisted' })).status,
    403
  );
  assert.equal(
    (await request(app).get(`/applications/${appId}/history`).set('Authorization', `Bearer ${recB.token}`)).status,
    403
  );

  // Student B cannot withdraw or view Student A's application
  assert.equal(
    (await request(app).patch(`/applications/${appId}/status`).set('Authorization', `Bearer ${stuBToken}`).send({ status: 'withdrawn' })).status,
    403
  );
  assert.equal(
    (await request(app).get(`/applications/${appId}/history`).set('Authorization', `Bearer ${stuBToken}`)).status,
    403
  );

  // Non-admin cannot pass override: true
  assert.equal(
    (await request(app).patch(`/applications/${appId}/status`).set('Authorization', `Bearer ${recA.token}`).send({ status: 'selected', override: true, note: 'nope' })).status,
    403
  );
});

test('5. Apply-time rules & concurrent race condition handling (clean 409, never 500)', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  // Create open job, closed job, and expired job
  const openJob = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'SWE Open',
      type: 'placement',
      minCgpa: 7.5,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(5),
    })
  ).body.id as string;

  const closedJob = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'SWE Closed',
      type: 'placement',
      minCgpa: 6.0,
      maxBacklogs: 2,
      allowedBranches: [],
      deadline: futureIso(5),
    })
  ).body.id as string;
  await request(app).patch(`/jobs/${closedJob}`).set('Authorization', `Bearer ${rec.token}`).send({ isOpen: false });

  const expiredJob = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'SWE Expired',
      type: 'internship',
      minCgpa: 6.0,
      maxBacklogs: 2,
      allowedBranches: [],
      deadline: pastIso(1),
    })
  ).body.id as string;

  // Register eligible & ineligible students
  const eligibleToken = (
    await request(app).post('/auth/register').send({
      name: 'Eligible Student',
      email: 'elig@s.dev',
      password: 'Password@123',
      branch: 'CSE',
      cgpa: 8.5,
      backlogs: 0,
    })
  ).body.accessToken as string;

  const ineligibleToken = (
    await request(app).post('/auth/register').send({
      name: 'Low CGPA Student',
      email: 'low@s.dev',
      password: 'Password@123',
      branch: 'ECE',
      cgpa: 6.2,
      backlogs: 2,
    })
  ).body.accessToken as string;

  // Applying without resume -> 400
  const noResume = await request(app).post(`/jobs/${openJob}/apply`).set('Authorization', `Bearer ${eligibleToken}`);
  assert.equal(noResume.status, 400);
  assert.match(noResume.body.error, /resume/i);

  // Non-PDF upload rejected -> 400
  const badSign = await request(app).post('/uploads/resume/sign').set('Authorization', `Bearer ${eligibleToken}`);
  const badPath = new URL(badSign.body.uploadUrl).pathname + new URL(badSign.body.uploadUrl).search;
  const badPut = await request(app)
    .put(badPath)
    .set('Content-Type', 'application/pdf')
    .send(Buffer.from('NOT-A-PDF'));
  assert.equal(badPut.status, 400);

  // Upload valid resumes for both students
  await uploadResumeFor(eligibleToken);
  await uploadResumeFor(ineligibleToken);

  // Ineligible student -> 403
  const ineligRes = await request(app).post(`/jobs/${openJob}/apply`).set('Authorization', `Bearer ${ineligibleToken}`);
  assert.equal(ineligRes.status, 403);

  // Closed job -> 400
  const closedRes = await request(app).post(`/jobs/${closedJob}/apply`).set('Authorization', `Bearer ${eligibleToken}`);
  assert.equal(closedRes.status, 400);

  // Expired job -> 400
  const expiredRes = await request(app).post(`/jobs/${expiredJob}/apply`).set('Authorization', `Bearer ${eligibleToken}`);
  assert.equal(expiredRes.status, 400);

  // Race condition: 5 concurrent apply requests for the same student + job -> exactly one 201, four 409s, zero 500s
  const burst = await Promise.all(
    Array.from({ length: 5 }, () =>
      request(app).post(`/jobs/${openJob}/apply`).set('Authorization', `Bearer ${eligibleToken}`)
    )
  );
  const statuses = burst.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409, 409, 409, 409]);
});

test('6. Application lifecycle transitions, withdrawal deadline rules, and admin overrides', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  const jobId = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Platform Engineer',
      type: 'placement',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(5),
    })
  ).body.id as string;

  const s1 = await request(app).post('/auth/register').send({
    name: 'Student One',
    email: 's1@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.8,
    backlogs: 0,
  });
  const s2 = await request(app).post('/auth/register').send({
    name: 'Student Two',
    email: 's2@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.1,
    backlogs: 0,
  });
  const s3 = await request(app).post('/auth/register').send({
    name: 'Ineligible Three',
    email: 's3@s.dev',
    password: 'Password@123',
    branch: 'MECH',
    cgpa: 5.0,
    backlogs: 3,
  });

  await uploadResumeFor(s1.body.accessToken);
  await uploadResumeFor(s2.body.accessToken);

  const app1Id = (
    await request(app).post(`/jobs/${jobId}/apply`).set('Authorization', `Bearer ${s1.body.accessToken}`)
  ).body.id as string;
  const app2Id = (
    await request(app).post(`/jobs/${jobId}/apply`).set('Authorization', `Bearer ${s2.body.accessToken}`)
  ).body.id as string;

  // Student cannot shortlist self; recruiter cannot withdraw
  assert.equal(
    (await request(app).patch(`/applications/${app1Id}/status`).set('Authorization', `Bearer ${s1.body.accessToken}`).send({ status: 'shortlisted' })).status,
    403
  );
  assert.equal(
    (await request(app).patch(`/applications/${app1Id}/status`).set('Authorization', `Bearer ${rec.token}`).send({ status: 'withdrawn' })).status,
    403
  );

  // Invalid stage skip: applied -> selected returns 400 with allowed next states
  const skip = await request(app)
    .patch(`/applications/${app1Id}/status`)
    .set('Authorization', `Bearer ${rec.token}`)
    .send({ status: 'selected' });
  assert.equal(skip.status, 400);
  assert.deepEqual(skip.body.details.allowed, ['shortlisted', 'rejected', 'withdrawn']);

  // Valid lifecycle: applied -> shortlisted -> interview -> selected
  for (const nextStatus of ['shortlisted', 'interview', 'selected'] as const) {
    const res = await request(app)
      .patch(`/applications/${app1Id}/status`)
      .set('Authorization', `Bearer ${rec.token}`)
      .send({ status: nextStatus });
    assert.equal(res.status, 200);
    assert.equal(res.body.to, nextStatus);
  }

  // Terminal state blocks normal transition
  const fromSelected = await request(app)
    .patch(`/applications/${app1Id}/status`)
    .set('Authorization', `Bearer ${rec.token}`)
    .send({ status: 'rejected' });
  assert.equal(fromSelected.status, 400);

  // Admin override without note fails (400); with note succeeds
  const overrideNoNote = await request(app)
    .patch(`/applications/${app1Id}/status`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ status: 'rejected', override: true });
  assert.equal(overrideNoNote.status, 400);

  const overrideOk = await request(app)
    .patch(`/applications/${app1Id}/status`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ status: 'rejected', override: true, note: 'Offer rescinded per placement policy' });
  assert.equal(overrideOk.status, 200);
  assert.equal(overrideOk.body.override, true);

  // History has 5 events: applied, shortlisted, interview, selected, rejected (override)
  const history = await request(app)
    .get(`/applications/${app1Id}/history`)
    .set('Authorization', `Bearer ${s1.body.accessToken}`);
  assert.equal(history.status, 200);
  assert.deepEqual(
    history.body.map((e: any) => e.to),
    ['applied', 'shortlisted', 'interview', 'selected', 'rejected']
  );
  assert.equal(history.body[4].isOverride, true);

  // Student 2 withdraws before deadline -> 200
  const withdrawOk = await request(app)
    .patch(`/applications/${app2Id}/status`)
    .set('Authorization', `Bearer ${s2.body.accessToken}`)
    .send({ status: 'withdrawn' });
  assert.equal(withdrawOk.status, 200);

  // Admin applies on behalf of ineligible student bypassing eligibility
  const onBehalf = await request(app)
    .post('/applications/override')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ jobId, studentId: s3.body.user.id, note: 'Dean special approval' });
  assert.equal(onBehalf.status, 201);
  const app3Id = onBehalf.body.id as string;

  // Move job deadline to the past; Student 3 cannot withdraw after deadline
  await request(app)
    .patch(`/jobs/${jobId}`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ deadline: pastIso(1) });

  const lateWithdraw = await request(app)
    .patch(`/applications/${app3Id}/status`)
    .set('Authorization', `Bearer ${s3.body.accessToken}`)
    .send({ status: 'withdrawn' });
  assert.equal(lateWithdraw.status, 400);
  assert.match(lateWithdraw.body.error, /deadline/i);
});

test('7. Pagination works consistently across list endpoints', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  // Create 5 jobs
  const jobIds: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const r = await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: `Role ${i}`,
      type: 'placement',
      minCgpa: 6.0,
      maxBacklogs: 1,
      allowedBranches: [],
      deadline: futureIso(i),
    });
    jobIds.push(r.body.id);
  }

  const stu = await request(app).post('/auth/register').send({
    name: 'Paginated Student',
    email: 'page@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 9.0,
    backlogs: 0,
  });
  await uploadResumeFor(stu.body.accessToken);

  for (const id of jobIds.slice(0, 3)) {
    await request(app).post(`/jobs/${id}/apply`).set('Authorization', `Bearer ${stu.body.accessToken}`);
  }

  // GET /jobs?page=1&limit=2 and page=2&limit=2
  const p1 = await request(app).get('/jobs?page=1&limit=2').set('Authorization', `Bearer ${stu.body.accessToken}`);
  const p2 = await request(app).get('/jobs?page=2&limit=2').set('Authorization', `Bearer ${stu.body.accessToken}`);
  const p3 = await request(app).get('/jobs?page=3&limit=2').set('Authorization', `Bearer ${stu.body.accessToken}`);
  assert.equal(p1.status, 200);
  assert.equal(p1.body.data.length, 2);
  assert.deepEqual(p1.body.pagination, { page: 1, limit: 2, total: 5, totalPages: 3 });
  assert.equal(p2.body.data.length, 2);
  assert.equal(p3.body.data.length, 1);

  const ids = [...p1.body.data, ...p2.body.data, ...p3.body.data].map((j: any) => j.id);
  assert.equal(new Set(ids).size, 5);

  // GET /applications/mine?page=1&limit=2
  const mine = await request(app).get('/applications/mine?page=1&limit=2').set('Authorization', `Bearer ${stu.body.accessToken}`);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.data.length, 2);
  assert.deepEqual(mine.body.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 });

  // GET /jobs/:id/applications, /admin/students, /admin/applications
  const jobApps = await request(app).get(`/jobs/${jobIds[0]}/applications?page=1&limit=10`).set('Authorization', `Bearer ${rec.token}`);
  assert.equal(jobApps.status, 200);
  assert.equal(jobApps.body.pagination.total, 1);

  const adminStudents = await request(app).get('/admin/students?page=1&limit=10').set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(adminStudents.status, 200);
  assert.equal(adminStudents.body.pagination.total, 1);

  const adminApps = await request(app).get('/admin/applications?page=1&limit=2').set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(adminApps.status, 200);
  assert.equal(adminApps.body.data.length, 2);
  assert.equal(adminApps.body.pagination.total, 3);

  // Invalid pagination params rejected with 400
  assert.equal((await request(app).get('/jobs?page=0').set('Authorization', `Bearer ${stu.body.accessToken}`)).status, 400);
  assert.equal((await request(app).get('/jobs?limit=500').set('Authorization', `Bearer ${stu.body.accessToken}`)).status, 400);
});

test('8. Eligibility parity: SQL analytics counts match evaluateEligibility() across edge cases', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  const students = [
    { branch: 'CSE', cgpa: 7.5, backlogs: 0 },       // exact boundary CGPA
    { branch: '  cse  ', cgpa: 8.2, backlogs: 1 },   // mixed case + whitespace + 1 backlog
    { branch: 'ISE', cgpa: 7.49, backlogs: 0 },      // just below 7.50
    { branch: 'ECE', cgpa: 9.1, backlogs: 0 },       // high CGPA, ECE branch
    { branch: 'MECH', cgpa: 6.0, backlogs: 2 },      // 2 backlogs
    { branch: 'ise', cgpa: 8.0, backlogs: 3 },       // 3 backlogs
  ];

  for (let i = 0; i < students.length; i++) {
    const s = students[i];
    const r = await request(app).post('/auth/register').send({
      name: `Student ${i}`,
      email: `parity${i}@s.dev`,
      password: 'Password@123',
      ...s,
    });
    assert.equal(r.status, 201);
  }

  const jobsSpec = [
    { title: 'Strict CS', minCgpa: 7.5, maxBacklogs: 0, allowedBranches: [' CSE ', 'ISE'] },
    { title: 'Relaxed CS', minCgpa: 7.5, maxBacklogs: 1, allowedBranches: ['cse', 'ise'] },
    { title: 'Open All', minCgpa: 6.0, maxBacklogs: 2, allowedBranches: [] as string[] },
    { title: 'High Bar All', minCgpa: 9.0, maxBacklogs: 0, allowedBranches: [] as string[] },
  ];

  const createdJobs: Array<{ id: string; title: string; min_cgpa: number; max_backlogs: number; allowed_branches: string[] }> = [];
  for (const j of jobsSpec) {
    const res = await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: j.title,
      type: 'placement',
      minCgpa: j.minCgpa,
      maxBacklogs: j.maxBacklogs,
      allowedBranches: j.allowedBranches,
      deadline: futureIso(7),
    });
    assert.equal(res.status, 201);
    createdJobs.push({
      id: res.body.id,
      title: j.title,
      min_cgpa: j.minCgpa,
      max_backlogs: j.maxBacklogs,
      allowed_branches: j.allowedBranches,
    });
  }

  const analytics = await request(app).get('/analytics/admin').set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(analytics.status, 200);

  for (const job of createdJobs) {
    const tsEligible = students.filter((s) => evaluateEligibility(s, job).eligible).length;
    const sqlRow = analytics.body.perJob.find((r: any) => r.jobId === job.id);
    assert.ok(sqlRow, `Missing analytics row for ${job.title}`);
    assert.equal(
      sqlRow.eligible,
      tsEligible,
      `Eligibility drift for "${job.title}": SQL=${sqlRow.eligible}, TS=${tsEligible}`
    );
  }
});

test('9. Concurrent refresh-token rotation: atomic FOR UPDATE + committed family-wide revocation', async () => {
  await resetDb();

  const reg = await request(app).post('/auth/register').send({
    name: 'Concurrent Student',
    email: 'race-refresh@test.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  assert.equal(reg.status, 201);
  const userId = reg.body.user.id as string;
  const initialCookie = cookieHeader(reg);

  // Fire 5 simultaneous /auth/refresh requests presenting the same refresh cookie.
  // Row-level FOR UPDATE serializes them: exactly one succeeds (200), four fail (401).
  const results = await Promise.all(
    Array.from({ length: 5 }, () => request(app).post('/auth/refresh').set('Cookie', initialCookie))
  );
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 401, 401, 401, 401]);

  const winner = results.find((r) => r.status === 200)!;
  const winnerNewCookie = cookieHeader(winner);
  assert.ok(winnerNewCookie && winnerNewCookie !== initialCookie);

  // Fail-closed security invariant: the duplicate concurrent requests observed the
  // presented token as already revoked, committed family-wide revocation for the user,
  // and therefore the winner's newly issued refresh token is now revoked in PostgreSQL.
  const { rows: activeRows } = await pool.query(
    `SELECT COUNT(*)::int AS active FROM refresh_tokens WHERE user_id = $1 AND revoked = false`,
    [userId]
  );
  assert.equal(activeRows[0].active, 0, 'Family-wide revocation must be committed and not rolled back');

  const followUp = await request(app).post('/auth/refresh').set('Cookie', winnerNewCookie);
  assert.equal(followUp.status, 401);
  assert.match(followUp.body.error, /reuse/i);
});

test('10. CSRF protection on cookie-authenticated auth routes (/auth/refresh and /auth/logout)', async () => {
  await resetDb();

  const reg = await request(app).post('/auth/register').send({
    name: 'CSRF Test User',
    email: 'csrf@test.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.0,
    backlogs: 0,
  });
  assert.equal(reg.status, 201);
  const userCookie = cookieHeader(reg);

  // Untrusted Origin is rejected even when custom X-Requested-With header is sent.
  const evilOriginRefresh = await request(app)
    .post('/auth/refresh')
    .set('Cookie', userCookie)
    .set('Origin', 'https://evil.example')
    .set('X-Requested-With', 'OpportunityHub');
  assert.equal(evilOriginRefresh.status, 403);

  const evilOriginLogout = await request(app)
    .post('/auth/logout')
    .set('Cookie', userCookie)
    .set('Origin', 'https://evil.example')
    .set('X-Requested-With', 'OpportunityHub');
  assert.equal(evilOriginLogout.status, 403);

  // Untrusted Referer (including prefix-spoofed domain) is rejected.
  const evilReferer = await request(app)
    .post('/auth/refresh')
    .set('Cookie', userCookie)
    .set('Referer', 'http://localhost:3000.evil.example/page')
    .set('X-Requested-With', 'OpportunityHub');
  assert.equal(evilReferer.status, 403);

  // Production strict mode rejects requests with neither Origin nor Referer unless X-Requested-With matches.
  const prodApp = createApp({
    authRateLimit: { max: 1000, windowMs: 60_000 },
    csrf: { trustedOrigin: 'http://localhost:3000', enforceHeaderWithoutOrigin: true },
  });

  const missingHeader = await request(prodApp).post('/auth/refresh').set('Cookie', userCookie);
  assert.equal(missingHeader.status, 403);

  // Trusted Origin succeeds and rotates the cookie cleanly.
  const trustedRefresh = await request(prodApp)
    .post('/auth/refresh')
    .set('Cookie', userCookie)
    .set('Origin', 'http://localhost:3000');
  assert.equal(trustedRefresh.status, 200);
  const rotatedCookie = cookieHeader(trustedRefresh);

  // Headerless Origin/Referer in production mode succeeds when valid X-Requested-With is provided.
  const headerFallbackLogout = await request(prodApp)
    .post('/auth/logout')
    .set('Cookie', rotatedCookie)
    .set('X-Requested-With', 'OpportunityHub');
  assert.equal(headerFallbackLogout.status, 204);
});

test('11. UUID param validation (400 INVALID_ID), error codes, and empty PATCH rejection', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  const stu = await request(app).post('/auth/register').send({
    name: 'Asha',
    email: 'uuid-test@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });

  // Malformed UUID path parameters return 400 INVALID_ID (never 500)
  for (const res of [
    await request(app).patch('/jobs/not-a-uuid').set('Authorization', `Bearer ${rec.token}`).send({ isOpen: false }),
    await request(app).post('/jobs/not-a-uuid/apply').set('Authorization', `Bearer ${stu.body.accessToken}`),
    await request(app).get('/jobs/not-a-uuid/eligibility').set('Authorization', `Bearer ${stu.body.accessToken}`),
    await request(app).get('/jobs/not-a-uuid/applications').set('Authorization', `Bearer ${rec.token}`),
    await request(app).patch('/applications/not-a-uuid/status').set('Authorization', `Bearer ${rec.token}`).send({ status: 'shortlisted' }),
    await request(app).get('/applications/not-a-uuid/history').set('Authorization', `Bearer ${rec.token}`),
    await request(app).get('/uploads/resume/not-a-uuid/url').set('Authorization', `Bearer ${rec.token}`),
  ]) {
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'INVALID_ID');
  }

  // Empty PATCH /jobs/:id body rejected with 400 VALIDATION_ERROR
  const jobId = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'SWE',
      type: 'placement',
      minCgpa: 7,
      maxBacklogs: 0,
      allowedBranches: [],
      deadline: futureIso(5),
    })
  ).body.id as string;

  const emptyPatch = await request(app).patch(`/jobs/${jobId}`).set('Authorization', `Bearer ${rec.token}`).send({});
  assert.equal(emptyPatch.status, 400);
  assert.equal(emptyPatch.body.code, 'VALIDATION_ERROR');
});

test('12. Admin override:true always requires a non-empty audit note even on graph-valid transitions', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  const jobId = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Core Eng',
      type: 'placement',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(5),
    })
  ).body.id as string;

  const stu = await request(app).post('/auth/register').send({
    name: 'Note Check',
    email: 'note@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.2,
    backlogs: 0,
  });
  await uploadResumeFor(stu.body.accessToken);
  const appId = (
    await request(app).post(`/jobs/${jobId}/apply`).set('Authorization', `Bearer ${stu.body.accessToken}`)
  ).body.id as string;

  // applied -> shortlisted is a normal graph-valid edge, but passing override: true without note must fail (400)
  const missingNote = await request(app)
    .patch(`/applications/${appId}/status`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ status: 'shortlisted', override: true });
  assert.equal(missingNote.status, 400);

  const blankNote = await request(app)
    .patch(`/applications/${appId}/status`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ status: 'shortlisted', override: true, note: '   ' });
  assert.equal(blankNote.status, 400);

  const validNote = await request(app)
    .patch(`/applications/${appId}/status`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ status: 'shortlisted', override: true, note: 'Verified committee fast-track' });
  assert.equal(validNote.status, 200);
  assert.equal(validNote.body.override, true);
});

test('13. Authoritative application resume snapshot (no profile fallback) and safe file cleanup', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  const jobA = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Role A',
      type: 'placement',
      minCgpa: 6.0,
      maxBacklogs: 1,
      allowedBranches: [],
      deadline: futureIso(5),
    })
  ).body.id as string;

  const jobB = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Role B',
      type: 'placement',
      minCgpa: 6.0,
      maxBacklogs: 1,
      allowedBranches: [],
      deadline: futureIso(5),
    })
  ).body.id as string;

  const stu = await request(app).post('/auth/register').send({
    name: 'Snapshot Student',
    email: 'snap@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.6,
    backlogs: 0,
  });
  const stuId = stu.body.user.id as string;
  const stuToken = stu.body.accessToken as string;

  async function uploadPdfContent(token: string, marker: string) {
    const signRes = await request(app).post('/uploads/resume/sign').set('Authorization', `Bearer ${token}`);
    assert.equal(signRes.status, 200);
    const uploadPath = new URL(signRes.body.uploadUrl).pathname + new URL(signRes.body.uploadUrl).search;
    const putRes = await request(app)
      .put(uploadPath)
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from(`%PDF-1.4\n%${marker}\n`));
    assert.equal(putRes.status, 200);

    // Reusing the same upload URL MUST be rejected (409) to prevent post-upload overwrite
    const reusePut = await request(app)
      .put(uploadPath)
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from(`%PDF-1.4\n%TAMPERED_${marker}\n`));
    assert.equal(reusePut.status, 409);

    const confirmRes = await request(app)
      .post('/uploads/resume/confirm')
      .set('Authorization', `Bearer ${token}`)
      .send({ key: signRes.body.key });
    assert.equal(confirmRes.status, 200);
    assert.notEqual(confirmRes.body.key, signRes.body.key, 'Confirm must promote staging key to a distinct immutable confirmed key');
    return confirmRes.body.key as string;
  }

  // 1. Admin adds student to Role A BEFORE student has uploaded any resume -> applications.resume_key is NULL.
  const appNoResume = (
    await request(app)
      .post('/applications/override')
      .set('Authorization', `Bearer ${adminAuth.token}`)
      .send({ jobId: jobA, studentId: stuId, note: 'Added before resume upload' })
  ).body.id as string;

  // 2. Student uploads Resume V1 to profile.
  const keyV1 = await uploadPdfContent(stuToken, 'RESUME_V1');

  // Role A applicant list reports hasResume: false (authoritative snapshot, not profile!)
  const jobAApps = await request(app).get(`/jobs/${jobA}/applications`).set('Authorization', `Bearer ${rec.token}`);
  assert.equal(jobAApps.status, 200);
  assert.equal(jobAApps.body.data[0].hasResume, false);

  // Requesting Role A's application snapshot returns 404 (NO fallback to student_profiles.resume_key!).
  const snapMissing = await request(app)
    .get(`/uploads/resume/${stuId}/url?applicationId=${appNoResume}`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(snapMissing.status, 404);
  assert.match(snapMissing.body.error, /no resume was submitted with this application/i);

  // 3. Student applies to Role B with Resume V1 snapshotted.
  const appWithV1 = (
    await request(app).post(`/jobs/${jobB}/apply`).set('Authorization', `Bearer ${stuToken}`)
  ).body.id as string;

  const jobBApps = await request(app).get(`/jobs/${jobB}/applications`).set('Authorization', `Bearer ${rec.token}`);
  assert.equal(jobBApps.body.data[0].hasResume, true);

  // 4. Student replaces profile resume with V2 -> V1 must NOT be deleted because Role B references it!
  const keyV2 = await uploadPdfContent(stuToken, 'RESUME_V2');
  const { confirmedFileExists } = await import('../services/storage');
  assert.equal(await confirmedFileExists(keyV1), true, 'Snapshot PDF referenced by application must be retained');
  assert.equal(await confirmedFileExists(keyV2), true);

  // Role B download serves V1; profile download serves V2; response includes no-store cache headers.
  const snapUrlRes = await request(app)
    .get(`/uploads/resume/${stuId}/url?applicationId=${appWithV1}`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(snapUrlRes.status, 200);
  const snapPath = new URL(snapUrlRes.body.url).pathname + new URL(snapUrlRes.body.url).search;
  const snapPdf = await request(app).get(snapPath);
  assert.equal(snapPdf.status, 200);
  assert.equal(snapPdf.headers['cache-control'], 'private, no-store');
  assert.match(snapPdf.body.toString(), /RESUME_V1/);

  const profileUrlRes = await request(app)
    .get(`/uploads/resume/${stuId}/url`)
    .set('Authorization', `Bearer ${stuToken}`);
  const profPath = new URL(profileUrlRes.body.url).pathname + new URL(profileUrlRes.body.url).search;
  const profPdf = await request(app).get(profPath);
  assert.equal(profPdf.status, 200);
  assert.match(profPdf.body.toString(), /RESUME_V2/);

  // 5. Student replaces profile resume with V3 -> conservative retention keeps V1 and V2 on disk,
  // preserving in-flight profile signed URLs and preventing stale-key re-confirmation from breaking.
  const v2UrlBeforeReplace = await request(app)
    .get(`/uploads/resume/${stuId}/url`)
    .set('Authorization', `Bearer ${stuToken}`);
  const v2SignedPath = new URL(v2UrlBeforeReplace.body.url).pathname + new URL(v2UrlBeforeReplace.body.url).search;

  const keyV3 = await uploadPdfContent(stuToken, 'RESUME_V3');
  assert.equal(await confirmedFileExists(keyV1), true, 'Referenced snapshot V1 must remain stored');
  assert.equal(await confirmedFileExists(keyV2), true, 'Superseded V2 is conservatively retained');
  assert.equal(await confirmedFileExists(keyV3), true);

  // In-flight signed URL issued for V2 before V3 replacement still resolves cleanly.
  const v2AfterReplace = await request(app).get(v2SignedPath);
  assert.equal(v2AfterReplace.status, 200);
  assert.match(v2AfterReplace.body.toString(), /RESUME_V2/);

  // Stale-key re-confirmation (re-confirming V2 after V3) points profile cleanly to an intact PDF.
  const staleConfirm = await request(app)
    .post('/uploads/resume/confirm')
    .set('Authorization', `Bearer ${stuToken}`)
    .send({ key: keyV2 });
  assert.equal(staleConfirm.status, 200);

  const staleProfUrl = await request(app)
    .get(`/uploads/resume/${stuId}/url`)
    .set('Authorization', `Bearer ${stuToken}`);
  const staleProfPath = new URL(staleProfUrl.body.url).pathname + new URL(staleProfUrl.body.url).search;
  const staleProfPdf = await request(app).get(staleProfPath);
  assert.equal(staleProfPdf.status, 200);
  assert.match(staleProfPdf.body.toString(), /RESUME_V2/);

  // Historical application snapshot for Role B still serves V1 untouched.
  const snapStillV1 = await request(app).get(snapPath);
  assert.equal(snapStillV1.status, 200);
  assert.match(snapStillV1.body.toString(), /RESUME_V1/);
});

test('14. Recruiter analytics counts distinct eligible students across overlapping jobs', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  // Job 1: CSE, CGPA >= 7.5
  const job1 = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Backend CSE',
      type: 'placement',
      minCgpa: 7.5,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
    })
  ).body.id as string;

  // Job 2: CSE or ECE, CGPA >= 8.0
  const job2 = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Systems CSE/ECE',
      type: 'placement',
      minCgpa: 8.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE', 'ECE'],
      deadline: futureIso(10),
    })
  ).body.id as string;

  const cohort = [
    { email: 'ov-both@s.dev', name: 'Both Eligible', branch: 'CSE', cgpa: 8.5, backlogs: 0 },     // eligible for Job 1 & Job 2
    { email: 'ov-j1@s.dev', name: 'Job1 Only', branch: 'CSE', cgpa: 7.6, backlogs: 0 },           // eligible for Job 1 only
    { email: 'ov-j2@s.dev', name: 'Job2 Only', branch: 'ECE', cgpa: 8.3, backlogs: 0 },           // eligible for Job 2 only
    { email: 'ov-none@s.dev', name: 'Neither', branch: 'MECH', cgpa: 6.5, backlogs: 1 },          // eligible for neither
  ];
  for (const s of cohort) {
    const r = await request(app).post('/auth/register').send({ ...s, password: 'Password@123' });
    assert.equal(r.status, 201);
  }

  const res = await request(app).get('/analytics/recruiter').set('Authorization', `Bearer ${rec.token}`);
  assert.equal(res.status, 200);

  const row1 = res.body.perJob.find((j: any) => j.jobId === job1);
  const row2 = res.body.perJob.find((j: any) => j.jobId === job2);
  assert.equal(row1.eligible, 2);
  assert.equal(row2.eligible, 2);
  // Distinct students across Job 1 U Job 2 = 3 (NOT 2 + 2 = 4!)
  assert.equal(res.body.totals.eligible, 3);
});

test('15. Combined filtering, deterministic sorting with tie-breakers, pagination boundaries, and applicationStatus', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@acme.dev', password: 'Password@123', companyName: 'Acme' });
  const rec = await loginAs('rita@acme.dev');

  const j1 = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Platform Engineer',
      type: 'placement',
      minCgpa: 6.0,
      maxBacklogs: 1,
      allowedBranches: [],
      deadline: futureIso(5),
    })
  ).body.id as string;

  const j2 = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Platform Intern',
      type: 'internship',
      minCgpa: 6.0,
      maxBacklogs: 1,
      allowedBranches: [],
      deadline: futureIso(12),
    })
  ).body.id as string;

  const j3Closed = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Data Engineer',
      type: 'placement',
      minCgpa: 6.0,
      maxBacklogs: 1,
      allowedBranches: [],
      deadline: futureIso(8),
    })
  ).body.id as string;
  await request(app).patch(`/jobs/${j3Closed}`).set('Authorization', `Bearer ${rec.token}`).send({ isOpen: false });

  // Register 4 students (2 with identical 8.50 CGPA to exercise deterministic tie-breaking)
  const tokens: string[] = [];
  const students = [
    { email: 'f1@s.dev', name: 'Alpha', branch: 'CSE', cgpa: 8.5, backlogs: 0 },
    { email: 'f2@s.dev', name: 'Beta', branch: 'CSE', cgpa: 8.5, backlogs: 0 },
    { email: 'f3@s.dev', name: 'Gamma', branch: 'ECE', cgpa: 9.2, backlogs: 0 },
    { email: 'f4@s.dev', name: 'Delta', branch: 'CSE', cgpa: 7.4, backlogs: 0 },
  ];
  for (const s of students) {
    const r = await request(app).post('/auth/register').send({ ...s, password: 'Password@123' });
    await uploadResumeFor(r.body.accessToken);
    tokens.push(r.body.accessToken);
  }

  // Student 0 applies to j1 (stays applied) and j2 (then withdraws)
  await request(app).post(`/jobs/${j1}/apply`).set('Authorization', `Bearer ${tokens[0]}`);
  const j2AppId = (await request(app).post(`/jobs/${j2}/apply`).set('Authorization', `Bearer ${tokens[0]}`)).body.id as string;
  await request(app)
    .patch(`/applications/${j2AppId}/status`)
    .set('Authorization', `Bearer ${tokens[0]}`)
    .send({ status: 'withdrawn' });

  // Remaining students apply to j1
  for (const t of tokens.slice(1)) {
    await request(app).post(`/jobs/${j1}/apply`).set('Authorization', `Bearer ${t}`);
  }

  // Student GET /jobs?search=Platform&sort=deadline_desc returns applicationStatus accurately
  const stuJobs = await request(app)
    .get('/jobs?search=Platform&sort=deadline_desc')
    .set('Authorization', `Bearer ${tokens[0]}`);
  assert.equal(stuJobs.status, 200);
  assert.equal(stuJobs.body.data.length, 2);
  assert.equal(stuJobs.body.data[0].id, j2);
  assert.equal(stuJobs.body.data[0].hasApplied, true);
  assert.equal(stuJobs.body.data[0].applicationStatus, 'withdrawn');
  assert.equal(stuJobs.body.data[1].id, j1);
  assert.equal(stuJobs.body.data[1].applicationStatus, 'applied');

  // Recruiter GET /jobs?status=closed&type=placement returns only j3Closed
  const closedOnly = await request(app)
    .get('/jobs?status=closed&type=placement')
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(closedOnly.status, 200);
  assert.deepEqual(closedOnly.body.data.map((j: any) => j.id), [j3Closed]);

  // Deterministic pagination + cgpa_desc sorting across tied CGPAs on GET /jobs/:id/applications
  const p1 = await request(app)
    .get(`/jobs/${j1}/applications?sort=cgpa_desc&page=1&limit=2`)
    .set('Authorization', `Bearer ${rec.token}`);
  const p2 = await request(app)
    .get(`/jobs/${j1}/applications?sort=cgpa_desc&page=2&limit=2`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(p1.status, 200);
  assert.equal(p2.status, 200);
  assert.equal(p1.body.pagination.total, 4);
  assert.equal(p1.body.pagination.totalPages, 2);
  const allNames = [...p1.body.data, ...p2.body.data].map((a: any) => a.name);
  assert.deepEqual(allNames, ['Gamma', 'Alpha', 'Beta', 'Delta']);

  // Combined branch + search filter on applicants
  const filteredApps = await request(app)
    .get(`/jobs/${j1}/applications?branch=cse&search=bet&status=applied`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(filteredApps.status, 200);
  assert.deepEqual(filteredApps.body.data.map((a: any) => a.name), ['Beta']);

  // Student /applications/mine?status=withdrawn
  const myWithdrawn = await request(app)
    .get('/applications/mine?status=withdrawn')
    .set('Authorization', `Bearer ${tokens[0]}`);
  assert.equal(myWithdrawn.status, 200);
  assert.equal(myWithdrawn.body.data.length, 1);
  assert.equal(myWithdrawn.body.data[0].status, 'withdrawn');

  // Admin /admin/students (default limit=20 + branch/search filters) & /admin/applications (status/search)
  const adminStudents = await request(app)
    .get('/admin/students?branch=CSE&search=del')
    .set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(adminStudents.status, 200);
  assert.equal(adminStudents.body.pagination.limit, 20);
  assert.deepEqual(adminStudents.body.data.map((s: any) => s.name), ['Delta']);

  const adminApps = await request(app)
    .get('/admin/applications?status=withdrawn&search=Platform')
    .set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(adminApps.status, 200);
  assert.equal(adminApps.body.data.length, 1);
  assert.equal(adminApps.body.data[0].status, 'withdrawn');
  assert.equal(typeof adminApps.body.data[0].studentId, 'string');
  assert.equal(adminApps.body.data[0].hasResume, true);

  // Admin apply on behalf of a student with no resume -> GET /admin/applications reports hasResume: false
  const noResStu = await request(app).post('/auth/register').send({
    name: 'NoResume Student',
    email: 'nores-admin-apps@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.0,
    backlogs: 0,
  });
  assert.equal(noResStu.status, 201);
  const noResStuId = noResStu.body.user.id as string;
  const overrideRes = await request(app)
    .post('/applications/override')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ jobId: j1, studentId: noResStuId, note: 'Approved late placement entry' });
  assert.equal(overrideRes.status, 201);

  const noResApps = await request(app)
    .get('/admin/applications?search=NoResume')
    .set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(noResApps.status, 200);
  assert.equal(noResApps.body.data.length, 1);
  assert.equal(noResApps.body.data[0].studentId, noResStuId);
  assert.equal(noResApps.body.data[0].hasResume, false);
});

test('16. Migrations and seed are idempotent and never reset existing user passwords', async () => {
  await resetDb();

  // Re-applying schema.sql on an already-migrated DB succeeds cleanly
  const schemaSql = fs.readFileSync(path.resolve(__dirname, '../db/schema.sql'), 'utf8');
  await pool.query(schemaSql);

  const { runSeed } = await import('../db/seed');
  await runSeed();

  async function counts() {
    const { rows } = await pool.query(
      `SELECT (SELECT COUNT(*)::int FROM companies) AS companies,
              (SELECT COUNT(*)::int FROM users) AS users,
              (SELECT COUNT(*)::int FROM student_profiles) AS profiles,
              (SELECT COUNT(*)::int FROM jobs) AS jobs,
              (SELECT COUNT(*)::int FROM job_profiles) AS job_profiles,
              (SELECT COUNT(*)::int FROM job_rounds) AS job_rounds,
              (SELECT COUNT(*)::int FROM applications) AS apps,
              (SELECT COUNT(*)::int FROM application_events) AS events`
    );
    return rows[0];
  }

  const before = await counts();
  assert.ok(
    before.companies >= 3 &&
      before.users >= 15 &&
      before.jobs >= 7 &&
      before.job_profiles >= 2 &&
      before.job_rounds >= 3 &&
      before.apps >= 5
  );

  // Change asha@oh.dev's password hash, then re-run seed -> hash must NOT be overwritten, counts must NOT grow!
  const customHash = await bcrypt.hash('CustomUserPass@999', 4);
  await pool.query(`UPDATE users SET password_hash = $1 WHERE email = 'asha@oh.dev'`, [customHash]);

  await runSeed();

  const after = await counts();
  assert.deepEqual(after, before, 'Repeated seed runs must not duplicate companies, users, jobs, profiles, rounds, apps, or events');

  const { rows: ashaRows } = await pool.query<{ password_hash: string }>(
    `SELECT password_hash FROM users WHERE email = 'asha@oh.dev'`
  );
  assert.equal(ashaRows[0].password_hash, customHash, 'Existing user password must never be reset by seed');
});

test('17. Phase 4E migration preserves pre-existing populated data without invented compensation or schedules', async () => {
  // Drop Phase 4E additions to simulate a populated pre-Phase-4E database, insert records, then re-apply schema.sql twice
  await resetDb();
  await pool.query(`ALTER TABLE applications DROP CONSTRAINT IF EXISTS fk_apps_first_pref_profile`);
  await pool.query(`ALTER TABLE applications DROP CONSTRAINT IF EXISTS fk_apps_second_pref_profile`);
  await pool.query(`ALTER TABLE applications DROP CONSTRAINT IF EXISTS chk_apps_distinct_preferences`);
  await pool.query(`ALTER TABLE applications DROP CONSTRAINT IF EXISTS chk_apps_second_requires_first`);
  await pool.query(`ALTER TABLE applications DROP COLUMN IF EXISTS first_preference_profile_id`);
  await pool.query(`ALTER TABLE applications DROP COLUMN IF EXISTS second_preference_profile_id`);
  await pool.query(`ALTER TABLE applications DROP COLUMN IF EXISTS first_preference_title_snapshot`);
  await pool.query(`ALTER TABLE applications DROP COLUMN IF EXISTS second_preference_title_snapshot`);
  await pool.query(`DROP TABLE IF EXISTS job_rounds`);
  await pool.query(`DROP TABLE IF EXISTS job_profiles`);
  await pool.query(`ALTER TABLE jobs DROP COLUMN IF EXISTS preference_mode`);
  await pool.query(`ALTER TABLE jobs DROP COLUMN IF EXISTS jd_key`);

  // Populate legacy rows directly under pre-4E schema
  const admin = await seedAdmin('mig-admin@test.dev');
  const hash = await bcrypt.hash('Password@123', 4);
  const { rows: compRows } = await pool.query(`INSERT INTO companies (name) VALUES ('Legacy Corp') RETURNING id`);
  const companyId = compRows[0].id as string;
  const { rows: recRows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, company_id) VALUES ('mig-rec@test.dev', $1, 'Legacy Rec', 'recruiter', $2) RETURNING id`,
    [hash, companyId]
  );
  const recId = recRows[0].id as string;
  const { rows: stuRows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('mig-stu@test.dev', $1, 'Legacy Stu', 'student') RETURNING id`,
    [hash]
  );
  const stuId = stuRows[0].id as string;
  const { rows: stu2Rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ('mig-stu2@test.dev', $1, 'Legacy Stu 2', 'student') RETURNING id`,
    [hash]
  );
  const stu2Id = stu2Rows[0].id as string;
  await pool.query(
    `INSERT INTO student_profiles (user_id, branch, cgpa, backlogs, resume_key) VALUES ($1, 'CSE', 8.5, 0, NULL), ($2, 'CSE', 8.8, 0, NULL)`,
    [stuId, stu2Id]
  );
  const { rows: jobRows } = await pool.query(
    `INSERT INTO jobs (company_id, created_by, title, description, type, min_cgpa, max_backlogs, allowed_branches, deadline)
     VALUES ($1, $2, 'Legacy SWE', 'Pre-4E role', 'placement', 7.0, 0, ARRAY['CSE'], $3) RETURNING id`,
    [companyId, recId, futureIso(10)]
  );
  const legacyJobId = jobRows[0].id as string;
  const { rows: appRows } = await pool.query(
    `INSERT INTO applications (job_id, student_id, status) VALUES ($1, $2, 'shortlisted') RETURNING id`,
    [legacyJobId, stuId]
  );
  const legacyAppId = appRows[0].id as string;
  await pool.query(
    `INSERT INTO application_events (application_id, from_status, to_status, actor_id, note) VALUES ($1, NULL, 'applied', $2, 'Legacy apply')`,
    [legacyAppId, stuId]
  );

  // Apply Phase 4E schema twice (idempotent non-destructive migration)
  const schemaSql = fs.readFileSync(path.resolve(__dirname, '../db/schema.sql'), 'utf8');
  await pool.query(schemaSql);
  await pool.query(schemaSql);

  // Verify legacy job has preferenceMode='none', empty profiles/rounds (zero invented data), and legacy apply with empty body works
  const stu2Auth = await loginAs('mig-stu2@test.dev');
  await uploadResumeFor(stu2Auth.token);
  const jobsRes = await request(app).get('/jobs').set('Authorization', `Bearer ${stu2Auth.token}`);
  assert.equal(jobsRes.status, 200);
  const legacyJob = jobsRes.body.data.find((j: any) => j.id === legacyJobId);
  assert.ok(legacyJob);
  assert.equal(legacyJob.preferenceMode, 'none');
  assert.equal(legacyJob.hasJd, false);
  assert.deepEqual(legacyJob.profiles, []);
  assert.deepEqual(legacyJob.rounds, []);

  // Legacy empty-body apply continues working
  const applyRes = await request(app).post(`/jobs/${legacyJobId}/apply`).set('Authorization', `Bearer ${stu2Auth.token}`);
  assert.equal(applyRes.status, 201);

  // Pre-existing application + audit history preserved
  const adminAuth = await loginAs(admin.email, admin.password);
  const histRes = await request(app).get(`/applications/${legacyAppId}/history`).set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(histRes.status, 200);
  assert.equal(histRes.body.length, 1);
  assert.equal(histRes.body[0].note, 'Legacy apply');
});

test('18. Multi-profile drives, single & ranked preferences, admin apply-on-behalf, and analytics non-double-counting', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);
  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@multi.dev', password: 'Password@123', companyName: 'MultiCorp' });
  const rec = await loginAs('rita@multi.dev');

  // Create multi-profile ranked_two drive with 3 profiles & 2 rounds (1 scheduled, 1 TBA)
  const rankedCreate = await request(app)
    .post('/jobs')
    .set('Authorization', `Bearer ${rec.token}`)
    .send({
      title: 'Campus Tech Drive',
      description: 'Multi-track hiring drive',
      type: 'placement',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE', 'ISE'],
      deadline: futureIso(10),
      preferenceMode: 'ranked_two',
      profiles: [
        { title: 'Backend Engineer', compensation: '14 - 16 LPA', description: 'Node & Postgres' },
        { title: 'Frontend Engineer', compensation: '12 LPA', description: 'React & TypeScript' },
        { title: 'QA Automation', compensation: '   ', description: 'Undisclosed comp -> null' },
      ],
      rounds: [
        { name: 'Online Assessment', scheduledAt: futureIso(12), details: 'HackerRank 90m' },
        { name: 'HR Interview', scheduledAt: null, details: 'TBA after technical round' },
      ],
    });
  assert.equal(rankedCreate.status, 201);
  const rankedJobId = rankedCreate.body.id as string;

  // Create a single-preference multi-profile drive AND a single-profile internship with monthly stipend
  const singlePrefCreate = await request(app)
    .post('/jobs')
    .set('Authorization', `Bearer ${rec.token}`)
    .send({
      title: 'Product Track Drive',
      description: 'Pick one profile',
      type: 'placement',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
      preferenceMode: 'single',
      profiles: [
        { title: 'Product Analyst', compensation: '10 LPA', description: '' },
        { title: 'APM', compensation: '0', description: 'Explicit zero preserved' },
      ],
    });
  assert.equal(singlePrefCreate.status, 201);
  const singlePrefJobId = singlePrefCreate.body.id as string;

  const singleProfileIntern = await request(app)
    .post('/jobs')
    .set('Authorization', `Bearer ${rec.token}`)
    .send({
      title: 'Summer Stipend Intern',
      description: 'Single-profile internship',
      type: 'internship',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
      preferenceMode: 'none',
      profiles: [{ title: 'SWE Intern', compensation: '₹45,000 / month', description: '10 weeks' }],
    });
  assert.equal(singleProfileIntern.status, 201);
  const internJobId = singleProfileIntern.body.id as string;

  // Fetch jobs and inspect profiles, compensation normalization, and rounds
  const listRes = await request(app).get('/jobs').set('Authorization', `Bearer ${rec.token}`);
  assert.equal(listRes.status, 200);
  const rankedJob = listRes.body.data.find((j: any) => j.id === rankedJobId);
  const singlePrefJob = listRes.body.data.find((j: any) => j.id === singlePrefJobId);
  const internJob = listRes.body.data.find((j: any) => j.id === internJobId);

  assert.equal(rankedJob.profiles.length, 3);
  assert.equal(rankedJob.profiles[2].compensation, null, 'Whitespace compensation must normalize to null (undisclosed)');
  assert.equal(singlePrefJob.profiles[1].compensation, '0', 'Explicit zero must remain distinct from undisclosed null');
  assert.equal(rankedJob.rounds.length, 2);
  assert.equal(rankedJob.rounds[1].scheduledAt, null);
  assert.equal(internJob.profiles[0].compensation, '₹45,000 / month');

  const [pBack, pFront] = rankedJob.profiles;
  const [otherDriveProfile] = singlePrefJob.profiles;

  // Register 2 eligible students
  const s1 = await request(app).post('/auth/register').send({
    name: 'Stu One',
    email: 'stu1-4e@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  const s2 = await request(app).post('/auth/register').send({
    name: 'Stu Two',
    email: 'stu2-4e@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.2,
    backlogs: 0,
  });
  await uploadResumeFor(s1.body.accessToken);
  await uploadResumeFor(s2.body.accessToken);

  // Invalid preference submissions on ranked_two drive -> 400
  assert.equal(
    (await request(app).post(`/jobs/${rankedJobId}/apply`).set('Authorization', `Bearer ${s1.body.accessToken}`).send({})).status,
    400
  );
  assert.equal(
    (
      await request(app)
        .post(`/jobs/${rankedJobId}/apply`)
        .set('Authorization', `Bearer ${s1.body.accessToken}`)
        .send({ firstPreferenceProfileId: pBack.id })
    ).status,
    400
  );
  assert.equal(
    (
      await request(app)
        .post(`/jobs/${rankedJobId}/apply`)
        .set('Authorization', `Bearer ${s1.body.accessToken}`)
        .send({ firstPreferenceProfileId: pBack.id, secondPreferenceProfileId: pBack.id })
    ).status,
    400
  );
  assert.equal(
    (
      await request(app)
        .post(`/jobs/${rankedJobId}/apply`)
        .set('Authorization', `Bearer ${s1.body.accessToken}`)
        .send({ firstPreferenceProfileId: pBack.id, secondPreferenceProfileId: otherDriveProfile.id })
    ).status,
    400
  );

  // Valid ranked_two application succeeds; second apply to same drive rejected 409
  const okApply = await request(app)
    .post(`/jobs/${rankedJobId}/apply`)
    .set('Authorization', `Bearer ${s1.body.accessToken}`)
    .send({ firstPreferenceProfileId: pBack.id, secondPreferenceProfileId: pFront.id });
  assert.equal(okApply.status, 201);

  assert.equal(
    (
      await request(app)
        .post(`/jobs/${rankedJobId}/apply`)
        .set('Authorization', `Bearer ${s1.body.accessToken}`)
        .send({ firstPreferenceProfileId: pFront.id, secondPreferenceProfileId: pBack.id })
    ).status,
    409
  );

  // Single-preference drive rejects 2nd preference (400) and accepts 1st preference (201)
  assert.equal(
    (
      await request(app)
        .post(`/jobs/${singlePrefJobId}/apply`)
        .set('Authorization', `Bearer ${s1.body.accessToken}`)
        .send({ firstPreferenceProfileId: singlePrefJob.profiles[0].id, secondPreferenceProfileId: singlePrefJob.profiles[1].id })
    ).status,
    400
  );
  assert.equal(
    (
      await request(app)
        .post(`/jobs/${singlePrefJobId}/apply`)
        .set('Authorization', `Bearer ${s1.body.accessToken}`)
        .send({ firstPreferenceProfileId: singlePrefJob.profiles[0].id })
    ).status,
    201
  );

  // Single-profile drive rejects spurious preference (400) and accepts empty body (201)
  assert.equal(
    (
      await request(app)
        .post(`/jobs/${internJobId}/apply`)
        .set('Authorization', `Bearer ${s1.body.accessToken}`)
        .send({ firstPreferenceProfileId: internJob.profiles[0].id })
    ).status,
    400
  );
  assert.equal(
    (await request(app).post(`/jobs/${internJobId}/apply`).set('Authorization', `Bearer ${s1.body.accessToken}`)).status,
    201
  );

  // Admin apply-on-behalf enforces preferences on multi-profile drive
  assert.equal(
    (
      await request(app)
        .post('/applications/override')
        .set('Authorization', `Bearer ${adminAuth.token}`)
        .send({ jobId: rankedJobId, studentId: s2.body.user.id, note: 'Missing prefs should fail' })
    ).status,
    400
  );
  assert.equal(
    (
      await request(app)
        .post('/applications/override')
        .set('Authorization', `Bearer ${adminAuth.token}`)
        .send({
          jobId: rankedJobId,
          studentId: s2.body.user.id,
          note: 'Approved late placement entry',
          firstPreferenceProfileId: pFront.id,
          secondPreferenceProfileId: pBack.id,
        })
    ).status,
    201
  );

  // Analytics must NOT double-count eligible students or applications across 3 profiles / 2 rounds
  const recAnalytics = await request(app).get('/analytics/recruiter').set('Authorization', `Bearer ${rec.token}`);
  assert.equal(recAnalytics.status, 200);
  const rankedStat = recAnalytics.body.perJob.find((r: any) => r.jobId === rankedJobId);
  assert.equal(rankedStat.eligible, 2);
  assert.equal(rankedStat.applied, 2);
  assert.equal(recAnalytics.body.totals.eligible, 2);
  assert.equal(recAnalytics.body.totals.applied, 4); // 2 on ranked, 1 on singlePref, 1 on intern
});

test('19. Historical preference snapshots, single-profile protection, safe post-application edits, and atomic rollback', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);
  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@edit.dev', password: 'Password@123', companyName: 'EditCorp' });
  const rec = await loginAs('rita@edit.dev');

  // Create two jobs (one ranked_two, one single-profile)
  const multiId = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Editable Multi Drive',
      description: 'Original description',
      type: 'placement',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
      preferenceMode: 'ranked_two',
      profiles: [
        { title: 'Core Backend', compensation: '14 LPA', description: '' },
        { title: 'Web Frontend', compensation: '12 LPA', description: '' },
        { title: 'Unselected Track', compensation: '11 LPA', description: '' },
      ],
      rounds: [{ name: 'Round 1', scheduledAt: futureIso(11), details: 'Online' }],
    })
  ).body.id as string;

  const singleId = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Single Role Drive',
      description: 'Protected single profile',
      type: 'internship',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
      preferenceMode: 'none',
      profiles: [{ title: 'Data Intern', compensation: '₹30,000 / month', description: '' }],
    })
  ).body.id as string;

  const jobsBefore = (await request(app).get('/jobs').set('Authorization', `Bearer ${rec.token}`)).body.data;
  const multi = jobsBefore.find((j: any) => j.id === multiId);
  const single = jobsBefore.find((j: any) => j.id === singleId);

  const stu = await request(app).post('/auth/register').send({
    name: 'Snap Stu',
    email: 'snap-stu@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  await uploadResumeFor(stu.body.accessToken);

  assert.equal(
    (
      await request(app)
        .post(`/jobs/${multiId}/apply`)
        .set('Authorization', `Bearer ${stu.body.accessToken}`)
        .send({ firstPreferenceProfileId: multi.profiles[0].id, secondPreferenceProfileId: multi.profiles[1].id })
    ).status,
    201
  );
  assert.equal(
    (await request(app).post(`/jobs/${singleId}/apply`).set('Authorization', `Bearer ${stu.body.accessToken}`)).status,
    201
  );

  // 1) Deleting referenced profile -> 409
  assert.equal(
    (
      await request(app)
        .patch(`/jobs/${multiId}`)
        .set('Authorization', `Bearer ${rec.token}`)
        .send({
          profiles: [
            { id: multi.profiles[1].id, title: 'Web Frontend', compensation: '12 LPA', description: '' },
            { id: multi.profiles[2].id, title: 'Unselected Track', compensation: '11 LPA', description: '' },
          ],
        })
    ).status,
    409
  );

  // 2) Changing preferenceMode or type after applications exist -> 409
  assert.equal(
    (await request(app).patch(`/jobs/${multiId}`).set('Authorization', `Bearer ${rec.token}`).send({ preferenceMode: 'single' })).status,
    409
  );
  assert.equal(
    (await request(app).patch(`/jobs/${multiId}`).set('Authorization', `Bearer ${rec.token}`).send({ type: 'internship' })).status,
    409
  );

  // 3) Single-profile drive protects existing profile from deletion OR replacement (even though preference IDs are NULL) -> 409
  assert.equal(
    (
      await request(app)
        .patch(`/jobs/${singleId}`)
        .set('Authorization', `Bearer ${rec.token}`)
        .send({ profiles: [{ title: 'Replaced Profile Without Id', compensation: '₹50,000 / month', description: '' }] })
    ).status,
    409
  );

  // 4) Cross-drive profile ID in edit -> 400 and entire edit rolls back (title must remain unchanged!)
  const badEdit = await request(app)
    .patch(`/jobs/${multiId}`)
    .set('Authorization', `Bearer ${rec.token}`)
    .send({
      title: 'Should Roll Back',
      profiles: [
        { id: single.profiles[0].id, title: 'Stolen Profile', compensation: '1 LPA', description: '' },
        { id: multi.profiles[0].id, title: 'Core Backend', compensation: '14 LPA', description: '' },
      ],
    });
  assert.equal(badEdit.status, 400);
  const afterRollback = (await request(app).get('/jobs').set('Authorization', `Bearer ${rec.token}`)).body.data.find(
    (j: any) => j.id === multiId
  );
  assert.equal(afterRollback.title, 'Editable Multi Drive');

  // 5) Safe edits succeed: rename profile for future applicants, remove unreferenced 3rd profile, reorder/add rounds, update description
  const safeEdit = await request(app)
    .patch(`/jobs/${multiId}`)
    .set('Authorization', `Bearer ${rec.token}`)
    .send({
      description: 'Updated description',
      profiles: [
        { id: multi.profiles[0].id, title: 'Senior Backend Track', compensation: '16 LPA', description: 'Updated' },
        { id: multi.profiles[1].id, title: 'Web Frontend', compensation: '13 LPA', description: '' },
      ],
      rounds: [
        { name: 'Pre-Placement Talk', scheduledAt: futureIso(10), details: 'Main auditorium' },
        { id: multi.rounds[0].id, name: 'Round 1 Updated', scheduledAt: futureIso(12), details: 'Online proctored' },
      ],
    });
  assert.equal(safeEdit.status, 200);

  // Verify historical application STILL reports original submitted snapshot title ('Core Backend'), NOT renamed 'Senior Backend Track'
  const recApplicants = await request(app)
    .get(`/jobs/${multiId}/applications`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(recApplicants.status, 200);
  assert.equal(recApplicants.body.data[0].firstPreferenceTitle, 'Core Backend');
  assert.equal(recApplicants.body.data[0].secondPreferenceTitle, 'Web Frontend');

  const stuApps = await request(app)
    .get('/applications/mine')
    .set('Authorization', `Bearer ${stu.body.accessToken}`);
  const multiApp = stuApps.body.data.find((a: any) => a.jobId === multiId);
  assert.equal(multiApp.firstPreferenceTitle, 'Core Backend');
});

test('20. Concurrent apply and drive edit serialize cleanly via row locking without corruption or 500s', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);
  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rita', email: 'rita@race.dev', password: 'Password@123', companyName: 'RaceCorp' });
  const rec = await loginAs('rita@race.dev');

  const jobId = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Race Drive',
      description: 'Concurrency test',
      type: 'placement',
      minCgpa: 7.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
      preferenceMode: 'ranked_two',
      profiles: [
        { title: 'Track A', compensation: '12 LPA', description: '' },
        { title: 'Track B', compensation: '12 LPA', description: '' },
      ],
    })
  ).body.id as string;

  const job = (await request(app).get('/jobs').set('Authorization', `Bearer ${rec.token}`)).body.data[0];
  const stu = await request(app).post('/auth/register').send({
    name: 'Race Stu',
    email: 'race-stu@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  await uploadResumeFor(stu.body.accessToken);

  // Race student apply (ranked_two) vs recruiter changing preferenceMode to 'single'
  const [applyRes, patchRes] = await Promise.all([
    request(app)
      .post(`/jobs/${jobId}/apply`)
      .set('Authorization', `Bearer ${stu.body.accessToken}`)
      .send({ firstPreferenceProfileId: job.profiles[0].id, secondPreferenceProfileId: job.profiles[1].id }),
    request(app)
      .patch(`/jobs/${jobId}`)
      .set('Authorization', `Bearer ${rec.token}`)
      .send({ preferenceMode: 'single' }),
  ]);

  assert.notEqual(applyRes.status, 500);
  assert.notEqual(patchRes.status, 500);

  // Exactly one must win and the loser must get a clean domain error (409 or 400):
  // - If apply won (201), patch MUST fail with 409 (applications now exist).
  // - If patch won (200), apply MUST fail with 400 (single mode forbids 2nd preference).
  if (applyRes.status === 201) {
    assert.equal(patchRes.status, 409);
  } else {
    assert.equal(patchRes.status, 200);
    assert.equal(applyRes.status, 400);
  }
});

test('21. JD PDF upload/download authorization, cross-company isolation, and resume prefix isolation', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rec A', email: 'reca@jd.dev', password: 'Password@123', companyName: 'JdCorpA' });
  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rec B', email: 'recb@jd.dev', password: 'Password@123', companyName: 'JdCorpB' });

  const recA = await loginAs('reca@jd.dev');
  const recB = await loginAs('recb@jd.dev');

  const stuA = await request(app).post('/auth/register').send({
    name: 'Stu A',
    email: 'stua@jd.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  const stuB = await request(app).post('/auth/register').send({
    name: 'Stu B',
    email: 'stub@jd.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  await uploadResumeFor(stuA.body.accessToken);

  // Student cannot sign JD uploads -> 403
  assert.equal(
    (await request(app).post('/uploads/jd/sign').set('Authorization', `Bearer ${stuA.body.accessToken}`)).status,
    403
  );

  // Recruiter A signs and uploads a valid JD PDF (to staging prefix)
  const signRes = await request(app).post('/uploads/jd/sign').set('Authorization', `Bearer ${recA.token}`);
  assert.equal(signRes.status, 200);
  const { key: jdKey, uploadUrl } = signRes.body as { key: string; uploadUrl: string };
  assert.ok(jdKey.startsWith('staging/jds/'));

  const putUrl = new URL(uploadUrl);
  // Non-PDF rejected -> 400
  assert.equal(
    (
      await request(app)
        .put(putUrl.pathname + putUrl.search)
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('NOT-A-PDF'))
    ).status,
    400
  );
  // Valid PDF accepted -> 200; reusing same upload URL rejected -> 409
  assert.equal(
    (
      await request(app)
        .put(putUrl.pathname + putUrl.search)
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4\n%JD_CORP_A_V1\n'))
    ).status,
    200
  );
  assert.equal(
    (
      await request(app)
        .put(putUrl.pathname + putUrl.search)
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4\n%JD_TAMPERED\n'))
    ).status,
    409
  );

  // Resume security regression: student MUST NOT be able to confirm a jds/... key as their resume!
  assert.equal(
    (
      await request(app)
        .post('/uploads/resume/confirm')
        .set('Authorization', `Bearer ${stuA.body.accessToken}`)
        .send({ key: jdKey })
    ).status,
    400
  );

  // Recruiter B MUST NOT attach Recruiter A's jdKey to their own job -> 403
  assert.equal(
    (
      await request(app)
        .post('/jobs')
        .set('Authorization', `Bearer ${recB.token}`)
        .send({
          title: 'Stolen JD Role',
          type: 'placement',
          minCgpa: 7.0,
          maxBacklogs: 0,
          allowedBranches: ['CSE'],
          deadline: futureIso(10),
          jdKey,
        })
    ).status,
    403
  );

  // Recruiter A creates job with JD PDF
  const jobId = (
    await request(app)
      .post('/jobs')
      .set('Authorization', `Bearer ${recA.token}`)
      .send({
        title: 'Role With JD',
        type: 'placement',
        minCgpa: 7.0,
        maxBacklogs: 0,
        allowedBranches: ['CSE'],
        deadline: futureIso(10),
        jdKey,
      })
  ).body.id as string;

  // Download RBAC while open: Rec A (200), Admin (200), Stu A (200), Stu B (200), Rec B (403)
  const recADl = await request(app).get(`/uploads/jd/${jobId}/url`).set('Authorization', `Bearer ${recA.token}`);
  assert.equal(recADl.status, 200);
  const dlUrl = new URL(recADl.body.url as string);
  const pdfResp = await request(app).get(dlUrl.pathname + dlUrl.search);
  assert.equal(pdfResp.status, 200);
  assert.ok(pdfResp.body.toString().includes('JD_CORP_A_V1'));
  assert.equal(pdfResp.headers['content-disposition'], 'inline; filename="job-description.pdf"');

  assert.equal((await request(app).get(`/uploads/jd/${jobId}/url`).set('Authorization', `Bearer ${adminAuth.token}`)).status, 200);
  assert.equal((await request(app).get(`/uploads/jd/${jobId}/url`).set('Authorization', `Bearer ${stuA.body.accessToken}`)).status, 200);
  assert.equal((await request(app).get(`/uploads/jd/${jobId}/url`).set('Authorization', `Bearer ${recB.token}`)).status, 403);

  // Stu A applies, then Rec A closes job -> Stu A (applied) still gets 200, Stu B (unapplied) gets 403!
  assert.equal(
    (await request(app).post(`/jobs/${jobId}/apply`).set('Authorization', `Bearer ${stuA.body.accessToken}`)).status,
    201
  );
  assert.equal(
    (await request(app).patch(`/jobs/${jobId}`).set('Authorization', `Bearer ${recA.token}`).send({ isOpen: false })).status,
    200
  );
  assert.equal((await request(app).get(`/uploads/jd/${jobId}/url`).set('Authorization', `Bearer ${stuA.body.accessToken}`)).status, 200);
  assert.equal((await request(app).get(`/uploads/jd/${jobId}/url`).set('Authorization', `Bearer ${stuB.body.accessToken}`)).status, 403);
});

test('22. Readiness probe, production admin bootstrap without demo accounts, and seed production guard', async () => {
  await resetDb();

  // Readiness probe checks DB connectivity and reports storage provider
  const readyRes = await request(app).get('/health/ready');
  assert.equal(readyRes.status, 200);
  assert.deepEqual(readyRes.body, { ok: true, db: 'up', storage: 'postgres' });

  // Production admin bootstrap creates ONLY the configured admin (zero demo accounts or jobs)
  const { runBootstrapAdmin } = await import('../db/bootstrapAdmin');
  const first = await runBootstrapAdmin({
    BOOTSTRAP_ADMIN_NAME: 'Campus Placement Officer',
    BOOTSTRAP_ADMIN_EMAIL: 'officer@university.edu',
    BOOTSTRAP_ADMIN_PASSWORD: 'ProdStrongPassword!2026',
  });
  assert.equal(first.created, true);

  const { rows: users } = await pool.query<{ email: string; role: string; password_hash: string }>(
    `SELECT email, role, password_hash FROM users`
  );
  assert.equal(users.length, 1);
  assert.equal(users[0].email, 'officer@university.edu');
  assert.equal(users[0].role, 'admin');
  const initialHash = users[0].password_hash;

  // Re-running bootstrapAdmin with a different password MUST NOT overwrite the existing admin's password
  const second = await runBootstrapAdmin({
    BOOTSTRAP_ADMIN_NAME: 'Campus Placement Officer',
    BOOTSTRAP_ADMIN_EMAIL: 'officer@university.edu',
    BOOTSTRAP_ADMIN_PASSWORD: 'DifferentPassword!9999',
  });
  assert.equal(second.created, false);
  const { rows: usersAfter } = await pool.query<{ password_hash: string }>(
    `SELECT password_hash FROM users WHERE email = 'officer@university.edu'`
  );
  assert.equal(usersAfter[0].password_hash, initialHash);

  // Seed script refuses to run when NODE_ENV=production without explicit ALLOW_DEMO_SEED=true
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllow = process.env.ALLOW_DEMO_SEED;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ALLOW_DEMO_SEED;
    const { runSeed } = await import('../db/seed');
    await assert.rejects(() => runSeed(), /Refusing to seed demo accounts/i);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevAllow !== undefined) process.env.ALLOW_DEMO_SEED = prevAllow;
  }
});

test('23. CGPA change approval workflow: direct edit blocked, eligibility preservation, RBAC isolation, withdraw/reject/approve, and historical snapshots', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Recruiter One', email: 'rec-cgpa@test.dev', password: 'Password@123', companyName: 'CgpaCorp' });
  const rec = await loginAs('rec-cgpa@test.dev');

  // Create two jobs: openTo75 (minCgpa 7.5) and strict80 (minCgpa 8.0)
  const openTo75Id = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Backend Developer',
      type: 'placement',
      minCgpa: 7.5,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
    })
  ).body.id as string;

  const strict80Id = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Core Systems Engineer',
      type: 'placement',
      minCgpa: 8.0,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
    })
  ).body.id as string;

  // Register Student A (7.82 CGPA) and Student B (8.50 CGPA)
  const stuA = await request(app).post('/auth/register').send({
    name: 'Meera Nair',
    email: 'meera-cgpa@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 7.82,
    backlogs: 0,
  });
  const stuB = await request(app).post('/auth/register').send({
    name: 'Kabir Shah',
    email: 'kabir-cgpa@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  assert.equal(stuA.status, 201);
  assert.equal(stuB.status, 201);
  await uploadResumeFor(stuA.body.accessToken);

  // Student A applies to openTo75 while verified CGPA is 7.82 -> snapshot should capture 7.82
  const earlyApp = await request(app)
    .post(`/jobs/${openTo75Id}/apply`)
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(earlyApp.status, 201);

  // 1) Student attempts to directly edit CGPA via PUT /students/me -> 400 CGPA_DIRECT_UPDATE_FORBIDDEN
  const directCgpaRes = await request(app)
    .put('/students/me')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ branch: 'CSE', cgpa: 9.5, backlogs: 0 });
  assert.equal(directCgpaRes.status, 400);
  assert.equal(directCgpaRes.body.code, 'CGPA_DIRECT_UPDATE_FORBIDDEN');
  assert.ok(directCgpaRes.body.requestId);

  // Legitimate profile update (branch + backlogs without cgpa) succeeds and keeps CGPA unchanged
  const okProfileRes = await request(app)
    .put('/students/me')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ branch: 'CSE', backlogs: 0 });
  assert.equal(okProfileRes.status, 200);

  // 2) Validation checks: invalid CGPA & same CGPA
  const invalidCgpaRes = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ requestedCgpa: 10.5, reason: 'Invalid value test' });
  assert.equal(invalidCgpaRes.status, 400);
  assert.equal(invalidCgpaRes.body.code, 'INVALID_CGPA');

  const tooManyDecimals = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ requestedCgpa: 8.345, reason: 'Too many decimal digits' });
  assert.equal(tooManyDecimals.status, 400);
  assert.equal(tooManyDecimals.body.code, 'INVALID_CGPA');

  const sameCgpaRes = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ requestedCgpa: 7.82, reason: 'Same value test' });
  assert.equal(sameCgpaRes.status, 400);
  assert.equal(sameCgpaRes.body.code, 'CGPA_UNCHANGED');

  // 3) Upload optional supporting academic PDF and submit request 7.82 -> 8.34
  const docSign = await request(app)
    .post('/uploads/cgpa-doc/sign')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(docSign.status, 200);
  assert.ok((docSign.body.key as string).startsWith(`staging/cgpa-docs/${stuA.body.user.id}/`));
  const docPutUrl = new URL(docSign.body.uploadUrl as string);
  const docPut = await request(app)
    .put(docPutUrl.pathname + docPutUrl.search)
    .set('Content-Type', 'application/pdf')
    .send(Buffer.from('%PDF-1.4\n%SEMESTER_TRANSCRIPT_MEERA\n'));
  assert.equal(docPut.status, 200);

  const firstReqRes = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({
      requestedCgpa: 8.34,
      reason: 'Semester 6 results published after grade update',
      documentKey: docSign.body.key,
    });
  assert.equal(firstReqRes.status, 201);
  assert.equal(firstReqRes.body.previousCgpa, 7.82);
  assert.equal(firstReqRes.body.requestedCgpa, 8.34);
  assert.equal(firstReqRes.body.hasDocument, true);
  assert.equal(firstReqRes.body.status, 'pending');
  const req1Id = firstReqRes.body.id as string;

  // Duplicate pending request -> 409 CGPA_REQUEST_ALREADY_PENDING
  const dupPending = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ requestedCgpa: 8.4, reason: 'Second pending attempt' });
  assert.equal(dupPending.status, 409);
  assert.equal(dupPending.body.code, 'CGPA_REQUEST_ALREADY_PENDING');

  // Profile shows verified CGPA STILL 7.82 and pendingCgpaRequest populated
  const mePending = await request(app)
    .get('/students/me')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(mePending.status, 200);
  assert.equal(mePending.body.cgpa, 7.82);
  assert.equal(mePending.body.pendingCgpaRequest.id, req1Id);
  assert.equal(mePending.body.pendingCgpaRequest.requestedCgpa, 8.34);

  // While pending, student remains INELIGIBLE for strict80 (minCgpa 8.0)
  const eligPending = await request(app)
    .get(`/jobs/${strict80Id}/eligibility`)
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(eligPending.status, 200);
  assert.equal(eligPending.body.eligible, false);
  const blockedApply = await request(app)
    .post(`/jobs/${strict80Id}/apply`)
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(blockedApply.status, 403);

  // 4) Authorization & privacy: Recruiter and Student B blocked from CGPA requests & supporting doc
  assert.equal(
    (await request(app).get('/cgpa-requests/mine').set('Authorization', `Bearer ${rec.token}`)).status,
    403
  );
  assert.equal(
    (await request(app).get('/admin/cgpa-requests').set('Authorization', `Bearer ${rec.token}`)).status,
    403
  );
  assert.equal(
    (await request(app).post(`/admin/cgpa-requests/${req1Id}/approve`).set('Authorization', `Bearer ${stuA.body.accessToken}`).send({})).status,
    403
  );
  assert.equal(
    (await request(app).post(`/admin/cgpa-requests/${req1Id}/approve`).set('Authorization', `Bearer ${rec.token}`).send({})).status,
    403
  );
  assert.equal(
    (await request(app).post(`/cgpa-requests/${req1Id}/withdraw`).set('Authorization', `Bearer ${stuB.body.accessToken}`)).status,
    403
  );

  const recDocRes = await request(app)
    .get(`/uploads/cgpa-doc/${req1Id}/url`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(recDocRes.status, 403);
  assert.equal(recDocRes.body.code, 'CGPA_DOCUMENT_ACCESS_DENIED');

  const otherStuDocRes = await request(app)
    .get(`/uploads/cgpa-doc/${req1Id}/url`)
    .set('Authorization', `Bearer ${stuB.body.accessToken}`);
  assert.equal(otherStuDocRes.status, 403);
  assert.equal(otherStuDocRes.body.code, 'CGPA_DOCUMENT_ACCESS_DENIED');

  // Owning student & Admin CAN fetch supporting PDF with inline academic-document.pdf header
  for (const tok of [stuA.body.accessToken as string, adminAuth.token]) {
    const docUrlRes = await request(app)
      .get(`/uploads/cgpa-doc/${req1Id}/url`)
      .set('Authorization', `Bearer ${tok}`);
    assert.equal(docUrlRes.status, 200);
    const dl = new URL(docUrlRes.body.url as string);
    const pdfRes = await request(app).get(dl.pathname + dl.search);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['content-disposition'], 'inline; filename="cgpa-supporting-document.pdf"');
    assert.equal(pdfRes.headers['cache-control'], 'private, no-store');
  }

  // Recruiter applicant view ONLY exposes verified CGPA (7.82) and zero pending CGPA request fields
  const recApplicantsPending = await request(app)
    .get(`/jobs/${openTo75Id}/applications`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(recApplicantsPending.status, 200);
  const applicantPending = recApplicantsPending.body.data[0];
  assert.equal(applicantPending.cgpa, 7.82);
  assert.equal(applicantPending.appliedCgpa, 7.82);
  assert.equal('requestedCgpa' in applicantPending, false);
  assert.equal('pendingCgpaRequest' in applicantPending, false);

  // 5) Student withdraws req1 -> stays in history, allows submitting req2
  const withdrawRes = await request(app)
    .post(`/cgpa-requests/${req1Id}/withdraw`)
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(withdrawRes.status, 200);
  assert.equal(withdrawRes.body.status, 'withdrawn');

  const req2Res = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ requestedCgpa: 8.5, reason: 'Typo fixed after withdrawal' });
  assert.equal(req2Res.status, 201);
  const req2Id = req2Res.body.id as string;

  // 6) Admin reject requires mandatory reason -> 400 CGPA_REJECTION_REASON_REQUIRED, then valid reject succeeds
  const badReject = await request(app)
    .post(`/admin/cgpa-requests/${req2Id}/reject`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ note: '  ' });
  assert.equal(badReject.status, 400);
  assert.equal(badReject.body.code, 'CGPA_REJECTION_REASON_REQUIRED');

  const okReject = await request(app)
    .post(`/admin/cgpa-requests/${req2Id}/reject`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ note: 'No official grade sheet attached for 8.50 claim' });
  assert.equal(okReject.status, 200);
  assert.equal(okReject.body.status, 'rejected');

  // Verified CGPA remains 7.82 after rejection
  const meAfterReject = await request(app)
    .get('/students/me')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(meAfterReject.body.cgpa, 7.82);
  assert.equal(meAfterReject.body.pendingCgpaRequest, null);

  // 7) Student submits req3 (8.34) -> Admin lists queue & approves -> verified CGPA becomes 8.34 atomically
  const req3Res = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`)
    .send({ requestedCgpa: 8.34, reason: 'Verified against updated semester grade card' });
  assert.equal(req3Res.status, 201);
  const req3Id = req3Res.body.id as string;

  const adminQueue = await request(app)
    .get('/admin/cgpa-requests?status=pending&search=Meera')
    .set('Authorization', `Bearer ${adminAuth.token}`);
  assert.equal(adminQueue.status, 200);
  assert.equal(adminQueue.body.pendingCount, 1);
  assert.equal(adminQueue.body.data.length, 1);
  assert.equal(adminQueue.body.data[0].id, req3Id);

  const approveRes = await request(app)
    .post(`/admin/cgpa-requests/${req3Id}/approve`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ note: 'Confirmed with controller of examinations' });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.body.status, 'approved');
  assert.equal(approveRes.body.verifiedCgpa, 8.34);

  // Repeated approval -> 409 CGPA_REQUEST_ALREADY_RESOLVED
  const repeatApprove = await request(app)
    .post(`/admin/cgpa-requests/${req3Id}/approve`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({});
  assert.equal(repeatApprove.status, 409);
  assert.equal(repeatApprove.body.code, 'CGPA_REQUEST_ALREADY_RESOLVED');

  // Student history retains all 3 requests (approved, rejected, withdrawn)
  const myHistory = await request(app)
    .get('/cgpa-requests/mine')
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(myHistory.status, 200);
  assert.equal(myHistory.body.pagination.total, 3);
  assert.deepEqual(
    myHistory.body.data.map((r: any) => r.status),
    ['approved', 'rejected', 'withdrawn']
  );

  // Eligibility IMMEDIATELY flips to eligible for strict80 (8.34 >= 8.0), and student can now apply!
  const eligApproved = await request(app)
    .get(`/jobs/${strict80Id}/eligibility`)
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(eligApproved.status, 200);
  assert.equal(eligApproved.body.eligible, true);
  const nowAllowedApply = await request(app)
    .post(`/jobs/${strict80Id}/apply`)
    .set('Authorization', `Bearer ${stuA.body.accessToken}`);
  assert.equal(nowAllowedApply.status, 201);

  // Existing early application is untouched, preserves appliedCgpa=7.82 snapshot, while verified cgpa=8.34!
  const recApplicantsAfter = await request(app)
    .get(`/jobs/${openTo75Id}/applications`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(recApplicantsAfter.status, 200);
  assert.equal(recApplicantsAfter.body.data.length, 1);
  assert.equal(recApplicantsAfter.body.data[0].status, 'applied');
  assert.equal(recApplicantsAfter.body.data[0].cgpa, 8.34);
  assert.equal(recApplicantsAfter.body.data[0].appliedCgpa, 7.82);
});

test('24. CGPA concurrency (duplicate submit, approve vs reject, withdraw vs approve), stale baseline, transaction rollback & upload errors', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  const stu = await request(app).post('/auth/register').send({
    name: 'Race Student',
    email: 'race-cgpa@s.dev',
    password: 'Password@123',
    branch: 'ECE',
    cgpa: 7.4,
    backlogs: 0,
  });
  const stuToken = stu.body.accessToken as string;
  const stuId = stu.body.user.id as string;

  // 1) Concurrent duplicate submissions -> exactly 1x 201 and 1x 409 CGPA_REQUEST_ALREADY_PENDING (no 500)
  const [sub1, sub2] = await Promise.all([
    request(app)
      .post('/cgpa-requests')
      .set('Authorization', `Bearer ${stuToken}`)
      .send({ requestedCgpa: 8.1, reason: 'Concurrent submission one' }),
    request(app)
      .post('/cgpa-requests')
      .set('Authorization', `Bearer ${stuToken}`)
      .send({ requestedCgpa: 8.2, reason: 'Concurrent submission two' }),
  ]);
  const subStatuses = [sub1.status, sub2.status].sort((a, b) => a - b);
  assert.deepEqual(subStatuses, [201, 409]);
  const winningReqId = (sub1.status === 201 ? sub1.body.id : sub2.body.id) as string;
  const losingSub = sub1.status === 409 ? sub1 : sub2;
  assert.equal(losingSub.body.code, 'CGPA_REQUEST_ALREADY_PENDING');

  // 2) Concurrent approve vs reject on winningReqId -> exactly 1x 200 and 1x 409 CGPA_REQUEST_ALREADY_RESOLVED
  const [appRes, rejRes] = await Promise.all([
    request(app)
      .post(`/admin/cgpa-requests/${winningReqId}/approve`)
      .set('Authorization', `Bearer ${adminAuth.token}`)
      .send({ note: 'Approve race' }),
    request(app)
      .post(`/admin/cgpa-requests/${winningReqId}/reject`)
      .set('Authorization', `Bearer ${adminAuth.token}`)
      .send({ note: 'Reject race reason' }),
  ]);
  assert.deepEqual([appRes.status, rejRes.status].sort((a, b) => a - b), [200, 409]);
  const conflictRes = appRes.status === 409 ? appRes : rejRes;
  assert.equal(conflictRes.body.code, 'CGPA_REQUEST_ALREADY_RESOLVED');

  // 3) Concurrent withdraw vs approve -> 1x 200 and 1x 409 CGPA_REQUEST_ALREADY_RESOLVED
  const curProfile = await request(app).get('/students/me').set('Authorization', `Bearer ${stuToken}`);
  const nextVal = curProfile.body.cgpa === 8.5 ? 8.6 : 8.5;
  const req2 = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuToken}`)
    .send({ requestedCgpa: nextVal, reason: 'Withdraw vs approve race test' });
  assert.equal(req2.status, 201);

  const [wRes, aRes] = await Promise.all([
    request(app)
      .post(`/cgpa-requests/${req2.body.id}/withdraw`)
      .set('Authorization', `Bearer ${stuToken}`),
    request(app)
      .post(`/admin/cgpa-requests/${req2.body.id}/approve`)
      .set('Authorization', `Bearer ${adminAuth.token}`)
      .send({}),
  ]);
  assert.deepEqual([wRes.status, aRes.status].sort((a, b) => a - b), [200, 409]);

  // 4) Stale request protection: if verified CGPA changed after request submission -> 409 CGPA_REQUEST_STALE
  const latestProfile = await request(app).get('/students/me').set('Authorization', `Bearer ${stuToken}`);
  const staleTarget = latestProfile.body.cgpa === 9.1 ? 9.2 : 9.1;
  const staleReq = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuToken}`)
    .send({ requestedCgpa: staleTarget, reason: 'Submitted before out-of-band baseline update' });
  assert.equal(staleReq.status, 201);

  await pool.query(`UPDATE student_profiles SET cgpa = 7.99 WHERE user_id = $1`, [stuId]);
  const staleApprove = await request(app)
    .post(`/admin/cgpa-requests/${staleReq.body.id}/approve`)
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({});
  assert.equal(staleApprove.status, 409);
  assert.equal(staleApprove.body.code, 'CGPA_REQUEST_STALE');
  // Withdraw stale request so we can test rollback next
  await request(app)
    .post(`/cgpa-requests/${staleReq.body.id}/withdraw`)
    .set('Authorization', `Bearer ${stuToken}`);

  // 5) Transaction rollback verification: force DB failure during approval update -> status remains 'pending'
  const rbReq = await request(app)
    .post('/cgpa-requests')
    .set('Authorization', `Bearer ${stuToken}`)
    .send({ requestedCgpa: 8.88, reason: 'Verify atomic transaction rollback' });
  assert.equal(rbReq.status, 201);

  await pool.query(`
    CREATE OR REPLACE FUNCTION test_fail_cgpa_update() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'simulated db failure during approval';
    END;
    $$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS trg_test_fail_cgpa_update ON cgpa_change_requests;
    CREATE TRIGGER trg_test_fail_cgpa_update
      BEFORE UPDATE ON cgpa_change_requests
      FOR EACH ROW
      WHEN (NEW.status = 'approved')
      EXECUTE FUNCTION test_fail_cgpa_update();
  `);
  try {
    const failedApprove = await request(app)
      .post(`/admin/cgpa-requests/${rbReq.body.id}/approve`)
      .set('Authorization', `Bearer ${adminAuth.token}`)
      .send({});
    assert.equal(failedApprove.status, 500);
    assert.equal(failedApprove.body.code, 'INTERNAL_ERROR');
    assert.ok(!JSON.stringify(failedApprove.body).includes('simulated db failure'));

    // Student verified CGPA MUST have rolled back to 7.99 and request MUST still be pending
    const { rows: spCheck } = await pool.query<{ cgpa: number }>(
      `SELECT cgpa::float AS cgpa FROM student_profiles WHERE user_id = $1`,
      [stuId]
    );
    const { rows: reqCheck } = await pool.query<{ status: string }>(
      `SELECT status FROM cgpa_change_requests WHERE id = $1`,
      [rbReq.body.id]
    );
    assert.equal(spCheck[0].cgpa, 7.99);
    assert.equal(reqCheck[0].status, 'pending');
  } finally {
    await pool.query(`
      DROP TRIGGER IF EXISTS trg_test_fail_cgpa_update ON cgpa_change_requests;
      DROP FUNCTION IF EXISTS test_fail_cgpa_update();
    `);
  }

  // 6) Upload error semantics: wrong Content-Type -> 415 UNSUPPORTED_MEDIA_TYPE, bad PDF -> 400 INVALID_PDF
  const docSign = await request(app)
    .post('/uploads/cgpa-doc/sign')
    .set('Authorization', `Bearer ${stuToken}`);
  const putUrl = new URL(docSign.body.uploadUrl as string);

  const wrongType = await request(app)
    .put(putUrl.pathname + putUrl.search)
    .set('Content-Type', 'text/plain')
    .send('plain text');
  assert.equal(wrongType.status, 415);
  assert.equal(wrongType.body.code, 'UNSUPPORTED_MEDIA_TYPE');

  const badPdf = await request(app)
    .put(putUrl.pathname + putUrl.search)
    .set('Content-Type', 'application/pdf')
    .send(Buffer.from('<html>not a pdf</html>'));
  assert.equal(badPdf.status, 400);
  assert.equal(badPdf.body.code, 'INVALID_PDF');
});

test('25. Standardized error handling: X-Request-Id correlation, malformed JSON 400, 404 shape, and production redaction', async () => {
  // Custom safe X-Request-Id is echoed in header and error body
  const notFoundRes = await request(app)
    .get('/nonexistent-route-check')
    .set('X-Request-Id', 'req-test-corr-1234');
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.headers['x-request-id'], 'req-test-corr-1234');
  assert.equal(notFoundRes.body.code, 'NOT_FOUND');
  assert.equal(notFoundRes.body.requestId, 'req-test-corr-1234');

  // Malformed JSON -> 400 INVALID_JSON (never 500)
  const badJsonRes = await request(app)
    .post('/auth/login')
    .set('Content-Type', 'application/json')
    .send('{"email": "broken"');
  assert.equal(badJsonRes.status, 400);
  assert.equal(badJsonRes.body.code, 'INVALID_JSON');
  assert.ok(typeof badJsonRes.body.requestId === 'string' && badJsonRes.body.requestId.length >= 8);
  assert.equal(badJsonRes.body.stack, undefined);
});

test('26. Same-origin proxy cookie path (/api/auth), rotation, logout clearing, and strict Origin CSRF enforcement', async () => {
  await resetDb();
  const proxiedApp = createApp({
    authRateLimit: { max: 1000, windowMs: 60_000 },
    cookiePath: '/api/auth',
    csrf: { trustedOrigin: 'https://opportunityhub.vercel.app', enforceHeaderWithoutOrigin: true },
  });

  const reg = await request(proxiedApp).post('/auth/register').send({
    name: 'Proxy Student',
    email: 'proxy-stu@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.4,
    backlogs: 0,
  });
  assert.equal(reg.status, 201);
  const loginSetCookies = extractCookies(reg);
  assert.ok(
    loginSetCookies.some((c) => c.includes('oh_refresh=') && c.includes('Path=/api/auth') && c.includes('HttpOnly') && c.includes('SameSite=Lax')),
    `Expected Path=/api/auth HttpOnly SameSite=Lax cookie, got: ${loginSetCookies.join('; ')}`
  );

  // Untrusted Origin MUST still be rejected even with X-Requested-With present
  const evilRefresh = await request(proxiedApp)
    .post('/auth/refresh')
    .set('Cookie', cookieHeader(reg))
    .set('Origin', 'https://evil.example')
    .set('X-Requested-With', 'OpportunityHub');
  assert.equal(evilRefresh.status, 403);

  // Trusted Vercel Origin rotates cookie cleanly with Path=/api/auth
  const okRefresh = await request(proxiedApp)
    .post('/auth/refresh')
    .set('Cookie', cookieHeader(reg))
    .set('Origin', 'https://opportunityhub.vercel.app')
    .set('X-Requested-With', 'OpportunityHub');
  assert.equal(okRefresh.status, 200);
  const rotatedCookies = extractCookies(okRefresh);
  assert.ok(rotatedCookies.some((c) => c.includes('oh_refresh=') && c.includes('Path=/api/auth')));

  // Logout clears the cookie using the exact matching Path=/api/auth
  const logoutRes = await request(proxiedApp)
    .post('/auth/logout')
    .set('Cookie', cookieHeader(okRefresh))
    .set('Origin', 'https://opportunityhub.vercel.app')
    .set('X-Requested-With', 'OpportunityHub');
  assert.equal(logoutRes.status, 204);
  const clearedCookies = extractCookies(logoutRes);
  assert.ok(
    clearedCookies.some((c) => c.includes('oh_refresh=;') && c.includes('Path=/api/auth')),
    `Expected cleared cookie with Path=/api/auth, got: ${clearedCookies.join('; ')}`
  );
});

test('27. PostgreSQL BYTEA file storage: persistence across restarts, oversized 413, invalid PDF 400, immutable snapshots, RBAC, and orphaned staging cleanup', async () => {
  await resetDb();
  const admin = await seedAdmin();
  const adminAuth = await loginAs(admin.email, admin.password);

  await request(app)
    .post('/admin/recruiters')
    .set('Authorization', `Bearer ${adminAuth.token}`)
    .send({ name: 'Rec PG', email: 'rec-pg@test.dev', password: 'Password@123', companyName: 'PgCorp' });
  const rec = await loginAs('rec-pg@test.dev');

  const jobId = (
    await request(app).post('/jobs').set('Authorization', `Bearer ${rec.token}`).send({
      title: 'Postgres Storage Engineer',
      type: 'placement',
      minCgpa: 6.5,
      maxBacklogs: 0,
      allowedBranches: ['CSE'],
      deadline: futureIso(10),
    })
  ).body.id as string;

  const stu1 = await request(app).post('/auth/register').send({
    name: 'Pg Student One',
    email: 'pg-stu1@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.5,
    backlogs: 0,
  });
  const stu2 = await request(app).post('/auth/register').send({
    name: 'Pg Student Two',
    email: 'pg-stu2@s.dev',
    password: 'Password@123',
    branch: 'CSE',
    cgpa: 8.0,
    backlogs: 0,
  });

  // 1) Oversized upload (> 4 MB default MAX_UPLOAD_MB) -> 413 FILE_TOO_LARGE
  const overSign = await request(app)
    .post('/uploads/resume/sign')
    .set('Authorization', `Bearer ${stu1.body.accessToken}`);
  assert.equal(overSign.status, 200);
  const overPutUrl = new URL(overSign.body.uploadUrl as string);
  const oversizedBuf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(4 * 1024 * 1024 + 1024)]);
  const overRes = await request(app)
    .put(overPutUrl.pathname + overPutUrl.search)
    .set('Content-Type', 'application/pdf')
    .send(oversizedBuf);
  assert.equal(overRes.status, 413);
  assert.equal(overRes.body.code, 'FILE_TOO_LARGE');

  // 2) Invalid non-PDF upload -> 400 INVALID_PDF
  const badRes = await request(app)
    .put(overPutUrl.pathname + overPutUrl.search)
    .set('Content-Type', 'application/pdf')
    .send(Buffer.from('NOT_A_PDF_PAYLOAD'));
  assert.equal(badRes.status, 400);
  assert.equal(badRes.body.code, 'INVALID_PDF');

  // 3) Upload Resume V1 into PostgreSQL BYTEA, confirm, apply, then replace with Resume V2
  const v1Sign = await request(app)
    .post('/uploads/resume/sign')
    .set('Authorization', `Bearer ${stu1.body.accessToken}`);
  const v1Url = new URL(v1Sign.body.uploadUrl as string);
  assert.equal(
    (
      await request(app)
        .put(v1Url.pathname + v1Url.search)
        .set('Content-Type', 'application/pdf')
        .set('X-Upload-Filename', 'resume-v1.pdf')
        .send(Buffer.from('%PDF-1.4\n%PG_BYTEA_RESUME_V1\n'))
    ).status,
    200
  );
  const v1Confirm = await request(app)
    .post('/uploads/resume/confirm')
    .set('Authorization', `Bearer ${stu1.body.accessToken}`)
    .send({ key: v1Sign.body.key });
  assert.equal(v1Confirm.status, 200);

  // Verify raw binary storage in stored_files (not Base64, is_staged=false, accurate size_bytes)
  const { rows: sfRows } = await pool.query<{
    filename: string;
    mime_type: string;
    size_bytes: number;
    is_staged: boolean;
    content: Buffer;
  }>(`SELECT filename, mime_type, size_bytes, is_staged, content FROM stored_files WHERE file_key = $1`, [
    v1Confirm.body.key,
  ]);
  assert.equal(sfRows.length, 1);
  assert.equal(sfRows[0].filename, 'resume-v1.pdf');
  assert.equal(sfRows[0].mime_type, 'application/pdf');
  assert.equal(sfRows[0].is_staged, false);
  assert.equal(sfRows[0].content.toString('utf8'), '%PDF-1.4\n%PG_BYTEA_RESUME_V1\n');
  assert.equal(sfRows[0].size_bytes, sfRows[0].content.length);

  // Apply (captures V1 snapshot), then replace profile resume with V2
  const applyRes = await request(app)
    .post(`/jobs/${jobId}/apply`)
    .set('Authorization', `Bearer ${stu1.body.accessToken}`);
  assert.equal(applyRes.status, 201);
  const appId = applyRes.body.id as string;

  const v2Sign = await request(app)
    .post('/uploads/resume/sign')
    .set('Authorization', `Bearer ${stu1.body.accessToken}`);
  const v2Url = new URL(v2Sign.body.uploadUrl as string);
  assert.equal(
    (
      await request(app)
        .put(v2Url.pathname + v2Url.search)
        .set('Content-Type', 'application/pdf')
        .set('X-Upload-Filename', 'resume-v2.pdf')
        .send(Buffer.from('%PDF-1.4\n%PG_BYTEA_RESUME_V2\n'))
    ).status,
    200
  );
  assert.equal(
    (
      await request(app)
        .post('/uploads/resume/confirm')
        .set('Authorization', `Bearer ${stu1.body.accessToken}`)
        .send({ key: v2Sign.body.key })
    ).status,
    200
  );

  // 4) Simulate full backend restart with a fresh Express instance (zero filesystem dependency!)
  const restartedApp = createApp({ authRateLimit: { max: 1000, windowMs: 60_000 } });

  // Unauthorized student 2 MUST NOT access student 1's resume or application snapshot
  assert.equal(
    (
      await request(restartedApp)
        .get(`/uploads/resume/${stu1.body.user.id}/url`)
        .set('Authorization', `Bearer ${stu2.body.accessToken}`)
    ).status,
    403
  );
  assert.equal(
    (
      await request(restartedApp)
        .get(`/uploads/resume/${stu1.body.user.id}/url?applicationId=${appId}`)
        .set('Authorization', `Bearer ${stu2.body.accessToken}`)
    ).status,
    403
  );

  // After restart: profile URL serves V2 from PostgreSQL BYTEA
  const profUrlRes = await request(restartedApp)
    .get(`/uploads/resume/${stu1.body.user.id}/url`)
    .set('Authorization', `Bearer ${stu1.body.accessToken}`);
  assert.equal(profUrlRes.status, 200);
  const profDl = new URL(profUrlRes.body.url as string);
  const profPdf = await request(restartedApp).get(profDl.pathname + profDl.search);
  assert.equal(profPdf.status, 200);
  assert.ok(profPdf.body.toString('utf8').includes('PG_BYTEA_RESUME_V2'));

  // After restart: application snapshot URL STILL serves immutable V1 from PostgreSQL BYTEA
  const snapUrlRes = await request(restartedApp)
    .get(`/uploads/resume/${stu1.body.user.id}/url?applicationId=${appId}`)
    .set('Authorization', `Bearer ${rec.token}`);
  assert.equal(snapUrlRes.status, 200);
  const snapDl = new URL(snapUrlRes.body.url as string);
  const snapPdf = await request(restartedApp).get(snapDl.pathname + snapDl.search);
  assert.equal(snapPdf.status, 200);
  assert.ok(snapPdf.body.toString('utf8').includes('PG_BYTEA_RESUME_V1'));

  // 5) Orphaned staged upload cleanup deletes ONLY old staged rows and preserves confirmed V1 & V2
  const orphanSign = await request(restartedApp)
    .post('/uploads/resume/sign')
    .set('Authorization', `Bearer ${stu1.body.accessToken}`);
  const orphanUrl = new URL(orphanSign.body.uploadUrl as string);
  assert.equal(
    (
      await request(restartedApp)
        .put(orphanUrl.pathname + orphanUrl.search)
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4\n%ORPHAN_STAGED\n'))
    ).status,
    200
  );
  await pool.query(
    `UPDATE stored_files SET created_at = now() - interval '2 hours' WHERE file_key = $1`,
    [orphanSign.body.key]
  );
  const { pruneExpiredStagedFiles } = await import('../services/storage');
  const pruned = await pruneExpiredStagedFiles(60);
  assert.equal(pruned, 1);

  const { rows: remaining } = await pool.query<{ is_staged: boolean }>(
    `SELECT is_staged FROM stored_files`
  );
  assert.equal(remaining.length, 2);
  assert.ok(remaining.every((r) => r.is_staged === false));
});

test('28. Rich demo seed preserves renamed admin@oh.dev ID/password, blocks duplicate admins, includes @oh.dev accounts, and is strictly idempotent', async () => {
  await resetDb();
  const prevConfirm = process.env.CONFIRM_DEMO_SEED_DB;
  process.env.CONFIRM_DEMO_SEED_DB = 'true';

  try {
    const { runDemoSeed } = await import('../db/seedDemo');

    // 1. Pre-existing misnamed admin@oh.com with a private custom password
    const customPassword = 'PrivateAdmin#2026!';
    const customHash = await bcrypt.hash(customPassword, 10);
    const { rows: adminRows } = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ('admin@oh.com', $1, 'Existing Placement Admin', 'admin')
       RETURNING id`,
      [customHash]
    );
    const originalAdminId = adminRows[0].id;

    // 2. seedDemo MUST refuse while admin@oh.com exists without admin@oh.dev (no duplicate admin, atomic rollback)
    await assert.rejects(
      () => runDemoSeed({ demoPassword: 'Password@123' }),
      /Refusing to create a duplicate admin account/i
    );
    const { rows: afterRefusal } = await pool.query<{ email: string; role: string }>(
      `SELECT email, role FROM users`
    );
    assert.equal(afterRefusal.length, 1);
    assert.equal(afterRefusal[0].email, 'admin@oh.com');

    // 3. Rename admin@oh.com -> admin@oh.dev preserving ID & password_hash
    await pool.query(`UPDATE users SET email = 'admin@oh.dev' WHERE id = $1`, [originalAdminId]);

    // 4. First run of runDemoSeed succeeds and preserves existing admin@oh.dev
    const firstRun = await runDemoSeed({ demoPassword: 'Password@123' });
    assert.equal(firstRun.adminPreserved, true);
    assert.equal(firstRun.adminId, originalAdminId);
    assert.equal(firstRun.insertedCompanies, 20);
    assert.equal(firstRun.insertedDrives, 40);

    // Exactly 1 admin exists, with original ID and original private password_hash
    const { rows: admins } = await pool.query<{ id: string; email: string; password_hash: string }>(
      `SELECT id, email, password_hash FROM users WHERE role = 'admin'`
    );
    assert.equal(admins.length, 1);
    assert.equal(admins[0].id, originalAdminId);
    assert.equal(admins[0].email, 'admin@oh.dev');
    assert.equal(admins[0].password_hash, customHash);

    // Existing admin logs in ONLY with private custom password, NOT Password@123
    const badAdminLogin = await request(app)
      .post('/auth/login')
      .send({ email: 'admin@oh.dev', password: 'Password@123' });
    assert.equal(badAdminLogin.status, 401);
    const okAdminLogin = await request(app)
      .post('/auth/login')
      .send({ email: 'admin@oh.dev', password: customPassword });
    assert.equal(okAdminLogin.status, 200);
    assert.equal(okAdminLogin.body.user.id, originalAdminId);

    // Admin overrides and reviewed CGPA requests reference originalAdminId
    const { rows: overrideActors } = await pool.query<{ actor_id: string }>(
      `SELECT DISTINCT actor_id FROM application_events WHERE is_override = true`
    );
    assert.deepEqual(
      overrideActors.map((r) => r.actor_id),
      [originalAdminId]
    );
    const { rows: cgpaReviewers } = await pool.query<{ reviewed_by: string }>(
      `SELECT DISTINCT reviewed_by FROM cgpa_change_requests WHERE reviewed_by IS NOT NULL`
    );
    assert.deepEqual(
      cgpaReviewers.map((r) => r.reviewed_by),
      [originalAdminId]
    );

    // All @oh.dev student & recruiter accounts exist with expected company / profiles
    const { rows: recRows } = await pool.query<{ email: string; company_name: string }>(
      `SELECT u.email, c.name AS company_name
         FROM users u
         JOIN companies c ON c.id = u.company_id
        WHERE u.email = 'recruiter@oh.dev'`
    );
    assert.equal(recRows.length, 1);
    assert.equal(recRows[0].company_name, 'Kaveri Cloud Systems');

    const { rows: stuRows } = await pool.query<{ email: string; branch: string; cgpa: string; backlogs: number }>(
      `SELECT u.email, sp.branch, sp.cgpa::text, sp.backlogs
         FROM users u
         JOIN student_profiles sp ON sp.user_id = u.id
        WHERE u.email IN ('asha@oh.dev', 'ben@oh.dev', 'chitra@oh.dev')
        ORDER BY u.email ASC`
    );
    assert.equal(stuRows.length, 3);
    assert.equal(stuRows[0].email, 'asha@oh.dev');
    assert.equal(Number(stuRows[0].cgpa), 8.7);
    assert.equal(stuRows[1].email, 'ben@oh.dev');
    assert.equal(stuRows[1].backlogs, 1);
    assert.equal(stuRows[2].email, 'chitra@oh.dev');
    assert.equal(Number(stuRows[2].cgpa), 6.4);

    // Verify recruiter@oh.dev and asha@oh.dev can sign in
    assert.equal(
      (await request(app).post('/auth/login').send({ email: 'recruiter@oh.dev', password: 'Password@123' })).status,
      200
    );
    assert.equal(
      (await request(app).post('/auth/login').send({ email: 'asha@oh.dev', password: 'Password@123' })).status,
      200
    );

    // Verify synthetic PDFs stored in PostgreSQL BYTEA
    const { rows: pdfCountBefore } = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM stored_files WHERE is_staged = false`
    );
    assert.ok(pdfCountBefore[0].cnt >= 250);

    // 5. Second run of runDemoSeed is strictly idempotent (0 inserted rows, preserved password & PDFs)
    const secondRun = await runDemoSeed({ demoPassword: 'DifferentPassword@999' });
    assert.equal(secondRun.adminPreserved, true);
    assert.equal(secondRun.insertedCompanies, 0);
    assert.equal(secondRun.insertedUsers, 0);
    assert.equal(secondRun.insertedDrives, 0);
    assert.equal(secondRun.insertedProfiles, 0);
    assert.equal(secondRun.insertedRounds, 0);
    assert.equal(secondRun.insertedApps, 0);
    assert.equal(secondRun.insertedEvents, 0);
    assert.equal(secondRun.insertedCgpaReqs, 0);

    const { rows: pdfCountAfter } = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM stored_files WHERE is_staged = false`
    );
    assert.equal(pdfCountAfter[0].cnt, pdfCountBefore[0].cnt);

    // Even after 2nd run with a different demoPassword, existing passwords remain untouched!
    assert.equal(
      (await request(app).post('/auth/login').send({ email: 'admin@oh.dev', password: customPassword })).status,
      200
    );
    assert.equal(
      (await request(app).post('/auth/login').send({ email: 'asha@oh.dev', password: 'Password@123' })).status,
      200
    );
  } finally {
    if (prevConfirm === undefined) delete process.env.CONFIRM_DEMO_SEED_DB;
    else process.env.CONFIRM_DEMO_SEED_DB = prevConfirm;
  }
});
