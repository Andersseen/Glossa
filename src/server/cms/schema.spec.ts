import type { D1Database } from '@forge-cms/cloudflare';

import { createProject, listProjects } from '../services/project.service';
import {
  createLocalD1,
  TEST_AUTH_SECRET,
  type LocalD1,
} from '../testing/local-d1';
import { createHttpD1 } from './http-d1';
import { getCmsRuntime, getPasswordAuthAdapter } from './runtime';
import { planGlossaSchema, syncGlossaSchema } from './schema';

const SCHEMA_SQL = /pragma|sqlite_master|_forge_schema|CREATE |ALTER /i;

describe('schema sync and request runtime on a local D1', () => {
  let d1: LocalD1;

  beforeEach(async () => {
    d1 = await createLocalD1();
  });

  afterEach(() => d1.dispose());

  const envFor = (db: D1Database) => ({
    DB: db,
    AUTH_SECRET: TEST_AUTH_SECRET,
  });

  it('creates every table once and has nothing left to do afterwards', async () => {
    expect((await planGlossaSchema(d1.db)).changes.length).toBeGreaterThan(0);

    await syncGlossaSchema(d1.db);

    expect((await planGlossaSchema(d1.db)).changes).toEqual([]);
  });

  it('refuses a change that needs a migration and writes nothing', async () => {
    // An older `projects` table with a row: the required columns it lacks cannot be filled in.
    await d1.db.exec(
      'CREATE TABLE projects (id TEXT PRIMARY KEY, created_at TEXT, updated_at TEXT, name TEXT)',
    );
    await d1.db
      .prepare(`INSERT INTO projects (id, name) VALUES ('1', 'A')`)
      .run();
    d1.reset();

    await expect(syncGlossaSchema(d1.db)).rejects.toThrow(/applied nothing/);
    expect(d1.queries).not.toContain('BATCH');
  });

  it('builds a runtime without any query, and reuses it for the same binding', async () => {
    const runtime = await getCmsRuntime(envFor(d1.db));

    expect(d1.queries).toEqual([]);
    expect(await getCmsRuntime(envFor(d1.db))).toBe(runtime);
    expect(await getCmsRuntime(envFor({ ...d1.db }))).not.toBe(runtime);
  });

  it('does not remember a failure', async () => {
    await expect(getCmsRuntime({ DB: d1.db })).rejects.toThrow(/AUTH_SECRET/);
    await expect(getCmsRuntime(envFor(d1.db))).resolves.toBeDefined();
  });

  it('never inspects the schema while creating users, signing in or writing', async () => {
    await syncGlossaSchema(d1.db);
    d1.reset();
    const cms = await getCmsRuntime(envFor(d1.db));
    const auth = getPasswordAuthAdapter(cms);

    expect(
      await auth.createUser({
        email: 'admin@example.com',
        password: 'correct-password',
      }),
    ).toMatchObject({ ok: true, user: { role: 'admin' } });
    expect(
      await auth.login('admin@example.com', 'correct-password'),
    ).toMatchObject({ ok: true });
    await createProject(cms, {
      name: 'A',
      slug: 'a',
      sourceLocale: 'en',
      locales: ['en'],
    });

    expect(await listProjects(cms)).toHaveLength(1);
    expect(d1.queries.filter((sql) => SCHEMA_SQL.test(sql))).toEqual([]);
  });

  it('syncs through the REST client the deploy step uses', async () => {
    // Plays Cloudflare's `/query` endpoint on top of the local engine.
    const http = createHttpD1({
      accountId: 'account',
      apiToken: 'token',
      databaseId: 'database',
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        const bound = (item: { sql: string; params: unknown[] }) =>
          d1.db.prepare(item.sql).bind(...item.params);
        const result = body.batch
          ? await d1.db.batch(body.batch.map(bound))
          : [await bound(body).all()];
        return Response.json({ success: true, errors: [], result });
      },
    });

    await syncGlossaSchema(http);

    expect((await planGlossaSchema(d1.db)).changes).toEqual([]);
  });
});

describe('createHttpD1', () => {
  it('fails clearly when the token may not use D1', async () => {
    const db = createHttpD1({
      accountId: 'account',
      apiToken: 'token',
      databaseId: 'database',
      fetch: async () =>
        Response.json(
          { success: false, errors: [{ message: 'Authentication error' }] },
          { status: 403 },
        ),
    });

    await expect(syncGlossaSchema(db)).rejects.toThrow(
      /Authentication error.*D1 Edit/,
    );
  });

  it('requires its configuration', () => {
    expect(() =>
      createHttpD1({
        accountId: 'account',
        apiToken: undefined,
        databaseId: 'database',
      }),
    ).toThrow(/CLOUDFLARE_API_TOKEN/);
  });
});
