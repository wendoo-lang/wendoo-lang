/**
 * Corpus case `timing-shapers-page-reentry`. A `sustained`, a `linger` and a
 * `cooldown` on a page that restarts itself and is left and entered again,
 * over ten thinks 100 ms apart:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         WHEN [n sustained 0.3]       DO [emit when]
 *         WHEN [n == 3 linger 0.5]     DO [emit when]
 *         WHEN [n cooldown]            DO [emit when]
 *         WHEN [n == 3]                DO [restart page]
 *         WHEN [n == 5]                DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         DO [switch page 1]
 * ```
 *
 * `n` is a brain variable, so it reads the think's ordinal whichever page
 * runs, and think `i` is at `100 * i` ms: page 1 runs on thinks 1 to 5 and 7
 * to 10, page 2 on think 6. Page 1 requests its restart on think 3 and its
 * switch on think 5; both take effect on the next think. Each shaper keeps
 * its time across the restart and forgets it when the page is entered from
 * another page: the start of the run of `sustained`, the last true sample of
 * `linger`, the last passed sample of `cooldown`.
 *
 * - `sustained 0.3`: the run that begins on think 1 has lasted 300 ms on think
 *   4, through the restart, and gives true there; a restart that ended the run
 *   would begin another there. After the entry the run begins again on
 *   think 7 and gives true on think 10.
 * - `linger 0.5`: think 3's true sample keeps it true on thinks 4 and 5,
 *   through the restart; on think 7 it would be in the window, 400 ms
 *   after, but the entry has forgotten it and the false sample gives false.
 * - `cooldown`, 1 second: think 1 passes, and thinks 2 to 5 are held back,
 *   think 4 across the restart. The entry forgets the passed sample, so think 7
 *   passes, though only 600 ms after think 1.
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
  coreBitShaperTiles,
  corePageTiles,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  bitShaperSamples,
  mintCase,
  numberToken,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "timing-shapers-page-reentry";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { sustained, linger, cooldown } = coreBitShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const increment = () => [n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1)];

  appendDo(firstRule, ...increment());

  for (const when of [
    [n, sustained, literal(0.3)],
    [n, op(CoreOpId.EqualTo), literal(3), linger, literal(0.5)],
    [n, cooldown],
  ]) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, tiles.emitWhen);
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Sustained.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Linger.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Cooldown.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.RestartPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  const pageOne = [1, 2, 3, 4, 5, 7, 8, 9, 10];
  const samples = (reads: string, gives: string) => ({ thinks: pageOne, reads, gives });
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const num = (value: number) => numberToken(value, variant.precision);

    const thinksOf = (actionId: number) =>
      [...actionCallsBySite(variant.trace, actionId).values()].map((calls) => calls.map((call) => call.think));
    assert.deepEqual(thinksOf(CoreHostActions.RestartPage.actionId), [[3]]);
    assert.deepEqual(thinksOf(CoreHostActions.SwitchPage.actionId), [[5], [6]]);

    // Each entry's bits run over page 1's thinks: 1 to 5, then 7 to 10.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      samples("111111111", "000110001"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Linger.actionId), [
      samples("001000000", "001110000"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Cooldown.actionId), [
      samples("111111111", "100001000"),
    ]);

    // One entry per `emit when` call site, in authoring order.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [4, 5, 10].map((think) => [think, num(think)]),
        [
          [3, "bool 1"],
          [4, "nil"],
          [5, "nil"],
        ],
        [1, 7].map((think) => [think, num(think)]),
      ]
    );
  }
});
