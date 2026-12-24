import { createApp, toWebHandler, type EventHandler } from 'h3';

import {
  getCmsRuntime,
  getPasswordAuthAdapter,
  type GlossaCmsRuntime,
} from '../cms/runtime';
import { syncGlossaSchema } from '../cms/schema';
import type { CatalogContent } from '../domain/catalog';
import mcpHandler from '../mcp/route-handler';
import machinePutHandler from '../routes/api/machine/v1/catalogs/[locale].put';
import editorPutHandler from '../routes/api/projects/[slug]/catalogs/[locale].put';
import importHandler from '../routes/api/projects/[slug]/catalogs/import.post';
import renameHandler from '../routes/api/projects/[slug]/translations/rename.post';
import workspacePatchHandler from '../routes/api/projects/[slug]/translations/index.patch';
import {
  createLocalD1,
  TEST_AUTH_SECRET,
  type LocalD1,
} from '../testing/local-d1';
import { getCatalog, saveCatalogWithPrecondition } from './catalog.service';
import { createProjectToken } from './project-token.service';
import { createProject } from './project.service';

const ORIGIN = 'https://glossa.test';
const WRITERS = [1, 2, 3, 4, 5];

/**
 * Real simultaneous requests through the real routes, against the D1 engine Wrangler runs locally.
 * Every writer read the same revision; whatever a response calls saved must still be there at the end.
 */
