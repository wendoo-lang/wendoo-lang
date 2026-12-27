/**
 * The transport over the real SDK, whose `fetch` is a written router. A test
 * reads the events the harness gets and the bodies the router is sent.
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
import type { RouterModel } from "./index.js";
import { createHuggingFaceTransport, huggingFaceModel } from "./index.js";
import { brokenBy, call, callMore, chunk, failing, reasoning, sessionWith, stopped, text } from "./test-only-router.js";

const token = "hf_oauth_abc.DEF-123";

/** A model asked for by its id alone, so that a call is one request whatever comes of it. */
const oneModel: RouterModel = { id: "someone/model:company", efforts: huggingFaceModel.efforts };

function stand(...answers: readonly Answer[]) {
  return standOn(oneModel, ...answers);
}

function standOn(
  model: RouterModel | undefined,
  ...answers: readonly Answer[]
): { api: WrittenApi; transport: ModelTransport } {
  const api = new WrittenApi(...answers);
  const session = sessionWith(...answers.map(() => token));
  return { api, transport: createHuggingFaceTransport({ session, fetch: api.fetch, ...(model ? { model } : {}) }) };
}

const asked: ConversationMessage = { role: "user", content: [{ type: "text", text: "beep on signal" }] };

function requestFor(turnId: string, ...messages: readonly ConversationMessage[]): ModelTurnRequest {
  return {
    turnId,
    system: "You edit brains.",
    tools: [{ name: "read_project", description: "Read it.", inputSchema: { type: "object", properties: {} } }],
    messages: [asked, ...messages],
    effort: "medium",
  };
}

async function eventsOf(transport: ModelTransport, request: ModelTurnRequest): Promise<ModelStreamEvent[]> {
  const events: ModelStreamEvent[] = [];
  for await (const event of transport.streamTurn(request, new AbortController().signal)) events.push(event);
  return events;
}

