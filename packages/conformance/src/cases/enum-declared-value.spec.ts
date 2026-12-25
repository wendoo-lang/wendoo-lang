/**
 * Corpus case `enum-declared-value`. The core host function `ConvEnumToValue`
 * (`$$conv_enum_to_value`), called by one bytecode-bound action:
 *
 * ```
 * DO [enum values]
 * ```
 *
 * The body calls it with each symbol of the number-valued `Grade` and then each
 * symbol of the string-valued `Tone`, and emits each result: the symbol's
 * declared value, a number for `Grade` and a string for `Tone`. No value is its
 * symbol's key or ordinal, so neither passes for it.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreFuncId, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_GRADE_SYMBOLS, CONFORMANCE_TONE_SYMBOLS, ConformanceHostActions } from "../profile";

const CASE_ID = "enum-declared-value";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.enumValues);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);
  assertCompiledOps(minted.program, [{ op: Op.HOST_CALL, a: CoreFuncId.ConvEnumToValue }]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const emits = [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].flat();
    assert.deepEqual(
      emits.map((call) => call.args),
      [
        ...CONFORMANCE_GRADE_SYMBOLS.map(({ value }) => numberToken(value, variant.precision)),
        ...CONFORMANCE_TONE_SYMBOLS.map(({ value }) => `string "${value}"`),
      ]
    );
  }
});
