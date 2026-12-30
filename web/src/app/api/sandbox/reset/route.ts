import { NextResponse } from 'next/server';
import { clearConversation, getAgentConfig } from '@/lib/agent';
import { requirePlayer } from '@/lib/auth';
import { SandboxNotFoundError, scaffoldSandbox, startPreviewServer } from '@/lib/daytona';
import { badRequest, errorResponse, readJson } from '@/lib/http';
import type { SandboxSession } from '@/lib/types';
import { createGame, deleteGame } from '@/lib/usage';

export const maxDuration = 480;

/**
 * Deletes a sandbox and its conversation. By default a clean one with the starter
 * game takes its place. With `dispose: true` nothing does, which is what New Game uses.
 */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const player = await requirePlayer(request);
    const body = await readJson(request);
    if (typeof body?.sandboxId !== 'string') return badRequest('sandboxId is required.');
    const owned = await deleteGame(player, body.sandboxId).then(
      () => true,
      (error: unknown) => {
        if (error instanceof SandboxNotFoundError) return false;
        throw error;
      },
    );
    if (owned) clearConversation(body.sandboxId);
    if (body.dispose === true) return NextResponse.json({ sandbox: null });

    const created = await createGame(player);
    await scaffoldSandbox(created.id);
    const sandbox: SandboxSession = { ...created, ...getAgentConfig(), previewUrl: await startPreviewServer(created.id) };
    return NextResponse.json({ sandbox });
  } catch (error) {
    return errorResponse(error);
  }
}
