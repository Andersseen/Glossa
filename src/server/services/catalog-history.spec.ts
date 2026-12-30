import { createApp, toWebHandler, type EventHandler } from 'h3';

import {
  getCmsRuntime,
  getPasswordAuthAdapter,
  type GlossaCmsRuntime,
} from '../cms/runtime';
import { syncGlossaSchema } from '../cms/schema';
import mcpHandler from '../mcp/route-handler';
import machinePutHandler from '../routes/api/machine/v1/catalogs/[locale].put';
import deleteCatalogHandler from '../routes/api/projects/[slug]/catalogs/[locale].delete';
import editorPutHandler from '../routes/api/projects/[slug]/catalogs/[locale].put';
import importHandler from '../routes/api/projects/[slug]/catalogs/import.post';
import restoreHandler from '../routes/api/projects/[slug]/history/[changeId]/restore.post';
import changeHandler from '../routes/api/projects/[slug]/history/[changeId]/index.get';
import historyHandler from '../routes/api/projects/[slug]/history/index.get';
import deleteKeyHandler from '../routes/api/projects/[slug]/translations/delete.post';
import patchHandler from '../routes/api/projects/[slug]/translations/index.patch';
import createKeyHandler from '../routes/api/projects/[slug]/translations/index.post';
import renameHandler from '../routes/api/projects/[slug]/translations/rename.post';
import {
  createLocalD1,
  TEST_AUTH_SECRET,
  type LocalD1,
} from '../testing/local-d1';
import type { CatalogHistoryPage } from './catalog-history.service';
import { getCatalog } from './catalog.service';
import { createProjectToken } from './project-token.service';
import {
  createProject,
  deleteProject,
  getProjectBySlug,
} from './project.service';

/**
 * Through the real routes, against the D1 engine Wrangler runs locally. Its round trips take several
 * milliseconds each and some tests make hundreds, hence the longer timeout.
 */
