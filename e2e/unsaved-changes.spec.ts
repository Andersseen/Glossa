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

test('changing key asks before losing an unsaved translation', async ({
  page,
}) => {
  const slug = await openWorkspace(page, 'unsaved-key');
  const spanish = page.getByLabel('Español es');
  await keyButton(page, 'nav.home').click();
  await spanish.fill('Inicio');

  await answerNextQuestion(page, 'dismiss', () =>
    keyButton(page, 'nav.docs').click(),
  );
  await expect(spanish).toHaveValue('Inicio');

  await answerNextQuestion(page, 'accept', () =>
    keyButton(page, 'nav.docs').click(),
  );
  await expect(page.getByLabel('English en Source')).toHaveValue('Docs');

  const stored = await page.request.get(`/api/projects/${slug}/catalogs/es`);
  expect((await stored.json()).catalog.content).toEqual({});
});

test('changing tab keeps the unsaved translation', async ({ page }) => {
  await openWorkspace(page, 'unsaved-tab');
  await keyButton(page, 'nav.home').click();
  await page.getByLabel('Español es').fill('Inicio');

  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('tab', { name: 'Translations' }).click();

  await expect(page.getByLabel('Español es')).toHaveValue('Inicio');
});

test('leaving the page or closing the browser tab asks while a translation is unsaved', async ({
  page,
}) => {
  const slug = await openWorkspace(page, 'unsaved-page');
  await keyButton(page, 'nav.home').click();
  await page.getByLabel('Español es').fill('Inicio');

  const projects = page.getByRole('link', { name: 'Projects' }).first();
  await answerNextQuestion(page, 'dismiss', () => projects.click());
  await expect(page).toHaveURL(new RegExp(`/projects/${slug}`));
  await expect(page.getByLabel('Español es')).toHaveValue('Inicio');

  expect(await browserWouldAsk(page)).toBe(true);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect(await browserWouldAsk(page)).toBe(false);
  await projects.click();
  await expect(page).toHaveURL(/\/projects$/);
});

test('signing out asks once while a translation is unsaved', async ({
  page,
}) => {
  await openWorkspace(page, 'unsaved-logout');
  await keyButton(page, 'nav.home').click();
  await page.getByLabel('Español es').fill('Inicio');

  const signOut = page.getByRole('button', { name: 'Logout' });
  await answerNextQuestion(page, 'dismiss', () => signOut.first().click());
  await expect(page.getByLabel('Español es')).toHaveValue('Inicio');

  await answerNextQuestion(page, 'accept', () => signOut.first().click());
  await expect(page).toHaveURL(/\/signin/);
});

test('the JSON editor asks before leaving with unsaved text', async ({
  page,
}) => {
  const slug = await openWorkspace(page, 'unsaved-json');
  await page.goto(`/projects/${slug}/catalogs/en`);
  await waitForAngular(page);
  const editor = page.getByLabel('Catalog JSON');
  await expect(editor).toHaveValue(/Home/);
  await editor.fill('{"nav":{"home":"Mine"}}');

  const back = page.getByRole('link', { name: 'Back to translations' });
  await answerNextQuestion(page, 'dismiss', () => back.click());
  await expect(editor).toHaveValue('{"nav":{"home":"Mine"}}');

  await answerNextQuestion(page, 'accept', () => back.click());
  await expect(page).toHaveURL(/tab=translations/);
});

test('project settings ask before leaving with unsaved changes', async ({
  page,
}) => {
  const slug = await openWorkspace(page, 'unsaved-settings');
  await page.getByRole('tab', { name: 'Settings' }).click();
  await page.getByLabel(/name/i).first().fill('Another name');

  await answerNextQuestion(page, 'dismiss', () =>
    page.getByRole('link', { name: 'Projects' }).first().click(),
  );
  await expect(page).toHaveURL(new RegExp(`/projects/${slug}`));
});

test('reloading after a conflict keeps the typed translation and shows the newer one', async ({
  page,
}) => {
  const slug = await openWorkspace(page, 'unsaved-conflict');
  await keyButton(page, 'nav.home').click();
  const spanish = page.getByLabel('Español es');
  await spanish.fill('Mío');
  await putCatalog(page, slug, 'es', { nav: { home: 'Suyo' } });

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: /reload|latest/i }).click();

  await expect(page.getByText('“Suyo”')).toBeVisible();
  await expect(spanish).toHaveValue('Mío');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const stored = await page.request.get(`/api/projects/${slug}/catalogs/es`);
  expect((await stored.json()).catalog.content).toEqual({
    nav: { home: 'Mío' },
  });
});

test('a project and one locale can be exported as JSON', async ({ page }) => {
  const slug = await openWorkspace(page, 'export');
  await page.getByRole('tab', { name: 'Overview' }).click();

  const project = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export project' }).click();
  expect((await project).suggestedFilename()).toBe(`${slug}.json`);

  await page.goto(`/projects/${slug}/catalogs/en`);
  await waitForAngular(page);
  const locale = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export JSON' }).click();
  expect((await locale).suggestedFilename()).toBe(`${slug}.en.json`);

  const exported = await page.request.get(`/api/projects/${slug}/export`);
  expect((await exported.json()).catalogs.en).toEqual({
    nav: { home: 'Home', docs: 'Docs' },
  });

  await page.context().clearCookies();
  const anonymous = await page.request.get(`/api/projects/${slug}/export`);
  expect(anonymous.status()).toBe(401);
});

/** Runs the action, answers the one question it must raise, and fails if none (or a second) appears. */
async function answerNextQuestion(
  page: Page,
  answer: 'accept' | 'dismiss',
  action: () => Promise<void>,
): Promise<void> {
  const questions: string[] = [];
  const listener = (dialog: import('@playwright/test').Dialog) => {
    questions.push(dialog.message());
    void dialog[answer]();
  };
  page.on('dialog', listener);
  await action();
  await expect.poll(() => questions.length).toBe(1);
  await page.waitForTimeout(200);
  page.off('dialog', listener);
  expect(questions).toEqual([expect.stringContaining('unsaved changes')]);
}

function browserWouldAsk(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
  );
}

function keyButton(page: Page, key: string) {
  return page.getByRole('button', { name: new RegExp(`^${key} `) });
}

async function openWorkspace(page: Page, name: string): Promise<string> {
  await signInAsAdmin(page);
  const slug = `${name}-${Date.now()}`;
  const response = await page.request.post('/api/projects', {
    headers: sameOriginHeaders(),
    data: {
      name: 'Unsaved Project',
      slug,
      sourceLocale: 'en',
      locales: ['en', 'es'],
    },
  });
  expect(response.status()).toBe(201);
  await putCatalog(page, slug, 'en', { nav: { home: 'Home', docs: 'Docs' } });
  await putCatalog(page, slug, 'es', {});
  await page.goto(`/projects/${slug}?tab=translations`);
  await waitForAngular(page);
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
