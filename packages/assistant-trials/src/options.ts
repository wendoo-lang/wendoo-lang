import { parseArgs } from "node:util";
import type { ModelEffort } from "@wendoo/assistant-harness";
import { anthropicModelId } from "@wendoo/assistant-providers/anthropic";
import type { AllowedTrials } from "./allowance";
import { modelsOf, vendorOf } from "./prices";
import type { RunPlan } from "./run";
import type { TrialRequest } from "./trials";
import { allRequestsOf, requestKinds } from "./trials";
import type { Vendor } from "./vendors";
import { vendors } from "./vendors";

const efforts: readonly ModelEffort[] = ["low", "medium", "high", "xhigh", "max"];

/** Minutes of silence a call to a local server may last. Such a machine says nothing while it reads a long prompt. */
const defaultSilenceMinutes = 10;

/** The help on the command line for the trials of an app. */
export function usageOf({ allowance, firstTry, sets, setsHelp }: AllowedTrials): string {
  const setNames = Object.keys(sets);
  return `Sends the app's written requests through the assistant.
Without --live it only checks them and estimates the cost.

  --set a,b         the requests of these sets: ${setNames.join(", ")}; default ${setNames[0]}.
${setsHelp.replace(/^/gm, " ".repeat(20))}
  --requests a,b    these requests, of any set, held-back ones included; default all of the set but the held-back
  --kinds a,b       only requests of these kinds: ${requestKinds.join(", ")}
  --held-back       also the requests held back from tuning
  --models a,b      default ${anthropicModelId}; the models of one vendor at a time:
                    ${modelsOf("anthropic").join(", ")}
                    ${modelsOf("openai").join(", ")}
                    any model of Hugging Face's router that supports tools, by its id there: zai-org/GLM-5.4
                    and with :company after it, served by that company alone: zai-org/GLM-5.4:fireworks-ai
  --efforts a,b     default medium; also low, high, xhigh, max. A model on Hugging Face runs only at efforts it lists itself
  --repeats n       runs of each request, model and effort; default 1
  --parallel n      runs at the same time; default ${vendors.anthropic.parallel}, ${vendors.huggingface.parallel} on Hugging Face, and ${vendors.openai.parallel} on OpenAI, which allows
                    about 45 calls a minute on a model
  --run-limit n     dollars one run may cost; default 1
  --reasoning       record summaries of the model's reasoning
  --live            call the models, which costs money; needs --limit
  --limit n         dollars all live invocations on the vendor may cost together, earlier ones included;
                    at most ${allowance.anthropic} for Claude, ${allowance.openai} for OpenAI and ${allowance.huggingface} for Hugging Face,
                    which is what allowance.json in the results folder allows on this computer

Live runs on Claude, OpenAI and Hugging Face go through a page in your browser, which alone holds your key or token.
Start it in another terminal with \`npm run assistant:key-page\`, open the address it prints, paste the key and leave
the tab open. The page holds one at a time.

On Hugging Face the prices are read from the router's public list each time. The companies that serve a model ask
different ones: the estimate takes the middle price, a call sets aside the dearest, and what counts is what the router
says it charged. A rate limit stops the runs, and the command line for those that are left is printed.

On a model of your own, served by LM Studio on this network, runs cost nothing:

  --server address  call the models of this server, for example http://192.168.1.20:1234; needs --models with
                    the ids it uses, and no --limit; --parallel is 1 unless you say otherwise
  --silence n       minutes a call to it may go without a sign of life; default ${defaultSilenceMinutes}

If the server requires a token, set it in the environment variable LOCAL_MODEL_TOKEN. A first try that adds,
adjusts, fixes and explains, and holds one conversation of two turns:

  npm run assistant:runs -- --server http://192.168.1.20:1234 --models qwen/qwen3.5-9b --live \\
    --requests ${firstTry.join(",")}`;
}

/** The runs one invocation is asked for, wherever they are made. */
export interface BatchChoice {
  readonly requests: readonly TrialRequest[];
  readonly plans: readonly RunPlan[];
  readonly models: readonly string[];
  readonly parallel: number;
  readonly reasoning: boolean;
}

/** An invocation on models that cost money, all of one vendor. */
export interface PaidOptions extends BatchChoice {
  readonly vendor: Vendor;
  /** Dollars one run may cost. */
  readonly runLimit: number;
  /** Dollars over all invocations on the vendor; present for a live invocation alone. */
  readonly liveLimit?: number;
}

