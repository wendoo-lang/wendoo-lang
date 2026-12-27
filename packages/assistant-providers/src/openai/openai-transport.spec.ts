/**
 * The transport over the real SDK, whose `fetch` is a written Responses API. A
 * test reads the events the harness gets and the bodies the API is sent.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type {
  AssistantMessage,
  ConversationMessage,
  ModelStreamEvent,
  ModelTransport,
  ModelTurnRequest,
  ProviderErrorCode,
} from "@wendoo/assistant-harness";
import { ProviderError } from "@wendoo/assistant-harness";
import type { Answer, StreamEvent } from "../common/test-only-written-api.js";
import { hangingAfter, streaming, WrittenApi } from "../common/test-only-written-api.js";
import { createOpenAITransport, OpenAI, openaiModelId, openaiProvider } from "./index.js";
import {
  call,
  callBegun,
  callItem,
  completed,
  created,
  done,
  failed,
  failing,
  incomplete,
  message,
  messageItem,
  reasoning,
  reasoningItem,
  refusalItem,
} from "./test-only-responses-api.js";

const key = "sk-proj-abcdefghijklmnopqrstuvwxyz";

function stand(...answers: readonly Answer[]): { api: WrittenApi; transport: ModelTransport } {
  const api = new WrittenApi(...answers);
  return { api, transport: openaiProvider({ fetch: api.fetch }).createTransport({ kind: "key", key }) };
}

const asked: ConversationMessage = { role: "user", content: [{ type: "text", text: "beep on signal" }] };

function requestFor(turnId: string, ...messages: readonly ConversationMessage[]): ModelTurnRequest {
  return {
    turnId,
    system: "You edit brains.",
    tools: [{ name: "read_project", description: "Read it.", inputSchema: { type: "object", properties: {} } }],
    messages: [asked, ...messages],
    effort: "high",
  };
}

async function eventsOf(transport: ModelTransport, request: ModelTurnRequest): Promise<ModelStreamEvent[]> {
  const events: ModelStreamEvent[] = [];
  for await (const event of transport.streamTurn(request, new AbortController().signal)) events.push(event);
  return events;
}

/** The events that say more than that the model is alive. */
function telling(events: readonly ModelStreamEvent[]): ModelStreamEvent[] {
  return events.filter((event) => event.type !== "thinking" && event.type !== "tool_write");
}

/** What a turn of `events` tells before its end, and its stop reason. */
async function told(...events: readonly StreamEvent[]) {
  const all = telling(await eventsOf(stand(streaming(created, ...events)).transport, requestFor("t1")));
  const end = all.pop();
  assert.ok(end?.type === "turn_end");
  return { events: all, stopReason: end.stopReason };
}

async function failureOf(transport: ModelTransport): Promise<ProviderError> {
  try {
    await eventsOf(transport, requestFor("t1"));
  } catch (cause) {
    assert.ok(cause instanceof ProviderError, `threw ${cause}`);
    return cause;
  }
  assert.fail("the call was served");
}

function result(toolUseId: string): ConversationMessage {
  return { role: "user", content: [{ type: "tool_result", toolUseId, content: "{}" }] };
}

const answered = streaming(created, ...message(0, "msg_z", "Done.", "final_answer"), completed);

const readCall = { type: "tool_use", id: "call_a", name: "read_project", input: { page: 1 } } as const;
const withCall: AssistantMessage = { role: "assistant", turnId: "t1", content: [readCall] };

// The API serves a request that differs in any of these. It then stores what the
// person wrote, loses the cache, makes optional fields required, or pads the stream.
test("a request is stateless, opens with the system prompt, and leaves the tool schemas as they are", async () => {
  const { api, transport } = stand(answered);
  await eventsOf(transport, { ...requestFor("t1"), effort: "xhigh" });

  const body = api.body(0);
  assert.equal(body.model, openaiModelId);
  assert.equal(body.store, false);
  assert.equal(body.instructions, undefined);
  assert.deepEqual(body.input, [
    { role: "developer", content: "You edit brains." },
    { role: "user", content: "beep on signal" },
  ]);
  assert.deepEqual(body.tools, [
    {
      type: "function",
      name: "read_project",
      description: "Read it.",
      parameters: { type: "object", properties: {} },
      strict: false,
    },
  ]);
  // A summary can need a verified organization, so none is asked for here.
  assert.deepEqual(body.reasoning, { effort: "xhigh" });
  assert.deepEqual(body.stream_options, { include_obfuscation: false });
});

