import { expect, test } from '@playwright/test';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100';

test.describe('Phase 4E: Multi-profile drives, schedules, JD PDFs, preferences & safe editing', () => {
  test('1. Multi-profile ranked drive creation with JD PDF & rounds, student ranked apply, recruiter/admin review & snapshot preservation', async ({
    page,
    request,
  }) => {
    const stamp = Date.now();
    const driveTitle = `E2E Multi Drive ${stamp}`;
    const stuEmail = `e2e-4e-stu-${stamp}@oh.dev`;
    const stuName = `Rohan Drive ${stamp}`;

    // 1. Recruiter signs in and creates a 2-profile ranked drive with JD PDF + 2 rounds (1 scheduled, 1 TBA)
    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);

    await page.getByRole('button', { name: 'Post opportunity' }).click();
    const dialog = page.getByRole('dialog', { name: 'Post a new opportunity' });
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Title').fill(driveTitle);
    await dialog.getByLabel('Drive description').fill('Annual engineering campus drive with two tracks.');

    // Attach JD PDF
    await dialog.getByLabel(/Optional JD PDF/i).setInputFiles({
      name: 'campus-jd.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%E2E_JD_CONTENT_V1\n'),
    });
    await expect(dialog.getByText(/Attached: campus-jd\.pdf/i)).toBeVisible();

    // Configure 2 profiles with distinct CTCs + ranked_two preferences
    await dialog.getByLabel('Profile designation').first().fill('Platform Backend');
    await dialog.getByLabel(/CTC \/ Compensation/i).first().fill('15 - 18 LPA');

    await dialog.getByRole('button', { name: 'Add profile' }).click();
    await dialog.getByLabel('Profile designation').nth(1).fill('Product Frontend');
    await dialog.getByLabel(/CTC \/ Compensation/i).nth(1).fill('13 LPA');

    await dialog.getByLabel('Role preference format').selectOption('ranked_two');

    // Add 2 rounds (1 scheduled, 1 TBA) and test reordering
    await dialog.getByRole('button', { name: 'Add selection round' }).click();
    await dialog.getByLabel('Round name').first().fill('HR Interview');
    await dialog.getByLabel('Venue, mode, or instructions (optional)').first().fill('Final offer call');

    await dialog.getByRole('button', { name: 'Add selection round' }).click();
    await dialog.getByLabel('Round name').nth(1).fill('Online Coding Test');
    await dialog.getByLabel('Schedule not yet announced').nth(1).uncheck();
    await dialog.getByLabel(/Scheduled date & time/i).nth(1).fill('2029-09-10T10:00');
    // Move Online Coding Test up to Round 1
    await dialog.getByRole('button', { name: 'Up' }).last().click();

    await dialog.getByLabel('Minimum CGPA').fill('7.0');
    await dialog.getByLabel('Maximum backlogs').fill('0');
    await dialog.getByLabel(/Allowed branches/i).fill('CSE');

    await dialog.getByRole('button', { name: 'Publish opportunity' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(`Published opportunity: ${driveTitle}.`)).toBeVisible();

    // Sign out recruiter
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    // 2. Register dedicated student, upload resume, view drive details + JD PDF, test duplicate block, submit ranked preferences
    await page.getByRole('tab', { name: 'Student registration' }).click();
    await page.getByLabel('Name').fill(stuName);
    await page.getByLabel('Branch').fill('CSE');
    await page.getByLabel('CGPA').fill('8.70');
    await page.getByLabel('Backlogs').fill('0');
    await page.getByLabel('Email').fill(stuEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/student$/);

    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await page.getByLabel('Upload resume PDF').setInputFiles({
      name: 'rohan-resume.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%ROHAN_RESUME\n'),
    });
    await expect(page.getByText('Resume uploaded.')).toBeVisible();

    await page.getByRole('tab', { name: /Opportunities/ }).click();
    await page.getByLabel('Search roles or companies').fill(driveTitle);
    const stuCard = page.locator('article.job-row', { hasText: driveTitle });
    await expect(stuCard).toBeVisible();

    // Inspect drive details, round ordering, and JD PDF download
    await stuCard.getByRole('button', { name: 'View details' }).click();
    const detailsDialog = page.getByRole('dialog', { name: new RegExp(driveTitle) });
    await expect(detailsDialog).toBeVisible();
    await expect(detailsDialog.getByText('15 - 18 LPA')).toBeVisible();
    await expect(detailsDialog.getByText('Round 1: Online Coding Test')).toBeVisible();
    await expect(detailsDialog.getByText('Round 2: HR Interview')).toBeVisible();
    await expect(detailsDialog.getByText('Schedule not yet announced')).toBeVisible();

    await page.evaluate(() => {
      (window as any).__jdUrls = [];
      window.open = (url?: string | URL) => {
        (window as any).__jdUrls.push(String(url));
        return null;
      };
    });
    await detailsDialog.getByRole('button', { name: 'Open JD PDF' }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__jdUrls.length)).toBe(1);
    const jdUrl = await page.evaluate(() => (window as any).__jdUrls[0] as string);
    const jdRes = await page.request.get(jdUrl);
    expect(jdRes.status()).toBe(200);
    expect((await jdRes.body()).toString()).toContain('E2E_JD_CONTENT_V1');

    await page.keyboard.press('Escape');

    // Click Apply -> opens ranked preferences modal, block duplicate, submit valid ranked prefs
    await stuCard.getByRole('button', { name: 'Apply' }).click();
    const prefDialog = page.getByRole('dialog', { name: new RegExp(`Select role preferences — ${driveTitle}`) });
    await expect(prefDialog).toBeVisible();

    const firstVal = await prefDialog.getByLabel('First preference').inputValue();
    await prefDialog.getByLabel('Second preference').selectOption(firstVal);
    await prefDialog.getByRole('button', { name: 'Submit application' }).click();
    await expect(prefDialog.getByRole('alert')).toContainText(/must be different/i);

    const secondOptionVal = await prefDialog
      .getByLabel('Second preference')
      .locator('option', { hasText: 'Product Frontend' })
      .getAttribute('value');
    await prefDialog.getByLabel('Second preference').selectOption(secondOptionVal!);
    await prefDialog.getByRole('button', { name: 'Submit application' }).click();

    await expect(prefDialog).toBeHidden();
    await expect(page.getByText(`Applied to ${driveTitle}.`)).toBeVisible();

    // Check My Applications shows submitted preferences
    await page.getByRole('tab', { name: /My Applications/ }).click();
    const myRow = page.locator('tbody tr', { hasText: driveTitle });
    await expect(myRow).toContainText('1st: Platform Backend');
    await expect(myRow).toContainText('2nd: Product Frontend');

    await page.getByRole('button', { name: 'Sign out' }).click();

    // 3. Recruiter edits drive after applications exist (renames profile #1) -> historical snapshot stays 'Platform Backend'!
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);

    await page.getByLabel('Search roles').fill(driveTitle);
    const recCard = page.locator('article.job-row', { hasText: driveTitle });
    await expect(recCard).toBeVisible();

    await recCard.getByRole('button', { name: 'Edit' }).click();
    const editDialog = page.getByRole('dialog', { name: new RegExp(`Edit opportunity — ${driveTitle}`) });
    await expect(editDialog.getByLabel('Role preference format')).toBeDisabled();
    await expect(editDialog.getByLabel('Application deadline')).toBeDisabled();
    await editDialog.getByLabel('Profile designation').first().fill('Core Platform Backend');
    await editDialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(editDialog).toBeHidden();

    // Review applicants: preference snapshot MUST still show 'Platform Backend' (not renamed)
    await recCard.getByRole('button', { name: /Applicants/ }).click();
    const applicantRow = page.locator('tbody tr', { hasText: stuName });
    await expect(applicantRow).toBeVisible();
    await expect(applicantRow).toContainText('Platform Backend');
    await expect(applicantRow).toContainText('Product Frontend');

    // Cross-company isolation: Northstar recruiter gets 403 on Acme's JD PDF and PATCH /jobs/:id
    const recLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'recruiter@oh.dev', password: 'Password@123' },
    });
    const acmeToken = (await recLogin.json()).accessToken as string;
    const foundJob = (
      await (
        await request.get(`${API_URL}/jobs?search=${encodeURIComponent(driveTitle)}`, {
          headers: { Authorization: `Bearer ${acmeToken}` },
        })
      ).json()
    ).data[0];

    const northstarLogin = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'recruiter@northstar.dev', password: 'Password@123' },
    });
    const northstarToken = (await northstarLogin.json()).accessToken as string;

    expect(
      (
        await request.get(`${API_URL}/uploads/jd/${foundJob.id}/url`, {
          headers: { Authorization: `Bearer ${northstarToken}` },
        })
      ).status()
    ).toBe(403);
    expect(
      (
        await request.patch(`${API_URL}/jobs/${foundJob.id}`, {
          headers: { Authorization: `Bearer ${northstarToken}` },
          data: { description: 'Unauthorized edit' },
        })
      ).status()
    ).toBe(403);
  });

  test('2. Seeded Campus Engineering Drive & admin apply-on-behalf with preferences + mobile zero-overflow', async ({
    page,
  }) => {
    const stamp = Date.now();
    const stuEmail = `e2e-4e-adm-${stamp}@oh.dev`;
    const stuName = `Divya Pref ${stamp}`;

    // Register a student with low CGPA so admin override is exercised on the seeded multi-profile drive
    await page.goto('/login?mode=register');
    await page.getByLabel('Name').fill(stuName);
    await page.getByLabel('Branch').fill('MECH');
    await page.getByLabel('CGPA').fill('6.50');
    await page.getByLabel('Backlogs').fill('1');
    await page.getByLabel('Email').fill(stuEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/student$/);
    await page.getByRole('button', { name: 'Sign out' }).click();

    // Sign in as Admin and apply on behalf to seeded 'Campus Engineering Drive' (ranked_two)
    await page.getByLabel('Email').fill('admin@oh.dev');
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.getByRole('button', { name: 'Add student to role' }).click();
    const applyDialog = page.getByRole('dialog', { name: /Add student to opportunity/i });
    await applyDialog.getByLabel('Search opportunities').fill('Campus Engineering Drive');
    const jobSelect = applyDialog.getByLabel('Opportunity', { exact: true });
    await expect(jobSelect).toContainText('Campus Engineering Drive');
    const driveVal = await jobSelect.locator('option', { hasText: 'Campus Engineering Drive' }).getAttribute('value');
    await jobSelect.selectOption(driveVal!);

    // Preference dropdowns appear automatically for the multi-profile drive
    await expect(applyDialog.getByLabel('First role preference')).toBeVisible();
    await expect(applyDialog.getByLabel('Second role preference')).toBeVisible();

    await applyDialog.getByLabel('Search students').fill(stuEmail);
    const stuSelect = applyDialog.getByLabel('Student', { exact: true });
    await expect(stuSelect).toContainText(stuName);
    const stuVal = await stuSelect.locator('option', { hasText: stuName }).getAttribute('value');
    await stuSelect.selectOption(stuVal!);

    await applyDialog.getByLabel(/Audit reason/i).fill('Approved multi-profile placement override');
    await applyDialog.getByRole('button', { name: 'Submit application override' }).click();
    await expect(applyDialog).toBeHidden();

    // Verify submitted preferences appear in Admin Applications tab
    await page.getByRole('tab', { name: /Applications/ }).click();
    await page.getByLabel('Search applications').fill(stuName);
    const row = page.locator('tbody tr', { hasText: stuName });
    await expect(row).toBeVisible();
    await expect(row).toContainText('1st: Backend Systems Engineer');
    await expect(row).toContainText('2nd: Product Frontend Engineer');

    // Mobile zero-overflow check on Student Drive Details view
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  });
});
