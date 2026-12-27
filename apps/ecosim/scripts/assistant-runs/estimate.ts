import type { ModelEffort, ModelTransport } from "@wendoo/assistant-harness";
import { promptBytes } from "./metered-transport";
import type { ModelPricing } from "./prices";
import type { RunPlan } from "./run";

/**
 * What an estimate is made from: the averages of recorded Sonnet runs of the
 * first set at low, medium and high effort. The two efforts above are guesses.
 */
const guess = {
  bytesPerToken: 3,
  callsPerTurn: 2,
  /** Prompt tokens one call adds for the next: its tool calls, their results and its reasoning. */
  addedPerCall: 1_400,
  outputPerCall: { low: 320, medium: 350, high: 520, xhigh: 1_000, max: 2_000 } satisfies Record<ModelEffort, number>,
} as const;

/** A transport that calls no model: it answers every request with a finished message and keeps its size. */
export class DryTransport implements ModelTransport {
  /** Bytes of each request's prompt, in order. */
  readonly promptBytes: number[] = [];

  async *streamTurn(request: Parameters<ModelTransport["streamTurn"]>[0]): ReturnType<ModelTransport["streamTurn"]> {
    this.promptBytes.push(promptBytes(request));
    yield { type: "text_delta", text: "(dry)" };
    const usage = { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 };
    yield { type: "turn_end", stopReason: "end_turn", usage };
  }
}

/**
 * Dollars `plan` is guessed to cost, from the sizes of the first request of each
 * of its turns. A later call finds the prompt of the one before it in the cache,
 * and so does the first call of a run where the vendor `sharesCache` between runs.
 */
export function estimatedCost(
  plan: RunPlan,
  promptBytes: readonly number[],
  pricing: ModelPricing,
  sharesCache: boolean
): number {
  const outputTokens = guess.outputPerCall[plan.effort];
  return promptBytes.reduce((sum, bytes, turn) => {
    const promptTokens = Math.round(bytes / guess.bytesPerToken);
    const call = {
      inputTokens: 0,
      cacheReadInputTokens: promptTokens,
      cacheWriteInputTokens: guess.addedPerCall,
      outputTokens,
    };
    const isUncached = turn === 0 && !sharesCache;
    const first = isUncached ? { ...call, inputTokens: promptTokens, cacheReadInputTokens: 0 } : call;
    return sum + pricing.guess(first) + (guess.callsPerTurn - 1) * pricing.guess(call);
  }, 0);
}
