import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { runDemoAgent } from './demo-agent';
import { SYSTEM_PROMPT } from './prompt';
import { describeToolCall, executeTool, TOOLS } from './tools';
import type { AgentProvider, EmitEvent, HistoryTurn } from './types';

export interface AgentRun {
  sandboxId: string;
  prompt: string;
  /** True until the first game has been written. */
  isFirstBuild: boolean;
  history: HistoryTurn[];
  emit: EmitEvent;
  signal: AbortSignal;
}

export interface AgentConfig {
  provider: AgentProvider;
  model: string | null;
}

const DEFAULT_MODELS = { anthropic: 'claude-opus-5-6', openai: 'gpt-6.3-astra' } as const;
const MAX_TURNS = 24;
const MAX_STREAM_RETRIES = 2;

/** A problem worth showing to the person as written. */
export class AgentError extends Error {
  override name = 'AgentError';
}

export function getAgentConfig(): AgentConfig {
  const requested = process.env.AI_PROVIDER?.trim().toLowerCase();
  const keys = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY };
  const candidates = requested === 'openai' ? (['openai'] as const) : requested === 'anthropic' ? (['anthropic'] as const) : (['anthropic', 'openai'] as const);
  const provider = candidates.find((name) => keys[name]);
  if (!provider) return { provider: 'demo', model: null };
  return { provider, model: process.env.AI_MODEL?.trim() || DEFAULT_MODELS[provider] };
}

export async function runAgent(run: AgentRun): Promise<void> {
  const { provider, model } = getAgentConfig();
  if (provider === 'anthropic' && model) return runAnthropic(run, model);
  if (provider === 'openai' && model) return runOpenAI(run, model);
  return runDemoAgent(run);
}

/** Forgets the conversation of a deleted sandbox. */
export function clearConversation(sandboxId: string): void {
  anthropicHistory.delete(sandboxId);
  openaiHistory.delete(sandboxId);
}

const shared = globalThis as typeof globalThis & {
  __spawnAnthropicHistory?: Map<string, Anthropic.Beta.BetaMessageParam[]>;
  __spawnOpenAIHistory?: Map<string, string>;
};
const anthropicHistory = (shared.__spawnAnthropicHistory ??= new Map());
const openaiHistory = (shared.__spawnOpenAIHistory ??= new Map());

/** Used when the server restarted and lost the conversation, but the sandbox is still there. */
function withRecap(run: AgentRun): string {
  if (run.history.length === 0) return run.prompt;
  const recap = run.history.map((turn) => `${turn.role === 'user' ? 'Player' : 'You'}: ${turn.text}`).join('\n');
  return `Earlier in this project:\n${recap}\n\nThe current game is in src/game/main.ts. Read it before you change it.\n\nNew request: ${run.prompt}`;
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || error instanceof Anthropic.APIUserAbortError || error instanceof OpenAI.APIUserAbortError;
}

// --- Anthropic ---------------------------------------------------------------

const ANTHROPIC_TOOLS: Anthropic.Beta.BetaTool[] = TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  input_schema: { ...tool.parameters, required: [...tool.parameters.required] },
  // Streams long files as they are written, so the studio can show progress.
  eager_input_streaming: true,
}));

/** Request options that only newer models accept. AI_MODEL can name an older one. */
function anthropicOptions(model: string): Partial<Anthropic.Beta.MessageCreateParamsStreaming> & { max_tokens: number } {
  const showsUpdates = /^claude-(opus|sonnet)-5-[5-9]|^claude-(fable|mythos)-5/.test(model);
  const hasFallbacks = showsUpdates || model === 'claude-opus-5';
  if (!/^claude-\w+-5/.test(model)) return { max_tokens: 32_000 };
  const betas: Anthropic.Beta.AnthropicBeta[] = [];
  if (showsUpdates) betas.push('thinking-display-updates-2026-08-18');
  if (hasFallbacks) betas.push('server-side-fallback-2026-07-01');
  return {
    max_tokens: 128_000,
    thinking: { type: 'adaptive', ...(showsUpdates && { display: 'updates' as const }) },
    output_config: { effort: 'medium' },
    betas,
    // If a safety classifier wrongly declines a request, retry it on the recommended model.
    ...(hasFallbacks && { fallbacks: 'default' as const }),
  };
}

/** After a mid-response fallback, the declined model's thinking and tool calls must not be sent back or run. */
function usableContent(content: Anthropic.Beta.BetaContentBlock[]): Anthropic.Beta.BetaContentBlock[] {
  const boundary = content.findLastIndex((block) => block.type === 'fallback');
  return content.filter((block, index) => index >= boundary || block.type === 'text' || block.type === 'fallback');
}

