/**
 * The loop's recoveries and limits, over written model calls and a tool client
 * that serves whatever a test decides. The conversation here is a plain list,
 * so a test reads exactly what the loop appended.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ToolCallOutcome } from "@wendoo/assistant-bridge";
import type { TurnActivity, TurnEvent } from "../conversation/turn-events.js";
import type { ScriptedCall } from "../testing/index.js";
import { ManualTimer, ScriptedTransport } from "../testing/index.js";
import type { ConversationMessage, ModelTransport, ToolCall } from "../transport/model-transport.js";
import { ProviderError, ProviderErrorCode } from "../transport/provider-error.js";
import type { TurnLimits } from "./agent-loop.js";
import { runAgentLoop } from "./agent-loop.js";

const intent: ConversationMessage = { role: "user", content: [{ type: "text", text: "make it run away" }] };

const limits: TurnLimits = { maxModelCalls: 8, maxToolCalls: 4, silenceMs: 1_000, retryMs: 50, maxRetryMs: 400 };

/** Run `script`, serving each tool call with what `serve` answers. */
function run(
  script: readonly ScriptedCall[],
  options: {
    limits?: Partial<TurnLimits>;
    serve?: (call: ToolCall) => ToolCallOutcome;
    signal?: AbortSignal;
    /** Played in place of `script`. */
    transport?: ModelTransport;
  } = {}
) {
  const transport = new ScriptedTransport(script);
  const timer = new ManualTimer();
  const messages: ConversationMessage[] = [intent];
  const events: TurnEvent[] = [];
  const served: string[] = [];
  let calls = 0;
  const outcome = runAgentLoop({
    transport: options.transport ?? transport,
    timer: timer.timer,
    limits: { ...limits, ...options.limits },
    signal: options.signal ?? new AbortController().signal,
    personTookOver: () => false,
    emit: (event) => events.push(event),
    tools: {
      project: () => Promise.reject(new Error("not read by the loop")),
      catalog: () => Promise.reject(new Error("not read by the loop")),
      call: async (call) => {
        served.push(call.id);
        return options.serve?.(call) ?? { payload: { served: call.name } };
      },
    },
    conversation: {
      nextRequest: () => ({
        turnId: `turn-${calls++}`,
        system: "",
        tools: [],
        messages: [...messages],
        effort: "medium",
      }),
      append: (message) => messages.push(message),
      noteCall: () => {},
      dropOldestTurns: () => false,
    },
  });
  return { transport, timer, messages, events, served, outcome };
}

/** Let everything that is ready run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** The first word of every bracketed notice in `messages`, in order. */
function notices(messages: readonly ConversationMessage[]): string[] {
  return messages.flatMap((message) =>
    message.content.flatMap((block) => {
      const word = block.type === "text" ? /^\[([a-z-]+)\]/.exec(block.text) : null;
      return word ? [word[1]!] : [];
    })
  );
}

function activities(events: readonly TurnEvent[]): TurnActivity[] {
  return events.flatMap((event) => (event.kind === "activity" ? [event.activity] : []));
}

const finished = { kind: "finished", message: "done" } as const;
const answer: ScriptedCall = { text: ["done"] };
const reading: ScriptedCall = { toolCalls: [{ id: "r", name: "read_project", input: {} }] };

describe("the calls a turn may make", () => {
  test("ends the turn at the limit, with the last batch answered", async () => {
    const { outcome, transport, messages } = run([reading, reading, reading, reading], {
      limits: { maxModelCalls: 3 },
    });

    assert.deepEqual((await outcome).ending, { kind: "gave-up" });
    assert.equal(transport.requests.length, 3);
    assert.equal(messages.at(-1)?.content[0]?.type, "tool_result");
  });

  test("says once that few are left, after the results it follows", async () => {
    const { outcome, messages } = run([reading, reading, reading, reading, reading], { limits: { maxModelCalls: 5 } });
    await outcome;

    assert.deepEqual(notices(messages), ["budget"]);
    // Four of five calls are the share that earns the notice: message 8 answers the fourth.
    assert.deepEqual(
      messages[8]?.content.map((block) => block.type),
      ["tool_result", "text"]
    );
  });

  test("says nothing of it in a turn well inside the limit", async () => {
    const { outcome, messages } = run([reading, answer]);
    await outcome;

    assert.deepEqual(notices(messages), []);
  });
});

