import type { ModelUsage } from "@wendoo/assistant-harness";
import type { Vendor } from "./vendors";

/** Dollars per million tokens. */
interface Rates {
  readonly input: number;
  readonly cacheRead: number;
  /** Writing to the cache the transport uses: Anthropic's of five minutes, OpenAI's of thirty. */
  readonly cacheWrite: number;
  readonly output: number;
}

interface ModelPrice extends Rates {
  readonly vendor: Vendor;
  /** The rates of a call whose whole prompt, cached parts included, is over `promptTokens`. */
  readonly long?: Rates & { readonly promptTokens: number };
}

/**
 * What each model costs at standard processing. Claude's prices are from
 * https://platform.claude.com/docs/en/about-claude/pricing as read on
 * 2026-12-25, OpenAI's from https://developers.openai.com/api/docs/pricing.md as
 * read on 2026-12-26. A run is refused for a model that is not here.
 */
const prices: Readonly<Record<string, ModelPrice>> = {
  "claude-opus-5-6": { vendor: "anthropic", input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
  "claude-sonnet-5-6": { vendor: "anthropic", input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
  "claude-haiku-5-5": {
    vendor: "anthropic",
    input: 0.1,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    output: 0.5,
    long: { promptTokens: 100_000, input: 0.5, cacheRead: 0.05, cacheWrite: 0.625, output: 2.5 },
  },
  "gpt-6.3-astra": {
    vendor: "openai",
    input: 8,
    cacheRead: 0.4,
    cacheWrite: 10,
    output: 40,
    long: { promptTokens: 272_000, input: 16, cacheRead: 0.8, cacheWrite: 20, output: 60 },
  },
  "gpt-6.2-sol": {
    vendor: "openai",
    input: 2,
    cacheRead: 0.1,
    cacheWrite: 2.5,
    output: 10,
    long: { promptTokens: 272_000, input: 4, cacheRead: 0.2, cacheWrite: 5, output: 15 },
  },
  "gpt-6.1-terra": {
    vendor: "openai",
    input: 1,
    cacheRead: 0.05,
    cacheWrite: 1.25,
    output: 5,
    long: { promptTokens: 272_000, input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 7.5 },
  },
  "gpt-6-luna": {
    vendor: "openai",
    input: 0.1,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    output: 0.5,
    long: { promptTokens: 272_000, input: 0.2, cacheRead: 0.02, cacheWrite: 0.25, output: 0.75 },
  },
};

/** The models a run can use. */
export const pricedModels: readonly string[] = Object.keys(prices);

/** The models of `vendor` a run can use. */
export function modelsOf(vendor: Vendor): readonly string[] {
  return pricedModels.filter((model) => prices[model]!.vendor === vendor);
}

/** The vendor of `models`, which must be priced. Throws, in words for the person, when they are not all of one. */
export function vendorOf(models: readonly string[]): Vendor {
  const [vendor, ...others] = new Set(models.map((model) => prices[model]!.vendor));
  if (!vendor || others.length > 0) throw new Error("--models: choose models of one vendor at a time");
  return vendor;
}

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
