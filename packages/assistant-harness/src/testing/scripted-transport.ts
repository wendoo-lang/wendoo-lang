import type {
  ModelStopReason,
  ModelStreamEvent,
  ModelTransport,
  ModelTurnRequest,
  ModelUsage,
  ToolCall,
} from "../transport/model-transport.js";
import type { ProviderError } from "../transport/provider-error.js";

/** One written model call, played in the order its fields are listed. */
export interface ScriptedCall {
  /** Whether the call reasons first. */
  readonly thinks?: boolean;
  /** Text it writes, one delta per entry. */
  readonly text?: readonly string[];
  readonly toolCalls?: readonly ToolCall[];
  /** Tool of a further call it is cut off in the middle of writing. */
  readonly abandons?: string;
  /** Throw this here, in place of ending. */
  readonly fails?: ProviderError;
  /** Go silent here, in place of ending, until the call is aborted. */
  readonly hangs?: boolean;
  /** Defaults to `tool_use` for a call with tool calls and `end_turn` for one without. */
  readonly stopReason?: ModelStopReason;
  /** Token counts it reports; each one left out is `0`. */
  readonly usage?: Partial<ModelUsage>;
}

/** Rejects once `signal` aborts, with its reason. */
function abortOf(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/**
 * A {@link ModelTransport} that plays written model calls in order and reaches
 * no model. A call past the end of the script throws.
 */
export class ScriptedTransport implements ModelTransport {
  /** Every request made so far, in order. */
  readonly requests: ModelTurnRequest[] = [];

  constructor(private readonly script: readonly ScriptedCall[]) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    this.requests.push(request);
    const call = this.script[this.requests.length - 1];
    if (!call) throw new Error(`the script holds ${this.script.length} calls and another was made`);

    if (call.thinks) yield { type: "thinking" };
    for (const text of call.text ?? []) yield { type: "text_delta", text };
    for (const [index, toolCall] of (call.toolCalls ?? []).entries()) {
      yield { type: "tool_write", tool: toolCall.name, call: index };
      yield { type: "tool_use", call: toolCall };
    }
    if (call.abandons !== undefined) {
      yield { type: "tool_write", tool: call.abandons, call: call.toolCalls?.length ?? 0 };
      yield { type: "tool_write_abandoned", tool: call.abandons };
    }
    if (call.fails) throw call.fails;
    if (call.hangs) await abortOf(signal);
    yield {
      type: "turn_end",
      stopReason: call.stopReason ?? (call.toolCalls?.length ? "tool_use" : "end_turn"),
      usage: { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, ...call.usage },
    };
  }
}
