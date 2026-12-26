import type { ModelEffort, ModelTransport } from "@wendoo/assistant-harness";
import { promptBytes } from "./metered-transport";
import { costOf } from "./prices";
import type { RunPlan } from "./run";

/**
 * Guesses an estimate is made from, for a small ask. Correct them against the
 * token counts of recorded runs.
 */
const guess = {
  bytesPerToken: 3,
  callsPerTurn: 6,
  /** Prompt tokens one call adds for the next: its tool calls, their results and its reasoning. */
  addedPerCall: 1_500,
  outputPerCall: { low: 500, medium: 900, high: 1_800, xhigh: 3_500, max: 7_000 } satisfies Record<ModelEffort, number>,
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

/** Dollars `plan` is guessed to cost, from the sizes of the first request of each of its turns. */
export function estimatedCost(plan: RunPlan, promptBytes: readonly number[]): number {
  const outputTokens = guess.outputPerCall[plan.effort];
  return promptBytes.reduce((sum, bytes) => {
    const call = {
      inputTokens: 0,
      cacheReadInputTokens: Math.round(bytes / guess.bytesPerToken),
      cacheWriteInputTokens: guess.addedPerCall,
      outputTokens,
    };
    return sum + guess.callsPerTurn * costOf(plan.model, call);
  }, 0);
}
