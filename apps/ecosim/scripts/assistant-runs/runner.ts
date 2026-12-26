import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Conversation, createWorkspaceToolClient } from "@wendoo/assistant-harness";
import { runBatch } from "./batch";
import { DryTransport, estimatedCost } from "./estimate";
import { MeteredTransport, mostAFirstCallCosts } from "./metered-transport";
import type { ModelAccess } from "./model-access";
import type { RunnerOptions } from "./options";
import { dollars, outcomeOf, runPage, summaryOf, summaryPage } from "./pages";
import type { TrialRequest } from "./requests";
import type { RunPlan, RunRecord } from "./run";
import { runName, runRequest } from "./run";
import { readSpent, Spending } from "./spending";
import { BrainShelf } from "./starting-brains";

/**
 * Output tokens one call may write, reasoning included. It bounds what a call
 * can cost, so what is set aside for one stays small next to the limits. A call
 * that reaches it is recorded as stopped by `max_tokens`.
 */
const maxOutputTokens = 16_000;

/** What the runner takes from outside. */
export interface Surroundings {
  /** Holds a folder per live invocation, and the spending file they share. */
  readonly resultsDir: string;
  readonly print: (line: string) => void;
  /** Makes the access to the models. Called in a live invocation alone. */
  readonly connect: () => ModelAccess;
  /** Hands over what stops the runner: no further model call starts, and the ones under way finish. */
  readonly onStop: (stop: () => void) => void;
}

/** Send `request` through a conversation that reaches no model. Returns the prompt bytes of each turn's first call. */
async function rehearse(request: TrialRequest, shelf: BrainShelf): Promise<readonly number[]> {
  const workspace = shelf.open(request.brain);
  const conversation = new Conversation({
    manifest: shelf.adapter.manifest(),
    tools: createWorkspaceToolClient(() => workspace),
    timer: () => ({ cancel: () => {} }),
  });
  const transport = new DryTransport();
  for (const text of request.says) {
    const ending = await conversation.send({ kind: "text", text }, { transport });
    if (ending.kind !== "finished") throw new Error(`"${request.name}" cannot be sent: ${JSON.stringify(ending)}`);
  }
  return transport.promptBytes;
}

/** Print what `options` would run and what it may cost. Throws for a request that cannot be sent. */
async function prepare(options: RunnerOptions, shelf: BrainShelf, around: Surroundings): Promise<void> {
  const { models, plans, requests, runLimit } = options;
  const { print, resultsDir } = around;
  const sizes = new Map<string, readonly number[]>();
  for (const request of requests) sizes.set(request.name, await rehearse(request, shelf));

  print(`${requests.length} requests, ${plans.length} runs:`);
  for (const { brain, heldBack, kind, name, says } of requests) {
    print(`  ${name} (${kind}${heldBack ? ", held back" : ""}), from ${brain}: ${says.join(" / ")}`);
  }

  const estimates = new Map<string, number>();
  for (const plan of plans) {
    const key = `${plan.model} ${plan.effort}`;
    estimates.set(key, (estimates.get(key) ?? 0) + estimatedCost(plan, sizes.get(plan.request.name)!));
  }
  print("Estimated cost, a rough guess:");
  for (const [key, cost] of estimates) print(`  ${key}: ${dollars(cost)}`);
  print(`  in all: ${dollars([...estimates.values()].reduce((sum, cost) => sum + cost, 0))}`);

  const largest = Math.max(...[...sizes.values()].map(([first]) => first!));
  for (const model of models) {
    const most = mostAFirstCallCosts(model, largest, maxOutputTokens);
    print(`Set aside for the first call of a run on ${model}: up to ${dollars(most)}`);
    if (most > runLimit) throw new Error(`--run-limit ${runLimit} is less than that, so no run could start`);
  }
  print(`Spent so far by earlier invocations: ${dollars(readSpent(spendingPath(resultsDir)))}`);
}

const spendingPath = (resultsDir: string): string => join(resultsDir, "spending.jsonl");

/** Make one run under the limits. */
async function execute(
  plan: RunPlan,
  options: RunnerOptions,
  means: { readonly access: ModelAccess; readonly shelf: BrainShelf; readonly spending: Spending }
): Promise<RunRecord> {
  const { model } = plan;
  const reasoning = new Map<string, string>();
  const transport = new MeteredTransport({
    transport: means.access.transport({
      model,
      maxOutputTokens,
      ...(options.reasoning ? { onReasoning: (turnId, summary) => reasoning.set(turnId, summary) } : {}),
    }),
    model,
    maxOutputTokens,
    spending: means.spending,
    runLimit: options.runLimit,
    run: runName(plan),
  });
  return runRequest(plan, { shelf: means.shelf, transport, reasoning });
}

/** Make the runs, writing each one's page as it ends and the summary after every one. */
async function runLive(options: RunnerOptions, limit: number, shelf: BrainShelf, around: Surroundings): Promise<void> {
  const { onStop, print, resultsDir } = around;
  const access = around.connect();
  const problem = await access.problem(options.models);
  if (problem) throw new Error(problem);

  const spending = new Spending(spendingPath(resultsDir), limit);
  try {
    onStop(() => spending.close());
    const folder = join(resultsDir, new Date().toISOString().slice(0, 19).replace(/:/g, "-"));
    mkdirSync(folder);
    const records: RunRecord[] = [];
    const failed = await runBatch(options.plans, {
      parallel: options.parallel,
      execute: (plan) => execute(plan, options, { access, shelf, spending }),
      onRecord: (record) => {
        records.push(record);
        const file = join(folder, runName(record.plan));
        writeFileSync(`${file}.md`, runPage(record));
        writeFileSync(`${file}.json`, `${JSON.stringify(record, undefined, 2)}\n`);
        writeFileSync(join(folder, "summary.md"), summaryPage(records, spending.spent, limit));
        writeFileSync(join(folder, "summary.json"), `${JSON.stringify(summaryOf(records), undefined, 2)}\n`);
        print(`  ${runName(record.plan)}: ${outcomeOf(record)}, ${dollars(record.cost)}`);
      },
    });
    if (failed) print(`The other runs were not started: they would fail as ${runName(failed.plan)} did.`);
    print(`Spent over all invocations: ${dollars(spending.spent)} of ${dollars(limit)}`);
    print(`Results: ${join(folder, "summary.md")}`);
  } finally {
    spending.release();
  }
}

/**
 * Carry out one invocation: check every request and print the estimate, and
 * when `options` has a live limit, make the runs. Throws, in words for the
 * person, when it cannot start.
 */
export async function runInvocation(options: RunnerOptions, around: Surroundings): Promise<void> {
  const shelf = new BrainShelf();
  await prepare(options, shelf, around);
  if (options.liveLimit === undefined) {
    around.print("Dry: no model was called. Add --live and --limit to run.");
    return;
  }
  around.print(`Running, with a limit of ${dollars(options.liveLimit)} over all invocations:`);
  await runLive(options, options.liveLimit, shelf, around);
}
