import 'server-only';
import type { PoolClient } from 'pg';
import { AccessError, type Player } from './auth';
import { clearConversation } from './conversations';
import { createSandbox, deleteSandbox, SandboxNotFoundError } from './daytona';
import { query, withUsageLock } from './database';
import { noteSavedVersion } from './game-files';
import { getLimits, getPartSeconds } from './settings';
import type { SandboxMode, UsageSummary } from './types';

/** What one build may still spend on AI. */
export interface Meter {
  remainingUsd: () => Promise<number>;
  charge: (usd: number) => Promise<void>;
}

/** Where a build continues in its next part. */
export type Stage = 'agent' | 'preview';

export type Outcome = 'ended' | 'failed' | 'provider-failed';

export interface Build {
  meter: Meter;
  /** Where to begin, or null for a new build. */
  stage: Stage | null;
  pause: (stage: Stage) => Promise<void>;
  /** Call when the build ends. A build is not counted if it failed before it cost anything, or if the AI provider broke it. */
  finish: (outcome: Outcome) => Promise<void>;
}

const RESETS = 'It resets at midnight UTC.';
const TODAY = "(now() AT TIME ZONE 'UTC')::date";
/** The browser asks for the next part at once, so a pause this long means the tab is gone. */
const PAUSE_SECONDS = 60;
const MAX_PARTS = 8;
const EMPTY_GAMES_KEPT = 3;
const BUSY = 'This game is already being built. Wait for it to finish.';
const NOT_PAUSED = 'This build cannot be continued. Send your message again.';

const limitReached = (what: string): AccessError => new AccessError(429, `${what} ${RESETS}`);

async function count(playerId: string, kind: 'build' | 'game', client?: PoolClient): Promise<number> {
  const [row] = await query(`SELECT count(*) AS n FROM usage WHERE day = ${TODAY} AND user_id = $1 AND kind = $2 AND parts > 0`, [playerId, kind], client);
  return Number(row?.n);
}

async function spentUsd(playerId: string, client?: PoolClient): Promise<{ player: number; total: number }> {
  const [row] = await query(
    `SELECT coalesce(sum(usd), 0) AS total, coalesce(sum(usd) FILTER (WHERE user_id = $1), 0) AS player FROM usage WHERE day = ${TODAY}`,
    [playerId],
    client,
  );
  return { player: Number(row?.player), total: Number(row?.total) };
}

async function remainingUsd(playerId: string): Promise<number> {
  const { usdPerUser, usdTotal } = getLimits();
  const spent = await spentUsd(playerId);
  return Math.max(0, Math.min(usdPerUser - spent.player, usdTotal - spent.total));
}

export async function summarizeUsage(playerId: string): Promise<UsageSummary> {
  const perDay = Math.floor(getLimits().buildsPerUser);
  const [usd, used] = await Promise.all([remainingUsd(playerId), count(playerId, 'build')]);
  return { buildsLeft: usd > 0 ? Math.max(0, perDay - used) : 0, buildsPerDay: perDay };
}

// --- Builds ------------------------------------------------------------------

/** A build's lease ends by itself, so a crashed server cannot block a game for good. */
const leaseSeconds = (): number => getPartSeconds() + 30;

function trackedBuild(playerId: string, id: unknown, stage: Stage | null): Build {
  return {
    stage,
    meter: {
      remainingUsd: () => remainingUsd(playerId),
      charge: async (usd) => {
        await query('UPDATE usage SET usd = usd + $1 WHERE id = $2', [usd, id]);
      },
    },
    pause: async (next) => {
      await query('UPDATE usage SET paused_at = $1, running_until = now() + make_interval(secs => $2) WHERE id = $3', [next, PAUSE_SECONDS, id]);
    },
    finish: async (outcome) => {
      if (outcome !== 'ended') await query('DELETE FROM usage WHERE id = $1 AND usd = 0', [id]);
      // With no parts the row still counts as money spent, but not as a build.
      const parts = outcome === 'provider-failed' ? '0' : 'parts';
      await query(`UPDATE usage SET running_until = NULL, paused_at = NULL, parts = ${parts} WHERE id = $1`, [id]);
    },
  };
}

/** Takes one build from today's allowance, or says why it cannot. */
export async function startBuild(player: Player, sandboxId: string): Promise<Build> {
  if (!player.limited) return startLocalBuild(sandboxId);
  const limits = getLimits();
  const id = await withUsageLock(async (client) => {
    const running = await query('SELECT user_id, sandbox_id FROM usage WHERE running_until > now()', [], client);
    if (running.some((build) => build.sandbox_id === sandboxId)) throw new AccessError(409, BUSY);
    if (running.some((build) => build.user_id === player.id)) {
      throw new AccessError(429, 'You already have a game being built. Wait for it to finish.');
    }
    if ((await count(player.id, 'build', client)) + 1 > limits.buildsPerUser) {
      throw limitReached(`You have used all ${Math.floor(limits.buildsPerUser)} of your builds for today.`);
    }
    const spent = await spentUsd(player.id, client);
    if (spent.player >= limits.usdPerUser) throw limitReached('You have used up your AI budget for today.');
    if (spent.total >= limits.usdTotal) throw limitReached('This studio has used up its AI budget for today.');
    if (running.length + 1 > limits.buildsAtOnce) {
      throw new AccessError(429, 'The studio is busy with other games. Try again in a few minutes.');
    }
    const [row] = await query(
      `INSERT INTO usage (user_id, kind, sandbox_id, running_until) VALUES ($1, 'build', $2, now() + make_interval(secs => $3)) RETURNING id`,
      [player.id, sandboxId, leaseSeconds()],
      client,
    );
    return row?.id;
  });
  return trackedBuild(player.id, id, null);
}

