import 'server-only';
import { DaytonaAuthenticationError, DaytonaError } from '@daytonaio/sdk';
import { NextResponse } from 'next/server';
import { AgentError } from './agent';
import { AccessError } from './auth';
import { SandboxNotFoundError } from './daytona';

/** Text that is safe and useful to show to the person. */
export function describeError(error: unknown): string {
  if (error instanceof AgentError || error instanceof AccessError || error instanceof SandboxNotFoundError) return error.message;
  if (error instanceof DaytonaAuthenticationError) return 'Daytona rejected the API key. Check DAYTONA_API_KEY.';
  if (error instanceof DaytonaError) return `Daytona error: ${error.message}`;
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof AccessError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error(error);
  return NextResponse.json({ error: describeError(error) }, { status: error instanceof SandboxNotFoundError ? 404 : 500 });
}

export function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400 });
}

/** Reads a JSON object body. Returns null for anything else. */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? { ...body } : null;
}
