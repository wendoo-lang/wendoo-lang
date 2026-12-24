import { type OracleOutcome, type RowOutcome, sameHostState } from "./outcome.js";

/**
 * What an outcome is, judged by what TypeScript's own code gives:
 *
 * - `typescript-error`, `refused`: the source compiles to no program.
 * - `right`: the oracle's value, with every host value left in the oracle's state.
 * - `wrong`: another value or another state.
 * - `throws`: a fault where the oracle throws; `fault`: a fault where it does not.
 * - `value-where-throws`: a value where the oracle throws.
 * - `stopped`, `died`: the row did not end. These two do not depend on the oracle.
 */
export const ROW_CLASSES = [
  "typescript-error",
  "refused",
  "right",
  "wrong",
  "throws",
  "fault",
  "value-where-throws",
  "stopped",
  "died",
] as const;

/** One of `ROW_CLASSES`. */
export type RowClass = (typeof ROW_CLASSES)[number];

/**
 * The class of `outcome` given what the oracle says, or undefined for a row
 * that ends and that the oracle does not judge. A compiler that throws is a
 * `fault`, also where the oracle throws.
 */
export function classOf({ end, hostState }: RowOutcome, oracle: OracleOutcome): RowClass | undefined {
  if (end.kind === "stopped" || end.kind === "died") return end.kind;
  if (oracle.kind === "none") return undefined;
  switch (end.kind) {
    case "typescript-error":
      return "typescript-error";
    case "diagnostics":
      return "refused";
    case "compile-threw":
      return "fault";
    case "fault":
      return oracle.kind === "throws" ? "throws" : "fault";
    case "value":
      if (oracle.kind === "throws") return "value-where-throws";
      return end.text === oracle.text && sameHostState(hostState, oracle.hostState) ? "right" : "wrong";
  }
}

/**
 * The bar: whether a row of class `first` on one build and `second` on the
 * other is worse on the other. A right value that is lost is; so is a refused
 * source that compiles and does not do what TypeScript's does, a fault that
 * TypeScript has too and that is lost, and a fault that becomes a wrong value.
 * A source TypeScript rejects is refused, on either build. A row that does not
 * end on the other build is worse unless it does not end on the one either,
 * whether or not the oracle judges it; on the one build it counts as a fault.
 * Any other row the oracle does not judge on a build is not worse.
 */
export function isWorse(first: RowClass | undefined, second: RowClass | undefined): boolean {
  if (second === "stopped" || second === "died") return first !== "stopped" && first !== "died";
  if (first === undefined || second === undefined) return false;
  switch (first) {
    case "right":
      return second !== "right";
    case "typescript-error":
    case "refused":
      return second === "wrong" || second === "fault" || second === "value-where-throws";
    case "throws":
      return second !== "throws" && second !== "refused" && second !== "typescript-error";
    case "fault":
    case "stopped":
    case "died":
      return second === "wrong" || second === "value-where-throws";
    default:
      return false;
  }
}
