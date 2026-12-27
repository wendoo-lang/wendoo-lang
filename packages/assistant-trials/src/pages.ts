import type { ModelUsage, TurnEnding } from "@wendoo/assistant-harness";
import { brainText, numberedRules } from "./brain-rules";
import type { RunRecord, ToolCallRecord, TurnRecord } from "./run";
import { runName } from "./run";

const cutOffWords = {
  "total-limit": "cut off: the total limit was reached",
  "run-limit": "cut off: the limit of one run was reached",
  stopped: "cut off: the runner was stopped",
} as const;

function endingWords(ending: TurnEnding): string {
  return ending.kind === "failed" ? `failed: ${ending.error}` : ending.kind;
}

/** How a run ended, in a few words. */
export function outcomeOf(record: RunRecord): string {
  return record.cutOff ? cutOffWords[record.cutOff] : endingWords(record.turns[record.turns.length - 1]!.ending);
}

export function dollars(amount: number, digits = 4): string {
  return `$${amount.toFixed(digits)}`;
}

const count = (tokens: number): string => tokens.toLocaleString("en-US");
/** Milliseconds in words. */
export const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

function usageOf(records: readonly RunRecord[]): ModelUsage & { readonly calls: number } {
  const total = { calls: 0, inputTokens: 0, cacheReadInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 };
  for (const { usage } of records.flatMap(({ turns }) => turns.flatMap(({ calls }) => calls))) {
    total.calls++;
    total.inputTokens += usage.inputTokens;
    total.cacheReadInputTokens += usage.cacheReadInputTokens;
    total.cacheWriteInputTokens += usage.cacheWriteInputTokens;
    total.outputTokens += usage.outputTokens;
  }
  return total;
}

/** `text` in a fence longer than any it holds. */
function fenced(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

const quoted = (text: string): string => text.replace(/^/gm, "> ");

/** A row of a Markdown table. */
const row = (...cells: readonly (string | number)[]): string =>
  `| ${cells.map((cell) => String(cell).replace(/\|/g, "\\|").replace(/\n/g, " ")).join(" | ")} |`;

/** The tool call with each command of a batch on a line of its own. */
function toolCallText({ input, refused, tool }: ToolCallRecord): string {
  const commands = (input as { readonly commands?: unknown } | null)?.commands;
  const lines = Array.isArray(commands)
    ? commands.map((command, index) => `  #${index} ${JSON.stringify(command)}`)
    : [`  ${JSON.stringify(input)}`];
  return [tool, ...lines, ...(refused ? [`  REFUSED: ${refused}`] : [])].join("\n");
}

/** A rule or a page in backticks, or as the target of a link, with or without backticks around it. */
const referencePattern = /`((?:rule|page):[^`\n]+)`|\]\(((?:rule|page):[^)\n]+)\)/g;

/** Which rules and pages the references in `message` point at, since an id tells a reader nothing. */
function referencesIn(message: string, { after }: TurnRecord): string[] {
  const names = new Map<string, string>([
    ...numberedRules(after).map(({ number, rule }) => [`rule:${rule.ruleId}`, `rule ${number}`] as const),
    ...after.pages.map(({ name, pageId }) => [`page:${pageId}`, `page "${name}"`] as const),
  ]);
  const references = new Set([...message.matchAll(referencePattern)].map((match) => (match[1] ?? match[2])!));
  return [...references].map((reference) => `\`${reference}\` is ${names.get(reference) ?? "NOT IN THE BRAIN"}`);
}

function turnSection(turn: TurnRecord, index: number): string[] {
  const { calls, detail, ending, says, steps } = turn;
  const message = ending.kind === "finished" ? ending.message : undefined;
  const parts = [`## Turn ${index + 1}`, quoted(says)];
  if (message !== undefined) {
    parts.push("**Final message**", quoted(message));
    const references = referencesIn(message, turn);
    if (references.length > 0) parts.push(references.map((reference) => `- ${reference}`).join("\n"));
  }
  parts.push(`**Ended:** ${endingWords(ending)}${detail ? ` (${detail})` : ""}`);
  parts.push("**Brain after**", fenced(brainText(turn.after)));

  parts.push("**What it did**");
  for (const step of steps) {
    if (step.kind === "notice") {
      parts.push("The harness told the model:", quoted(step.text));
      continue;
    }
    if (step.reasoning) parts.push("Reasoning, summarized:", quoted(step.reasoning));
    // The text of the last call is the final message.
    if (step.text && step.tools.length > 0) parts.push("Text beside its tool calls:", quoted(step.text));
    if (step.tools.length > 0) parts.push(fenced(step.tools.map(toolCallText).join("\n")));
  }

  const isReported = calls.some(({ company, cost }) => company !== undefined || cost !== undefined);
  const heads = ["Call", "Stopped", "In, uncached", "In, cache read", "In, cache write", "Out", "Time"];
  if (isReported) heads.push("Served by", "Cost");
  parts.push(
    [
      row(...heads),
      row(...heads.map(() => "---")),
      ...calls.map(({ company, cost, ms, stopReason, usage }, call) =>
        row(
          call + 1,
          stopReason,
          count(usage.inputTokens),
          count(usage.cacheReadInputTokens),
          count(usage.cacheWriteInputTokens),
          count(usage.outputTokens),
          seconds(ms),
          ...(isReported ? [company ?? "not told", cost === undefined ? "not told" : dollars(cost, 6)] : [])
        )
      ),
    ].join("\n")
  );
  return parts;
}

