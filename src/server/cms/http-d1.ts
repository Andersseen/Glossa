import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
} from '@forge-cms/cloudflare';

export type HttpD1Options = {
  accountId: string | undefined;
  apiToken: string | undefined;
  databaseId: string | undefined;
  fetch?: typeof globalThis.fetch;
};

type Statement = { sql: string; params: unknown[] };

/**
 * A D1 database reached through Cloudflare's REST API, for the deploy step that runs outside a
 * Worker (`scripts/sync-schema.mjs`). Needs an API token with the "D1 Edit" permission. Not for
 * serving requests: the Worker uses its own binding.
 */
export function createHttpD1(options: HttpD1Options): D1Database {
  const { accountId, apiToken, databaseId } = options;
  const send = options.fetch ?? globalThis.fetch;

  if (!accountId || !apiToken || !databaseId) {
    throw new Error(
      'CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and the DB binding in wrangler.jsonc are required.',
    );
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;
  const statements = new WeakMap<D1PreparedStatement, Statement>();

  async function query(
    body: Statement | { batch: Statement[] },
  ): Promise<D1Result<never>[]> {
    const response = await send(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as {
      success?: boolean;
      errors?: { message?: string }[];
      result?: D1Result<never>[];
    } | null;

    if (!response.ok || !payload?.success || !payload.result) {
      const detail = payload?.errors?.map(({ message }) => message).join('; ');
      const hint =
        response.status === 401 || response.status === 403
          ? ' The API token needs the "D1 Edit" permission.'
          : '';
      throw new Error(
        `D1 query failed (HTTP ${response.status}): ${detail || 'no details'}.${hint}`,
      );
    }

    return payload.result;
  }

  async function one(statement: Statement): Promise<D1Result<never>> {
    const [result] = await query(statement);

    if (!result) {
      throw new Error('D1 returned no result for the query.');
    }

    return result;
  }

  function prepare(sql: string, params: unknown[] = []): D1PreparedStatement {
    const statement = { sql, params };
    const prepared: D1PreparedStatement = {
      bind: (...values) => prepare(sql, values),
      all: () => one(statement),
      run: () => one(statement),
      first: async <T>(column?: string) => {
        const row = (await one(statement)).results[0] as
          Record<string, unknown> | undefined;
        return ((column === undefined ? row : row?.[column]) ??
          null) as T | null;
      },
      raw: async <T>() =>
        (await one(statement)).results.map((row) => Object.values(row) as T),
    };
    statements.set(prepared, statement);
    return prepared;
  }

  return {
    prepare: (sql) => prepare(sql),
    exec: async (sql) => {
      const results = await query({ sql, params: [] });
      return { count: results.length, duration: 0 };
    },
    batch: (prepared) =>
      query({
        batch: prepared.map((item) => {
          const statement = statements.get(item);

          if (!statement) {
            throw new Error('Statement was not prepared by this database.');
          }

          return statement;
        }),
      }),
  };
}