/** An invocation on a server of the local network. */
export interface LocalOptions extends BatchChoice {
  /** Its origin, for example `http://192.168.1.20:1234`. */
  readonly server: string;
  /** Milliseconds a call may go without a sign of life. */
  readonly silenceMs: number;
  readonly live: boolean;
}

/** What one invocation is asked to do. */
export type RunnerOptions = PaidOptions | LocalOptions;

/** The entries of a comma-separated `value`, each once. */
function entriesOf(value: string): string[] {
  return [...new Set(value.split(",").map((entry) => entry.trim()))];
}

/** The entries of `value`, each of which must be one of `allowed`. */
function listOf<T extends string>(option: string, value: string, allowed: readonly T[]): T[] {
  const entries = entriesOf(value);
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

/** The origin of the server at `address`. */
function serverOf(address: string): string {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (url?.protocol !== "http:") throw new Error("--server needs an address such as http://192.168.1.20:1234");
  return url.origin;
}

/** Read the command line for `trials`. Throws, in words for the person, for anything it does not understand. */
export function readOptions(argv: readonly string[], trials: AllowedTrials): RunnerOptions {
  const allRequests = allRequestsOf(trials);
  const setNames = Object.keys(trials.sets);
  const { values } = parseArgs({
    args: [...argv],
    options: {
      set: { type: "string", default: setNames[0]! },
      requests: { type: "string" },
      kinds: { type: "string", default: requestKinds.join(",") },
      "held-back": { type: "boolean", default: false },
      server: { type: "string" },
      silence: { type: "string" },
      models: { type: "string" },
      efforts: { type: "string", default: "medium" },
      repeats: { type: "string", default: "1" },
      parallel: { type: "string" },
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
  const ofSets = listOf("set", values.set, setNames).flatMap((set) => trials.sets[set]!);
  const wanted = names
    ? allRequests.filter(({ name }) => names.includes(name))
    : ofSets.filter(({ heldBack }) => !heldBack || values["held-back"]);
  const chosen = wanted.filter(({ kind }) => kinds.includes(kind));
  if (chosen.length === 0) throw new Error("no request matches");

  const server = values.server === undefined ? undefined : serverOf(values.server);
  const models = server
    ? entriesOf(values.models ?? "").filter((model) => model !== "")
    : entriesOf(values.models ?? anthropicModelId);
  if (models.length === 0) throw new Error("--server needs --models, the ids of the models it has");
  const repeats = numberOf("repeats", values.repeats, true);
  const plans = models.flatMap((model) =>
    listOf("efforts", values.efforts, efforts).flatMap((effort) =>
      chosen.flatMap((request) =>
        Array.from({ length: repeats }, (_, index): RunPlan => ({ request, model, effort, repeat: index + 1 }))
      )
    )
  );

  const parallel = server ? 1 : vendors[vendorOf(models)].parallel;
  const choice: BatchChoice = {
    requests: chosen,
    plans,
    models,
    parallel: numberOf("parallel", values.parallel ?? String(parallel), true),
    reasoning: values.reasoning,
  };
  if (server) {
    const minutes = numberOf("silence", values.silence ?? String(defaultSilenceMinutes));
    return { ...choice, server, silenceMs: minutes * 60_000, live: values.live };
  }

  if (values.silence !== undefined) throw new Error("--silence is for a run on a --server");
  if (values.live && values.limit === undefined)
    throw new Error("--live needs --limit, the dollars it may spend in all");
  const limit = values.limit === undefined ? undefined : numberOf("limit", values.limit);
  const vendor = vendorOf(models);
  const { name } = vendors[vendor];
  const allowed = trials.allowance[vendor];
  if (limit !== undefined && limit > allowed) {
    throw new Error(
      allowed === 0
        ? `no live run on ${name} is allowed here: allowance.json in the results folder names no dollars for ${vendor}`
        : `--limit may be ${allowed} at most: that is what allowance.json allows for ${name} in all`
    );
  }
  return {
    ...choice,
    vendor,
    runLimit: numberOf("run-limit", values["run-limit"]),
    ...(values.live ? { liveLimit: limit } : {}),
  };
}
