/**
 * Corpus case `threshold-derived-fall-bound`. Three `threshold` call sites
 * whose fall bound is left out, each fed three literal inputs, over three
 * thinks:
 *
 * ```
 * WHEN [counter == 1] DO [y = 3]
 *   DO [z = 0.5]
 *   DO [w = -3]
 * WHEN [counter == 2] DO [y = 2.8]
 *   DO [z = 0.47]
 *   DO [w = -3.1]
 * WHEN [counter == 3] DO [y = 2.7]
 *   DO [z = 0.45]
 *   DO [w = -3.3]
 * WHEN [y threshold above 3]    DO [emit 1]
 * WHEN [z threshold]            DO [emit 2]
 * WHEN [w threshold above -3]   DO [emit 3]
 * ```
 *
 * A fall bound left out is derived from the rise bound as
 * `round(rise - round(abs(rise) / 10))`, where `round` is the profile's
 * rounding: none at f64, to the nearest binary32 value at f32. A rise bound
 * left out is 0.5. So the bands run from 3 down to 2.7, from 0.5 down to 0.45,
 * and from -3 down to -3.3. Each site goes true on its first input, at the
 * rise bound; holds true on its second, between the bounds; and falls on its
 * third, exactly at the derived bound, so all three give true, true, false.
 *
 * The inputs are literals, which a 32-bit profile reads as the nearest
 * binary32 value, so the f32 variant compares against the bound a binary32
 * body derives. The pair 3 and 2.7 is chosen for it: at f32 the derived bound
 * is the binary32 2.7 the literal reads as, while a body that does not round
 * the two steps, or that multiplies the rise bound by 0.9, gets a bound below
 * that value, and its third sample holds true. The negative rise bound pins
 * the magnitude: a body that subtracts a tenth of the signed bound gets -2.7,
 * and its second sample, -3.1, already falls.
 *
 * The setter rules run before the shaped rules on each think, so each site
 * reads the value its think assigned.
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
  coreThresholdTiles,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  bitOf,
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "threshold-derived-fall-bound";

/** The value each of `y`, `z` and `w` is assigned on each think, one row per think. */
const INPUTS = [
  [3, 0.5, -3],
  [2.8, 0.47, -3.1],
  [2.7, 0.45, -3.3],
];

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { threshold, above } = coreThresholdTiles(environment);
  const equal = operatorTile(environment, CoreOpId.EqualTo);
  const assign = operatorTile(environment, CoreOpId.Assign);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const [y, z, w] = [numberVariable(brainDef, "y"), numberVariable(brainDef, "z"), numberVariable(brainDef, "w")];

  for (const [index, [toY, toZ, toW]] of INPUTS.entries()) {
    const setter = index === 0 ? firstRule : page.appendNewRule()!;
    appendWhen(setter, tiles.counter, equal, literal(index + 1));
    appendDo(setter, y, assign, literal(toY!));
    appendDo(setter.appendNewRule(), z, assign, literal(toZ!));
    appendDo(setter.appendNewRule(), w, assign, literal(toW!));
  }

  const positive = page.appendNewRule()!;
  appendWhen(positive, y, threshold, above, literal(3));
  appendDo(positive, tiles.emit, literal(1));

  const defaults = page.appendNewRule()!;
  appendWhen(defaults, z, threshold);
  appendDo(defaults, tiles.emit, literal(2));

  const negative = page.appendNewRule()!;
  appendWhen(negative, w, threshold, above, literal(-3));
  appendDo(negative, tiles.emit, literal(3));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Threshold.actionId }]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Threshold.actionId);

    // Each site reads its variable and its rise bound, nil where left out;
    // the fall bound is left out at every site.
    const rises = [n(3), "nil", n(-3)];
    assert.deepEqual(
      samples.map((site) => site.args),
      rises.map((rise, column) => INPUTS.map((row) => `${n(row[column]!)} ${rise} nil`))
    );

    // One entry per `threshold` call site, in authoring order.
    const thinks = [1, 2, 3];
    assert.deepEqual(
      samples.map((site) => ({ thinks: site.thinks, gives: site.results.map(bitOf).join("") })),
      [
        { thinks, gives: "110" },
        { thinks, gives: "110" },
        { thinks, gives: "110" },
      ]
    );

    // Each shaped rule fires on its first two thinks alone.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.think)
      ),
      [
        [1, 2],
        [1, 2],
        [1, 2],
      ]
    );
  }
});
