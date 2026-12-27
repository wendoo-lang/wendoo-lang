import type { ModelStreamEvent, ModelTurnRequest } from "@wendoo/assistant-harness";
import type { CallReport, ReportingTransport } from "./model-access";

/** What is known of one completed call beside its answer. */
export interface CallFacts extends CallReport {
  /** Milliseconds from its start to its end. */
  readonly ms: number;
  /** Tool calls in its answer, one that was cut off included. */
  readonly toolCalls: number;
}

/** A completed call as it was seen, with the id of the request that made it. */
export interface TimedCall extends CallFacts {
  readonly turnId: string;
}

/** A transport for one conversation that keeps the facts of each completed call. */
export class TimedTransport implements ReportingTransport {
  /** The completed calls, in order. */
  readonly calls: TimedCall[] = [];
  /** What was said of each call that a company took on and that did not complete, in order. */
  readonly brokenOff: CallReport[] = [];

  constructor(private readonly inner: ReportingTransport) {}

  get report(): CallReport | undefined {
    return this.inner.report;
  }

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    const startedAt = performance.now();
    let toolCalls = 0;
    let isOver = false;
    const breakOff = (): void => {
      if (isOver) return;
      isOver = true;
      if (this.report?.company !== undefined) this.brokenOff.push(this.report);
    };
    // At once, since the run may be recorded before the inner transport notices the abort.
    signal.addEventListener("abort", breakOff, { once: true });
    try {
      for await (const event of this.inner.streamTurn(request, signal)) {
        if (event.type === "tool_use" || event.type === "tool_write_abandoned") toolCalls++;
        if (event.type === "turn_end") {
          isOver = true;
          const ms = Math.round(performance.now() - startedAt);
          this.calls.push({ turnId: request.turnId, ms, toolCalls, ...this.report });
        }
        yield event;
      }
    } finally {
      signal.removeEventListener("abort", breakOff);
      breakOff();
    }
  }
}
