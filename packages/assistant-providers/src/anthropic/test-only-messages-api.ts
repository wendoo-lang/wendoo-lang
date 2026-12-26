/**
 * The Messages API as a `fetch`, for driving the real SDK: it answers each
 * request with the next written response and keeps what was sent. The events
 * have the shapes of the API's streaming documentation.
 */

/** One server-sent event, as the data it carries. */
export type StreamEvent = { readonly type: string } & Readonly<Record<string, unknown>>;

/** Answers one request. */
export type Answer = (signal: AbortSignal | null | undefined) => Response | Promise<Response>;

/** A request the API was sent. */
export interface SentRequest {
  readonly url: string;
  readonly headers: Headers;
  /** The body as it went over the wire. */
  readonly body: string;
}

export class MessagesApi {
  readonly sent: SentRequest[] = [];
  private readonly answers: Answer[];

  constructor(...answers: readonly Answer[]) {
    this.answers = [...answers];
  }

  readonly fetch: typeof fetch = async (input, init) => {
    this.sent.push({ url: String(input), headers: new Headers(init?.headers), body: String(init?.body) });
    const answer = this.answers.shift();
    if (!answer) throw new Error("a request was made past the last written answer");
    return answer(init?.signal);
  };

  /** The body of request `index`, parsed. */
  body(index: number) {
    return JSON.parse(this.sent[index]!.body);
  }
}

function sse(events: readonly StreamEvent[]): Uint8Array {
  const text = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
  return new TextEncoder().encode(text);
}

const streamHeaders = { "content-type": "text/event-stream" };

/** Streams `events` and closes. */
export function streaming(...events: readonly StreamEvent[]): Answer {
  return () => new Response(sse(events), { headers: streamHeaders });
}

/** Streams `events`, then nothing more until the request is aborted, which fails the body as a browser does. */
export function hangingAfter(...events: readonly StreamEvent[]): Answer {
  return (signal) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(sse(events));
          signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      }),
      { headers: streamHeaders }
    );
}

/** Answers with an error in the API's form. */
export function failing(
  status: number,
  error: { readonly type: string; readonly message: string; readonly details?: { readonly error_code: string } },
  headers: Readonly<Record<string, string>> = {}
): Answer {
  return () => Response.json({ type: "error", error, request_id: "req_1" }, { status, headers });
}

export const ping: StreamEvent = { type: "ping" };

/** Opens a stream, with the input counts of the call. */
export const messageStart: StreamEvent = {
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-6",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 7, cache_read_input_tokens: 500, cache_creation_input_tokens: 40, output_tokens: 1 },
  },
};

/** Ends a stream. */
export function messageEnd(stopReason: string, outputTokens = 90): StreamEvent[] {
  return [
    {
      type: "message_delta",
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: outputTokens, input_tokens: null, cache_read_input_tokens: null },
    },
    { type: "message_stop" },
  ];
}

function block(index: number, contentBlock: object, deltas: readonly object[]): StreamEvent[] {
  return [
    { type: "content_block_start", index, content_block: contentBlock },
    ...deltas.map((delta) => ({ type: "content_block_delta", index, delta })),
    { type: "content_block_stop", index },
  ];
}

/** Reasoning whose text is left out, as the models send it by default. */
export function thinking(index: number, signature: string): StreamEvent[] {
  return block(index, { type: "thinking", thinking: "", signature: "" }, [
    { type: "thinking_delta", thinking: "" },
    { type: "signature_delta", signature },
  ]);
}

export function redactedThinking(index: number, data: string): StreamEvent[] {
  return block(index, { type: "redacted_thinking", data }, []);
}

export function text(index: number, ...parts: readonly string[]): StreamEvent[] {
  return block(
    index,
    { type: "text", text: "" },
    parts.map((part) => ({ type: "text_delta", text: part }))
  );
}

/** A tool call whose input arrives as the pieces of JSON text in `json`. */
export function toolUse(index: number, id: string, name: string, ...json: readonly string[]): StreamEvent[] {
  return block(
    index,
    { type: "tool_use", id, name, input: {} },
    json.map((part) => ({ type: "input_json_delta", partial_json: part }))
  );
}