/** What a turn of `events` tells before its end, signs of life left out, and its stop reason. */
async function told(...events: readonly StreamEvent[]) {
  const all = await eventsOf(stand(streaming(...events)).transport, requestFor("t1"));
  const telling = all.filter(({ type }) => type !== "thinking" && type !== "tool_write");
  const end = telling.pop();
  assert.ok(end?.type === "turn_end");
  return { events: telling, stopReason: end.stopReason, usage: end.usage };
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

const answered = streaming(text("Done."), ...stopped("stop"));
const readCall = { type: "tool_use", id: "call_a", name: "read_project", input: { page: 1 } } as const;
const withCall: AssistantMessage = { role: "assistant", turnId: "t1", content: [readCall] };

// The router ignores a `provider` object, so the company has to be in the model's name.
test("a request names the company that is to serve the model", async () => {
  const { api, transport } = standOn(undefined, answered);
  await eventsOf(transport, requestFor("t1"));

  const body = api.body(0);
  assert.equal(body.model, "moonshotai/Kimi-K3.1-Pro:fireworks-ai");
  assert.equal("provider" in body, false);
  assert.ok(["none", "low", "high", "max"].includes(body.reasoning_effort), "an effort the model knows");
  assert.deepEqual(body.messages, [
    { role: "system", content: "You edit brains." },
    { role: "user", content: "beep on signal" },
  ]);
  assert.equal(body.tools[0].function.name, "read_project");
});

test("a script's own model is sent as given, with its efforts and output ceiling, and the reasoning is handed over", async () => {
  const api = new WrittenApi(
    streaming(
      reasoning("Two rules "),
      reasoning("clash."),
      text("Reading."),
      call(0, "a", "x", "{}"),
      ...stopped("stop")
    )
  );
  const handed: [string, string][] = [];
  const transport = createHuggingFaceTransport({
    session: sessionWith(token),
    fetch: api.fetch,
    model: { id: "someone/model:fastest", efforts: { ...huggingFaceModel.efforts, medium: "some" } },
    maxOutputTokens: 9_000,
    onReasoning: (turnId, words) => handed.push([turnId, words]),
  });
  await eventsOf(transport, requestFor("t1"));

  const { max_tokens, model, reasoning_effort } = api.body(0);
  assert.deepEqual([model, reasoning_effort, max_tokens], ["someone/model:fastest", "some", 9_000]);
  assert.deepEqual(handed, [["t1", "Two rules clash.\n\nReading."]]);
});

describe("what a turn reports", () => {
  test("parallel calls whole, in one piece or in many, and its token counts apart", async () => {
    const turn = await told(
      reasoning("Hm."),
      call(0, "call_1", "propose_edit", '{"op":'),
      call(1, "call_2", "read_project", '{"page":1}'),
      callMore(0, '"undo"}'),
      ...stopped("tool_calls")
    );
    assert.deepEqual(turn, {
      events: [
        { type: "tool_use", call: { id: "call_1", name: "propose_edit", input: { op: "undo" } } },
        { type: "tool_use", call: { id: "call_2", name: "read_project", input: { page: 1 } } },
      ],
      stopReason: "tool_use",
      usage: { inputTokens: 100, cacheReadInputTokens: 700, cacheWriteInputTokens: 200, outputTokens: 90 },
    });
  });

  test("a call written with no input as one that has none, also where the company calls the end a plain stop", async () => {
    const turn = await told(call(0, "call_1", "compile"), ...stopped("stop"));
    assert.deepEqual(turn.events, [{ type: "tool_use", call: { id: "call_1", name: "compile", input: {} } }]);
    assert.equal(turn.stopReason, "tool_use");
  });

  // The harness abandons a call that stays silent, so nothing the router sends may pass unreported.
  test("at least one event for each chunk, naming the tool being written", async () => {
    const sent = [
      chunk({}),
      reasoning("Hm."),
      { choices: [] },
      call(0, "a", "propose_edit"),
      callMore(0, "{"),
      text("So"),
    ];
    const events = stand(hangingAfter(...sent)).transport.streamTurn(requestFor("t1"), new AbortController().signal);
    const reader = events[Symbol.asyncIterator]();
    const reported: unknown[] = [];
    for (const _ of sent) reported.push((await reader.next()).value);

    const alive = { type: "thinking" };
    const write = { type: "tool_write", tool: "propose_edit", call: 0 };
    assert.deepEqual(reported, [alive, alive, alive, write, write, { type: "text_delta", text: "So" }]);
  });

  const stops: readonly (readonly [string, StreamEvent[], string])[] = [
    ["length", [reasoning("Still thinking")], "max_tokens"],
    ["content_filter", [text("I")], "refusal"],
    ["stop", [text("It beeps.")], "end_turn"],
  ];
  for (const [finish, before, expected] of stops) {
    test(`a stop for ${finish} as ${expected}`, async () => {
      assert.equal((await told(...before, ...stopped(finish))).stopReason, expected);
    });
  }
});

describe("a turn sent back in later requests", () => {
  /** The message that stands for the first turn in the next request, once `events` was its answer. */
  async function sentBack(...events: readonly StreamEvent[]): Promise<unknown> {
    const { api, transport } = stand(streaming(...events), answered);
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2", withCall, result("call_a")));
    assert.deepEqual(api.body(1).messages.at(-1), { role: "tool", tool_call_id: "call_a", content: "{}" });
    assert.equal(api.body(1).messages.length, 4);
    return api.body(1).messages[2];
  }

  const sentCall = { id: "call_a", type: "function", function: { name: "read_project", arguments: '{"page": 1}' } };

  test("has its reasoning as it came, its text and its calls", async () => {
    const sealed = { type: "reasoning.encrypted", data: "c2VhbGVk", id: "r1", index: 1, format: null };
    const message = await sentBack(
      reasoning("Hm.", { signature: "sig-1", id: null }),
      chunk({ reasoning_details: [sealed] }),
      text("Reading "),
      text("first."),
      call(0, "call_a", "read_project", '{"page": 1}'),
      ...stopped("tool_calls")
    );
    const thought = { type: "reasoning.text", text: "Hm.", format: "unknown", index: 0, signature: "sig-1", id: null };
    assert.deepEqual(message, {
      role: "assistant",
      content: "Reading first.",
      tool_calls: [sentCall],
      reasoning_details: [thought, sealed],
    });
  });

  test("has reasoning that came in pieces as the one block it is, with the signature that came last", async () => {
    const message = await sentBack(
      reasoning("Two rules "),
      reasoning("clash."),
      chunk({ reasoning_details: [{ type: "reasoning.text", index: 0, signature: "sig-1" }] }),
      reasoning("Another block.", { index: 1 }),
      call(0, "call_a", "read_project", '{"page": 1}'),
      ...stopped("tool_calls")
    );
    const block = { type: "reasoning.text", format: "unknown" };
    assert.deepEqual((message as { reasoning_details: unknown }).reasoning_details, [
      { ...block, text: "Two rules clash.", index: 0, signature: "sig-1" },
      { ...block, text: "Another block.", index: 1 },
    ]);
  });

  test("is rendered from its blocks when this transport did not write it", async () => {
    const { api, transport } = stand(answered);
    const working: AssistantMessage = {
      role: "assistant",
      turnId: "elsewhere",
      content: [{ type: "text", text: "Reading." }, readCall],
    };
    await eventsOf(transport, requestFor("t1", working, result("call_a"), asked));
    const rendered = { ...sentCall, function: { ...sentCall.function, arguments: '{"page":1}' } };
    assert.deepEqual(api.body(0).messages.slice(2), [
      { role: "assistant", content: "Reading.", tool_calls: [rendered] },
      { role: "tool", tool_call_id: "call_a", content: "{}" },
      { role: "user", content: "beep on signal" },
    ]);
  });

  // A company reuses its cache only for a prefix that is the same to the byte.
  test("leaves the bytes of the request before it unchanged in front of it", async () => {
    const first = streaming(reasoning("Hm."), call(0, "call_a", "read_project", '{"page": 1}'), ...stopped("stop"));
    const { api, transport } = stand(first, answered);
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2", withCall, result("call_a")));
    const [before, after] = api.sent.map(({ body }) => body);
    // `messages` is the last field, so a body without its closing "]}" is a prefix of the next.
    assert.ok(before!.endsWith("]}"));
    assert.ok(after!.startsWith(before!.slice(0, -2)));
  });

  const cuts: readonly (readonly [string, string, string])[] = [
    ["cut off", '{"op":"pla', "length"],
    ["cut off before its input", "", "length"],
    ["malformed", '{"op":"a"b"}', "tool_calls"],
  ];
  for (const [name, args, finish] of cuts) {
    // A call that is sent back without a result is refused.
    test(`is without a call that has no whole input: ${name}`, async () => {
      const events = [
        call(0, "call_a", "read_project", '{"page": 1}'),
        call(1, "call_b", "propose_edit", args),
        ...stopped(finish),
      ];
      assert.deepEqual((await told(...events)).events.at(-1), { type: "tool_write_abandoned", tool: "propose_edit" });
      assert.deepEqual(await sentBack(...events), { role: "assistant", content: null, tool_calls: [sentCall] });
    });
  }
});

describe("a call the router does not serve", () => {
  const typed = (code: number, errorType: string) => ({ code, message: "no", metadata: { error_type: errorType } });
  const untyped = (code: number, message = "no") => ({ code, message });

  const either: readonly (readonly [{ code: number }, ProviderErrorCode])[] = [
    [untyped(401), "credential-rejected"],
    [untyped(402), "out-of-credit"],
    [typed(400, "token_limit_exceeded"), "out-of-credit"],
    [untyped(429), "rate-limited"],
    [untyped(502), "overloaded"],
    [untyped(503), "overloaded"],
    [typed(503, "provider_overloaded"), "overloaded"],
    [typed(502, "provider_unavailable"), "overloaded"],
    [typed(400, "context_length_exceeded"), "context-full"],
    [untyped(400, "This model's maximum context length is 1048576 tokens."), "context-full"],
    [typed(403, "content_policy_violation"), "refused"],
    [typed(403, "refusal"), "refused"],
    [untyped(404), "model-unavailable"],
    [typed(502, "refusal"), "refused"],
    [untyped(503, "There is no available model provider that meets your routing requirements"), "model-unavailable"],
    [typed(400, "invalid_request"), "unreachable"],
    [untyped(500), "unreachable"],
  ];
  for (const [error, expected] of either) {
    test(`fails as ${expected}, turned away at once or once the answer has begun: ${JSON.stringify(error)}`, async () => {
      const { api, transport } = stand(failing(error.code, error));
      assert.equal((await failureOf(transport)).code, expected);
      // The harness does the retrying, so the SDK must not.
      assert.equal(api.sent.length, 1);
      const begun = stand(streaming(text("So"), brokenBy(error)));
      assert.equal((await failureOf(begun.transport)).code, expected);
    });
  }

  // Hugging Face's own errors are a string in place of an object.
  test("fails as credential-rejected for a token that is revoked or lacks the permission", async () => {
    for (const status of [401, 403]) {
      const failure = await failureOf(stand(failing(status, "This authentication method is not allowed")).transport);
      assert.equal(failure.code, "credential-rejected");
      assert.match(failure.message, /not allowed/);
    }
  });

  test("fails as model-unavailable for a company that does not serve the model, or that the person has switched off", async () => {
    const error = { code: "model_not_supported", type: "invalid_request_error", message: "no" };
    assert.equal((await failureOf(stand(failing(400, error)).transport)).code, "model-unavailable");
  });

  test("fails by the error a choice holds where the chunk has none of its own", async () => {
    const choice = { index: 0, delta: {}, finish_reason: "error", error: typed(429, "rate_limit_exceeded") };
    assert.equal((await failureOf(stand(streaming({ choices: [choice] })).transport)).code, "rate-limited");
  });

  const unanswered: readonly (readonly [string, Answer])[] = [
    ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["an answer that breaks off", streaming(text("So"))],
    ["a stop of an unknown kind", streaming(text("So"), chunk({}, "added_later"))],
  ];
  for (const [name, answer] of unanswered) {
    test(`fails as unreachable: ${name}`, async () => {
      assert.equal((await failureOf(stand(answer).transport)).code, "unreachable");
    });
  }

  test("ends with the reason of its signal when aborted", async () => {
    const stop = new AbortController();
    const reason = new Error("stopped by the person");
    const events = stand(hangingAfter(text("So"))).transport.streamTurn(requestFor("t1"), stop.signal);
    const reader = events[Symbol.asyncIterator]();
    await reader.next();
    const next = reader.next();
    stop.abort(reason);
    await assert.rejects(next, reason);
  });
});

describe("the companies that serve the model", () => {
  const companies: RouterModel = { ...oneModel, id: "someone/model", companies: ["first", "second", "third"] };
  const asked = (api: WrittenApi): string[] =>
    api.sent.map((_, at) => api.body(at).model.replace("someone/model:", ""));
  const failingWith = (code: number): Answer => failing(code, { code, message: `no ${code}` });
  const noConnection: Answer = () => Promise.reject(new TypeError("fetch failed"));

  const ofCompany: readonly (readonly [string, Answer])[] = [
    ["429", failingWith(429)],
    ["404", failingWith(404)],
    ["500", failingWith(500)],
    ["503", failingWith(503)],
    ["a model it does not serve", failing(400, { code: "model_not_supported", message: "no" })],
    ["503 after reasoning alone", streaming(reasoning("Hm."), brokenBy({ code: 503, message: "no" }))],
  ];
  for (const [name, failure] of ofCompany) {
    test(`are tried in turn, and the one that answers is kept, after ${name}`, async () => {
      const { api, transport } = standOn(companies, failure, answered, answered);
      const events = await eventsOf(transport, requestFor("t1"));
      // The harness gives a silent call up, so each company's failure counts as a sign of life.
      assert.equal(events[0]?.type, "thinking");
      assert.ok(events.some((event) => event.type === "text_delta" && event.text === "Done."));
      await eventsOf(transport, requestFor("t2"));
      assert.deepEqual(asked(api), ["first", "second", "second"]);
    });
  }

  test("are tried from the first again when the one that was kept fails", async () => {
    const { api, transport } = standOn(companies, failingWith(503), answered, failingWith(503), answered);
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2"));
    assert.deepEqual(asked(api), ["first", "second", "second", "first"]);
  });

  const begun = (...written: readonly StreamEvent[]): Answer =>
    streaming(...written, brokenBy({ code: 503, message: "no" }));
  const notMoved: readonly (readonly [string, Answer, ProviderErrorCode])[] = [
    ["a refused credential", failingWith(401), "credential-rejected"],
    ["no credit", failingWith(402), "out-of-credit"],
    ["a full context", failingWith(413), "context-full"],
    ["a refused request", failing(403, { code: 403, metadata: { error_type: "refusal" } }), "refused"],
    ["no connection", noConnection, "unreachable"],
    ["a failure once text was written", begun(text("So")), "overloaded"],
    ["a failure once a tool call was begun", begun(call(0, "a", "propose_edit")), "overloaded"],
  ];
  for (const [name, failure, expected] of notMoved) {
    test(`are left at the first by ${name}`, async () => {
      const { api, transport } = standOn(companies, failure);
      assert.equal((await failureOf(transport)).code, expected);
      assert.deepEqual(asked(api), ["first"]);
    });
  }

  test("fail as the first did when every one fails", async () => {
    const busy: Answer = () =>
      Response.json({ error: { code: 429, message: "no" } }, { status: 429, headers: { "retry-after": "12" } });
    const { api, transport } = standOn(companies, busy, failingWith(503), failingWith(404));
    const failure = await failureOf(transport);
    assert.deepEqual([failure.code, failure.retryAfterMs], ["rate-limited", 12_000]);
    assert.deepEqual(asked(api), ["first", "second", "third"]);
  });

  test("are no longer tried once the call is aborted", async () => {
    const stop = new AbortController();
    const reason = new Error("stopped by the person");
    const { api, transport } = standOn(companies, () => {
      stop.abort(reason);
      return Response.json({ error: { code: 503, message: "no" } }, { status: 503 });
    });
    const events = transport.streamTurn(requestFor("t1"), stop.signal)[Symbol.asyncIterator]();
    await assert.rejects(events.next(), reason);
    assert.equal(api.sent.length, 1);
  });
});

describe("the token", () => {
  test("is asked for at the start of each call, so that a renewed one is used", async () => {
    const api = new WrittenApi(answered, answered);
    const transport = createHuggingFaceTransport({ session: sessionWith("hf_one", "hf_two"), fetch: api.fetch });
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2"));
    assert.deepEqual(
      api.sent.map(({ headers }) => headers.get("authorization")),
      ["Bearer hf_one", "Bearer hf_two"]
    );
  });

  test("missing, or not to be had, sends nothing and says which it was", async () => {
    const offline = { token: () => Promise.reject(new TypeError("fetch failed")) };
    for (const [session, code] of [
      [sessionWith(), "credential-rejected"],
      [offline, "unreachable"],
    ] as const) {
      const api = new WrittenApi();
      const failure = await failureOf(createHuggingFaceTransport({ session, fetch: api.fetch }));
      assert.equal(failure.code, code);
      assert.equal(api.sent.length, 0);
    }
  });

  test("goes to Hugging Face's router alone, and is in no failure that quotes it or another", async () => {
    const { api, transport } = stand(
      failing(401, `the token ${token} of user somebody is no good, nor is hf_other`),
      () => Promise.reject(new TypeError("fetch failed", { cause: new Error(`bad header ${token}`) })),
      streaming(brokenBy({ code: 500, message: `lost ${token}` }))
    );
    for (let at = 0; at < 3; at++) {
      const failure = await failureOf(transport);
      assert.doesNotMatch(JSON.stringify([failure.message, failure.stack, failure.cause]), /hf_/);
    }
    assert.deepEqual(
      new Set(api.sent.map(({ url }) => new URL(url).origin)),
      new Set(["https://router.huggingface.co"])
    );
  });
});
