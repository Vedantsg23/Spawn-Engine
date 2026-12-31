import { create } from 'zustand';
import type { Account } from './types';

/** Browser side of sign-in. */

const PROMPT_KEY = 'spawnengine:prompt';

interface AccountState {
  /** Null until the server has answered. */
  account: Account | null;
}

export const useAccountStore = create<AccountState>()(() => ({ account: null }));

export async function refreshAccount(): Promise<Account | null> {
  try {
    const response = await fetch('/api/me');
    if (!response.ok) throw new Error(`The server answered with status ${response.status}.`);
    const account = (await response.json()) as Account;
    useAccountStore.setState({ account });
    return account;
  } catch (error) {
    // The API checks access on its own, so the page can carry on without this.
    console.warn('Could not load the account', error);
    return null;
  }
}

async function postAuth(path: string, body: unknown): Promise<Response> {
  const response = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Could not reach the sign-in service. Try again.');
  return response;
}

/** Goes to GitHub and back to this page. A prompt waits in this tab, so nothing has to be typed twice. */
export async function signIn(prompt = ''): Promise<void> {
  if (prompt) sessionStorage.setItem(PROMPT_KEY, prompt);
  // A new prompt starts on the landing page, not in the game that was open.
  const callbackURL = prompt ? '/' : window.location.pathname + window.location.search;
  const response = await postAuth('sign-in/social', { provider: 'github', callbackURL, errorCallbackURL: '/?signin=failed' });
  const { url } = (await response.json()) as { url: string };
  window.location.assign(url);
}

export function takeSavedPrompt(): string {
  const prompt = sessionStorage.getItem(PROMPT_KEY) ?? '';
  sessionStorage.removeItem(PROMPT_KEY);
  return prompt;
}

export async function signOut(): Promise<void> {
  await postAuth('sign-out', {});
  window.location.assign('/');
}

/** Why this person cannot build right now, or null when they can. */
export function describeBlock(account: Account | null): string | null {
  if (!account || account.mode === 'open') return null;
  if (account.mode === 'locked') return account.message;
  if (!account.user) return null;
  if (!account.user.invited) return `@${account.user.login} is not on the invite list yet. Ask the owner of this studio to add you.`;
  if (account.user.usage.buildsLeft === 0) return 'You have used all of your builds for today. You get new ones at midnight UTC.';
  return null;
}
