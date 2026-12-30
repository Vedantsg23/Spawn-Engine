/** Turns token counts into US dollars, so that daily budgets mean the same for every model. */

export interface TokenCount {
  /** Input that was neither read from nor written to the cache. */
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

interface Price {
  input: number;
  cacheRead: number;
  output: number;
  /** Some models charge more for a whole request once its input passes a size. */
  long?: { over: number; input: number; output: number };
}

// US dollars per million tokens, from the providers' price lists on 2026-12-30.
const PRICES: Record<string, Price> = {
  // From 2027 on, reading a prompt into Gemini's cache costs extra. Answers do not say how much was, so all new input counts as that.
  'gemini-helium': { input: 1.5, cacheRead: 0.075, output: 7.5 },
  'gemini-4-hydrogen': { input: 1.5, cacheRead: 0.075, output: 7.5 },
  'gemini-4-neon': { input: 3, cacheRead: 0.15, output: 15 },
  'gemini-4-carbon': { input: 4, cacheRead: 0.2, output: 20 },
  // The price from January 2027.
  'gemini-3.8-flash': { input: 1.5, cacheRead: 0.15, output: 7.5 },
  'gemini-3.5-flash-lite': { input: 0.3, cacheRead: 0.03, output: 2.5 },
  'claude-fable-5-2': { input: 8, cacheRead: 0.2, output: 40 },
  'claude-opus-5-6': { input: 4, cacheRead: 0.2, output: 20 },
  'claude-opus-5-5': { input: 4, cacheRead: 0.2, output: 20 },
  'claude-opus-5': { input: 5, cacheRead: 0.5, output: 25 },
  'claude-opus-4-8': { input: 5, cacheRead: 0.5, output: 25 },
  'claude-sonnet-5-6': { input: 2, cacheRead: 0.1, output: 10 },
  'claude-sonnet-5-5': { input: 2, cacheRead: 0.1, output: 10 },
  'claude-haiku-5-5': { input: 0.1, cacheRead: 0.01, output: 0.5, long: { over: 100_000, input: 5, output: 5 } },
  'gpt-6.3-astra': { input: 8, cacheRead: 0.4, output: 40, long: { over: 272_000, input: 2, output: 1.5 } },
  'gpt-6.2-sol': { input: 2, cacheRead: 0.1, output: 10, long: { over: 272_000, input: 2, output: 1.5 } },
  'gpt-6.1-terra': { input: 1, cacheRead: 0.05, output: 5, long: { over: 272_000, input: 2, output: 1.5 } },
};

/** Deliberately high, so an unlisted model stops a budget early instead of late. */
const UNKNOWN_MODEL: Price = { input: 16, cacheRead: 1.6, output: 80 };
const CACHE_WRITE_FACTOR = 1.25;

function priceOf(model: string): Price {
  const input = Number(process.env.AI_INPUT_USD_PER_MTOK);
  const output = Number(process.env.AI_OUTPUT_USD_PER_MTOK);
  if (input > 0 && output > 0) return { input, cacheRead: input / 10, output };
  // Providers may answer with a dated name, such as model-2026-12-11.
  return PRICES[model] ?? PRICES[model.replace(/-\d{4}-?\d{2}-?\d{2}$/, '')] ?? UNKNOWN_MODEL;
}

export function costInUsd(model: string, tokens: TokenCount): number {
  const price = priceOf(model);
  const total = tokens.input + tokens.cacheWrite + tokens.cacheRead;
  const long = price.long && total > price.long.over ? price.long : { input: 1, output: 1 };
  const input = (tokens.input + tokens.cacheWrite * CACHE_WRITE_FACTOR) * price.input + tokens.cacheRead * price.cacheRead;
  return (input * long.input + tokens.output * price.output * long.output) / 1e6;
}

/** The longest answer that `usd` can pay for. */
export function affordableOutput(model: string, usd: number): number {
  return usd === Infinity ? Infinity : Math.floor((usd / priceOf(model).output) * 1e6);
}

const CHARS_PER_TOKEN = 3;
const TOKENS_PER_SECOND = 80;

/**
 * A stopped answer never reports its final usage, but it is still billed. This guesses high:
 * the model may have been thinking, which costs output tokens without sending any text.
 */
export function interruptedCostInUsd(model: string, sent: { inputChars: number; outputChars: number; seconds: number }): number {
  return costInUsd(model, {
    input: sent.inputChars / CHARS_PER_TOKEN,
    cacheWrite: 0,
    cacheRead: 0,
    output: Math.max(sent.outputChars / CHARS_PER_TOKEN, sent.seconds * TOKENS_PER_SECOND),
  });
}
