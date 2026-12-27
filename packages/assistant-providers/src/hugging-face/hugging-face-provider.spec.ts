/**
 * What the panel uses of the provider, and one whole turn of the harness over
 * its transport. The brain and its editor history are real ones of the bridge's
 * fake target, the sign-in is a fake one, and the model is a written router.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthoringWorkspace, readProject } from "@wendoo/assistant-bridge";
import { createTargetAdapter, FakeActionKeys, ruleIdAt } from "@wendoo/assistant-bridge/testing";
import { Conversation, createWorkspaceToolClient, ProviderError } from "@wendoo/assistant-harness";
import { ManualTimer } from "@wendoo/assistant-harness/testing";
import { createFakeIdentity } from "@wendoo/identity/testing";
import type { Answer } from "../common/test-only-written-api.js";
import { streaming, WrittenApi } from "../common/test-only-written-api.js";
import { huggingFaceProvider } from "./index.js";
import { call, failing, reasoning, stopped, text } from "./test-only-router.js";

const signal = new AbortController().signal;

async function signedIn(...scopes: readonly string[]) {
  const session = createFakeIdentity();
  session.answerWith({ userId: "ada", name: "Ada" });
  await session.request(scopes, signal);
  return session;
}

test("its access follows the sign-in, which has to include the permission to call models", async () => {
  const session = createFakeIdentity();
  session.answerWith({ userId: "ada", name: "Ada" });
  const { access } = huggingFaceProvider({ session });
  assert.ok(access.kind === "session");

  assert.equal(access.state(), "signed-out");
  await session.signIn(signal);
  assert.equal(access.state(), "needs-permission");
  assert.equal(await access.request(signal), "signed-in");
  assert.equal(access.state(), "ready");
  session.expire();
  assert.equal(access.state(), "expired");
});

test("a check makes one small request, and fails as a turn does", async () => {
  const session = await signedIn("inference-api");
  const check = (answer: Answer) => {
    const api = new WrittenApi(answer);
    return { api, checked: huggingFaceProvider({ session, fetch: api.fetch }).check({ kind: "session" }, signal) };
  };
  const passing = check(streaming(reasoning("Hm"), ...stopped("length")));
  await passing.checked;
  assert.equal(passing.api.sent.length, 1);
  assert.equal(passing.api.body(0).max_tokens, 16);

  await assert.rejects(
    check(failing(402, "You have no credit")).checked,
    (cause) => cause instanceof ProviderError && cause.code === "out-of-credit"
  );
});

test("a turn of the harness edits a brain over the transport", async () => {
  const adapter = createTargetAdapter();
  const workspace = createAuthoringWorkspace(adapter, "signaller");
  const tileId = `tile.sensor->${FakeActionKeys.Signal}`;
  const placing = { op: "placeTiles", ruleId: ruleIdAt(workspace.brainDef, "0/0"), side: "when", tileIds: [tileId] };
  const api = new WrittenApi(
    streaming(
      reasoning("A sensor."),
      text("Placing it."),
      call(0, "call_1", "propose_edit", JSON.stringify(placing)),
      ...stopped("tool_calls")
    ),
    streaming(text("It waits for the signal."), ...stopped("stop"))
  );
  const conversation = new Conversation({
    manifest: adapter.manifest(),
    tools: createWorkspaceToolClient(() => workspace),
    timer: new ManualTimer().timer,
  });
  const provider = huggingFaceProvider({ session: await signedIn("inference-api"), fetch: api.fetch });

  const ending = await conversation.send(
    { kind: "text", text: "wait for the signal" },
    { transport: provider.createTransport({ kind: "session" }) }
  );

  // The text beside the call is kept for the model and is no part of the message.
  assert.deepEqual(ending, { kind: "finished", message: "It waits for the signal." });
  assert.deepEqual(
    readProject(workspace).pages[0]!.rules[0]!.when.map((tile) => tile.tileId),
    [tileId]
  );
  const [written, result] = api.body(1).messages.slice(-2);
  assert.equal(written.content, "Placing it.");
  assert.equal(written.reasoning_details.length, 1);
  assert.equal(result.tool_call_id, "call_1");
});
