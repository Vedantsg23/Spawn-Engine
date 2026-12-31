import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/http';
import { getSharedHtml } from '@/lib/saved-games';

/** The game behind a share link, for anyone. Returned as JSON, so it never runs on the studio's own origin. */
export async function GET(_request: Request, { params }: { params: Promise<{ shareId: string }> }): Promise<NextResponse> {
  try {
    const html = await getSharedHtml((await params).shareId);
    const headers = { 'Cache-Control': 'no-store' };
    if (html === null) return NextResponse.json({ error: 'This game is no longer shared.' }, { status: 404, headers });
    return NextResponse.json({ html }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}