describe("a tool call cut off mid-write", () => {
  const cutOff: ScriptedCall = { abandons: "propose_edit", stopReason: "max_tokens" };

  test("is recovered from once, in a message added after the ones already sent", async () => {
    const { outcome, transport, messages } = run([cutOff, answer]);

    assert.deepEqual((await outcome).ending, finished);
    assert.deepEqual(notices(messages), ["overflow"]);
    const [first, second] = transport.requests;
    assert.deepEqual(second!.messages.slice(0, first!.messages.length), first!.messages);
  });

  test("ends the turn the second time", async () => {
    const { outcome, transport } = run([cutOff, reading, cutOff, answer]);

    assert.deepEqual((await outcome).ending, { kind: "gave-up" });
    assert.equal(transport.requests.length, 3);
  });

  test("still serves the calls written whole before it", async () => {
    const { outcome, served, messages } = run([{ ...reading, ...cutOff }, answer]);
    await outcome;

    assert.deepEqual(served, ["r"]);
    assert.deepEqual(
      messages[2]?.content.map((block) => block.type),
      ["tool_result", "text"]
    );
  });

  test("the second time, leaves no whole call unanswered", async () => {
    const { outcome, messages, served } = run([cutOff, { ...reading, ...cutOff }]);
    await outcome;

    assert.deepEqual(served, []);
    const last = messages.at(-1)?.content[0];
    assert.equal(last?.type === "tool_result" && last.toolUseId, "r");
  });
});

describe("a model call that ends with nothing to act on", () => {
  /** Reasoned up to the output ceiling. */
  const starved: ScriptedCall = { thinks: true, stopReason: "max_tokens" };
  /** Ended of its own accord, saying nothing. */
  const empty: ScriptedCall = { text: [" \n"] };
  /** A sentence cut in the middle, which is no final message. */
  const halfSaid: ScriptedCall = { text: ["I have cha"], stopReason: "max_tokens" };

  for (const [name, call] of Object.entries({ starved, empty, halfSaid })) {
    test(`${name}: is recovered from once`, async () => {
      const { outcome, messages } = run([call, answer]);

      assert.deepEqual((await outcome).ending, finished);
      assert.deepEqual(notices(messages), ["cut-short"]);
    });

    test(`${name}: ends the turn the second time`, async () => {
      const { outcome } = run([call, call, answer]);

      assert.deepEqual((await outcome).ending, { kind: "gave-up" });
    });
  }

  test("leaves no blank or empty assistant message, which a provider refuses", async () => {
    const { outcome, messages } = run([empty, starved]);
    await outcome;

    assert.deepEqual(
      messages.map((message) => message.role),
      ["user", "user"]
    );
  });

  test("calls that finished before the output ceiling are served", async () => {
    const { outcome, served, messages } = run([{ ...reading, stopReason: "max_tokens" }, answer]);

    assert.deepEqual((await outcome).ending, finished);
    assert.deepEqual(served, ["r"]);
    assert.deepEqual(notices(messages), []);
  });
});

describe("an answer that holds too many tool calls", () => {
  /** An answer of `count` calls, all of the same tool. */
  const holding = (count: number, more: ScriptedCall = {}): ScriptedCall => ({
    toolCalls: Array.from({ length: count }, (_, index) => ({ id: `c${index}`, name: "read_project", input: {} })),
    ...more,
  });

  test("is served up to the limit", async () => {
    const { outcome, served } = run([holding(limits.maxToolCalls), answer]);

    assert.deepEqual((await outcome).ending, finished);
    assert.equal(served.length, limits.maxToolCalls);
  });

  test("runs none of them over it, leaves nothing of itself behind, and is recovered from once", async () => {
    const { outcome, served, messages, transport } = run([
      holding(limits.maxToolCalls + 1, { text: ["Reading."] }),
      answer,
    ]);

    assert.deepEqual((await outcome).ending, finished);
    assert.deepEqual(served, []);
    assert.deepEqual(notices(messages), ["cut-short"]);
    assert.deepEqual(
      transport.requests[1]!.messages.map(({ role }) => role),
      ["user", "user"],
      "a provider is sent no call that has no result"
    );
  });

  test("ends the turn the second time, and after another answer that came to nothing", async () => {
    const over = holding(limits.maxToolCalls + 1);
    for (const first of [over, { text: [" "] }]) {
      const { outcome, transport } = run([first, over, answer]);

      assert.deepEqual((await outcome).ending, { kind: "gave-up" });
      assert.equal(transport.requests.length, 2);
    }
  });

  test("counts among the model calls of the turn", async () => {
    const { outcome, transport } = run([holding(limits.maxToolCalls + 1), reading, answer], {
      limits: { maxModelCalls: 2 },
    });

    assert.deepEqual((await outcome).ending, { kind: "gave-up" });
    assert.equal(transport.requests.length, 2);
  });

  test("is stopped as the first call too many begins, while the model is still writing", async () => {
    let signalled: AbortSignal | undefined;
    let read = 0;
    const { outcome } = run([], {
      transport: {
        async *streamTurn(_request, signal) {
          signalled = signal;
          read = 0;
          for (let call = 0; ; call++) {
            read++;
            yield { type: "tool_write", tool: "read_project", call };
            yield { type: "tool_write", tool: "read_project", call };
          }
        },
      },
    });

    assert.deepEqual((await outcome).ending, { kind: "gave-up" });
    assert.equal(read, limits.maxToolCalls + 1, "events of one call count once");
    assert.equal(signalled?.aborted, true, "the transport is told to stop");
  });
});

