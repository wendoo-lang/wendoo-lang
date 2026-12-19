/**
 * Corpus case `smoothed-straight-line`. Four `smoothed` call sites over
 * fourteen thinks 100 ms apart, think `i` at `100 * i` ms:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n == 1]  DO [y = -3]
 * WHEN [n == 2]  DO [x = 8]
 * WHEN [n == 2]  DO [y = 0.3]
 * WHEN [n == 6]  DO [x = 0]
 * DO [emit x smoothed 0.8]
 * DO [emit y smoothed 0.2]
 * DO [emit ( counter % 2 * 8 ) smoothed 0.4]
 * DO [emit x smoothed]
 * ```
 *
 * The call site keeps a line `{from, to, since}`; its value at `t` is, with
 * `e = r(t - since)`, `to` when `e >= d`, else
 * `r(from + r(r(to - from) * r(e / d)))` (`shaper-smoothed-line`).
 *
 * - `x smoothed 0.8` reads 0, then 8 from think 2, then 0 from think 6. Think
 *   1 is a first sample and gives 0. Think 2's step starts the line 0 to 8 at
 *   200 ms and gives where the output stands, 0; it climbs by 1 a think. Think
 *   6's step comes mid-line, at 4, and starts the line 4 to 0 there: 3.5, 3,
 *   ... and exactly 0 on think 14, 800 ms after the step.
 * - `y smoothed 0.2` steps from -3 to 0.3 on think 2 and gives exactly 0.3 on
 *   think 4. Computing the line at the arrival gives -3 + r(0.3 - -3), which
 *   rounds short of 0.3 at either precision.
 * - `( counter % 2 * 8 ) smoothed 0.4` reads 8 and 0 in turn: every sample
 *   starts a line from where the output stands toward the input, and the
 *   output moves a quarter of the way to the input before each sample.
 * - `x smoothed`, its duration left out, is 0.5 seconds: 500 ms after think 6's
 *   step it gives exactly 0 on think 11.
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

const CASE_ID = "smoothed-straight-line";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { smoothed } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const [n, x, y] = ["n", "x", "y"].map((name) => numberVariable(brainDef, name));

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  for (const [at, variable, value] of [
    [1, y, -3],
    [2, x, 8],
    [2, y, 0.3],
    [6, x, 0],
  ] as const) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, n, op(CoreOpId.EqualTo), literal(at));
    appendDo(rule, variable, op(CoreOpId.Assign), literal(value));
  }
  appendDo(page.appendNewRule()!, tiles.emit, x, smoothed, literal(0.8));
  appendDo(page.appendNewRule()!, tiles.emit, y, smoothed, literal(0.2));
  appendDo(
    page.appendNewRule()!,
    tiles.emit,
    ...grouped(environment, tiles.counter, op(CoreOpId.Modulo), literal(2), op(CoreOpId.Multiply), literal(8)),
    smoothed,
    literal(0.4)
  );
  appendDo(page.appendNewRule()!, tiles.emit, x, smoothed);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Smoothed.actionId }]);

  const everyThink = Array.from({ length: 14 }, (_, index) => index + 1);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const r = variant.precision === "f32" ? Math.fround : (value: number) => value;
    /** The value at `e` ms of the line from `from` to `to` over `d` ms. */
    const lineAt = (from: number, to: number, e: number, d: number) =>
      e >= d ? to : r(from + r(r(to - from) * r(e / d)));
    const [minus3, point3] = [r(-3), r(0.3)];
    assert.notEqual(r(minus3 + r(point3 - minus3)), point3);

    // The alternating site: from 8, each sample a line from the output toward the input before it.
    const alternating = [8];
    let [from, to] = [8, 8];
    for (let think = 2; think <= 14; think++) {
      const value = lineAt(from, to, 100, 400);
      alternating.push(value);
      [from, to] = [value, (think % 2) * 8];
    }

    const expected = [
      [0, 0, 1, 2, 3, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5, 0],
      [minus3, minus3, lineAt(minus3, point3, 100, 200), point3, ...Array(10).fill(point3)],
      alternating,
      [
        0,
        0,
        lineAt(0, 8, 100, 500),
        lineAt(0, 8, 200, 500),
        lineAt(0, 8, 300, 500),
        lineAt(0, 8, 400, 500),
        ...[100, 200, 300, 400].map((e) => lineAt(lineAt(0, 8, 400, 500), 0, e, 500)),
        0,
        0,
        0,
        0,
      ],
    ];
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Smoothed.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      expected.map((values) => ({ thinks: everyThink, gives: values.map(n) }))
    );
  }
});
