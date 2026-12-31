import { after } from 'next/server';
import { ProviderError, runAgent } from '@/lib/agent';
import { listSandboxFiles, readSandboxLogs, scaffoldSandbox, startPreviewServer } from '@/lib/daytona';
import { requirePlayer, type Player } from '@/lib/auth';
import { Clock } from '@/lib/clock';
import { badRequest, describeError, errorResponse, readJson } from '@/lib/http';
import { saveBuild } from '@/lib/saved-games';
import { Transcript } from '@/lib/transcript';
import type { AgentStreamEvent, BuildStepId, HistoryTurn } from '@/lib/types';
import { continueBuild, requireGame, startBuild, type Build, type Meter, type Outcome, type Stage } from '@/lib/usage';

export const maxDuration = 300;

const MAX_PROMPT = 8000;
const HEARTBEAT_MS = 15_000;
const LOG_POLL_MS = 2500;
/** Starting the preview server can take 45 seconds. */
const PREVIEW_SECONDS = 60;

/** Builds or changes a game, streaming progress as Server-Sent Events. */
export async function POST(request: Request): Promise<Response> {
  let player: Player;
  try {
    player = await requirePlayer(request);
  } catch (error) {
    return errorResponse(error);
  }
  const clock = new Clock();
  const body = await readJson(request);
  const isNextPart = body?.continue === true;
  const sandboxId = body?.sandboxId;
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (typeof sandboxId !== 'string' || !sandboxId) return badRequest('sandboxId is required.');
  if (!isNextPart && (!prompt || prompt.length > MAX_PROMPT)) return badRequest(`Write a prompt of up to ${MAX_PROMPT} characters.`);
  let build: Build;
  try {
    await requireGame(player, sandboxId);
    // Also keeps two tabs from overwriting each other's files.
    build = await (isNextPart ? continueBuild(player, sandboxId) : startBuild(player, sandboxId));
  } catch (error) {
    return errorResponse(error);
  }

  const abort = new AbortController();
  request.signal.addEventListener('abort', () => abort.abort(), { once: true });
  const encoder = new TextEncoder();
  // Keeps the server alive until the build is recorded, also when the browser has already left.
  let recorded = (): void => undefined;
  const recording = new Promise<void>((resolve) => (recorded = resolve));
  after(() => recording);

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
      const transcript = new Transcript();
      let isLive = false;
      const emit = (event: AgentStreamEvent): void => {
        transcript.observe(event);
        if (event.type === 'preview') isLive = true;
        send(`data: ${JSON.stringify(event)}\n\n`);
      };
      /** Runs before the build ends for others, so that two builds never save at once. */
      const save = async (): Promise<void> => {
        if (!player.limited) return;
        if (abort.signal.aborted) transcript.stop();
        try {
          await saveBuild(sandboxId, { prompt: isNextPart ? null : prompt, answer: transcript.message, isLive });
        } catch (error) {
          console.error('Could not save a game', error);
          emit({ type: 'log', text: '[studio] this version could not be saved to My Games' });
        }
      };
      const heartbeat = setInterval(() => send(': keep-alive\n\n'), HEARTBEAT_MS);
      let outcome: Outcome = 'ended';
      let paused = false;
      try {
        const next = await buildGame({
          sandboxId, prompt, history: parseHistory(body?.history), stage: build.stage, meter: build.meter, clock, emit, signal: abort.signal,
        });
        paused = next !== null && !abort.signal.aborted;
        await save();
        if (next && paused) await build.pause(next);
        emit({ type: paused ? 'continue' : 'done' });
      } catch (error) {
        outcome = error instanceof ProviderError ? 'provider-failed' : 'failed';
        console.error(error);
        transcript.observe({ type: 'error', message: describeError(error) });
        await save();
        emit({ type: 'error', message: describeError(error) });
      } finally {
        clearInterval(heartbeat);
        clock.stop();
        if (!paused || outcome !== 'ended') {
          await build.finish(outcome).catch((error: unknown) => console.error('Could not record the end of a build', error));
        }
        recorded();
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
  /** Where to begin. Null for a new build. */
  stage: Stage | null;
  meter: Meter;
  clock: Clock;
  emit: (event: AgentStreamEvent) => void;
  signal: AbortSignal;
}

/** Runs one part of a build. Returns where the next part begins, or null when the build is over. */
async function buildGame({ sandboxId, prompt, history, stage, meter, clock, emit, signal }: BuildOptions): Promise<Stage | null> {
  let current: BuildStepId = 'scaffold';
  const step = async <T>(id: BuildStepId, work: () => Promise<T>): Promise<T> => {
    current = id;
    emit({ type: 'step', id, state: 'active' });
    const result = await work();
    emit({ type: 'step', id, state: 'done' });
    return result;
  };

  try {
    if (!stage) {
      const scaffold = await step('scaffold', () => scaffoldSandbox(sandboxId));
      if (scaffold.output) emit({ type: 'log', text: scaffold.output });
      if (scaffold.created) emit({ type: 'files', files: await listSandboxFiles(sandboxId) });
      if (signal.aborted) return null;
    }

    const logs = followLogs(sandboxId, emit);
    try {
      if (stage !== 'preview') {
        current = 'write';
        emit({ type: 'step', id: 'write', state: 'active' });
        const result = await runAgent({
          sandboxId, prompt, isFirstBuild: history.length === 0, isNextPart: stage === 'agent', history, meter, clock, emit, signal,
        });
        if (result === 'paused') return 'agent';
        emit({ type: 'step', id: 'write', state: 'done' });
        if (!signal.aborted && clock.secondsLeft() < PREVIEW_SECONDS) return 'preview';
      }
      // Runs even after Stop, so whatever was written so far can still be played.
      const url = await step('preview', () => startPreviewServer(sandboxId));
      emit({ type: 'preview', url });
      emit({ type: 'step', id: 'live', state: 'done' });
      return null;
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
