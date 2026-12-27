import { setTimeout as sleep } from "node:timers/promises";
import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import { costOf, mostACallCosts, promptTokensOf } from "./prices";
import type { Reservation, Spending } from "./spending";

/** Why a run was ended by the runner and not by the model. */
export type CutOff = "total-limit" | "run-limit" | "stopped";

/** What one conversation is metered with. */
export interface MeterOptions {
  readonly transport: ModelTransport;
  readonly model: string;
  /** The output ceiling `transport` sends, which bounds what a call can cost. */
  readonly maxOutputTokens: number;
  readonly spending: Spending;
  /** Dollars the conversation may cost. */
  readonly runLimit: number;
  /** Names the run in the spending file. */
  readonly run: string;
}

/**
 * Tokens an API adds to a prompt of its own, which no request shows. Anthropic
 * documents fewer than 300, for tool use. OpenAI documents no number; that a
 * token is counted for every byte of the request leaves far more room than this.
 */
const addedPromptTokens = 1_000;

/** The size of everything in `request` that becomes its prompt. */
export function promptBytes({ messages, system, tools }: ModelTurnRequest): number {
  return Buffer.byteLength(JSON.stringify([system, tools, messages]));
}

/** Milliseconds between signs of life while a call waits for money, well inside the harness's silence limit. */
const waitingSignMs = 20_000;

/** Failures by which the API turns a call away before the model starts, so it is not billed. */
const turnedAway: readonly ProviderErrorCode[] = [
  ProviderErrorCode.CredentialRejected,
  ProviderErrorCode.ModelUnavailable,
  ProviderErrorCode.OutOfCredit,
  ProviderErrorCode.RateLimited,
  ProviderErrorCode.Overloaded,
  ProviderErrorCode.ContextFull,
];

/** The most the first call of a conversation can cost, whose prompt is `bytes` long: a token stands for at least one byte. */
export function mostAFirstCallCosts(model: string, bytes: number, maxOutputTokens: number): number {
  return mostACallCosts(model, bytes + addedPromptTokens, maxOutputTokens);
}

/**
 * A transport for one conversation that makes no call it has not set money
 * aside for. A call that reports its tokens counts at their price. One that
 * fails, is aborted or breaks off counts at the most it could have cost, unless
 * the API turned it away before the model started.
 */
export class MeteredTransport implements ModelTransport {
  /** Set once a call was not made because of a limit, or because the runner was stopped. */
  cutOff?: CutOff;
  /** Dollars counted so far. */
  spent = 0;
  /** The part of {@link MeteredTransport.spent} that stands for calls that reported no tokens. */
  estimated = 0;

  /** The last completed call: the size of its request, and the tokens the next one repeats of it. */
  private last?: { readonly bytes: number; readonly tokens: number };

  constructor(private readonly options: MeterOptions) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    const { model, transport } = this.options;
    const bytes = promptBytes(request);
    const most = this.mostNextCallCosts(bytes);
    const reservation = yield* this.setAside(most, signal);

    let settled = false;
    const settle = (cost: number, estimated: number): void => {
      if (settled) return;
      settled = true;
      reservation.settle(cost);
      this.spent += cost;
      this.estimated += estimated;
    };
    const settleInFull = (): void => settle(most, most);

    let began = false;
    // At once, since a transport may take its time to notice the abort.
    signal.addEventListener("abort", settleInFull, { once: true });
    try {
      for await (const event of transport.streamTurn(request, signal)) {
        began = true;
        if (event.type === "turn_end") {
          settle(costOf(model, event.usage), 0);
          this.last = { bytes, tokens: promptTokensOf(event.usage) + event.usage.outputTokens };
        }
        yield event;
      }
    } catch (cause) {
      if (!began && cause instanceof ProviderError && turnedAway.includes(cause.code)) settle(0, 0);
      throw cause;
    } finally {
      signal.removeEventListener("abort", settleInFull);
      settleInFull();
    }
  }

  /**
   * The most a call whose prompt is `bytes` long can cost. A later request
   * repeats the one before it, whose tokens the API counted, and adds what the
   * model wrote, reasoning included, and the bytes that are new.
   */
  private mostNextCallCosts(bytes: number): number {
    const { maxOutputTokens, model } = this.options;
    if (!this.last) return mostAFirstCallCosts(model, bytes, maxOutputTokens);
    const promptTokens = this.last.tokens + Math.max(0, bytes - this.last.bytes) + addedPromptTokens;
    return mostACallCosts(model, promptTokens, maxOutputTokens);
  }

  /** Set `most` aside, waiting for other runs' calls to settle while it could still fit. */
  private async *setAside(most: number, signal: AbortSignal): AsyncGenerator<ModelStreamEvent, Reservation> {
    const { run, runLimit, spending } = this.options;
    if (this.spent + most > runLimit) this.cut("run-limit");
    for (;;) {
      signal.throwIfAborted();
      if (!spending.couldFit(most)) this.cut(spending.closed ? "stopped" : "total-limit");
      const reservation = spending.reserve(most, run);
      if (reservation) return reservation;
      const waited = new AbortController();
      const sign = sleep(waitingSignMs, undefined, { signal: waited.signal }).catch(() => {});
      await Promise.race([spending.changed(), sign]);
      waited.abort();
      yield { type: "thinking" };
    }
  }

  /** End the turn. The harness ends one at once, without a retry, for a provider out of credit. */
  private cut(cutOff: CutOff): never {
    this.cutOff = cutOff;
    throw new ProviderError(ProviderErrorCode.OutOfCredit, { detail: `not called: ${cutOff}` });
  }
}
