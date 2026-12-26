import assert from "node:assert/strict";
import { test } from "node:test";
import { costOf } from "./prices";

test("each kind of token is charged at its own rate", () => {
  const usage = {
    inputTokens: 1_000_000,
    cacheReadInputTokens: 2_000_000,
    cacheWriteInputTokens: 3_000_000,
    outputTokens: 4_000_000,
  };
  // 1 at $4, 2 at $0.20, 3 at $5 and 4 at $20.
  assert.equal(costOf("claude-opus-5-6", usage), 4 + 0.4 + 15 + 80);
});

// Anthropic counts cached tokens toward the length of the prompt, and charges the whole call at one set of rates.
test("a Haiku call costs more once its whole prompt, cached parts included, is over 100,000 tokens", () => {
  const usage = { inputTokens: 0, cacheReadInputTokens: 60_000, cacheWriteInputTokens: 40_000, outputTokens: 1_000 };
  const near = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual}`);

  near(costOf("claude-haiku-5-5", usage), 0.0006 + 0.005 + 0.0005);
  near(costOf("claude-haiku-5-5", { ...usage, cacheReadInputTokens: 60_001 }), 0.00300005 + 0.025 + 0.0025);
});

test("a model without a price cannot be charged for", () => {
  assert.throws(() =>
    costOf("claude-unknown", { inputTokens: 1, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 })
  );
});
