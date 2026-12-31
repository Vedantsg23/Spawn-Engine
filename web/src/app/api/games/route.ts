import { NextResponse } from 'next/server';
import { requirePlayer } from '@/lib/auth';
import { errorResponse } from '@/lib/http';
import { listGames } from '@/lib/saved-games';

export const maxDuration = 60;

/** Everything the signed-in person has saved, newest first. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    return NextResponse.json({ games: await listGames(await requirePlayer(request)) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
