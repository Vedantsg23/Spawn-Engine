import { NextResponse } from 'next/server';
import { getAgentConfig } from '@/lib/agent';
import { requirePlayer } from '@/lib/auth';
import { SandboxNotFoundError, scaffoldSandbox, startPreviewServer } from '@/lib/daytona';
import { badRequest, errorResponse, readJson } from '@/lib/http';
import type { SandboxSession } from '@/lib/types';
import { createGame, deleteGame } from '@/lib/usage';

export const maxDuration = 300;

/**
 * Deletes a sandbox and its conversation. By default a clean one with the starter
 * game takes its place. With `dispose: true` nothing does, which is what New Game uses.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const player = await requirePlayer(request);
    const body = await readJson(request);
    if (typeof body?.sandboxId !== 'string') return badRequest('sandboxId is required.');
    const previous = body.sandboxId;
    const remove = (): Promise<void> =>
      deleteGame(player, previous).catch((error: unknown) => {
        if (!(error instanceof SandboxNotFoundError)) throw error;
      });
    if (body.dispose === true) {
      await remove();
      return NextResponse.json({ sandbox: null });
    }

    // The new one comes first, so that nothing is lost when a daily limit refuses it.
    const created = await createGame(player);
    await remove();
    await scaffoldSandbox(created.id);
    const sandbox: SandboxSession = { ...created, ...getAgentConfig(), previewUrl: await startPreviewServer(created.id) };
    return NextResponse.json({ sandbox });
  } catch (error) {
    return errorResponse(error);
  }
}