async function runAnthropic(run: AgentRun, model: string): Promise<void> {
  const { sandboxId, emit, signal } = run;
  const client = new Anthropic();
  const options = anthropicOptions(model);
  const saved = anthropicHistory.get(sandboxId);
  // Only whole turns are saved, so a stopped or failed run never leaves an unanswered tool call.
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...(saved ?? []),
    { role: 'user', content: saved ? run.prompt : withRecap(run) },
  ];
  let retries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await streamAnthropicTurn(
        client.beta.messages.stream(
          {
            ...options,
            model,
            system: SYSTEM_PROMPT,
            tools: ANTHROPIC_TOOLS,
            messages,
            cache_control: { type: 'ephemeral' },
          },
          { signal },
        ),
        emit,
      );
      retries = 0;
    } catch (error) {
      if (isAbort(error, signal)) return;
      // Not an API error: the connection dropped, or a tool call was not valid JSON. Ask again.
      if (error instanceof Anthropic.APIError || (retries += 1) > MAX_STREAM_RETRIES) throw describeAnthropicError(error, model);
      emit({ type: 'log', text: '[agent] response was interrupted, retrying' });
      continue;
    }

    const content = usableContent(message.content);
    const calls = content.filter((block) => block.type === 'tool_use');
    emit({
      type: 'log',
      text: `[agent] ${message.model}: ${message.usage.output_tokens} tokens written, ${message.usage.cache_read_input_tokens ?? 0} read from cache`,
    });

    if (message.stop_reason === 'refusal') {
      throw new AgentError('The model declined this request. Try describing the game in a different way.');
    }
    if (message.stop_reason === 'max_tokens') {
      throw new AgentError('The response hit the length limit before it finished. Ask for a smaller change.');
    }
    if (message.stop_reason !== 'tool_use') {
      if (content.length > 0) messages.push({ role: 'assistant', content });
      anthropicHistory.set(sandboxId, messages);
      return;
    }

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      if (signal.aborted) return;
      const { ok, output } = await executeTool(sandboxId, call.id, call.name, call.input, emit);
      results.push({ type: 'tool_result', tool_use_id: call.id, content: output, is_error: !ok });
    }
    messages.push({ role: 'assistant', content }, { role: 'user', content: results });
    anthropicHistory.set(sandboxId, [...messages]);
  }
  throw new AgentError(`Stopped after ${MAX_TURNS} steps. The game so far is saved, so you can ask me to continue.`);
}

async function streamAnthropicTurn(
  stream: ReturnType<Anthropic['beta']['messages']['stream']>,
  emit: EmitEvent,
): Promise<Anthropic.Beta.BetaMessage> {
  let progress: ToolProgress | null = null;
  let wroteText = false;
  for await (const event of stream) {
    if (event.type === 'content_block_start') {
      if (wroteText) emit({ type: 'assistant_delta', text: '\n\n' });
      wroteText = false;
      progress = null;
      if (event.content_block.type === 'tool_use') {
        progress = new ToolProgress(event.content_block.id, event.content_block.name, emit);
      }
    } else if (event.type === 'content_block_delta') {
      // With display "updates", non-empty thinking text is a progress note written for the person.
      const text = event.delta.type === 'text_delta' ? event.delta.text : event.delta.type === 'thinking_delta' ? event.delta.thinking : '';
      if (text) {
        wroteText = true;
        emit({ type: 'assistant_delta', text });
      }
      if (event.delta.type === 'input_json_delta') progress?.add(event.delta.partial_json);
    }
  }
  if (wroteText) emit({ type: 'assistant_delta', text: '\n\n' });
  return stream.finalMessage();
}

function describeAnthropicError(error: unknown, model: string): Error {
  if (error instanceof Anthropic.AuthenticationError) return new AgentError('Anthropic rejected the API key. Check ANTHROPIC_API_KEY.');
  if (error instanceof Anthropic.NotFoundError) return new AgentError(`Anthropic has no model called "${model}". Check AI_MODEL.`);
  if (error instanceof Anthropic.RateLimitError) return new AgentError('Anthropic rate limit reached. Wait a minute, then try again.');
  if (error instanceof Anthropic.APIConnectionError) return new AgentError('Could not reach the Anthropic API. Check your connection.');
  if (error instanceof Anthropic.APIError) return new AgentError(`Anthropic API error ${error.status ?? ''}: ${error.message}`);
  return error instanceof Error ? error : new Error(String(error));
}

