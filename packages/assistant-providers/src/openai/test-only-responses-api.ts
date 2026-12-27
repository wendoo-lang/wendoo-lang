/**
 * The Responses API's answers, for a `WrittenApi` that drives the real SDK. The
 * events have the shapes of the SDK's types.
 */

import type { OpenAI } from "openai/client";
import type { Answer, StreamEvent } from "../common/test-only-written-api.js";

type Item = OpenAI.Responses.ResponseReasoningItem | OpenAI.Responses.ResponseOutputMessage | FunctionCall;
type FunctionCall = OpenAI.Responses.ResponseFunctionToolCallItem;
type Phase = OpenAI.Responses.ResponseOutputMessage["phase"];

/** Opens a stream. */
export const created: StreamEvent = { type: "response.created", response: { id: "resp_1", status: "in_progress" } };

/** 1,000 tokens of input: 700 read from the cache, 200 written to it, and 100 that are neither. */
export const usage = {
  input_tokens: 1_000,
  input_tokens_details: { cached_tokens: 700, cache_write_tokens: 200 },
  output_tokens: 90,
  output_tokens_details: { reasoning_tokens: 60 },
  total_tokens: 1_090,
};

export const completed: StreamEvent = {
  type: "response.completed",
  response: { id: "resp_1", status: "completed", error: null, incomplete_details: null, usage },
};

export function incomplete(reason: string): StreamEvent {
  return {
    type: "response.incomplete",
    response: { id: "resp_1", status: "incomplete", error: null, incomplete_details: { reason }, usage },
  };
}

export function failed(error: { readonly code: string; readonly message: string }): StreamEvent {
  return { type: "response.failed", response: { id: "resp_1", status: "failed", error, incomplete_details: null } };
}

/** Answers with an error in the API's form. */
export function failing(
  status: number,
  error: { readonly message?: string; readonly type?: string; readonly code?: string | null },
  headers: Readonly<Record<string, string>> = {}
): Answer {
  return () => Response.json({ error: { message: "no", param: null, ...error } }, { status, headers });
}

export function reasoningItem(id: string, summary: readonly string[] = []): Item {
  return {
    id,
    type: "reasoning",
    summary: summary.map((text) => ({ type: "summary_text", text })),
    encrypted_content: `sealed-${id}`,
  };
}

export function messageItem(id: string, text: string, phase: Phase): Item {
  return {
    id,
    type: "message",
    role: "assistant",
    status: "completed",
    phase,
    content: [{ type: "output_text", text, annotations: [], logprobs: [] }],
  };
}

export function refusalItem(id: string): Item {
  return {
    id,
    type: "message",
    role: "assistant",
    status: "completed",
    content: [{ type: "refusal", refusal: "I cannot help with that." }],
  };
}

export function callItem(
  callId: string,
  name: string,
  args = "{}",
  status: FunctionCall["status"] = "completed"
): Item {
  return { id: `fc_${callId}`, type: "function_call", call_id: callId, name, arguments: args, status };
}

export function added(index: number, item: object): StreamEvent {
  return { type: "response.output_item.added", output_index: index, item };
}

export function done(index: number, item: Item): StreamEvent {
  return { type: "response.output_item.done", output_index: index, item };
}

/** Reasoning, whose sealed content is whole only once it is done. */
export function reasoning(index: number, id: string, summary: readonly string[] = []): StreamEvent[] {
  return [
    added(index, { id, type: "reasoning", summary: [], encrypted_content: "part" }),
    done(index, reasoningItem(id, summary)),
  ];
}

/** A message whose text arrives in two pieces, and whose phase is told only once it is done. */
export function message(index: number, id: string, text: string, phase: Phase): StreamEvent[] {
  const half = Math.ceil(text.length / 2);
  const delta = (part: string): StreamEvent => ({
    type: "response.output_text.delta",
    item_id: id,
    output_index: index,
    content_index: 0,
    delta: part,
    logprobs: [],
  });
  return [
    added(index, { id, type: "message", role: "assistant", status: "in_progress", content: [] }),
    delta(text.slice(0, half)),
    delta(text.slice(half)),
    done(index, messageItem(id, text, phase)),
  ];
}

/** The start of a call, with the pieces of `args` written so far. */
export function callBegun(index: number, callId: string, name: string, ...args: readonly string[]): StreamEvent[] {
  return [
    added(index, callItem(callId, name, "", "in_progress")),
    ...args.map((delta) => ({
      type: "response.function_call_arguments.delta",
      item_id: `fc_${callId}`,
      output_index: index,
      delta,
    })),
  ];
}

/** A whole call, whose arguments arrive as the pieces in `args`. */
export function call(index: number, callId: string, name: string, ...args: readonly string[]): StreamEvent[] {
  return [...callBegun(index, callId, name, ...args), done(index, callItem(callId, name, args.join("")))];
}
