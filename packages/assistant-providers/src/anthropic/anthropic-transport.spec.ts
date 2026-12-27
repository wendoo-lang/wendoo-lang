/**
 * The transport over the real SDK, whose `fetch` is a written Messages API. A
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
import { anthropicProvider } from "./anthropic-provider.js";
import { Anthropic, createAnthropicTransport } from "./index.js";
import {
  failing,
  messageEnd,
  messageStart,
  ping,
  redactedThinking,
  text,
  thinking,
  toolUse,
} from "./test-only-messages-api.js";

const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz";
const opus = "claude-opus-5-6";

function stand(...answers: readonly Answer[]): { api: WrittenApi; transport: ModelTransport } {
  const api = new WrittenApi(...answers);
  return { api, transport: anthropicProvider({ fetch: api.fetch }).createTransport({ kind: "key", key }) };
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

async function eventsOf(
  transport: ModelTransport,
  request: ModelTurnRequest,
  signal = new AbortController().signal
): Promise<ModelStreamEvent[]> {
  const events: ModelStreamEvent[] = [];
  for await (const event of transport.streamTurn(request, signal)) events.push(event);
  return events;
}

/** The events that say more than that the model is alive. */
function telling(events: readonly ModelStreamEvent[]): ModelStreamEvent[] {
  return events.filter((event) => event.type !== "thinking" && event.type !== "tool_write");
}

async function failureOf(transport: ModelTransport, request = requestFor("t1")): Promise<ProviderError> {
  try {
    await eventsOf(transport, request);
  } catch (cause) {
    assert.ok(cause instanceof ProviderError, `threw ${cause}`);
    return cause;
  }
  assert.fail("the call was served");
}

function result(toolUseId: string): ConversationMessage {
  return { role: "user", content: [{ type: "tool_result", toolUseId, content: "{}" }] };
}

const done = streaming(messageStart, ...text(0, "Done."), ...messageEnd("end_turn"));

// The API serves a request without any of these and reports nothing missing: an
// uncached prompt only costs more, and effort falls back to the API's `medium`.
test("a request caches its prompt, and reasons as hard as the harness asked", async () => {
  const { api, transport } = stand(done);
  await eventsOf(transport, { ...requestFor("t1"), effort: "xhigh" });

  const cached = { cache_control: { type: "ephemeral" } };
  const body = api.body(0);
  // After the system prompt, which the tools stand before.
  assert.deepEqual(body.system, [{ type: "text", text: "You edit brains.", ...cached }]);
  // At the end of the conversation, wherever that is: the API places a request-level marker there.
  assert.deepEqual(body.cache_control, cached.cache_control);
  assert.deepEqual(body.thinking, { type: "adaptive" });
  assert.deepEqual(body.output_config, { effort: "xhigh" });
});

test("a script's own output ceiling is sent, and its reasoning summaries are asked for and handed over", async () => {
  const api = new WrittenApi(
    streaming(
      messageStart,
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Two rules " } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "clash." } },
      { type: "content_block_stop", index: 0 },
      ...text(1, "Done."),
      ...messageEnd("end_turn")
    )
  );
  const summaries: [string, string][] = [];
  const transport = createAnthropicTransport({
    client: new Anthropic({ apiKey: key, fetch: api.fetch }),
    modelId: opus,
    maxOutputTokens: 9_000,
    onReasoning: (turnId, summary) => summaries.push([turnId, summary]),
  });
  await eventsOf(transport, requestFor("t1"));

  assert.equal(api.body(0).max_tokens, 9_000);
  assert.deepEqual(api.body(0).thinking, { type: "adaptive", display: "summarized" });
  assert.deepEqual(summaries, [["t1", "Two rules clash."]]);
});

