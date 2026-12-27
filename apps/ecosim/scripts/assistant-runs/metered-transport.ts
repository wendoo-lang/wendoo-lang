import { setTimeout as sleep } from "node:timers/promises";
import type { ModelStreamEvent, ModelTransport, ModelTurnRequest, ModelUsage } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { ReportingTransport } from "./model-access";
import type { ModelPricing } from "./prices";
import { promptTokensOf } from "./prices";
import type { Reservation, Spending } from "./spending";

/** Why a run was ended by the runner and not by the model. */
export type CutOff = "total-limit" | "run-limit" | "stopped";

/** What one conversation is metered with. */
export interface MeterOptions {
  readonly transport: ReportingTransport;
  readonly pricing: ModelPricing;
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
 * documents fewer than 300, for tool use. The others document no number; that a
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
export function mostAFirstCallCosts(pricing: ModelPricing, bytes: number, maxOutputTokens: number): number {
  return pricing.most(bytes + addedPromptTokens, maxOutputTokens);
}

/**
 * A transport for one conversation that makes no call it has not set money
 * aside for. A call counts at what the vendor reports it cost, or else at the
 * price of the tokens it used. One that ends with neither known counts at the
 * most it could have cost, unless the API turned it away before the model
 * started.
 */
export class MeteredTransport implements ModelTransport {
  /** Set once a call was not made because of a limit, or because the runner was stopped. */
  cutOff?: CutOff;
  /** Dollars counted so far. */
  spent = 0;
  /** The part of {@link MeteredTransport.spent} that stands for calls whose cost is not known. */
  estimated = 0;

  /** The last completed call: the size of its request, and the tokens the next one repeats of it. */
  private last?: { readonly bytes: number; readonly tokens: number };

  constructor(private readonly options: MeterOptions) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    const { maxOutputTokens, pricing, transport } = this.options;
    const bytes = promptBytes(request);
    const mostPromptTokens = this.mostPromptTokens(bytes);
    const most = pricing.most(mostPromptTokens, maxOutputTokens);
    const reservation = yield* this.setAside(most, signal);

    let settled = false;
    const settle = (cost: number, estimated: number): void => {
      if (settled) return;
      settled = true;
      reservation.settle(cost);
      this.spent += cost;
      this.estimated += estimated;
    };
    const settleBy = (usage?: ModelUsage): void => {
      const cost = transport.report?.cost ?? (usage && pricing.cost?.(usage));
      if (cost === undefined) settle(most, most);
      else settle(cost, 0);
    };
    const settleUnfinished = (): void => settleBy();

    let began = false;
    // At once, since a transport may take its time to notice the abort.
    signal.addEventListener("abort", settleUnfinished, { once: true });
    try {
      for await (const event of transport.streamTurn(request, signal)) {
        began = true;
        if (event.type === "turn_end") {
          settleBy(event.usage);
          const promptTokens = promptTokensOf(event.usage);
          // An answer without a count reads as one of no tokens.
          const tokens =
            promptTokens > 0 ? promptTokens + event.usage.outputTokens : mostPromptTokens + maxOutputTokens;
          this.last = { bytes, tokens };
        }
        yield event;
      }
    } catch (cause) {
      if (!began && cause instanceof ProviderError && turnedAway.includes(cause.code)) settle(0, 0);
      throw cause;
    } finally {
      signal.removeEventListener("abort", settleUnfinished);
      settleUnfinished();
    }
  }

  /**
   * The most tokens a prompt `bytes` long can have. A later request repeats the
   * one before it, whose tokens the API counted, and adds what the model wrote,
   * reasoning included, and the bytes that are new.
   */
  private mostPromptTokens(bytes: number): number {
    const { bytes: repeated, tokens } = this.last ?? { bytes: 0, tokens: 0 };
    return tokens + Math.max(0, bytes - repeated) + addedPromptTokens;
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
