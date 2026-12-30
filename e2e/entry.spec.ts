import { expect, test, type Page } from '@playwright/test';

type Frame = { path: string; text: string };

test('without a session, "/" goes straight to the sign-in page', async ({
  page,
}) => {
  const frames = await recordFrames(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await settle(page);

  expect(new Set(frames.map(({ path }) => path))).toEqual(new Set(['/signin']));
  expectNoPrivateScreen(frames);
  expectNeverBlankAgain(frames);
});

for (const [name, cookie] of [
  ['no session', undefined],
  ['an expired session', 'glossa_sso_expired-or-revoked'],
  ['a forged session', 'not.a.session'],
] as const) {
  test(`with ${name}, a private page asks to sign in and remembers where to go`, async ({
    page,
    baseURL,
  }) => {
    if (cookie) {
      await page
        .context()
        .addCookies([{ name: 'forge_session', value: cookie, url: baseURL! }]);
    }

    const frames = await recordFrames(page);
    await page.goto('/projects/volt-ui?tab=delivery');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await settle(page);

    const url = new URL(page.url());
    expect(url.pathname).toBe('/signin');
    expect(url.searchParams.get('redirect')).toBe(
      '/projects/volt-ui?tab=delivery',
    );
    expectNoPrivateScreen(frames);
    expectNeverBlankAgain(frames);
  });
}

test('with a session, "/" opens the projects without a blank page', async ({
  page,
}) => {
  await signInAsAdmin(page);

  const frames = await recordFrames(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByRole('button', { name: 'Logout' })).toBeVisible();
  await settle(page);

  expect(frames.length).toBeGreaterThan(0);
  expectNeverBlankAgain(frames);
});

test('the server decides, and no shared cache may keep its answer', async ({
  page,
}) => {
  const ask = (path: string) => page.request.get(path, { maxRedirects: 0 });

  for (const [path, location] of [
    ['/', '/signin'],
    ['/projects', '/signin?redirect=%2Fprojects'],
    ['/projects/new', '/signin?redirect=%2Fprojects%2Fnew'],
    [
      '/projects/a/catalogs/en',
      '/signin?redirect=%2Fprojects%2Fa%2Fcatalogs%2Fen',
    ],
  ] as const) {
    const response = await ask(path);
    expect(response.status(), path).toBe(302);
    expect(response.headers()['location'], path).toBe(location);
    expect(response.headers()['cache-control'], path).toBe('private, no-store');
  }

  await signInAsAdmin(page);
  const home = await ask('/');
  expect([home.status(), home.headers()['location']]).toEqual([
    302,
    '/projects',
  ]);
  const projects = await ask('/projects');
  expect(projects.status()).toBe(200);
  expect(projects.headers()['cache-control']).toBe('private, no-store');
});

/** Everything the page shows, from the first paint, across the documents it goes through. */
test('a page whose session check fails says so instead of loading forever', async ({
  page,
}) => {
  await signInAsAdmin(page);
  const slug = `no-connection-${Date.now()}`;
  const created = await page.request.post('/api/projects', {
    headers: { origin: 'http://127.0.0.1:5173' },
    data: { name: 'Offline', slug, sourceLocale: 'en', locales: ['en'] },
  });
  expect(created.ok()).toBe(true);
  // Only the browser's own request: the server checked the session already.
  await page.route('**/api/auth/me', (route) => route.abort());

  await page.goto('/projects');
  await expect(page.getByText('Projects could not be loaded.')).toBeVisible();
  await page.goto(`/projects/${slug}`);
  await expect(page.getByText('Project could not be loaded.')).toBeVisible();
  await page.goto(`/projects/${slug}/catalogs/en`);
  await expect(page.getByText('Project could not be loaded.')).toBeVisible();
});

async function recordFrames(page: Page): Promise<Frame[]> {
  const frames: Frame[] = [];
  await page.exposeFunction('recordFrame', (path: string, text: string) => {
    frames.push({ path, text });
  });
  await page.addInitScript(() => {
    const { recordFrame } = window as unknown as {
      recordFrame: (path: string, text: string) => void;
    };
    let last: string | undefined;
    const look = () => {
      const text = document.body?.innerText.trim();
      if (text !== undefined && text !== last) {
        recordFrame(location.pathname, text);
        last = text;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return frames;
}

function expectNoPrivateScreen(frames: Frame[]): void {
  expect(frames.map(({ text }) => text).join('\n')).not.toContain('Projects');
}

function expectNeverBlankAgain(frames: Frame[]): void {
  const firstContent = frames.findIndex(({ text }) => text !== '');
  const blank = frames.slice(firstContent).filter(({ text }) => text === '');
  expect(blank).toEqual([]);
}

/** Lets the application start and make the redirects it might still make. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

async function signInAsAdmin(page: Page): Promise<void> {
  const account = {
    email: 'admin@example.com',
    password: 'correct-password',
  };
  const bootstrap = await page.request.post('/api/auth/bootstrap', {
    headers: { 'x-glossa-bootstrap-key': 'playwright-bootstrap' },
    data: { ...account, name: 'Admin' },
  });
  expect([201, 409]).toContain(bootstrap.status());

  const signin = await page.request.post('/api/auth/signin', { data: account });
  expect(signin.ok()).toBe(true);
}
