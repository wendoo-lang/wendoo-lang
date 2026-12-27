/**
 * The metered transport over written model calls. Its prices are those of
 * Opus: with a ceiling of 50,000 output tokens a call can cost $1 for its
 * output, and the prompts here, a few hundred bytes with the allowance for what
 * the API adds, come to less than $0.02.
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { describe, test } from "node:test";
import type { ConversationMessage, ModelTransport, ModelTurnRequest, ModelUsage } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ScriptedCall } from "@wendoo/assistant-harness/testing";
import { ScriptedTransport } from "@wendoo/assistant-harness/testing";
import { MeteredTransport } from "./metered-transport";
import type { CallReport } from "./model-access";
import type { ModelPricing } from "./prices";
import { writtenPricing } from "./prices";
import { Spending } from "./spending";
import { resultsFolder } from "./test-only-results-folder";

const pricing = writtenPricing("claude-opus-5-6");
const maxOutputTokens = 50_000;

function spendingOf(context: TestContext, limit: number): Spending {
  return new Spending(join(resultsFolder(context), "spending.jsonl"), limit);
}

function metered(
  spending: Spending,
  transport: ModelTransport,
  options: { readonly runLimit?: number; readonly pricing?: ModelPricing } = {}
): MeteredTransport {
  return new MeteredTransport({
    transport,
    pricing,
    maxOutputTokens,
    spending,
    runLimit: 100,
    run: "test",
    ...options,
  });
}

const asked: ConversationMessage = { role: "user", content: [{ type: "text", text: "beep" }] };

function request(...messages: readonly ConversationMessage[]): ModelTurnRequest {
  return { turnId: "t", system: "You edit brains.", tools: [], messages: [asked, ...messages], effort: "medium" };
}

async function call(
  transport: ModelTransport,
  { of = request(), signal = new AbortController().signal } = {}
): Promise<void> {
  for await (const _ of transport.streamTurn(of, signal));
}

/** Usage that costs `amount` dollars. */
const costing = (amount: number): Partial<ModelUsage> => ({ outputTokens: amount * 50_000 });

/** Whether `amount` is the most a call here can cost. */
const isTheMost = (amount: number): boolean => amount > 1 && amount < 1.02;

test("a call that reports its tokens counts at their price", async (context) => {
  const spending = spendingOf(context, 5);
  const transport = metered(spending, new ScriptedTransport([{ text: ["ok"], usage: costing(0.25) }]));
  await call(transport);

  assert.equal(spending.spent, 0.25);
  assert.equal(transport.spent, 0.25);
  assert.equal(transport.estimated, 0);
});

describe("a call that reports no tokens", () => {
  const failing = (code: ProviderErrorCode): ProviderError => new ProviderError(code);
  const cases: readonly { readonly name: string; readonly script: ScriptedCall; readonly billed: boolean }[] = [
    { name: "breaks off", script: { text: ["So"], fails: failing(ProviderErrorCode.Unreachable) }, billed: true },
    {
      name: "is overloaded after it began",
      script: { thinks: true, fails: failing(ProviderErrorCode.Overloaded) },
      billed: true,
    },
    // It may have reached the model all the same.
    { name: "is never answered", script: { fails: failing(ProviderErrorCode.Unreachable) }, billed: true },
    { name: "is turned away as overloaded", script: { fails: failing(ProviderErrorCode.Overloaded) }, billed: false },
    {
      name: "is turned away for its key",
      script: { fails: failing(ProviderErrorCode.CredentialRejected) },
      billed: false,
    },
  ];
  for (const { billed, name, script } of cases) {
    test(`counts ${billed ? "at the most it could cost" : "nothing"} when it ${name}`, async (context) => {
      const spending = spendingOf(context, 5);
      const transport = metered(spending, new ScriptedTransport([script]));
      await assert.rejects(call(transport));

      assert.ok(billed ? isTheMost(spending.spent) : spending.spent === 0, `${spending.spent}`);
      assert.equal(transport.estimated, spending.spent);
    });
  }

  test("counts at the most it could cost as soon as it is aborted, though its transport never notices", async (context) => {
    const spending = spendingOf(context, 5);
    const deaf: ModelTransport = {
      async *streamTurn() {
        yield { type: "thinking" };
        await new Promise(() => {});
      },
    };
    const stop = new AbortController();
    const events = metered(spending, deaf).streamTurn(request(), stop.signal)[Symbol.asyncIterator]();
    await events.next();
    void events.next();
    stop.abort();

    assert.ok(isTheMost(spending.spent), `${spending.spent}`);
  });
});

