import type { ModelUsage } from "@wendoo/assistant-harness";
import type { Vendor } from "./vendors";

/** What the calls of one model cost, in dollars. */
export interface ModelPricing {
  /** The most a call of at most `promptTokens` in and `outputTokens` out can cost. */
  most(promptTokens: number, outputTokens: number): number;
  /** What a call that uses `usage` is likely to cost. */
  guess(usage: ModelUsage): number;
  /** What a completed call that used `usage` cost. Absent where the vendor reports the cost of each call. */
  cost?(usage: ModelUsage): number;
}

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
 * read on 2026-12-26. Those of Hugging Face come from its router's list.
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

/** The models of Claude and OpenAI a run can use. */
export const pricedModels: readonly string[] = Object.keys(prices);

/** The models of `vendor` that have a price here. */
export function modelsOf(vendor: Vendor): readonly string[] {
  return pricedModels.filter((model) => prices[model]!.vendor === vendor);
}

/**
 * The vendor of `models`. An id with a slash is one of Hugging Face's, which the
 * router's list has yet to confirm. Throws, in words for the person, for an
 * unknown id and when they are not all of one vendor.
 */
export function vendorOf(models: readonly string[]): Vendor {
  const [vendor, ...others] = new Set(
    models.map((model): Vendor => {
      const known = prices[model]?.vendor ?? (model.includes("/") ? "huggingface" : undefined);
      if (known) return known;
      throw new Error(
        `--models: unknown ${model}. Known: ${pricedModels.join(", ")}, and Hugging Face's, such as zai-org/GLM-5.4`
      );
    })
  );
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

/** The pricing of a model of Claude or OpenAI, by the prices written here. A call costs the most with all of its prompt written to the cache. */
export function writtenPricing(model: string): ModelPricing {
  const cost = (usage: ModelUsage): number => costOf(model, usage);
  return {
    most: (promptTokens, outputTokens) =>
      cost({ inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: promptTokens, outputTokens }),
    guess: cost,
    cost,
  };
}
