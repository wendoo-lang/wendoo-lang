/**
 * Corpus case `ramp-presence-and-page-reentry`. Four `ramp` call sites on a
 * page that restarts itself and is left and entered again, over nine thinks
 * 100 ms apart, think `i` at `100 * i` ms:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         DO [emit ( n > 0 ) ramp 0.8]
 *         DO [emit signal period 1 ramp 0.4]
 *         DO [emit ( 0 + signal period 1 ) ramp 0.4]
 *         DO [emit ( 1 + signal period 2 ) ramp -1]
 *         WHEN [n == 3]   DO [restart page]
 *         WHEN [n == 5]   DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         DO [switch page 1]
 * ```
 *
 * Page 1 runs on thinks 1 to 5 and 7 to 9, page 2 on think 6; the restart
 * requested on think 3 and the switch on think 5 take effect on the next
 * think. The kept rise survives the restart and is forgotten on the entry
 * (`shaper-ramp-reset`).
 *
 * - `n > 0` is true on every think: the climb starts on think 1 and goes on
 *   across the restart, 0.125 a think; the entry on think 7 starts it again.
 * - `signal period 1` delivers the falsy number 0 on every think. As a bare
 *   presence-gated sensor its bit is its presence (`shaper-bit-reader-presence`),
 *   true, so it climbs 0.25 a think to exactly 1 on think 5. Added to 0, the
 *   bit is the truthiness of the sum 0, false, so it gives 0 throughout.
 * - `1 + signal period 2` is 1 on the even thinks and nothing on the odd ones.
 *   `ramp` is called on every think, nothing reading false: with a duration of
 *   -1 it gives 1 on the even thinks and 0 on the odd ones.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendPage,
  appendWhen,
  conformanceTiles,
  coreClockValueShaperTiles,
  corePageTiles,
  grouped,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, shaperSamples, traceLines } from "../mint";

const CASE_ID = "ramp-presence-and-page-reentry";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { ramp } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const increment = () => [n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1)];

  appendDo(firstRule, ...increment());
  for (const [operand, duration] of [
    [grouped(environment, n, op(CoreOpId.GreaterThan), literal(0)), 0.8],
    [[tiles.signal, tiles.period, literal(1)], 0.4],
    [grouped(environment, literal(0), op(CoreOpId.Add), tiles.signal, tiles.period, literal(1)), 0.4],
    [grouped(environment, literal(1), op(CoreOpId.Add), tiles.signal, tiles.period, literal(2)), -1],
  ] as const) {
    appendDo(page.appendNewRule()!, tiles.emit, ...operand, ramp, literal(duration));
  }

  const restart = page.appendNewRule()!;
  appendWhen(restart, n, op(CoreOpId.EqualTo), literal(3));
  appendDo(restart, pageTiles.restartPage);

  const leave = page.appendNewRule()!;
  appendWhen(leave, n, op(CoreOpId.EqualTo), literal(5));
  appendDo(leave, pageTiles.switchPage, literal(2));

  const second = appendPage(brainDef);
  appendDo(second.firstRule, ...increment());
  appendDo(second.page.appendNewRule()!, pageTiles.switchPage, literal(1));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Ramp.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.RestartPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  const pageOneThinks = [1, 2, 3, 4, 5, 7, 8, 9];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Ramp.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      [
        [0, 0.125, 0.25, 0.375, 0.5, 0, 0.125, 0.25],
        [0, 0.25, 0.5, 0.75, 1, 0, 0.25, 0.5],
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 1, 0, 1, 0, 0, 1, 0],
      ].map((values) => ({ thinks: pageOneThinks, gives: values.map(n) }))
    );
  }
});
