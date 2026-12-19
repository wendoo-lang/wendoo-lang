/**
 * Corpus case `changed-page-reentry`. Two `changed` call sites, one without
 * `by` and one with it, on a page that restarts itself and is left and
 * entered again, over nine thinks:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         DO [emit flag ( n - n % 2 ) changed]
 *         DO [emit flag ( n * 10 ) changed by 25]
 *         WHEN [n == 3]   DO [restart page]
 *         WHEN [n == 5]   DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         DO [switch page 1]
 * ```
 *
 * `n` is a brain variable, so it climbs by one on every think whichever page
 * runs: page 1 runs on thinks 1 to 5 and 7 to 9, page 2 on think 6. Page 1
 * requests its restart on think 3 and its switch on think 5; both take effect
 * on the next think. Each call site keeps its value across a page restart and
 * forgets it when the page is entered from another page.
 *
 * - The first site reads 0, 2, 2, 4, 4 on thinks 1 to 5 and 6, 8, 8 on thinks
 *   7 to 9, and gives 01010010. On think 4, the first sample after the
 *   restart, 4 differs from the 2 kept across it; a site cleared by the
 *   restart gives false there. On think 7, the first sample after the entry,
 *   it gives false, though 6 differs from the 4 kept when the page was left.
 * - The second site reads 10 to 50 and 70 to 90 with an amount of 25, and
 *   gives 00010000: from the reference 10, think 4's 40 is 30 away, the
 *   reference kept across the restart; on think 7 the entry makes 70 the
 *   reference, 30 from the 40 kept when the page was left, and gives false.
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
  coreChangedTiles,
  corePageTiles,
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

const CASE_ID = "changed-page-reentry";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { changed, by } = coreChangedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const increment = () => [n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1)];

  appendDo(firstRule, ...increment());
  appendDo(
    page.appendNewRule()!,
    tiles.emitFlag,
    ...grouped(environment, n, op(CoreOpId.Subtract), n, op(CoreOpId.Modulo), literal(2)),
    changed
  );
  appendDo(
    page.appendNewRule()!,
    tiles.emitFlag,
    ...grouped(environment, n, op(CoreOpId.Multiply), literal(10)),
    changed,
    by,
    literal(25)
  );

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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Changed.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitFlag.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.RestartPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  const pageOneThinks = [1, 2, 3, 4, 5, 7, 8, 9];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    const thinksOf = (actionId: number) =>
      [...actionCallsBySite(variant.trace, actionId).values()].map((calls) => calls.map((call) => call.think));
    assert.deepEqual(thinksOf(CoreHostActions.RestartPage.actionId), [[3]]);
    assert.deepEqual(thinksOf(CoreHostActions.SwitchPage.actionId), [[5], [6]]);

    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Changed.actionId).map((site) => ({
        thinks: site.thinks,
        args: site.args,
        gives: site.results.map(bitOf).join(""),
      })),
      [
        {
          thinks: pageOneThinks,
          args: [0, 2, 2, 4, 4, 6, 8, 8].map((input) => `${n(input)} nil`),
          gives: "01010010",
        },
        {
          thinks: pageOneThinks,
          args: [10, 20, 30, 40, 50, 70, 80, 90].map((input) => `${n(input)} ${n(25)}`),
          gives: "00010000",
        },
      ]
    );
  }
});
