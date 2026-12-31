import { NextResponse } from 'next/server';
import { requirePlayer } from '@/lib/auth';
import { badRequest, errorResponse, readJson } from '@/lib/http';
import { openGame, renameGame, shareGame } from '@/lib/saved-games';
import { deleteGame } from '@/lib/usage';

export const maxDuration = 180;

interface Context {
  params: Promise<{ id: string }>;
}

/** Opens a saved game in the studio. A Daytona sandbox may have to be started for it. */
export async function POST(request: Request, { params }: Context): Promise<NextResponse> {
  try {
    return NextResponse.json(await openGame(await requirePlayer(request), (await params).id));
  } catch (error) {
    return errorResponse(error);
  }
}

/** Takes `{ title }` to rename a game, or `{ shared }` to turn its public link on or off. */
export async function PATCH(request: Request, { params }: Context): Promise<NextResponse> {
  try {
    const player = await requirePlayer(request);
    const { id } = await params;
    const body = await readJson(request);
    if (typeof body?.shared === 'boolean') return NextResponse.json({ shareId: await shareGame(player, id, body.shared) });
    if (typeof body?.title !== 'string' || !body.title.trim()) return badRequest('Write a name for the game.');
    return NextResponse.json({ title: await renameGame(player, id, body.title) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request, { params }: Context): Promise<NextResponse> {
  try {
    await deleteGame(await requirePlayer(request), (await params).id);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return errorResponse(error);
  }
}
