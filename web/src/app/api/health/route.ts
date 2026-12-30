import { getAccessMode } from '@/lib/settings';
import { database } from '@/lib/database';

/** For the host's health check. Fails when the disk with the usage records is not usable. */
export function GET(): Response {
  if (getAccessMode() === 'login') database().prepare('SELECT 1 FROM usage LIMIT 1').get();
  return Response.json({ ok: true });
}

export const dynamic = 'force-dynamic';
