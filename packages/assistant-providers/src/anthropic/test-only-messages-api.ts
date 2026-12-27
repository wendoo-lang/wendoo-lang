/**
 * The Messages API's answers, for a `WrittenApi` that drives the real SDK. The
 * events have the shapes of the API's streaming documentation.
 */

import type { Answer, StreamEvent } from "../common/test-only-written-api.js";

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
