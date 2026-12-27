import { ProviderErrorCode } from "@wendoo/assistant-harness";
import type { RunPlan, RunRecord } from "./run";

/** What a batch is carried out with. */
export interface BatchOptions {
  /** Runs under way at the same time. */
  readonly parallel: number;
  readonly execute: (plan: RunPlan) => Promise<RunRecord>;
  /** Called with each run as it ends. */
  readonly onRecord: (record: RunRecord) => void;
}

/** Failures that lie with the account, whichever run meets them. */
const ofTheAccount: readonly ProviderErrorCode[] = [
  ProviderErrorCode.CredentialRejected,
  ProviderErrorCode.ModelUnavailable,
  ProviderErrorCode.OutOfCredit,
];

/**
 * Whether the runs after `record` would fail as it did: the account cannot
 * pay, is not signed in or may not use the model, or the provider failed the
 * run before the model answered once.
 */
function dooms(record: RunRecord): boolean {
  const { ending } = record.turns[record.turns.length - 1]!;
  if (record.cutOff || ending.kind !== "failed" || ending.error === "tool-failed") return false;
  if (ofTheAccount.includes(ending.error)) return true;
  return record.turns.every(({ calls }) => calls.length === 0);
}

/**
 * Carry out `plans`, model by model. The first run of a model goes alone: it
 * leaves the system prompt in the provider's cache for the others, and a model
 * that cannot be reached costs one run's reservation, not several.
 *
 * @returns The run that ended the batch early, if one did.
 */
export async function runBatch(plans: readonly RunPlan[], options: BatchOptions): Promise<RunRecord | undefined> {
  const { execute, onRecord, parallel } = options;
  let doomed: RunRecord | undefined;
  const carryOut = async (waiting: RunPlan[], workers: number): Promise<void> => {
    const work = async (): Promise<void> => {
      while (!doomed) {
        const plan = waiting.shift();
        if (!plan) return;
        const record = await execute(plan);
        onRecord(record);
        if (dooms(record)) doomed ??= record;
      }
    };
    await Promise.all(Array.from({ length: workers }, work));
  };
  for (const model of new Set(plans.map((plan) => plan.model))) {
    const [first, ...others] = plans.filter((plan) => plan.model === model);
    await carryOut([first!], 1);
    await carryOut(others, parallel);
  }
  return doomed;
}
