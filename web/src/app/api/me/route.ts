import { NextResponse } from 'next/server';
import { getSignedInUser, lockedMessage } from '@/lib/auth';
import { errorResponse } from '@/lib/http';
import { getAccessMode } from '@/lib/settings';
import type { Account } from '@/lib/types';
import { summarizeUsage } from '@/lib/usage';

/** Who is looking at the page, and what they can still do today. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    return NextResponse.json(await describe(request), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}

async function describe(request: Request): Promise<Account> {
  const mode = getAccessMode();
  if (mode === 'locked') return { mode, message: lockedMessage() };
  if (mode === 'open') return { mode };
  const user = await getSignedInUser(request.headers);
  if (!user) return { mode, user: null };
  const { name, login, image, invited } = user;
  return { mode, user: { name, login, image, invited, usage: await summarizeUsage(user.id) } };
}
