import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runBatch } from "./batch";
import type { ModelAccess } from "./model-access";
import type { BatchChoice } from "./options";
import { outcomeOf, runPage, summaryOf } from "./pages";
import type { RunPlan, RunRecord } from "./run";
import { runName } from "./run";
import type { Vendor } from "./vendors";

/**
 * Output tokens one call may write, reasoning included. It bounds what a call
 * can cost, so what is set aside for one stays small next to the limits. A call
 * that reaches it is recorded as stopped by `max_tokens`.
 */
export const maxOutputTokens = 16_000;

/** What the runner takes from outside. */
export interface Surroundings {
  /** Holds a folder per live invocation, the spending file of each vendor, and the address of the key page. */
  readonly resultsDir: string;
  readonly print: (line: string) => void;
  /** Makes the access to the models of `vendor`. Called in a live invocation on them alone. Rejects, in words for the person, when there is none. */
  readonly connect: (vendor: Vendor) => Promise<ModelAccess>;
  /** The token of the server `--server` names. It goes to that server alone. */
  readonly serverToken?: string;
  /** Hands over what stops the runner: no further model call starts, and the ones under way finish. */
  readonly onStop: (stop: () => void) => void;
}

/** What {@link carryOut} makes runs with. */
export interface LiveMeans {
  readonly execute: (plan: RunPlan) => Promise<RunRecord>;
  /** The page over the runs so far. */
  readonly summary: (records: readonly RunRecord[]) => string;
  /** What one run took, printed beside its outcome. */
  readonly tookOf: (record: RunRecord) => string;
}

/**
 * Make the runs, writing each one's page as it ends and the summary after every one.
 *
 * @returns The path of the summary.
 */
export async function carryOut(choice: BatchChoice, around: Surroundings, means: LiveMeans): Promise<string> {
  const { print, resultsDir } = around;
  const folder = join(resultsDir, new Date().toISOString().slice(0, 19).replace(/:/g, "-"));
  mkdirSync(resultsDir, { recursive: true });
  mkdirSync(folder);
  const summaryPath = join(folder, "summary.md");
  const records: RunRecord[] = [];
  const failed = await runBatch(choice.plans, {
    parallel: choice.parallel,
    execute: means.execute,
    onRecord: (record) => {
      records.push(record);
      const file = join(folder, runName(record.plan));
      writeFileSync(`${file}.md`, runPage(record));
      writeFileSync(`${file}.json`, `${JSON.stringify(record, undefined, 2)}\n`);
      writeFileSync(summaryPath, means.summary(records));
      writeFileSync(join(folder, "summary.json"), `${JSON.stringify(summaryOf(records), undefined, 2)}\n`);
      print(`  ${runName(record.plan)}: ${outcomeOf(record)}, ${means.tookOf(record)}`);
    },
  });
  if (failed) print(`The other runs were not started: they would fail as ${runName(failed.plan)} did.`);
  return summaryPath;
}
