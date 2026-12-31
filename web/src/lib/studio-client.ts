import { refreshAccount, useAccountStore } from './account';
import { ApiError, fetchGame } from './games-client';
import { useStudioStore } from './store';
import type { AgentStreamEvent, ChatRequest, HistoryTurn, SandboxFile, SandboxSession } from './types';

/** Browser side of the studio: calls the API and feeds the results into the store. */

let activeRun: AbortController | null = null;
const store = useStudioStore.getState;

const isSaved = (): boolean => useAccountStore.getState().account?.mode === 'login';

/** Keeps the open game in the address, so that reloading the page opens it again. */
function showInAddress(gameId: string | null): void {
  if (window.location.pathname !== '/' || (gameId && !isSaved())) return;
  window.history.replaceState(null, '', gameId ? `/?game=${encodeURIComponent(gameId)}` : '/');
}

async function readError(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  const message = typeof body === 'object' && body !== null ? Reflect.get(body, 'error') : null;
  return typeof message === 'string' ? message : `The server answered with status ${response.status}.`;
}

async function postJson(url: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(await readError(response));
  return response;
}

/** Yields the JSON payload of each Server-Sent Event. */
async function* readEvents(body: ReadableStream<Uint8Array<ArrayBuffer>>): AsyncGenerator<AgentStreamEvent> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (block.startsWith('data: ')) yield JSON.parse(block.slice(6)) as AgentStreamEvent;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function applyEvent(event: AgentStreamEvent): void {
  const state = store();
  switch (event.type) {
    case 'step':
      state.advanceStep(event.id, event.state);
      break;
    case 'assistant_delta':
      state.appendAssistantDelta(event.text);
      break;
    case 'tool_call':
      state.upsertToolCall(event.call);
      if (event.call.command) state.appendLog(`$ ${event.call.command}`);
      break;
    case 'tool_progress':
      state.updateToolProgress(event.id, event.received, event.path);
      break;
    case 'tool_result': {
      const isCommand = state.messages
        .at(-1)
        ?.parts.some((part) => part.type === 'tool' && part.call.id === event.id && part.call.name === 'run_command');
      if (isCommand) state.appendLog(event.output);
      state.resolveToolCall(event.id, event.ok, event.output);
      break;
    }
    case 'files':
      state.setFiles(event.files);
      break;
    case 'file':
      state.upsertFile(event.file);
      state.appendLog(`[agent] wrote ${event.file.path}`);
      break;
    case 'preview':
      state.setPreviewUrl(event.url);
      break;
    case 'log':
      state.appendLog(event.text);
      break;
    case 'error':
      throw new Error(event.message);
    case 'continue':
    case 'done':
      break;
  }
}

function transcript(): HistoryTurn[] {
  return store()
    .messages.map((message) => ({
      role: message.role,
      text: message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('').trim(),
    }))
    .filter((turn) => turn.text !== '');
}

/** Sends a prompt, creating the sandbox first if there is none yet. */
export async function sendPrompt(prompt: string): Promise<void> {
  if (store().isStreaming) return;
  const run = new AbortController();
  activeRun = run;
  const history = transcript();
  const { addUserMessage, beginAssistantMessage, setStreaming, setGameError } = store();
  setGameError(null);
  addUserMessage(prompt);
  beginAssistantMessage();
  setStreaming(true);

  try {
    let sandbox = store().sandbox;
    if (!sandbox) {
      store().advanceStep('provision', 'active');
      const response = await postJson('/api/sandbox/create', {}, run.signal);
      sandbox = (await response.json()) as SandboxSession;
      if (run.signal.aborted) return;
      store().setSandbox(sandbox);
      showInAddress(sandbox.id);
      store().appendLog(`[studio] sandbox ${sandbox.id} is ready`);
      store().advanceStep('provision', 'done');
    }
    // A long build comes in parts, because hosts limit how long one request can take.
    let request: ChatRequest | null = { sandboxId: sandbox.id, prompt, history };
    let finished = false;
    while (request) {
      const response = await postJson('/api/chat', request, run.signal);
      if (!response.body) throw new Error('The server sent an empty response.');
      request = null;
      for await (const event of readEvents(response.body)) {
        if (run.signal.aborted) return;
        applyEvent(event);
        finished ||= event.type === 'done';
        if (event.type === 'continue') request = { sandboxId: sandbox.id, continue: true };
      }
    }
    if (!finished) throw new Error('The connection closed before the build finished. Send your message again to continue.');
  } catch (error) {
    if (run.signal.aborted) return;
    const message = error instanceof Error ? error.message : String(error);
    const running = store().buildSteps.find((step) => step.state === 'active');
    if (running) store().advanceStep(running.id, 'error');
    store().stopRunningTools('Interrupted');
    store().failAssistantMessage(message);
    store().appendLog(`[error] ${message}`);
    store().setStatus('error');
  } finally {
    if (activeRun === run) {
      activeRun = null;
      setStreaming(false);
    }
    void refreshAccount();
  }
}

