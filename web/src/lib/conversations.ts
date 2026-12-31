import 'server-only';
import { query } from './database';
import { getAccessMode } from './settings';

/** What the model has to be sent again to remember a game's chat. Kept in memory when login is off. */

const shared = globalThis as typeof globalThis & { __spawnConversations?: Map<string, string> };
const memory = (shared.__spawnConversations ??= new Map());

export async function loadConversation(sandboxId: string): Promise<unknown> {
  const text =
    getAccessMode() === 'login'
      ? (await query('SELECT state FROM conversations WHERE sandbox_id = $1', [sandboxId]))[0]?.state
      : memory.get(sandboxId);
  return typeof text === 'string' ? JSON.parse(text) : null;
}

export async function saveConversation(sandboxId: string, state: unknown): Promise<void> {
  // Text, not jsonb: signed model output has to come back exactly as it was. Postgres text cannot hold a NUL,
  // but JSON escapes it, so any state is safe to store.
  const text = JSON.stringify(state);
  if (getAccessMode() !== 'login') {
    memory.set(sandboxId, text);
    return;
  }
  await query('INSERT INTO conversations VALUES ($1, $2) ON CONFLICT (sandbox_id) DO UPDATE SET state = excluded.state', [sandboxId, text]);
}

export async function clearConversation(sandboxId: string): Promise<void> {
  memory.delete(sandboxId);
  if (getAccessMode() === 'login') await query('DELETE FROM conversations WHERE sandbox_id = $1', [sandboxId]);
}
