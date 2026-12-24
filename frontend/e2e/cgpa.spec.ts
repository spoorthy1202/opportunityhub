import { expect, test } from '@playwright/test';

test.describe('CGPA Change Approval Workflow (End-to-End)', () => {
  test('student requests CGPA update, eligibility stays locked while pending, admin rejects then approves, eligibility unlocks & recruiter sees verified CGPA only', async ({
    page,
  }) => {
    const uniqueEmail = `cgpa-e2e-${Date.now()}@s.dev`;

    // 1. Register an isolated CSE student with CGPA 7.40 (just below 7.50 cutoff for Software Engineer)
    await page.goto('/login?mode=register');
    await page.getByLabel('Name').fill('Nikhil Verma');
    await page.getByLabel('Branch').fill('CSE');
    await page.getByLabel('CGPA').fill('7.40');
    await page.getByLabel('Backlogs').fill('0');
    await page.getByLabel('Email').fill(uniqueEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/student$/);

    // Upload resume so CGPA is the ONLY eligibility barrier for Software Engineer (min 7.50)
    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await page.getByLabel('Upload resume PDF').setInputFiles({
      name: 'nikhil-resume.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%NIKHIL_RESUME\n'),
    });
    await expect(page.getByText('Resume uploaded.')).toBeVisible();

    // Confirm Software Engineer is currently Ineligible
    await page.getByRole('tab', { name: /Opportunities/ }).click();
    const sweCard = page.locator('article.job-row', { hasText: 'Software Engineer' });
    await expect(sweCard.getByText('Ineligible')).toBeVisible();
    await expect(sweCard.getByRole('button', { name: 'Apply' })).toBeDisabled();

    // 2. Submit CGPA change request (7.40 -> 8.15) with optional supporting PDF
    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await expect(page.getByTestId('verified-cgpa-value')).toHaveText('7.40');
    await page.getByRole('button', { name: 'Request CGPA Change' }).click();

    const modal = page.getByRole('dialog', { name: 'Request CGPA Change' });
    await modal.getByLabel('Requested New CGPA').fill('7.40');
    await modal.getByLabel('Reason for change').fill('Testing same value rejection');
    await modal.getByRole('button', { name: 'Submit request' }).click();
    await expect(modal.getByText(/must differ from your current verified CGPA/i)).toBeVisible();

    await modal.getByLabel('Requested New CGPA').fill('8.15');
    await modal.getByLabel('Reason for change').fill('Semester 6 marks sheet published');
    await modal.getByLabel('Supporting academic document PDF').setInputFiles({
      name: 'sem6-grades.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%NIKHIL_SEM6_DOC\n'),
    });
    await modal.getByRole('button', { name: 'Submit request' }).click();

    await expect(page.getByText('CGPA change request submitted for administrator review.')).toBeVisible();
    await expect(page.getByRole('status', { name: 'Pending CGPA change request' })).toContainText(
      'CGPA change in progress'
    );
    await expect(page.getByTestId('verified-cgpa-value')).toHaveText('7.40');
    await expect(page.getByRole('button', { name: 'Request CGPA Change' })).toBeDisabled();

    // While pending, Software Engineer MUST still be Ineligible
    await page.getByRole('tab', { name: /Opportunities/ }).click();
    await expect(sweCard.getByText('Ineligible')).toBeVisible();
    await expect(sweCard.getByRole('button', { name: 'Apply' })).toBeDisabled();

    // 3. Withdraw pending request and resubmit 8.20
    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await page.getByRole('button', { name: 'Withdraw request' }).click();
    await page.getByRole('dialog', { name: 'Withdraw CGPA change request' })
      .getByRole('button', { name: 'Confirm withdrawal' })
      .click();
    await expect(page.getByText('CGPA change request withdrawn.')).toBeVisible();

    await page.getByRole('button', { name: 'Request CGPA Change' }).click();
    const modal2 = page.getByRole('dialog', { name: 'Request CGPA Change' });
    await modal2.getByLabel('Requested New CGPA').fill('8.20');
    await modal2.getByLabel('Reason for change').fill('Revaluation grade updated');
    await modal2.getByRole('button', { name: 'Submit request' }).click();
    await expect(page.getByText('CGPA change request submitted for administrator review.')).toBeVisible();

    // 4. Admin logs in, rejects first (mandatory reason), verifying verified CGPA unchanged
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Email').fill('admin@oh.dev');
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.getByRole('tab', { name: /CGPA Requests/ }).click();
    await page.getByLabel('Search student').fill('Nikhil Verma');
    const reqRow = page.locator('tbody tr', { hasText: 'Nikhil Verma' }).first();
    await expect(reqRow).toBeVisible();
    await reqRow.getByRole('button', { name: 'Reject' }).click();

    const rejectModal = page.getByRole('dialog', { name: 'Reject CGPA change request' });
    await rejectModal.getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(rejectModal.getByText(/at least 3 characters/i)).toBeVisible();

    await rejectModal.getByRole('textbox').fill('Attach official semester grade card PDF');
    await rejectModal.getByRole('button', { name: 'Confirm rejection' }).click();
    await expect(page.getByText(/Rejected CGPA change request for Nikhil Verma/i)).toBeVisible();

    // 5. Student sees rejection reason, verified CGPA still 7.40, submits new request with PDF -> Admin approves
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByLabel('Email').fill(uniqueEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/student$/);

    await page.getByRole('tab', { name: /Profile & Resume/ }).click();
    await expect(page.getByTestId('verified-cgpa-value')).toHaveText('7.40');
    await expect(page.getByText('Attach official semester grade card PDF')).toBeVisible();

    await page.getByRole('button', { name: 'Request CGPA Change' }).click();
    const modal3 = page.getByRole('dialog', { name: 'Request CGPA Change' });
    await modal3.getByLabel('Requested New CGPA').fill('8.25');
    await modal3.getByLabel('Reason for change').fill('Attached official grade sheet');
    await modal3.getByLabel('Supporting academic document PDF').setInputFiles({
      name: 'official-grade-sheet.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%OFFICIAL_GRADE_SHEET_NIKHIL\n'),
    });
    await modal3.getByRole('button', { name: 'Submit request' }).click();
    await expect(page.getByText('CGPA change request submitted for administrator review.')).toBeVisible();

    // Admin inspects PDF and approves
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByLabel('Email').fill('admin@oh.dev');
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.getByRole('tab', { name: /CGPA Requests/ }).click();
    await page.getByLabel('Search student').fill('Nikhil Verma');
    await page.getByLabel('Status').selectOption('pending');
    const pendingRow = page.locator('tbody tr', { hasText: 'Nikhil Verma' }).first();
    await expect(pendingRow).toBeVisible();

    // Inspect supporting PDF opens valid signed PDF URL
    await page.evaluate(() => {
      (window as any).__openedUrls = [];
      window.open = (url?: string | URL) => {
        (window as any).__openedUrls.push(String(url));
        return null;
      };
    });
    await pendingRow.getByRole('button', { name: 'Inspect PDF' }).click();
    await expect.poll(async () => page.evaluate(() => (window as any).__openedUrls.length)).toBe(1);
    const docUrl = await page.evaluate(() => (window as any).__openedUrls[0] as string);
    const docRes = await page.request.get(docUrl);
    expect(docRes.status()).toBe(200);
    expect((await docRes.body()).toString()).toContain('OFFICIAL_GRADE_SHEET_NIKHIL');

    await pendingRow.getByRole('button', { name: 'Approve' }).click();
    const approveModal = page.getByRole('dialog', { name: 'Approve CGPA change request' });
    await approveModal.getByRole('textbox').fill('Verified with registrar transcript');
    await approveModal.getByRole('button', { name: 'Confirm approval' }).click();
    await expect(page.getByText(/Approved CGPA change for Nikhil Verma/i)).toBeVisible();

    // 6. Student logs back in -> Verified CGPA is now 8.25 -> Software Engineer is ELIGIBLE and Apply works!
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByLabel('Email').fill(uniqueEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/student$/);

    await expect(page.locator('.metrics-strip').getByText('8.25')).toBeVisible();
    await expect(sweCard.getByText('Eligible')).toBeVisible();
    await sweCard.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('Applied to Software Engineer.')).toBeVisible();

    // 7. Recruiter sees verified CGPA 8.25 ONLY and zero CGPA request internals
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);

    await page.getByRole('tab', { name: /Applicants/ }).click();
    const oppSelect = page.getByLabel('Select opportunity');
    const sweValue = await oppSelect
      .locator('option', { hasText: 'Software Engineer' })
      .first()
      .getAttribute('value');
    expect(sweValue).toBeTruthy();
    await oppSelect.selectOption(sweValue!);
    await page.getByLabel('Search candidate').fill('Nikhil Verma');
    const candRow = page.locator('tbody tr', { hasText: 'Nikhil Verma' }).first();
    await expect(candRow).toBeVisible();
    await expect(candRow).toContainText('8.25');
    await expect(candRow).not.toContainText('CGPA change');
    await expect(candRow).not.toContainText('Verified with registrar');
  });
});
