import { fileURLToPath } from 'node:url';

import type { D1Database, D1PreparedStatement } from '@forge-cms/cloudflare';
import { getPlatformProxy } from 'wrangler';

const WRANGLER_CONFIG = fileURLToPath(
  new URL('../../../wrangler.jsonc', import.meta.url),
);

/** Long enough for Forge's signing-secret check; signs nothing outside a test run. */
export const TEST_AUTH_SECRET = 'test-only-auth-secret-of-32-bytes-or-more';

export type LocalD1 = {
  db: D1Database;
  /** SQL of every round trip since the last `reset()`; a `batch()` is one entry. */
  queries: string[];
  /** Delay added to every round trip, to stand in for the network between a Worker and D1. */
  setLatency(milliseconds: number): void;
  reset(): void;
  dispose(): Promise<void>;
};

/**
 * A real D1 engine (the one Wrangler runs locally), empty, never persisted and never remote, whose
 * round trips are recorded. Use it where `InMemoryDatabaseAdapter` cannot prove the point: query
 * counts and genuinely concurrent writes.
 */
export async function createLocalD1(): Promise<LocalD1> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath: WRANGLER_CONFIG,
    persist: false,
    remoteBindings: false,
  });
  const queries: string[] = [];
  const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  let latency = 0;

  async function roundTrip<T>(sql: string, run: () => Promise<T>): Promise<T> {
    queries.push(sql);
    if (latency > 0) {
      await new Promise((resolve) => setTimeout(resolve, latency));
    }
    return run();
  }

  function wrap(
    sql: string,
    statement: D1PreparedStatement,
  ): D1PreparedStatement {
    const wrapped: D1PreparedStatement = {
      bind: (...values) => wrap(sql, statement.bind(...values)),
      // D1 rejects an explicit `undefined` column name, so only forward one that was given.
      first: (column?: string) =>
        roundTrip(sql, () =>
          column === undefined ? statement.first() : statement.first(column),
        ),
      run: () => roundTrip(sql, () => statement.run()),
      all: () => roundTrip(sql, () => statement.all()),
      raw: () => roundTrip(sql, () => statement.raw()),
    } as D1PreparedStatement;
    originals.set(wrapped, statement);
    return wrapped;
  }

  const real = proxy.env.DB;

  return {
    db: {
      prepare: (sql) => wrap(sql, real.prepare(sql)),
      exec: (sql) => roundTrip(sql, () => real.exec(sql)),
      batch: (statements) =>
        roundTrip('BATCH', () =>
          real.batch(
            statements.map(
              (statement) => originals.get(statement) ?? statement,
            ),
          ),
        ),
    },
    queries,
    setLatency: (milliseconds) => {
      latency = milliseconds;
    },
    reset: () => {
      queries.length = 0;
    },
    dispose: () => proxy.dispose(),
  };
}
