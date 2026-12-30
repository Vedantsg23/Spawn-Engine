import { NextResponse, type NextRequest } from 'next/server';
import { requirePlayer } from '@/lib/auth';
import { listSandboxFiles } from '@/lib/daytona';
import { badRequest, errorResponse } from '@/lib/http';
import { requireGame } from '@/lib/usage';

export const maxDuration = 60;

/** GET /api/sandbox/files?sandboxId=... returns every text file in the game. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const sandboxId = request.nextUrl.searchParams.get('sandboxId');
  if (!sandboxId) return badRequest('sandboxId is required.');
  try {
    await requireGame(await requirePlayer(request), sandboxId);
    return NextResponse.json({ files: await listSandboxFiles(sandboxId) });
  } catch (error) {
    return errorResponse(error);
  }
}
