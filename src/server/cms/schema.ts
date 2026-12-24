import {
  ApiKeyAuthAdapter,
  CompositeAuthAdapter,
  UsersCollectionAuthAdapter,
  type AuthAdapter,
} from '@forge-cms/auth';
import {
  D1DatabaseAdapter,
  type D1Database,
  type D1PreparedStatement,
} from '@forge-cms/cloudflare';
import { ForgeCmsRuntime } from '@forge-cms/runtime';
import { InMemoryStorageAdapter } from '@forge-cms/storage';

import { collections } from './collections';

/**
 * Creates or extends the tables Glossa needs, using Forge's own planner: additive changes only, and
 * `SchemaDriftError` with nothing written when a change would need a migration. Runs as a deploy
 * step (`scripts/sync-schema.mjs`), never while serving a request.
 */
export async function syncGlossaSchema(db: D1Database): Promise<void> {
  await createSchemaRuntime(db).syncSchema();
}

/** Reads the database and reports what `syncGlossaSchema` would do, without writing. */
export async function planGlossaSchema(db: D1Database) {
  return createSchemaRuntime(db).planSchema();
}

function createSchemaRuntime(db: D1Database) {
  const database = new D1DatabaseAdapter();

  return new ForgeCmsRuntime({
    collections,
    adapters: {
      database,
      // Only here for the internal tables these adapters own; this runtime never signs anything,
      // which is why it needs no AUTH_SECRET.
      auth: new CompositeAuthAdapter([
        new UsersCollectionAuthAdapter({ devMode: true }),
        new ApiKeyAuthAdapter(),
      ]),
      storage: new InMemoryStorageAdapter(),
    },
    env: { DB: db, userDatabase: database, apiKeyDatabase: database },
  }).init();
}

/**
 * Tells a D1 adapter which collections exist without touching the network.
 *
 * Forge's `D1DatabaseAdapter` only learns its collections inside `syncSchema()`, which also inspects
 * the real database (24 queries when nothing changed). Until Forge offers registration on its own,
 * `syncSchema()` runs here against `offlineD1`, an empty stand-in that accepts everything and stores
 * nothing. Only public Forge methods are involved, and the caller must bind the adapters to the real
 * database afterwards (`ForgeCmsRuntime.init()` does).
 */
export async function registerCollectionsOffline(
  database: D1DatabaseAdapter,
  auth: AuthAdapter,
  env: Record<string, unknown>,
): Promise<void> {
  database.init({ DB: offlineD1 });
  auth.init({ ...env, userDatabase: database, apiKeyDatabase: database });
  await database.syncSchema(collections);
  await auth.syncSchema?.();
}

const offlineStatement: D1PreparedStatement = {
  bind: () => offlineStatement,
  first: () => Promise.resolve(null),
  run: () => Promise.resolve({ results: [], success: true }),
  all: () => Promise.resolve({ results: [], success: true }),
  raw: () => Promise.resolve([]),
};

const offlineD1: D1Database = {
  prepare: () => offlineStatement,
  exec: () => Promise.resolve({ count: 0, duration: 0 }),
  batch: (statements) =>
    Promise.resolve(statements.map(() => ({ results: [], success: true }))),
};