test("a script's own output ceiling is sent, and summaries and commentary are handed over in order", async () => {
  const api = new WrittenApi(
    streaming(
      created,
      ...reasoning(0, "rs_a", ["Two rules clash.", "One must go."]),
      ...message(1, "msg_a", "Reading first.", "commentary"),
      ...call(2, "call_a", "read_project", "{}"),
      completed
    )
  );
  const summaries: [string, string][] = [];
  const transport = createOpenAITransport({
    client: new OpenAI({ apiKey: key, fetch: api.fetch }),
    modelId: "gpt-6-luna",
    maxOutputTokens: 9_000,
    onReasoning: (turnId, summary) => summaries.push([turnId, summary]),
  });
  await eventsOf(transport, requestFor("t1"));

  assert.equal(api.body(0).model, "gpt-6-luna");
  assert.equal(api.body(0).max_output_tokens, 9_000);
  assert.deepEqual(api.body(0).reasoning, { effort: "high", summary: "auto" });
  assert.deepEqual(summaries, [["t1", "Two rules clash.\n\nOne must go.\n\nReading first."]]);
});

describe("what a turn reports", () => {
  test("its text, parallel calls whole, and its token counts apart", async () => {
    const { transport } = stand(
      streaming(
        created,
        ...reasoning(0, "rs_a"),
        ...callBegun(1, "call_1", "read_project", "{"),
        ...callBegun(2, "call_2", "propose_edit", '{"op":"pla', 'ceTiles"}'),
        done(1, callItem("call_1", "read_project", "{}")),
        done(2, callItem("call_2", "propose_edit", '{"op":"placeTiles"}')),
        completed
      )
    );

    assert.deepEqual(telling(await eventsOf(transport, requestFor("t1"))), [
      { type: "tool_use", call: { id: "call_1", name: "read_project", input: {} } },
      { type: "tool_use", call: { id: "call_2", name: "propose_edit", input: { op: "placeTiles" } } },
      {
        type: "turn_end",
        stopReason: "tool_use",
        usage: { inputTokens: 100, cacheReadInputTokens: 700, cacheWriteInputTokens: 200, outputTokens: 90 },
      },
    ]);
  });

  // The harness abandons a call that stays silent, so nothing the API sends may pass unreported.
  test("one event for each the API sends, unknown ones included, naming the tool being written", async () => {
    const writing = callBegun(1, "call_1", "propose_edit", '{"op"');
    const sent: StreamEvent[] = [created, ...reasoning(0, "rs_a"), { type: "response.added_later" }, ...writing];
    const { transport } = stand(hangingAfter(...sent));
    const stop = new AbortController();
    const events = transport.streamTurn(requestFor("t1"), stop.signal)[Symbol.asyncIterator]();

    const reported: unknown[] = [];
    for (const _ of sent) reported.push((await events.next()).value);
    const alive = { type: "thinking" };
    const write = { type: "tool_write", tool: "propose_edit", call: 1 };
    assert.deepEqual(reported, [alive, alive, alive, alive, write, write]);
    stop.abort();
    await assert.rejects(events.next());
  });

  const said = (text: string) => ({ type: "text_delta", text });

  test("no commentary, when a call stands beside it", async () => {
    const turn = await told(
      ...message(0, "msg_a", "Reading first.", "commentary"),
      ...call(1, "call_a", "read_project", "{}"),
      completed
    );
    assert.deepEqual(turn.events, [{ type: "tool_use", call: { id: "call_a", name: "read_project", input: {} } }]);
  });

  test("no commentary, when an answer follows it", async () => {
    const turn = await told(
      ...message(0, "msg_a", "Checking.", "commentary"),
      ...message(1, "msg_b", "It beeps.", "final_answer"),
      completed
    );
    assert.deepEqual(turn, { events: [said("It beeps.")], stopReason: "end_turn" });
  });

  test("its commentary as the answer, when it wrote nothing else", async () => {
    const turn = await told(...message(0, "msg_a", "It beeps.", "commentary"), completed);
    assert.deepEqual(turn, { events: [said("It beeps.")], stopReason: "end_turn" });
  });

  test("text without a phase as text", async () => {
    const turn = await told(...message(0, "msg_a", "It beeps.", undefined), completed);
    assert.deepEqual(turn.events, [said("It beeps.")]);
  });

  test("a refusal, and a stop by the content filter, as a refusal", async () => {
    assert.equal((await told(done(0, refusalItem("msg_a")), completed)).stopReason, "refusal");
    assert.equal((await told(incomplete("content_filter"))).stopReason, "refusal");
  });

  test("a stop at the output ceiling as its stop reason", async () => {
    assert.equal((await told(...reasoning(0, "rs_a"), incomplete("max_output_tokens"))).stopReason, "max_tokens");
  });
});

