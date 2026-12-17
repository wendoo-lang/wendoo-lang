/**
 * Corpus case `threshold-count-page-reentry`. A `threshold` and a `count` on a
 * page that restarts itself and is left and entered again, over nine thinks:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         WHEN [( 20 - n ) threshold above 19 below 2]   DO [emit 1]
 *         DO [emit ( n != 2 ) count]
 *         WHEN [n == 3]                                  DO [restart page]
 *         WHEN [n == 5]                                  DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         DO [switch page 1]
 * ```
 *
 * `n` is a brain variable, so it climbs by one on every think whichever page
 * runs: page 1 runs on thinks 1 to 5 and 7 to 9, page 2 on think 6. Page 1
 * requests its restart on think 3 and its switch on think 5; both take effect
 * on the next think. Both shapers keep their state per call site across a page
 * restart, and start it again when the page is entered from another page.
 *
 * - `threshold` reads 19 on think 1, at its rise bound, and goes true. It
 *   holds true on 18 to 15, between the bounds, through the restart: on think
 *   4 a side reset by the restart would read 16 as false. On think 7, the first
 *   sample after the page is entered again, its input, 13, lies between the
 *   bounds, and the side held before the first sample is false, so it gives
 *   false and holds false on 12 and 11.
 * - `count` reads the bit of `n != 2`, false on think 2 alone. It counts 1, 1,
 *   2, 2, 2 on thinks 1 to 5: its bit is true on think 3, the last sample
 *   before the restart, and on think 4, the first after it, so the count stays
 *   2 there; a restart that cleared the count, the previous bit, or both would
 *   give 0, 3 or 1. On think 7 its bit is true, as it was on think 5 when the
 *   page was left; the bit before the first sample after an entry counts as
 *   false, so the count starts again at 1 and stays 1 while the bit stays true.
 *
 * A restart or switch request cancels the page's rules that have not run yet
 * on the think it is made, so the rules making them come last; the restarted
 * or entered page runs on the next think.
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
  coreCountTile,
  corePageTiles,
  coreThresholdTiles,
  grouped,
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

const CASE_ID = "threshold-count-page-reentry";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { threshold, above, below } = coreThresholdTiles(environment);
  const count = coreCountTile(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const increment = () => [n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1)];

  appendDo(firstRule, ...increment());

  const shaped = page.appendNewRule()!;
  appendWhen(
    shaped,
    ...grouped(environment, literal(20), op(CoreOpId.Subtract), n),
    threshold,
    above,
    literal(19),
    below,
    literal(2)
  );
  appendDo(shaped, tiles.emit, literal(1));

  appendDo(page.appendNewRule()!, tiles.emit, ...grouped(environment, n, op(CoreOpId.NotEqualTo), literal(2)), count);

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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Threshold.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Count.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.RestartPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  const pageOneThinks = [1, 2, 3, 4, 5, 7, 8, 9];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // The restart is requested on think 3, the switch away on think 5 and the
    // switch back on think 6.
    const thinksOf = (actionId: number) =>
      [...actionCallsBySite(variant.trace, actionId).values()].map((calls) => calls.map((call) => call.think));
    assert.deepEqual(thinksOf(CoreHostActions.RestartPage.actionId), [[3]]);
    assert.deepEqual(thinksOf(CoreHostActions.SwitchPage.actionId), [[5], [6]]);

    // `threshold` holds across the restart and starts false on the entry.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Threshold.actionId).map((site) => ({
        thinks: site.thinks,
        args: site.args,
        gives: site.results.map(bitOf).join(""),
      })),
      [
        {
          thinks: pageOneThinks,
          args: [19, 18, 17, 16, 15, 13, 12, 11].map((input) => `${n(input)} ${n(19)} ${n(2)}`),
          gives: "11111000",
        },
      ]
    );

    // `count` keeps its count across the restart and starts again on the entry.
    const counts = [1, 1, 2, 2, 2, 1, 1, 1].map(n);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Count.actionId).map((site) => ({
        thinks: site.thinks,
        reads: site.args.map(bitOf).join(""),
        gives: site.results,
      })),
      [{ thinks: pageOneThinks, reads: "10111111", gives: counts }]
    );

    // One entry per `emit` call site: the thinks it runs on and its argument.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) => ({
        thinks: calls.map((call) => call.think),
        args: calls.map((call) => call.args),
      })),
      [
        { thinks: [1, 2, 3, 4, 5], args: [1, 2, 3, 4, 5].map(() => n(1)) },
        { thinks: pageOneThinks, args: counts },
      ]
    );
  }
});
