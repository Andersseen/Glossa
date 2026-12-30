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

test('the chosen language survives a reload and is already in the server HTML', async ({
  page,
}) => {
  await signInAsAdmin(page);
  await page.goto('/projects');
  await waitForAngular(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await page.locator('#shell-locale').selectOption('uk');
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');

  await page.reload();
  await waitForAngular(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(page.locator('#shell-locale')).toHaveValue('uk');
  await expect(
    page.getByRole('heading', { name: 'Проєкти', exact: true }),
  ).toBeVisible();

  const signIn = await page.request.get('/signin');
  expect(await signIn.text()).toContain('<html lang="uk"');
});

test('without a chosen language, the sign-in page uses the one the browser asks for', async ({
  browser,
}) => {
  const context = await browser.newContext({ locale: 'es-ES' });
  const page = await context.newPage();

  const response = await page.goto('/signin');
  expect(await response?.text()).toContain('<html lang="es"');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Iniciar sesión',
  );
  // Hydrating must not go back to the default language.
  await page.waitForLoadState('load');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');

  // What the person chose always wins over the browser.
  await useLocale(page, 'uk');
  await page.goto('/signin');
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await context.close();
});

test('every page names itself in the browser tab', async ({ page }) => {
  await page.goto('/signin');
  await expect(page).toHaveTitle('Sign in · Glossa');

  const slug = await createProject(page, 'titles');
  await page.goto('/projects');
  await expect(page).toHaveTitle('Projects · Glossa');
  await page.goto('/projects/new');
  await expect(page).toHaveTitle('New project · Glossa');
  await page.goto(`/projects/${slug}`);
  await expect(page).toHaveTitle('Interface Project · Glossa');
  await page.goto(`/projects/${slug}/catalogs/es`);
  await expect(page).toHaveTitle('es · Interface Project · Glossa');
  await page.goto('/nothing/here');
  await expect(page).toHaveTitle('Page not found · Glossa');

  await useLocale(page, 'es');
  await page.goto('/projects');
  await expect(page).toHaveTitle('Proyectos · Glossa');
});

for (const locale of ['en', 'es', 'uk']) {
  test(`no page is wider than a 360 px phone (${locale})`, async ({ page }) => {
    const slug = await createProject(page, `narrow-${locale}`);
    await useLocale(page, locale);
    await page.setViewportSize({ width: 360, height: 740 });

    const paths = [
      '/projects',
      '/projects/new',
      `/projects/${slug}/catalogs/es`,
      ...['overview', 'translations', 'tokens', 'delivery', 'settings'].map(
        (tab) => `/projects/${slug}?tab=${tab}`,
      ),
    ];
    for (const path of paths) {
      await page.goto(path);
      await waitForAngular(page);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        path,
      ).toBeLessThanOrEqual(360);
    }
  });

  test(`the side menu fits its column (${locale})`, async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto('/projects');
    await waitForAngular(page);
    await page.locator('#shell-locale').selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);

    const aside = page.locator('aside');
    await expect(aside).toBeVisible();
    expect(
      await aside.evaluate((menu) => menu.scrollWidth - menu.clientWidth),
    ).toBeLessThanOrEqual(0);
  });
}

test('every project tab can be reached on a phone', async ({ page }) => {
  const slug = await createProject(page, 'phone-tabs');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/projects/${slug}`);
  await waitForAngular(page);

  const settings = page.getByRole('tab', { name: 'Settings' });
  await settings.click();

  await expect(settings).toHaveAttribute('aria-selected', 'true');
  await expect(settings).toBeInViewport({ ratio: 1 });

  await page.goto(`/projects/${slug}?tab=settings`);
  await waitForAngular(page);
  await expect(settings).toBeInViewport({ ratio: 1 });
});

test('on a phone the tab bar shows on which side there are more tabs', async ({
  page,
}) => {
  const slug = await createProject(page, 'phone-tabs-hint');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/projects/${slug}`);
  await waitForAngular(page);

  const list = page.getByRole('tablist');
  await expect(list).toHaveAttribute('data-more', 'end');
  await list.evaluate((bar) => (bar.scrollLeft = 20));
  await expect(list).toHaveAttribute('data-more', 'both');
  await list.evaluate((bar) => (bar.scrollLeft = bar.scrollWidth));
  await expect(list).toHaveAttribute('data-more', 'start');

  await page.setViewportSize({ width: 1280, height: 740 });
  await expect(list).not.toHaveAttribute('data-more');
});

test('tapping a key on a phone goes to its editor', async ({ page }) => {
  const slug = await createProject(page, 'phone-key');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/projects/${slug}?tab=translations`);
  await waitForAngular(page);

  await page.getByRole('button', { name: /^items\.key10 / }).click();

  await expect(page.getByLabel('English en Source')).toBeInViewport();
  await expect(page.getByLabel('English en Source')).toHaveValue('Text 10');
});

test('an unknown address answers 404 with a translated page', async ({
  page,
}) => {
  await useLocale(page, 'es');
  const response = await page.goto('/nothing/here');

  expect(response?.status()).toBe(404);
  await expect(
    page.getByRole('heading', { name: 'Página no encontrada' }),
  ).toBeVisible();
  expect((await page.request.get('/signin')).status()).toBe(200);
});

test('robots.txt is a real text file', async ({ request }) => {
  const response = await request.get('/robots.txt');

  expect(response.headers()['content-type']).toContain('text/plain');
  expect(await response.text()).toContain('User-agent: *');
});

test('headings never skip a level in Translations and Delivery', async ({
  page,
}) => {
  const slug = await createProject(page, 'headings');

  for (const view of ['translations', 'analysis', 'delivery']) {
    const tab = view === 'analysis' ? 'translations' : view;
    await page.goto(`/projects/${slug}?tab=${tab}`);
    await waitForAngular(page);
    if (view === 'analysis') {
      await page.getByRole('button', { name: 'Analysis' }).click();
    }
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('heading').first()).toBeVisible();

    const levels = await page
      .getByRole('heading')
      .evaluateAll((headings) =>
        headings.map((heading) => Number(heading.tagName.slice(1))),
      );
    expect(levels[0], view).toBe(1);
    levels.forEach((level, index) => {
      expect(level - (levels[index - 1] ?? 0), view).toBeLessThanOrEqual(1);
    });
  }
});

function useLocale(page: Page, locale: string): Promise<void> {
  return page.context().addCookies([
    {
      name: 'glossa-locale',
      value: locale,
      url: 'http://127.0.0.1:5173',
    },
  ]);
}

async function createProject(page: Page, name: string): Promise<string> {
  await signInAsAdmin(page);
  const slug = `${name}-${Date.now()}`;
  const response = await page.request.post('/api/projects', {
    headers: sameOriginHeaders(),
    data: {
      name: 'Interface Project',
      slug,
      sourceLocale: 'en',
      locales: ['en', 'es'],
    },
  });
  expect(response.status()).toBe(201);
  await putCatalog(page, slug, 'en', {
    items: Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [
        `key${index + 10}`,
        `Text ${index + 10}`,
      ]),
    ),
  });
  await putCatalog(page, slug, 'es', {});
  return slug;
}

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
