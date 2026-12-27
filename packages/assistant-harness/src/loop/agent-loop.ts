import type { ToolCallOutcome } from "@wendoo/assistant-bridge";
import { ToolCallErrorCode } from "@wendoo/assistant-bridge";
import type { TurnActivity, TurnEnding, TurnEvent } from "../conversation/turn-events.js";
import type { Timer } from "../timer.js";
import { wait } from "../timer.js";
import { activityOf, isOffered } from "../tools/offered-tools.js";
import type { ToolClient } from "../tools/tool-client.js";
import type {
  ConversationMessage,
  ModelStopReason,
  ModelTransport,
  ModelTurnRequest,
  ModelUsage,
  TextBlock,
  ToolCall,
  ToolResultBlock,
  ToolUseBlock,
} from "../transport/model-transport.js";
import { ProviderError, ProviderErrorCode } from "../transport/provider-error.js";
import { watchedStream } from "../transport/watched-stream.js";
import type { ServedCall } from "./failure-runs.js";
import { FailureRuns } from "./failure-runs.js";
import { landedCommands, offeredLibraries } from "./landed-commands.js";
import { budgetNotice, churnNotice, cutShortNotice, overflowNotice, tooManyCallsNotice } from "./notices.js";

/** The conversation as the loop reads it and adds to it. */
export interface LoopConversation {
  /** The request for the next model call, under an id no other call has had. */
  nextRequest(): ModelTurnRequest;
  /** Add one message at the end. */
  append(message: ConversationMessage): void;
  /** Note what one completed model call used. */
  noteCall(stopReason: ModelStopReason, usage: ModelUsage): void;
  /** Leave the oldest turns out of later requests. Returns `false` when only the running turn is left. */
  dropOldestTurns(): boolean;
}

/** What bounds a turn. */
export interface TurnLimits {
  /** Model calls one turn may make, those that failed aside. */
  readonly maxModelCalls: number;
  /** Tool calls one answer may hold. An answer that begins another is stopped, and none of its calls run. */
  readonly maxToolCalls: number;
  /** Milliseconds a model call may go without an event before it is abandoned. */
  readonly silenceMs: number;
  /** Milliseconds to hold before calling a busy provider again, when the provider names no time. */
  readonly retryMs: number;
  /** The longest hold a provider may ask for; asked for more, the turn ends at once. */
  readonly maxRetryMs: number;
}

/** Inputs of one loop run. */
export interface AgentLoopOptions {
  readonly transport: ModelTransport;
  readonly tools: ToolClient;
  readonly conversation: LoopConversation;
  readonly limits: TurnLimits;
  readonly timer: Timer;
  readonly signal: AbortSignal;
  /** Whether the person has changed the brain since the turn began. */
  readonly personTookOver: () => boolean;
  /** Called for every event the run reports, in order. */
  readonly emit: (event: Exclude<TurnEvent, { kind: "started" | "ended" }>) => void;
}

/** How a loop run ended, and for diagnosis what the provider or the tool client said of a failure, or what was given up on. */
export interface LoopOutcome {
  readonly ending: TurnEnding;
  readonly detail?: string;
}

/** Share of the model calls a turn may use before it is told how many are left. */
const budgetNoticeAfter = 0.8;

/** Failures of one identical call that earn a notice; one more ends the turn. */
const churnNoticeAfter = 3;

/** Results a call gets when it did not run, by why it did not. */
type NotRunReason = "stopped" | "person-took-over" | "tool-failed" | "gave-up";

/** What one completed model call produced. */
interface CompletedCall {
  readonly turnId: string;
  readonly content: readonly (TextBlock | ToolUseBlock)[];
  /** The tool a call was cut off in the middle of writing. */
  readonly abandoned?: string;
  readonly stopReason: ModelStopReason;
  readonly usage: ModelUsage;
}

/** An answer stopped for holding too many tool calls. Nothing of it is kept. */
const tooManyCalls = "too-many-calls";

const stopped: LoopOutcome = { ending: { kind: "stopped" } };
const gaveUp: LoopOutcome = { ending: { kind: "gave-up" } };

/** The words of whatever was thrown. */
function detailOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** `cause` as the provider failure it is; anything a transport throws beside one reads as `unreachable`. */
function toProviderError(cause: unknown): ProviderError {
  if (cause instanceof ProviderError) return cause;
  return new ProviderError(ProviderErrorCode.Unreachable, { detail: detailOf(cause) });
}

/** Add `text` to `content`, joining the text block at its end when there is one. */
function appendText(content: (TextBlock | ToolUseBlock)[], text: string): void {
  const last = content[content.length - 1];
  if (last?.type === "text") content[content.length - 1] = { type: "text", text: last.text + text };
  else content.push({ type: "text", text });
}

/** The result block a served call is answered with. */
function resultBlock({ call, outcome }: ServedCall): ToolResultBlock {
  return {
    type: "tool_result",
    toolUseId: call.id,
    content: JSON.stringify(outcome.payload),
    ...(outcome.isError ? { isError: true } : {}),
  };
}

