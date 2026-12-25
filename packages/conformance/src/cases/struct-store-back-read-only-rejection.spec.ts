/**
 * Corpus case `struct-store-back-read-only-rejection`. `SET_FIELD_BACK` of a plain
 * struct into a read-only field, run by one bytecode-bound action over two
 * thinks:
 *
 * ```
 * DO [store back read-only rejected]
 * ```
 *
 * `Mount` declares `anchor` read-only, and its field setter rejects every store
 * and counts its calls in the world. The body emits that count, stores a
 * `Point` back into `anchor`, and would then emit 2. `Point` registers no field
 * hook, so the value goes to the setter, whose rejection faults the fiber with
 * `ScriptError`. The rule starts again on the second think, where the count it
 * emits, 1, shows that the setter was called.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { ErrorCode, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "struct-store-back-read-only-rejection";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.storeBackReadOnlyRejected);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);
  assertCompiledOps(minted.program, [{ op: Op.SET_FIELD_BACK }]);

  for (const variant of minted.variants) {
    const number = (value: number) => numberToken(value, variant.precision);
    const emits = [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].flat();
    assert.deepEqual(
      emits.map((call) => call.args),
      [number(0), number(1)],
      "the setter's count at the start of each think, and no emit after the instruction"
    );
    const faults = traceLines(variant.trace, "fault ");
    assert.equal(faults.length, 2, "the instruction faults on every think");
    for (const line of faults) {
      assert.ok(line.endsWith(` ${ErrorCode.ScriptError.toString(16)}`), `unexpected fault line: ${line}`);
    }
  }
});
