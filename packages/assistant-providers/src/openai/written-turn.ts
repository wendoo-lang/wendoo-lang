import type { ModelStopReason, ModelStreamEvent, ModelUsage } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { OpenAI } from "openai/client";
import { parseInput } from "../common/tool-input.js";
import { reportedError } from "./failures.js";

type InputItem = OpenAI.Responses.ResponseInputItem;
type OutputItem = OpenAI.Responses.ResponseOutputItem;
type OutputMessage = OpenAI.Responses.ResponseOutputMessage;

const alive: ModelStreamEvent = { type: "thinking" };

function isCommentary(item: OutputItem): item is OutputMessage {
  return item.type === "message" && item.phase === "commentary";
}

function textOf({ content }: OutputMessage): string {
  return content.map((part) => (part.type === "output_text" ? part.text : "")).join("");
}

/** The counts of `usage`, whose input total includes what the cache was read and written for. */
function toUsage(usage: OpenAI.Responses.ResponseUsage | undefined): ModelUsage {
  if (!usage) return { inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 };
  const { cache_write_tokens: written, cached_tokens: read } = usage.input_tokens_details;
  return {
    inputTokens: usage.input_tokens - read - written,
    cacheReadInputTokens: read,
    cacheWriteInputTokens: written,
    outputTokens: usage.output_tokens,
  };
}

/** One model turn, put together from the API's stream events and reported as the harness's. */
export class WrittenTurn {
  /** Every finished item that can be sent back, at its place in the output. */
  private readonly items: (OutputItem | undefined)[] = [];
  /** The tool of each call that is still being written, by the call's place in the output. */
  private readonly openCalls = new Map<number, string>();
  private wroteCall = false;
  private wroteText = false;
  private refused = false;
  private response?: OpenAI.Responses.Response;

  /**
   * Take in one stream event. Every event reports at least one of its own, an
   * event of an unknown type included. Throws for an event that says the
   * response failed.
   *
   * A message is reported once it is whole, when its phase is certain.
   */
  *read(event: OpenAI.Responses.ResponseStreamEvent): Iterable<ModelStreamEvent> {
    switch (event.type) {
      case "response.output_item.added":
        if (event.item.type === "function_call") {
          this.wroteCall = true;
          this.openCalls.set(event.output_index, event.item.name);
          yield { type: "tool_write", tool: event.item.name, call: event.output_index };
          return;
        }
        break;
      case "response.function_call_arguments.delta": {
        const tool = this.openCalls.get(event.output_index);
        if (tool !== undefined) {
          yield { type: "tool_write", tool, call: event.output_index };
          return;
        }
        break;
      }
      case "response.output_item.done":
        yield this.take(event.output_index, event.item);
        return;
      case "response.completed":
      case "response.incomplete":
        this.response = event.response;
        break;
      case "response.failed":
        throw reportedError(event.response.error);
      case "error":
        throw reportedError(event);
    }
    yield alive;
  }

  /** The events that end the turn. Throws when the stream broke off, or stopped with nothing to act on. */
  end(): readonly ModelStreamEvent[] {
    if (!this.response) throw new ProviderError(ProviderErrorCode.Unreachable, { detail: "the stream broke off" });
    const stopReason = this.stopReason(this.response);
    return [
      ...[...this.openCalls.values()].map((tool): ModelStreamEvent => ({ type: "tool_write_abandoned", tool })),
      ...(this.isCommentaryTheAnswer()
        ? [{ type: "text_delta", text: this.commentary().join("\n\n") } satisfies ModelStreamEvent]
        : []),
      { type: "turn_end", stopReason, usage: toUsage(this.response.usage) },
    ];
  }

  /**
   * The turn as later requests send it: every item as the API wrote it, except a
   * call that was cut off, which gets no result, and reasoning that is not
   * followed by the item it led to, which the API refuses.
   */
  content(): readonly InputItem[] {
    const kept: InputItem[] = [];
    let isFollowed = false;
    for (let index = this.items.length - 1; index >= 0; index--) {
      const item = this.items[index];
      if (item?.type !== "reasoning") isFollowed = item !== undefined;
      // Each kind of item the requested tools can lead to is one the API takes back.
      if (item && isFollowed) kept.unshift(item as InputItem);
    }
    return kept;
  }

  /** The summaries of the turn's reasoning and the model's commentary, in the order they were written. */
  reasoning(): string {
    const isAnswer = this.isCommentaryTheAnswer();
    return this.items
      .flatMap((item) => {
        if (item?.type === "reasoning") return item.summary.map(({ text }) => text);
        return item && isCommentary(item) && !isAnswer ? [textOf(item)] : [];
      })
      .filter((text) => text !== "")
      .join("\n\n");
  }

  /** Keep the finished `item`, and return the event it is worth. */
  private take(index: number, item: OutputItem): ModelStreamEvent {
    this.openCalls.delete(index);
    if (item.type === "function_call") {
      this.wroteCall = true;
      const input = item.status === "incomplete" ? undefined : parseInput(item.arguments);
      if (!input) return { type: "tool_write_abandoned", tool: item.name };
      this.items[index] = item;
      return { type: "tool_use", call: { id: item.call_id, name: item.name, input } };
    }
    this.items[index] = item;
    if (item.type !== "message") return alive;
    if (item.content.some(({ type }) => type === "refusal")) this.refused = true;
    const text = textOf(item);
    if (isCommentary(item) || text === "") return alive;
    if (text.trim() !== "") this.wroteText = true;
    return { type: "text_delta", text };
  }

  private commentary(): readonly string[] {
    return this.items.flatMap((item) => (item && isCommentary(item) ? [textOf(item)] : [])).filter((text) => text);
  }

  /** Whether the commentary is all the turn has to say. */
  private isCommentaryTheAnswer(): boolean {
    return !this.wroteCall && !this.wroteText && !this.refused && this.commentary().length > 0;
  }

  /** The harness's reason for the end of `response`. Throws for an end that leaves no answer to act on. */
  private stopReason({ incomplete_details: incomplete, status }: OpenAI.Responses.Response): ModelStopReason {
    if (this.refused || incomplete?.reason === "content_filter") return "refusal";
    if (incomplete?.reason === "max_output_tokens") return "max_tokens";
    if (incomplete || status === "incomplete") {
      throw new ProviderError(ProviderErrorCode.Unreachable, { detail: `stopped with ${incomplete?.reason}` });
    }
    return this.wroteCall ? "tool_use" : "end_turn";
  }
}
