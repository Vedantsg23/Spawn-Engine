import 'server-only';

/** Deployment settings, read when they are needed so that a build never bakes them in. */

/** Public address of the studio. Render sets RENDER_EXTERNAL_URL by itself. */
export function appUrl(): string {
  return (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

function readLimit(name: string, fallback: number): number {
  const text = process.env[name]?.trim();
  if (!text) return fallback;
  const value = Number(text);
  if (Number.isFinite(value) && value >= 0) return value;
  console.warn(`${name} is not a number, so the default of ${fallback} is used.`);
  return fallback;
}

/** Daily limits start again at midnight UTC. Setting one to 0 pauses what it covers. */
export function getLimits() {
  return {
    buildsPerUser: readLimit('DAILY_BUILDS_PER_USER', 10),
    newGamesPerUser: readLimit('DAILY_NEW_GAMES_PER_USER', 5),
    usdPerUser: readLimit('DAILY_AI_USD_PER_USER', 3),
    usdTotal: readLimit('DAILY_AI_USD_TOTAL', 10),
    savedGamesPerUser: Math.max(1, readLimit('MAX_SAVED_GAMES_PER_USER', 3)),
    buildsAtOnce: readLimit('MAX_BUILDS_AT_ONCE', 3),
  };
}

export type AccessMode =
  /** No login. For local use, and for a hosted demo that has no keys to protect. */
  | 'open'
  /** GitHub sign-in, an invite list and daily limits. */
  | 'login'
  /** Login is needed but not set up, so nothing that spends money runs. */
  | 'locked';

const LOGIN_SETTINGS = ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'BETTER_AUTH_SECRET'] as const;

export function missingLoginSettings(): string[] {
  return LOGIN_SETTINGS.filter((name) => !process.env[name]);
}

export function getAccessMode(): AccessMode {
  if (missingLoginSettings().length === 0) return 'login';
  const halfDone = Boolean(process.env.GITHUB_CLIENT_ID || process.env.GITHUB_CLIENT_SECRET);
  const hasKeys = Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.DAYTONA_API_KEY);
  return halfDone || (hasKeys && process.env.NODE_ENV === 'production') ? 'locked' : 'open';
}

/** GitHub usernames in ALLOWED_GITHUB_USERS may build. "*" lets everyone in, and an empty list lets nobody in. */
export function isInvited(login: string): boolean {
  const names = (process.env.ALLOWED_GITHUB_USERS ?? '').split(',').map((name) => name.trim().replace(/^@/, '').toLowerCase());
  return names.includes('*') || (login !== '' && names.includes(login.toLowerCase()));
}