describe("a call that does not fit", () => {
  test("in the total limit is not made", async (context) => {
    const inner = new ScriptedTransport([]);
    const transport = metered(spendingOf(context, 0.9), inner);
    await assert.rejects(call(transport));

    assert.equal(transport.cutOff, "total-limit");
    assert.equal(inner.requests.length, 0);
  });

  test("in the limit of its run is not made, and other runs go on", async (context) => {
    const spending = spendingOf(context, 50);
    const inner = new ScriptedTransport([{ text: ["ok"], usage: costing(0.6) }]);
    const transport = metered(spending, inner, { runLimit: 1.5 });
    await call(transport);
    await assert.rejects(call(transport));

    assert.equal(transport.cutOff, "run-limit");
    assert.equal(inner.requests.length, 1);
    await call(metered(spending, new ScriptedTransport([{ text: ["ok"] }])));
  });

  test("because the runner was stopped is not made", async (context) => {
    const spending = spendingOf(context, 50);
    spending.close();
    const transport = metered(spending, new ScriptedTransport([]));
    await assert.rejects(call(transport));

    assert.equal(transport.cutOff, "stopped");
  });

  test("beside another run's call waits for that one, and is made if it left room", async (context) => {
    const spending = spendingOf(context, 1.5);
    const other = spending.reserve(1, "other")!;
    const inner = new ScriptedTransport([{ text: ["ok"], usage: costing(0.25) }]);
    const waiting = call(metered(spending, inner));
    await new Promise(setImmediate);
    assert.equal(inner.requests.length, 0);

    other.settle(0.125);
    await waiting;
    assert.equal(spending.spent, 0.375);
  });

  test("beside another run's call is given up when that one used the room", async (context) => {
    const spending = spendingOf(context, 1.5);
    const other = spending.reserve(1, "other")!;
    const transport = metered(spending, new ScriptedTransport([]));
    const waiting = call(transport);
    other.settle(1);

    await assert.rejects(waiting);
    assert.equal(transport.cutOff, "total-limit");
  });
});

describe("where the vendor reports what a call cost", () => {
  /** The dearest a call can be is what it is for Opus; no price stands for the tokens of one. */
  const reported = { most: pricing.most, guess: pricing.guess };
  const run = async (context: TestContext, report: CallReport, script: readonly ScriptedCall[]) => {
    const spending = spendingOf(context, 50);
    const inner = Object.assign(new ScriptedTransport(script), { report });
    const transport = metered(spending, inner, { pricing: reported });
    await call(transport).catch(() => {});
    return { spending, transport };
  };

  test("a call counts at that, whatever its tokens, and also when it fails after the report", async (context) => {
    const usage = costing(0.5);
    const failure = { text: ["So"], fails: new ProviderError(ProviderErrorCode.Unreachable) };
    for (const script of [{ text: ["ok"], usage }, failure]) {
      const { spending, transport } = await run(context, { cost: 0.125 }, [script]);
      assert.deepEqual([spending.spent, transport.estimated], [0.125, 0]);
    }
  });

  test("a call without a report counts at the most, though it told its tokens", async (context) => {
    const { spending, transport } = await run(context, {}, [{ text: ["ok"], usage: costing(0.5) }]);
    assert.ok(isTheMost(spending.spent), `${spending.spent}`);
    assert.equal(transport.estimated, spending.spent);
  });
});

// Such a call may have written its whole ceiling of reasoning, which the next prompt repeats unseen.
test("what is set aside after a call that told no tokens covers all it could have written", async (context) => {
  const spending = spendingOf(context, 50);
  const failure = new ProviderError(ProviderErrorCode.Unreachable);
  const none = { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 };
  const transport = metered(spending, new ScriptedTransport([{ text: ["ok"], usage: none }, { fails: failure }]));
  await call(transport);
  await assert.rejects(call(transport));

  // The $1 of a full output, and its 50,000 tokens written to the cache at $5 a million.
  assert.ok(transport.estimated > 1.25 && transport.estimated < 1.28, `${transport.estimated}`);
});

// A later prompt holds the reasoning of the calls before it, which the request the harness writes does not show.
test("what a later call sets aside covers the tokens the call before it read and wrote", async (context) => {
  const spending = spendingOf(context, 50);
  const usage = { cacheReadInputTokens: 150_000, outputTokens: 50_000 };
  const failure = new ProviderError(ProviderErrorCode.Unreachable);
  const transport = metered(spending, new ScriptedTransport([{ text: ["ok"], usage }, { fails: failure }]));
  await call(transport);
  await assert.rejects(call(transport, { of: request({ role: "user", content: [{ type: "text", text: "again" }] }) }));

  // 200,000 tokens written to the cache at $5 a million, and the $1 of a full output.
  assert.ok(transport.estimated > 2 && transport.estimated < 2.02, `${transport.estimated}`);
});
