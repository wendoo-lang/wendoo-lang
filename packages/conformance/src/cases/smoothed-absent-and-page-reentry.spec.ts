/**
 * Corpus case `smoothed-absent-and-page-reentry`. Two `smoothed` call sites,
 * one whose input is nothing on the odd thinks, on a page that restarts itself
 * and is left and entered again, over ten thinks 100 ms apart, think `i` at
 * `100 * i` ms:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         DO [emit ( n * 10 ) smoothed 0.4]
 *         DO [emit ( n * 10 + signal period 2 ) smoothed 0.4]
 *         WHEN [n == 3]   DO [restart page]
 *         WHEN [n == 6]   DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         DO [switch page 1]
 * ```
 *
 * `n` climbs by one on every think whichever page runs: page 1 runs on thinks
 * 1 to 6 and 8 to 10, page 2 on think 7. Page 1 requests its restart on think
 * 3 and its switch on think 6; both take effect on the next think. The line a
 * call site keeps survives the restart and is cleared on the entry
 * (`shaper-smoothed-reset`).
 *
 * - The first site reads `10 * n`, a new input on every sample, so each sample
 *   starts a line from where the output stands toward its input. Think 4, the
 *   first sample after the restart, goes on from the line think 3 started; a
 *   site cleared by the restart gives 40 there. Think 8, the first sample after
 *   the entry, gives its input 80.
 * - `signal period 2` delivers the number 0 on the even thinks and nothing on
 *   the odd ones, so the second site is not called on the odd thinks
 *   (`shaper-value-reader-absent`) and its line waits, its clock running on:
 *   think 4 reads the line think 2 started 200 ms before, and think 6 the line
 *   think 4 started, halfway along it. Think 8 is the first sample after the
 *   entry and gives 80.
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

const CASE_ID = "smoothed-absent-and-page-reentry";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { smoothed } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const increment = () => [n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1)];

  appendDo(firstRule, ...increment());
  appendDo(
    page.appendNewRule()!,
    tiles.emit,
    ...grouped(environment, n, op(CoreOpId.Multiply), literal(10)),
    smoothed,
    literal(0.4)
  );
  appendDo(
    page.appendNewRule()!,
    tiles.emit,
    ...grouped(
      environment,
      n,
      op(CoreOpId.Multiply),
      literal(10),
      op(CoreOpId.Add),
      tiles.signal,
      tiles.period,
      literal(2)
    ),
    smoothed,
    literal(0.4)
  );

  const restart = page.appendNewRule()!;
  appendWhen(restart, n, op(CoreOpId.EqualTo), literal(3));
  appendDo(restart, pageTiles.restartPage);

  const leave = page.appendNewRule()!;
  appendWhen(leave, n, op(CoreOpId.EqualTo), literal(6));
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Smoothed.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.RestartPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const r = variant.precision === "f32" ? Math.fround : (value: number) => value;
    /** The value at `e` ms of the line from `from` to `to` over 400 ms. */
    const lineAt = (from: number, to: number, e: number) => (e >= 400 ? to : r(from + r(r(to - from) * r(e / 400))));

    // The first site: a first sample on thinks 1 and 8, and on every other a
    // line from the output toward the input before, 100 ms along.
    const first: number[] = [];
    let [from, to] = [0, 0];
    for (const think of [1, 2, 3, 4, 5, 6, 8, 9, 10]) {
      const value = think === 1 || think === 8 ? 10 * think : lineAt(from, to, 100);
      first.push(value);
      [from, to] = [value, 10 * think];
    }
    const second = [20, 20, lineAt(20, 40, 200), 80, 80];
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Smoothed.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      [
        { thinks: [1, 2, 3, 4, 5, 6, 8, 9, 10], gives: first.map(n) },
        { thinks: [2, 4, 6, 8, 10], gives: second.map(n) },
      ]
    );
    assert.equal(first[3], lineAt(12.5, 30, 100));
  }
});
