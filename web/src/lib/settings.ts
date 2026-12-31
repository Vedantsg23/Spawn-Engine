import 'server-only';

/** Deployment settings, read when they are needed so that a build never bakes them in. */

/** Public address of the studio. Vercel provides its own, without the https:// in front. */
export function appUrl(): string {
  const vercel = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return (process.env.APP_URL || (vercel ? `https://${vercel}` : 'http://localhost:3000')).replace(/\/+$/, '');
}

/** How long one part of a build may run. Has to stay below maxDuration in api/chat, which is 300 seconds. */
export function getPartSeconds(): number {
  return Math.min(285, Math.max(1, readLimit('BUILD_PART_SECONDS', 285)));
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
    savedGamesPerUser: Math.max(1, readLimit('MAX_SAVED_GAMES_PER_USER', 50)),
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

const PAID_KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'DAYTONA_API_KEY'] as const;
const LOGIN_SETTINGS = ['DATABASE_URL', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'BETTER_AUTH_SECRET'] as const;

export function missingLoginSettings(): string[] {
  return LOGIN_SETTINGS.filter((name) => !process.env[name]);
}

export function getAccessMode(): AccessMode {
  if (missingLoginSettings().length === 0) return 'login';
  const halfDone = Boolean(process.env.GITHUB_CLIENT_ID || process.env.GITHUB_CLIENT_SECRET);
  const hasKeys = PAID_KEYS.some((name) => process.env[name]);
  return halfDone || (hasKeys && process.env.NODE_ENV === 'production') ? 'locked' : 'open';
}

/** GitHub usernames in ALLOWED_GITHUB_USERS may build. "*" lets everyone in, and an empty list lets nobody in. */
export function isInvited(login: string): boolean {
  const names = (process.env.ALLOWED_GITHUB_USERS ?? '').split(',').map((name) => name.trim().replace(/^@/, '').toLowerCase());
  return names.includes('*') || (login !== '' && names.includes(login.toLowerCase()));
}
