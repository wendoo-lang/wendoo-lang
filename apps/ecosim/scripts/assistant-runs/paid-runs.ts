import { join } from "node:path";
import { estimatedCost } from "./estimate";
import type { Surroundings } from "./live-runs";
import { carryOut, maxOutputTokens } from "./live-runs";
import { MeteredTransport, mostAFirstCallCosts } from "./metered-transport";
import type { ModelAccess, TransportWishes } from "./model-access";
import type { PaidOptions } from "./options";
import { dollars, summaryPage } from "./pages";
import type { ModelPricing } from "./prices";
import { writtenPricing } from "./prices";
import { checkEfforts, routerPricing } from "./router-models";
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

/** What is settled of a model before its runs. */
interface ModelFacts extends Pick<TransportWishes, "pinnedTo"> {
  readonly pricing: ModelPricing;
  /** Whether a run finds the system prompt in the cache where the first run of the model left it. */
  readonly sharesCache: boolean;
}

type ModelBook = ReadonlyMap<string, ModelFacts>;

/** What is settled of the models `options` names. Throws, in words for the person, when one cannot make the runs. */
async function modelsFor({ models, plans, vendor }: PaidOptions, around: Surroundings): Promise<ModelBook> {
  const { sharesCache } = vendors[vendor];
  if (vendor !== "huggingface") {
    return new Map(models.map((model) => [model, { pricing: writtenPricing(model), sharesCache }]));
  }
  const listings = await around.readRouterModels(models);
  const efforts = [...new Set(plans.map(({ effort }) => effort))];
  for (const listing of listings) checkEfforts(listing, efforts);
  return new Map(
    listings.map((listing): [string, ModelFacts] => {
      const pricing = routerPricing(listing);
      if (!listing.isPinned) return [listing.id, { pricing, sharesCache }];
      const pinnedTo = listing.companies.flatMap(({ company, shownAs }) => [company, shownAs]);
      return [listing.id, { pricing, sharesCache: true, pinnedTo }];
    })
  );
}

/** Print what the runs may cost. Throws when no run could start within its limit. */
function printCosts(
  options: PaidOptions,
  book: ModelBook,
  sizes: PromptSizes,
  { print, resultsDir }: Surroundings
): void {
  const { models, plans, runLimit, vendor } = options;
  const estimates = new Map<string, number>();
  for (const plan of plans) {
    const key = `${plan.model} ${plan.effort}`;
    const { pricing, sharesCache } = book.get(plan.model)!;
    const size = sizes.get(plan.request.name)!;
    const cost = estimatedCost(plan, size, pricing, sharesCache);
    estimates.set(key, (estimates.get(key) ?? 0) + cost);
  }
  print("Estimated cost, a rough guess:");
  for (const [key, cost] of estimates) print(`  ${key}: ${dollars(cost)}`);
  print(`  in all: ${dollars([...estimates.values()].reduce((sum, cost) => sum + cost, 0))}`);

  const largest = Math.max(...[...sizes.values()].map(([first]) => first!));
  for (const model of models) {
    const most = mostAFirstCallCosts(book.get(model)!.pricing, largest, maxOutputTokens);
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
  means: {
    readonly access: ModelAccess;
    readonly book: ModelBook;
    readonly shelf: BrainShelf;
    readonly spending: Spending;
  }
): Promise<RunRecord> {
  const { model } = plan;
  const { pinnedTo, pricing } = means.book.get(model)!;
  const reasoning = new Map<string, string>();
  const timed = new TimedTransport(
    means.access.transport({
      model,
      maxOutputTokens,
      ...(pinnedTo ? { pinnedTo } : {}),
      ...(options.reasoning ? { onReasoning: (turnId, summary) => reasoning.set(turnId, summary) } : {}),
    })
  );
  const transport = new MeteredTransport({
    transport: timed,
    pricing,
    maxOutputTokens,
    spending: means.spending,
    runLimit: options.runLimit,
    run: runName(plan),
  });
  const { silenceMs } = means.access;
  return runRequest(plan, {
    shelf: means.shelf,
    transport,
    calls: timed.calls,
    brokenOff: timed.brokenOff,
    reasoning,
    ...(silenceMs === undefined ? {} : { silenceMs }),
  });
}

async function runLive(
  options: PaidOptions,
  limit: number,
  book: ModelBook,
  shelf: BrainShelf,
  around: Surroundings
): Promise<void> {
  const { onStop, print, resultsDir } = around;
  const access = await around.connect(options.vendor);
  const problem = await access.problem(options.models);
  if (problem) throw new Error(problem);
  print(`Running, with a limit of ${dollars(limit)} over all invocations on ${vendors[options.vendor].name}:`);

  const spending = new Spending(spendingPath(resultsDir, options.vendor), limit);
  try {
    onStop(() => spending.close());
    const summary = await carryOut(options, around, {
      execute: (plan) => execute(plan, options, { access, book, shelf, spending }),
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
  const book = await modelsFor(options, around);
  printCosts(options, book, sizes, around);
  if (options.liveLimit === undefined) {
    around.print("Dry: no model was called. Add --live and --limit to run.");
    return;
  }
  await runLive(options, options.liveLimit, book, shelf, around);
}
