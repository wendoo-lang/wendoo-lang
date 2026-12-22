import { classOf, isWorse, ROW_CLASSES, type RowClass } from "./classes.js";
import { type OracleOutcome, type RowDiagnostic, type RowOutcome, sameOutcome } from "./outcome.js";
import type { Row } from "./row.js";

/** One row on two builds. */
export interface ComparedRow {
  index: number;
  row: Row;
  first: RowOutcome;
  second: RowOutcome;
  oracle: OracleOutcome;
  /** The class on each build; undefined for a row the oracle does not judge. */
  firstClass?: RowClass;
  secondClass?: RowClass;
  /** Whether the two outcomes differ in any respect they record. */
  changed: boolean;
  /** Whether the row is worse on the second build, by `isWorse`. */
  worse: boolean;
}

/** Class and compare the outcomes of `rows` on two builds. The lists are parallel. */
export function compareOutcomes(
  rows: readonly Row[],
  first: readonly RowOutcome[],
  second: readonly RowOutcome[],
  oracle: readonly OracleOutcome[]
): ComparedRow[] {
  return rows.map((row, index) => {
    const firstClass = classOf(first[index], oracle[index]);
    const secondClass = classOf(second[index], oracle[index]);
    return {
      index,
      row,
      first: first[index],
      second: second[index],
      oracle: oracle[index],
      firstClass,
      secondClass,
      changed: !sameOutcome(first[index], second[index]),
      worse: firstClass !== undefined && secondClass !== undefined && isWorse(firstClass, secondClass),
    };
  });
}

const UNJUDGED = "unjudged";

function transitionOf({ firstClass, secondClass }: ComparedRow): string {
  return `${firstClass ?? UNJUDGED} -> ${secondClass ?? UNJUDGED}`;
}

/**
 * The rows `selector` names: `worse`; `changed`, every row whose outcomes
 * differ; a class or `unjudged`, by the second build; `first:` before a class,
 * by the first; or `<class>-><class>`, the rows of that transition whose
 * outcomes differ. Throws when it is none of these.
 */
export function selectRows(rows: readonly ComparedRow[], selector: string): ComparedRow[] {
  if (selector === "worse") return rows.filter(({ worse }) => worse);
  if (selector === "changed") return rows.filter(({ changed }) => changed);
  const classNamed = (name: string): string => {
    const known = [...ROW_CLASSES, UNJUDGED].find((c) => c === name.trim());
    if (!known)
      throw new Error(`"${selector}" selects no rows; the classes are ${ROW_CLASSES.join(", ")}, ${UNJUDGED}`);
    return known;
  };
  const [from, to] = selector.split("->");
  if (to !== undefined) {
    const transition = `${classNamed(from)} -> ${classNamed(to)}`;
    return rows.filter((row) => row.changed && transitionOf(row) === transition);
  }
  if (selector.startsWith("first:")) {
    const wanted = classNamed(selector.slice("first:".length));
    return rows.filter(({ firstClass }) => (firstClass ?? UNJUDGED) === wanted);
  }
  const wanted = classNamed(selector);
  return rows.filter(({ secondClass }) => (secondClass ?? UNJUDGED) === wanted);
}

function diagnosticsText(diagnostics: readonly RowDiagnostic[]): string {
  return diagnostics.map(({ code, message }) => `${code} ${message}`).join(" / ");
}

function outcomeText({ end, warnings, hostState, hostLog }: RowOutcome): string {
  const parts: string[] = [];
  if ("diagnostics" in end) parts.push(`${end.kind}: ${diagnosticsText(end.diagnostics)}`);
  else if ("message" in end) parts.push(`${end.kind}: ${end.message}`);
  else parts.push(`value: ${end.text}`);
  if (warnings) parts.push(`warnings: ${diagnosticsText(warnings)}`);
  for (const [name, state] of Object.entries(hostState ?? {})) parts.push(`${name} is left as ${state}`);
  if (hostLog && hostLog.length > 0) parts.push(`host calls: ${hostLog.join("; ")}`);
  return parts.join("\n            ");
}

function oracleText(oracle: OracleOutcome): string {
  switch (oracle.kind) {
    case "none":
      return `not judged: ${oracle.reason}`;
    case "throws":
      return `throws: ${oracle.message}`;
    case "value":
      return outcomeText({ end: oracle, hostState: oracle.hostState });
  }
}

function sourceText({ above, body, files, hostValues, host, run }: Row): string {
  const parts = Object.entries(files ?? {}).map(([path, source]) => `// ${path}\n${source}`);
  if (above) parts.push(above);
  if (body !== undefined) parts.push(`onExecute: ${body}`);
  const setting = { ...(hostValues && { hostValues }), ...(host && { host }), ...(run && { run }) };
  if (Object.keys(setting).length > 0) parts.push(`// ${JSON.stringify(setting)}`);
  return parts.join("\n").trim().replaceAll("\n", "\n    ");
}

/** One row with its source, its two outcomes and the oracle's. */
export function rowText(row: ComparedRow): string {
  return `#${row.index} [${transitionOf(row)}] ${row.row.title}
    ${sourceText(row.row)}
  first:      ${outcomeText(row.first)}
  second:     ${outcomeText(row.second)}
  TypeScript: ${oracleText(row.oracle)}`;
}

function tally(names: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

/**
 * The report of a comparison: `header`, the classes on each build, the
 * transitions of the rows whose outcomes differ, then the rows that are worse
 * and the unjudged rows that differ, at most `limit` of each.
 */
export function reportText(header: string, rows: readonly ComparedRow[], limit = Number.POSITIVE_INFINITY): string {
  const lines = [header, "", `${"class".padEnd(22)}${"first".padStart(8)}${"second".padStart(8)}`];
  const first = tally(rows.map(({ firstClass }) => firstClass ?? UNJUDGED));
  const second = tally(rows.map(({ secondClass }) => secondClass ?? UNJUDGED));
  for (const name of [...ROW_CLASSES, UNJUDGED]) {
    lines.push(
      `${name.padEnd(22)}${String(first.get(name) ?? 0).padStart(8)}${String(second.get(name) ?? 0).padStart(8)}`
    );
  }
  const changed = rows.filter((row) => row.changed);
  lines.push("", `rows whose outcome differs: ${changed.length} of ${rows.length}`);
  for (const [transition, count] of [...tally(changed.map(transitionOf))].sort((a, b) => b[1] - a[1])) {
    lines.push(`${String(count).padStart(8)}  ${transition}`);
  }
  const section = (title: string, listed: readonly ComparedRow[]): void => {
    lines.push("", `${title}: ${listed.length}`);
    for (const row of listed.slice(0, limit)) lines.push(rowText(row));
    if (listed.length > limit) lines.push(`... and ${listed.length - limit} more`);
  };
  section(
    "WORSE on the second side",
    rows.filter(({ worse }) => worse)
  );
  section(
    "CHANGED and not judged",
    changed.filter(({ oracle }) => oracle.kind === "none")
  );
  return `${lines.join("\n")}\n`;
}
