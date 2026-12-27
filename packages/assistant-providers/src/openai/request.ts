import type { AssistantMessage, ConversationMessage, ModelTurnRequest, UserMessage } from "@wendoo/assistant-harness";
import type { OpenAI } from "openai/client";

type InputItem = OpenAI.Responses.ResponseInputItem;

/** What the model wrote in earlier turns, in the API's own form, by turn id. */
export type RecordedTurns = ReadonlyMap<string, readonly InputItem[]>;

/** Output tokens one call may write unless the caller says otherwise, reasoning included. */
const defaultMaxOutputTokens = 64_000;

/** The parts of a request the caller of a transport can choose. */
export interface RequestOptions {
  readonly maxOutputTokens?: number;
  /** Asks for a readable summary of the model's reasoning, which is left out otherwise. */
  readonly summarizeReasoning?: boolean;
}

/** A tool result has no error flag of its own: the payload of a call that was not served names its error. */
function toUserItem(block: UserMessage["content"][number]): InputItem {
  return block.type === "text"
    ? { role: "user", content: block.text }
    : { type: "function_call_output", call_id: block.toolUseId, output: block.content };
}

/** A turn no items are recorded for. Text beside a call is commentary, as the system prompt has it. */
function renderedItems({ content }: AssistantMessage): InputItem[] {
  const phase = content.some(({ type }) => type === "tool_use") ? "commentary" : "final_answer";
  return content.map((block) =>
    block.type === "text"
      ? { role: "assistant", content: block.text, phase }
      : { type: "function_call", call_id: block.id, name: block.name, arguments: JSON.stringify(block.input) }
  );
}

function toItems(message: ConversationMessage, recorded: RecordedTurns): readonly InputItem[] {
  if (message.role === "user") return message.content.map(toUserItem);
  return recorded.get(message.turnId) ?? renderedItems(message);
}

/**
 * The API request for one model call. An assistant turn `recorded` holds is sent
 * as it was written; any other is rendered from its blocks.
 *
 * The API caches the longest prefix it has seen before. The system prompt is the
 * first item of the input, since `instructions` are placed after the input and
 * are not cached.
 */
export function toOpenAIRequest(
  request: ModelTurnRequest,
  modelId: string,
  recorded: RecordedTurns,
  options: RequestOptions = {}
): OpenAI.Responses.ResponseCreateParamsStreaming {
  return {
    model: modelId,
    max_output_tokens: options.maxOutputTokens ?? defaultMaxOutputTokens,
    stream: true,
    stream_options: { include_obfuscation: false },
    store: false,
    reasoning: { effort: request.effort, ...(options.summarizeReasoning ? { summary: "auto" } : {}) },
    tools: request.tools.map((tool) => ({
      type: "function",
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
      // Left out, the API rewrites the schema as a strict one, which makes every optional field required.
      strict: false,
    })),
    input: [
      { role: "developer", content: request.system },
      ...request.messages.flatMap((message) => toItems(message, recorded)),
    ],
  };
}
