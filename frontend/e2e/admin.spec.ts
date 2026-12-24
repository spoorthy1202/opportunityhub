import { expect, test } from '@playwright/test';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';

test.describe('Phase 4D: Admin Workspace workflows, overrides & RBAC enforcement', () => {
  test('1. Analytics overview, student filtering, and opportunity deadline extension & availability controls', async ({
    page,
    request,
  }) => {
    const stamp = Date.now();
    const roleTitle = `Admin Deadline Role ${stamp}`;

    // Create an isolated role owned by Acme so this test never collides with seeded roles
    const recLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'recruiter@oh.dev', password: 'Password@123' },
    });
    const recToken = (await recLogin.json()).accessToken as string;
    const createRes = await request.post(`${API_URL}/jobs`, {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        title: roleTitle,
        description: 'Isolated role for admin deadline extension test',
        type: 'placement',
        minCgpa: 7.0,
        maxBacklogs: 0,
        allowedBranches: ['CSE'],
        deadline: new Date(Date.now() + 3 * 86400_000).toISOString(),
      },
    });
    expect(createRes.status()).toBe(201);

    // Sign in as Admin
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@oh.dev');
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await expect(page.getByRole('heading', { name: 'Placement Cell Administration' })).toBeVisible();
    await expect(page.getByText('Marked Open Roles')).toBeVisible();
    await expect(page.getByText('Applications (non-withdrawn)')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Placement by Branch' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Funnel by Opportunity' })).toBeVisible();

    // Students tab: filter by branch & search
    await page.getByRole('tab', { name: /Students/ }).click();
    await page.getByLabel('Branch').fill('CSE');
    await page.getByLabel('Search students').fill('Asha');
    await expect(page.locator('tbody tr', { hasText: 'asha@oh.dev' })).toBeVisible();

    // Opportunities tab: close, reopen, and extend deadline via accessible modals
    await page.getByRole('tab', { name: /Opportunities/ }).click();
    await page.getByLabel('Search roles or companies').fill(roleTitle);
    const card = page.locator('article.job-row', { hasText: roleTitle });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('dialog', { name: 'Close opportunity' }).getByRole('button', { name: 'Confirm close' }).click();
    await expect(page.getByText(`Closed ${roleTitle} (Acme Technologies).`)).toBeVisible();
    await expect(card.getByText('Closed', { exact: true })).toBeVisible();

    // Update deadline + also reopen in one modal submission
    await card.getByRole('button', { name: 'Update deadline' }).click();
    const deadlineDialog = page.getByRole('dialog', { name: 'Update application deadline' });
    await expect(deadlineDialog).toBeVisible();
    await deadlineDialog.getByLabel(/New deadline/i).fill('2029-11-15T15:30');
    await deadlineDialog.getByLabel(/Also reopen this opportunity/i).check();
    await deadlineDialog.getByRole('button', { name: 'Save deadline' }).click();

    await expect(deadlineDialog).toBeHidden();
    await expect(page.getByText(new RegExp(`Updated deadline for ${roleTitle}`))).toBeVisible();
    await expect(card.getByText('Accepting', { exact: true })).toBeVisible();
  });

  test('2. Admin apply on behalf, authoritative V1 snapshot PDF after V2 upload, accessible status override & audit trail', async ({
    page,
    request,
  }) => {
    const stamp = Date.now();
    const stuEmail = `admin-e2e-stu-${stamp}@oh.dev`;
    const stuName = `Kiran Override ${stamp}`;
    const roleTitle = `Admin Override Role ${stamp}`;

    // Create a closed role with strict CGPA 9.5 so normal student apply would fail, proving override bypass
    const recLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'recruiter@oh.dev', password: 'Password@123' },
    });
    const recToken = (await recLogin.json()).accessToken as string;
    const jobCreate = await request.post(`${API_URL}/jobs`, {
      headers: { Authorization: `Bearer ${recToken}` },
      data: {
        title: roleTitle,
        description: 'Closed high-CGPA role for admin override E2E',
        type: 'placement',
        minCgpa: 9.5,
        maxBacklogs: 0,
        allowedBranches: ['CSE'],
        deadline: new Date(Date.now() + 7 * 86400_000).toISOString(),
      },
    });
    const jobId = (await jobCreate.json()).id as string;
    await request.patch(`${API_URL}/jobs/${jobId}`, {
      headers: { Authorization: `Bearer ${recToken}` },
      data: { isOpen: false },
    });

    // Register dedicated student (MECH, CGPA 7.2 — ineligible for CSE / 9.5), upload V1 PDF
    await page.goto('/login?mode=register');
    await page.getByLabel('Name').fill(stuName);
    await page.getByLabel('Branch').fill('MECH');
    await page.getByLabel('CGPA').fill('7.20');
    await page.getByLabel('Backlogs').fill('1');
    await page.getByLabel('Email').fill(stuEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/student$/);

    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await page.getByLabel('Upload resume PDF').setInputFiles({
      name: 'admin-snap-v1.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%ADMIN_SNAPSHOT_V1\n'),
    });
    await expect(page.getByText('Resume uploaded.')).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    // Sign in as Admin and apply on behalf of Kiran to the closed ineligible role
    await page.getByLabel('Email').fill('admin@oh.dev');
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.getByRole('button', { name: 'Add student to role' }).click();
    const applyDialog = page.getByRole('dialog', { name: /Add student to opportunity/i });
    await expect(applyDialog).toBeVisible();
    await expect(applyDialog.getByText(/eligibility rules/i)).toBeVisible();

    await applyDialog.getByLabel('Search opportunities').fill(roleTitle);
    const jobSelect = applyDialog.getByLabel('Opportunity', { exact: true });
    await expect(jobSelect).toContainText(roleTitle);
    await jobSelect.selectOption({ value: jobId });

    await applyDialog.getByLabel('Search students').fill(stuEmail);
    const studentSelect = applyDialog.getByLabel('Student', { exact: true });
    await expect(studentSelect).toContainText(stuName);
    const stuOptionValue = await studentSelect.locator('option', { hasText: stuName }).getAttribute('value');
    expect(stuOptionValue).toBeTruthy();
    await studentSelect.selectOption({ value: stuOptionValue! });

    // Reject too-short note first
    await applyDialog.getByLabel(/Audit reason/i).fill('no');
    await applyDialog.getByRole('button', { name: 'Submit application override' }).click();
    await expect(applyDialog.getByRole('alert')).toContainText(/at least 3 characters/i);

    await applyDialog.getByLabel(/Audit reason/i).fill('Dean approved cross-branch placement exception');
    await applyDialog.getByRole('button', { name: 'Submit application override' }).click();
    await expect(applyDialog).toBeHidden();
    await expect(page.getByText(new RegExp(`Added ${stuName} to ${roleTitle}`))).toBeVisible();

    // Now student uploads V2 profile resume via API to prove Admin Applications still downloads V1 snapshot!
    const stuLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: stuEmail, password: 'Password@123' },
    });
    const stuToken = (await stuLogin.json()).accessToken as string;
    const signV2 = await request.post(`${API_URL}/uploads/resume/sign`, {
      headers: { Authorization: `Bearer ${stuToken}` },
    });
    const { key: keyV2, uploadUrl: uploadUrlV2 } = await signV2.json();
    await request.put(uploadUrlV2, {
      headers: { 'Content-Type': 'application/pdf' },
      data: Buffer.from('%PDF-1.4\n%ADMIN_PROFILE_V2\n'),
    });
    await request.post(`${API_URL}/uploads/resume/confirm`, {
      headers: { Authorization: `Bearer ${stuToken}` },
      data: { key: keyV2 },
    });

    // Go to Applications tab, filter for Kiran, verify V1 snapshot PDF, force override to selected, check History & Overview audit log
    await page.getByRole('tab', { name: /Applications/ }).click();
    await page.getByLabel('Search applications').fill(stuName);
    const appRow = page.locator('tbody tr', { hasText: stuName });
    await expect(appRow).toBeVisible();

    await page.evaluate(() => {
      (window as any).__adminUrls = [];
      window.open = (url?: string | URL) => {
        (window as any).__adminUrls.push(String(url));
        return null;
      };
    });
    await appRow.getByRole('button', { name: 'Submitted PDF' }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__adminUrls.length)).toBe(1);
    const snapUrl = await page.evaluate(() => (window as any).__adminUrls[0] as string);
    const snapRes = await page.request.get(snapUrl);
    expect(snapRes.status()).toBe(200);
    expect((await snapRes.body()).toString()).toContain('ADMIN_SNAPSHOT_V1');

    // Force non-graph status transition (applied -> selected) via accessible modal
    await appRow.getByRole('button', { name: 'Override status' }).click();
    const overrideDialog = page.getByRole('dialog', { name: 'Administrative status override' });
    await expect(overrideDialog).toBeVisible();

    // Reject empty note
    await overrideDialog.getByRole('button', { name: 'Confirm status override' }).click();
    await expect(overrideDialog.getByText(/audit reason is required/i)).toBeVisible();

    await overrideDialog.getByLabel('Target status').selectOption('selected');
    await overrideDialog.getByLabel(/Audit reason/i).fill('Confirmed direct off-cycle placement offer');
    await overrideDialog.getByRole('button', { name: 'Confirm status override' }).click();
    await expect(overrideDialog).toBeHidden();
    await expect(page.getByText(new RegExp(`Overrode ${stuName}`))).toBeVisible();
    await expect(appRow.getByText('selected', { exact: false })).toBeVisible();

    // Check shared History modal
    await appRow.getByRole('button', { name: 'History' }).click();
    const historyDialog = page.getByRole('dialog', { name: 'Application status history' });
    await expect(historyDialog).toBeVisible();
    await expect(historyDialog.getByText('Confirmed direct off-cycle placement offer')).toBeVisible();
    await expect(historyDialog.getByText(/Dean approved cross-branch placement exception/)).toBeVisible();
    await page.keyboard.press('Escape');

    // Check Overview tab override audit log
    await page.getByRole('tab', { name: /Overview/ }).click();
    await expect(page.getByText('Confirmed direct off-cycle placement offer')).toBeVisible();
  });

  test('3. Provision recruiter account, verify login, enforce non-admin 403 RBAC & responsive zero-overflow', async ({
    page,
    request,
  }) => {
    const stamp = Date.now();
    const newRecEmail = `rec-e2e-${stamp}@helios.dev`;
    const newCompany = `Helios Systems ${stamp}`;

    // Verify non-admin users cannot access admin endpoints
    const stuLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'asha@oh.dev', password: 'Password@123' },
    });
    const stuToken = (await stuLogin.json()).accessToken as string;
    const recLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'recruiter@oh.dev', password: 'Password@123' },
    });
    const recToken = (await recLogin.json()).accessToken as string;

    for (const token of [stuToken, recToken]) {
      expect((await request.get(`${API_URL}/analytics/admin`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(403);
      expect((await request.get(`${API_URL}/admin/students`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(403);
      expect((await request.get(`${API_URL}/admin/applications`, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(403);
      expect(
        (
          await request.post(`${API_URL}/admin/recruiters`, {
            headers: { Authorization: `Bearer ${token}` },
            data: { name: 'Nope', email: 'nope@x.dev', password: 'Password@123', companyName: 'Nope Co' },
          })
        ).status()
      ).toBe(403);
    }

    // Sign in as Admin and provision new recruiter
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@oh.dev');
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    // Responsive check across all 5 tabs on desktop and mobile
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    for (const tabLabel of [/Overview/, /Opportunities/, /Applications/, /Students/, /Recruiters/]) {
      await page.getByRole('tab', { name: tabLabel }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    }

    // Provision recruiter account on Recruiters & Companies tab
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByLabel('Recruiter name').fill('Neha Helios');
    await page.getByLabel('Recruiter email').fill(newRecEmail);
    await page.getByLabel(/Initial password/i).fill('HeliosPass@123');
    await page.getByLabel('Company name').fill(newCompany);
    await page.getByRole('button', { name: 'Create recruiter account' }).click();

    await expect(page.getByText(new RegExp(`Provisioned recruiter account ${newRecEmail}`))).toBeVisible();

    // Sign out Admin and verify newly provisioned recruiter can sign in
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel('Email').fill(newRecEmail);
    await page.getByLabel('Password').fill('HeliosPass@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);
    await expect(page.getByRole('heading', { name: 'Recruiter Console' })).toBeVisible();
  });
});
