import { stableJson } from "./stable-json.js";
import { toolInputSchemas } from "./tool-schemas.js";

/**
 * The identity two tool calls share when they ask for the very same thing: the
 * tool name and its input, whatever order the input's keys are in. A
 * `propose_edit` input counts as the proposal it parses to, so one edit
 * packaged two ways has one identity; an input the schema refuses counts as
 * written.
 */
export function toolCallIdentity(name: string, input: unknown): string {
  const proposal = name === "propose_edit" ? toolInputSchemas.propose_edit.safeParse(input) : undefined;
  return `${name} ${stableJson(proposal?.success ? proposal.data : input)}`;
}