/** The result block of a call that did not run. Providers refuse a history that leaves a call unanswered. */
function notRunBlock(call: ToolCall, reason: NotRunReason): ToolResultBlock {
  return resultBlock({ call, outcome: { payload: { error: "not_run", reason }, isError: true } });
}

/** One turn's loop, holding what its recoveries and limits count. */
class AgentLoop {
  private activity: TurnActivity = "thinking";
  private readonly failures = new FailureRuns();
  private completed = 0;
  private recoveredOverflow = false;
  private recoveredCutShort = false;
  private budgetNoticed = false;

  constructor(private readonly options: AgentLoopOptions) {}

  async run(): Promise<LoopOutcome> {
    const { conversation, limits, signal } = this.options;
    while (this.completed < limits.maxModelCalls) {
      this.setActivity("thinking");
      const answered = await this.callModel();
      if (answered !== tooManyCalls && "ending" in answered) return answered;
      this.completed++;
      if (answered === tooManyCalls) {
        if (this.recoveredCutShort) {
          return { ...gaveUp, detail: `an answer held more than ${limits.maxToolCalls} tool calls` };
        }
        this.recoveredCutShort = true;
        this.tell([tooManyCallsNotice(limits.maxToolCalls), ...this.dueBudgetNotice()]);
        continue;
      }
      conversation.noteCall(answered.stopReason, answered.usage);
      if (answered.content.length > 0) {
        conversation.append({ role: "assistant", turnId: answered.turnId, content: answered.content });
      }
      if (answered.stopReason === "refusal") {
        return { ending: { kind: "failed", error: ProviderErrorCode.Refused } };
      }
      const ending = await this.answer(answered);
      if (ending) return ending;
      if (signal.aborted) return stopped;
    }
    return gaveUp;
  }

  private setActivity(activity: TurnActivity): void {
    if (activity === this.activity) return;
    this.activity = activity;
    this.options.emit({ kind: "activity", activity });
  }

  /**
   * One completed model call, or the ending of a turn that gets none. A busy
   * provider is called once more after a hold, and a full context once more
   * without the oldest turns.
   */
  private async callModel(): Promise<CompletedCall | typeof tooManyCalls | LoopOutcome> {
    const { conversation, limits, signal, timer } = this.options;
    let held = false;
    let dropped = false;
    for (;;) {
      if (signal.aborted) return stopped;
      try {
        const answered = await this.stream(conversation.nextRequest());
        return signal.aborted ? stopped : answered;
      } catch (cause) {
        if (signal.aborted) return stopped;
        const failure = toProviderError(cause);
        const busy = failure.code === ProviderErrorCode.RateLimited || failure.code === ProviderErrorCode.Overloaded;
        const holdMs = failure.retryAfterMs ?? limits.retryMs;
        if (busy && !held && holdMs <= limits.maxRetryMs) {
          held = true;
          this.setActivity("waiting-to-retry");
          await wait(holdMs, timer, signal);
        } else if (failure.code === ProviderErrorCode.ContextFull && !dropped && conversation.dropOldestTurns()) {
          dropped = true;
        } else {
          return { ending: { kind: "failed", error: failure.code }, detail: failure.message };
        }
        if (!signal.aborted) this.setActivity("thinking");
      }
    }
  }

  /**
   * Read one model call to its end, or until it holds too many tool calls. Throws
   * what the transport throws, and for a stream that never ended its turn.
   */
  private async stream(request: ModelTurnRequest): Promise<CompletedCall | typeof tooManyCalls> {
    const { limits, signal, timer, transport } = this.options;
    const content: (TextBlock | ToolUseBlock)[] = [];
    const begun = new Set<number>();
    let abandoned: string | undefined;
    let end: { readonly stopReason: ModelStopReason; readonly usage: ModelUsage } | undefined;
    for await (const event of watchedStream(transport, request, { signal, timer, silenceMs: limits.silenceMs })) {
      switch (event.type) {
        case "text_delta":
          appendText(content, event.text);
          break;
        case "thinking":
          break;
        case "tool_write":
          begun.add(event.call);
          if (begun.size > limits.maxToolCalls) return tooManyCalls;
          this.setActivity(activityOf(event.tool));
          break;
        case "tool_write_abandoned":
          abandoned = event.tool;
          break;
        case "tool_use":
          content.push({ type: "tool_use", ...event.call });
          break;
        case "turn_end":
          end = { stopReason: event.stopReason, usage: event.usage };
          break;
        default:
          event satisfies never;
      }
    }
    if (!end) throw new ProviderError(ProviderErrorCode.Unreachable, { detail: "the answer broke off" });
    return {
      turnId: request.turnId,
      // Providers refuse a history holding a blank text block.
      content: content.filter((block) => block.type !== "text" || block.text.trim().length > 0),
      ...(abandoned === undefined ? {} : { abandoned }),
      ...end,
    };
  }

