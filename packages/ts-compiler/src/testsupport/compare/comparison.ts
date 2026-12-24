import { classOf, isWorse, ROW_CLASSES, type RowClass } from "./classes.js";
import { type OracleOutcome, type RowDiagnostic, type RowOutcome, sameOutcome } from "./outcome.js";
import { type ProgramChange, programChange, programDifferences } from "./program-difference.js";
import type { ProgramListings } from "./program-identity.js";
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
  /** Whether the row ends differently, by `sameOutcome`. */
  changed: boolean;
  /**
   * Whether the row is worse on the second build: by `isWorse`, or because the
   * stack verifier reports its functions there and not on the first build.
   */
  worse: boolean;
  /** How the two programs differ; undefined unless the row compiles to one on both builds. */
  programs?: ProgramChange;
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
    const firstProgram = first[index].program;
    const secondProgram = second[index].program;
    return {
      index,
      row,
      first: first[index],
      second: second[index],
      oracle: oracle[index],
      firstClass,
      secondClass,
      changed: !sameOutcome(first[index], second[index]),
      worse:
        isWorse(firstClass, secondClass) ||
        (second[index].stackProblems !== undefined && first[index].stackProblems === undefined),
      programs: firstProgram && secondProgram && programChange(firstProgram, secondProgram),
    };
  });
}

const UNJUDGED = "unjudged";

function transitionOf({ firstClass, secondClass }: ComparedRow): string {
  return `${firstClass ?? UNJUDGED} -> ${secondClass ?? UNJUDGED}`;
}

/** Milliseconds from which a row is slow. */
const SLOW_ROW_MS = 2000;

/**
 * The selectors that are no class: the rows the stack verifier reports on the
 * second build, and the rows that are slow there.
 */
const OUTCOME_SELECTORS: Readonly<Record<string, (row: ComparedRow) => boolean>> = {
  stack: ({ second }) => second.stackProblems !== undefined,
  slow: ({ second }) => second.end.kind === "stopped" || (second.ms ?? 0) >= SLOW_ROW_MS,
};

/**
 * The selectors of rows whose programs differ: in the bytecode, in the bytecode
 * of a row that ends the same, and in the surface alone.
 */
const PROGRAM_SELECTORS: Readonly<Record<string, (row: ComparedRow) => boolean>> = {
  bytecode: ({ programs }) => programs === "bytecode",
  "bytecode-only": ({ programs, changed }) => programs === "bytecode" && !changed,
  surface: ({ programs }) => programs === "surface",
};

/**
 * The rows `selector` names: `worse`; `changed`, every row whose outcomes
 * differ; a class or `unjudged`, by the second build; `first:` before a class,
 * by the first; `<class>-><class>`, the rows of that transition whose outcomes
 * differ; `stack`, `slow`; or a program selector. Throws when it is none of these.
 */
export function selectRows(rows: readonly ComparedRow[], selector: string): ComparedRow[] {
  if (selector === "worse") return rows.filter(({ worse }) => worse);
  if (selector === "changed") return rows.filter(({ changed }) => changed);
  if (Object.hasOwn(PROGRAM_SELECTORS, selector)) return rows.filter(PROGRAM_SELECTORS[selector]);
  if (Object.hasOwn(OUTCOME_SELECTORS, selector)) return rows.filter(OUTCOME_SELECTORS[selector]);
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

function outcomeText({ end, warnings, hostState, hostLog, stackProblems }: RowOutcome): string {
  const parts: string[] = [];
  if ("diagnostics" in end) parts.push(`${end.kind}: ${diagnosticsText(end.diagnostics)}`);
  else if ("message" in end) parts.push(`${end.kind}: ${end.message}`);
  else if (end.kind === "stopped") parts.push(`stopped: it did not end within ${end.seconds} s`);
  else parts.push(`value: ${end.text}`);
  for (const problem of stackProblems ?? []) parts.push(`stack verifier: ${problem}`);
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

/** The listings of the programs of a set on each build. */
export interface ComparedListings {
  first: ProgramListings;
  second: ProgramListings;
}

/**
 * The rows `selector` names as text, one after the other. A program selector
 * adds what differs between the two programs of each row, and starts with how
 * many rows differ in the same parts, with the number of the first of them.
 */
export function selectionText(rows: readonly ComparedRow[], selector: string, listings: ComparedListings): string {
  const selected = selectRows(rows, selector);
  const title = `${selector}: ${selected.length}\n`;
  if (!Object.hasOwn(PROGRAM_SELECTORS, selector)) {
    return `${title}${selected.map((row) => `${rowText(row)}\n`).join("")}`;
  }
  const groups = new Map<string, { count: number; index: number }>();
  const texts = selected.map((row) => {
    const differences = programDifferences(row.first.program!, row.second.program!, listings.first, listings.second);
    const parts = differences.map((difference) => difference.title).join(", ");
    const group = groups.get(parts) ?? { count: 0, index: row.index };
    groups.set(parts, { ...group, count: group.count + 1 });
    const lines = differences.flatMap(({ title, details }) => [
      `  ${title}`,
      ...details.map((line) => `      ${line}`),
    ]);
    return `${[rowText(row), ...lines].join("\n")}\n`;
  });
  const groupLines = [...groups]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([parts, { count, index }]) => `${String(count).padStart(8)}  as #${index}: ${parts}\n`);
  return [title, ...groupLines, "\n", ...texts].join("");
}

function tally(names: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

/**
 * The report of a comparison: `header`, the classes on each build, the
 * transitions of the rows whose outcomes differ, how many programs differ, how
 * many rows the stack verifier reports, then the rows that are worse, the
 * unjudged rows that differ and the slow rows, at most `limit` of each.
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
  const programs = rows.filter((row) => row.programs !== undefined);
  const count = (selector: string): number => selectRows(rows, selector).length;
  lines.push(
    "",
    `rows that compile to a program on both sides: ${programs.length}`,
    `${String(count("bytecode")).padStart(8)}  compile to other bytecode (bytecode)`,
    `${String(count("bytecode-only")).padStart(8)}  of these have the same outcome (bytecode-only)`,
    `${String(count("surface")).padStart(8)}  differ in the surface alone (surface)`,
    "",
    `rows the stack verifier reports on the second side (stack): ${count("stack")}`,
    `                                 of them on the first too: ${rows.filter(({ first, second }) => first.stackProblems && second.stackProblems).length}`
  );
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
  const slow = selectRows(rows, "slow");
  const time = ({ end, ms }: RowOutcome): string => (end.kind === "stopped" ? "stopped" : `${ms ?? "?"} ms`);
  lines.push("", `SLOW on the second side, ${SLOW_ROW_MS} ms or more (slow): ${slow.length}`);
  for (const row of slow.slice(0, limit)) {
    lines.push(`#${row.index} ${row.row.title}: ${time(row.second)}, on the first side ${time(row.first)}`);
  }
  if (slow.length > limit) lines.push(`... and ${slow.length - limit} more`);
  return `${lines.join("\n")}\n`;
}
