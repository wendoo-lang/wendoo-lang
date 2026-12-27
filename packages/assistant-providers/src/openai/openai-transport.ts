import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import type { OpenAI } from "openai/client";
import { toProviderError } from "./failures.js";
import { toOpenAIRequest } from "./request.js";
import { WrittenTurn } from "./written-turn.js";

/** What an OpenAI transport is built over. */
export interface OpenAITransportOptions {
  /** The SDK client that sends every call, made with this entry's own `OpenAI` class. */
  readonly client: OpenAI;
  /** A model of the Responses API that takes every effort level, for example `gpt-6.2-sol`. */
  readonly modelId: string;
  /** Output tokens one call may write, reasoning included: 16 at least. Defaults to 64,000. */
  readonly maxOutputTokens?: number;
  /**
   * Given each completed call's {@link ModelTurnRequest.turnId}, with a summary
   * of the reasoning in it and what the model said of its work, for diagnosis.
   * Absent, no summary is asked for. OpenAI may give summaries only to an
   * organization it has verified.
   */
  readonly onReasoning?: (turnId: string, summary: string) => void;
}

class OpenAITransport implements ModelTransport {
  private readonly recorded = new Map<string, readonly OpenAI.Responses.ResponseInputItem[]>();

  constructor(private readonly options: OpenAITransportOptions) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    const { client, maxOutputTokens, modelId, onReasoning } = this.options;
    const turn = new WrittenTurn();
    const body = toOpenAIRequest(request, modelId, this.recorded, {
      maxOutputTokens,
      summarizeReasoning: onReasoning !== undefined,
    });
    try {
      const events = await client.responses.create(body, { signal, maxRetries: 0 });
      for await (const event of events) yield* turn.read(event);
      const end = turn.end();
      this.recorded.set(request.turnId, turn.content());
      const reasoning = turn.reasoning();
      if (reasoning) onReasoning?.(request.turnId, reasoning);
      yield* end;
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
export function createOpenAITransport(options: OpenAITransportOptions): ModelTransport {
  return new OpenAITransport(options);
}