function abortRun(): void {
  activeRun?.abort();
  activeRun = null;
}

/** Stops the agent. Files that were already written stay, and the preview shows them. */
export async function stopRun(): Promise<void> {
  if (!activeRun) return;
  abortRun();
  const { sandbox, buildSteps, stopRunningTools, failAssistantMessage, advanceStep, setStreaming, setStatus, reloadPreview } = store();
  stopRunningTools('Stopped');
  failAssistantMessage('Stopped. Send a message to carry on.');
  for (const step of buildSteps) if (step.state === 'active') advanceStep(step.id, 'pending');
  setStreaming(false);
  setStatus(sandbox?.previewUrl ? 'running' : 'idle');
  if (sandbox?.previewUrl) reloadPreview();
}

/** Carries on with a saved game. */
export async function openGame(gameId: string): Promise<void> {
  // Coming back from My Games to the game that is still open.
  if (store().started && store().sandbox?.id === gameId) return;
  abortRun();
  const run = new AbortController();
  activeRun = run;
  store().startOpening();
  try {
    // Says if there is sign-in, which decides whether the address is kept.
    const [game] = await Promise.all([fetchGame(gameId, run.signal), refreshAccount()]);
    if (run.signal.aborted) return;
    store().showOpened(game);
    showInAddress(game.sandbox.id);
  } catch (error) {
    if (run.signal.aborted) return;
    const needsSignIn = error instanceof ApiError && error.status === 401;
    store().failOpening(needsSignIn ? 'Sign in to open this game.' : error instanceof Error ? error.message : String(error));
    // Signing in comes back to this address, and then opens the game.
    if (!needsSignIn) showInAddress(null);
  } finally {
    if (activeRun === run) activeRun = null;
  }
}

/** Closes a game that was deleted on My Games. */
export function forgetGame(gameId: string): void {
  if (store().sandbox?.id !== gameId) return;
  abortRun();
  store().resetStudio();
}

/** Returns to the landing page. The game stays in My Games, or is deleted if this studio does not save games. */
export function newGame(): void {
  const { sandbox, resetStudio } = store();
  abortRun();
  showInAddress(null);
  resetStudio();
  if (!sandbox || isSaved()) return;
  postJson('/api/sandbox/reset', { sandboxId: sandbox.id, dispose: true }).catch((error: unknown) => {
    // It also deletes itself after a day, so this is not worth interrupting anyone for.
    console.warn('Could not delete the old sandbox', error);
  });
}

/** Replaces the sandbox with a clean one that runs the starter game. */
export async function resetSandbox(): Promise<void> {
  const previous = store().sandbox;
  if (!previous) return;
  abortRun();
  const run = new AbortController();
  activeRun = run;
  const before = store();
  store().resetForNewSandbox();
  store().setStreaming(true);
  store().advanceStep('provision', 'active');
  try {
    const response = await postJson('/api/sandbox/reset', { sandboxId: previous.id }, run.signal);
    const { sandbox } = (await response.json()) as { sandbox: SandboxSession };
    if (run.signal.aborted) return;
    store().setSandbox(sandbox);
    showInAddress(null);
    store().appendLog(`[studio] sandbox ${sandbox.id} is ready with the starter game`);
    const files = await fetch(`/api/sandbox/files?sandboxId=${encodeURIComponent(sandbox.id)}`, { signal: run.signal });
    if (files.ok) store().setFiles(((await files.json()) as { files: SandboxFile[] }).files);
    store().completeSteps();
    store().reloadPreview();
  } catch (error) {
    if (run.signal.aborted) return;
    // Nothing was replaced, so put the game back.
    const { sandbox, messages, logs, files, selectedFilePath, shareId } = before;
    const buildSteps = before.buildSteps.map((step) => (step.state === 'active' ? { ...step, state: 'pending' as const } : step));
    useStudioStore.setState({ sandbox, messages, logs, files, selectedFilePath, shareId, buildSteps, status: sandbox?.previewUrl ? 'running' : 'idle' });
    store().stopRunningTools('Stopped');
    store().failAssistantMessage(error instanceof Error ? error.message : String(error));
  } finally {
    if (activeRun === run) {
      activeRun = null;
      store().setStreaming(false);
    }
  }
}
