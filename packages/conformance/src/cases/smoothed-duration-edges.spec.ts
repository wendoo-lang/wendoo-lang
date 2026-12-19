/**
 * Corpus case `smoothed-duration-edges`. Four `smoothed` call sites over six
 * thinks 100 ms apart, think `i` at `100 * i` ms:
 *
 * ```
 * DO [n = n + 1]
 * DO [dur = 0.4]
 * WHEN [n == 3]  DO [dur = not a number]
 * WHEN [n == 2]  DO [x = 5]
 * WHEN [n == 4]  DO [x = 7]
 * DO [emit x smoothed 0]
 * DO [emit x smoothed -1]
 * DO [emit x smoothed not a number]
 * DO [emit x smoothed dur]
 * ```
 *
 * `x` reads 0, 5, 5, 7, 7, 7 (`shaper-smoothed-line`):
 *
 * - With a duration of 0 or -1, every line has arrived by the next sample, and
 *   a sample whose input differs from the line's end gives the input itself:
 *   the input passes through.
 * - With a duration that is not a number, every sample starts the line at its
 *   input and gives it.
 * - `dur` is 0.4 but on think 3. Think 2's step starts the line 0 to 5 and
 *   gives 0; think 3's duration is not a number, so it starts the line at 5
 *   and gives 5; think 4's step starts the line 5 to 7, from where think 3
 *   left it, and gives 5; then 5.5 and 6. The line 0 to 5 kept through think 3
 *   would give 2.5 on think 4.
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

const CASE_ID = "smoothed-duration-edges";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { smoothed } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const [n, x, dur] = ["n", "x", "dur"].map((name) => numberVariable(brainDef, name));

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  appendDo(page.appendNewRule()!, dur, op(CoreOpId.Assign), literal(0.4));
  const notANumber = page.appendNewRule()!;
  appendWhen(notANumber, n, op(CoreOpId.EqualTo), literal(3));
  appendDo(notANumber, dur, op(CoreOpId.Assign), tiles.notANumber);
  for (const [at, value] of [
    [2, 5],
    [4, 7],
  ] as const) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, n, op(CoreOpId.EqualTo), literal(at));
    appendDo(rule, x, op(CoreOpId.Assign), literal(value));
  }
  for (const duration of [literal(0), literal(-1), tiles.notANumber, dur]) {
    appendDo(page.appendNewRule()!, tiles.emit, x, smoothed, duration);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Smoothed.actionId }]);

  const everyThink = [1, 2, 3, 4, 5, 6];
  const passed = [0, 5, 5, 7, 7, 7];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Smoothed.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      [passed, passed, passed, [0, 0, 5, 5, 5.5, 6]].map((values) => ({ thinks: everyThink, gives: values.map(n) }))
    );
  }
});
