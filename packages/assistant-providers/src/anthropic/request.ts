import type { Anthropic } from "@anthropic-ai/sdk";
import type { ConversationMessage, ModelTurnRequest, UserMessage } from "@wendoo/assistant-harness";

/** What the model wrote in earlier turns, in the API's own form, by turn id. */
export type RecordedTurns = ReadonlyMap<string, Anthropic.ContentBlockParam[]>;

/**
 * Output tokens one call may write unless the caller says otherwise, reasoning
 * included: room for long reasoning at high effort, and half of what the models
 * allow, so a runaway call ends.
 */
const defaultMaxOutputTokens = 64_000;

/** The parts of a request the caller of a transport can choose. */
export interface RequestOptions {
  readonly maxOutputTokens?: number;
  /** Asks for a readable summary of the model's reasoning, which is left out otherwise. */
  readonly summarizeReasoning?: boolean;
}

function toUserBlock(block: UserMessage["content"][number]): Anthropic.ContentBlockParam {
  if (block.type === "text") return { type: "text", text: block.text };
  return {
    type: "tool_result",
    tool_use_id: block.toolUseId,
    content: block.content,
    ...(block.isError ? { is_error: true } : {}),
  };
}

function toMessage(message: ConversationMessage, recorded: RecordedTurns): Anthropic.MessageParam {
  if (message.role === "user") return { role: "user", content: message.content.map(toUserBlock) };
  return {
    role: "assistant",
    content:
      recorded.get(message.turnId) ??
      message.content.map((block) =>
        block.type === "text"
          ? { type: "text", text: block.text }
          : { type: "tool_use", id: block.id, name: block.name, input: block.input }
      ),
  };
}

/**
 * The API request for one model call. An assistant turn `recorded` holds is sent
 * as it was written; any other is rendered from its blocks.
 *
 * The prompt is cached at two points: after the system prompt, which the tools
 * stand before, and at the end of the conversation. The second is the
 * request-level `cache_control`, so no message changes as the point moves on.
 */
export function toAnthropicRequest(
  request: ModelTurnRequest,
  modelId: string,
  recorded: RecordedTurns,
  options: RequestOptions = {}
): Anthropic.MessageCreateParamsStreaming {
  return {
    model: modelId,
    max_tokens: options.maxOutputTokens ?? defaultMaxOutputTokens,
    stream: true,
    thinking: { type: "adaptive", ...(options.summarizeReasoning ? { display: "summarized" } : {}) },
    output_config: { effort: request.effort },
    cache_control: { type: "ephemeral" },
    system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
    tools: request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as Anthropic.Tool.InputSchema,
      // Sends a call's input as it is written. Without it, a long input is one long silence.
      eager_input_streaming: true,
    })),
    messages: request.messages.map((message) => toMessage(message, recorded)),
  };
}
