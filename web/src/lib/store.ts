import { create } from 'zustand';
import type {
  BuildStep,
  BuildStepId,
  BuildStepState,
  ChatMessage,
  MessagePart,
  OpenedGame,
  SandboxFile,
  SandboxSession,
  SandboxStatus,
  ToolCallEvent,
} from './types';

export type StudioTab = 'preview' | 'code' | 'terminal';

const MAX_LOG_LINES = 1500;
const ENTRY_FILE = 'src/game/main.ts';

const STEPS: readonly { id: BuildStepId; label: string }[] = [
  { id: 'provision', label: 'Provisioning Daytona Sandbox' },
  { id: 'scaffold', label: 'Scaffolding Three.js Engine' },
  { id: 'write', label: 'Writing Game Logic' },
  { id: 'preview', label: 'Starting Preview Server' },
  { id: 'live', label: 'Live' },
];

function freshSteps(): BuildStep[] {
  return STEPS.map((step) => ({ ...step, state: 'pending' }));
}

const STATUS_BY_STEP: Record<BuildStepId, SandboxStatus> = {
  provision: 'provisioning',
  scaffold: 'scaffolding',
  write: 'building',
  preview: 'starting',
  live: 'running',
};

export interface LogLine {
  id: number;
  text: string;
}

interface StudioState {
  started: boolean;
  /** Prompt typed on the landing page, waiting for the studio to pick it up. */
  pendingPrompt: string | null;
  sandbox: SandboxSession | null;
  status: SandboxStatus;
  messages: ChatMessage[];
  logs: LogLine[];
  files: SandboxFile[];
  selectedFilePath: string | null;
  activeTab: StudioTab;
  isStreaming: boolean;
  buildSteps: BuildStep[];
  /** Changing this reloads the preview iframe. */
  previewKey: number;
  /** Last crash reported by the running game. */
  gameError: string | null;
  /** Set while the game has a public link. */
  shareId: string | null;
  /** Why a saved game could not be opened, for the landing page. */
  openError: string | null;

  start: (prompt: string) => void;
  takePendingPrompt: () => string | null;
  /** Shows the studio while a saved game loads. */
  startOpening: () => void;
  showOpened: (game: OpenedGame) => void;
  failOpening: (message: string) => void;
  resetStudio: () => void;
  resetForNewSandbox: () => void;

  setSandbox: (sandbox: SandboxSession) => void;
  setShareId: (shareId: string | null) => void;
  setPreviewUrl: (url: string) => void;
  setStatus: (status: SandboxStatus) => void;
  setStreaming: (isStreaming: boolean) => void;
  advanceStep: (id: BuildStepId, state: BuildStepState) => void;
  completeSteps: () => void;

  addUserMessage: (text: string) => void;
  beginAssistantMessage: () => void;
  appendAssistantDelta: (text: string) => void;
  upsertToolCall: (call: ToolCallEvent) => void;
  updateToolProgress: (id: string, received: number, path?: string) => void;
  resolveToolCall: (id: string, ok: boolean, output: string) => void;
  stopRunningTools: (reason: string) => void;
  failAssistantMessage: (error: string) => void;

  appendLog: (text: string) => void;
  setFiles: (files: SandboxFile[]) => void;
  upsertFile: (file: SandboxFile) => void;
  selectFile: (path: string) => void;
  setActiveTab: (tab: StudioTab) => void;
  reloadPreview: () => void;
  setGameError: (message: string | null) => void;
}

const emptySession = {
  sandbox: null,
  status: 'idle' as SandboxStatus,
  messages: [] as ChatMessage[],
  logs: [] as LogLine[],
  files: [] as SandboxFile[],
  selectedFilePath: null,
  activeTab: 'preview' as StudioTab,
  isStreaming: false,
  gameError: null,
  shareId: null,
  openError: null,
};

let nextId = 0;
const createId = (prefix: string): string => `${prefix}-${(nextId += 1)}`;

/** Applies a change to the parts of the assistant message that is being streamed. */
function editLastAssistant(messages: ChatMessage[], edit: (parts: MessagePart[]) => MessagePart[]): ChatMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role !== 'assistant') return messages;
  return [...messages.slice(0, -1), { ...last, parts: edit(last.parts) }];
}

function editCall(messages: ChatMessage[], id: string, edit: (call: ToolCallEvent) => ToolCallEvent): ChatMessage[] {
  return editLastAssistant(messages, (parts) =>
    parts.map((part) => (part.type === 'tool' && part.call.id === id ? { type: 'tool', call: edit(part.call) } : part)),
  );
}

