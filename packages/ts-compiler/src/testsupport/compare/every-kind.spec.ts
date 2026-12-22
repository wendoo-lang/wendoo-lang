/**
 * The harness, the host and the oracle on the working tree: each row of the
 * set `sets/every-kind.ts` ends as the class written beside it.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { classOf } from "./classes.js";
import { askOracle } from "./oracle.js";
import { runRow } from "./run-row.js";
import { knownRows } from "./sets/every-kind.js";

describe("comparison harness: every kind of row", () => {
  for (const { row, ends } of knownRows) {
    test(row.title, () => {
      const outcome = runRow(row);
      const oracle = askOracle(row);
      const seen = JSON.stringify({ outcome, oracle });
      if (typeof ends === "string") {
        assert.equal(classOf(outcome, oracle), ends, seen);
        return;
      }
      assert.equal(oracle.kind, "none", seen);
      const { end } = outcome;
      const text = "text" in end ? end.text : "message" in end ? `${end.kind}: ${end.message}` : end.kind;
      assert.equal(text, ends.unjudged, seen);
    });
  }
});
