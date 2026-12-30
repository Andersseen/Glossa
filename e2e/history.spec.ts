import { expect, test, type Page } from '@playwright/test';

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

test('a mistake is found in the history and restored without leaving the page', async ({
  page,
}) => {
  await signInAsAdmin(page);
  const slug = `history-${Date.now()}`;
  const created = await page.request.post('/api/projects', {
    headers: sameOriginHeaders(),
    data: {
      name: 'History Project',
      slug,
      sourceLocale: 'en',
      locales: ['en'],
    },
  });
  expect(created.status()).toBe(201);
  await putCatalog(page, slug, 'en', { nav: { home: 'Home', docs: 'Docs' } });

  await page.goto(`/projects/${slug}?tab=translations`);
  await waitForAngular(page);
  const english = page.getByLabel('English en Source');
  await expect(english).toHaveValue('Home');
  await english.fill('Hmoe');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'History' }).click();
  const changes = page.locator('app-catalog-history ol > li');
  await expect(changes).toHaveCount(2);
  await expect(changes.first()).toContainText('Admin');
  await expect(changes.first()).toContainText('nav.home');
  await expect(changes.first()).toContainText('Hmoe');
  await expect(changes.first()).not.toContainText('nav.docs');
  await expect(changes.last()).toContainText('Catalog created');
  await expect(changes.last().getByRole('button')).toHaveCount(0);

  await changes
    .first()
    .getByRole('button', { name: 'Restore previous texts' })
    .click();

  await expect(page.getByRole('status')).toHaveText(
    'Previous texts restored in English.',
  );
  await expect(changes).toHaveCount(3);
  await page.getByRole('button', { name: 'Workspace' }).click();
  await expect(english).toHaveValue('Home');
});

test('a large change shows a few texts and the rest on request', async ({
  page,
}) => {
  await signInAsAdmin(page);
  const slug = `history-large-${Date.now()}`;
  const created = await page.request.post('/api/projects', {
    headers: sameOriginHeaders(),
    data: { name: 'Large', slug, sourceLocale: 'en', locales: ['en'] },
  });
  expect(created.status()).toBe(201);
  await putCatalog(
    page,
    slug,
    'en',
    Object.fromEntries(
      Array.from({ length: 12 }, (_, n) => [`key${n}`, `Text ${n}`]),
    ),
  );

  await page.goto(`/projects/${slug}?tab=translations`);
  await waitForAngular(page);
  await page.getByRole('button', { name: 'History' }).click();
  const texts = page.locator('app-catalog-history ol > li ul > li');
  await expect(texts).toHaveCount(5);

  await page.getByRole('button', { name: 'Show all 12 texts' }).click();
  await expect(texts).toHaveCount(12);
  await expect(texts.last()).toContainText('Text 11');

  await page.getByRole('button', { name: 'Show fewer texts' }).click();
  await expect(texts).toHaveCount(5);
});

async function putCatalog(
  page: Page,
  slug: string,
  locale: string,
  content: unknown,
): Promise<void> {
  const url = `/api/projects/${slug}/catalogs/${locale}`;
  const stored = await page.request.get(url);
  const expectedRevision = stored.ok()
    ? (await stored.json()).catalog.revision
    : undefined;
  const response = await page.request.put(url, {
    headers: sameOriginHeaders(),
    data: { content, expectedRevision },
  });
  expect(response.ok()).toBe(true);
}

async function waitForAngular(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      (window as unknown as { __ngHydrated?: boolean }).__ngHydrated === true,
  );
}

async function signInAsAdmin(page: Page): Promise<void> {
  await page.request.post('/api/auth/bootstrap', {
    headers: { 'x-glossa-bootstrap-key': 'playwright-bootstrap' },
    data: {
      email: 'admin@example.com',
      password: 'correct-password',
      name: 'Admin',
    },
  });
  const signedIn = await page.request.post('/api/auth/signin', {
    headers: sameOriginHeaders(),
    data: { email: 'admin@example.com', password: 'correct-password' },
  });
  expect(signedIn.ok()).toBe(true);
}

function sameOriginHeaders(): Record<string, string> {
  return { origin: 'http://127.0.0.1:5173' };
}
