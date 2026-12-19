/**
 * Corpus case `ramp-duration-edges`. Four `ramp` call sites over twelve thinks
 * 100 ms apart, think `i` at `100 * i` ms, each reading `n % 6 > 1`, true on
 * thinks 2 to 5 and 8 to 11:
 *
 * ```
 * DO [n = n + 1]
 * DO [dur = 0.4]
 * WHEN [n < 4]  DO [dur = not a number]
 * DO [emit ( n % 6 > 1 ) ramp 0]
 * DO [emit ( n % 6 > 1 ) ramp -1]
 * DO [emit ( n % 6 > 1 ) ramp not a number]
 * DO [emit ( n % 6 > 1 ) ramp dur]
 * ```
 *
 * By `shaper-ramp-climb`:
 *
 * - With a duration of 0 or -1, every true sample gives 1, the rising one
 *   included, and every false one 0.
 * - With a duration that is not a number, every sample gives 0.
 * - `dur` is not a number on thinks 1 to 3 and 0.4 after. The rise on think 2
 *   is kept through the thinks whose duration is not a number, which give 0,
 *   so think 4 gives 0.5, 200 ms after it, and think 5 0.75. The fall on
 *   think 6 forgets it; the rise on think 8 climbs 0, 0.25, 0.5, 0.75.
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
  grouped,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, shaperSamples, traceLines } from "../mint";

const CASE_ID = "ramp-duration-edges";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { ramp } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const [n, dur] = ["n", "dur"].map((name) => numberVariable(brainDef, name));

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  appendDo(page.appendNewRule()!, dur, op(CoreOpId.Assign), literal(0.4));
  const notANumber = page.appendNewRule()!;
  appendWhen(notANumber, n, op(CoreOpId.LessThan), literal(4));
  appendDo(notANumber, dur, op(CoreOpId.Assign), tiles.notANumber);
  for (const duration of [literal(0), literal(-1), tiles.notANumber, dur]) {
    appendDo(
      page.appendNewRule()!,
      tiles.emit,
      ...grouped(environment, n, op(CoreOpId.Modulo), literal(6), op(CoreOpId.GreaterThan), literal(1)),
      ramp,
      duration
    );
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Ramp.actionId }]);

  const everyThink = Array.from({ length: 12 }, (_, index) => index + 1);
  const bits = [0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 0];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Ramp.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      [bits, bits, Array(12).fill(0), [0, 0, 0, 0.5, 0.75, 0, 0, 0, 0.25, 0.5, 0.75, 0]].map((values) => ({
        thinks: everyThink,
        gives: values.map(n),
      }))
    );
  }
});
