/**
 * Corpus case `smoothed-not-a-number-input`. One `smoothed` call site over
 * seven thinks 100 ms apart, think `i` at `100 * i` ms:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n == 1]  DO [x = 4]
 * WHEN [n == 2]  DO [x = not a number]
 * WHEN [n == 4]  DO [x = 6]
 * WHEN [n == 6]  DO [x = 8]
 * DO [emit x smoothed 1]
 * ```
 *
 * `x` reads 4, not-a-number on thinks 2 and 3, 6 on thinks 4 and 5, then 8
 * (`shaper-smoothed-line`):
 *
 * - Think 1 is a first sample and gives 4.
 * - Think 2's not-a-number is not the same number as the line's end 4, so it
 *   starts a line from 4 toward not-a-number and gives 4.
 * - On think 3 that line's value is not-a-number: the sample starts the line
 *   at its input and gives it, not-a-number.
 * - On think 4 the line's value is not-a-number again, so 6 starts the line at
 *   6 and gives 6: one bad reading does not stick. Think 5 gives 6.
 * - Think 6's step starts the line 6 to 8 and gives 6; think 7 gives 6.2.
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

const CASE_ID = "smoothed-not-a-number-input";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { smoothed } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const [n, x] = ["n", "x"].map((name) => numberVariable(brainDef, name));

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  for (const [at, value] of [
    [1, literal(4)],
    [2, tiles.notANumber],
    [4, literal(6)],
    [6, literal(8)],
  ] as const) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, n, op(CoreOpId.EqualTo), literal(at));
    appendDo(rule, x, op(CoreOpId.Assign), value);
  }
  appendDo(page.appendNewRule()!, tiles.emit, x, smoothed, literal(1));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Smoothed.actionId }]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const r = variant.precision === "f32" ? Math.fround : (value: number) => value;
    const [site] = shaperSamples(variant.trace, CoreHostActions.Smoothed.actionId);
    assert.deepEqual(site.thinks, [1, 2, 3, 4, 5, 6, 7]);
    // The input on think 2 and the result on think 3 are the same not-a-number token.
    const notANumber = site.args[1].split(" ").slice(0, 2).join(" ");
    assert.equal(site.results[2], notANumber);
    assert.deepEqual(
      [...site.results.slice(0, 2), ...site.results.slice(3)],
      [4, 4, 6, 6, 6, r(6 + r(r(8 - 6) * r(100 / 1000)))].map(n)
    );
  }
});