  /** Act on one completed call: end the turn on it, or append what the next call has to read. */
  private async answer(answered: CompletedCall): Promise<LoopOutcome | undefined> {
    const calls = answered.content.filter((block) => block.type === "tool_use");
    const notices: string[] = [];

    if (answered.abandoned !== undefined) {
      if (this.recoveredOverflow) return this.giveUpOn(calls);
      this.recoveredOverflow = true;
      notices.push(overflowNotice(answered.abandoned));
    } else if (calls.length === 0) {
      const text = answered.content.map((block) => (block.type === "text" ? block.text : "")).join("");
      if (text && answered.stopReason !== "max_tokens") return { ending: { kind: "finished", message: text.trim() } };
      if (this.recoveredCutShort) return gaveUp;
      this.recoveredCutShort = true;
      notices.push(cutShortNotice());
    }

    const { results, served, outcome } = await this.serve(calls);
    let churned = false;
    for (const run of this.failures.add(served)) {
      if (run.repeats === churnNoticeAfter) notices.push(churnNotice(run.tool, run.repeats));
      else if (run.repeats > churnNoticeAfter) churned = true;
    }
    const ending = outcome ?? (churned ? gaveUp : undefined);
    if (!ending) notices.push(...this.dueBudgetNotice());
    this.tell(notices, results);
    return ending;
  }

  /** Append `results` and the notices beside them for the next call to read. */
  private tell(notices: readonly string[], results: readonly ToolResultBlock[] = []): void {
    this.options.conversation.append({
      role: "user",
      content: [...results, ...notices.map((text): TextBlock => ({ type: "text", text }))],
    });
  }

  /** End the turn with none of `calls` run. */
  private giveUpOn(calls: readonly ToolUseBlock[]): LoopOutcome {
    if (calls.length > 0) {
      this.options.conversation.append({ role: "user", content: calls.map((call) => notRunBlock(call, "gave-up")) });
    }
    return gaveUp;
  }

  /** The budget notice, on the one call that reaches its share with calls still left. */
  private dueBudgetNotice(): readonly string[] {
    const { maxModelCalls } = this.options.limits;
    const callsLeft = maxModelCalls - this.completed;
    if (this.budgetNoticed || callsLeft === 0 || this.completed < maxModelCalls * budgetNoticeAfter) return [];
    this.budgetNoticed = true;
    return [budgetNotice(callsLeft, maxModelCalls)];
  }

  /**
   * Run `calls` in order. A stop, a change the person made, or a client that
   * fails ends the turn there: that call and the ones after it do not run, and
   * every call is still answered.
   */
  private async serve(calls: readonly ToolUseBlock[]): Promise<{
    readonly results: readonly ToolResultBlock[];
    readonly served: readonly ServedCall[];
    readonly outcome?: LoopOutcome;
  }> {
    const { emit, personTookOver, signal } = this.options;
    const results: ToolResultBlock[] = [];
    const served: ServedCall[] = [];
    let ended: { readonly reason: NotRunReason; readonly outcome: LoopOutcome } | undefined;
    for (const { id, name, input } of calls) {
      const call: ToolCall = { id, name, input };
      if (!ended && signal.aborted) ended = { reason: "stopped", outcome: stopped };
      if (!ended && personTookOver()) {
        ended = { reason: "person-took-over", outcome: { ending: { kind: "person-took-over" } } };
      }
      if (ended) {
        results.push(notRunBlock(call, ended.reason));
        continue;
      }
      this.setActivity(activityOf(name));
      let outcome: ToolCallOutcome;
      try {
        outcome = await this.callTool(call);
      } catch (cause) {
        ended = signal.aborted
          ? { reason: "stopped", outcome: stopped }
          : {
              reason: "tool-failed",
              outcome: { ending: { kind: "failed", error: "tool-failed" }, detail: detailOf(cause) },
            };
        results.push(notRunBlock(call, ended.reason));
        continue;
      }
      served.push({ call, outcome });
      results.push(resultBlock({ call, outcome }));
      const edits = landedCommands(call, outcome);
      if (edits.length > 0) emit({ kind: "landed", edits });
      const coordinates = offeredLibraries(call, outcome);
      if (coordinates.length > 0) emit({ kind: "offered", coordinates });
    }
    return { results, served, ...(ended ? { outcome: ended.outcome } : {}) };
  }

  /** Serve one call, refusing a tool the model was not offered. */
  private callTool(call: ToolCall): Promise<ToolCallOutcome> {
    if (isOffered(call.name)) return this.options.tools.call(call, this.options.signal);
    return Promise.resolve({ payload: { error: ToolCallErrorCode.UnknownTool, detail: call.name }, isError: true });
  }
}

/**
 * Run one turn: call the model, run the tools it asks for against the brain,
 * hand the results back, and repeat until a call asks for none. Never rejects
 * for a failure of the transport or the tool client; the outcome names it.
 *
 * One tool call cut off mid-write and one call that came to nothing are each
 * answered with a notice and carried on from; a second of the same kind ends the
 * turn as `gave-up`. A call comes to nothing when it ends with nothing to act
 * on, or is stopped for holding too many tool calls.
 */
export function runAgentLoop(options: AgentLoopOptions): Promise<LoopOutcome> {
  return new AgentLoop(options).run();
}