describe("a call that keeps failing the same way", () => {
  const proposal = (input: unknown): ScriptedCall => ({ toolCalls: [{ id: "p", name: "propose_edit", input }] });
  const refused: ToolCallOutcome = { payload: { ok: false, code: 1021, params: {} } };
  const unserved: ToolCallOutcome = { payload: { error: "invalid_input" }, isError: true };

  for (const [name, failure] of Object.entries({ refused, unserved })) {
    test(`${name}: earns a notice the third time, and ends the turn the fourth`, async () => {
      const same = proposal({ op: "deleteRule", ruleId: "x" });
      const { outcome, messages, served } = run([same, same, same, same, answer], { serve: () => failure });

      assert.deepEqual((await outcome).ending, { kind: "gave-up" });
      assert.equal(served.length, 4);
      assert.deepEqual(notices(messages), ["repeat"]);
      assert.equal(messages[6]?.content.length, 2, "the notice stands beside the third result");
    });
  }

  test("is the same call whatever order its input's keys are written in", async () => {
    const one = proposal({ op: "deleteRule", ruleId: "x" });
    const other = proposal({ ruleId: "x", op: "deleteRule" });
    const { outcome, messages } = run([one, other, one, answer], { serve: () => refused });
    await outcome;

    assert.deepEqual(notices(messages), ["repeat"]);
  });

  test("is the same proposal however the model packaged its one command", async () => {
    const command = { op: "deleteRule", ruleId: "x" };
    const script = [command, { op: "batch", commands: [command] }, { commands: [command] }].map(proposal);
    const { outcome, messages } = run([...script, answer], { serve: () => refused });
    await outcome;

    assert.deepEqual(notices(messages), ["repeat"]);
  });

  test("is another call once its input changes", async () => {
    const script = ["a", "b", "c", "d"].map((ruleId) => proposal({ op: "deleteRule", ruleId }));
    const { outcome, messages } = run([...script, answer], { serve: () => refused });

    assert.deepEqual((await outcome).ending, finished);
    assert.deepEqual(notices(messages), []);
  });

  test("starts over once it succeeds", async () => {
    let calls = 0;
    const same: ScriptedCall = { toolCalls: [{ id: "c", name: "compile", input: {} }] };
    const { outcome, messages } = run([same, same, same, same, same, answer], {
      serve: () => (++calls === 3 ? { payload: { ok: true } } : unserved),
    });

    assert.deepEqual((await outcome).ending, finished);
    assert.deepEqual(notices(messages), []);
  });

  test("counts once for a batch that writes it twice", async () => {
    const call = { name: "compile", input: {} };
    const twice: ScriptedCall = {
      toolCalls: [
        { id: "a", ...call },
        { id: "b", ...call },
      ],
    };
    const { outcome, messages } = run([twice, twice, answer], { serve: () => unserved });
    await outcome;

    assert.deepEqual(notices(messages), []);
  });

  test("a brain that does not compile yet is no failing call", async () => {
    const compiling: ScriptedCall = { toolCalls: [{ id: "c", name: "compile", input: {} }] };
    const { outcome, messages } = run([compiling, compiling, compiling, compiling, answer], {
      serve: () => ({ payload: { ok: false, diagnostics: [] } }),
    });

    assert.deepEqual((await outcome).ending, finished);
    assert.deepEqual(notices(messages), []);
  });
});

