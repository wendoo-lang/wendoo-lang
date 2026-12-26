import type { ToolCallOutcome } from "@wendoo/assistant-bridge";
import type { ToolCall } from "../transport/model-transport.js";

/** One call of a batch and what came of it. */
export interface ServedCall {
  readonly call: ToolCall;
  readonly outcome: ToolCallOutcome;
}

/** One failing call, and how many batches it has failed in since it last succeeded. */
export interface FailureRun {
  readonly tool: string;
  readonly repeats: number;
}

/** `value` as JSON with object keys sorted, so two equal inputs render alike. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, raw: unknown) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
    return Object.fromEntries(Object.entries(raw).sort(([a], [b]) => (a < b ? -1 : 1)));
  });
}

/**
 * Whether a call failed: it was not served, or it proposed an edit the editor
 * refused. A brain that does not compile is an answer, not a failure.
 */
function failed({ call, outcome }: ServedCall): boolean {
  if (outcome.isError) return true;
  return call.name === "propose_edit" && (outcome.payload as { readonly ok: boolean }).ok === false;
}

/** Counts how often each identical call, by tool and input, keeps failing across a turn. */
export class FailureRuns {
  private readonly repeats = new Map<string, number>();

  /**
   * Add one batch. A call that succeeds starts its count over, and one written
   * twice in the batch counts once.
   *
   * @returns The batch's failing calls, each with its count.
   */
  add(batch: readonly ServedCall[]): readonly FailureRun[] {
    const identities = new Map<string, { readonly tool: string; failed: boolean }>();
    for (const served of batch) {
      const identity = `${served.call.name} ${stableJson(served.call.input)}`;
      const seen = identities.get(identity);
      if (seen) seen.failed ||= failed(served);
      else identities.set(identity, { tool: served.call.name, failed: failed(served) });
    }

    const failing: FailureRun[] = [];
    for (const [identity, { tool, failed: didFail }] of identities) {
      if (!didFail) {
        this.repeats.delete(identity);
        continue;
      }
      const repeats = (this.repeats.get(identity) ?? 0) + 1;
      this.repeats.set(identity, repeats);
      failing.push({ tool, repeats });
    }
    return failing;
  }
}
