import { join } from "node:path";
import { estimatedCost } from "./estimate";
import type { Surroundings } from "./live-runs";
import { carryOut, maxOutputTokens } from "./live-runs";
import { MeteredTransport, mostAFirstCallCosts } from "./metered-transport";
import type { ModelAccess } from "./model-access";
import type { PaidOptions } from "./options";
import { dollars, summaryPage } from "./pages";
import type { RunPlan, RunRecord } from "./run";
import { runName, runRequest } from "./run";
import { readSpent, Spending } from "./spending";
import type { BrainShelf } from "./starting-brains";
import { TimedTransport } from "./timed-transport";
import type { Vendor } from "./vendors";
import { vendors } from "./vendors";

/** The prompt bytes of each turn's first call, by request name. */
export type PromptSizes = ReadonlyMap<string, readonly number[]>;

const spendingPath = (resultsDir: string, vendor: Vendor): string => join(resultsDir, vendors[vendor].spendingFile);

/** Print what the runs may cost. Throws when no run could start within its limit. */
function printCosts(options: PaidOptions, sizes: PromptSizes, { print, resultsDir }: Surroundings): void {
  const { models, plans, runLimit, vendor } = options;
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
  const spent = dollars(readSpent(spendingPath(resultsDir, vendor)));
  print(`Spent on ${vendors[vendor].name} so far by earlier invocations: ${spent}`);
}

/** Make one run under the limits. */
async function execute(
  plan: RunPlan,
  options: PaidOptions,
  means: { readonly access: ModelAccess; readonly shelf: BrainShelf; readonly spending: Spending }
): Promise<RunRecord> {
  const { model } = plan;
  const reasoning = new Map<string, string>();
  const timed = new TimedTransport(
    means.access.transport({
      model,
      maxOutputTokens,
      ...(options.reasoning ? { onReasoning: (turnId, summary) => reasoning.set(turnId, summary) } : {}),
    })
  );
  const transport = new MeteredTransport({
    transport: timed,
    model,
    maxOutputTokens,
    spending: means.spending,
    runLimit: options.runLimit,
    run: runName(plan),
  });
  const { silenceMs } = means.access;
  return runRequest(plan, {
    shelf: means.shelf,
    transport,
    callMs: timed.callMs,
    reasoning,
    ...(silenceMs === undefined ? {} : { silenceMs }),
  });
}

async function runLive(options: PaidOptions, limit: number, shelf: BrainShelf, around: Surroundings): Promise<void> {
  const { onStop, print, resultsDir } = around;
  const access = await around.connect(options.vendor);
  const problem = await access.problem(options.models);
  if (problem) throw new Error(problem);
  print(`Running, with a limit of ${dollars(limit)} over all invocations on ${vendors[options.vendor].name}:`);

  const spending = new Spending(spendingPath(resultsDir, options.vendor), limit);
  try {
    onStop(() => spending.close());
    const summary = await carryOut(options, around, {
      execute: (plan) => execute(plan, options, { access, shelf, spending }),
      summary: (records) => summaryPage(records, { spent: spending.spent, limit }),
      tookOf: ({ cost }) => dollars(cost!),
    });
    print(
      `Spent on ${vendors[options.vendor].name} over all invocations: ${dollars(spending.spent)} of ${dollars(limit)}`
    );
    print(`Results: ${summary}`);
  } finally {
    spending.release();
  }
}

/** Print the estimate for runs that cost money and, when `options` has a live limit, make them under it. */
export async function runPaid(
  options: PaidOptions,
  sizes: PromptSizes,
  shelf: BrainShelf,
  around: Surroundings
): Promise<void> {
  printCosts(options, sizes, around);
  if (options.liveLimit === undefined) {
    around.print("Dry: no model was called. Add --live and --limit to run.");
    return;
  }
  await runLive(options, options.liveLimit, shelf, around);
}
