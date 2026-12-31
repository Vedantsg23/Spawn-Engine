import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI, type Interactions } from '@google/genai';
import OpenAI from 'openai';
import type { Clock } from './clock';
import { loadConversation, saveConversation } from './conversations';
import { runDemoAgent } from './demo-agent';
import { affordableOutput, costInUsd, interruptedCostInUsd } from './prices';
import { SYSTEM_PROMPT } from './prompt';
import { Review, withoutWords, type ReviewRequest } from './review';
import { describeToolCall, executeTool, TOOLS } from './tools';
import type { AgentProvider, EmitEvent, HistoryTurn } from './types';
import type { Meter } from './usage';

export interface AgentRun {
  sandboxId: string;
  prompt: string;
  /** True until the first game has been written. */
  isFirstBuild: boolean;
  /** True when an earlier part of this build ran out of time and saved its place. */
  isNextPart: boolean;
  history: HistoryTurn[];
  meter: Meter;
  clock: Clock;
  emit: EmitEvent;
  signal: AbortSignal;
}

export interface AgentConfig {
  provider: AgentProvider;
  model: string | null;
}

const DEFAULT_MODELS = { anthropic: 'claude-opus-5-6', openai: 'gpt-6.3-astra', gemini: 'gemini-helium' } as const;
const PROVIDERS = ['anthropic', 'openai', 'gemini'] as const;
const MAX_TURNS = 24;
const MAX_STREAM_RETRIES = 2;
/** A response only starts while this much of the part is left, so that it has time to finish. */
const SHARE_TO_START = 0.5;

/** "paused" means that the next part has to carry on from the saved conversation. */
export type AgentResult = 'finished' | 'paused';

/** A problem worth showing to the person as written. */
export class AgentError extends Error {
  override name = 'AgentError';
}

export function getAgentConfig(): AgentConfig {
  const requested = process.env.AI_PROVIDER?.trim().toLowerCase();
  const keys = { anthropic: process.env.ANTHROPIC_API_KEY, openai: process.env.OPENAI_API_KEY, gemini: process.env.GEMINI_API_KEY };
  const chosen = PROVIDERS.find((name) => name === requested);
  const provider = (chosen ? [chosen] : PROVIDERS).find((name) => keys[name]);
  if (!provider) return { provider: 'demo', model: null };
  return { provider, model: process.env.AI_MODEL?.trim() || DEFAULT_MODELS[provider] };
}

export async function runAgent(run: AgentRun): Promise<AgentResult> {
  const { provider, model } = getAgentConfig();
  if (provider === 'anthropic' && model) return runAnthropic(run, model);
  if (provider === 'openai' && model) return runOpenAI(run, model);
  if (provider === 'gemini' && model) return runGemini(run, model);
  await runDemoAgent(run);
  return 'finished';
}

/** Saved after each run. A conversation with another provider is ignored. */
type SavedConversation =
  | { provider: 'anthropic'; messages: Anthropic.Beta.BetaMessageParam[] }
  | { provider: 'openai'; previousId?: string; input: OpenAI.Responses.ResponseInput; contextTokens: number }
  | { provider: 'gemini'; steps: Interactions.Step[] };

async function loadSaved<P extends SavedConversation['provider']>(run: AgentRun, provider: P) {
  const saved = (await loadConversation(run.sandboxId)) as SavedConversation | null;
  if (saved?.provider === provider) return saved as Extract<SavedConversation, { provider: P }>;
  if (run.isNextPart) throw new AgentError('The saved build could not be found. Send your message again.');
  return null;
}

/** Used when the server restarted and lost the conversation, but the sandbox is still there. */
function withRecap(run: AgentRun): string {
  if (run.history.length === 0) return run.prompt;
  const recap = run.history.map((turn) => `${turn.role === 'user' ? 'Player' : 'You'}: ${turn.text}`).join('\n');
  return `Earlier in this project:\n${recap}\n\nThe current game is in src/game/main.ts. Read it before you change it.\n\nNew request: ${run.prompt}`;
}