export const useStudioStore = create<StudioState>()((set, get) => ({
  ...emptySession,
  started: false,
  pendingPrompt: null,
  buildSteps: freshSteps(),
  previewKey: 0,

  start: (prompt) => set({ ...emptySession, started: true, pendingPrompt: prompt, buildSteps: freshSteps() }),
  takePendingPrompt: () => {
    const prompt = get().pendingPrompt;
    if (prompt !== null) set({ pendingPrompt: null });
    return prompt;
  },
  startOpening: () => set({ ...emptySession, started: true, pendingPrompt: null, buildSteps: freshSteps(), status: 'starting' }),
  showOpened: ({ sandbox, files, messages, playable, shareId }) => {
    set(({ previewKey, buildSteps }) => ({
      sandbox,
      shareId,
      messages: messages.map((message) => ({ ...message, id: createId(message.role) })),
      buildSteps: playable ? buildSteps.map((step) => ({ ...step, state: 'done' })) : buildSteps,
      status: playable ? 'running' : 'idle',
      previewKey: previewKey + 1,
    }));
    get().setFiles(files);
  },
  failOpening: (openError) => set({ ...emptySession, started: false, buildSteps: freshSteps(), openError }),
  resetStudio: () => set({ ...emptySession, started: false, pendingPrompt: null, buildSteps: freshSteps() }),
  resetForNewSandbox: () => set({ ...emptySession, buildSteps: freshSteps() }),

  setSandbox: (sandbox) => set({ sandbox }),
  setShareId: (shareId) => set({ shareId }),
  setPreviewUrl: (url) =>
    set(({ sandbox, previewKey }) => ({
      sandbox: sandbox && { ...sandbox, previewUrl: url },
      previewKey: previewKey + 1,
      gameError: null,
    })),
  setStatus: (status) => set({ status }),
  setStreaming: (isStreaming) => set({ isStreaming }),
  advanceStep: (id, state) =>
    set(({ buildSteps }) => ({
      buildSteps: buildSteps.map((step) => (step.id === id ? { ...step, state } : step)),
      status: state === 'error' ? 'error' : STATUS_BY_STEP[id],
    })),
  completeSteps: () =>
    set(({ buildSteps }) => ({ buildSteps: buildSteps.map((step) => ({ ...step, state: 'done' })), status: 'running' })),

  addUserMessage: (text) =>
    set(({ messages }) => ({
      messages: [...messages, { id: createId('user'), role: 'user', parts: [{ type: 'text', text }] }],
    })),
  beginAssistantMessage: () =>
    set(({ messages }) => ({ messages: [...messages, { id: createId('assistant'), role: 'assistant', parts: [] }] })),
  appendAssistantDelta: (text) =>
    set(({ messages }) => ({
      messages: editLastAssistant(messages, (parts) => {
        const last = parts[parts.length - 1];
        if (last?.type === 'text') return [...parts.slice(0, -1), { type: 'text', text: last.text + text }];
        return text.trim() === '' ? parts : [...parts, { type: 'text', text }];
      }),
    })),
  upsertToolCall: (call) =>
    set(({ messages }) => ({
      messages: editLastAssistant(messages, (parts) => {
        const exists = parts.some((part) => part.type === 'tool' && part.call.id === call.id);
        if (!exists) return [...parts, { type: 'tool', call }];
        return parts.map((part) => (part.type === 'tool' && part.call.id === call.id ? { type: 'tool', call } : part));
      }),
    })),
  updateToolProgress: (id, received, path) =>
    set(({ messages }) => ({ messages: editCall(messages, id, (call) => ({ ...call, received, path: path ?? call.path })) })),
  resolveToolCall: (id, ok, output) =>
    set(({ messages }) => ({
      messages: editCall(messages, id, (call) => ({ ...call, status: ok ? 'done' : 'error', output })),
    })),
  stopRunningTools: (reason) =>
    set(({ messages }) => ({
      messages: editLastAssistant(messages, (parts) =>
        parts.map((part) =>
          part.type === 'tool' && part.call.status === 'running'
            ? { type: 'tool', call: { ...part.call, status: 'error', output: reason } }
            : part,
        ),
      ),
    })),
  failAssistantMessage: (error) =>
    set(({ messages }) => {
      const last = messages[messages.length - 1];
      if (last?.role === 'assistant') return { messages: [...messages.slice(0, -1), { ...last, error }] };
      return { messages: [...messages, { id: createId('assistant'), role: 'assistant', parts: [], error }] };
    }),

  appendLog: (text) =>
    set(({ logs }) => ({
      logs: [...logs, ...text.split('\n').map((line) => ({ id: (nextId += 1), text: line }))].slice(-MAX_LOG_LINES),
    })),
  setFiles: (files) =>
    set(({ selectedFilePath }) => ({
      files,
      selectedFilePath: files.some((file) => file.path === selectedFilePath)
        ? selectedFilePath
        : (files.find((file) => file.path === ENTRY_FILE)?.path ?? files[0]?.path ?? null),
    })),
  upsertFile: (file) =>
    set(({ files }) => ({
      files: [...files.filter((item) => item.path !== file.path), file].sort((a, b) => a.path.localeCompare(b.path)),
      selectedFilePath: file.path,
    })),
  selectFile: (path) => set({ selectedFilePath: path }),
  setActiveTab: (activeTab) => set({ activeTab }),
  reloadPreview: () => set(({ previewKey }) => ({ previewKey: previewKey + 1, gameError: null })),
  setGameError: (gameError) => set({ gameError }),
}));
