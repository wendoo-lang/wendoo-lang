import { parseArgs } from "node:util";
import type { ModelEffort } from "@wendoo/assistant-harness";
import { anthropicModelId } from "@wendoo/assistant-providers/anthropic";
import { pricedModels } from "./prices";
import type { RequestSet, TrialRequest } from "./requests";
import { allRequests, requestKinds, requestSets } from "./requests";
import type { RunPlan } from "./run";

const setNames = Object.keys(requestSets) as RequestSet[];

const efforts: readonly ModelEffort[] = ["low", "medium", "high", "xhigh", "max"];

export const usage = `Sends the requests written in scripts/assistant-runs through the assistant.
Without --live it only checks them and estimates the cost.

  --set a,b         the requests of these sets: ${setNames.join(", ")}; default first
  --requests a,b    these requests, of any set, held-back ones included; default all of the set but the held-back
  --kinds a,b       only requests of these kinds: ${requestKinds.join(", ")}
  --held-back       also the requests held back from tuning
  --models a,b      default ${anthropicModelId}; also ${pricedModels.filter((model) => model !== anthropicModelId).join(", ")}
  --efforts a,b     default medium; also low, high, xhigh, max
  --repeats n       runs of each request, model and effort; default 1
  --parallel n      runs at the same time; default 4
  --run-limit n     dollars one run may cost; default 1
  --reasoning       record summaries of the model's reasoning
  --live            call the models, which costs money; needs --limit
  --limit n         dollars all live invocations together may cost, earlier ones included`;

/** What one invocation is asked to do. */
export interface RunnerOptions {
  readonly requests: readonly TrialRequest[];
  readonly plans: readonly RunPlan[];
  readonly models: readonly string[];
  readonly parallel: number;
  readonly runLimit: number;
  readonly reasoning: boolean;
  /** Dollars over all invocations; present for a live invocation alone. */
  readonly liveLimit?: number;
}

/** The entries of a comma-separated `value`, each of which must be one of `allowed`. */
function listOf<T extends string>(option: string, value: string, allowed: readonly T[]): T[] {
  const entries = [...new Set(value.split(",").map((entry) => entry.trim()))];
  const unknown = entries.filter((entry) => !(allowed as readonly string[]).includes(entry));
  if (unknown.length > 0) throw new Error(`--${option}: unknown ${unknown.join(", ")}. Known: ${allowed.join(", ")}`);
  return entries as T[];
}

function numberOf(option: string, value: string, whole = false): number {
  const number = Number(value);
  if (value.trim() !== "" && number > 0 && Number.isFinite(number) && (!whole || Number.isInteger(number)))
    return number;
  throw new Error(`--${option} needs a ${whole ? "whole " : ""}number above 0`);
}

/** Read the command line. Throws, in words for the person, for anything it does not understand. */
export function readOptions(argv: readonly string[]): RunnerOptions {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      set: { type: "string", default: "first" },
      requests: { type: "string" },
      kinds: { type: "string", default: requestKinds.join(",") },
      "held-back": { type: "boolean", default: false },
      models: { type: "string", default: anthropicModelId },
      efforts: { type: "string", default: "medium" },
      repeats: { type: "string", default: "1" },
      parallel: { type: "string", default: "4" },
      "run-limit": { type: "string", default: "1" },
      reasoning: { type: "boolean", default: false },
      live: { type: "boolean", default: false },
      limit: { type: "string" },
    },
  });

  const names =
    values.requests &&
    listOf(
      "requests",
      values.requests,
      allRequests.map(({ name }) => name)
    );
  const kinds = listOf("kinds", values.kinds, requestKinds);
  const ofSets = listOf("set", values.set, setNames).flatMap((set) => requestSets[set]);
  const wanted = names
    ? allRequests.filter(({ name }) => names.includes(name))
    : ofSets.filter(({ heldBack }) => !heldBack || values["held-back"]);
  const chosen = wanted.filter(({ kind }) => kinds.includes(kind));
  if (chosen.length === 0) throw new Error("no request matches");

  const models = listOf("models", values.models, pricedModels);
  const repeats = numberOf("repeats", values.repeats, true);
  const plans = models.flatMap((model) =>
    listOf("efforts", values.efforts, efforts).flatMap((effort) =>
      chosen.flatMap((request) =>
        Array.from({ length: repeats }, (_, index): RunPlan => ({ request, model, effort, repeat: index + 1 }))
      )
    )
  );

  if (values.live && values.limit === undefined)
    throw new Error("--live needs --limit, the dollars it may spend in all");
  const limit = values.limit === undefined ? undefined : numberOf("limit", values.limit);
  return {
    requests: chosen,
    plans,
    models,
    parallel: numberOf("parallel", values.parallel, true),
    runLimit: numberOf("run-limit", values["run-limit"]),
    reasoning: values.reasoning,
    ...(values.live ? { liveLimit: limit } : {}),
  };
}
