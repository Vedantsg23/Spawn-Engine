import 'server-only';
import { AccessError, type Player } from './auth';
import { createSandbox, deleteSandbox, SandboxNotFoundError } from './daytona';
import { database } from './database';
import { getLimits } from './settings';
import type { SandboxMode, UsageSummary } from './types';

/** What one build may still spend on AI. */
export interface Meter {
  remainingUsd: () => number;
  charge: (usd: number) => void;
}

const UNLIMITED: Meter = { remainingUsd: () => Infinity, charge: () => undefined };
const RESETS = 'It resets at midnight UTC.';

interface RunningBuild {
  sandboxId: string;
  playerId: string;
}

// The app runs as one process, so this is enough to keep builds from overlapping.
const shared = globalThis as typeof globalThis & { __spawnBuilds?: Set<RunningBuild> };
const running = (shared.__spawnBuilds ??= new Set());

const today = (): string => new Date().toISOString().slice(0, 10);

function count(playerId: string, kind: 'build' | 'game'): number {
  const row = database().prepare('SELECT COUNT(*) AS n FROM usage WHERE day = ? AND user_id = ? AND kind = ?').get(today(), playerId, kind);
  return Number(row?.n ?? 0);
}

function spentUsd(playerId?: string): number {
  const row =
    playerId === undefined
      ? database().prepare('SELECT SUM(usd) AS usd FROM usage WHERE day = ?').get(today())
      : database().prepare('SELECT SUM(usd) AS usd FROM usage WHERE day = ? AND user_id = ?').get(today(), playerId);
  return Number(row?.usd ?? 0);
}

function record(playerId: string, kind: 'build' | 'game'): number | bigint {
  return database().prepare('INSERT INTO usage (user_id, day, kind) VALUES (?, ?, ?)').run(playerId, today(), kind).lastInsertRowid;
}

function remainingUsd(playerId: string): number {
  const { usdPerUser, usdTotal } = getLimits();
  return Math.max(0, Math.min(usdPerUser - spentUsd(playerId), usdTotal - spentUsd()));
}

export function summarizeUsage(playerId: string): UsageSummary {
  const { buildsPerUser } = getLimits();
  const left = remainingUsd(playerId) > 0 ? Math.max(0, Math.floor(buildsPerUser) - count(playerId, 'build')) : 0;
  return { buildsLeft: left, buildsPerDay: Math.floor(buildsPerUser) };
}

export interface Build {
  meter: Meter;
  /** Call once, when the build ends. A build that failed before it cost anything is not counted. */
  finish: (failed: boolean) => void;
}

/** Takes one build from today's allowance, or says why it cannot. */
export function startBuild(player: Player, sandboxId: string): Build {
  const builds = [...running];
  if (builds.some((build) => build.sandboxId === sandboxId)) {
    throw new AccessError(409, 'This game is already being built. Wait for it to finish.');
  }
  const entry: RunningBuild = { sandboxId, playerId: player.id };
  if (!player.limited) {
    running.add(entry);
    return { meter: UNLIMITED, finish: () => running.delete(entry) };
  }

  const limits = getLimits();
  if (builds.some((build) => build.playerId === player.id)) {
    throw new AccessError(429, 'You already have a game being built. Wait for it to finish.');
  }
  if (count(player.id, 'build') + 1 > limits.buildsPerUser) {
    throw new AccessError(429, `You have used all ${Math.floor(limits.buildsPerUser)} of your builds for today. ${RESETS}`);
  }
  if (spentUsd(player.id) >= limits.usdPerUser) throw new AccessError(429, `You have used up your AI budget for today. ${RESETS}`);
  if (spentUsd() >= limits.usdTotal) throw new AccessError(429, `This studio has used up its AI budget for today. ${RESETS}`);
  if (builds.length + 1 > limits.buildsAtOnce) {
    throw new AccessError(429, 'The studio is busy with other games. Try again in a few minutes.');
  }

  const id = record(player.id, 'build');
  running.add(entry);
  return {
    meter: {
      remainingUsd: () => remainingUsd(player.id),
      charge: (usd) => {
        database().prepare('UPDATE usage SET usd = usd + ? WHERE id = ?').run(usd, id);
      },
    },
    finish: (failed) => {
      running.delete(entry);
      if (failed) database().prepare('DELETE FROM usage WHERE id = ? AND usd = 0').run(id);
    },
  };
}

// --- Games -------------------------------------------------------------------

/** Sandbox ids come from the browser, so check whose game it is. Someone else's looks like a missing one. */
export function requireGame(player: Player, sandboxId: string): void {
  if (!player.limited) return;
  const row = database().prepare('SELECT 1 FROM games WHERE sandbox_id = ? AND user_id = ?').get(sandboxId, player.id);
  if (!row) throw new SandboxNotFoundError(sandboxId);
}

/** Creates a sandbox that belongs to this player, and retires their oldest ones. */
export async function createGame(player: Player): Promise<{ id: string; mode: SandboxMode }> {
  if (!player.limited) return createSandbox();
  const { newGamesPerUser, savedGamesPerUser } = getLimits();
  if (count(player.id, 'game') + 1 > newGamesPerUser) {
    throw new AccessError(429, `You have started all ${Math.floor(newGamesPerUser)} of your new games for today. ${RESETS}`);
  }
  // Counted before the slow part, so that many requests at once cannot slip past the limit.
  const usageId = record(player.id, 'game');
  try {
    const sandbox = await createSandbox();
    database().prepare('INSERT INTO games (sandbox_id, user_id, created_at) VALUES (?, ?, ?)').run(sandbox.id, player.id, Date.now());
    await retireOldGames(player, savedGamesPerUser);
    return sandbox;
  } catch (error) {
    database().prepare('DELETE FROM usage WHERE id = ?').run(usageId);
    throw error;
  }
}

export async function deleteGame(player: Player, sandboxId: string): Promise<void> {
  requireGame(player, sandboxId);
  await deleteSandbox(sandboxId).catch((error: unknown) => {
    if (!(error instanceof SandboxNotFoundError)) throw error;
  });
  if (player.limited) database().prepare('DELETE FROM games WHERE sandbox_id = ?').run(sandboxId);
}

async function retireOldGames(player: Player, keep: number): Promise<void> {
  const rows = database()
    .prepare('SELECT sandbox_id FROM games WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?')
    .all(player.id, Math.floor(keep));
  for (const row of rows) {
    const id = String(row.sandbox_id);
    if ([...running].some((build) => build.sandboxId === id)) continue;
    // A game that could not be deleted keeps its row, so the next new game tries again.
    await deleteGame(player, id).catch((error: unknown) => console.warn(`Could not delete old sandbox ${id}`, error));
  }
}
