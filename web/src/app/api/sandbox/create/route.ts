import { NextResponse } from 'next/server';
import { getAgentConfig } from '@/lib/agent';
import { createSandbox } from '@/lib/daytona';
import { errorResponse } from '@/lib/http';
import type { SandboxSession } from '@/lib/types';

export const maxDuration = 180;

/** Provisions an empty sandbox. The first chat request fills it and starts the preview. */
export async function POST(): Promise<NextResponse> {
  try {
    const session: SandboxSession = { ...(await createSandbox()), ...getAgentConfig(), previewUrl: null };
    return NextResponse.json(session, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