describe("what a turn reports", () => {
  test("its text, its calls whole, and its token counts", async () => {
    const { transport } = stand(
      streaming(
        messageStart,
        ...thinking(0, "sig-a"),
        ...text(1, "First ", "this."),
        ...toolUse(2, "call_1", "read_project", ""),
        ...toolUse(3, "call_2", "propose_edit", '{"op":"pla', 'ceTiles"}'),
        ...messageEnd("tool_use", 90)
      )
    );

    assert.deepEqual(telling(await eventsOf(transport, requestFor("t1"))), [
      { type: "text_delta", text: "First " },
      { type: "text_delta", text: "this." },
      // A call that streams no input has the empty object for one.
      { type: "tool_use", call: { id: "call_1", name: "read_project", input: {} } },
      { type: "tool_use", call: { id: "call_2", name: "propose_edit", input: { op: "placeTiles" } } },
      {
        type: "turn_end",
        stopReason: "tool_use",
        usage: { inputTokens: 7, cacheReadInputTokens: 500, cacheWriteInputTokens: 40, outputTokens: 90 },
      },
    ]);
  });

  // The harness abandons a call that stays silent, so nothing the API sends may pass unreported.
  test("at least one event for each the API sends, pings and unknown ones included", async () => {
    const sent: StreamEvent[] = [
      messageStart,
      ping,
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "" } },
      { type: "an_event_added_later" },
      ping,
    ];
    const { transport } = stand(hangingAfter(...sent));
    const stop = new AbortController();
    const events = transport.streamTurn(requestFor("t1"), stop.signal)[Symbol.asyncIterator]();

    for (const _ of sent) assert.deepEqual(await events.next(), { done: false, value: { type: "thinking" } });
    stop.abort();
    await assert.rejects(events.next());
  });

  test("a refusal as its stop reason", async () => {
    const { transport } = stand(streaming(messageStart, ...text(0, "I"), ...messageEnd("refusal")));

    const end = (await eventsOf(transport, requestFor("t1"))).at(-1);
    assert.equal(end?.type === "turn_end" && end.stopReason, "refusal");
  });

  test("a stop at the output ceiling as its stop reason", async () => {
    const { transport } = stand(streaming(messageStart, ...thinking(0, "sig-a"), ...messageEnd("max_tokens")));

    const end = (await eventsOf(transport, requestFor("t1"))).at(-1);
    assert.equal(end?.type === "turn_end" && end.stopReason, "max_tokens");
  });
});

describe("a turn sent back in later requests", () => {
  const call = { type: "tool_use", id: "call_1", name: "read_project", input: { page: 1 } } as const;
  const withCall: AssistantMessage = { role: "assistant", turnId: "t1", content: [call] };

  test("is what the API wrote, reasoning included, when it asked for tools", async () => {
    const { api, transport } = stand(
      streaming(
        messageStart,
        ...thinking(0, "sig-a"),
        ...redactedThinking(1, "sealed"),
        ...text(2, "First ", "this."),
        ...toolUse(3, "call_1", "read_project", '{"page"', ":1}"),
        ...messageEnd("tool_use")
      ),
      done
    );
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2", withCall, result("call_1")));

    assert.deepEqual(api.body(1).messages[1], {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "", signature: "sig-a" },
        { type: "redacted_thinking", data: "sealed" },
        { type: "text", text: "First this." },
        call,
      ],
    });
  });

  test("is what the API wrote, reasoning included, when it ended in plain text", async () => {
    const { api, transport } = stand(
      streaming(messageStart, ...thinking(0, "sig-a"), ...text(1, "Done."), ...messageEnd("end_turn")),
      done
    );
    await eventsOf(transport, requestFor("t1"));
    const first: AssistantMessage = { role: "assistant", turnId: "t1", content: [{ type: "text", text: "Done." }] };
    await eventsOf(transport, requestFor("t2", first, asked));

    assert.deepEqual(api.body(1).messages[1].content, [
      { type: "thinking", thinking: "", signature: "sig-a" },
      { type: "text", text: "Done." },
    ]);
  });

  test("is rendered from its blocks when this transport did not write it", async () => {
    const { api, transport } = stand(done);
    const other: AssistantMessage = {
      role: "assistant",
      turnId: "elsewhere",
      content: [{ type: "text", text: "Reading." }, call],
    };
    await eventsOf(transport, requestFor("t1", other, result("call_1")));

    assert.deepEqual(api.body(0).messages.slice(1), [
      { role: "assistant", content: [{ type: "text", text: "Reading." }, call] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "{}" }] },
    ]);
  });

  // The API refuses blank text, and the harness leaves it out of the message too.
  test("holds no blank text", async () => {
    const { api, transport } = stand(
      streaming(
        messageStart,
        ...text(0, "\n"),
        ...toolUse(1, "call_1", "read_project", '{"page":1}'),
        ...messageEnd("tool_use")
      ),
      done
    );
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2", withCall, result("call_1")));

    assert.deepEqual(api.body(1).messages[1].content, [call]);
  });

  // The API reuses its cache, and accepts its own reasoning back, only behind an unchanged prefix.
  test("leaves the bytes of the request before it unchanged in front of it", async () => {
    const { api, transport } = stand(
      streaming(
        messageStart,
        ...thinking(0, "sig-a"),
        ...toolUse(1, "call_1", "read_project", '{"page":1}'),
        ...messageEnd("tool_use")
      ),
      done,
      done
    );
    await eventsOf(transport, requestFor("t1"));
    await eventsOf(transport, requestFor("t2", withCall, result("call_1")));
    const second: AssistantMessage = { role: "assistant", turnId: "t2", content: [{ type: "text", text: "Done." }] };
    await eventsOf(transport, requestFor("t3", withCall, result("call_1"), second, asked));

    const bodies = api.sent.map(({ body }) => body);
    for (const [at, body] of bodies.slice(0, -1).entries()) {
      // `messages` is the last field, so a body without its closing "]}" is a prefix of the next.
      assert.ok(body.endsWith("]}"));
      assert.ok(bodies[at + 1]!.startsWith(body.slice(0, -2)), `request ${at + 1} changed what request ${at} sent`);
    }
  });
});

