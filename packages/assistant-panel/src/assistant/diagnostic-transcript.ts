import type { BatchResult, EditOutcome, ProjectRule, ProjectTile, ProposalResult } from "@wendoo/assistant-bridge";
import type { ModelUsage, ToolResultBlock, ToolUseBlock, TranscriptTurn, TurnEnding } from "@wendoo/assistant-harness";
import { refusalOf } from "@wendoo/assistant-harness";

/** The line a transcript opens with, naming the format and version the rest is written in. */
export const diagnosticTranscriptFormat = "=== wendoo assistant transcript v3";

/** Characters of a tool's answer that are written out; the rest is counted. */
const answerCharacters = 600;

/** What a transcript says of the conversation as a whole. */
export interface TranscriptHeading {
  readonly brainName: string;
  readonly brainId: string;
  /** Id of the provider each turn ran on, by the turn's place in the conversation; `undefined` for one that ran on none. */
  readonly providers: readonly (string | undefined)[];
}

/** `text` with every line opened by a mark, so words written by someone are told from the transcript's own. */
function quoted(text: string): string[] {
  return text.split("\n").map((line) => `| ${line}`);
}

function tileWords(tiles: readonly ProjectTile[]): string {
  return tiles.map(({ label }) => `[${label}]`).join(" ") || "-";
}

/** One rule as a line, with its number where it has one, and its id. */
function ruleLine(rule: ProjectRule): string {
  const number = rule.line === undefined ? "" : `${rule.line}. `;
  const trigger = (rule.trigger ?? "when").toUpperCase();
  return `${number}${trigger} ${tileWords(rule.when)} DO ${tileWords(rule.do)}  (${rule.ruleId})`;
}

/** `rules` as lines, each rule nested under another standing in from it. */
function ruleLines(rules: readonly ProjectRule[], indent: string): string[] {
  return rules.flatMap((rule) => [`${indent}${ruleLine(rule)}`, ...ruleLines(rule.children, `${indent}  `)]);
}

/** What one editor command left in the brain, or took out of it. */
function outcomeLine({ onPage, page, removed, rule }: EditOutcome): string {
  const where = onPage ? ` on "${onPage.name}"` : "";
  if (removed === "page") return `removed the page "${page?.name}" (${page?.pageId})`;
  const madePage = page ? `added the page "${page.name}" (${page.pageId}); ` : "";
  return `${madePage}${removed ? "removed" : "rule now"}${where}: ${rule ? ruleLine(rule) : "-"}`;
}

/** What came of a call the bridge served and accepted. */
function servedLines(tool: string, result: ToolResultBlock): string[] {
  if (tool === "propose_edit") {
    const accepted = JSON.parse(result.content) as Extract<ProposalResult | BatchResult, { ok: true }>;
    const outcomes = "results" in accepted ? accepted.results : [accepted];
    // A rule is read once the whole proposal stands, so commands on one rule all left the same.
    return ["accepted", ...new Set(outcomes.map((outcome) => `  ${outcomeLine(outcome)}`))];
  }
  const more = result.content.length - answerCharacters;
  return [`answered: ${result.content.slice(0, answerCharacters)}${more > 0 ? ` ... (${more} more characters)` : ""}`];
}

/** One tool call: its input as the model wrote it, and what came of it. */
function callLines(call: ToolUseBlock, result: ToolResultBlock | undefined): string[] {
  const refusal = result && refusalOf(call.name, result);
  const outcome = !result
    ? ["no answer"]
    : refusal === undefined
      ? servedLines(call.name, result)
      : [`refused: ${refusal}`];
  return [`tool ${call.name} ${JSON.stringify(call.input)}`, ...outcome.map((line) => `  ${line}`)];
}

function usageWords(usage: ModelUsage): string {
  return (
    `input ${usage.inputTokens}, cache read ${usage.cacheReadInputTokens}, ` +
    `cache write ${usage.cacheWriteInputTokens}, output ${usage.outputTokens}`
  );
}

function endingWords(ending: TurnEnding | undefined): string {
  if (!ending) return "still running";
  return ending.kind === "failed" ? `failed (${ending.error})` : ending.kind;
}

/** What the model wrote and was told over a turn, in order: text beside tool calls, the calls, and the harness's notices. */
function messageLines({ ending, messages }: TranscriptTurn): string[] {
  const results = new Map<string, ToolResultBlock>();
  for (const { content } of messages) {
    for (const block of content) if (block.type === "tool_result") results.set(block.toolUseId, block);
  }
  // The message that opens the turn repeats the request and the brain, and the
  // last one of a finished turn is its final message.
  const said = messages.slice(1, ending?.kind === "finished" ? -1 : undefined);
  return said.flatMap(({ content, role }) =>
    content.flatMap((block) => {
      if (block.type === "tool_use") return callLines(block, results.get(block.id));
      if (block.type === "tool_result") return [];
      return [
        role === "assistant" ? "text beside the work, not shown:" : "told by the harness:",
        ...quoted(block.text),
      ];
    })
  );
}

function turnLines(turn: TranscriptTurn, at: number, provider: string | undefined): string[] {
  const { brain, calls, detail, ending, request } = turn;
  return [
    "",
    `--- turn ${at + 1}: ${endingWords(ending)}`,
    `provider: ${provider ?? "none"}`,
    ...(request.kind === "text"
      ? ["request:", ...quoted(request.text)]
      : [`request: carry on with the library ${request.coordinate}, which was just added`]),
    ...(brain
      ? [
          "brain as the turn found it:",
          ...brain.pages.flatMap((page) => [
            `  page "${page.name}" (${page.pageId})`,
            ...ruleLines(page.rules, "    "),
          ]),
        ]
      : []),
    ...messageLines(turn),
    ...(ending?.kind === "finished" ? ["final message:", ...quoted(ending.message)] : []),
    ...(detail === undefined ? [] : ["what was said of the failure:", ...quoted(detail)]),
    `model calls: ${calls.length}`,
    ...calls.map(({ stopReason, usage }, call) => `  ${call + 1}. ${stopReason}; tokens: ${usageWords(usage)}`),
  ];
}

/**
 * `turns` as a document that tells what happened in a conversation to someone
 * without the app: every request, the brain it found, each tool call with what
 * came of it, the text the person was not shown, the final message, how the turn
 * ended and the tokens it took. The same turns always write the same document.
 */
export function diagnosticTranscript(turns: readonly TranscriptTurn[], heading: TranscriptHeading): string {
  const lines = [
    diagnosticTranscriptFormat,
    `brain: ${heading.brainName} (${heading.brainId})`,
    `turns: ${turns.length}`,
    ...turns.flatMap((turn, at) => turnLines(turn, at, heading.providers[at])),
  ];
  return `${lines.join("\n")}\n`;
}
