import { runAgent } from '@/lib/agent';
import { listSandboxFiles, readSandboxLogs, scaffoldSandbox, startPreviewServer } from '@/lib/daytona';
import { requirePlayer, type Player } from '@/lib/auth';
import { badRequest, describeError, errorResponse, readJson } from '@/lib/http';
import type { AgentStreamEvent, BuildStepId, HistoryTurn } from '@/lib/types';
import { requireGame, startBuild, type Build, type Meter } from '@/lib/usage';

export const maxDuration = 800;

const MAX_PROMPT = 8000;
const HEARTBEAT_MS = 15_000;
const LOG_POLL_MS = 2500;

/** Builds or changes a game, streaming progress as Server-Sent Events. */
export async function POST(request: Request): Promise<Response> {
  let player: Player;
  try {
    player = await requirePlayer(request);
  } catch (error) {
    return errorResponse(error);
  }
  const body = await readJson(request);
  const sandboxId = body?.sandboxId;
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (typeof sandboxId !== 'string' || !sandboxId) return badRequest('sandboxId is required.');
  if (!prompt || prompt.length > MAX_PROMPT) return badRequest(`Write a prompt of up to ${MAX_PROMPT} characters.`);
  let build: Build;
  try {
    requireGame(player, sandboxId);
    // Also keeps two tabs from overwriting each other's files.
    build = startBuild(player, sandboxId);
  } catch (error) {
    return errorResponse(error);
  }

  const abort = new AbortController();
  request.signal.addEventListener('abort', () => abort.abort(), { once: true });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (text: string): void => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          open = false;
          abort.abort();
        }
      };
      const emit = (event: AgentStreamEvent): void => send(`data: ${JSON.stringify(event)}\n\n`);
      const heartbeat = setInterval(() => send(': keep-alive\n\n'), HEARTBEAT_MS);
      let failed = false;
      try {
        await buildGame({ sandboxId, prompt, history: parseHistory(body?.history), meter: build.meter, emit, signal: abort.signal });
        emit({ type: 'done' });
      } catch (error) {
        failed = true;
        console.error(error);
        emit({ type: 'error', message: describeError(error) });
      } finally {
        clearInterval(heartbeat);
        build.finish(failed);
        if (open) controller.close();
        open = false;
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

interface BuildOptions {
  sandboxId: string;
  prompt: string;
  history: HistoryTurn[];
  meter: Meter;
  emit: (event: AgentStreamEvent) => void;
  signal: AbortSignal;
}

async function buildGame({ sandboxId, prompt, history, meter, emit, signal }: BuildOptions): Promise<void> {
  let current: BuildStepId = 'scaffold';
  const step = async <T>(id: BuildStepId, work: () => Promise<T>): Promise<T> => {
    current = id;
    emit({ type: 'step', id, state: 'active' });
    const result = await work();
    emit({ type: 'step', id, state: 'done' });
    return result;
  };

  try {
    const scaffold = await step('scaffold', () => scaffoldSandbox(sandboxId));
    if (scaffold.output) emit({ type: 'log', text: scaffold.output });
    if (scaffold.created) emit({ type: 'files', files: await listSandboxFiles(sandboxId) });
    if (signal.aborted) return;

    const logs = followLogs(sandboxId, emit);
    try {
      await step('write', () => runAgent({ sandboxId, prompt, isFirstBuild: history.length === 0, history, meter, emit, signal }));
      // Runs even after Stop, so whatever was written so far can still be played.
      const url = await step('preview', () => startPreviewServer(sandboxId));
      emit({ type: 'preview', url });
      emit({ type: 'step', id: 'live', state: 'done' });
    } finally {
      await logs.stop();
    }
  } catch (error) {
    emit({ type: 'step', id: current, state: 'error' });
    throw error;
  }
}

/** Streams new preview server output to the Terminal tab until stopped. */
function followLogs(sandboxId: string, emit: (event: AgentStreamEvent) => void): { stop: () => Promise<void> } {
  const offsets = logOffsets;
  let polling: Promise<void> | null = null;
  const poll = async (): Promise<void> => {
    try {
      const { text, offset } = await readSandboxLogs(sandboxId, offsets.get(sandboxId) ?? 0);
      offsets.set(sandboxId, offset);
      if (text.trim()) emit({ type: 'log', text: text.trimEnd() });
    } catch (error) {
      // Missing logs should never stop a build.
      console.warn('Could not read sandbox logs', error);
    }
  };
  const timer = setInterval(() => {
    polling ??= poll().finally(() => (polling = null));
  }, LOG_POLL_MS);
  return {
    stop: async () => {
      clearInterval(timer);
      await polling;
      await poll();
    },
  };
}

const logOffsets = new Map<string, number>();

function parseHistory(value: unknown): HistoryTurn[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (turn): turn is HistoryTurn =>
        typeof turn === 'object' &&
        turn !== null &&
        (turn.role === 'user' || turn.role === 'assistant') &&
        typeof turn.text === 'string',
    )
    .slice(-20)
    .map((turn) => ({ role: turn.role, text: turn.text.slice(0, 2000) }));
}
