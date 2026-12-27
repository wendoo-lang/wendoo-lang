import type { BatchResult, LibraryOfferView, ToolCallOutcome } from "@wendoo/assistant-bridge";
import { LibraryOfferVerdict, toolInputSchemas } from "@wendoo/assistant-bridge";
import type { LandedCommand } from "../conversation/turn-events.js";
import type { ToolCall } from "../transport/model-transport.js";

/**
 * The editor commands `call` put into the brain, each paired with its outcome,
 * in the order they ran. Empty for a call that is no accepted proposal.
 */
export function landedCommands(call: ToolCall, outcome: ToolCallOutcome): readonly LandedCommand[] {
  if (call.name !== "propose_edit" || outcome.isError) return [];
  const result = outcome.payload as BatchResult;
  if (!result.ok) return [];
  const { commands } = toolInputSchemas.propose_edit.parse(call.input);
  return result.results.map((left, index) => ({ command: commands[index]!, outcome: left }));
}

/** The coordinates `call` offered the person and the shelf holds. Empty for any other call. */
export function offeredLibraries(call: ToolCall, outcome: ToolCallOutcome): readonly string[] {
  if (call.name !== "offer_libraries" || outcome.isError) return [];
  return (outcome.payload as LibraryOfferView).offers
    .filter((offer) => offer.verdict === LibraryOfferVerdict.Listed)
    .map((offer) => offer.coordinate);
}
