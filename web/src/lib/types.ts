export type SandboxStatus = 'idle' | 'provisioning' | 'scaffolding' | 'building' | 'starting' | 'running' | 'error';

export type BuildStepId = 'provision' | 'scaffold' | 'write' | 'preview' | 'live';
export type BuildStepState = 'pending' | 'active' | 'done' | 'error';

export interface BuildStep {
  id: BuildStepId;
  label: string;
  state: BuildStepState;
}

export type ToolName = 'write_file' | 'read_file' | 'run_command';

export interface ToolCallEvent {
  id: string;
  name: ToolName;
  status: 'running' | 'done' | 'error';
  /** File path for write_file and read_file. */
  path?: string;
  /** Full new file contents, for write_file. */
  content?: string;
  /** Shell command, for run_command. */
  command?: string;
  /** Characters of input received so far, while the model is still writing the call. */
  received?: number;
  output?: string;
}

export type MessagePart = { type: 'text'; text: string } | { type: 'tool'; call: ToolCallEvent };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  parts: MessagePart[];
  error?: string;
}

/** A chat message as it is saved. The browser gives it an id when it is shown again. */
export type SavedMessage = Omit<ChatMessage, 'id'>;

export type SandboxMode = 'mock' | 'daytona';
export type AgentProvider = 'anthropic' | 'openai' | 'gemini' | 'demo';

export interface SandboxSession {
  id: string;
  mode: SandboxMode;
  provider: AgentProvider;
  /** Model used for this game. Null for the demo agent. */
  model: string | null;
  /** Null until the preview server is up. */
  previewUrl: string | null;
}

export interface SandboxFile {
  path: string;
  content: string;
}

/** One entry of My Games. */
export interface SavedGame {
  id: string;
  title: string;
  prompt: string;
  updatedAt: string;
  /** False until a build has finished with a working game. */
  playable: boolean;
  /** Set while the game has a public link, which is /play/<shareId>. */
  shareId: string | null;
}

/** What POST /api/games/<id> returns, to carry on with a saved game. */
export interface OpenedGame {
  sandbox: SandboxSession;
  files: SandboxFile[];
  messages: SavedMessage[];
  playable: boolean;
  shareId: string | null;
}

export interface HistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type ChatRequest =
  /** The history is a plain-text transcript, used only if the server no longer has the conversation. */
  { sandboxId: string; prompt: string; history: HistoryTurn[] } | { sandboxId: string; continue: true };

export interface UsageSummary {
  buildsLeft: number;
  buildsPerDay: number;
}

/** What GET /api/me returns. */
export type Account =
  | { mode: 'open' }
  | { mode: 'locked'; message: string }
  | {
      mode: 'login';
      user: { name: string; login: string; image: string | null; invited: boolean; usage: UsageSummary } | null;
    };

/** Everything POST /api/chat can stream, one JSON object per SSE `data:` line. */
export type AgentStreamEvent =
  | { type: 'step'; id: BuildStepId; state: BuildStepState }
  | { type: 'assistant_delta'; text: string }
  | { type: 'tool_call'; call: ToolCallEvent }
  | { type: 'tool_progress'; id: string; received: number; path?: string }
  | { type: 'tool_result'; id: string; ok: boolean; output: string }
  | { type: 'files'; files: SandboxFile[] }
  | { type: 'file'; file: SandboxFile }
  | { type: 'preview'; url: string }
  | { type: 'log'; text: string }
  /** This part of the build is over. Ask for the next one. */
  | { type: 'continue' }
  | { type: 'error'; message: string }
  | { type: 'done' };

export type EmitEvent = (event: AgentStreamEvent) => void;