describe('simultaneous writes never lose an accepted one', () => {
  let d1: LocalD1;
  let cms: GlossaCmsRuntime;
  let sessionToken: string;
  let projectToken: string;

  beforeAll(async () => {
    d1 = await createLocalD1();
    await syncGlossaSchema(d1.db);
    cms = await getCmsRuntime({ DB: d1.db, AUTH_SECRET: TEST_AUTH_SECRET });
    const auth = getPasswordAuthAdapter(cms);
    const credentials = ['admin@example.com', 'correct-password'] as const;
    await auth.createUser({ email: credentials[0], password: credentials[1] });
    const login = await auth.login(...credentials);
    if (!login.ok) throw new Error('Could not sign in.');
    sessionToken = login.token;
  });

  afterAll(() => d1.dispose());

  /** A fresh `volt-ui` project per test, with `en` optionally saved. */
  async function setUp(slug: string, content?: CatalogContent) {
    const project = await createProject(cms, {
      name: slug,
      slug,
      sourceLocale: 'en',
      locales: ['en', 'es'],
    });
    const token = await createProjectToken(cms, project, {
      name: 'CI',
      scopes: ['catalog:read', 'catalog:write'],
    });
    projectToken = token.secret;

    if (!content) return '';
    const saved = await saveCatalogWithPrecondition(
      cms,
      project,
      'en',
      content,
      { ifNoneMatchAny: true },
    );
    return saved.revision;
  }

  async function send(
    handler: EventHandler,
    method: string,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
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
      new Request(`${ORIGIN}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${sessionToken}`,
          'content-type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json() };
  }

  const finalContent = async (slug: string, locale = 'en') =>
    (await getCatalog(cms, slug, locale)).content;

  it('machine API: one write wins and the rest get the current revision', async () => {
    const revision = await setUp('api', { base: 'x' });

    const responses = await Promise.all(
      WRITERS.map((n) =>
        send(
          machinePutHandler,
          'PUT',
          '/api/machine/v1/catalogs/en',
          { content: { base: 'x', [`k${n}`]: 'v' } },
          {
            authorization: `Bearer ${projectToken}`,
            'if-match': `"${revision}"`,
          },
        ),
      ),
    );

    const accepted = responses.filter(({ status }) => status === 200);
    expect(accepted).toHaveLength(1);
    expect(responses.filter(({ status }) => status === 412)).toHaveLength(4);
    expect(await finalContent('api')).toEqual(accepted[0]!.body.data.content);
  });

  it('machine API: simultaneous creations do not overwrite each other', async () => {
    await setUp('api-create');

    const responses = await Promise.all(
      WRITERS.map((n) =>
        send(
          machinePutHandler,
          'PUT',
          '/api/machine/v1/catalogs/en',
          { content: { [`k${n}`]: 'v' } },
          { authorization: `Bearer ${projectToken}`, 'if-none-match': '*' },
        ),
      ),
    );

    const accepted = responses.filter(({ status }) => status === 200);
    expect(accepted).toHaveLength(1);
    expect(await finalContent('api-create')).toEqual(
      accepted[0]!.body.data.content,
    );
  });

  it('MCP: five set_translation calls on different keys', async () => {
    const expectedRevision = await setUp('mcp', { base: 'x' });

    const responses = await Promise.all(
      WRITERS.map((n) =>
        send(
          mcpHandler,
          'POST',
          '/mcp',
          {
            jsonrpc: '2.0',
            id: n,
            method: 'tools/call',
            params: {
              name: 'set_translation',
              arguments: {
                locale: 'en',
                key: `k${n}`,
                value: 'v',
                expectedRevision,
              },
            },
          },
          {
            authorization: `Bearer ${projectToken}`,
            accept: 'application/json, text/event-stream',
          },
        ),
      ),
    );

    const results = responses.map(({ body }) => ({
      failed: body.result.isError === true,
      value: JSON.parse(body.result.content[0].text),
    }));
    const accepted = results.filter(({ failed }) => !failed);
    expect(accepted).toHaveLength(1);
    expect(await finalContent('mcp')).toEqual({
      base: 'x',
      [accepted[0]!.value.key]: 'v',
    });
  });

  it('workspace: five people editing different keys', async () => {
    const expectedRevision = await setUp('workspace', { base: 'x' });

    const responses = await Promise.all(
      WRITERS.map((n) =>
        send(
          workspacePatchHandler,
          'PATCH',
          '/api/projects/workspace/translations',
          {
            key: `k${n}`,
            changes: [{ locale: 'en', value: 'v', expectedRevision }],
          },
        ),
      ),
    );

    const accepted = responses.filter(({ body }) => body.saved === true);
    expect(accepted).toHaveLength(1);
    expect(await finalContent('workspace')).toEqual({
      base: 'x',
      [accepted[0]!.body.key]: 'v',
    });
  });

  it('JSON editor: only a save based on the current revision is accepted', async () => {
    const expectedRevision = await setUp('editor', { base: 'x' });
    const save = (body: unknown) =>
      send(editorPutHandler, 'PUT', '/api/projects/editor/catalogs/en', body);

    const responses = await Promise.all(
      WRITERS.map((n) =>
        save({ content: { base: 'x', [`k${n}`]: 'v' }, expectedRevision }),
      ),
    );

    const accepted = responses.filter(({ status }) => status === 200);
    expect(accepted).toHaveLength(1);
    expect(await finalContent('editor')).toEqual(
      accepted[0]!.body.catalog.content,
    );

    const blind = await save({ content: {} });
    expect(blind.status).toBe(412);
    expect(blind.body.error.code).toBe('CATALOG_REVISION_CONFLICT');
  });

  it('rename: a simultaneous edit is either kept or refused, never dropped', async () => {
    const revision = await setUp('rename', { old: 'x' });

    const [renamed, edited] = await Promise.all([
      send(renameHandler, 'POST', '/api/projects/rename/translations/rename', {
        key: 'old',
        newKey: 'new',
        expectedRevisions: { en: revision },
      }),
      send(editorPutHandler, 'PUT', '/api/projects/rename/catalogs/en', {
        content: { old: 'x', added: 'v' },
        expectedRevision: revision,
      }),
    ]);

    const renameSaved = renamed!.body.saved === true;
    const editSaved = edited!.status === 200;
    expect([renameSaved, editSaved].filter(Boolean)).toHaveLength(1);
    expect(await finalContent('rename')).toEqual(
      renameSaved ? { new: 'x' } : { old: 'x', added: 'v' },
    );
  });

  it('import: simultaneous replacements and creations', async () => {
    const expectedRevision = await setUp('import', { base: 'x' });

    const responses = await Promise.all(
      WRITERS.map((n) =>
        send(importHandler, 'POST', '/api/projects/import/catalogs/import', {
          catalogs: [
            {
              locale: 'en',
              content: { [`en${n}`]: 'v' },
              replaceExisting: true,
              expectedRevision,
            },
            { locale: 'es', content: { [`es${n}`]: 'v' } },
          ],
        }),
      ),
    );

    type Item = { locale: string; status: string };
    for (const locale of ['en', 'es']) {
      const winners = WRITERS.filter((_, index) =>
        (responses[index]!.body.results as Item[]).some(
          (item) => item.locale === locale && item.status === 'imported',
        ),
      );
      expect(winners, locale).toHaveLength(1);
      expect(await finalContent('import', locale)).toEqual({
        [`${locale}${winners[0]}`]: 'v',
      });
    }
  });
});
