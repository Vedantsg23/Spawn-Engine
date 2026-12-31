import 'server-only';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { getAgentConfig } from './agent';
import { AccessError, getAuth, type Player } from './auth';
import { loadConversation } from './conversations';
import { listSandboxFiles, openPreview, restoreSandbox, SandboxNotFoundError } from './daytona';
import { query } from './database';
import { loadSavedFiles, noteSavedVersion } from './game-files';
import { bundleMockSandbox, getMockSandbox } from './mock-sandbox';
import { normalizeSandboxPath } from './paths';
import { getAccessMode } from './settings';
import { readStarterGame, readTemplateFiles } from './template';
import { findTypeErrors } from './typecheck';
import type { OpenedGame, SavedGame, SavedMessage } from './types';
import { requireGame } from './usage';

/** Games that stay in the database after their sandbox is gone, and the public links to them. */

const MAIN = 'src/game/main.ts';
const MAX_MESSAGES = 60;
const MAX_TITLE = 60;

const shorten = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text);
const cleanTitle = (text: string): string => shorten(text.replace(/\s+/g, ' ').trim(), MAX_TITLE);

// --- Saving ------------------------------------------------------------------

/** Overlays that say how a round went, rather than what the game is called. */
const RESULT = /\b(over|up|win|won|wins|lost|lose|paused?|complete[d]?|cleared|crash(ed)?|victory|defeat(ed)?|again|finish(ed)?|failed|dead|died|destroyed|wrecked|results?|ready|level|round|wave|new)\b/i;

/** Finds the name on the start overlay. The agent usually says it in its answer too, which settles any doubt. */
function findTitle(source: string, answer: string): string | null {
  const titles = [...source.matchAll(/\btitle:\s*(?:'((?:[^'\\\n]|\\.)+)'|"((?:[^"\\\n]|\\.)+)"|`([^`$\\]+)`)/g)]
    .map((match) => cleanTitle((match[1] ?? match[2] ?? match[3] ?? '').replace(/\\(.)/g, '$1')))
    .filter((title) => title !== '');
  const spoken = answer.toLowerCase();
  const inBold = titles.find((title) => spoken.includes(`**${title.toLowerCase()}**`));
  return inBold ?? titles.find((title) => spoken.includes(title.toLowerCase()) && !RESULT.test(title)) ?? titles.findLast((title) => !RESULT.test(title)) ?? null;
}

function textOf(message: SavedMessage | undefined): string {
  return message?.parts.map((part) => (part.type === 'text' ? part.text : '')).join('') ?? '';
}

interface FinishedPart {
  /** Null when this carries on an earlier part of the same build. */
  prompt: string | null;
  answer: SavedMessage;
  /** True when the game compiled and its preview is up. */
  isLive: boolean;
}

/** Keeps the files and the chat after each part of a build, whether or not it went well. */
export async function saveBuild(sandboxId: string, { prompt, answer, isLive }: FinishedPart): Promise<void> {
  const [row] = await query('SELECT title, prompt, chat, playable, share_id FROM games WHERE sandbox_id = $1', [sandboxId]);
  if (!row) return;
  const files = new Map((await listSandboxFiles(sandboxId)).map((file) => [file.path, file.content]));
  if (files.size === 0) return;
  const version = (await versionOf(sandboxId)) ?? 0;

  const chat = parseChat(row.chat);
  const last = chat.at(-1);
  if (prompt !== null) chat.push({ role: 'user', parts: [{ type: 'text', text: prompt }] });
  if (prompt === null && last?.role === 'assistant') chat.splice(-1, 1, { ...answer, parts: [...last.parts, ...answer.parts] });
  else chat.push(answer);

  const firstPrompt = typeof row.prompt === 'string' ? row.prompt : (prompt ?? '');
  // The name is settled by the first version that works. After that it only changes when the person renames it.
  const found = !row.playable && isLive ? findTitle(files.get(MAIN) ?? '', textOf(chat.at(-1))) : null;
  const title = found ?? row.title ?? (cleanTitle(firstPrompt) || 'Untitled game');
  await query(
    `UPDATE games SET title = $2, prompt = $3, files = $4, version = $5, chat = $6, playable = playable OR $7, updated_at = now() WHERE sandbox_id = $1`,
    [sandboxId, title, forText(firstPrompt), JSON.stringify([...files]), version, JSON.stringify(chat.slice(-MAX_MESSAGES)), isLive],
  );
  noteSavedVersion(sandboxId, version);

  // A share link keeps playing the last version that works.
  if (isLive && row.share_id) {
    const html = await packForSharing(files).catch((error: unknown) => console.warn('Could not update a shared game', error));
    if (html) await query('UPDATE games SET share_html = $2 WHERE sandbox_id = $1 AND share_id IS NOT NULL', [sandboxId, html]);
  }
}