describe("a provider that fails", () => {
  for (const code of [ProviderErrorCode.RateLimited, ProviderErrorCode.Overloaded]) {
    test(`${code}: holds, then calls once more`, async () => {
      const busy: ScriptedCall = { fails: new ProviderError(code) };
      const { outcome, timer, transport, events } = run([busy, answer]);
      await settle();
      assert.equal(transport.requests.length, 1, "nothing is sent during the hold");
      assert.deepEqual(activities(events), ["waiting-to-retry"]);

      timer.advance(limits.retryMs);

      assert.deepEqual((await outcome).ending, finished);
      assert.deepEqual(activities(events), ["waiting-to-retry", "thinking"]);
    });
  }

  test("ends when the second call fails too", async () => {
    const busy: ScriptedCall = { fails: new ProviderError(ProviderErrorCode.Overloaded) };
    const { outcome, timer, transport } = run([busy, busy, answer]);
    await settle();
    timer.advance(limits.retryMs);

    assert.deepEqual((await outcome).ending, { kind: "failed", error: "overloaded" });
    assert.equal(transport.requests.length, 2);
  });

  test("holds as long as the provider asks", async () => {
    const busy: ScriptedCall = { fails: new ProviderError(ProviderErrorCode.RateLimited, { retryAfterMs: 300 }) };
    const { outcome, timer, transport } = run([busy, answer]);
    await settle();
    timer.advance(299);
    await settle();
    assert.equal(transport.requests.length, 1);
    timer.advance(1);

    assert.deepEqual((await outcome).ending, finished);
  });

  test("ends at once when the provider asks for longer than a turn may hold", async () => {
    const busy: ScriptedCall = { fails: new ProviderError(ProviderErrorCode.RateLimited, { retryAfterMs: 401 }) };
    const { outcome } = run([busy, answer]);

    assert.deepEqual((await outcome).ending, { kind: "failed", error: "rate-limited" });
  });

  test("can be stopped during the hold", async () => {
    const stop = new AbortController();
    const busy: ScriptedCall = { fails: new ProviderError(ProviderErrorCode.Overloaded) };
    const { outcome, transport } = run([busy, answer], { signal: stop.signal });
    await settle();
    stop.abort();

    assert.deepEqual((await outcome).ending, { kind: "stopped" });
    assert.equal(transport.requests.length, 1);
  });

  test("any other failure ends the turn without a second call", async () => {
    const { outcome, transport } = run([{ fails: new ProviderError(ProviderErrorCode.CredentialRejected) }, answer]);

    assert.deepEqual((await outcome).ending, { kind: "failed", error: "credential-rejected" });
    assert.equal(transport.requests.length, 1);
  });

  test("an answer that breaks off is never taken for a final message", async () => {
    const { outcome } = run([], {
      transport: {
        async *streamTurn() {
          yield { type: "text_delta", text: "I have" };
        },
      },
    });

    assert.deepEqual((await outcome).ending, { kind: "failed", error: "unreachable" });
  });
});

describe("a model call that goes silent", () => {
  test("is abandoned once the limit passes without an event", async () => {
    const { outcome, timer } = run([{ text: ["I will"], hangs: true }]);
    await settle();
    timer.advance(limits.silenceMs);

    assert.deepEqual((await outcome).ending, { kind: "failed", error: "unreachable" });
  });

  test("runs past the limit while its events keep coming", async () => {
    const gate: (() => void)[] = [];
    const transport: ModelTransport = {
      async *streamTurn() {
        for (let beat = 0; beat < 3; beat++) {
          await new Promise<void>((resolve) => gate.push(resolve));
          yield { type: "thinking" };
        }
        yield { type: "text_delta", text: "done" };
        yield {
          type: "turn_end",
          stopReason: "end_turn",
          usage: { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 },
        };
      },
    };
    const { outcome, timer } = run([], { transport });

    for (let beat = 0; beat < 3; beat++) {
      await settle();
      timer.advance(limits.silenceMs - 1);
      gate.shift()!();
    }

    assert.deepEqual((await outcome).ending, finished);
  });
});
