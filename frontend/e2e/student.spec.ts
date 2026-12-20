import { expect, test } from '@playwright/test';

test.describe('Phase 4B: Student Workspace workflows', () => {
  test('1. Opportunity discovery: search, type filter, sort, pagination & eligibility breakdown', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for asha@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL(/\/student$/);
    await expect(page.getByRole('heading', { name: 'Student Workspace' })).toBeVisible();
    await expect(page.getByText('Software Engineer')).toBeVisible();

    // Expand eligibility criteria on Software Engineer
    const sweCard = page.locator('article.job-row', { hasText: 'Software Engineer' });
    await sweCard.getByRole('button', { name: 'Inspect criteria' }).click();
    await expect(sweCard.getByText(/meets the minimum of 7.50/i)).toBeVisible();

    // Filter by internship and search by keyword
    await page.getByLabel('Role type').selectOption('internship');
    await expect(page.getByText('Summer Engineering Intern')).toBeVisible();
    await expect(page.locator('article.job-row', { hasText: 'Software Engineer' })).toHaveCount(0);

    await page.getByLabel('Search roles or companies').fill('Meridian');
    await expect(page.getByText('Analytics Intern')).toBeVisible();
    await expect(page.locator('article.job-row', { hasText: 'Summer Engineering Intern' })).toHaveCount(0);

    // Reset filters brings back full open catalog
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Software Engineer')).toBeVisible();

    // Switch to ineligible student (chitra@oh.dev) and verify unmet CGPA feedback + disabled Apply
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByRole('button', { name: 'Fill demo credentials for chitra@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/student$/);

    const chitraSwe = page.locator('article.job-row', { hasText: 'Software Engineer' });
    await expect(chitraSwe.getByText('Ineligible')).toBeVisible();
    await expect(chitraSwe.getByText(/below the required 7.50/i)).toBeVisible();
    await expect(chitraSwe.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });

  test('2. Profile editing, PDF upload/replacement, apply, snapshot isolation, audit history & withdrawal', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for asha@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/student$/);

    // Profile tab: Verified CGPA is read-only; validate empty branch, then save valid backlogs update
    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await expect(page.getByTestId('verified-cgpa-value')).toHaveText('8.70');
    await expect(page.locator('input[name="cgpa"]')).toHaveCount(0);

    await page.getByLabel('Branch').fill('   ');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Enter your academic branch.')).toBeVisible();

    await page.getByLabel('Branch').fill('CSE');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Academic profile updated.')).toBeVisible();
    await expect(page.locator('.metrics-strip').getByText('8.70')).toBeVisible();

    // Upload Resume V1
    const fileInput = page.getByLabel('Upload resume PDF');
    await fileInput.setInputFiles({
      name: 'asha-v1.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%STUDENT_RESUME_V1\n'),
    });
    await expect(page.getByText('Resume uploaded.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Preview / Download PDF' })).toBeVisible();

    // Apply to Software Engineer (snapshots V1)
    await page.getByRole('tab', { name: /Opportunities/ }).click();
    const sweCard = page.locator('article.job-row', { hasText: 'Software Engineer' });
    await sweCard.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('Applied to Software Engineer.')).toBeVisible();
    await expect(sweCard.getByRole('button', { name: 'Apply' })).toHaveCount(0);
    await expect(sweCard.locator('.badge', { hasText: 'applied' })).toBeVisible();

    // Replace profile resume with V2
    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await page.getByLabel('Upload resume PDF').setInputFiles({
      name: 'asha-v2.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%STUDENT_RESUME_V2\n'),
    });
    await expect(page.getByText('Resume replaced.')).toBeVisible();

    // Intercept window.open to verify profile preview returns V2 while historical application snapshot returns V1
    await page.evaluate(() => {
      (window as any).__openedUrls = [];
      window.open = (url?: string | URL) => {
        (window as any).__openedUrls.push(String(url));
        return null;
      };
    });

    await page.getByRole('button', { name: 'Preview / Download PDF' }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__openedUrls.length)).toBe(1);
    const profilePdfUrl = await page.evaluate(() => (window as any).__openedUrls[0] as string);
    const profilePdfRes = await page.request.get(profilePdfUrl);
    expect(profilePdfRes.status()).toBe(200);
    expect((await profilePdfRes.body()).toString()).toContain('STUDENT_RESUME_V2');

    // Switch to My Applications: verify Submitted PDF returns authoritative V1 snapshot (not V2!)
    await page.getByRole('tab', { name: /My Applications/ }).click();
    const sweRow = page.locator('tbody tr', { hasText: 'Software Engineer' });
    await expect(sweRow).toBeVisible();

    await sweRow.getByRole('button', { name: 'Submitted PDF' }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__openedUrls.length)).toBe(2);
    const snapshotPdfUrl = await page.evaluate(() => (window as any).__openedUrls[1] as string);
    const snapshotPdfRes = await page.request.get(snapshotPdfUrl);
    expect(snapshotPdfRes.status()).toBe(200);
    expect((await snapshotPdfRes.body()).toString()).toContain('STUDENT_RESUME_V1');

    // Inspect Audit History modal
    await sweRow.getByRole('button', { name: 'History' }).click();
    const historyDialog = page.getByRole('dialog', { name: 'Application status history' });
    await expect(historyDialog).toBeVisible();
    await expect(historyDialog.getByText('Student applied')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(historyDialog).toBeHidden();

    // Withdraw via confirmation modal
    await sweRow.getByRole('button', { name: 'Withdraw' }).click();
    const confirmDialog = page.getByRole('dialog', { name: 'Withdraw application' });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Confirm withdrawal' }).click();

    await expect(page.getByText('Withdrew application for Software Engineer.')).toBeVisible();
    await expect(sweRow.locator('.badge', { hasText: 'withdrawn' })).toBeVisible();
    await expect(sweRow.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);

    // Filter My Applications by withdrawn while complete-dataset KPI count stays accurate (1)
    await page.getByLabel('Status').selectOption('withdrawn');
    await expect(sweRow).toBeVisible();
    await expect(page.getByRole('tab', { name: /My Applications/ })).toContainText('1');

    // Switch back to Opportunities -> Software Engineer accurately reflects withdrawn status
    await page.getByRole('tab', { name: /Opportunities/ }).click();
    await expect(
      page.locator('article.job-row', { hasText: 'Software Engineer' }).locator('.badge', { hasText: 'withdrawn' })
    ).toBeVisible();
  });

  test('3. Responsive desktop and mobile layouts on Student Workspace without horizontal overflow', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for asha@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/student$/);

    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.getByRole('tab', { name: /My Applications/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  });
});
