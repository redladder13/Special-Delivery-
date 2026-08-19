import 'server-only';
import postgres from 'postgres';

/**
 * A single pooled connection, reused across hot reloads in dev.
 *
 * All application data access goes through here, from server code only. The
 * browser never talks to Postgres, which is why RLS is default-deny rather
 * than a set of per-table policies.
 */
declare global {
  // eslint-disable-next-line no-var
  var __sdSql: postgres.Sql | undefined;
}

type Pool = postgres.Sql;

function create(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env.local and point it at your Postgres instance.',
    );
  }
  return postgres(url, {
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    idle_timeout: 20,
    prepare: false, // pgbouncer-friendly (Supabase transaction pooler)
    onnotice: () => {},
  });
}

function pool(): Pool {
  if (!globalThis.__sdSql) {
    const created = create();
    // In production a module-level cache is enough; in dev this also survives
    // hot reloads, which would otherwise leak a pool per edit.
    globalThis.__sdSql = created;
  }
  return globalThis.__sdSql;
}

/**
 * The connection is created on first query, not on import.
 *
 * `next build` imports every route module to collect page data, so connecting
 * eagerly would make a build fail on any machine without DATABASE_URL — a CI
 * box, or a Vercel build step where the variable is only present at runtime.
 */
export const sql: Pool = new Proxy((() => {}) as unknown as Pool, {
  apply(_target, _thisArg, args: unknown[]) {
    return (pool() as unknown as (...a: unknown[]) => unknown)(...args);
  },
  get(_target, property, receiver) {
    return Reflect.get(pool() as object, property, receiver);
  },
  has(_target, property) {
    return Reflect.has(pool() as object, property);
  },
});

/**
 * Query handle accepted by helpers that must work both standalone and inside a
 * transaction. postgres.js types `Sql` and `TransactionSql` as siblings rather
 * than one extending the other, so `db` is the pool handle presented in the
 * shape both share. This is the only cast; helpers just take `Db`.
 */
export type Db = postgres.TransactionSql<Record<string, never>>;
export const db = sql as unknown as Db;
