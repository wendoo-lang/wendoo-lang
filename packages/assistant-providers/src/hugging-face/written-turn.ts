import type { ModelStopReason, ModelStreamEvent, ModelUsage } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { parseInput } from "../common/tool-input.js";
import { reportedError } from "./failures.js";
import type { ReasoningDetail, RouterAssistantMessage } from "./request.js";
import { assistantMessage } from "./request.js";

/** One chunk of the router's stream, as far as it is read. Any part of it may be missing. */
export interface RouterChunk {
  readonly choices?: readonly RouterChoice[];
  readonly usage?: RouterUsage | null;
}

interface RouterChoice {
  readonly finish_reason?: string | null;
  readonly error?: object;
  readonly delta?: {
    readonly content?: string | null;
    readonly reasoning?: string | null;
    readonly reasoning_details?: readonly ReasoningDetail[] | null;
    readonly tool_calls?: readonly CallPiece[] | null;
  };
}

/** A tool call or a piece of one. The pieces of a call share its `index`. */
interface CallPiece {
  readonly index: number;
  readonly id?: string | null;
  readonly function?: { readonly name?: string | null; readonly arguments?: string | null };
}

interface RouterUsage {
  readonly prompt_tokens: number;
  readonly prompt_tokens_details?: {
    readonly cached_tokens?: number | null;
    readonly cache_write_tokens?: number | null;
  } | null;
  readonly completion_tokens: number;
}

/** A tool call as far as it is written. */
interface OpenCall {
  id: string;
  name: string;
  /** The input so far, as JSON text. */
  json: string;
}

const alive: ModelStreamEvent = { type: "thinking" };

const stopReasons: ReadonlyMap<string, ModelStopReason> = new Map([
  ["stop", "end_turn"],
  ["tool_calls", "tool_use"],
  ["length", "max_tokens"],
  ["content_filter", "refusal"],
]);

/** The counts of `usage`, whose prompt total includes what the cache was read and written for. */
function toUsage(usage: RouterUsage | undefined): ModelUsage {
  const read = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  const written = usage?.prompt_tokens_details?.cache_write_tokens ?? 0;
  return {
    inputTokens: (usage?.prompt_tokens ?? 0) - read - written,
    cacheReadInputTokens: read,
    cacheWriteInputTokens: written,
    outputTokens: usage?.completion_tokens ?? 0,
  };
}

/** The fields of `detail` that hold something. */
function present(detail: ReasoningDetail): Partial<ReasoningDetail> {
  return Object.fromEntries(Object.entries(detail).filter(([, value]) => value !== null && value !== undefined));
}

/** One model turn, put together from the router's chunks and reported as the harness's events. */
export class WrittenTurn {
  private text = "";
  private reasoningText = "";
  private readonly details: ReasoningDetail[] = [];
  /** Every call of the turn, by its index. */
  private readonly calls = new Map<number, OpenCall>();
  /** The calls that have a whole input, once the turn has ended. */
  private whole: readonly OpenCall[] = [];
  private finish?: string;
  private usage?: RouterUsage;

  /** Take in one chunk. Every chunk reports at least one event. Throws for one that says the answer failed. */
  *read({ choices, usage }: RouterChunk): Iterable<ModelStreamEvent> {
    if (usage) this.usage = usage;
    const choice = choices?.[0];
    if (choice?.error || choice?.finish_reason === "error") throw reportedError(choice.error);
    if (choice?.finish_reason) this.finish = choice.finish_reason;
    const { content, reasoning, reasoning_details: details, tool_calls: pieces } = choice?.delta ?? {};
    this.reasoningText += reasoning ?? "";
    for (const detail of details ?? []) this.addDetail(detail);
    if (content) {
      this.text += content;
      yield { type: "text_delta", text: content };
    }
    for (const piece of pieces ?? []) {
      yield { type: "tool_write", tool: this.addPiece(piece).name, call: piece.index };
    }
    if (!content && !pieces?.length) yield alive;
  }

  /**
   * The events that end the turn, its calls first: only now is it certain that a
   * call is whole. Throws when the stream broke off, or stopped with nothing to
   * act on.
   */
  end(): readonly ModelStreamEvent[] {
    if (!this.finish) throw new ProviderError(ProviderErrorCode.Unreachable, { detail: "the stream broke off" });
    const stopReason = stopReasons.get(this.finish);
    if (!stopReason) throw new ProviderError(ProviderErrorCode.Unreachable, { detail: `stopped with ${this.finish}` });
    const events: ModelStreamEvent[] = [];
    const whole: OpenCall[] = [];
    for (const [, { id, json, name }] of [...this.calls].sort(([a], [b]) => a - b)) {
      // A tool that takes nothing may be called with no input at all, which a call cut off early looks like.
      const written = json.trim() === "" && stopReason !== "max_tokens" ? "{}" : json;
      const input = parseInput(written);
      if (input) {
        whole.push({ id, name, json: written });
        events.push({ type: "tool_use", call: { id, name, input } });
      } else {
        events.push({ type: "tool_write_abandoned", tool: name });
      }
    }
    this.whole = whole;
    const isCalling = stopReason === "end_turn" && this.calls.size > 0;
    events.push({ type: "turn_end", stopReason: isCalling ? "tool_use" : stopReason, usage: toUsage(this.usage) });
    return events;
  }

  /** The turn as later requests send it, without a call that was cut off, which gets no result. Call {@link end} first. */
  message(): RouterAssistantMessage {
    return {
      ...assistantMessage(this.text, this.whole),
      ...(this.details.length > 0 ? { reasoning_details: this.details } : {}),
    };
  }

  /** The turn's reasoning, and after it what the model said beside its calls. */
  reasoning(): string {
    const said = this.calls.size > 0 ? this.text : "";
    return [this.reasoningText, said].filter((text) => text.trim() !== "").join("\n\n");
  }

  /** Keep `detail`, joined to the one before it where both are pieces of one text. */
  private addDetail(detail: ReasoningDetail): void {
    const last = this.details.at(-1);
    if (last?.type === "reasoning.text" && detail.type === last.type && detail.index === last.index) {
      const text = (last.text ?? "") + (detail.text ?? "");
      this.details[this.details.length - 1] = { ...last, ...present(detail), type: last.type, text };
    } else {
      this.details.push(detail);
    }
  }

  private addPiece({ function: written, id, index }: CallPiece): OpenCall {
    const call = this.calls.get(index) ?? { id: "", name: "", json: "" };
    this.calls.set(index, call);
    if (id) call.id = id;
    if (written?.name) call.name = written.name;
    call.json += written?.arguments ?? "";
    return call;
  }
}
