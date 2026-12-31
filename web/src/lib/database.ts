import 'server-only';
import { attachDatabasePool } from '@vercel/functions';
import { Pool, type PoolClient } from 'pg';

/**
 * `games` says whose sandbox is whose, and holds a copy of the game once something was built. Its `share_html`
 * is what a share link plays. `usage` has one row per build and per new game, and also
 * tracks running builds, because on Vercel two requests can land on two different servers.
 */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS github_logins (
    github_id text PRIMARY KEY,
    login text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS games (
    sandbox_id text PRIMARY KEY,
    user_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE INDEX IF NOT EXISTS games_by_user ON games (user_id, created_at);
  CREATE TABLE IF NOT EXISTS usage (
    id bigserial PRIMARY KEY,
    user_id text NOT NULL,
    day date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
    kind text NOT NULL CHECK (kind IN ('build', 'game')),
    usd double precision NOT NULL DEFAULT 0,
    sandbox_id text,
    running_until timestamptz,
    paused_at text CHECK (paused_at IN ('agent', 'preview')),
    parts integer NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS usage_by_day ON usage (day, user_id, kind);
  CREATE INDEX IF NOT EXISTS usage_running ON usage (running_until) WHERE running_until IS NOT NULL;
  CREATE TABLE IF NOT EXISTS conversations (
    sandbox_id text PRIMARY KEY,
    state text NOT NULL
  );
  ALTER TABLE games
    ADD COLUMN IF NOT EXISTS title text,
    ADD COLUMN IF NOT EXISTS prompt text,
    ADD COLUMN IF NOT EXISTS files text,
    ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS chat text,
    ADD COLUMN IF NOT EXISTS playable boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    ADD COLUMN IF NOT EXISTS share_id text,
    ADD COLUMN IF NOT EXISTS share_html bytea;
  CREATE UNIQUE INDEX IF NOT EXISTS games_by_share ON games (share_id);
`;
const SCHEMA_VERSION = 2;

// Any two numbers, as long as nothing else in this database locks on them.
const MIGRATION_LOCK = 730_001;
const USAGE_LOCK = 730_002;

const shared = globalThis as typeof globalThis & { __spawnPool?: Pool };

export function pool(): Pool {
  if (shared.__spawnPool) return shared.__spawnPool;
  // The strictest mode, which `pg` already uses for all of these. Naming it avoids a warning in every server's log.
  const connectionString = process.env.DATABASE_URL?.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|$)/, '$1verify-full');
  const created = new Pool({ connectionString, max: 5, idleTimeoutMillis: 5000 });
  created.on('error', (error) => console.warn('A database connection was lost', error));
  // Closes idle connections before Vercel pauses the server.
  if (process.env.VERCEL) attachDatabasePool(created);
  shared.__spawnPool = created;
  return created;
}

export type Row = Record<string, unknown>;

export async function query(sql: string, values: unknown[] = [], client: Pool | PoolClient = pool()): Promise<Row[]> {
  return (await client.query<Row>(sql, values)).rows;
}

async function withLock<T>(lock: number, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [lock]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Runs a check and the write that depends on it as one step, so parallel requests cannot slip past a limit. */
export function withUsageLock<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  return withLock(USAGE_LOCK, work);
}

/** Creates or updates the tables on first use, and says if it did. `migrateAccounts` adds the ones that Better Auth needs. */
export async function prepareDatabase(migrateAccounts: () => Promise<void>): Promise<boolean> {
  const readVersion = async (client: Pool | PoolClient): Promise<number> => {
    const [table] = await query("SELECT to_regclass('spawnengine_schema') IS NOT NULL AS ready", [], client);
    if (!table?.ready) return 0;
    const [row] = await query('SELECT max(version) AS version FROM spawnengine_schema', [], client);
    return Number(row?.version ?? 0);
  };
  if ((await readVersion(pool())) >= SCHEMA_VERSION) return false;
  return withLock(MIGRATION_LOCK, async (client) => {
    if ((await readVersion(client)) >= SCHEMA_VERSION) return false;
    await migrateAccounts();
    await client.query(SCHEMA);
    await client.query('CREATE TABLE IF NOT EXISTS spawnengine_schema (version integer PRIMARY KEY)');
    await client.query('INSERT INTO spawnengine_schema VALUES ($1)', [SCHEMA_VERSION]);
    return true;
  });
}
