#!/usr/bin/env node
/**
 * Creates or extends Glossa's D1 tables. Run before publishing code that needs them.
 *
 *   node scripts/sync-schema.mjs --local            the database `pnpm preview:cf` uses
 *   node scripts/sync-schema.mjs --remote           production; the deploy workflow runs this
 *   node scripts/sync-schema.mjs --remote --check   report what would change, write nothing
 *
 * Only additive changes are applied. Anything else exits with an error and leaves the database as
 * it was, so a deploy that runs this first never publishes code the database cannot serve.
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { runnerImport } from 'vite';
import { getPlatformProxy, unstable_readConfig } from 'wrangler';

const pathTo = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const configPath = pathTo('wrangler.jsonc');

const { values: options } = parseArgs({
  options: {
    local: { type: 'boolean', default: false },
    remote: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
  },
});

if (options.local === options.remote) {
  console.error('Choose one: --local or --remote.');
  process.exit(2);
}

/** The schema lives in the application's TypeScript, which Node cannot import directly. */
async function load(file) {
  const { module } = await runnerImport(pathTo(file), { configFile: false });
  return module;
}

async function openDatabase() {
  if (options.local) {
    const proxy = await getPlatformProxy({ configPath, remoteBindings: false });
    return { db: proxy.env.DB, close: () => proxy.dispose() };
  }

  const { createHttpD1 } = await load('src/server/cms/http-d1.ts');
  const config = unstable_readConfig({ config: configPath });
  const database = config.d1_databases.find(({ binding }) => binding === 'DB');

  return {
    db: createHttpD1({
      accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
      apiToken: process.env.CLOUDFLARE_API_TOKEN,
      databaseId: database?.database_id,
    }),
    close: () => undefined,
  };
}

let close = () => undefined;

try {
  const database = await openDatabase();
  close = database.close;

  const { planGlossaSchema, syncGlossaSchema } = await load(
    'src/server/cms/schema.ts',
  );
  const plan = await planGlossaSchema(database.db);

  for (const change of plan.changes) {
    console.log(
      `${change.classification}: ${change.kind} ${change.table}.${change.target.name}`,
    );
  }

  if (options.check) {
    if (plan.blocking) {
      throw new Error('This schema needs a migration; a sync would refuse it.');
    }
  } else {
    await syncGlossaSchema(database.db);
  }

  console.log(
    plan.changes.length === 0
      ? 'Schema is up to date.'
      : options.check
        ? 'Nothing was written (--check).'
        : 'Schema updated.',
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await close();
}
