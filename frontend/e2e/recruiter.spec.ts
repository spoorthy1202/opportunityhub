import { expect, test } from '@playwright/test';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';

test.describe('Phase 4C: Recruiter Workspace workflows & cross-company isolation', () => {
  test('1. Create, search, filter, close, and reopen an opportunity', async ({ page }) => {
    const uniqueTitle = `E2E Cloud Role ${Date.now()}`;

    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL(/\/recruiter$/);
    await expect(page.getByRole('heading', { name: 'Recruiter Console' })).toBeVisible();
    await expect(page.getByText('Distinct Eligible Students')).toBeVisible();
    await expect(page.getByText('Applications (non-withdrawn)')).toBeVisible();

    // Open Post opportunity modal, check validation, then publish a unique role
    await page.getByRole('button', { name: 'Post opportunity' }).click();
    const dialog = page.getByRole('dialog', { name: 'Post a new opportunity' });
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Title').fill('X');
    await dialog.getByRole('button', { name: 'Publish opportunity' }).click();
    await expect(dialog.getByText(/Drive title must be at least 2 characters/i)).toBeVisible();

    await dialog.getByLabel('Title').fill(uniqueTitle);
    await dialog.getByLabel('Role type').selectOption('internship');
    await dialog.getByLabel('Minimum CGPA').fill('7.0');
    await dialog.getByLabel('Maximum backlogs').fill('0');
    await dialog.getByLabel(/Allowed branches/i).fill('CSE, ISE');
    await dialog.getByRole('button', { name: 'Publish opportunity' }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByText(`Published opportunity: ${uniqueTitle}.`)).toBeVisible();

    // Search for the newly created role, close it, verify under Closed filter, then reopen
    await page.getByLabel('Search roles').fill(uniqueTitle);
    const roleCard = page.locator('article.job-row', { hasText: uniqueTitle });
    await expect(roleCard).toBeVisible();

    await roleCard.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('dialog', { name: 'Close opportunity' }).getByRole('button', { name: 'Confirm close' }).click();
    await expect(page.getByText(`Closed ${uniqueTitle}.`)).toBeVisible();

    await page.getByLabel('Availability').selectOption('closed');
    await expect(roleCard).toBeVisible();
    await expect(roleCard.getByText('Closed', { exact: true })).toBeVisible();

    await roleCard.getByRole('button', { name: 'Reopen' }).click();
    await page.getByRole('dialog', { name: 'Reopen opportunity' }).getByRole('button', { name: 'Confirm reopen' }).click();
    await expect(page.getByText(`Reopened ${uniqueTitle}.`)).toBeVisible();

    await page.getByLabel('Availability').selectOption('open');
    await expect(roleCard).toBeVisible();
  });

  test('2. Independent applicant review, authoritative snapshot PDF, lifecycle transitions, history & cross-company 403', async ({
    page,
    request,
  }) => {
    const stamp = Date.now();
    const roleTitle = `E2E Review Role ${stamp}`;
    const stuEmail = `e2e-cand-${stamp}@oh.dev`;
    const stuName = `Meera Candidate ${stamp}`;

    // 1. Acme recruiter creates an isolated opportunity
    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);

    await page.getByRole('button', { name: 'Post opportunity' }).click();
    const createDialog = page.getByRole('dialog', { name: 'Post a new opportunity' });
    await createDialog.getByLabel('Title').fill(roleTitle);
    await createDialog.getByLabel('Minimum CGPA').fill('7.0');
    await createDialog.getByLabel('Maximum backlogs').fill('0');
    await createDialog.getByLabel(/Allowed branches/i).fill('CSE');
    await createDialog.getByRole('button', { name: 'Publish opportunity' }).click();
    await expect(createDialog).toBeHidden();

    // Sign out Acme recruiter so dedicated candidate can register, upload V1, apply, and replace with V2
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByRole('tab', { name: 'Student registration' }).click();
    await page.getByLabel('Name').fill(stuName);
    await page.getByLabel('Branch').fill('CSE');
    await page.getByLabel('CGPA').fill('8.60');
    await page.getByLabel('Backlogs').fill('0');
    await page.getByLabel('Email').fill(stuEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/student$/);

    // Upload V1, apply to isolated role, then replace profile resume with V2
    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await page.getByLabel('Upload resume PDF').setInputFiles({
      name: 'cand-v1.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%RECRUITER_SNAPSHOT_V1\n'),
    });
    await expect(page.getByText('Resume uploaded.')).toBeVisible();

    await page.getByRole('tab', { name: /Opportunities/ }).click();
    await page.getByLabel('Search roles or companies').fill(roleTitle);
    const stuRoleCard = page.locator('article.job-row', { hasText: roleTitle });
    await expect(stuRoleCard).toBeVisible();
    await stuRoleCard.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText(`Applied to ${roleTitle}.`)).toBeVisible();

    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await page.getByLabel('Upload resume PDF').setInputFiles({
      name: 'cand-v2.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%RECRUITER_PROFILE_V2\n'),
    });
    await expect(page.getByText('Resume replaced.')).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    // 2. Acme recruiter reviews applicants for the isolated role
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);

    await page.getByLabel('Search roles').fill(roleTitle);
    const acmeRoleCard = page.locator('article.job-row', { hasText: roleTitle });
    await expect(acmeRoleCard).toBeVisible();
    await acmeRoleCard.getByRole('button', { name: /Applicants/ }).click();

    const row = page.locator('tbody tr', { hasText: stuName });
    await expect(row).toBeVisible();

    // Filter by branch & status + sort by CGPA
    await page.getByLabel('Branch').fill('CSE');
    await page.getByLabel('Status').selectOption('applied');
    await page.getByLabel('Sort by').selectOption('cgpa_desc');
    await expect(row).toBeVisible();

    // Verify recruiter Submitted PDF opens authoritative V1 snapshot (not V2!)
    await page.evaluate(() => {
      (window as any).__recUrls = [];
      window.open = (url?: string | URL) => {
        (window as any).__recUrls.push(String(url));
        return null;
      };
    });
    await row.getByRole('button', { name: 'Submitted PDF' }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__recUrls.length)).toBe(1);
    const snapUrl = await page.evaluate(() => (window as any).__recUrls[0] as string);
    const snapRes = await page.request.get(snapUrl);
    expect(snapRes.status()).toBe(200);
    expect((await snapRes.body()).toString()).toContain('RECRUITER_SNAPSHOT_V1');

    // Progress candidate: applied -> shortlisted -> interview -> selected (with confirmation note)
    await page.getByLabel('Status').selectOption('');
    await row.getByRole('button', { name: 'shortlisted' }).click();
    await expect(page.getByText(`Moved ${stuName} to shortlisted.`)).toBeVisible();

    await row.getByRole('button', { name: 'interview' }).click();
    await expect(page.getByText(`Moved ${stuName} to interview.`)).toBeVisible();

    await row.getByRole('button', { name: 'selected' }).click();
    const selDialog = page.getByRole('dialog', { name: 'Confirm candidate selection' });
    await expect(selDialog).toBeVisible();
    await selDialog.getByLabel(/Decision note/i).fill('Passed final systems interview');
    await selDialog.getByRole('button', { name: 'Confirm selection' }).click();
    await expect(page.getByText(`Moved ${stuName} to selected.`)).toBeVisible();

    // Terminal state hides next-stage buttons; History modal shows recorded decision note
    await expect(row.getByRole('button', { name: 'rejected' })).toHaveCount(0);
    await row.getByRole('button', { name: 'History' }).click();
    const historyDialog = page.getByRole('dialog', { name: 'Application status history' });
    await expect(historyDialog).toBeVisible();
    await expect(historyDialog.getByText('Passed final systems interview')).toBeVisible();
    await page.keyboard.press('Escape');

    // 3. Cross-company isolation check: Northstar recruiter cannot access Acme's applicants, history, or snapshot PDF
    const acmeLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'recruiter@oh.dev', password: 'Password@123' },
    });
    const acmeToken = (await acmeLogin.json()).accessToken as string;
    const jobsResp = await request.get(`${API_URL}/jobs?search=${encodeURIComponent(roleTitle)}`, {
      headers: { Authorization: `Bearer ${acmeToken}` },
    });
    const acmeJobId = (await jobsResp.json()).data[0].id as string;
    const appsResp = await request.get(`${API_URL}/jobs/${acmeJobId}/applications`, {
      headers: { Authorization: `Bearer ${acmeToken}` },
    });
    const acmeApp = (await appsResp.json()).data[0];

    const northstarLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'recruiter@northstar.dev', password: 'Password@123' },
    });
    expect(northstarLogin.status()).toBe(200);
    const northstarToken = (await northstarLogin.json()).accessToken as string;

    const crossApplicants = await request.get(`${API_URL}/jobs/${acmeJobId}/applications`, {
      headers: { Authorization: `Bearer ${northstarToken}` },
    });
    expect(crossApplicants.status()).toBe(403);

    const crossHistory = await request.get(`${API_URL}/applications/${acmeApp.id}/history`, {
      headers: { Authorization: `Bearer ${northstarToken}` },
    });
    expect(crossHistory.status()).toBe(403);

    const crossResume = await request.get(
      `${API_URL}/uploads/resume/${acmeApp.studentId}/url?applicationId=${acmeApp.id}`,
      { headers: { Authorization: `Bearer ${northstarToken}` } }
    );
    expect(crossResume.status()).toBe(403);
  });

  test('3. Responsive desktop and mobile layouts on Recruiter Workspace without horizontal overflow', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);

    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.getByRole('tab', { name: /Applicants/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.getByRole('tab', { name: /Funnel Overview/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  });
});