/** The page of one run. */
export function runPage(record: RunRecord): string {
  const { before, checks, cost, estimatedCost = 0, plan, turns, wallMs } = record;
  const { calls } = usageOf([record]);
  const facts = [
    `- Kind: ${plan.request.kind}${plan.request.heldBack ? ", held back" : ""}`,
    `- Model: ${plan.model}, effort ${plan.effort}, repeat ${plan.repeat}`,
    `- Outcome: ${outcomeOf(record)}`,
    cost === undefined
      ? "- Run on a local model server"
      : `- Cost: ${dollars(cost)}${estimatedCost > 0 ? `, of which ${dollars(estimatedCost)} is the most that calls of unknown cost can have come to` : ""}`,
    `- ${calls} model calls in ${seconds(wallMs)}`,
    ...(checks ?? []).map(({ found, held, name }) => `- ${held ? "[x]" : "[ ]"} ${name}${found ? `: ${found}` : ""}`),
  ];
  return `${[
    `# ${runName(plan)}`,
    facts.join("\n"),
    `## Starting brain: ${plan.request.brain}`,
    fenced(brainText(before)),
    ...turns.flatMap(turnSection),
  ].join("\n\n")}\n`;
}

/** Totals over the runs of one model at one effort. */
function totals(records: readonly RunRecord[]) {
  const checks = records.flatMap((record) => record.checks ?? []);
  const { calls, ...usage } = usageOf(records);
  const costs = records.flatMap(({ cost }) => cost ?? []);
  return {
    runs: records.length,
    finished: records.filter((record) => !record.cutOff && outcomeOf(record) === "finished").length,
    cutOff: records.filter((record) => record.cutOff).length,
    held: checks.filter(({ held }) => held).length,
    checks: checks.length,
    calls,
    ...usage,
    /** Dollars. Absent for runs on a local server. */
    ...(costs.length > 0 ? { cost: costs.reduce((sum, cost) => sum + cost, 0) } : {}),
    wallMs: records.reduce((sum, { wallMs }) => sum + wallMs, 0),
  };
}

/** How one company served one model. */
interface CompanyFacts {
  readonly model: string;
  /** Absent for calls whose answer named no company. */
  readonly company?: string;
  /** Whether it is the one the model is pinned to. Absent where any company may serve it. */
  readonly allowed?: boolean;
  /** Completed calls. */
  readonly calls: number;
  /** Calls it took on that did not complete. */
  readonly brokenOff: number;
  readonly refusedProposals: number;
  /** The most tool calls in one answer. */
  readonly mostToolCalls: number;
  /** Answers that ended because they reached the output ceiling. */
  readonly cutByLength: number;
  /** Milliseconds a completed call took on average. Absent when none completed. */
  readonly meanMs?: number;
}

/** How each company served each model. Empty where no answer named a company. */
function companiesOf(records: readonly RunRecord[]): readonly CompanyFacts[] {
  const calls = records.flatMap(({ plan, turns }) =>
    turns.flatMap((turn) =>
      turn.calls.map((call, index) => {
        const tools = turn.steps.flatMap((step) => (step.kind === "model" && step.call === index ? step.tools : []));
        const refused = tools.filter(({ refused, tool }) => tool === "propose_edit" && refused).length;
        return { ...call, model: plan.model, refused };
      })
    )
  );
  const brokenOff = records.flatMap(({ brokenOff = [], plan }) =>
    brokenOff.map((report) => ({ ...report, model: plan.model }))
  );
  if (![...calls, ...brokenOff].some(({ company }) => company !== undefined)) return [];
  const pairs = new Map([...calls, ...brokenOff].map((call) => [`${call.model} ${call.company}`, call]));
  return [...pairs.values()].map(({ allowed, company, model }) => {
    const isOfIt = (call: { readonly model: string; readonly company?: string }): boolean =>
      call.model === model && call.company === company;
    const served = calls.filter(isOfIt);
    const ms = served.reduce((sum, call) => sum + call.ms, 0);
    return {
      model,
      ...(company === undefined ? {} : { company }),
      ...(allowed === undefined ? {} : { allowed }),
      calls: served.length,
      brokenOff: brokenOff.filter(isOfIt).length,
      refusedProposals: served.reduce((sum, { refused }) => sum + refused, 0),
      mostToolCalls: Math.max(0, ...served.map(({ toolCalls }) => toolCalls)),
      cutByLength: served.filter(({ stopReason }) => stopReason === "max_tokens").length,
      ...(served.length > 0 ? { meanMs: Math.round(ms / served.length) } : {}),
    };
  });
}

/** Says which companies served calls of a model pinned to another; `undefined` when none is known to have. */
export function strayedWords(records: readonly RunRecord[]): string | undefined {
  const strayed = companiesOf(records).filter(({ allowed }) => allowed === false);
  if (strayed.length === 0) return undefined;
  const each = strayed.map(({ brokenOff, calls, company, model }) => `${company} (${calls + brokenOff}, ${model})`);
  return `SERVED BY A COMPANY THAT WAS NOT ALLOWED: ${each.join(", ")}`;
}

/** Everything on the summary of one invocation, for its JSON file. */
export function summaryOf(records: readonly RunRecord[]) {
  const groups = new Map<string, RunRecord[]>();
  for (const record of records) {
    const key = `${record.plan.model} ${record.plan.effort}`;
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return {
    runs: records.map((record) => ({
      run: runName(record.plan),
      kind: record.plan.request.kind,
      outcome: outcomeOf(record),
      failedChecks: (record.checks ?? []).filter(({ held }) => !held).map(({ name }) => name),
      ...totals([record]),
    })),
    groups: [...groups].map(([group, members]) => ({ group, ...totals(members) })),
    companies: companiesOf(records),
  };
}

/** The page over all runs of one invocation. `spending` is in dollars, and absent for one on a local server. */
export function summaryPage(
  records: readonly RunRecord[],
  spending?: { readonly spent: number; readonly limit: number }
): string {
  const { companies, groups, runs } = summaryOf(records);
  const tokenHeads = ["Calls", "In, uncached", "Cache read", "Cache write", "Out", ...(spending ? ["Cost"] : [])];
  const tokenCells = (total: Omit<ReturnType<typeof totals>, "runs">): (string | number)[] => [
    total.calls,
    count(total.inputTokens),
    count(total.cacheReadInputTokens),
    count(total.cacheWriteInputTokens),
    count(total.outputTokens),
    ...(total.cost === undefined ? [] : [dollars(total.cost)]),
  ];
  const table = (heads: readonly string[], rows: readonly string[]): string =>
    [row(...heads), row(...heads.map(() => "---")), ...rows].join("\n");
  const companyTable = table(
    [
      ...["Model", "Company", "Calls", "Broken off", "Refused proposals", "Most tool calls in one answer"],
      ...["Ended by the length limit", "Mean time per call"],
    ],
    companies.map(({ allowed, company = "not told", meanMs, ...facts }) =>
      row(
        facts.model,
        allowed === false ? `${company}, NOT ALLOWED` : company,
        facts.calls,
        facts.brokenOff,
        facts.refusedProposals,
        facts.mostToolCalls,
        facts.cutByLength,
        meanMs === undefined ? "-" : seconds(meanMs)
      )
    )
  );
  const strayed = strayedWords(records);
  return `${[
    "# Assistant runs",
    ...(strayed ? [`**${strayed}.**`] : []),
    spending
      ? `Spent over all invocations: ${dollars(spending.spent)} of ${dollars(spending.limit)}.`
      : "Run on a local model server.",
    table(
      ["Model and effort", "Runs", "Finished", "Cut off", "Checks held", ...tokenHeads, "Mean time"],
      groups.map((group) =>
        row(
          group.group,
          group.runs,
          group.finished,
          group.cutOff,
          `${group.held} of ${group.checks}`,
          ...tokenCells(group),
          seconds(group.wallMs / group.runs)
        )
      )
    ),
    ...(companies.length > 0 ? [companyTable] : []),
    table(
      ["Run", "Kind", "Outcome", "Checks not held", ...tokenHeads, "Time"],
      runs.map((run) =>
        row(
          `[${run.run}](./${encodeURIComponent(run.run)}.md)`,
          run.kind,
          run.outcome,
          run.failedChecks.join(", ") || "-",
          ...tokenCells(run),
          seconds(run.wallMs)
        )
      )
    ),
  ].join("\n\n")}\n`;
}
