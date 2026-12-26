import { type Anthropic, APIError } from "@anthropic-ai/sdk";
import { Stream } from "@anthropic-ai/sdk/core/streaming";
import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { toProviderError } from "./failures.js";
import { toAnthropicRequest } from "./request.js";
import { WrittenTurn } from "./written-turn.js";

/** What an Anthropic transport is built over. */
export interface AnthropicTransportOptions {
  /** The SDK client that sends every call, made with this entry's own `Anthropic` class. */
  readonly client: Anthropic;
  /** A model that takes adaptive thinking and every effort level, for example `claude-opus-5-6`. */
  readonly modelId: string;
  /** Output tokens one call may write, reasoning included. Defaults to 64,000. */
  readonly maxOutputTokens?: number;
  /**
   * Given each completed call's {@link ModelTurnRequest.turnId} and a summary of
   * the reasoning in it, for diagnosis. Absent, no summary is asked for.
   */
  readonly onReasoning?: (turnId: string, summary: string) => void;
}

/**
 * The stream events of `response`, pings among them, which the SDK's own
 * iteration drops. Throws the SDK's error for an error event.
 */
async function* streamEvents(response: Response): AsyncIterable<Anthropic.RawMessageStreamEvent> {
  for await (const { data } of Stream.rawEvents(response)) {
    if (!data) continue;
    const event = JSON.parse(data);
    if (event.type === "error") throw new APIError(undefined, event, undefined, response.headers, event.error?.type);
    yield event;
  }
}

class AnthropicTransport implements ModelTransport {
  private readonly recorded = new Map<string, Anthropic.ContentBlockParam[]>();

  constructor(private readonly options: AnthropicTransportOptions) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    const { client, maxOutputTokens, modelId, onReasoning } = this.options;
    const turn = new WrittenTurn();
    const body = toAnthropicRequest(request, modelId, this.recorded, {
      maxOutputTokens,
      summarizeReasoning: onReasoning !== undefined,
    });
    try {
      const response = await client.messages.create(body, { signal, maxRetries: 0 }).asResponse();
      for await (const event of streamEvents(response)) yield* turn.read(event);
      const end = turn.end();
      this.recorded.set(request.turnId, turn.content());
      const reasoning = turn.reasoning();
      if (reasoning) onReasoning?.(request.turnId, reasoning);
      yield end;
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      throw toProviderError(cause, client);
    }
  }
}

/**
 * A transport for one conversation over an SDK client the caller made, for a
 * script that wants the SDK's own credential lookup or its other options. The
 * client's retry count is not used: the harness does the retrying.
 */
export function createAnthropicTransport(options: AnthropicTransportOptions): ModelTransport {
  return new AnthropicTransport(options);
}
