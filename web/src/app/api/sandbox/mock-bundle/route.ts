import { NextResponse, type NextRequest } from 'next/server';
import { requirePlayer } from '@/lib/auth';
import { SandboxNotFoundError } from '@/lib/daytona';
import { badRequest, errorResponse } from '@/lib/http';
import { requireGame } from '@/lib/usage';
import { bundleMockSandbox, getMockSandbox } from '@/lib/mock-sandbox';

/** Compiles a Mock Mode sandbox for /preview-mock. Returned as JSON, so it never runs on the studio's own origin. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const sandboxId = request.nextUrl.searchParams.get('sandboxId');
  if (!sandboxId) return badRequest('sandboxId is required.');
  try {
    await requireGame(await requirePlayer(request), sandboxId);
    const sandbox = await getMockSandbox(sandboxId);
    if (!sandbox) throw new SandboxNotFoundError(sandboxId);
    return NextResponse.json(await bundleMockSandbox(sandbox), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
