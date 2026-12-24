import { expect, test } from '@playwright/test';

test.describe('Phase 4A: Public pages, authentication, RBAC redirects & responsiveness', () => {
  test('1. Public landing page navigates to Terms, Privacy, Sign in, and Student Registration', async ({ page }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', {
        name: /Structured placement coordination for students, recruiters, and placement cells/i,
      })
    ).toBeVisible();

    await page.getByRole('link', { name: 'Terms of Use' }).click();
    await expect(page).toHaveURL(/\/terms$/);
    await expect(page.getByRole('heading', { name: 'Terms of Use' })).toBeVisible();

    await page.getByRole('link', { name: 'Privacy Notice' }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole('heading', { name: 'Privacy Notice' })).toBeVisible();

    await page.goto('/');
    await page.getByRole('link', { name: 'Register as a student' }).click();
    await expect(page).toHaveURL(/\/login\?mode=register$/);
    await expect(page.getByRole('heading', { name: 'Student registration' })).toBeVisible();
  });

  test('2. Unauthenticated visitors to protected routes redirect to /login', async ({ page }) => {
    for (const protectedPath of ['/student', '/recruiter', '/admin']) {
      await page.goto(protectedPath);
      await expect(page).toHaveURL(/\/login$/);
    }
  });

  test('3. Student demo sign-in, session persistence across reload, cross-role redirect, and logout invalidation', async ({
    page,
  }) => {
    await page.goto('/login');

    // Public student & recruiter demo accounts are visible; admin credentials are never publicly quick-filled
    for (const email of ['asha@oh.dev', 'ben@oh.dev', 'chitra@oh.dev', 'recruiter@oh.dev']) {
      await expect(page.getByText(email)).toBeVisible();
    }
    await expect(page.getByRole('button', { name: /admin@oh\.dev/i })).toHaveCount(0);

    await page.getByRole('button', { name: 'Fill demo credentials for asha@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL(/\/student$/);
    await expect(page.getByRole('heading', { name: 'Student Workspace' })).toBeVisible();
    await expect(page.getByText('Software Engineer')).toBeVisible();

    // Session persists across full page reload via httpOnly refresh cookie
    await page.reload();
    await expect(page).toHaveURL(/\/student$/);
    await expect(page.getByRole('heading', { name: 'Student Workspace' })).toBeVisible();

    // Visiting another role's route redirects back to /student
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/student$/);

    // Signing out invalidates the session; reloading protected route returns to /login
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.goto('/student');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('4. Recruiter and Admin role redirects and existing dashboard smoke verification', async ({ page }) => {
    // Recruiter login
    await page.goto('/login');
    await page.getByRole('button', { name: 'Fill demo credentials for recruiter@oh.dev' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/recruiter$/);
    await expect(page.getByRole('heading', { name: 'Recruiter Console' })).toBeVisible();
    await expect(page.getByText('Software Engineer')).toBeVisible();

    // Recruiter visiting /admin is redirected back to /recruiter
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/recruiter$/);

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    // Admin login via private credentials form (no public admin quick-fill)
    await page.getByLabel('Email').fill('admin@oh.dev');
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole('heading', { name: 'Placement Cell Administration' })).toBeVisible();
    await expect(page.getByText('Acme Technologies').first()).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('5. Invalid credentials, registration validation, and new student registration against isolated test DB', async ({
    page,
  }) => {
    await page.goto('/login');

    // Invalid credentials show alert banner
    await page.getByLabel('Email').fill('asha@oh.dev');
    await page.getByLabel('Password').fill('WrongPassword99');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.locator('main [role="alert"]')).toContainText(/Invalid credentials/i);

    // Switch to Student registration and verify client-side validation
    await page.getByRole('tab', { name: 'Student registration' }).click();
    await page.getByLabel('Name').fill('A');
    await page.getByLabel('Branch').fill('');
    await page.getByLabel('CGPA').fill('11');
    await page.getByLabel('Email').fill('bad-email');
    await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText(/at least 2 characters/i)).toBeVisible();
    await expect(page.getByText(/between 0.00 and 10.00/i)).toBeVisible();
    await expect(page.getByText(/at least 8 characters/i)).toBeVisible();

    // Register a new student cleanly
    const uniqueEmail = `e2e-student-${Date.now()}@oh.dev`;
    await page.getByLabel('Name').fill('Riya Kulkarni');
    await page.getByLabel('Branch').fill('CSE');
    await page.getByLabel('CGPA').fill('8.45');
    await page.getByLabel('Backlogs').fill('0');
    await page.getByLabel('Email').fill(uniqueEmail);
    await page.getByLabel('Password').fill('Password@123');
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/student$/);
    await expect(page.getByRole('heading', { name: 'Student Workspace' })).toBeVisible();
    await expect(page.getByText('8.45')).toBeVisible();

    // Reload keeps newly registered student signed in
    await page.reload();
    await expect(page).toHaveURL(/\/student$/);
  });

  test('6. Responsive desktop and mobile viewports render cleanly without horizontal overflow', async ({ page }) => {
    // Desktop check
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(desktopOverflow).toBe(false);

    // Mobile check on landing and login
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const mobileLandingOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(mobileLandingOverflow).toBe(false);
    await expect(page.getByRole('link', { name: 'Sign in to workspace' })).toBeVisible();

    await page.goto('/login');
    const mobileLoginOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(mobileLoginOverflow).toBe(false);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });
});
