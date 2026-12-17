/**
 * Corpus case `threshold-not-a-number-input`. One `threshold` call site fed
 * not-a-number while its side is false and again while it is true, over six
 * thinks:
 *
 * ```
 * WHEN [counter == 1] DO [v = not a number]
 * WHEN [counter == 2] DO [v = 50]
 * WHEN [counter == 3] DO [v = 70]
 * WHEN [counter == 4] DO [v = not a number]
 * WHEN [counter == 5] DO [v = 50]
 * WHEN [counter == 6] DO [v = 30]
 * WHEN [v threshold above 60 below 40]   DO [emit 1]
 * ```
 *
 * Not-a-number is at or above no bound and at or below none, so both checks
 * fail on it and the side holds. The site gives false, false, true, true,
 * true, false: on think 1 not-a-number holds the false side held before the
 * first sample, and the 50 of think 2, between the bounds, holds it on; on
 * think 4 not-a-number holds the true side, and the 50 of think 5 holds it on
 * until the 30 of think 6. A body that writes its rise check as "not below
 * the rise bound" goes true on think 1; one that writes its fall check as
 * "not above the fall bound" goes false on think 4.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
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

const CASE_ID = "threshold-not-a-number-input";

/** The value `v` is assigned on each think, in think order; `undefined` stands for not-a-number. */
const INPUTS = [undefined, 50, 70, undefined, 50, 30];

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { threshold, above, below } = coreThresholdTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const v = numberVariable(brainDef, "v");

  for (const [index, input] of INPUTS.entries()) {
    const setter = index === 0 ? firstRule : page.appendNewRule()!;
    const value: IBrainTileDef = input === undefined ? tiles.notANumber : literal(input);
    appendWhen(setter, tiles.counter, operatorTile(environment, CoreOpId.EqualTo), literal(index + 1));
    appendDo(setter, v, operatorTile(environment, CoreOpId.Assign), value);
  }

  const shaped = page.appendNewRule()!;
  appendWhen(shaped, v, threshold, above, literal(60), below, literal(40));
  appendDo(shaped, tiles.emit, literal(1));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Threshold.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.NotANumber.actionId },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // The site is called on every think, not-a-number included.
    const bounds = `${n(60)} ${n(40)}`;
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Threshold.actionId).map((site) => ({
        thinks: site.thinks,
        args: site.args,
        gives: site.results.map(bitOf).join(""),
      })),
      [
        {
          thinks: [1, 2, 3, 4, 5, 6],
          args: INPUTS.map((input) => `${n(input ?? Number.NaN)} ${bounds}`),
          gives: "001110",
        },
      ]
    );

    // The rule fires on the thinks its side is true.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.think)
      ),
      [[3, 4, 5]]
    );
  }
});
