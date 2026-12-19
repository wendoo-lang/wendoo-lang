/**
 * Corpus case `smoothed-single-precision`. Two `smoothed` call sites whose
 * lines the profile's rounding decides, over five thinks at 100, 200, 1200,
 * 16777416 and 16777417 ms:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n == 2]  DO [x = 1]
 * WHEN [n == 2]  DO [y = 7]
 * DO [emit x smoothed 20000]
 * DO [emit y smoothed 3]
 * ```
 *
 * Think 2's step starts each line at 200 ms (`shaper-smoothed-line`), from 0.
 *
 * - The line 0 to 1 over 20000 seconds, 2e7 ms, gives r(e / 2e7) with
 *   e = r(t - 200): 1000 ms on think 3, 16777216 on think 4 and 16777217 on
 *   think 5. At f32, 16777217 rounds to 16777216, so think 5 gives what think 4
 *   gave; dividing the unrounded time gives the f32 number next to it. At f64
 *   think 5 gives 16777217 / 2e7.
 * - The line 0 to 7 over 3 seconds gives r(7 * r(1000 / 3000)) on think 3:
 *   r(7 * r(1 / 3)) at f32, and 7 exactly from think 4 on.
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
  appendWhen,
  conformanceTiles,
  coreClockValueShaperTiles,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, shaperSamples, traceLines } from "../mint";

const CASE_ID = "smoothed-single-precision";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { smoothed } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const [n, x, y] = ["n", "x", "y"].map((name) => numberVariable(brainDef, name));

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  for (const [variable, value] of [
    [x, 1],
    [y, 7],
  ] as const) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, n, op(CoreOpId.EqualTo), literal(2));
    appendDo(rule, variable, op(CoreOpId.Assign), literal(value));
  }
  appendDo(page.appendNewRule()!, tiles.emit, x, smoothed, literal(20000));
  appendDo(page.appendNewRule()!, tiles.emit, y, smoothed, literal(3));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Smoothed.actionId }]);

  const f = Math.fround;
  assert.notEqual(f(16777216 / 2e7), f(16777217 / 2e7));
  const expected = {
    f32: [
      [0, 0, f(1000 / 2e7), f(16777216 / 2e7), f(16777216 / 2e7)],
      [0, 0, f(7 * f(1 / 3)), 7, 7],
    ],
    f64: [
      [0, 0, 1000 / 2e7, 16777216 / 2e7, 16777217 / 2e7],
      [0, 0, 7 * (1 / 3), 7, 7],
    ],
  };
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Smoothed.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      expected[variant.precision].map((values) => ({ thinks: [1, 2, 3, 4, 5], gives: values.map(n) }))
    );
  }
});
