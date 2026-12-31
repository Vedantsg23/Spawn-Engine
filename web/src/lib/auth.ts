import 'server-only';
import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { pool, prepareDatabase, query } from './database';
import { appUrl, getAccessMode, isInvited, missingLoginSettings } from './settings';

/** Someone who may use the studio. */
export interface Player {
  id: string;
  /** False when login is off. Then there are no owners and no limits. */
  limited: boolean;
}

const LOCAL_PLAYER: Player = { id: 'local', limited: false };

/** A request that was turned away, with text for the person who made it. */
export class AccessError extends Error {
  override name = 'AccessError';
  constructor(
    readonly status: 401 | 403 | 409 | 429 | 503,
    message: string,
  ) {
    super(message);
  }
}

/** Kept apart from the profile, which people can edit through Better Auth's own API. */
async function rememberLogin(githubId: string, login: string): Promise<void> {
  await query('INSERT INTO github_logins VALUES ($1, $2) ON CONFLICT (github_id) DO UPDATE SET login = excluded.login', [githubId, login]);
}

async function loginOf(userId: string): Promise<string> {
  const [row] = await query(
    `SELECT login FROM github_logins JOIN account ON github_id = "accountId" WHERE "providerId" = 'github' AND "userId" = $1`,
    [userId],
  );
  return String(row?.login ?? '');
}

function createAuth() {
  return betterAuth({
    appName: 'SpawnEngine',
    baseURL: appUrl(),
    secret: process.env.BETTER_AUTH_SECRET,
    database: pool(),
    telemetry: { enabled: false },
    socialProviders: {
      github: {
        clientId: process.env.GITHUB_CLIENT_ID ?? '',
        clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
        // Runs on every sign-in, so a renamed GitHub account is checked under its current name.
        mapProfileToUser: async (profile) => {
          await rememberLogin(String(profile.id), profile.login);
          return {};
        },
      },
    },
  });
}

const shared = globalThis as typeof globalThis & { __spawnAuth?: Promise<ReturnType<typeof createAuth>> };

export function getAuth(): Promise<ReturnType<typeof createAuth>> {
  shared.__spawnAuth ??= (async () => {
    const auth = createAuth();
    const updated = await prepareDatabase(async () => (await getMigrations(auth.options)).runMigrations());
    if (updated) {
      const { rescueGames } = await import('./saved-games');
      await rescueGames().catch((error: unknown) => console.warn('Could not save the games from before the update', error));
    }
    return auth;
  })().catch((error: unknown) => {
    shared.__spawnAuth = undefined;
    throw error;
  });
  return shared.__spawnAuth;
}

export interface SignedInUser {
  id: string;
  name: string;
  image: string | null;
  login: string;
  invited: boolean;
}

export async function getSignedInUser(headers: Headers): Promise<SignedInUser | null> {
  const session = await (await getAuth()).api.getSession({ headers });
  if (!session) return null;
  const { id, name, image } = session.user;
  const login = await loginOf(id);
  return { id, name: name || login, image: image ?? null, login, invited: isInvited(login) };
}

export function lockedMessage(): string {
  return `This studio is locked until its owner finishes setting up sign-in. Missing: ${missingLoginSettings().join(', ')}.`;
}

/** Every API route that can spend money or read a game calls this first. */
export async function requirePlayer(request: Request): Promise<Player> {
  const mode = getAccessMode();
  if (mode === 'open') return LOCAL_PLAYER;
  if (mode === 'locked') throw new AccessError(503, lockedMessage());
  const user = await getSignedInUser(request.headers);
  if (!user) throw new AccessError(401, 'Sign in with GitHub to build games.');
  if (!user.invited) throw new AccessError(403, `@${user.login} is not on the invite list yet. Ask the owner of this studio to add you.`);
  return { id: user.id, limited: true };
}
