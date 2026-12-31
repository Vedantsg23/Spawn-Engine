import type { OpenedGame, SavedGame } from './types';

/** Browser side of My Games. */

/** The server's answer, with its status so that a page can offer to sign in. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(url: string, method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const answer = (await response.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (response.ok && answer) return answer;
  throw new ApiError(response.status, typeof answer?.error === 'string' ? answer.error : `The server answered with status ${response.status}.`);
}

const gameUrl = (id: string): string => `/api/games/${encodeURIComponent(id)}`;

export const fetchGames = async (signal: AbortSignal): Promise<SavedGame[]> => (await call<{ games: SavedGame[] }>('/api/games', 'GET', undefined, signal)).games;
export const fetchGame = (id: string, signal: AbortSignal): Promise<OpenedGame> => call(gameUrl(id), 'POST', undefined, signal);
export const renameGame = async (id: string, title: string): Promise<string> => (await call<{ title: string }>(gameUrl(id), 'PATCH', { title })).title;
export const deleteGame = (id: string): Promise<unknown> => call(gameUrl(id), 'DELETE');
export const setShared = async (id: string, shared: boolean): Promise<string | null> =>
  (await call<{ shareId: string | null }>(gameUrl(id), 'PATCH', { shared })).shareId;
export const fetchSharedGame = async (shareId: string, signal: AbortSignal): Promise<string> =>
  (await call<{ html: string }>(`/api/play/${encodeURIComponent(shareId)}`, 'GET', undefined, signal)).html;

export function shareUrl(shareId: string): string {
  return `${window.location.origin}/play/${shareId}`;
}
