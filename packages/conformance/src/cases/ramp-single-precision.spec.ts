/**
 * Corpus case `ramp-single-precision`. Two `ramp` call sites whose climbs the
 * profile's rounding decides, over four thinks at 100, 1100, 16777316 and
 * 16777317 ms:
 *
 * ```
 * DO [n = n + 1]
 * DO [emit ( n > 0 ) ramp 20000]
 * DO [emit ( n > 0 ) ramp 3]
 * ```
 *
 * The bit is true on every think, so each climb rises on think 1 at 100 ms
 * (`shaper-ramp-climb`).
 *
 * - Over 20000 seconds, 2e7 ms, it gives r(e / 2e7) with e = r(t - 100):
 *   1000 ms on think 2, 16777216 on think 3 and 16777217 on think 4. At f32,
 *   16777217 rounds to 16777216, so think 4 gives what think 3 gave; dividing
 *   the unrounded time gives the f32 number next to it. At f64 think 4 gives
 *   16777217 / 2e7.
 * - Over 3 seconds it gives r(1000 / 3000) on think 2, r(1 / 3) at f32, then
 *   exactly 1.
 *
 * Every schedule entry is exactly representable at f32.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  conformanceTiles,
  coreClockValueShaperTiles,
  grouped,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, shaperSamples, traceLines } from "../mint";

const CASE_ID = "ramp-single-precision";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { ramp } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  for (const seconds of [20000, 3]) {
    appendDo(
      page.appendNewRule()!,
      tiles.emit,
      ...grouped(environment, n, op(CoreOpId.GreaterThan), literal(0)),
      ramp,
      literal(seconds)
    );
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Ramp.actionId }]);

  const f = Math.fround;
  assert.notEqual(f(16777216 / 2e7), f(16777217 / 2e7));
  const expected = {
    f32: [
      [0, f(1000 / 2e7), f(16777216 / 2e7), f(16777216 / 2e7)],
      [0, f(1 / 3), 1, 1],
    ],
    f64: [
      [0, 1000 / 2e7, 16777216 / 2e7, 16777217 / 2e7],
      [0, 1 / 3, 1, 1],
    ],
  };
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Ramp.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      expected[variant.precision].map((values) => ({ thinks: [1, 2, 3, 4], gives: values.map(n) }))
    );
  }
});
