import 'server-only';
import { query } from './database';
import { getAccessMode } from './settings';

/** Reads the saved copy of a game's files. Kept apart from saved-games.ts, because the Mock Mode sandbox needs it. */

const versions = new Map<string, number>();
const MAX_NOTED = 1000;

/** Remembers which version the database holds, so that an older copy in memory is not used by mistake. */
export function noteSavedVersion(sandboxId: string, version: number): void {
  if (versions.size >= MAX_NOTED) versions.clear();
  versions.set(sandboxId, version);
}

export function savedVersion(sandboxId: string): number {
  return versions.get(sandboxId) ?? 0;
}

export async function loadSavedFiles(sandboxId: string): Promise<{ files: Map<string, string>; version: number } | null> {
  if (getAccessMode() !== 'login') return null;
  const [row] = await query('SELECT files, version FROM games WHERE sandbox_id = $1', [sandboxId]);
  if (typeof row?.files !== 'string') return null;
  return { files: new Map(JSON.parse(row.files) as [string, string][]), version: Number(row.version) };
}
