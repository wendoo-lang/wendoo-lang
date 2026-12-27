import type { AssistantMessage, ConversationMessage, ModelTurnRequest, UserMessage } from "@wendoo/assistant-harness";
import type { OpenAI } from "openai/client";
import type { RouterModel } from "./model.js";

type StreamingBody = OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming;
type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** One piece of a model's reasoning as the router hands it out, opaque but for its place and its text. */
export interface ReasoningDetail {
  readonly type: string;
  readonly index?: number;
  readonly text?: string | null;
  readonly [field: string]: unknown;
}

/** An assistant message in the router's own form, with the reasoning that led to it. */
export type RouterAssistantMessage = OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam & {
  readonly reasoning_details?: readonly ReasoningDetail[];
};

/** What the model wrote in earlier turns, by turn id. */
export type RecordedTurns = ReadonlyMap<string, RouterAssistantMessage>;

/** What the router is told of the companies it may choose from. */
interface RouterBody extends StreamingBody {
  readonly provider: {
    /** Whether a company has to support everything the request uses. */
    readonly require_parameters: boolean;
    /** `deny` leaves out companies that store requests or train on them. */
    readonly data_collection: "allow" | "deny";
  };
}

/** A tool result has no error flag of its own: the payload of a call that was not served names its error. */
function toUserMessage(block: UserMessage["content"][number]): Message {
  return block.type === "text"
    ? { role: "user", content: block.text }
    : { role: "tool", tool_call_id: block.toolUseId, content: block.content };
}

/** An assistant message holding `text` and `calls`. Either may be empty. */
export function assistantMessage(
  text: string,
  calls: readonly { readonly id: string; readonly name: string; readonly json: string }[]
): RouterAssistantMessage {
  return {
    role: "assistant",
    content: text === "" ? null : text,
    ...(calls.length === 0
      ? {}
      : {
          tool_calls: calls.map(({ id, json, name }) => ({
            id,
            type: "function",
            function: { name, arguments: json },
          })),
        }),
  };
}

/** A turn no message is recorded for. */
function renderedMessage({ content }: AssistantMessage): RouterAssistantMessage {
  return assistantMessage(
    content.map((block) => (block.type === "text" ? block.text : "")).join(""),
    content.flatMap((block) =>
      block.type === "tool_use" ? [{ id: block.id, name: block.name, json: JSON.stringify(block.input) }] : []
    )
  );
}

function toMessages(message: ConversationMessage, recorded: RecordedTurns): readonly Message[] {
  if (message.role === "user") return message.content.map(toUserMessage);
  return [recorded.get(message.turnId) ?? renderedMessage(message)];
}

/**
 * The router request for one model call. An assistant turn `recorded` holds is
 * sent as it was written; any other is rendered from its blocks.
 */
export function toRouterRequest(
  request: ModelTurnRequest,
  model: RouterModel,
  recorded: RecordedTurns,
  maxOutputTokens: number
): RouterBody {
  return {
    model: model.id,
    max_tokens: maxOutputTokens,
    stream: true,
    stream_options: { include_usage: true },
    reasoning_effort: model.efforts[request.effort] as StreamingBody["reasoning_effort"],
    provider: { require_parameters: true, data_collection: "deny" },
    tools: request.tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
    })),
    messages: [
      { role: "system", content: request.system },
      ...request.messages.flatMap((message) => toMessages(message, recorded)),
    ],
  };
}
