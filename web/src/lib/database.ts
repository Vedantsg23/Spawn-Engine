import 'server-only';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** `games` says whose sandbox is whose. `usage` has one row per build and per new game. */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS github_logins (
    github_id TEXT PRIMARY KEY,
    login TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS games (
    sandbox_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS games_by_user ON games (user_id, created_at);
  CREATE TABLE IF NOT EXISTS usage (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL,
    day TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('build', 'game')),
    usd REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS usage_by_day ON usage (day, user_id, kind);
`;

const shared = globalThis as typeof globalThis & { __spawnDatabase?: DatabaseSync };

/** Accounts, game owners and usage. Opened on first use, so Mock Mode without login never creates it. */
export function database(): DatabaseSync {
  if (shared.__spawnDatabase) return shared.__spawnDatabase;
  const folder = path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || '.data');
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(path.join(folder, 'spawnengine.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  shared.__spawnDatabase = db;
  return db;
}