/** Picks up a paused build. It is still the same build, so it is not counted again. */
export async function continueBuild(player: Player, sandboxId: string): Promise<Build> {
  if (!player.limited) return continueLocalBuild(sandboxId);
  const [row] = await query(
    `UPDATE usage SET paused_at = NULL, parts = usage.parts + 1, running_until = now() + make_interval(secs => $1)
     FROM (SELECT id, paused_at FROM usage WHERE sandbox_id = $2 AND user_id = $3 AND paused_at IS NOT NULL
             AND running_until > now() AND parts < $4 LIMIT 1 FOR UPDATE) AS paused
     WHERE usage.id = paused.id RETURNING usage.id, paused.paused_at AS stage`,
    [leaseSeconds(), sandboxId, player.id, MAX_PARTS],
  );
  if (!row) throw new AccessError(409, NOT_PAUSED);
  return trackedBuild(player.id, row.id, row.stage as Stage);
}

/** Builds without login: nothing to count, but still one at a time for each game. */
const shared = globalThis as typeof globalThis & { __spawnBuilds?: Map<string, { stage: Stage | null; parts: number }> };
const localBuilds = (shared.__spawnBuilds ??= new Map());
const UNLIMITED: Meter = { remainingUsd: () => Promise.resolve(Infinity), charge: () => Promise.resolve() };

function localBuild(sandboxId: string, entry: { stage: Stage | null; parts: number }): Build {
  const { stage } = entry;
  entry.stage = null;
  localBuilds.set(sandboxId, entry);
  return {
    stage,
    meter: UNLIMITED,
    pause: (next) => {
      entry.stage = next;
      return Promise.resolve();
    },
    finish: () => {
      localBuilds.delete(sandboxId);
      return Promise.resolve();
    },
  };
}

function startLocalBuild(sandboxId: string): Build {
  const current = localBuilds.get(sandboxId);
  if (current && !current.stage) throw new AccessError(409, BUSY);
  return localBuild(sandboxId, { stage: null, parts: 1 });
}

function continueLocalBuild(sandboxId: string): Build {
  const current = localBuilds.get(sandboxId);
  if (!current?.stage || current.parts >= MAX_PARTS) throw new AccessError(409, NOT_PAUSED);
  return localBuild(sandboxId, { stage: current.stage, parts: current.parts + 1 });
}

// --- Games -------------------------------------------------------------------

/** Sandbox ids come from the browser, so check whose game it is. Someone else's looks like a missing one. */
export async function requireGame(player: Player, sandboxId: string): Promise<void> {
  if (!player.limited) return;
  const [row] = await query('SELECT version FROM games WHERE sandbox_id = $1 AND user_id = $2', [sandboxId, player.id]);
  if (!row) throw new SandboxNotFoundError(sandboxId);
  noteSavedVersion(sandboxId, Number(row.version));
}

/** Creates a sandbox that belongs to this player. Saved games are never deleted to make room. */
export async function createGame(player: Player): Promise<{ id: string; mode: SandboxMode }> {
  if (!player.limited) return createSandbox();
  const { newGamesPerUser, savedGamesPerUser } = getLimits();
  // Counted before the slow part, so that many requests at once cannot slip past the limit.
  const usageId = await withUsageLock(async (client) => {
    const [saved] = await query('SELECT count(*) AS n FROM games WHERE user_id = $1 AND files IS NOT NULL', [player.id], client);
    if (Number(saved?.n) >= savedGamesPerUser) {
      throw new AccessError(429, `You have ${Number(saved?.n)} saved games, which is as many as this studio keeps. Delete one in My Games first.`);
    }
    if ((await count(player.id, 'game', client)) + 1 > newGamesPerUser) {
      throw limitReached(`You have started all ${Math.floor(newGamesPerUser)} of your new games for today.`);
    }
    const [row] = await query("INSERT INTO usage (user_id, kind) VALUES ($1, 'game') RETURNING id", [player.id], client);
    return row?.id;
  });
  try {
    const sandbox = await createSandbox();
    await query('INSERT INTO games (sandbox_id, user_id) VALUES ($1, $2)', [sandbox.id, player.id]);
    await deleteEmptyGames(player);
    return sandbox;
  } catch (error) {
    await query('DELETE FROM usage WHERE id = $1', [usageId]);
    throw error;
  }
}

export async function deleteGame(player: Player, sandboxId: string): Promise<void> {
  await requireGame(player, sandboxId);
  await deleteSandbox(sandboxId).catch((error: unknown) => {
    if (!(error instanceof SandboxNotFoundError)) throw error;
  });
  await clearConversation(sandboxId);
  if (player.limited) await query('DELETE FROM games WHERE sandbox_id = $1', [sandboxId]);
}

/** Clears away sandboxes in which nothing was ever built. The newest may still be about to start. */
async function deleteEmptyGames(player: Player): Promise<void> {
  const rows = await query(
    `SELECT sandbox_id FROM (SELECT sandbox_id FROM games WHERE user_id = $1 AND files IS NULL ORDER BY created_at DESC OFFSET $2) AS old
     WHERE sandbox_id NOT IN (SELECT sandbox_id FROM usage WHERE running_until > now() AND sandbox_id IS NOT NULL)`,
    [player.id, EMPTY_GAMES_KEPT],
  );
  for (const row of rows) {
    const id = String(row.sandbox_id);
    // A game that could not be deleted keeps its row, so the next new game tries again.
    await deleteGame(player, id).catch((error: unknown) => console.warn(`Could not delete old sandbox ${id}`, error));
  }
}
