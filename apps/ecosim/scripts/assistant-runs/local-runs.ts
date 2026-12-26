import type { ModelStreamEvent, ModelTransport, ModelTurnRequest } from "@wendoo/assistant-harness";
import { ProviderError, ProviderErrorCode } from "@wendoo/assistant-harness";
import type { Surroundings } from "./live-runs";
import { carryOut, maxOutputTokens } from "./live-runs";
import type { ServedModel } from "./local-server";
import { localAccess } from "./local-server";
import type { CutOff } from "./metered-transport";
import type { LocalOptions } from "./options";
import { seconds, summaryPage } from "./pages";
import type { RunTransport } from "./run";
import { runRequest } from "./run";
import type { BrainShelf } from "./starting-brains";
import { TimedTransport } from "./timed-transport";

/** Tokens of context a model needs for the requests: the largest prompt seen on Claude was 45,000. */
const neededContext = 48_000;

/** A transport for one conversation that makes no further call once `stopped` says so. */
class StoppableTransport implements RunTransport {
  cutOff?: CutOff;

  constructor(
    private readonly inner: ModelTransport,
    private readonly stopped: () => boolean
  ) {}

  async *streamTurn(request: ModelTurnRequest, signal: AbortSignal): AsyncIterable<ModelStreamEvent> {
    if (this.stopped()) {
      this.cutOff = "stopped";
      // The one failure the harness never retries.
      throw new ProviderError(ProviderErrorCode.OutOfCredit, { detail: "not called: stopped" });
    }
    yield* this.inner.streamTurn(request, signal);
  }
}

function contextWords({ contextLength, model }: ServedModel): string {
  if (contextLength === undefined) {
    return `${model}: the server does not say what context length it is loaded with. The requests need ${neededContext.toLocaleString("en-US")}.`;
  }
  const length = `${model}: loaded with a context length of ${contextLength.toLocaleString("en-US")}`;
  if (contextLength >= neededContext) return length;
  return `${length}. THAT IS TOO SHORT: the requests need ${neededContext.toLocaleString("en-US")}. Load the model again with a longer one.`;
}

/** Make the runs on the server `options` names. They cost nothing, so no money is counted. */
export async function runLocal(options: LocalOptions, shelf: BrainShelf, around: Surroundings): Promise<void> {
  const { print } = around;
  if (!options.live) {
    print("Dry: the server was not asked anything. Add --live to run.");
    return;
  }
  const access = localAccess(options.server, around.serverToken);
  for (const served of await access.check(options.models)) print(contextWords(served));

  let stopped = false;
  around.onStop(() => {
    stopped = true;
  });
  print("Running:");
  const summary = await carryOut(options, around, {
    execute: (plan) => {
      const reasoning = new Map<string, string>();
      const timed = new TimedTransport(
        access.transport({
          model: plan.model,
          maxOutputTokens,
          ...(options.reasoning ? { onReasoning: (turnId, text) => reasoning.set(turnId, text) } : {}),
        })
      );
      const transport = new StoppableTransport(timed, () => stopped);
      return runRequest(plan, { shelf, transport, callMs: timed.callMs, reasoning, silenceMs: options.silenceMs });
    },
    summary: (records) => summaryPage(records),
    tookOf: ({ wallMs }) => seconds(wallMs),
  });
  print(`Results: ${summary}`);
}