/** Postgres text cannot hold a NUL. */
const forText = (text: string): string => text.replaceAll('\0', '');

async function versionOf(sandboxId: string): Promise<number | undefined> {
  return sandboxId.startsWith('mock-') ? (await getMockSandbox(sandboxId))?.version : undefined;
}

function parseChat(value: unknown): SavedMessage[] {
  return typeof value === 'string' ? (JSON.parse(value) as SavedMessage[]) : [];
}

// --- Rescue ------------------------------------------------------------------

/**
 * Saves games that were built but never saved, because they are older than My Games or because the
 * server died. The sandbox is used if it still exists, and otherwise the files that the agent wrote
 * are taken from its conversation.
 */
export async function rescueGames(player?: Player): Promise<void> {
  const rows = await query(
    `SELECT sandbox_id FROM games WHERE files IS NULL AND ($1::text IS NULL OR user_id = $1)
       AND sandbox_id NOT IN (SELECT sandbox_id FROM usage WHERE running_until > now() AND sandbox_id IS NOT NULL)
     ORDER BY created_at DESC LIMIT 50`,
    [player?.id ?? null],
  );
  for (const row of rows) {
    const id = String(row.sandbox_id);
    await rescueGame(id).catch((error: unknown) => console.warn(`Could not save the earlier game ${id}`, error));
  }
}

async function rescueGame(id: string): Promise<void> {
  const conversation = await loadConversation(id);
  const sandbox = id.startsWith('mock-') ? await getMockSandbox(id) : undefined;
  const files = sandbox?.files.size ? sandbox.files : await replayWrites(conversation);
  const main = files?.get(MAIN);
  if (!files || !main || main === (await readStarterGame())) return;

  const chat = readGeminiChat(conversation);
  const prompt = textOf(chat[0]);
  const title = (findTitle(main, textOf(chat[1])) ?? cleanTitle(prompt)) || 'Untitled game';
  const playable = (await bundleMockSandbox({ files })).ok && findTypeErrors(files).length === 0;
  await query(
    'UPDATE games SET title = $2, prompt = $3, files = $4, version = $5, chat = $6, playable = $7 WHERE sandbox_id = $1 AND files IS NULL',
    [id, title, forText(prompt), JSON.stringify([...files]), sandbox?.version ?? 1, JSON.stringify(chat), playable],
  );
  console.info(`Saved the earlier game "${title}" from ${sandbox?.files.size ? 'its sandbox' : 'its conversation'}, playable: ${playable}`);
}

/** Repeats every write_file call of a saved conversation on top of the template. Works for all AI providers. */
async function replayWrites(conversation: unknown): Promise<Map<string, string> | null> {
  const writes: { path: string; content: string }[] = [];
  const visit = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return;
    if (Reflect.get(value, 'name') === 'write_file') {
      const raw: unknown = Reflect.get(value, 'arguments') ?? Reflect.get(value, 'input');
      const input = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { path?: unknown; content?: unknown } | undefined;
      if (typeof input?.path === 'string' && typeof input.content === 'string') writes.push({ path: normalizeSandboxPath(input.path), content: input.content });
      return;
    }
    for (const child of Object.values(value)) visit(child);
  };
  visit(conversation);
  if (writes.length === 0) return null;
  return new Map([...(await readTemplateFiles()), ...writes].map((file) => [file.path, file.content]));
}

/** The first request and the last answer. Other steps can be notes between the studio and the model. */
function readGeminiChat(conversation: unknown): SavedMessage[] {
  const { provider, steps } = (conversation ?? {}) as { provider?: string; steps?: { type: string; content?: { text?: string }[] }[] };
  if (provider !== 'gemini' || !Array.isArray(steps)) return [];
  const read = (step: (typeof steps)[number] | undefined): string => step?.content?.map((part) => part.text ?? '').join('') ?? '';
  const request = read(steps.find((step) => step.type === 'user_input'));
  const answer = read(steps.findLast((step) => step.type === 'model_output' && read(step).trim() !== ''));
  return request && answer
    ? [
        { role: 'user', parts: [{ type: 'text', text: request }] },
        { role: 'assistant', parts: [{ type: 'text', text: answer }] },
      ]
    : [];
}

// --- My Games ----------------------------------------------------------------

export async function listGames(player: Player): Promise<SavedGame[]> {
  if (!player.limited) return [];
  await rescueGames(player);
  const rows = await query(
    'SELECT sandbox_id, title, prompt, updated_at, playable, share_id FROM games WHERE user_id = $1 AND files IS NOT NULL ORDER BY updated_at DESC',
    [player.id],
  );
  return rows.map((row) => ({
    id: String(row.sandbox_id),
    title: String(row.title),
    prompt: String(row.prompt),
    updatedAt: (row.updated_at as Date).toISOString(),
    playable: row.playable === true,
    shareId: typeof row.share_id === 'string' ? row.share_id : null,
  }));
}