describe("a turn sent back in later requests", () => {
  /** What stands between the first request and the result of its call, once `events` was the first answer. */
  async function sentBack(...events: readonly StreamEvent[]): Promise<unknown[]> {
    const { api, transport } = stand(streaming(created, ...events), answered);
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2", withCall, result("call_a")));
    assert.deepEqual(api.body(1).input.at(-1), { type: "function_call_output", call_id: "call_a", output: "{}" });
    return api.body(1).input.slice(2, -1);
  }

  test("is every item the API finished, in order, with its sealed reasoning and its phases", async () => {
    const items = await sentBack(
      ...reasoning(0, "rs_a"),
      ...message(1, "msg_a", "Reading first.", "commentary"),
      ...reasoning(2, "rs_b"),
      ...call(3, "call_a", "read_project", '{"page"', ":1}"),
      completed
    );
    assert.deepEqual(items, [
      reasoningItem("rs_a"),
      messageItem("msg_a", "Reading first.", "commentary"),
      reasoningItem("rs_b"),
      callItem("call_a", "read_project", '{"page":1}'),
    ]);
  });

  test("is rendered from its blocks when this transport did not write it", async () => {
    const { api, transport } = stand(answered);
    const working: AssistantMessage = {
      role: "assistant",
      turnId: "elsewhere-1",
      content: [{ type: "text", text: "Reading." }, readCall],
    };
    const ending: AssistantMessage = {
      role: "assistant",
      turnId: "elsewhere-2",
      content: [{ type: "text", text: "Done." }],
    };
    await eventsOf(transport, requestFor("t1", working, result("call_a"), ending, asked));

    assert.deepEqual(api.body(0).input.slice(2), [
      { role: "assistant", content: "Reading.", phase: "commentary" },
      { type: "function_call", call_id: "call_a", name: "read_project", arguments: '{"page":1}' },
      { type: "function_call_output", call_id: "call_a", output: "{}" },
      { role: "assistant", content: "Done.", phase: "final_answer" },
      { role: "user", content: "beep on signal" },
    ]);
  });

  // The API reuses its cache only for a prefix that is the same to the byte.
  test("leaves the bytes of the request before it unchanged in front of it", async () => {
    const { api, transport } = stand(
      streaming(created, ...reasoning(0, "rs_a"), ...call(1, "call_a", "read_project", '{"page":1}'), completed),
      answered,
      answered
    );
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2", withCall, result("call_a")));
    const second: AssistantMessage = { role: "assistant", turnId: "t2", content: [{ type: "text", text: "Done." }] };
    await eventsOf(transport, requestFor("t3", withCall, result("call_a"), second, asked));

    const bodies = api.sent.map(({ body }) => body);
    for (const [at, body] of bodies.slice(0, -1).entries()) {
      // `input` is the last field, so a body without its closing "]}" is a prefix of the next.
      assert.ok(body.endsWith("]}"));
      assert.ok(bodies[at + 1]!.startsWith(body.slice(0, -2)), `request ${at + 1} changed what request ${at} sent`);
    }
  });

  const cutOff = callItem("call_b", "propose_edit", '{"op":"pla', "incomplete");
  const abandoned: readonly (readonly [string, readonly StreamEvent[], StreamEvent])[] = [
    ["never finished", callBegun(3, "call_b", "propose_edit", '{"op":"pla'), incomplete("max_output_tokens")],
    [
      "finished as incomplete",
      [...callBegun(3, "call_b", "propose_edit", '{"op":"pla'), done(3, cutOff)],
      incomplete("max_output_tokens"),
    ],
    ["malformed", call(3, "call_b", "propose_edit", '{"op":"a"b"}'), completed],
    ["not an object", call(3, "call_b", "propose_edit", "[1]"), completed],
  ];
  for (const [name, cut, end] of abandoned) {
    // The API refuses a call without a result, and reasoning without the item it led to.
    test(`is without a call that has no whole input, and the reasoning that led to it: ${name}`, async () => {
      const events = [
        ...reasoning(0, "rs_a"),
        ...call(1, "call_a", "read_project", '{"page":1}'),
        ...reasoning(2, "rs_b"),
        ...cut,
        end,
      ];
      assert.deepEqual((await told(...events)).events, [
        { type: "tool_use", call: { id: "call_a", name: "read_project", input: { page: 1 } } },
        { type: "tool_write_abandoned", tool: "propose_edit" },
      ]);
      assert.deepEqual(await sentBack(...events), [
        reasoningItem("rs_a"),
        callItem("call_a", "read_project", '{"page":1}'),
      ]);
    });
  }

  test("keeps the reasoning after a call that was left out", async () => {
    const items = await sentBack(
      ...reasoning(0, "rs_a"),
      ...call(1, "call_b", "propose_edit", "{oops}"),
      ...reasoning(2, "rs_b"),
      ...call(3, "call_a", "read_project", '{"page":1}'),
      completed
    );
    assert.deepEqual(items, [reasoningItem("rs_b"), callItem("call_a", "read_project", '{"page":1}')]);
  });
});

