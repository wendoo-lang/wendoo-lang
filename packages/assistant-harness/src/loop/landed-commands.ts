import type { BatchResult, LibraryOfferView, ProposalResult, ToolCallOutcome } from "@wendoo/assistant-bridge";
import { LibraryOfferVerdict, toolInputSchemas } from "@wendoo/assistant-bridge";
import type { LandedCommand } from "../conversation/turn-events.js";
import type { ToolCall } from "../transport/model-transport.js";

/**
 * The editor commands `call` put into the brain, each paired with its outcome,
 * in the order they ran. Empty for a call that is no accepted proposal.
 */
export function landedCommands(call: ToolCall, outcome: ToolCallOutcome): readonly LandedCommand[] {
  if (call.name !== "propose_edit" || outcome.isError) return [];
  const result = outcome.payload as ProposalResult | BatchResult;
  if (!result.ok) return [];
  const proposal = toolInputSchemas.propose_edit.parse(call.input);
  if (proposal.op !== "batch") return "results" in result ? [] : [{ command: proposal, outcome: result }];
  if (!("results" in result)) return [];
  return result.results.map((left, index) => ({ command: proposal.commands[index]!, outcome: left }));
}

/** The coordinates `call` offered the person and the shelf holds. Empty for any other call. */
export function offeredLibraries(call: ToolCall, outcome: ToolCallOutcome): readonly string[] {
  if (call.name !== "offer_libraries" || outcome.isError) return [];
  return (outcome.payload as LibraryOfferView).offers
    .filter((offer) => offer.verdict === LibraryOfferVerdict.Listed)
    .map((offer) => offer.coordinate);
}
