import type { Timer } from "../timer.js";
import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "./model-transport.js";
import { ProviderError, ProviderErrorCode } from "./provider-error.js";

/** What bounds one watched model call. */
export interface StreamWatch {
  /** Stops the call. */
  readonly signal: AbortSignal;
  /** Milliseconds without an event after which the call is abandoned. */
  readonly silenceMs: number;
  readonly timer: Timer;
}

/**
 * The events of one model call, given up on as soon as the caller aborts or the
 * call goes silent, whether or not the transport reacts to its signal. Throws
 * the signal's reason for an abort, and an `unreachable` {@link ProviderError}
 * for a silence. A reader that leaves before the end stops the call.
 */
export async function* watchedStream(
  transport: ModelTransport,
  request: ModelTurnRequest,
  watch: StreamWatch
): AsyncIterable<ModelStreamEvent> {
  const controller = new AbortController();
  const givenUp = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
  });
  // The race below reads the rejection; this keeps one that nothing races from being reported as unhandled.
  givenUp.catch(() => {});

  const stop = (): void => controller.abort(watch.signal.reason);
  const silent = (): void =>
    controller.abort(new ProviderError(ProviderErrorCode.Unreachable, { detail: `silent for ${watch.silenceMs} ms` }));
  if (watch.signal.aborted) stop();
  else watch.signal.addEventListener("abort", stop, { once: true });

  const events = transport.streamTurn(request, controller.signal)[Symbol.asyncIterator]();
  try {
    for (;;) {
      const deadline = watch.timer(watch.silenceMs, silent);
      let next: IteratorResult<ModelStreamEvent>;
      try {
        next = await Promise.race([givenUp, events.next()]);
      } finally {
        deadline.cancel();
      }
      if (next.done) return;
      yield next.value;
    }
  } finally {
    watch.signal.removeEventListener("abort", stop);
    controller.abort();
    // Not awaited: a transport stuck on its request would hold the turn open.
    events.return?.().catch(() => {});
  }
}