const MIN_OUTPUT = 2000;

/** Caps one response at what is left of today's AI budget. Input is not counted, so a budget can run over slightly. */
async function maxOutput(meter: Meter, model: string, wanted: number): Promise<number> {
  const allowed = Math.min(wanted, affordableOutput(model, await meter.remainingUsd()));
  if (allowed < MIN_OUTPUT) throw new AgentError(BUDGET_GONE);
  return allowed;
}

const BUDGET_GONE = "Today's AI budget is used up. The game so far is saved, and the budget resets at midnight UTC.";

/** What was exchanged so far, for charging a response that never finished. */
class Exchange {
  private readonly startedAt = Date.now();
  private outputChars = 0;
  /** True once the provider has begun to answer, which is when it starts to bill. */
  started = false;

  constructor(private readonly inputChars: number) {}

  receive(text: string): void {
    this.outputChars += text.length;
  }

  interruptedCost(model: string): number {
    const seconds = (Date.now() - this.startedAt) / 1000;
    return interruptedCostInUsd(model, { inputChars: this.inputChars, outputChars: this.outputChars, seconds });
  }
}

const TOO_SLOW = 'One step took too long to write. The game so far is saved. Ask for a smaller change.';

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

async function runAnthropic(run: AgentRun, model: string): Promise<AgentResult> {
  const { sandboxId, meter, clock } = run;
  const review = new Review(run);
  const { emit } = review;
  /** What the review sent the model back to do, for its next response only. */
  let request: ReviewRequest | null = null;
  const signal = AbortSignal.any([run.signal, clock.timeUp]);
  const client = new Anthropic();
  const options = anthropicOptions(model);
  const saved = (await loadSaved(run, 'anthropic'))?.messages;
  const messages: Anthropic.Beta.BetaMessageParam[] = [...(saved ?? [])];
  if (!run.isNextPart) messages.push({ role: 'user', content: saved ? run.prompt : withRecap(run) });
  // Messages are only added in whole turns, so a stopped or failed run never leaves an unanswered tool call.
  const save = (): Promise<void> => saveConversation(sandboxId, { provider: 'anthropic', messages } satisfies SavedConversation);
  let retries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const startedEarly = clock.hasShare(0.9);
    if (!clock.hasShare(SHARE_TO_START)) {
      await save();
      return 'paused';
    }
    let message: Anthropic.Beta.BetaMessage;
    const maxTokens = await maxOutput(meter, model, options.max_tokens);
    const exchange = new Exchange(SYSTEM_PROMPT.length + JSON.stringify(messages).length);
    try {
      message = await streamAnthropicTurn(
        client.beta.messages.stream(
          {
            ...options,
            max_tokens: maxTokens,
            model,
            system: SYSTEM_PROMPT,
            tools: ANTHROPIC_TOOLS,
            messages,
            cache_control: { type: 'ephemeral' },
          },
          { signal },
        ),
        request?.isQuiet ? withoutWords(emit) : emit,
        exchange,
      );
      retries = 0;
    } catch (error) {
      if (exchange.started || isAbort(error, signal)) await meter.charge(exchange.interruptedCost(model));
      if (run.signal.aborted) return 'finished';
      if (clock.timeUp.aborted) {
        // A whole part was not enough, so another one would not be either.
        if (startedEarly) throw new AgentError(TOO_SLOW);
        await save();
        return 'paused';
      }
      // Not an API error: the connection dropped, or a tool call was not valid JSON. Ask again.
      if (error instanceof Anthropic.APIError || (retries += 1) > MAX_STREAM_RETRIES) throw describeAnthropicError(error, model);
      emit({ type: 'log', text: '[agent] response was interrupted, retrying' });
      continue;
    }

    const { usage } = message;
    await meter.charge(
      costInUsd(message.model, {
        input: usage.input_tokens,
        cacheWrite: usage.cache_creation_input_tokens ?? 0,
        cacheRead: usage.cache_read_input_tokens ?? 0,
        output: usage.output_tokens,
      }),
    );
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
      if (maxTokens < options.max_tokens) throw new AgentError(BUDGET_GONE);
      throw new AgentError('The response hit the length limit before it finished. Ask for a smaller change.');
    }
    if (message.stop_reason !== 'tool_use') {
      if (content.length > 0) messages.push({ role: 'assistant', content });
      request = await review.next();
      if (request) messages.push({ role: 'user', content: request.text });
      await save();
      if (!request) return 'finished';
      continue;
    }

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      if (run.signal.aborted) return 'finished';
      const { ok, output } = await executeTool(sandboxId, call.id, call.name, call.input, emit, clock.secondsLeft());
      results.push({ type: 'tool_result', tool_use_id: call.id, content: output, is_error: !ok });
    }
    request = null;
    messages.push({ role: 'assistant', content }, { role: 'user', content: results });
    await save();
  }
  throw new AgentError(`Stopped after ${MAX_TURNS} steps. The game so far is saved, so you can ask me to continue.`);
}