describe("a call the API does not serve", () => {
  const overHttp: readonly (readonly [number, { type?: string; code?: string | null }, ProviderErrorCode])[] = [
    [401, { code: "invalid_api_key" }, "credential-rejected"],
    [401, { code: null }, "credential-rejected"],
    [429, { code: "credit_balance_exhausted" }, "out-of-credit"],
    [429, { code: "organization_spend_limit_exceeded" }, "out-of-credit"],
    [429, { code: "project_spend_limit_exceeded" }, "out-of-credit"],
    [429, { code: "api_key_spend_limit_exceeded" }, "out-of-credit"],
    [429, { code: "organization_usage_limit_exceeded" }, "out-of-credit"],
    [429, { code: "billing_not_active" }, "out-of-credit"],
    [429, { type: "insufficient_quota", code: null }, "out-of-credit"],
    [429, { code: "rate_limit_exceeded" }, "rate-limited"],
    [429, { code: "slow_down" }, "rate-limited"],
    [429, { code: "a_code_added_later" }, "rate-limited"],
    [503, { code: "server_is_overloaded" }, "overloaded"],
    [400, { code: "context_length_exceeded" }, "context-full"],
    [400, { code: "invalid_prompt" }, "refused"],
    [400, { code: "content_filter" }, "refused"],
    [404, { code: "model_not_found" }, "model-unavailable"],
    [403, { code: "unsupported_country_region_territory" }, "model-unavailable"],
    [403, { code: null }, "model-unavailable"],
    [404, { code: null }, "unreachable"],
    [400, { type: "invalid_request_error", code: "unknown_parameter" }, "unreachable"],
    [500, { type: "server_error", code: null }, "unreachable"],
  ];
  for (const [status, error, expected] of overHttp) {
    test(`fails as ${expected}, after one request: ${status} ${error.type ?? ""} ${error.code}`, async () => {
      const { api, transport } = stand(failing(status, error));
      assert.equal((await failureOf(transport)).code, expected);
      // The harness does the retrying, so the SDK must not.
      assert.equal(api.sent.length, 1);
    });
  }

  const midStream: readonly (readonly [string, ProviderErrorCode])[] = [
    ["invalid_api_key", "credential-rejected"],
    ["credit_balance_exhausted", "out-of-credit"],
    ["organization_spend_limit_exceeded", "out-of-credit"],
    ["project_spend_limit_exceeded", "out-of-credit"],
    ["api_key_spend_limit_exceeded", "out-of-credit"],
    ["organization_usage_limit_exceeded", "out-of-credit"],
    ["billing_not_active", "out-of-credit"],
    ["insufficient_quota", "out-of-credit"],
    ["rate_limit_exceeded", "rate-limited"],
    ["slow_down", "rate-limited"],
    ["server_is_overloaded", "overloaded"],
    ["context_length_exceeded", "context-full"],
    ["invalid_prompt", "refused"],
    ["content_filter", "refused"],
    ["bio_policy", "refused"],
    ["misalignment_policy_violation", "refused"],
    ["model_not_found", "model-unavailable"],
    ["unsupported_country_region_territory", "model-unavailable"],
    ["data_residency_mismatch", "model-unavailable"],
    ["server_error", "unreachable"],
  ];
  for (const [code, expected] of midStream) {
    test(`fails as ${expected} once the stream has begun: ${code}`, async () => {
      const error = { code, message: "no" };
      const reports: readonly StreamEvent[] = [
        failed(error),
        { type: "error", ...error, param: null, sequence_number: 1 },
        { type: "error", error: { type: "a_type", ...error } },
      ];
      for (const report of reports) {
        assert.equal((await failureOf(stand(streaming(created, report)).transport)).code, expected);
      }
    });
  }

  // Told apart from any other unsupported value by its words alone.
  const unsupported: readonly (readonly [string, ProviderErrorCode])[] = [
    ["Your organization must be verified to stream this model. Click on Verify Organization.", "model-unavailable"],
    ["Your organization must be verified to generate reasoning summaries.", "model-unavailable"],
    ["Unsupported value: 'xhigh' is not supported with this model.", "unreachable"],
  ];
  for (const [words, expected] of unsupported) {
    test(`fails as ${expected}, over HTTP and once the stream has begun: ${words}`, async () => {
      const error = { type: "invalid_request_error", code: "unsupported_value", message: words };
      const answers = [
        failing(400, error),
        streaming(created, failed(error)),
        streaming(created, { ...error, type: "error", param: "stream", sequence_number: 1 }),
        streaming(created, { type: "error", error }),
      ];
      for (const answer of answers) assert.equal((await failureOf(stand(answer).transport)).code, expected);
    });
  }

  const unanswered: readonly (readonly [string, Answer])[] = [
    ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["a stream that breaks off", streaming(created, ...message(0, "msg_a", "So", "final_answer"))],
    ["a stop that leaves nothing to act on", streaming(created, incomplete("reasoning_deadline_exceeded"))],
  ];
  for (const [name, answer] of unanswered) {
    test(`fails as unreachable: ${name}`, async () => {
      assert.equal((await failureOf(stand(answer).transport)).code, "unreachable");
    });
  }

  test("says how long to wait, where its headers can be read", async () => {
    const waits: readonly (readonly [Readonly<Record<string, string>>, number | undefined])[] = [
      [{}, undefined],
      [{ "retry-after": "12" }, 12_000],
      [{ "retry-after": "12", "retry-after-ms": "1500" }, 1_500],
      [{ "retry-after": "Thu, 01 Jan 2026 00:00:00 GMT" }, 0],
      [{ "retry-after": "soon" }, undefined],
      [{ "retry-after": "12", "x-should-retry": "false" }, Number.POSITIVE_INFINITY],
    ];
    for (const [headers, expected] of waits) {
      const failure = await failureOf(stand(failing(429, { code: "slow_down" }, headers)).transport);
      assert.equal(failure.retryAfterMs, expected, JSON.stringify(headers));
    }
  });

  test("ends with the reason of its signal when aborted mid-stream", async () => {
    const { transport } = stand(hangingAfter(created));
    const stop = new AbortController();
    const reason = new Error("stopped by the person");
    const events = transport.streamTurn(requestFor("t1"), stop.signal)[Symbol.asyncIterator]();
    await events.next();
    const next = events.next();
    stop.abort(reason);

    await assert.rejects(next, reason);
  });
});

test("the key goes to OpenAI's own address and is in no failure that quotes it, whole or masked", async () => {
  const masked = "sk-proj-********wxyz";
  const { api, transport } = stand(
    failing(401, { message: `Incorrect API key provided: ${key} (${masked})` }),
    () => Promise.reject(new TypeError("fetch failed", { cause: new Error(`bad header ${key}`) })),
    streaming(created, failed({ code: "server_error", message: `lost ${key}` }))
  );
  for (let at = 0; at < 3; at++) {
    const failure = await failureOf(transport);
    const words = JSON.stringify([failure.message, failure.stack, failure.cause]);
    assert.ok(!words.includes(key) && !words.includes("wxyz"));
  }
  assert.deepEqual(new Set(api.sent.map(({ url }) => new URL(url).origin)), new Set(["https://api.openai.com"]));
});
