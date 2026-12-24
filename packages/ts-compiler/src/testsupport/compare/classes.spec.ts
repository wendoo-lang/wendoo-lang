import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { classOf, isWorse, ROW_CLASSES, type RowClass } from "./classes.js";
import { type OracleOutcome, type RowEnd, type RowOutcome, sameOutcome } from "./outcome.js";

const refused: RowEnd = { kind: "diagnostics", diagnostics: [{ code: 3060, message: "no such member" }] };
const rejected: RowEnd = { kind: "typescript-error", diagnostics: [{ code: 5002, message: "not assignable" }] };
const fault: RowEnd = { kind: "fault", message: "ScriptError: no function" };
const crash: RowEnd = { kind: "compile-threw", message: "no node" };
const three: RowEnd = { kind: "value", text: "3" };
const stopped: RowEnd = { kind: "stopped", seconds: 30 };
const died: RowEnd = { kind: "died", message: "signal SIGSEGV" };

const givesThree: OracleOutcome = { kind: "value", text: "3", hostState: {} };
const givesFour: OracleOutcome = { kind: "value", text: "4", hostState: {} };
const throws: OracleOutcome = { kind: "throws", message: "TypeError" };
const silent: OracleOutcome = { kind: "none", reason: "it runs in a brain" };

describe("comparison: the class of a row", () => {
  const cases: [string, RowOutcome, OracleOutcome, RowClass | undefined][] = [
    ["the oracle's value", { end: three }, givesThree, "right"],
    ["another value", { end: three }, givesFour, "wrong"],
    ["a value where the oracle throws", { end: three }, throws, "value-where-throws"],
    ["a fault where the oracle throws", { end: fault }, throws, "throws"],
    ["a fault where the oracle gives a value", { end: fault }, givesThree, "fault"],
    ["diagnostics", { end: refused }, givesThree, "refused"],
    ["diagnostics where the oracle throws", { end: refused }, throws, "refused"],
    ["a TypeScript error", { end: rejected }, givesThree, "typescript-error"],
    ["a compiler that throws", { end: crash }, givesThree, "fault"],
    // The program does not fault as TypeScript's does: there is no program.
    ["a compiler that throws where the oracle throws", { end: crash }, throws, "fault"],
    [
      "the oracle's value and host state",
      { end: three, hostState: { m: "{id: 7}" }, hostLog: ["set HostMover.id = 7"] },
      { ...givesThree, hostState: { m: "{id: 7}" } },
      "right",
    ],
    [
      "the oracle's value and another host state",
      { end: three, hostState: { m: "{id: 7}" } },
      { ...givesThree, hostState: { m: "{id: 8}" } },
      "wrong",
    ],
    ["a value the oracle does not judge", { end: three }, silent, undefined],
    ["diagnostics on a row the oracle does not judge", { end: refused }, silent, undefined],
    // A row that does not end is judged without the oracle.
    ["a stopped row", { end: stopped }, givesThree, "stopped"],
    ["a stopped row the oracle does not judge", { end: stopped }, silent, "stopped"],
    ["a row whose process died", { end: died }, givesThree, "died"],
    ["a row whose process died and the oracle does not judge", { end: died }, silent, "died"],
  ];
  for (const [title, outcome, oracle, expected] of cases) {
    test(title, () => {
      assert.equal(classOf(outcome, oracle), expected);
    });
  }
});

describe("comparison: the bar", () => {
  /** For each class on the first build, the classes on the second that are worse. */
  const worse: Record<RowClass, readonly RowClass[]> = {
    "typescript-error": ["wrong", "fault", "value-where-throws", "stopped", "died"],
    refused: ["wrong", "fault", "value-where-throws", "stopped", "died"],
    right: ["typescript-error", "refused", "wrong", "throws", "fault", "value-where-throws", "stopped", "died"],
    wrong: ["stopped", "died"],
    throws: ["right", "wrong", "fault", "value-where-throws", "stopped", "died"],
    fault: ["wrong", "value-where-throws", "stopped", "died"],
    "value-where-throws": ["stopped", "died"],
    // A row that does not end on the first build counts as a fault there.
    stopped: ["wrong", "value-where-throws"],
    died: ["wrong", "value-where-throws"],
  };
  for (const first of ROW_CLASSES) {
    test(`from ${first}`, () => {
      assert.deepEqual(
        ROW_CLASSES.filter((second) => isWorse(first, second)),
        worse[first]
      );
    });
  }

  // The class is undefined where the oracle does not judge the row.
  const unjudged: [RowClass | undefined, RowClass | undefined, boolean][] = [
    [undefined, "stopped", true],
    [undefined, "died", true],
    [undefined, "wrong", false],
    ["right", undefined, false],
    ["stopped", undefined, false],
  ];
  for (const [first, second, expected] of unjudged) {
    test(`from ${first ?? "unjudged"} to ${second ?? "unjudged"}`, () => {
      assert.equal(isWorse(first, second), expected);
    });
  }
});

describe("comparison: whether two outcomes are the same", () => {
  const cases: [string, RowOutcome, RowOutcome, boolean][] = [
    ["one value", { end: three }, { end: three }, true],
    ["two values", { end: three }, { end: { kind: "value", text: "4" } }, false],
    ["a value and a fault", { end: three }, { end: fault }, false],
    [
      "one code under two messages",
      { end: refused },
      { end: { kind: "diagnostics", diagnostics: [{ code: 3060, message: "another wording" }] } },
      true,
    ],
    [
      "two codes",
      { end: refused },
      { end: { kind: "diagnostics", diagnostics: [{ code: 3061, message: "no such member" }] } },
      false,
    ],
    ["two faults", { end: fault }, { end: { kind: "fault", message: "StackOverflow" } }, false],
    ["a warning on one side", { end: three }, { end: three, warnings: [{ code: 3172, message: "" }] }, false],
    ["two host states", { end: three, hostState: { m: "{x: 1}" } }, { end: three, hostState: { m: "{x: 2}" } }, false],
    [
      "two sequences of host calls",
      { end: three, hostState: { m: "{x: 1}" }, hostLog: ["set P.x = 1"] },
      { end: three, hostState: { m: "{x: 1}" }, hostLog: ["set P.x = 1", "set P.x = 1"] },
      false,
    ],
    ["two stopped rows", { end: stopped }, { end: stopped }, true],
    ["a stopped row and a value", { end: stopped }, { end: three }, false],
    ["stack problems on one side", { end: three }, { end: three, stackProblems: ["pick: a problem"] }, false],
    ["two times", { end: three, ms: 3 }, { end: three, ms: 4000 }, true],
  ];
  for (const [title, a, b, same] of cases) {
    test(title, () => {
      assert.equal(sameOutcome(a, b), same);
      assert.equal(sameOutcome(b, a), same);
    });
  }
});