async function streamAnthropicTurn(
  stream: ReturnType<Anthropic['beta']['messages']['stream']>,
  emit: EmitEvent,
  exchange: Exchange,
): Promise<Anthropic.Beta.BetaMessage> {
  let progress: ToolProgress | null = null;
  let wroteText = false;
  for await (const event of stream) {
    exchange.started = true;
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
      const json = event.delta.type === 'input_json_delta' ? event.delta.partial_json : '';
      if (json) progress?.add(json);
      exchange.receive(text + json);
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

const OPENAI_MAX_OUTPUT = 128_000;

async function runOpenAI(run: AgentRun, model: string): Promise<AgentResult> {
  const { sandboxId, meter, clock } = run;
  const review = new Review(run);
  const { emit } = review;
  /** What the review sent the model back to do, for its next response only. */
  let request: ReviewRequest | null = null;
  const signal = AbortSignal.any([run.signal, clock.timeUp]);
  const client = new OpenAI();
  const saved = await loadSaved(run, 'openai');
  let previousId = saved?.previousId;
  let contextTokens = saved?.contextTokens ?? 0;
  let input: OpenAI.Responses.ResponseInput = saved?.input ?? [];
  if (!run.isNextPart) input = [...input, { role: 'user', content: saved ? run.prompt : withRecap(run) }];
  const save = (): Promise<void> =>
    saveConversation(sandboxId, { provider: 'openai', previousId, input, contextTokens } satisfies SavedConversation);

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const startedEarly = clock.hasShare(0.9);
    if (!clock.hasShare(SHARE_TO_START)) {
      await save();
      return 'paused';
    }
    let response: OpenAI.Responses.Response | null = null;
    const needsTool: boolean = request?.needsTool ?? false;
    const maxTokens = await maxOutput(meter, model, OPENAI_MAX_OUTPUT);
    // Earlier turns are stored by OpenAI, so their size is taken from the last reported usage.
    const exchange = new Exchange(SYSTEM_PROMPT.length + JSON.stringify(input).length + contextTokens * 3);
    try {
      const stream: AsyncIterable<OpenAI.Responses.ResponseStreamEvent> = await client.responses.create(
        { model, instructions: SYSTEM_PROMPT, tools: OPENAI_TOOLS, input, previous_response_id: previousId, ...(needsTool && { tool_choice: 'required' as const }), ...(maxTokens < OPENAI_MAX_OUTPUT && { max_output_tokens: maxTokens }), stream: true },
        { signal },
      );
      const progress = new Map<string, ToolProgress>();
      const say = request?.isQuiet ? withoutWords(emit) : emit;
      for await (const event of stream) {
        exchange.started = true;
        switch (event.type) {
          case 'response.output_text.delta':
            exchange.receive(event.delta);
            say({ type: 'assistant_delta', text: event.delta });
            break;
          case 'response.output_text.done':
            say({ type: 'assistant_delta', text: '\n\n' });
            break;
          case 'response.output_item.added':
            if (event.item.type === 'function_call' && event.item.id) {
              progress.set(event.item.id, new ToolProgress(event.item.call_id, event.item.name, emit));
            }
            break;
          case 'response.function_call_arguments.delta':
            exchange.receive(event.delta);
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
      if (exchange.started || isAbort(error, signal)) await meter.charge(exchange.interruptedCost(model));
      if (run.signal.aborted) return 'finished';
      if (clock.timeUp.aborted) {
        if (startedEarly) throw new AgentError(TOO_SLOW);
        await save();
        return 'paused';
      }
      throw describeOpenAIError(error, model);
    }

    if (response?.usage) {
      const { input_tokens, input_tokens_details: details, output_tokens } = response.usage;
      const cacheRead = details?.cached_tokens ?? 0;
      const cacheWrite = details?.cache_write_tokens ?? 0;
      contextTokens = input_tokens + output_tokens;
      await meter.charge(
        costInUsd(response.model, { input: input_tokens - cacheRead - cacheWrite, cacheWrite, cacheRead, output: output_tokens }),
      );
    } else {
      await meter.charge(exchange.interruptedCost(model));
    }
    if (!response) throw new AgentError('The connection to OpenAI closed early. Try again.');
    if (response.status === 'failed') throw new AgentError(`OpenAI error: ${response.error?.message ?? 'the response failed'}`);
    if (response.status === 'incomplete' && maxTokens < OPENAI_MAX_OUTPUT) throw new AgentError(BUDGET_GONE);
    if (response.status === 'incomplete') throw new AgentError('The response stopped before it finished. Ask for a smaller change.');
    emit({ type: 'log', text: `[agent] ${response.model}: ${response.usage?.output_tokens ?? 0} tokens written` });

    const calls = response.output.filter((item) => item.type === 'function_call');
    const results: OpenAI.Responses.ResponseInput = [];
    for (const call of calls) {
      if (run.signal.aborted) return 'finished';
      const { output } = await executeTool(sandboxId, call.call_id, call.name, parseJson(call.arguments), emit, clock.secondsLeft());
      results.push({ type: 'function_call_output', call_id: call.call_id, output });
    }
    request = calls.length === 0 ? await review.next() : null;
    previousId = response.id;
    input = request ? [{ role: 'user', content: request.text }] : results;
    await save();
    if (calls.length === 0 && !request) return 'finished';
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

// --- Gemini ------------------------------------------------------------------

const GEMINI_TOOLS: Interactions.Tool[] = TOOLS.map((tool) => ({
  type: 'function',
  name: tool.name,
  description: tool.description,
  parameters: tool.parameters,
}));

/** The most that Gemini writes in one normal response, thinking included. */
const GEMINI_MAX_OUTPUT = 65_536;

async function runGemini(run: AgentRun, model: string): Promise<AgentResult> {
  const { sandboxId, meter, clock } = run;
  const review = new Review(run);
  const { emit } = review;
  /** What the review sent the model back to do, for its next response only. */
  let request: ReviewRequest | null = null;
  const signal = AbortSignal.any([run.signal, clock.timeUp]);
  // Set here because the library's own default changes between releases. Google documents Helium on v1beta.
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, apiVersion: 'v1beta' });
  const saved = (await loadSaved(run, 'gemini'))?.steps;
  // The whole conversation is sent each time, so a game can be picked up again after Google has forgotten it.
  const steps: Interactions.Step[] = [...(saved ?? [])];
  if (!run.isNextPart) steps.push({ type: 'user_input', content: [{ type: 'text', text: saved ? run.prompt : withRecap(run) }] });
  // Steps are only added in whole turns, so a stopped or failed run never leaves an unanswered tool call.
  const save = (): Promise<void> => saveConversation(sandboxId, { provider: 'gemini', steps } satisfies SavedConversation);
  let retries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const startedEarly = clock.hasShare(0.9);
    if (!clock.hasShare(SHARE_TO_START)) {
      await save();
      return 'paused';
    }
    let answer: GeminiAnswer;
    const maxTokens = await maxOutput(meter, model, GEMINI_MAX_OUTPUT);
    const exchange = new Exchange(SYSTEM_PROMPT.length + JSON.stringify(steps).length);
    try {
      const stream = await client.interactions.create(
        {
          model,
          system_instruction: SYSTEM_PROMPT,
          tools: GEMINI_TOOLS,
          input: steps,
          store: false,
          stream: true,
          // One request at a time, so that each is checked against the budget.
          automatic_continuation: false,
          generation_config: {
            max_output_tokens: maxTokens,
            // Older models do not all accept a level.
            ...(/^gemini-(helium|4-)/.test(model) && { thinking_level: 'medium' as const }),
            ...(request?.needsTool && { tool_choice: 'any' as const }),
          },
        },
        { signal },
      );
      answer = await readGeminiAnswer(stream, request?.isQuiet ? withoutWords(emit) : emit, exchange);
    } catch (error) {
      if (exchange.started || isAbort(error, signal)) await meter.charge(exchange.interruptedCost(model));
      if (run.signal.aborted) return 'finished';
      if (clock.timeUp.aborted) {
        if (startedEarly) throw new AgentError(TOO_SLOW);
        await save();
        return 'paused';
      }
      if (isGeminiBusy(error) && (retries += 1) <= MAX_STREAM_RETRIES && clock.secondsLeft() > 60) {
        emit({ type: 'log', text: `[agent] Gemini is busy or at its rate limit, trying again in ${GEMINI_WAIT_SECONDS} seconds` });
        await waitFor(GEMINI_WAIT_SECONDS, signal);
        continue;
      }
      throw describeGeminiError(error, model);
    }

    const { usage, status } = answer;
    const isCutOff = status === 'incomplete' || status === 'requires_continuation';
    if (usage) {
      const cacheRead = usage.total_cached_tokens ?? 0;
      await meter.charge(
        costInUsd(model, {
          input: 0,
          cacheWrite: Math.max(0, (usage.total_input_tokens ?? 0) - cacheRead),
          cacheRead,
          output: (usage.total_output_tokens ?? 0) + (usage.total_thought_tokens ?? 0),
        }),
      );
    } else {
      await meter.charge(exchange.interruptedCost(model));
    }
    const isComplete = status === 'completed' || status === 'requires_action';
    // The connection dropped, or Gemini wrote a tool call that Google could not read. Ask again.
    if (!isComplete && !isCutOff && (retries += 1) <= MAX_STREAM_RETRIES) {
      emit({ type: 'log', text: `[agent] Gemini stopped early (${status ?? 'connection closed'}), trying again` });
      continue;
    }
    if (!status) throw new AgentError('The connection to Gemini closed early. Try again.');
    if (isCutOff && maxTokens < GEMINI_MAX_OUTPUT) throw new AgentError(BUDGET_GONE);
    if (isCutOff) throw new AgentError('The response hit the length limit before it finished. Ask for a smaller change.');
    if (!isComplete) throw new AgentError('Gemini stopped without an answer. Try describing the game in a different way.');
    retries = 0;
    emit({ type: 'log', text: `[agent] ${model}: ${usage?.total_output_tokens ?? 0} tokens written, ${usage?.total_cached_tokens ?? 0} read from cache` });

    const results: Interactions.Step[] = [];
    for (const step of answer.steps) {
      if (step.type !== 'function_call') continue;
      if (run.signal.aborted) return 'finished';
      const { ok, output } = await executeTool(sandboxId, step.id, step.name, step.arguments, emit, clock.secondsLeft());
      results.push({ type: 'function_result', call_id: step.id, name: step.name, result: [{ type: 'text', text: output }], is_error: !ok });
    }
    steps.push(...answer.steps, ...results);
    request = results.length === 0 ? await review.next() : null;
    if (request) steps.push({ type: 'user_input', content: [{ type: 'text', text: request.text }] });
    await save();
    if (results.length === 0 && !request) return 'finished';
  }
  throw new AgentError(`Stopped after ${MAX_TURNS} steps. The game so far is saved, so you can ask me to continue.`);
}

interface GeminiAnswer {
  /** Complete steps, thoughts and their signatures included, because Gemini needs them back unchanged. */
  steps: Interactions.Step[];
  /** Missing when the stream ended too soon. */
  status?: string;
  usage?: Interactions.Usage;
}

async function readGeminiAnswer(stream: AsyncIterable<Interactions.InteractionSSEEvent>, emit: EmitEvent, exchange: Exchange): Promise<GeminiAnswer> {
  const open = new Map<number, { step: Interactions.Step; json: string; progress?: ToolProgress }>();
  const answer: GeminiAnswer = { steps: [] };
  for await (const event of stream) {
    exchange.started = true;
    if (event.event_type === 'error') throw new AgentError(`Gemini error: ${event.error?.message ?? 'the response failed'}`);
    if (event.event_type === 'interaction.completed') {
      answer.status = event.interaction.status;
      answer.usage = event.interaction.usage;
    } else if (event.event_type === 'step.start') {
      const { step } = event;
      open.set(event.index, { step, json: '', progress: step.type === 'function_call' ? new ToolProgress(step.id, step.name, emit) : undefined });
      if (step.type === 'model_output') for (const part of step.content ?? []) if (part.type === 'text') emit({ type: 'assistant_delta', text: part.text });
    } else if (event.event_type === 'step.delta') {
      const current = open.get(event.index);
      if (!current) continue;
      const { step } = current;
      const { delta } = event;
      if (delta.type === 'text' && step.type === 'model_output') {
        const last = (step.content ??= []).at(-1);
        if (last?.type === 'text') last.text += delta.text;
        else step.content.push({ type: 'text', text: delta.text });
        exchange.receive(delta.text);
        emit({ type: 'assistant_delta', text: delta.text });
      } else if (delta.type === 'thought_signature' && step.type === 'thought') {
        step.signature = (step.signature ?? '') + (delta.signature ?? '');
      } else if (delta.type === 'arguments_delta') {
        current.json += delta.arguments ?? '';
        exchange.receive(delta.arguments ?? '');
        current.progress?.add(delta.arguments ?? '');
      }
    } else if (event.event_type === 'step.stop') {
      const current = open.get(event.index);
      if (!current) continue;
      open.delete(event.index);
      const { step, json } = current;
      if (step.type === 'function_call' && json) {
        const input = parseJson(json);
        // Left empty when the JSON is broken. The tool then tells the model what is missing.
        step.arguments = typeof input === 'object' && input !== null ? { ...input } : {};
      }
      if (step.type === 'model_output') emit({ type: 'assistant_delta', text: '\n\n' });
      answer.steps.push(step);
    }
  }
  return answer;
}

const GEMINI_WAIT_SECONDS = 15;

function isGeminiBusy(error: unknown): boolean {
  return error instanceof Error && [429, 500, 503].includes(Number(Reflect.get(error, 'status')));
}

/** Also ends when the signal aborts. The loop then notices by itself. */
function waitFor(seconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, seconds * 1000);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });
}

function describeGeminiError(error: unknown, model: string): Error {
  if (!(error instanceof Error) || error instanceof AgentError) return error instanceof Error ? error : new Error(String(error));
  const status: unknown = Reflect.get(error, 'status');
  if (status === 401 || status === 403 || /api key/i.test(error.message)) return new AgentError('Google rejected the API key. Check GEMINI_API_KEY.');
  if (status === 404) return new AgentError(`Gemini has no model called "${model}". Check AI_MODEL.`);
  if (status === 429) {
    return new AgentError('Gemini\'s rate limit is reached. The game so far is saved. Wait a minute and ask me to continue. Free keys also have a daily limit.');
  }
  if (typeof status === 'number') return new AgentError(`Gemini API error ${error.message}`);
  return new AgentError('Could not reach the Gemini API. Try again.');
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
