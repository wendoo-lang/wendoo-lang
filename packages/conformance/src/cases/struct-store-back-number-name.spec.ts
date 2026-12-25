/**
 * Corpus case `struct-store-back-number-name`. `SET_FIELD_BACK` with a field name
 * that is no string, run by one bytecode-bound action:
 *
 * ```
 * DO [store back number name]
 * ```
 *
 * The body emits 1, runs the instruction over nil with the number 0 as the field
 * name, and would then emit 2. The name is checked before the source is looked
 * at, so the fiber faults with `ScriptError` although a source of nil stores
 * nothing.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { ErrorCode, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_STORE_BACK_BODY, ConformanceHostActions } from "../profile";

const CASE_ID = "struct-store-back-number-name";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.storeBackNumberName);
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
