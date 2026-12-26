import type { ModelUsage } from "@wendoo/assistant-harness";

/** Dollars per million tokens. */
interface Rates {
  readonly input: number;
  readonly cacheRead: number;
  /** Writing to the five-minute cache, the only one the transport uses. */
  readonly cacheWrite: number;
  readonly output: number;
}

interface ModelPrice extends Rates {
  /** The rates of a call whose whole prompt, cached parts included, is over `promptTokens`. */
  readonly long?: Rates & { readonly promptTokens: number };
}

/**
 * What each model costs on the Claude API, from
 * https://platform.claude.com/docs/en/about-claude/pricing as read on
 * 2026-12-25. A run is refused for a model that is not here.
 */
const prices: Readonly<Record<string, ModelPrice>> = {
  "claude-opus-5-6": { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
  "claude-sonnet-5-6": { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
  "claude-haiku-5-5": {
    input: 0.1,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    output: 0.5,
    long: { promptTokens: 100_000, input: 0.5, cacheRead: 0.05, cacheWrite: 0.625, output: 2.5 },
  },
};

/** The models a run can use. */
export const pricedModels: readonly string[] = Object.keys(prices);

/** Every token of the prompt of a call, cached or not. */
export function promptTokensOf(usage: ModelUsage): number {
  return usage.inputTokens + usage.cacheReadInputTokens + usage.cacheWriteInputTokens;
}

/** What a call that used `usage` costs, in dollars. Throws for a model without a price. */
export function costOf(model: string, usage: ModelUsage): number {
  const price = prices[model];
  if (!price) throw new Error(`no price is known for ${model}`);
  const rates = price.long && promptTokensOf(usage) > price.long.promptTokens ? price.long : price;
  const millionths =
    usage.inputTokens * rates.input +
    usage.cacheReadInputTokens * rates.cacheRead +
    usage.cacheWriteInputTokens * rates.cacheWrite +
    usage.outputTokens * rates.output;
  return millionths / 1_000_000;
}

/** The most a call of at most `promptTokens` in and `outputTokens` out can cost: all of its prompt written to the cache. */
export function mostACallCosts(model: string, promptTokens: number, outputTokens: number): number {
  return costOf(model, { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: promptTokens, outputTokens });
}
