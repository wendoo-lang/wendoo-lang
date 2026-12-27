/**
 * What the panel uses of the provider, and one whole turn of the harness over
 * its transport. The brain, its catalog and its editor history are real ones of
 * the bridge's fake target; the model is a written Responses API.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createAuthoringWorkspace, readProject } from "@wendoo/assistant-bridge";
import { createTargetAdapter, FakeActionKeys, ruleIdAt } from "@wendoo/assistant-bridge/testing";
import type { ProviderErrorCode } from "@wendoo/assistant-harness";
import { Conversation, createWorkspaceToolClient, ProviderError } from "@wendoo/assistant-harness";
import { ManualTimer } from "@wendoo/assistant-harness/testing";
import type { Answer } from "../common/test-only-written-api.js";
import { hangingAfter, streaming, WrittenApi } from "../common/test-only-written-api.js";
import { openaiModelId, openaiProvider } from "./openai-provider.js";
import {
  call,
  completed,
  created,
  failed,
  failing,
  incomplete,
  message,
  reasoning,
} from "./test-only-responses-api.js";

const key = "sk-proj-abcdefghijklmnopqrstuvwxyz";

test("a pasted key is told from other things a person could paste", () => {
  const { access } = openaiProvider();
  assert.ok(access.kind === "key");
  const cases: readonly (readonly [string, boolean])[] = [
    [key, true],
    [`  ${key}\n`, true],
    ["sk-abcdefghijklmnopqrstuvwxyz", true],
    ["sk-svcacct-abcdefghijklmnopqrstuvwxyz", true],
    ["", false],
    ["sk-", false],
    // OpenAI's own, but not a key that serves a model.
    ["sk-admin-abcdefghijklmnopqrstuvwxyz", false],
    ["sk-ant-api03-abcdefghijklmnopqrstuvwxyz", false],
    ["hf_abcdefghijklmnopqrstuvwxyz", false],
    [`OPENAI_API_KEY=${key}`, false],
    [`${key} ${key}`, false],
  ];
  assert.deepEqual(
    cases.map(([pasted]) => access.looksValid(pasted)),
    cases.map(([, valid]) => valid)
  );
});

// The panel sends a person whose turn ran out of credit there.
test("its guide names the page credit is added on", () => {
  const billing = openaiProvider().guide.links.find(({ purpose }) => purpose === "billing");
  assert.equal(billing?.url, "https://platform.openai.com/settings/organization/billing/");
});

describe("checking a connection", () => {
  function check(answer: Answer, signal = new AbortController().signal): { api: WrittenApi; checked: Promise<void> } {
    const api = new WrittenApi(answer);
    const provider = openaiProvider({ fetch: api.fetch });
    return { api, checked: provider.check({ kind: "key", key: ` ${key}\n` }, signal) };
  }

  test("makes one small request of the kind a turn makes, with the key alone, and passes when it is cut off", async () => {
    const { api, checked } = check(streaming(created, ...reasoning(0, "rs_a"), incomplete("max_output_tokens")));
    await checked;

    assert.equal(api.sent.length, 1);
    const body = api.body(0);
    assert.equal(body.model, openaiModelId);
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 16);
    assert.deepEqual(body.reasoning, { effort: "low" });
    assert.equal(api.sent[0]?.headers.get("authorization"), `Bearer ${key}`);
  });

  const unverified = { code: "unsupported_value", message: "Your organization must be verified to stream this model." };
  const failures: readonly (readonly [string, Answer, ProviderErrorCode])[] = [
    ["a bad key", failing(401, { code: "invalid_api_key" }), "credential-rejected"],
    ["an account with no credit", failing(429, { code: "credit_balance_exhausted" }), "out-of-credit"],
    ["an account without the model", failing(404, { code: "model_not_found" }), "model-unavailable"],
    ["an account that may not stream", failing(400, unverified), "model-unavailable"],
    [
      "a failure once the stream has begun",
      streaming(created, failed({ code: "rate_limit_exceeded", message: "no" })),
      "rate-limited",
    ],
    ["a stream that breaks off", streaming(created), "unreachable"],
  ];
  for (const [name, answer, code] of failures) {
    test(`fails as ${code} for ${name}, as a turn does`, async () => {
      const { api, checked } = check(answer);
      await assert.rejects(checked, (cause) => cause instanceof ProviderError && cause.code === code);
      assert.equal(api.sent.length, 1);

      const transport = openaiProvider({ fetch: new WrittenApi(answer).fetch }).createTransport({ kind: "key", key });
      const turn = { turnId: "t", system: "s", tools: [], messages: [], effort: "medium" } as const;
      await assert.rejects(
        async () => {
          for await (const _event of transport.streamTurn(turn, new AbortController().signal));
        },
        (cause) => cause instanceof ProviderError && cause.code === code
      );
    });
  }

  test("fails as unreachable when no end has come in 30 seconds, begun or not", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const silent: Answer = (signal) =>
      new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
    for (const answer of [silent, hangingAfter(created)]) {
      const { api, checked } = check(answer);
      let isOver = false;
      const outcome = checked.then(
        () => undefined,
        (cause: unknown) => {
          isOver = true;
          return cause;
        }
      );
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(api.sent.length, 1);
      t.mock.timers.tick(29_999);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(isOver, false);
      t.mock.timers.tick(1);

      const cause = await outcome;
      assert.ok(cause instanceof ProviderError && cause.code === "unreachable");
    }
  });

  test("ends with the reason of its signal when the person stops it", async () => {
    const stop = new AbortController();
    const reason = new Error("stopped by the person");
    const { checked } = check(hangingAfter(created), stop.signal);
    setTimeout(() => stop.abort(reason), 0);
    await assert.rejects(checked, reason);
  });
});

test("a turn of the harness edits a brain over the transport", async () => {
  const signalTile = `tile.sensor->${FakeActionKeys.Signal}`;
  const emitTile = `tile.actuator->${FakeActionKeys.Emit}`;
  const adapter = createTargetAdapter();
  const workspace = createAuthoringWorkspace(adapter, "signaller");
  const ruleId = ruleIdAt(workspace.brainDef, "0/0");
  const placing = (side: string, tileId: string): string =>
    JSON.stringify({ op: "placeTiles", ruleId, side, tileIds: [tileId] });
  const when = placing("when", signalTile);
  const api = new WrittenApi(
    streaming(
      created,
      ...reasoning(0, "rs_a"),
      ...message(1, "msg_a", "Placing both sides.", "commentary"),
      ...call(2, "call_1", "propose_edit", when.slice(0, 20), when.slice(20)),
      ...call(3, "call_2", "propose_edit", placing("do", emitTile)),
      completed
    ),
    streaming(created, ...call(0, "call_3", "compile", "{}"), completed),
    streaming(created, ...reasoning(0, "rs_b"), ...message(1, "msg_b", "It emits.", "final_answer"), completed)
  );
  const conversation = new Conversation({
    manifest: adapter.manifest(),
    tools: createWorkspaceToolClient(() => workspace),
    timer: new ManualTimer().timer,
  });
  const transport = openaiProvider({ fetch: api.fetch }).createTransport({ kind: "key", key });

  const ending = await conversation.send({ kind: "text", text: "emit when the signal is on" }, { transport });

  assert.deepEqual(ending, { kind: "finished", message: "It emits." });
  const rule = readProject(workspace).pages[0]!.rules[0]!;
  assert.deepEqual(
    [rule.when, rule.do].map((side) => side.map((tile) => tile.tileId)),
    [[signalTile], [emitTile]]
  );
  // After the system prompt and the request, the last call was sent the turn's items and every call's result.
  const input: readonly { readonly type?: string; readonly role?: string; readonly call_id?: string }[] =
    api.body(2).input;
  const first = input.findIndex(({ type }) => type === "reasoning");
  assert.deepEqual(new Set(input.slice(0, first).map(({ role }) => role)), new Set(["developer", "user"]));
  assert.deepEqual(
    input.slice(first).map(({ call_id, type }) => call_id ?? type),
    ["reasoning", "message", "call_1", "call_2", "call_1", "call_2", "call_3", "call_3"]
  );
  assert.ok(!JSON.stringify(conversation.transcript()).includes(key));
});
