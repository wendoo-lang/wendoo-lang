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

test("an OpenAI call is charged at the long rates once its whole prompt is over 272,000 tokens", () => {
  const usage = {
    inputTokens: 1_000,
    cacheReadInputTokens: 270_000,
    cacheWriteInputTokens: 1_000,
    outputTokens: 1_000,
  };
  const longer = { ...usage, inputTokens: 1_001 };
  // The rates at each length: input, cache read, cache write, output.
  const rates: readonly (readonly [string, readonly number[], readonly number[]])[] = [
    ["gpt-6.3-astra", [8, 0.4, 10, 40], [16, 0.8, 20, 60]],
    ["gpt-6.2-sol", [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]],
    ["gpt-6.1-terra", [1, 0.05, 1.25, 5], [2, 0.1, 2.5, 7.5]],
    ["gpt-6-luna", [0.1, 0.01, 0.125, 0.5], [0.2, 0.02, 0.25, 0.75]],
  ];
  for (const [model, short, long] of rates) {
    for (const [tokens, [input, read, write, output]] of [
      [usage, short],
      [longer, long],
    ] as const) {
      const expected = (tokens.inputTokens * input! + 270_000 * read! + 1_000 * write! + 1_000 * output!) / 1_000_000;
      assert.ok(Math.abs(costOf(model, tokens) - expected) < 1e-12, `${model} ${tokens.inputTokens}`);
    }
  }
});

test("a model without a price cannot be charged for", () => {
  assert.throws(() =>
    costOf("claude-unknown", { inputTokens: 1, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 })
  );
});
