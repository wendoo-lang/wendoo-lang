/**
 * Corpus case `ramp-compositions`. A `ramp` on a DO side scaled by `mapped`,
 * with arithmetic after its duration, and scaled by a product, over twelve
 * thinks 100 ms apart:
 *
 * ```
 * DO [n = n + 1]
 * DO [b = n mod 4 > 0]
 * DO [emit b ramp 0.2 mapped to 1 as 0 to 9]
 * DO [emit b ramp 0.2 * 9]
 * DO [emit 9 * b ramp 0.2]
 * ```
 *
 * Think `i` is at `100 * i` ms and `n` reads `i`. `b` is true except on
 * thinks 4, 8 and 12, so it rises on thinks 1, 5 and 9 and each run lasts
 * 200 ms.
 * The rules have no WHEN, so each `ramp` samples on every think.
 *
 * - `b ramp 0.2` gives 0, 0.5 and 1 in each run and 0 on the false thinks.
 *   `mapped to 1 as 0 to 9` follows its duration and reads its result: 0,
 *   4.5 and 9.
 * - In `b ramp 0.2 * 9` the `* 9` extends the duration, an arithmetic
 *   argument value: the climb lasts 0.2 * 9 seconds, 1.8, so it gives 0,
 *   100 / 1800 and 200 / 1800 in each run. At f32 the product and its
 *   milliseconds are each rounded to the nearest binary32 value, so the
 *   duration is 1800.0001220703125 ms there.
 * - `9 * b ramp 0.2` multiplies the ramp's result: 0, 4.5 and 9, as `mapped`
 *   gives.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  booleanVariable,
  conformanceTiles,
  coreClockValueShaperTiles,
  coreMappedTiles,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "ramp-compositions";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { ramp } = coreClockValueShaperTiles(environment);
  const { mapped, inputTo, as, outputTo } = coreMappedTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const n = numberVariable(brainDef, "n");
  const b = booleanVariable(brainDef, "b");

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  appendDo(
    page.appendNewRule()!,
    b,
    op(CoreOpId.Assign),
    n,
    op(CoreOpId.Modulo),
    literal(4),
    op(CoreOpId.GreaterThan),
    literal(0)
  );
  for (const value of [
    [b, ramp, literal(0.2), mapped, inputTo, literal(1), as, literal(0), outputTo, literal(9)],
    [b, ramp, literal(0.2), op(CoreOpId.Multiply), literal(9)],
    [literal(9), op(CoreOpId.Multiply), b, ramp, literal(0.2)],
  ]) {
    appendDo(page.appendNewRule()!, tiles.emit, ...value);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Ramp.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Mapped.actionId },
  ]);

  const everyThink = Array.from({ length: 12 }, (_, index) => index + 1);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const r = variant.precision === "f32" ? Math.fround : (value: number) => value;
    const runs = (values: number[]) => [...values, 0, ...values, 0, ...values, 0].map(n);
    const scaled = runs([0, 4.5, 9]);
    // The duration in milliseconds, computed as the VM computes it: 1800 at
    // f64, and the value nearest 1800.00007 at f32, 1800.0001220703125.
    const d = r(1000 * r(r(0.2) * 9));
    const longClimb = runs([0, r(100 / d), r(200 / d)]);

    // One entry per `ramp` call site, in authoring order.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Ramp.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      [
        { thinks: everyThink, gives: runs([0, 0.5, 1]) },
        { thinks: everyThink, gives: longClimb },
        { thinks: everyThink, gives: runs([0, 0.5, 1]) },
      ]
    );
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Mapped.actionId).map((site) => site.results),
      [scaled]
    );

    // One entry per `emit` call site, in authoring order: its argument on each think.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.args)
      ),
      [scaled, longClimb, scaled]
    );
  }
});
