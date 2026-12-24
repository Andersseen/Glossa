import { createApp, toWebHandler, type EventHandler } from 'h3';

import { getCmsRuntime } from '../cms/runtime';
import { syncGlossaSchema } from '../cms/schema';
import localeHandler from '../routes/i18n/[project]/[locale].json.get';
import manifestHandler from '../routes/i18n/[project]/manifest.json.get';
import { saveCatalog } from '../testing/save-catalog';
import { createProject } from '../services/project.service';
import {
  createLocalD1,
  TEST_AUTH_SECRET,
  type LocalD1,
} from '../testing/local-d1';

/** Mounts a route with a Worker-like `env` carrying the D1 binding. */
function fetchWith(handler: EventHandler, d1: LocalD1) {
  const app = createApp({
    onRequest: (event) => {
      event.context['cloudflare'] = {
        env: { DB: d1.db, AUTH_SECRET: TEST_AUTH_SECRET },
      };
    },
  });
  app.use(handler);
  const handle = toWebHandler(app);
  return (path: string) => handle(new Request(`https://glossa.test${path}`));
}

describe('public delivery against a local D1', () => {
  let d1: LocalD1;

  // A new database (so a new binding) per test: every first request below is a cold start.
  beforeEach(async () => {
    d1 = await createLocalD1();
    await syncGlossaSchema(d1.db);

    // Seeds through a separate binding object, leaving the one under test cold.
    const cms = await getCmsRuntime({
      DB: { ...d1.db },
      AUTH_SECRET: TEST_AUTH_SECRET,
    });
    await createProject(cms, {
      name: 'Volt UI',
      slug: 'volt-ui',
      sourceLocale: 'en',
      locales: ['en', 'es'],
      publicDelivery: true,
    });
    await saveCatalog(cms, 'volt-ui', 'en', { title: 'Hello' });
    d1.reset();
  });

  afterEach(() => d1.dispose());

  it('reads a catalog with exactly 2 queries and no schema work, cold or warm', async () => {
    const get = fetchWith(localeHandler, d1);

    for (const start of ['cold', 'warm']) {
      d1.reset();
      const response = await get('/i18n/volt-ui/en.json');

      expect(response.status, start).toBe(200);
      expect(await response.json()).toEqual({ title: 'Hello' });
      expect(d1.queries, start).toEqual([
        expect.stringMatching(/^SELECT \* FROM "projects"/),
        expect.stringMatching(/^SELECT \* FROM "catalogs"/),
      ]);
    }
  });

  it('answers an unknown project after a single query', async () => {
    const response = await fetchWith(localeHandler, d1)('/i18n/nope/en.json');

    expect(response.status).toBe(404);
    expect(d1.queries).toHaveLength(1);
  });

  it('looks the project up once for the manifest', async () => {
    const response = await fetchWith(
      manifestHandler,
      d1,
    )('/i18n/volt-ui/manifest.json');

    expect(response.status).toBe(200);
    expect(d1.queries.filter((sql) => sql.includes('"projects"'))).toHaveLength(
      1,
    );
    expect(d1.queries.some((sql) => /pragma|_forge/i.test(sql))).toBe(false);
  });

  it('serves a cold catalog in under 400 ms with 100 ms per query', async () => {
    d1.setLatency(100);
    const times: number[] = [];

    // The fastest of three: a busy machine can only make a request slower than the code is.
    for (let run = 0; run < 3; run += 1) {
      const cold = { ...d1, db: { ...d1.db } };
      const startedAt = performance.now();
      const response = await fetchWith(
        localeHandler,
        cold,
      )('/i18n/volt-ui/en.json');

      expect(response.status).toBe(200);
      times.push(performance.now() - startedAt);
    }

    expect(Math.min(...times)).toBeLessThan(400);
  });
});
