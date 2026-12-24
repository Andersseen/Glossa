import {
  ApiKeyAuthAdapter,
  CompositeAuthAdapter,
  UsersCollectionAuthAdapter,
} from '@forge-cms/auth';
import { D1DatabaseAdapter, type D1Database } from '@forge-cms/cloudflare';
import { InMemoryDatabaseAdapter } from '@forge-cms/db';
import { ForgeCmsRuntime } from '@forge-cms/runtime';
import { InMemoryStorageAdapter } from '@forge-cms/storage';

import { GlossaSsoAuthAdapter } from '../auth/glossa-sso-auth-adapter';
import { collections } from './collections';
import { registerCollectionsOffline } from './schema';

export { collections };

export type GlossaCmsEnv = {
  AUTH_SECRET?: string;
  BOOTSTRAP_ADMIN_KEY?: string;
  /** `true` only for the Playwright dev server; enables `POST /api/auth/test-seed`. Never set in production. */
  E2E_SEED_USERS?: string;
  DEV_AUTH_ISSUER?: string;
  DEV_AUTH_CLIENT_ID?: string;
  DEV_AUTH_CLIENT_SECRET?: string;
  DEV_AUTH_REDIRECT_URI?: string;
  DB?: D1Database;
};

type AuthEnv = GlossaCmsEnv & {
  userDatabase: D1DatabaseAdapter | InMemoryDatabaseAdapter;
  apiKeyDatabase: D1DatabaseAdapter | InMemoryDatabaseAdapter;
};

/**
 * Non-secret label on every Glossa-issued project access token (`glossa_<recordId>_<secret>`).
 * Distinct enough from `SSO_TOKEN_PREFIX` (`glossa_sso_...`, session-token.ts) that a real SSO
 * token is always claimed by `GlossaSsoAuthAdapter` first in the composite order below — an
 * expired/invalid SSO token falling through to `ApiKeyAuthAdapter`'s cheap format check is a
 * harmless extra lookup, never an authentication bypass (see composite-auth.spec.ts).
 */
export const PROJECT_TOKEN_PREFIX = 'glossa';

export type GlossaCmsRuntime = ForgeCmsRuntime<AuthEnv, typeof collections>;

let memoryRuntimeReady: Promise<GlossaCmsRuntime> | undefined;

/**
 * Ready runtimes by D1 binding, so a Worker instance builds one and reuses it. Holds the finished
 * runtime, never a pending promise: a Worker request cannot wait on work another request started.
 * Two cold requests may both build one (no network involved); a failed build is never stored.
 */
const d1Runtimes = new WeakMap<D1Database, GlossaCmsRuntime>();

const passwordAuthAdapters = new WeakMap<
  GlossaCmsRuntime,
  UsersCollectionAuthAdapter
>();

/**
 * DevAuth SSO is the primary login path; Forge local password auth remains a break-glass
 * fallback; `ApiKeyAuthAdapter` authenticates machine (`role: 'machine'`) callers of the machine
 * catalog API. `GlossaSsoAuthAdapter`'s `canHandleToken` (a `glossa_sso_...` prefix check),
 * `UsersCollectionAuthAdapter`'s (a signed `payload.signature` shape check), and
 * `ApiKeyAuthAdapter`'s (a `glossa_<id>_<secret>` shape check) cleanly discriminate the three
 * token formats, so `CompositeAuthAdapter` never needs route-level branching. Order matters only
 * for the SSO-prefix edge case documented at `PROJECT_TOKEN_PREFIX` — SSO is tried first.
 */
async function createCmsRuntime(env: GlossaCmsEnv): Promise<GlossaCmsRuntime> {
  const passwordAuth = new UsersCollectionAuthAdapter(
    env.DB ? {} : { devMode: true },
  );
  const auth = new CompositeAuthAdapter([
    new GlossaSsoAuthAdapter(),
    passwordAuth,
    new ApiKeyAuthAdapter({ prefix: PROJECT_TOKEN_PREFIX }),
  ]);
  const database = env.DB
    ? new D1DatabaseAdapter()
    : new InMemoryDatabaseAdapter();

  if (database instanceof D1DatabaseAdapter) {
    await registerCollectionsOffline(database, auth, env);
  }

  const runtime = new ForgeCmsRuntime<AuthEnv, typeof collections>({
    collections,
    adapters: { database, auth, storage: new InMemoryStorageAdapter() },
    env: { ...env, userDatabase: database, apiKeyDatabase: database },
  }).init();

  if (!env.DB) {
    await runtime.syncSchema();
  }

  passwordAuthAdapters.set(runtime, passwordAuth);
  return runtime;
}

/**
 * The password-auth adapter for direct use (login, bootstrap's `createUser`/`listUsers`) —
 * `runtime.adapters.auth` is a `CompositeAuthAdapter` once DevAuth SSO is wired in, and
 * `CompositeAuthAdapter` deliberately exposes only the common `AuthAdapter` surface, not each child
 * adapter's own extra methods. Returns the very instance inside the composite: it already knows its
 * internal bootstrap table, whereas a fresh one would inspect the schema on its first `createUser`.
 * A runtime assembled elsewhere (tests) gets a new adapter bound to the same database and secret.
 */
export function getPasswordAuthAdapter(
  runtime: GlossaCmsRuntime,
): UsersCollectionAuthAdapter {
  const existing = passwordAuthAdapters.get(runtime);

  if (existing) {
    return existing;
  }

  const env = runtime.config.env;

  if (!env) {
    throw new Error('CMS runtime has no environment configured.');
  }

  const adapter = env.DB
    ? new UsersCollectionAuthAdapter()
    : new UsersCollectionAuthAdapter({ devMode: true });

  return adapter.init(env);
}

/**
 * The API-key adapter for direct use (project token create/list/get/revoke/delete) — same
 * rationale as `getPasswordAuthAdapter`: `CompositeAuthAdapter` deliberately exposes only the
 * common `AuthAdapter` surface, not each child adapter's own extra methods, so this builds a
 * fresh `ApiKeyAuthAdapter` bound to the exact same `apiKeyDatabase` the runtime already uses.
 */
export function getProjectApiKeyAdapter(
  runtime: GlossaCmsRuntime,
): ApiKeyAuthAdapter {
  const env = runtime.config.env;

  if (!env) {
    throw new Error('CMS runtime has no environment configured.');
  }

  return new ApiKeyAuthAdapter({ prefix: PROJECT_TOKEN_PREFIX }).init(env);
}

/**
 * The runtime for this environment. With D1 it never reads or changes the schema: tables are created
 * by the deploy step (`pnpm schema:sync`). Without D1 (`pnpm dev`, tests) it is an in-memory store.
 */
export async function getCmsRuntime(
  env: GlossaCmsEnv = {},
): Promise<GlossaCmsRuntime> {
  if (!env.DB) {
    memoryRuntimeReady ??= createCmsRuntime(env);
    return memoryRuntimeReady;
  }

  const existing = d1Runtimes.get(env.DB);

  if (existing) {
    return existing;
  }

  const runtime = await createCmsRuntime(env);
  d1Runtimes.set(env.DB, runtime);
  return runtime;
}
