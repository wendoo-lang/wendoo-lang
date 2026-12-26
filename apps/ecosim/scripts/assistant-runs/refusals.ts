import type { BatchResult, ProposalResult, ToolCallError } from "@wendoo/assistant-bridge";
import type { ToolResultBlock } from "@wendoo/assistant-harness";
import { CompilationDiagCode, LinkDiagCode, ParseDiagCode, TypeDiagCode } from "@wendoo/core/brain/compiler";

/** The name core gives the diagnostic `code`. */
function codeName(code: number): string {
  return ParseDiagCode[code] ?? TypeDiagCode[code] ?? CompilationDiagCode[code] ?? LinkDiagCode[code] ?? String(code);
}

/** Why a call of `tool` was refused, from its result, or `undefined` for one that was served and accepted. */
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
  return `${proposal.error}: ${proposal.named}${command}`;
}
