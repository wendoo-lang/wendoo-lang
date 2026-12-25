/**
 * Corpus case `struct-store-back-rejection`. `SET_FIELD_BACK` of a value the field
 * setter of the source's type rejects, run by one bytecode-bound action:
 *
 * ```
 * DO [store back rejected]
 * ```
 *
 * The body emits 1, runs the instruction with an `Anchor` as the value for its
 * own `at`, and would then emit 2. `at` is writable and takes a `Point`, so the
 * setter is called and rejects the value, which faults the fiber with
 * `ScriptError`. The value's own type has field hooks, which keep a value from
 * the setter only where the field is read-only.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { ErrorCode, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_STORE_BACK_BODY, ConformanceHostActions } from "../profile";

const CASE_ID = "struct-store-back-rejection";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.storeBackRejected);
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
      [number(CONFORMANCE_STORE_BACK_BODY.before)],
      "the emit after the instruction is not reached"
    );
    const faults = traceLines(variant.trace, "fault ");
    assert.equal(faults.length, 1, "the instruction faults on every think");
    for (const line of faults) {
      assert.ok(line.endsWith(` ${ErrorCode.ScriptError.toString(16)}`), `unexpected fault line: ${line}`);
    }
  }
});
