import type { Anthropic } from "@anthropic-ai/sdk";
import type { ModelStopReason, ModelStreamEvent, ModelUsage } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";

/** A tool call the model is writing, or has written and nothing has followed yet. */
interface OpenCall {
  readonly block: Anthropic.ToolUseBlock;
  /** The input so far, as JSON text. */
  json: string;
}

const alive: ModelStreamEvent = { type: "thinking" };

function isThinking(block: Anthropic.ContentBlock): boolean {
  return block.type === "thinking" || block.type === "redacted_thinking";
}

/** The object `json` holds, or `undefined` for text that is cut off, malformed or no object. */
function parseInput(json: string): object | undefined {
  try {
    const input: unknown = JSON.parse(json);
    return typeof input === "object" && input !== null && !Array.isArray(input) ? input : undefined;
  } catch {
    return undefined;
  }
}

/** The harness's reason for `stop`. Throws for a stop that leaves no answer to act on. */
function toStopReason(stop: Anthropic.StopReason): ModelStopReason {
  switch (stop) {
    case "tool_use":
    case "max_tokens":
    case "refusal":
    case "end_turn":
      return stop;
    case "stop_sequence":
      return "end_turn";
    case "model_context_window_exceeded":
      throw new ProviderError(ProviderErrorCode.ContextFull, { detail: stop });
    default:
      // Stops of features no request turns on, and ones added to the API since.
      throw new ProviderError(ProviderErrorCode.Unreachable, { detail: `stopped with ${stop}` });
  }
}

/** One model turn, put together from the API's stream events and reported as the harness's. */
export class WrittenTurn {
  private readonly blocks: Anthropic.ContentBlock[] = [];
  private readonly abandoned = new Set<Anthropic.ContentBlock>();
  private openCall?: OpenCall;
  private stop?: Anthropic.StopReason;
  private usage: ModelUsage = { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 };

  /**
   * Take in one stream event. Every event reports at least one of its own, an
   * event of an unknown type included.
   *
   * A tool call is reported when something follows it: only then is it known
   * that a call with no input was meant to have none.
   */
  *read(event: Anthropic.RawMessageStreamEvent): Iterable<ModelStreamEvent> {
    switch (event.type) {
      case "message_start":
        this.noteUsage(event.message.usage);
        break;
      case "content_block_start": {
        yield* this.closeCall(true);
        const block = { ...event.content_block };
        this.blocks[event.index] = block;
        if (block.type === "tool_use") {
          this.openCall = { block, json: "" };
          yield { type: "tool_write", tool: block.name };
          return;
        }
        break;
      }
      case "content_block_delta": {
        const written = this.append(event);
        if (written) {
          yield written;
          return;
        }
        break;
      }
      case "message_delta":
        this.noteUsage(event.usage);
        if (event.delta.stop_reason) {
          this.stop = event.delta.stop_reason;
          yield* this.closeCall(this.stop === "tool_use");
        }
        break;
    }
    yield alive;
  }

  /** The event that ends the turn. Throws when the stream broke off, or stopped with nothing to act on. */
  end(): ModelStreamEvent {
    if (!this.stop) throw new ProviderError(ProviderErrorCode.Unreachable, { detail: "the stream broke off" });
    return { type: "turn_end", stopReason: toStopReason(this.stop), usage: this.usage };
  }

  /**
   * The turn as later requests send it: every block as the API wrote it, except
   * the ones the API would refuse. Those are an abandoned call, which gets no
   * result; reasoning after such a call, which is bound to it; and blank text.
   */
  content(): Anthropic.ContentBlockParam[] {
    const firstAbandoned = this.blocks.findIndex((block) => this.abandoned.has(block));
    return this.blocks.filter((block, index) => {
      if (this.abandoned.has(block)) return false;
      if (isThinking(block)) return firstAbandoned === -1 || index < firstAbandoned;
      return block.type !== "text" || block.text.trim().length > 0;
    });
  }

  /** The text of the turn's reasoning, which is empty unless the request asked for a summary. */
  reasoning(): string {
    return this.blocks
      .map((block) => (block.type === "thinking" ? block.thinking : ""))
      .filter((summary) => summary !== "")
      .join("\n\n");
  }

  /** Add a delta to the block it belongs to, and return the event it is worth, if it wrote anything. */
  private append({ index, delta }: Anthropic.RawContentBlockDeltaEvent): ModelStreamEvent | undefined {
    const block = this.blocks[index];
    if (delta.type === "text_delta" && block?.type === "text") {
      block.text += delta.text;
      return delta.text ? { type: "text_delta", text: delta.text } : undefined;
    }
    if (delta.type === "input_json_delta" && this.openCall && this.openCall.block === block) {
      this.openCall.json += delta.partial_json;
      return { type: "tool_write", tool: this.openCall.block.name };
    }
    if (delta.type === "thinking_delta" && block?.type === "thinking") block.thinking += delta.thinking;
    if (delta.type === "signature_delta" && block?.type === "thinking") block.signature = delta.signature;
    return undefined;
  }

  /** Report the open call, if there is one. `finished` says whether the model was done writing it. */
  private *closeCall(finished: boolean): Iterable<ModelStreamEvent> {
    const call = this.openCall;
    if (!call) return;
    this.openCall = undefined;
    const { block, json } = call;
    const input = json === "" && finished ? {} : parseInput(json);
    if (input) {
      block.input = input;
      yield { type: "tool_use", call: { id: block.id, name: block.name, input } };
    } else {
      this.abandoned.add(block);
      yield { type: "tool_write_abandoned", tool: block.name };
    }
  }

  /** Take over the counts `usage` holds. They are totals of the whole call, and `null` where they do not apply. */
  private noteUsage(usage: Anthropic.Usage | Anthropic.MessageDeltaUsage): void {
    this.usage = {
      inputTokens: usage.input_tokens ?? this.usage.inputTokens,
      cacheReadInputTokens: usage.cache_read_input_tokens ?? this.usage.cacheReadInputTokens,
      cacheWriteInputTokens: usage.cache_creation_input_tokens ?? this.usage.cacheWriteInputTokens,
      outputTokens: usage.output_tokens,
    };
  }
}
