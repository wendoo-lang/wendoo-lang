import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";

/** A transport for one conversation that keeps how long each completed call took. */
export class TimedTransport implements ModelTransport {
  /** Milliseconds from the start of each completed call to its end, in order. */
  readonly callMs: number[] = [];

  constructor(private readonly inner: ModelTransport) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    const startedAt = performance.now();
    for await (const event of this.inner.streamTurn(request, signal)) {
      if (event.type === "turn_end") this.callMs.push(Math.round(performance.now() - startedAt));
      yield event;
    }
  }
}
