/**
 * An answer that never stops calling tools, over each provider's own transport
 * and the real SDK under it: whole turns of a conversation, whose harness leaves
 * the answer in the middle.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthoringWorkspace } from "@wendoo/assistant-bridge";
import { createTargetAdapter } from "@wendoo/assistant-bridge/testing";
import type { ModelTransport } from "@wendoo/assistant-harness";
import { Conversation, createWorkspaceToolClient } from "@wendoo/assistant-harness";
import { ManualTimer } from "@wendoo/assistant-harness/testing";
import { anthropicProvider } from "../anthropic/index.js";
import * as messagesApi from "../anthropic/test-only-messages-api.js";
import { createHuggingFaceTransport } from "../hugging-face/index.js";
import * as router from "../hugging-face/test-only-router.js";
import { localProvider } from "../local/index.js";
import { openaiProvider } from "../openai/index.js";
import * as responsesApi from "../openai/test-only-responses-api.js";
import type { Answer, StreamEvent } from "./test-only-written-api.js";
import { hangingAfter, streaming, WrittenApi } from "./test-only-written-api.js";

const maxToolCalls = 3;
const indices = Array.from({ length: maxToolCalls + 1 }, (_, index) => index);

/** One provider: the calls it writes without an end, a plain answer, and its transport over a `fetch`. */
interface Case {
  readonly calls: readonly StreamEvent[];
  readonly answer: readonly StreamEvent[];
  readonly transport: (fetch: typeof globalThis.fetch) => ModelTransport;
}

const messages = {
  calls: [
    messagesApi.messageStart,
    ...indices.flatMap((at) => messagesApi.toolUse(at, `dropped_${at}`, "read_project", "{", "}")),
  ],
  answer: [messagesApi.messageStart, ...messagesApi.text(0, "Done."), ...messagesApi.messageEnd("end_turn")],
};

const cases: Readonly<Record<string, Case>> = {
  anthropic: {
    ...messages,
    transport: (fetch) => anthropicProvider({ fetch }).createTransport({ kind: "key", key: "sk-ant-api03-abc" }),
  },
  local: {
    ...messages,
    transport: (fetch) =>
      localProvider({ fetch, origin: "https://page.test" }).createTransport({
        kind: "server",
        address: "http://localhost:1234",
        model: "caller",
      }),
  },
  openai: {
    calls: [
      responsesApi.created,
      ...indices.flatMap((at) => responsesApi.call(at, `dropped_${at}`, "read_project", "{", "}")),
    ],
    answer: [
      responsesApi.created,
      ...responsesApi.message(0, "msg_1", "Done.", "final_answer"),
      responsesApi.completed,
    ],
    transport: (fetch) => openaiProvider({ fetch }).createTransport({ kind: "key", key: "sk-proj-abc" }),
  },
  "hugging-face": {
    calls: indices.flatMap((at) => [router.call(at, `dropped_${at}`, "read_project", "{"), router.callMore(at, "}")]),
    answer: [router.text("Done."), ...router.stopped("stop")],
    transport: (fetch) => createHuggingFaceTransport({ session: router.sessionWith("hf_a", "hf_b"), fetch }),
  },
};

for (const [name, { answer, calls, transport }] of Object.entries(cases)) {
  test(`${name}: the request is ended at the first call too many, and no later one holds any of the answer`, async () => {
    let endless: AbortSignal | null | undefined;
    const writesOn: Answer = (signal) => {
      endless = signal;
      return hangingAfter(...calls)(signal);
    };
    const api = new WrittenApi(writesOn, streaming(...answer));
    const adapter = createTargetAdapter();
    const workspace = createAuthoringWorkspace(adapter, "signaller");
    const conversation = new Conversation({
      manifest: adapter.manifest(),
      tools: createWorkspaceToolClient(() => workspace),
      timer: new ManualTimer().timer,
      limits: { maxToolCalls },
    });

    const ending = await conversation.send(
      { kind: "text", text: "what is here?" },
      { transport: transport(api.fetch) }
    );

    assert.deepEqual(ending, { kind: "finished", message: "Done." });
    assert.equal(endless?.aborted, true);
    assert.equal(api.sent.length, 2);
    assert.equal(api.sent[1]!.body.includes("dropped_"), false);
  });
}
