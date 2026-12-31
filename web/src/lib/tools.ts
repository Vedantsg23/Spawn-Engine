import 'server-only';
import { readSandboxFile, runSandboxCommand, SandboxNotFoundError, writeSandboxFile } from './daytona';
import type { EmitEvent, ToolCallEvent, ToolName } from './types';

const MAX_FILE_LENGTH = 200_000;

interface ToolDefinition {
  name: ToolName;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: 'string'; description: string }>;
    required: string[];
    additionalProperties: false;
  };
}

export const TOOLS: readonly ToolDefinition[] = [
  {
    name: 'write_file',
    description: 'Create a file, or replace all of its contents. The live preview reloads after each write.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path inside the game folder, such as src/game/main.ts' },
        content: { type: 'string', description: 'The complete new contents of the file' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_file',
    description: 'Read the complete contents of a file.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Path inside the game folder' } },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'run_command',
    description:
      'Run a shell command in the game folder and get its exit code and output. Use it to type check with "npx tsc --noEmit". It stops after 120 seconds.',
    parameters: {
      type: 'object',
      properties: { command: { type: 'string', description: 'The command to run' } },
      required: ['command'],
      additionalProperties: false,
    },
  },
];

export interface ToolOutcome {
  ok: boolean;
  output: string;
}

function readString(input: unknown, key: string): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const value: unknown = Reflect.get(input, key);
  return typeof value === 'string' ? value : undefined;
}

export function describeToolCall(id: string, name: string, input: unknown): ToolCallEvent {
  const known = TOOLS.find((tool) => tool.name === name);
  return {
    id,
    name: known?.name ?? 'run_command',
    status: 'running',
    path: readString(input, 'path'),
    content: name === 'write_file' ? readString(input, 'content') : undefined,
    command: readString(input, 'command') ?? (known ? undefined : name),
  };
}

/** Runs one tool call and streams it to the studio. Failures are returned to the model, not thrown. */
export async function executeTool(
  sandboxId: string,
  id: string,
  name: string,
  input: unknown,
  emit: EmitEvent,
  secondsLeft = Infinity,
): Promise<ToolOutcome> {
  emit({ type: 'tool_call', call: describeToolCall(id, name, input) });
  const outcome = await attempt(sandboxId, name, input, emit, secondsLeft);
  emit({ type: 'tool_result', id, ok: outcome.ok, output: outcome.output });
  return outcome;
}

async function attempt(sandboxId: string, name: string, input: unknown, emit: EmitEvent, secondsLeft: number): Promise<ToolOutcome> {
  // Inputs come straight from a model, so check them before use.
  const missing = TOOLS.find((tool) => tool.name === name)?.parameters.required.filter(
    (key) => readString(input, key) === undefined,
  );
  if (!missing) return { ok: false, output: `Unknown tool: ${name}` };
  if (missing.length > 0) return { ok: false, output: `Missing or invalid input: ${missing.join(', ')}. Send the call again.` };

  const path = readString(input, 'path') ?? '';
  try {
    switch (name) {
      case 'write_file': {
        const content = readString(input, 'content') ?? '';
        if (content.length > MAX_FILE_LENGTH) return { ok: false, output: `File is over ${MAX_FILE_LENGTH} characters. Split it up.` };
        const file = await writeSandboxFile(sandboxId, path, content);
        emit({ type: 'file', file });
        return { ok: true, output: `Wrote ${content.split('\n').length} lines to ${file.path}` };
      }
      case 'read_file':
        return { ok: true, output: await readSandboxFile(sandboxId, path) };
      default: {
        const { exitCode, output } = await runSandboxCommand(sandboxId, readString(input, 'command') ?? '', secondsLeft);
        return { ok: exitCode === 0, output: `Exit code ${exitCode}\n${output || '(no output)'}` };
      }
    }
  } catch (error) {
    if (error instanceof SandboxNotFoundError) throw error;
    return { ok: false, output: error instanceof Error ? error.message : String(error) };
  }
}
