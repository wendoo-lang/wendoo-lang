/** What a comparison concludes from the outcomes of two builds; the outcomes are written by hand. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type ComparedRow, compareOutcomes, selectRows } from "./comparison.js";
import type { OracleOutcome, RowOutcome } from "./outcome.js";

const three: RowOutcome = { end: { kind: "value", text: "3" } };
const reported: RowOutcome = { ...three, stackProblems: ["pick: a problem"] };
const stopped: RowOutcome = { end: { kind: "stopped", seconds: 30 } };

const givesThree: OracleOutcome = { kind: "value", text: "3", hostState: {} };
const silent: OracleOutcome = { kind: "none", reason: "it runs in a brain" };

/** Compares one row for each pair of outcomes, first build and second. */
function compare(pairs: readonly [RowOutcome, RowOutcome][], oracle: OracleOutcome): ComparedRow[] {
  return compareOutcomes(
    pairs.map((_, index) => ({ title: `row ${index}`, body: "return 3;" })),
    pairs.map(([first]) => first),
    pairs.map(([, second]) => second),
    pairs.map(() => oracle)
  );
}

describe("comparison: the rows that are worse", () => {
  const cases: [string, RowOutcome, RowOutcome, OracleOutcome, boolean][] = [
    // The value is right on both builds: the report alone makes the row worse.
    ["the stack verifier reports it on the second build alone", three, reported, givesThree, true],
    ["the stack verifier reports it on both builds", reported, reported, givesThree, false],
    ["the stack verifier reports it on the first build alone", reported, three, givesThree, false],
    ["it is stopped on the second build", three, stopped, givesThree, true],
    ["it is stopped on the second build and the oracle does not judge it", three, stopped, silent, true],
  ];
  for (const [title, first, second, oracle, worse] of cases) {
    test(title, () => {
      const [row] = compare([[first, second]], oracle);
      assert.equal(row.worse, worse);
    });
  }
});

describe("comparison: the selectors of the second build's outcome", () => {
  const cases: [string, [RowOutcome, RowOutcome][], number[]][] = [
    [
      "stack",
      [
        [three, three],
        [three, reported],
        [reported, three],
        [reported, reported],
      ],
      [1, 3],
    ],
    [
      "slow",
      [
        [three, { ...three, ms: 1999 }],
        [three, { ...three, ms: 2000 }],
        [{ ...three, ms: 5000 }, three],
        [three, stopped],
        [stopped, three],
      ],
      [1, 3],
    ],
  ];
  for (const [selector, pairs, selected] of cases) {
    test(selector, () => {
      assert.deepEqual(
        selectRows(compare(pairs, givesThree), selector).map(({ index }) => index),
        selected
      );
    });
  }
});