// --- OpenAI ------------------------------------------------------------------

const OPENAI_TOOLS: OpenAI.Responses.FunctionTool[] = TOOLS.map((tool) => ({
  type: 'function',
  name: tool.name,
  description: tool.description,
  parameters: { ...tool.parameters },
  strict: true,
}));

async function runOpenAI(run: AgentRun, model: string): Promise<void> {
  const { sandboxId, emit, signal } = run;
  const client = new OpenAI();
  let previousId: string | undefined = openaiHistory.get(sandboxId);
  let input: OpenAI.Responses.ResponseInput = [{ role: 'user', content: previousId ? run.prompt : withRecap(run) }];

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    let response: OpenAI.Responses.Response | null = null;
    try {
      const stream = await client.responses.create(
        { model, instructions: SYSTEM_PROMPT, tools: OPENAI_TOOLS, input, previous_response_id: previousId, stream: true },
        { signal },
      );
      const progress = new Map<string, ToolProgress>();
      for await (const event of stream) {
        switch (event.type) {
          case 'response.output_text.delta':
            emit({ type: 'assistant_delta', text: event.delta });
            break;
          case 'response.output_text.done':
            emit({ type: 'assistant_delta', text: '\n\n' });
            break;
          case 'response.output_item.added':
            if (event.item.type === 'function_call' && event.item.id) {
              progress.set(event.item.id, new ToolProgress(event.item.call_id, event.item.name, emit));
            }
            break;
          case 'response.function_call_arguments.delta':
            progress.get(event.item_id)?.add(event.delta);
            break;
          case 'response.completed':
          case 'response.incomplete':
          case 'response.failed':
            response = event.response;
            break;
          case 'error':
            throw new AgentError(`OpenAI error: ${event.message}`);
        }
      }
    } catch (error) {
      if (isAbort(error, signal)) return;
      throw describeOpenAIError(error, model);
    }

    if (!response) throw new AgentError('The connection to OpenAI closed early. Try again.');
    if (response.status === 'failed') throw new AgentError(`OpenAI error: ${response.error?.message ?? 'the response failed'}`);
    if (response.status === 'incomplete') throw new AgentError('The response stopped before it finished. Ask for a smaller change.');
    emit({ type: 'log', text: `[agent] ${response.model}: ${response.usage?.output_tokens ?? 0} tokens written` });

    const calls = response.output.filter((item) => item.type === 'function_call');
    if (calls.length === 0) {
      openaiHistory.set(sandboxId, response.id);
      return;
    }
    input = [];
    for (const call of calls) {
      if (signal.aborted) return;
      const { output } = await executeTool(sandboxId, call.call_id, call.name, parseJson(call.arguments), emit);
      input.push({ type: 'function_call_output', call_id: call.call_id, output });
    }
    previousId = response.id;
  }
  throw new AgentError(`Stopped after ${MAX_TURNS} steps. The game so far is saved, so you can ask me to continue.`);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function describeOpenAIError(error: unknown, model: string): Error {
  if (error instanceof OpenAI.AuthenticationError) return new AgentError('OpenAI rejected the API key. Check OPENAI_API_KEY.');
  if (error instanceof OpenAI.NotFoundError) return new AgentError(`OpenAI has no model called "${model}". Check AI_MODEL.`);
  if (error instanceof OpenAI.RateLimitError) return new AgentError('OpenAI rate limit or quota reached. Wait a minute, or check your plan.');
  if (error instanceof OpenAI.APIConnectionError) return new AgentError('Could not reach the OpenAI API. Check your connection.');
  if (error instanceof OpenAI.APIError) return new AgentError(`OpenAI API error ${error.status ?? ''}: ${error.message}`);
  return error instanceof Error ? error : new Error(String(error));
}

// --- Shared ------------------------------------------------------------------

/** Shows a tool call as soon as it starts, then counts what the model has written into it. */
class ToolProgress {
  private json = '';
  private reported = 0;
  private path: string | undefined;

  constructor(
    private readonly id: string,
    name: string,
    private readonly emit: EmitEvent,
  ) {
    emit({ type: 'tool_call', call: describeToolCall(id, name, null) });
  }

  add(fragment: string): void {
    this.json += fragment;
    this.path ??= /"path"\s*:\s*"([^"\\]+)"/.exec(this.json)?.[1];
    if (this.json.length - this.reported < 160) return;
    this.reported = this.json.length;
    this.emit({ type: 'tool_progress', id: this.id, received: this.json.length, path: this.path });
  }
}