describe('catalog history', { timeout: 30_000 }, () => {
  let d1: LocalD1;
  let cms: GlossaCmsRuntime;
  let editor: string;
  let viewer: string;
  let token: string;

  beforeAll(async () => {
    d1 = await createLocalD1();
    await syncGlossaSchema(d1.db);
    cms = await getCmsRuntime({ DB: d1.db, AUTH_SECRET: TEST_AUTH_SECRET });
    editor = await signIn('editor');
    viewer = await signIn('viewer');
  });

  afterAll(() => d1.dispose());

  async function signIn(role: 'editor' | 'viewer'): Promise<string> {
    const auth = getPasswordAuthAdapter(cms);
    const email = `${role}@example.com`;
    await auth.createUser({ email, password: 'correct-password', role });
    const login = await auth.login(email, 'correct-password');
    if (!login.ok) throw new Error('Could not sign in.');
    return login.token;
  }

  async function setUp(slug: string): Promise<void> {
    const project = await createProject(cms, {
      name: slug,
      slug,
      sourceLocale: 'en',
      locales: ['en', 'es'],
    });
    const created = await createProjectToken(cms, project, {
      name: 'CI bot',
      scopes: ['catalog:read', 'catalog:write'],
    });
    token = created.secret;
  }

  async function send(
    handler: EventHandler,
    method: string,
    path: string,
    { body, as = editor, headers = {} }: SendOptions = {},
  ) {
    const app = createApp({
      onRequest: (event) => {
        event.context['cloudflare'] = {
          env: { DB: d1.db, AUTH_SECRET: TEST_AUTH_SECRET },
        };
      },
    });
    app.use(handler);
    const response = await toWebHandler(app)(
      new Request(`https://glossa.test${path}`, {
        method,
        headers: {
          authorization: `Bearer ${as}`,
          'content-type': 'application/json',
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    return { status: response.status, body: await response.json() };
  }

  const history = async (slug: string, page = 1) =>
    (
      await send(
        historyHandler,
        'GET',
        `/api/projects/${slug}/history?page=${page}`,
      )
    ).body as CatalogHistoryPage;

  const restore = (slug: string, id: string, as = editor) =>
    send(
      restoreHandler,
      'POST',
      `/api/projects/${slug}/history/${id}/restore`,
      { as },
    );

  const save = async (slug: string, content: unknown, locale = 'en') => {
    const current = await getCatalog(cms, slug, locale).catch(() => null);
    const saved = await send(
      editorPutHandler,
      'PUT',
      `/api/projects/${slug}/catalogs/${locale}`,
      { body: { content, expectedRevision: current?.revision } },
    );
    expect(saved.status).toBe(200);
  };

  const revisionOf = async (slug: string) =>
    (await getCatalog(cms, slug, 'en')).revision;

  it('records who, when, both revisions and only the changed texts, whatever the way in', async () => {
    const slug = 'all-ways';
    await setUp(slug);
    const api = `/api/projects/${slug}`;
    const person = { type: 'person', name: 'editor@example.com' };
    const machine = { type: 'token', name: 'CI bot' };

    const writes: [string, () => Promise<unknown>, object][] = [
      ['JSON editor', () => save(slug, { a: '1', keep: 'x' }), person],
      [
        'workspace edit',
        async () =>
          send(patchHandler, 'PATCH', `${api}/translations`, {
            body: {
              key: 'a',
              changes: [
                {
                  locale: 'en',
                  value: '2',
                  expectedRevision: await revisionOf(slug),
                },
              ],
            },
          }),
        person,
      ],
      [
        'new key',
        async () =>
          send(createKeyHandler, 'POST', `${api}/translations`, {
            body: {
              key: 'b',
              values: { en: 'B' },
              expectedRevisions: { en: await revisionOf(slug) },
            },
          }),
        person,
      ],
      [
        'rename',
        async () =>
          send(renameHandler, 'POST', `${api}/translations/rename`, {
            body: {
              key: 'b',
              newKey: 'c',
              expectedRevisions: { en: await revisionOf(slug) },
            },
          }),
        person,
      ],
      [
        'key deletion',
        async () =>
          send(deleteKeyHandler, 'POST', `${api}/translations/delete`, {
            body: {
              key: 'c',
              expectedRevisions: { en: await revisionOf(slug) },
            },
          }),
        person,
      ],
      [
        'import',
        async () =>
          send(importHandler, 'POST', `${api}/catalogs/import`, {
            body: {
              catalogs: [
                {
                  locale: 'en',
                  content: { a: '3', keep: 'x' },
                  replaceExisting: true,
                  expectedRevision: await revisionOf(slug),
                },
              ],
            },
          }),
        person,
      ],
      [
        'machine API',
        async () =>
          send(machinePutHandler, 'PUT', '/api/machine/v1/catalogs/en', {
            as: token,
            headers: { 'if-match': `"${await revisionOf(slug)}"` },
            body: { content: { a: '4', keep: 'x' } },
          }),
        machine,
      ],
      ...(
        [
          ['set_translation', { locale: 'en', key: 'a', value: '5' }],
          ['set_translations', { locales: { en: { values: { a: '6' } } } }],
          ['rename_translation', { key: 'a', newKey: 'z' }],
          ['delete_translation', { key: 'z' }],
        ] as const
      ).map(([name, args]): [string, () => Promise<unknown>, object] => [
        name,
        async () => callTool(name, args, await revisionOf(slug)),
        machine,
      ]),
      [
        'catalog deletion',
        () => send(deleteCatalogHandler, 'DELETE', `${api}/catalogs/en`),
        person,
      ],
    ];

    let previousRevision: string | null = null;
    for (const [name, write, author] of writes) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      await write();
      const [entry] = (await history(slug)).entries;
      const revision = await revisionOf(slug).catch(() => null);

      expect(entry, name).toMatchObject({
        locale: 'en',
        author,
        previousRevision,
        revision,
      });
      expect(Date.parse(entry!.changedAt), name).toBeGreaterThan(0);
      previousRevision = revision;
    }

    const { entries } = await history(slug);
    expect(entries).toHaveLength(writes.length);
    expect(entries.map(({ changes }) => changes).reverse()).toEqual([
      [change('a', null, '1'), change('keep', null, 'x')],
      [change('a', '1', '2')],
      [change('b', null, 'B')],
      [change('b', 'B', null), change('c', null, 'B')],
      [change('c', 'B', null)],
      [change('a', '2', '3')],
      [change('a', '3', '4')],
      [change('a', '4', '5')],
      [change('a', '5', '6')],
      [change('a', '6', null), change('z', null, '6')],
      [change('z', '6', null)],
      [change('keep', 'x', null)],
    ]);
  });

  it('does not record a refused write or one that changes no text', async () => {
    await setUp('quiet');
    await save('quiet', { a: '1' });
    await save('quiet', { a: '1' });
    const refused = await send(
      editorPutHandler,
      'PUT',
      '/api/projects/quiet/catalogs/en',
      { body: { content: { a: '2' }, expectedRevision: 'stale' } },
    );

    expect(refused.status).toBe(412);
    expect((await history('quiet')).entries).toHaveLength(1);
  });

  it('keeps the text and its history together: one cannot be saved without the other', async () => {
    await setUp('atomic');
    await save('atomic', { a: '1' });
    await d1.db.exec(
      `CREATE TRIGGER fail_history BEFORE INSERT ON catalog_changes BEGIN SELECT RAISE(ABORT, 'no'); END`,
    );

    const saved = await send(
      editorPutHandler,
      'PUT',
      '/api/projects/atomic/catalogs/en',
      {
        body: {
          content: { a: '2' },
          expectedRevision: await revisionOf('atomic'),
        },
      },
    );
    await d1.db.exec('DROP TRIGGER fail_history');

    expect(saved.status).toBe(500);
    expect((await getCatalog(cms, 'atomic', 'en')).content).toEqual({ a: '1' });
    expect((await history('atomic')).entries).toHaveLength(1);
  });

  it('restores one change without touching later edits, and the restore can be undone', async () => {
    await setUp('undo');
    await save('undo', { a: 'good', b: '1' });
    await save('undo', { a: 'bad', b: '1' });
    await save('undo', { a: 'bad', b: '2' });
    const [, mistake] = (await history('undo')).entries;

    const response = await restore('undo', mistake!.id);

    expect(response.body).toEqual({ locale: 'en', restored: true });
    expect((await getCatalog(cms, 'undo', 'en')).content).toEqual({
      a: 'good',
      b: '2',
    });

    const [undo] = (await history('undo')).entries;
    expect(undo).toMatchObject({
      author: { name: 'editor@example.com' },
      changes: [change('a', 'bad', 'good')],
    });
    await restore('undo', undo!.id);
    expect((await getCatalog(cms, 'undo', 'en')).content).toEqual({
      a: 'bad',
      b: '2',
    });
  });

  it('brings a deleted catalog back, and says when there is nothing to restore', async () => {
    await setUp('deleted');
    await save('deleted', { a: '1' });
    await send(
      deleteCatalogHandler,
      'DELETE',
      '/api/projects/deleted/catalogs/en',
    );
    const [deletion] = (await history('deleted')).entries;

    await restore('deleted', deletion!.id);
    expect((await getCatalog(cms, 'deleted', 'en')).content).toEqual({
      a: '1',
    });

    const again = await restore('deleted', deletion!.id);
    expect(again.body).toEqual({ locale: 'en', restored: false });
  });

  it('refuses a restore that no longer fits, a viewer, and a change of another project', async () => {
    await setUp('one');
    await setUp('other');
    await save('one', { menu: 'Menu', x: '1' });
    await save('one', { x: '1' });
    const [removal] = (await history('one')).entries;
    await save('one', { menu: { title: 'Menu' }, x: '1' });

    expect((await restore('one', removal!.id)).status).toBe(409);
    expect((await restore('one', removal!.id, viewer)).status).toBe(403);
    expect((await restore('one', removal!.id, token)).status).toBe(401);
    expect((await restore('other', removal!.id)).status).toBe(404);
    expect((await getCatalog(cms, 'one', 'en')).content).toEqual({
      menu: { title: 'Menu' },
      x: '1',
    });
  });

  it('pages the history and deletes it with the project', async () => {
    await setUp('long');
    for (let n = 1; n <= 21; n += 1) await save('long', { a: String(n) });

    const first = await history('long');
    const second = await history('long', 2);
    expect([first.entries.length, first.hasMore]).toEqual([20, true]);
    expect([second.entries.length, second.hasMore]).toEqual([1, false]);

    const others = await cms.count({ collection: 'catalog_changes' });
    await deleteProject(cms, 'long');
    expect(await cms.count({ collection: 'catalog_changes' })).toBe(
      others - 21,
    );
  });

  it('lists a sample of each change and its size, and gives the rest on request', async () => {
    const texts = (version: number, count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, n) => [
          `section_key${n}`,
          `A sentence of an ordinary length, number ${n}, version ${version}.`,
        ]),
      );
    await setUp('imports');
    for (let n = 1; n <= 20; n += 1) await save('imports', texts(n, 1500));

    const page = await history('imports');
    expect(page.entries).toHaveLength(20);
    expect(page.entries[0]!.changes).toHaveLength(5);
    expect(page.entries[0]!.total).toBe(1500);
    expect(JSON.stringify(page).length).toBeLessThan(50_000);

    const { id, changes } = page.entries[0]!;
    const url = `/api/projects/imports/history/${id}`;
    const full = await send(changeHandler, 'GET', url, { as: viewer });
    expect(full.status).toBe(200);
    expect(full.body.change).toMatchObject({ id, total: 1500 });
    expect(full.body.change.changes).toHaveLength(1500);
    expect(full.body.change.changes.slice(0, 5)).toEqual(changes);

    await setUp('stranger');
    const elsewhere = `/api/projects/stranger/history/${id}`;
    expect((await send(changeHandler, 'GET', elsewhere)).status).toBe(404);
    expect((await send(changeHandler, 'GET', url, { as: token })).status).toBe(
      401,
    );

    await restore('imports', id);
    expect((await getCatalog(cms, 'imports', 'en')).content).toEqual(
      texts(19, 1500),
    );
  });

  // D1 stores at most 2,000,000 bytes in a row: https://developers.cloudflare.com/d1/platform/limits/
  it('records a change larger than a database row in several entries that restore it whole', async () => {
    const texts = (letter: string) =>
      Object.fromEntries(
        Array.from({ length: 1000 }, (_, n) => [`k${n}`, letter.repeat(800)]),
      );
    await setUp('huge');
    await save('huge', texts('é'));
    await save('huge', texts('ñ'));

    const { results } = await d1.db
      .prepare(
        'SELECT max(length(cast(changes AS blob))) AS size FROM catalog_changes',
      )
      .all<{ size: number }>();
    expect(results[0]!.size).toBeLessThan(2_000_000);

    const entries = (await history('huge')).entries.filter(
      ({ previousRevision }) => previousRevision,
    );
    expect(entries.length).toBeGreaterThan(1);
    expect(entries.reduce((sum, { total }) => sum + total, 0)).toBe(1000);

    for (const { id } of entries) await restore('huge', id);
    expect((await getCatalog(cms, 'huge', 'en')).content).toEqual(texts('é'));
  });

  it('refuses what the database cannot store with a clear error, and changes nothing', async () => {
    await setUp('too-big');
    await save('too-big', { a: '1' });
    const attempt = async (content: unknown) =>
      send(editorPutHandler, 'PUT', '/api/projects/too-big/catalogs/en', {
        body: { content, expectedRevision: await revisionOf('too-big') },
      });

    const catalog = await attempt({ a: 'x'.repeat(2_000_000) });
    expect(catalog.status).toBe(400);
    expect(catalog.body.error.code).toBe('CATALOG_TOO_LARGE');
    expect((await getCatalog(cms, 'too-big', 'en')).content).toEqual({
      a: '1',
    });

    // Each version fits on its own, but one text cannot be split between two entries.
    expect((await attempt({ a: 'x'.repeat(1_200_000) })).status).toBe(200);
    const text = await attempt({ a: 'y'.repeat(1_200_000) });
    expect(text.status).toBe(400);
    expect(text.body.error.code).toBe('CATALOG_TOO_LARGE');
    expect((await history('too-big')).entries).toHaveLength(2);
  });

  function callTool(name: string, args: object, revision: string) {
    const locales = (args as { locales?: { en: object } }).locales;
    const withRevision = locales
      ? { locales: { en: { ...locales.en, expectedRevision: revision } } }
      : {
          ...args,
          ...(name === 'set_translation'
            ? { expectedRevision: revision }
            : { expectedRevisions: { en: revision } }),
        };

    return send(mcpHandler, 'POST', '/mcp', {
      as: token,
      headers: { accept: 'application/json, text/event-stream' },
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: withRevision },
      },
    });
  }

  it('keeps a year of history: a change clears what is older, in its own project only', async () => {
    const daysAgo = (days: number) =>
      new Date(Date.now() - days * 86_400_000).toISOString();
    const dates = async (slug: string) =>
      (await history(slug)).entries.map((entry) => entry.changedAt);
    const addOld = async (slug: string, changedAt: string) => {
      const project = await getProjectBySlug(cms, slug);
      await cms.create({
        collection: 'catalog_changes',
        data: {
          project: project.id,
          locale: 'en',
          changedAt,
          changes: [{ path: ['a'], before: '0', after: '1' }],
        },
      });
    };
    const [expired, recent] = [daysAgo(366), daysAgo(364)];
    for (const slug of ['one-year', 'other-year']) {
      await setUp(slug);
      await addOld(slug, expired);
      await addOld(slug, recent);
    }

    await save('one-year', { a: '2' });

    await vi.waitFor(
      async () => expect(await dates('one-year')).not.toContain(expired),
      { timeout: 10_000 },
    );
    expect(await dates('one-year')).toEqual([expect.any(String), recent]);
    expect(await dates('other-year')).toEqual([recent, expired]);
  });
});

type SendOptions = {
  body?: unknown;
  as?: string;
  headers?: Record<string, string>;
};

function change(key: string, before: string | null, after: string | null) {
  return { path: [key], before, after };
}
