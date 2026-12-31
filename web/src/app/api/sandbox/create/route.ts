import { NextResponse } from 'next/server';
import { getAgentConfig } from '@/lib/agent';
import { requirePlayer } from '@/lib/auth';
import { errorResponse } from '@/lib/http';
import type { SandboxSession } from '@/lib/types';
import { createGame } from '@/lib/usage';

export const maxDuration = 180;

/** Provisions an empty sandbox. The first chat request fills it and starts the preview. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const session: SandboxSession = { ...(await createGame(await requirePlayer(request))), ...getAgentConfig(), previewUrl: null };
    return NextResponse.json(session, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
