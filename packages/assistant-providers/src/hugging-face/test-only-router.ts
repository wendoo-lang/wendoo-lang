/**
 * The chunks and errors of Hugging Face's router, for a `WrittenApi` that drives
 * the real SDK, in the shapes a real answer had and OpenRouter documents.
 */

import type { HuggingFaceSession } from "@wendoo/identity/hugging-face";
import type { Answer, StreamEvent } from "../common/test-only-written-api.js";

/** One chunk with `delta`, and `finish_reason` where the answer stops at it. */
export function chunk(delta: object, finish: string | null = null): StreamEvent {
  return {
    id: "gen-1",
    object: "chat.completion.chunk",
    provider: "A Company",
    choices: [{ index: 0, delta: { role: "assistant", content: "", ...delta }, finish_reason: finish }],
  };
}

export function text(content: string): StreamEvent {
  return chunk({ content });
}

/** A piece of reasoning, as the text a person could read and the detail that goes back. */
export function reasoning(piece: string, more: object = {}): StreamEvent {
  const detail = { type: "reasoning.text", text: piece, format: "unknown", index: 0, ...more };
  return chunk({ content: null, reasoning: piece, reasoning_details: [detail] });
}

/** A call, or its first piece. */
export function call(index: number, id: string, name: string, args = ""): StreamEvent {
  return chunk({ content: null, tool_calls: [{ index, id, type: "function", function: { name, arguments: args } }] });
}

/** A later piece of the arguments of the call at `index`. */
export function callMore(index: number, args: string): StreamEvent {
  return chunk({ content: null, tool_calls: [{ index, function: { arguments: args } }] });
}

/** 1,000 tokens of prompt: 700 read from the cache, 200 written to it, and 100 that are neither. */
const usage = {
  prompt_tokens: 1_000,
  prompt_tokens_details: { cached_tokens: 700, cache_write_tokens: 200 },
  completion_tokens: 90,
  cost: 0.0012,
};

/** The two chunks an answer ends on: why it stopped, and what it used. */
export function stopped(finish: string): StreamEvent[] {
  return [chunk({}, finish), { ...chunk({}, finish), usage }];
}

/** The chunk that reports `error` once an answer has begun. */
export function brokenBy(error: object): StreamEvent {
  return { ...chunk({}, "error"), error };
}

/** Answers with `error` as the body's `error`: an object as OpenRouter has it, or Hugging Face's own plain string. */
export function failing(status: number, error: object | string): Answer {
  return () => Response.json({ error }, { status });
}

/** A session whose tokens are `tokens`, one for each time it is asked, and none after them. */
export function sessionWith(...tokens: readonly string[]): Pick<HuggingFaceSession, "token"> {
  const left = [...tokens];
  return {
    token: () => {
      const accessToken = left.shift();
      return Promise.resolve(accessToken === undefined ? undefined : { accessToken, expiresAt: 0, scopes: [] });
    },
  };
}
