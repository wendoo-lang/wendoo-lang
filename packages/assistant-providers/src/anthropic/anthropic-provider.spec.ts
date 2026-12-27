/**
 * What the panel uses of the provider, and one whole turn of the harness over
 * its transport. The brain, its catalog and its editor history are real ones of
 * the bridge's fake target; the model is a written Messages API.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createAuthoringWorkspace, readProject } from "@wendoo/assistant-bridge";
import { createTargetAdapter, FakeActionKeys, ruleIdAt } from "@wendoo/assistant-bridge/testing";
import type { ProviderErrorCode } from "@wendoo/assistant-harness";
import { Conversation, createWorkspaceToolClient, ProviderError } from "@wendoo/assistant-harness";
import { ManualTimer } from "@wendoo/assistant-harness/testing";
import type { Answer } from "../common/test-only-written-api.js";
import { streaming, WrittenApi } from "../common/test-only-written-api.js";
import { anthropicModelId, anthropicProvider } from "./anthropic-provider.js";
import { failing, messageEnd, messageStart, text, thinking, toolUse } from "./test-only-messages-api.js";

const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz";

test("a pasted key is told from other things a person could paste", () => {
  const { access } = anthropicProvider();
  assert.ok(access.kind === "key");
  const cases: readonly (readonly [string, boolean])[] = [
    [key, true],
    [`  ${key}\n`, true],
    ["", false],
    ["sk-ant-", false],
    ["sk-proj-abcdefghijklmnopqrstuvwxyz", false],
    ["hf_abcdefghijklmnopqrstuvwxyz", false],
    [`ANTHROPIC_API_KEY=${key}`, false],
    [`${key} ${key}`, false],
    // Anthropic's own, but not keys that serve a model.
    ["sk-ant-admin01-abcdefghijklmnopqrstuvwxyz", false],
    ["sk-ant-oat01-abcdefghijklmnopqrstuvwxyz", false],
  ];
  assert.deepEqual(
    cases.map(([pasted]) => access.looksValid(pasted)),
    cases.map(([, valid]) => valid)
  );
});

describe("checking a connection", () => {
  function check(answer: Answer): { api: WrittenApi; checked: Promise<void> } {
    const api = new WrittenApi(answer);
    const provider = anthropicProvider({ fetch: api.fetch });
    return { api, checked: provider.check({ kind: "key", key: ` ${key}\n` }, new AbortController().signal) };
  }

  test("makes one request, on the provider's model, with the key alone", async () => {
    const { api, checked } = check(() =>
      Response.json({ id: "msg_1", type: "message", role: "assistant", content: [], stop_reason: "max_tokens" })
    );
    await checked;

    assert.equal(api.sent.length, 1);
    assert.equal(api.body(0).model, anthropicModelId);
    assert.equal(api.sent[0]?.headers.get("authorization"), `Bearer ${key}`);
  });

  const failures: readonly (readonly [string, Answer, ProviderErrorCode])[] = [
    ["a bad key", failing(401, { type: "authentication_error", message: "invalid key" }), "credential-rejected"],
    [
      "an account with no credit",
      failing(400, { type: "invalid_request_error", message: "Your credit balance is too low" }),
      "out-of-credit",
    ],
  ];
  for (const [name, answer, code] of failures) {
    test(`fails as ${code} for ${name}`, async () => {
      const { api, checked } = check(answer);

      await assert.rejects(checked, (cause) => cause instanceof ProviderError && cause.code === code);
      assert.equal(api.sent.length, 1);
    });
  }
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
      messageStart,
      ...thinking(0, "sig-a"),
      ...toolUse(1, "call_1", "propose_edit", when.slice(0, 20), when.slice(20)),
      ...toolUse(2, "call_2", "propose_edit", placing("do", emitTile)),
      ...messageEnd("tool_use")
    ),
    streaming(messageStart, ...toolUse(0, "call_3", "compile"), ...messageEnd("tool_use")),
    streaming(messageStart, ...thinking(0, "sig-b"), ...text(1, "It emits on the signal."), ...messageEnd("end_turn"))
  );
  const conversation = new Conversation({
    manifest: adapter.manifest(),
    tools: createWorkspaceToolClient(() => workspace),
    timer: new ManualTimer().timer,
  });
  const transport = anthropicProvider({ fetch: api.fetch }).createTransport({ kind: "key", key });

  const ending = await conversation.send({ kind: "text", text: "emit when the signal is on" }, { transport });

  assert.deepEqual(ending, { kind: "finished", message: "It emits on the signal." });
  const rule = readProject(workspace).pages[0]!.rules[0]!;
  assert.deepEqual(
    [rule.when, rule.do].map((side) => side.map((tile) => tile.tileId)),
    [[signalTile], [emitTile]]
  );
  // After the request, the last call was sent the turn's reasoning and every call with its result.
  const sentBack: readonly { readonly content: readonly { readonly type: string }[] }[] = api.body(2).messages.slice(1);
  assert.deepEqual(
    sentBack.map(({ content }) => content.map(({ type }) => type)),
    [["thinking", "tool_use", "tool_use"], ["tool_result", "tool_result"], ["tool_use"], ["tool_result"]]
  );
  assert.ok(!JSON.stringify(conversation.transcript()).includes(key));
});