describe("a tool call without whole input", () => {
  const readA = { type: "tool_use", id: "call_a", name: "read_project", input: {} } as const;

  /** Each is a turn of one whole call, `call_a`, then one without whole input. */
  const turns: readonly { readonly name: string; readonly call: StreamEvent[]; readonly stop: string }[] = [
    { name: "cut off", call: toolUse(2, "call_b", "propose_edit", '{"op":"pla'), stop: "max_tokens" },
    { name: "cut off before its first character", call: toolUse(2, "call_b", "propose_edit"), stop: "max_tokens" },
    {
      name: "cut off with its block left open",
      call: toolUse(2, "call_b", "propose_edit", '{"op"').slice(0, -1),
      stop: "max_tokens",
    },
    { name: "malformed", call: toolUse(2, "call_b", "propose_edit", '{"op":"a"b"}'), stop: "tool_use" },
    { name: "not an object", call: toolUse(2, "call_b", "propose_edit", "[1]"), stop: "tool_use" },
  ];

  for (const { name, call, stop } of turns) {
    test(`is reported as abandoned and left out of later requests: ${name}`, async () => {
      const { api, transport } = stand(
        streaming(
          messageStart,
          ...thinking(0, "sig-a"),
          ...toolUse(1, "call_a", "read_project", "{}"),
          ...call,
          ...messageEnd(stop)
        ),
        done
      );

      const reported = telling(await eventsOf(transport, requestFor("t1")));
      assert.deepEqual(reported.slice(0, -1), [
        { type: "tool_use", call: { id: "call_a", name: "read_project", input: {} } },
        { type: "tool_write_abandoned", tool: "propose_edit" },
      ]);

      const first: AssistantMessage = { role: "assistant", turnId: "t1", content: [readA] };
      await eventsOf(transport, requestFor("t2", first, result("call_a")));
      assert.deepEqual(api.body(1).messages[1].content, [
        { type: "thinking", thinking: "", signature: "sig-a" },
        readA,
      ]);
    });
  }

  // Reasoning is bound to all that stands before it, so what follows the call goes with it.
  test("takes the reasoning after it out of later requests", async () => {
    const { api, transport } = stand(
      streaming(
        messageStart,
        ...thinking(0, "sig-a"),
        ...toolUse(1, "call_b", "propose_edit", "{oops}"),
        ...thinking(2, "sig-b"),
        ...toolUse(3, "call_a", "read_project", "{}"),
        ...messageEnd("tool_use")
      ),
      done
    );
    await eventsOf(transport, requestFor("t1"));
    const first: AssistantMessage = { role: "assistant", turnId: "t1", content: [readA] };
    await eventsOf(transport, requestFor("t2", first, result("call_a")));

    assert.deepEqual(api.body(1).messages[1].content, [{ type: "thinking", thinking: "", signature: "sig-a" }, readA]);
  });
});

