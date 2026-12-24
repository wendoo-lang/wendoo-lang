import type { ProgramIdentity } from "./program-identity.js";

/** One diagnostic of an outcome. Two are the same when their codes are. */
export interface RowDiagnostic {
  code: number;
  message: string;
}

/**
 * How one row ends on one build:
 *
 * - `typescript-error`: TypeScript rejects the source.
 * - `diagnostics`: the compile gives no program, and `diagnostics` say why.
 * - `compile-threw`: the compiler throws.
 * - `fault`: the program faults or does not complete.
 * - `value`: it completes; `text` is the `valueText` of what it gives, and for a
 *   brain the text of its variables after each think.
 * - `stopped`: the row did not end within `seconds`, and its process was ended.
 * - `died`: the process that ran the row ended before the row did; `message`
 *   says how.
 *
 * `runSetOnSide` gives the last two, and `runRow` the others.
 */
export type RowEnd =
  | { kind: "typescript-error" | "diagnostics"; diagnostics: RowDiagnostic[] }
  | { kind: "compile-threw" | "fault" | "died"; message: string }
  | { kind: "value"; text: string }
  | { kind: "stopped"; seconds: number };

/** The outcome of one row on one build. */
export interface RowOutcome {
  end: RowEnd;
  /** The diagnostics of a program that compiled all the same. */
  warnings?: RowDiagnostic[];
  /** The state each host value of the row is left in, by name. */
  hostState?: Record<string, string>;
  /** The calls of host setters and methods, in order. */
  hostLog?: string[];
  /** The program the row compiled to, when it has one. It is no part of how the row ends. */
  program?: ProgramIdentity;
  /** What the stack verifier reports of the functions the row compiled to, on a build that is checked. */
  stackProblems?: string[];
  /** Milliseconds the row took to compile and run. It is no part of how the row ends. */
  ms?: number;
}

/** What TypeScript's own emitted code gives for a row. `none` says why it cannot be asked. */
export type OracleOutcome =
  | { kind: "value"; text: string; hostState: Record<string, string> }
  | { kind: "throws"; message: string }
  | { kind: "none"; reason: string };

/** Whether two host states are the same. A row without host values has none. */
export function sameHostState(a: Record<string, string> = {}, b: Record<string, string> = {}): boolean {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name]);
}

function codesOf(diagnostics: readonly RowDiagnostic[] = []): string {
  return diagnostics.map(({ code }) => code).join(",");
}

function sameEnd(a: RowEnd, b: RowEnd): boolean {
  if (a.kind !== b.kind) return false;
  if ("diagnostics" in a && "diagnostics" in b) return codesOf(a.diagnostics) === codesOf(b.diagnostics);
  if ("message" in a && "message" in b) return a.message === b.message;
  if (a.kind === "stopped") return true;
  return "text" in a && "text" in b && a.text === b.text;
}

/** Whether a row ends the same on two builds in every respect the outcome records but its program and its time. */
export function sameOutcome(a: RowOutcome, b: RowOutcome): boolean {
  return (
    sameEnd(a.end, b.end) &&
    codesOf(a.warnings) === codesOf(b.warnings) &&
    sameHostState(a.hostState, b.hostState) &&
    (a.hostLog ?? []).join("\n") === (b.hostLog ?? []).join("\n") &&
    (a.stackProblems ?? []).join("\n") === (b.stackProblems ?? []).join("\n")
  );
}
