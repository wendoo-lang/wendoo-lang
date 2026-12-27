import assert from "node:assert/strict";
import { test } from "node:test";
import { estimatedCost } from "./estimate";
import { writtenPricing } from "./prices";
import { trials } from "./test-only-trials";

// Conversations of either vendor read the system prompt from the cache the first run of a model wrote.
test("models with the same prices are guessed to cost the same, whoever's they are", () => {
  const costOn = (model: string): number =>
    estimatedCost(
      { request: trials.sets.first![0]!, model, effort: "medium", repeat: 1 },
      [60_000, 63_000],
      writtenPricing(model),
      true
    );

  assert.equal(costOn("gpt-6.2-sol"), costOn("claude-sonnet-5-6"));
});