describe("a call the API does not serve", () => {
  const failures: readonly {
    readonly name: string;
    readonly answer: Answer;
    readonly code: ProviderErrorCode;
    readonly retryAfterMs?: number;
  }[] = [
    {
      name: "a refused key",
      answer: failing(401, { type: "authentication_error", message: "invalid key" }),
      code: "credential-rejected",
    },
    {
      name: "a key without permission",
      answer: failing(403, { type: "permission_error", message: "not allowed" }),
      code: "credential-rejected",
    },
    {
      name: "a model the account is not served",
      answer: failing(404, { type: "not_found_error", message: "model: claude-sonnet-5-6" }),
      code: "model-unavailable",
    },
    {
      name: "an address the API does not have",
      answer: failing(404, { type: "not_found_error", message: "Not found" }),
      code: "unreachable",
    },
    {
      name: "a billing problem",
      answer: failing(402, { type: "billing_error", message: "check your payment details" }),
      code: "out-of-credit",
    },
    {
      name: "no credit left",
      answer: failing(400, {
        type: "invalid_request_error",
        message: "Your credit balance is too low to access the Anthropic API.",
      }),
      code: "out-of-credit",
    },
    {
      name: "a spend limit the person set",
      answer: failing(400, {
        type: "invalid_request_error",
        message: "You have reached your specified workspace API usage limits.",
      }),
      code: "out-of-credit",
    },
    {
      name: "the monthly spend cap, which shares its type with a rate limit",
      answer: failing(429, {
        type: "rate_limit_error",
        message: "You have reached your API usage limits",
        details: { error_code: "enforced_spend_limit_reached" },
      }),
      code: "out-of-credit",
    },
    {
      name: "a rate limit that names a time",
      answer: failing(429, { type: "rate_limit_error", message: "slow down" }, { "retry-after": "12" }),
      code: "rate-limited",
      retryAfterMs: 12_000,
    },
    {
      name: "a rate limit that names none",
      answer: failing(429, { type: "rate_limit_error", message: "slow down" }),
      code: "rate-limited",
    },
    {
      name: "an overload",
      answer: failing(529, { type: "overloaded_error", message: "Overloaded" }),
      code: "overloaded",
    },
    {
      name: "an overload once the stream has begun",
      answer: streaming(messageStart, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }),
      code: "overloaded",
    },
    {
      name: "a prompt past the context window",
      answer: failing(400, { type: "invalid_request_error", message: "prompt is too long: 1000001 tokens" }),
      code: "context-full",
    },
    {
      name: "a context window filled while writing",
      answer: streaming(messageStart, ...text(0, "So"), ...messageEnd("model_context_window_exceeded")),
      code: "context-full",
    },
    {
      name: "a body too large, refused by a gateway in its own words",
      answer: () => new Response("<html>413</html>", { status: 413 }),
      code: "context-full",
    },
    {
      name: "a fault of the server",
      answer: failing(500, { type: "api_error", message: "Internal server error" }),
      code: "unreachable",
    },
    {
      name: "a request the API finds invalid",
      answer: failing(400, { type: "invalid_request_error", message: "tools.0: bad" }),
      code: "unreachable",
    },
    {
      name: "no connection",
      answer: () => Promise.reject(new TypeError("fetch failed")),
      code: "unreachable",
    },
    {
      name: "a stream that breaks off",
      answer: streaming(messageStart, ...text(0, "So")),
      code: "unreachable",
    },
    {
      name: "a stop that leaves nothing to act on",
      answer: streaming(messageStart, ...text(0, "So"), ...messageEnd("schema_enforcement_failed")),
      code: "unreachable",
    },
  ];

  for (const { name, answer, code, retryAfterMs } of failures) {
    test(`fails as ${code}, after one request: ${name}`, async () => {
      const { api, transport } = stand(answer);
      const failure = await failureOf(transport);

      assert.equal(failure.code, code);
      assert.equal(failure.retryAfterMs, retryAfterMs);
      // The harness does the retrying, so the SDK must not.
      assert.equal(api.sent.length, 1);
    });
  }

  test("ends with the reason of its signal when aborted mid-stream", async () => {
    const { transport } = stand(hangingAfter(messageStart));
    const stop = new AbortController();
    const reason = new Error("stopped by the person");
    const events = transport.streamTurn(requestFor("t1"), stop.signal)[Symbol.asyncIterator]();
    await events.next();
    const next = events.next();
    stop.abort(reason);

    await assert.rejects(next, reason);
  });
});

describe("the credential", () => {
  test("goes to Anthropic's own address and is in no failure that quotes it", async () => {
    const { api, transport } = stand(
      failing(401, { type: "authentication_error", message: `no such key: ${key}` }),
      () => Promise.reject(new TypeError("fetch failed", { cause: new Error(`bad header ${key}`) })),
      streaming(messageStart, { type: "error", error: { type: "api_error", message: `lost ${key}` } })
    );
    for (let call = 0; call < 3; call++) {
      const failure = await failureOf(transport);
      assert.ok(!JSON.stringify([failure.message, failure.stack, failure.cause]).includes(key));
    }
    assert.deepEqual(new Set(api.sent.map(({ url }) => new URL(url).origin)), new Set(["https://api.anthropic.com"]));
  });

  test("is in no failure when the caller's client was given one of another form", async () => {
    const token = "gateway:0123456789";
    const api = new WrittenApi(failing(401, { type: "authentication_error", message: `unknown: ${token}` }));
    const client = new Anthropic({ authToken: token, fetch: api.fetch });
    const failure = await failureOf(createAnthropicTransport({ client, modelId: opus }));

    assert.ok(!failure.message.includes(token));
  });

  test("is in no failure when the caller's client looked it up", async () => {
    const token = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz";
    const api = new WrittenApi(failing(401, { type: "authentication_error", message: `expired: ${token}` }));
    const client = new Anthropic({ credentials: async () => ({ token, expiresAt: null }), fetch: api.fetch });
    const failure = await failureOf(createAnthropicTransport({ client, modelId: opus }));

    assert.equal(api.sent[0]?.headers.get("authorization"), `Bearer ${token}`);
    assert.equal(failure.code, "credential-rejected");
    assert.ok(!failure.message.includes(token));
  });
});
