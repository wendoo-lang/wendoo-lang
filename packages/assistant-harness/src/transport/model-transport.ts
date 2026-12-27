import type { ToolDefinition } from "@wendoo/assistant-bridge";

/** One tool call the model asked for. */
export interface ToolCall {
  /** Identifier the provider assigned; the matching result carries it back. */
  readonly id: string;
  /** Tool name as the model wrote it, which may name no tool it was offered. */
  readonly name: string;
  /** Input as the model wrote it, before any schema validates it. */
  readonly input: unknown;
}

/** Text the model wrote. */
export interface TextBlock {
  readonly type: "text";
  readonly text: string;
}

/** A tool call the model wrote. */
export interface ToolUseBlock extends ToolCall {
  readonly type: "tool_use";
}

/** What came of one tool call. */
export interface ToolResultBlock {
  readonly type: "tool_result";
  /** {@link ToolCall.id} of the call this answers. */
  readonly toolUseId: string;
  /** The tool's payload as JSON. */
  readonly content: string;
  /** `true` when the call was not served at all. */
  readonly isError?: boolean;
}

/**
 * What one model call wrote.
 *
 * `turnId` is the {@link ModelTurnRequest.turnId} of the call that wrote it. A
 * transport holding the provider's own form of that turn sends that form back
 * unchanged, reasoning included. For an id it holds nothing under, it renders
 * `content`, which carries no reasoning. The harness gives a turn a new id when
 * what stands before it changes, since reasoning is bound to what preceded it.
 */
export interface AssistantMessage {
  readonly role: "assistant";
  readonly turnId: string;
  readonly content: readonly (TextBlock | ToolUseBlock)[];
}

/** What the harness tells the model: requests, tool results and notices. */
export interface UserMessage {
  readonly role: "user";
  readonly content: readonly (TextBlock | ToolResultBlock)[];
}

/** One message of a conversation. */
export type ConversationMessage = UserMessage | AssistantMessage;

/**
 * How hard the model works on a call, from the least output to the most. A
 * transport maps a level its model does not have to the nearest one it has.
 */
export type ModelEffort = "low" | "medium" | "high" | "xhigh" | "max";

/**
 * Everything one model call is made with. From one request of a conversation to
 * the next, `system`, `tools` and `effort` stay the same and `messages` only
 * grows at its end, until a conversation too long for the model drops its
 * oldest turns.
 */
export interface ModelTurnRequest {
  /** Names the turn this call writes; the turn stands under it in later requests. */
  readonly turnId: string;
  readonly system: string;
  readonly tools: readonly ToolDefinition[];
  /** The conversation, oldest first. Two user messages may stand in a row. */
  readonly messages: readonly ConversationMessage[];
  readonly effort: ModelEffort;
}

/** Why a model call ended. A context that ran out is a {@link ProviderError}, not a stop reason. */
export type ModelStopReason = "tool_use" | "end_turn" | "max_tokens" | "refusal";

/** Tokens one model call was billed for. The whole prompt is the three input counts together. */
export interface ModelUsage {
  /** Input tokens neither read from the provider's prompt cache nor written to it. */
  readonly inputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheWriteInputTokens: number;
  /** Output tokens, reasoning included. */
  readonly outputTokens: number;
}

/** One event of a streaming model call. */
export type ModelStreamEvent =
  | { readonly type: "text_delta"; readonly text: string }
  /** The model is reasoning. Send one for every sign of life that produces nothing else. */
  | { readonly type: "thinking" }
  /**
   * The model began writing a call of `tool`, or wrote more of it. Sent for every
   * call before it is reported whole or abandoned. `call` tells the calls of one
   * answer apart: any number, the same in every event of a call.
   */
  | { readonly type: "tool_write"; readonly tool: string; readonly call: number }
  /** The call ended in the middle of writing a call of `tool`, which has no whole input. */
  | { readonly type: "tool_write_abandoned"; readonly tool: string }
  /** One tool call, whole. */
  | { readonly type: "tool_use"; readonly call: ToolCall }
  | { readonly type: "turn_end"; readonly stopReason: ModelStopReason; readonly usage: ModelUsage };

/**
 * How the harness reaches a model: one streamed model call per `streamTurn`,
 * closed by exactly one `turn_end`. Every failure is thrown as a
 * {@link ProviderError}, except that an aborted call may throw anything.
 *
 * A recorded turn it replays holds exactly the tool calls it yielded as
 * `tool_use`: a call it reported as abandoned is left out, because no result
 * will answer it. Use one transport for the whole of a conversation, or the
 * reasoning it recorded is lost.
 */
export interface ModelTransport {
  streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent>;
}
