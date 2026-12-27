import type { BatchResult, ProposalResult, ToolCallError } from "@wendoo/assistant-bridge";
import { CompilationDiagCode, LinkDiagCode, ParseDiagCode, TypeDiagCode } from "@wendoo/core/brain/compiler";
import type { ToolResultBlock } from "../transport/model-transport.js";

/** The name core gives the diagnostic `code`. */
function codeName(code: number): string {
  return ParseDiagCode[code] ?? TypeDiagCode[code] ?? CompilationDiagCode[code] ?? LinkDiagCode[code] ?? String(code);
}

/**
 * Why a call of `tool` was refused, from its result: the name of the code and
 * what it was about, for diagnosis. `undefined` for a call that was served and,
 * when it proposed an edit, accepted.
 */
export function refusalOf(tool: string, result: ToolResultBlock): string | undefined {
  const payload: unknown = JSON.parse(result.content);
  if (result.isError) {
    const { error, detail } = payload as Partial<ToolCallError>;
    return [error ?? "refused", detail].filter(Boolean).join(": ");
  }
  if (tool !== "propose_edit") return undefined;
  const proposal = payload as ProposalResult | BatchResult;
  if (proposal.ok) return undefined;
  if ("code" in proposal) return `${codeName(proposal.code)} ${JSON.stringify(proposal.params)}`;
  const command = proposal.commandIndex === undefined ? "" : ` in command #${proposal.commandIndex}`;
  const detail = proposal.detail === undefined ? "" : `, ${proposal.detail}`;
  const available = proposal.available === undefined ? "" : `, available: ${proposal.available.join(", ") || "none"}`;
  return `${proposal.error}: ${proposal.named}${command}${detail}${available}`;
}