export async function openGame(player: Player, sandboxId: string): Promise<OpenedGame> {
  await requireGame(player, sandboxId);
  if (!player.limited) throw new AccessError(403, NEEDS_LOGIN);
  const [row] = await query('SELECT chat, playable, share_id FROM games WHERE sandbox_id = $1 AND files IS NOT NULL', [sandboxId]);
  if (!row) throw new SandboxNotFoundError(sandboxId);
  let id = sandboxId;
  let previewUrl: string;
  try {
    previewUrl = await openPreview(id);
  } catch (error) {
    const saved = error instanceof SandboxNotFoundError ? await loadSavedFiles(id) : null;
    if (!saved) throw error;
    // A Daytona sandbox that was deleted. The game carries on in the browser, under a new id.
    id = await restoreSandbox(saved.files);
    await query('UPDATE conversations SET sandbox_id = $2 WHERE sandbox_id = $1', [sandboxId, id]);
    await query('UPDATE games SET sandbox_id = $2 WHERE sandbox_id = $1', [sandboxId, id]);
    previewUrl = await openPreview(id);
  }
  return {
    sandbox: { id, mode: id.startsWith('mock-') ? 'mock' : 'daytona', ...getAgentConfig(), previewUrl },
    files: await listSandboxFiles(id),
    messages: parseChat(row.chat),
    playable: row.playable === true,
    shareId: typeof row.share_id === 'string' ? row.share_id : null,
  };
}

const NEEDS_LOGIN = 'Saving and sharing games needs GitHub sign-in, which this studio has not set up.';

export async function renameGame(player: Player, sandboxId: string, name: string): Promise<string> {
  await requireGame(player, sandboxId);
  const title = cleanTitle(forText(name));
  if (title) await query('UPDATE games SET title = $2 WHERE sandbox_id = $1', [sandboxId, title]);
  return title;
}

// --- Sharing -----------------------------------------------------------------

/** Lets a shared game run, but not load or send anything. Games have no files on other servers. */
const GAME_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: data:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src data: blob:; worker-src blob: data:; base-uri 'none'; form-action 'none'";

async function packForSharing(files: Map<string, string>): Promise<Buffer> {
  const bundle = await bundleMockSandbox({ files });
  if (!bundle.ok) throw new AccessError(409, `This game cannot be shared yet, because it does not compile: ${bundle.errors[0] ?? 'unknown error'}`);
  const policy = `<meta http-equiv="Content-Security-Policy" content="${GAME_POLICY}">`;
  // Right at the start, because the policy only covers what comes after it.
  const html = bundle.html.replace(/^\s*(<!doctype[^>]*>)?/i, (doctype) => `${doctype}${policy}`);
  return promisify(gzip)(html);
}

/** Turns the public link on or off. A link that was turned off never works again. */
export async function shareGame(player: Player, sandboxId: string, isShared: boolean): Promise<string | null> {
  await requireGame(player, sandboxId);
  if (!player.limited) throw new AccessError(403, NEEDS_LOGIN);
  if (!isShared) {
    await query('UPDATE games SET share_id = NULL, share_html = NULL WHERE sandbox_id = $1', [sandboxId]);
    return null;
  }
  const [row] = await query('SELECT share_id, playable FROM games WHERE sandbox_id = $1', [sandboxId]);
  if (typeof row?.share_id === 'string') return row.share_id;
  const saved = row?.playable ? await loadSavedFiles(sandboxId) : null;
  if (!saved) throw new AccessError(409, 'This game is not finished yet. Build it first, then share it.');
  const html = await packForSharing(saved.files);
  const [shared] = await query(
    `UPDATE games SET share_html = $2, share_id = coalesce(share_id, $3) WHERE sandbox_id = $1 RETURNING share_id`,
    [sandboxId, html, randomBytes(12).toString('base64url')],
  );
  return typeof shared?.share_id === 'string' ? shared.share_id : null;
}

/** For anyone with the link, signed in or not. Gives away nothing about the owner. */
async function findShared(shareId: string, columns: 'title' | 'share_html'): Promise<unknown> {
  if (getAccessMode() !== 'login' || !/^[\w-]{16}$/.test(shareId)) return null;
  await getAuth(); // Creates the tables if this is the first visit.
  const [row] = await query(`SELECT ${columns} FROM games WHERE share_id = $1`, [shareId]);
  return row?.[columns] ?? null;
}

export async function getSharedTitle(shareId: string): Promise<string | null> {
  const title = await findShared(shareId, 'title');
  return title === null ? null : String(title);
}

export async function getSharedHtml(shareId: string): Promise<string | null> {
  const packed = await findShared(shareId, 'share_html');
  return Buffer.isBuffer(packed) ? (await promisify(gunzip)(packed)).toString('utf8') : null;
}
