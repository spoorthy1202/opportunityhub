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
    `TRUNCATE application_events, applications, jobs, student_profiles, refresh_tokens, users, companies CASCADE`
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
