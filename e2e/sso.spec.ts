import { expect, test, type Page } from '@playwright/test';

// See e2e/glossa.spec.ts for why this hydration wait exists.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __ngHydrated?: boolean }).__ngHydrated = false;
    const originalLog = console.log.bind(console);
    console.log = (...args: unknown[]) => {
      if (
        typeof args[0] === 'string' &&
        args[0].startsWith('Angular hydrated')
      ) {
        (window as unknown as { __ngHydrated?: boolean }).__ngHydrated = true;
      }
      originalLog(...args);
    };
  });
});

test('SSO happy path: a fresh DevAuth login links the account and signs in', async ({
  page,
}) => {
  await bootstrapAdmin(page, 'admin@example.com');

  await page.goto('/projects');
  await waitForAngular(page);
  await expect(page).toHaveURL(/\/signin\?redirect=%2Fprojects$/);

  await continueWithDevAuth(page);
  await signInAtMockProvider(page, 'admin@example.com');

  await expect(page).toHaveURL(/\/projects$/);
  await waitForAngular(page);
  await expect(
    page.getByRole('heading', { name: 'Projects', exact: true }),
  ).toBeVisible();

  await page.reload();
  await waitForAngular(page);
  await expect(page).toHaveURL(/\/projects$/);

  const projectsResponse = await page.request.get('/api/projects');
  expect(projectsResponse.ok()).toBe(true);
});

test('an existing DevAuth provider session skips the credential form', async ({
  page,
}) => {
  await bootstrapAdmin(page, 'admin@example.com');

  await page.goto('/signin');
  await waitForAngular(page);
  await continueWithDevAuth(page);
  await signInAtMockProvider(page, 'admin@example.com');
  await expect(page).toHaveURL(/\/projects$/);
  await waitForAngular(page);

  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/\/signin$/);

  await continueWithDevAuth(page);

  // No mock-provider credential form appears — straight back into Glossa.
  await expect(page).toHaveURL(/\/projects$/);
});

test('logout revokes the local session; the provider session still allows immediate re-entry', async ({
  page,
}) => {
  await bootstrapAdmin(page, 'admin@example.com');

  await page.goto('/signin');
  await waitForAngular(page);
  await continueWithDevAuth(page);
  await signInAtMockProvider(page, 'admin@example.com');
  await expect(page).toHaveURL(/\/projects$/);
  await waitForAngular(page);

  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/\/signin$/);

  await page.goto('/projects');
  await waitForAngular(page);
  await expect(page).toHaveURL(/\/signin/);

  await continueWithDevAuth(page);
  await expect(page).toHaveURL(/\/projects$/);
});

// Who may hold an identity at all is the provider's decision (DevAuth gates every account-creation
// path on its signup allowlist), so an identity Glossa has never seen before is provisioned rather
// than refused — no bootstrap step, no password.
test('a DevAuth identity Glossa has never seen is provisioned and signed in', async ({
  page,
}) => {
  await page.goto('/signin');
  await waitForAngular(page);
  await continueWithDevAuth(page);
  await signInAtMockProvider(page, `new-identity-${Date.now()}@example.com`);

  await expect(page).toHaveURL(/\/projects$/);
  await waitForAngular(page);

  const meResponse = await page.request.get('/api/auth/me');
  expect(meResponse.ok()).toBe(true);
});

test('an editor whose email DevAuth has not verified links it with the Glossa password', async ({
  page,
}) => {
  const email = `unverified-${Date.now()}@example.com`;
  await bootstrapAdmin(page, 'admin@example.com');
  await seedEditor(page, email);

  await page.goto('/signin');
  await waitForAngular(page);
  await continueWithDevAuth(page);
  await signInAtMockProvider(page, email);

  await expect(page).toHaveURL(/\/signin\?error=email_not_verified$/);
  await expect(page.getByText('DevAuth has not verified it')).toBeVisible();
  await waitForAngular(page);

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/projects$/);

  await page.getByRole('button', { name: 'Link DevAuth' }).click();
  await expect(page.getByText('DevAuth is linked.')).toBeVisible();
  await waitForAngular(page);
  await expect(page.getByRole('button', { name: 'Link DevAuth' })).toHaveCount(
    0,
  );

  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/\/signin$/);
  await continueWithDevAuth(page);
  await expect(page).toHaveURL(/\/projects$/);
  const me = await page.request.get('/api/auth/me');
  expect((await me.json()).data).toMatchObject({ email, role: 'editor' });
});

test('five wrong passwords make the account wait and say for how long', async ({
  page,
}) => {
  const email = `locked-${Date.now()}@example.com`;
  await bootstrapAdmin(page, 'admin@example.com');
  await seedEditor(page, email);
  for (let n = 0; n < 5; n += 1) {
    const refused = await page.request.post('/api/auth/signin', {
      data: { email, password: 'wrong-password' },
    });
    expect(refused.status()).toBe(401);
  }

  await page.goto('/signin');
  await waitForAngular(page);
  await page.getByText('Use local credentials').click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-password');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByText('Wait 15 minutes')).toBeVisible();
});

async function waitForAngular(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      (window as unknown as { __ngHydrated?: boolean }).__ngHydrated === true,
  );
}

async function bootstrapAdmin(page: Page, email: string): Promise<void> {
  await page.request.post('/api/auth/bootstrap', {
    headers: { 'x-glossa-bootstrap-key': 'playwright-bootstrap' },
    data: { email, password: 'correct-password', name: 'Admin' },
  });
}

async function continueWithDevAuth(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Continue with DevAuth' }).click();
}

async function signInAtMockProvider(page: Page, email: string): Promise<void> {
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function seedEditor(page: Page, email: string): Promise<void> {
  const seeded = await page.request.post('/api/auth/test-seed', {
    headers: { 'x-glossa-bootstrap-key': 'playwright-bootstrap' },
    data: { email, password: 'correct-password', role: 'editor' },
  });
  expect(seeded.ok()).toBe(true);
}
