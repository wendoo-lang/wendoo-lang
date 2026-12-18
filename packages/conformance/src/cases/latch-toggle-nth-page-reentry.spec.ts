/**
 * Corpus case `latch-toggle-nth-page-reentry`. A `latch`, two `toggle` and
 * two `nth` on a page that restarts itself and is left and entered again,
 * over fifteen thinks:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         WHEN [n == 2 latch]          DO [emit when]
 *         WHEN [n > 2 toggle]          DO [emit when]
 *         WHEN [n != 2 toggle]         DO [emit when]
 *         WHEN [n mod 3 != 2 nth 3]    DO [emit when]
 *         WHEN [n mod 2 == 0 nth]      DO [emit when]
 *         WHEN [n == 3]                DO [restart page]
 *         WHEN [n == 7]                DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         DO [switch page 1]
 * ```
 *
 * `n` is a brain variable, so it reads the think's ordinal whichever page
 * runs: page 1 runs on thinks 1 to 7 and 9 to 15, page 2 on think 8. Page 1
 * requests its restart on think 3 and its switch on think 7; both take effect
 * on the next think. Each shaper keeps all of its state across the restart
 * and resets all of it when the page is entered from another page: the held
 * bit of `latch` to false, the held bit and the bit before of `toggle` to
 * false, the count of `nth` to 0 and its bit before to false. The signals are
 * chosen so that a restart that cleared any one field, or both, and an entry
 * that left any one standing, or both, change a sample.
 *
 * - `latch` holds from think 2 through the restart, which would let go on
 *   think 4 if it cleared the held bit, and lets go on the entry: `n == 2` is
 *   false from think 9 on.
 * - `n > 2` is false on thinks 1 and 2 and true from think 3: its `toggle`
 *   turns on at think 3 and stays on through the restart and the entry. A
 *   restart that cleared the held bit turns it off on think 4, and one that
 *   cleared the bit before reads think 4 as a rise and flips it off. On the
 *   entry the bit is true and was true when the page was left: an entry that
 *   reset the bit before alone flips the held bit off on think 9, and one
 *   that reset the held bit alone leaves it off.
 * - `n != 2` is false on think 2 alone: its `toggle` is on at think 1 and off
 *   from the rise on think 3, through the restart and to the switch. A restart
 *   that cleared the bit before, or both fields, reads think 4 as a rise and
 *   turns it on. On the entry it turns on, a true first bit being a rise; an
 *   entry that reset neither field, or the held bit alone, leaves it off.
 * - `n mod 3 != 2` rises on thinks 1, 3 and 6 and is held on 4 and 7, so `nth
 *   3` fires on think 6, its third rise, with the count at 2 and the bit true
 *   across the restart. A restart that cleared the count, or both fields,
 *   would not fire there, and one that cleared the bit before would count
 *   think 4 and fire on it. The entry starts the count again: think 9 is the
 *   first rise and think 15 the third. An entry that left the bit before
 *   standing, alone or with the count, reads think 9 as no rise and does not
 *   fire on think 15.
 * - `n mod 2 == 0` rises on every even think: `nth` fires on thinks 4 and 12,
 *   the 2nd rise of each visit. A restart that cleared the count would fire on
 *   think 6 instead of 4, and an entry that left the count at 1, as think 6
 *   left it, would fire on think 10.
 *
 * DO reads `true`, the signal's value, on a firing think whose bit is true,
 * and nil on the ones `latch` or `toggle` holds after the bit fell.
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
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "latch-toggle-nth-page-reentry";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { latch, toggle, nth } = coreBitShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const increment = () => [n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1)];
  const nMod = (divisor: number) => [n, op(CoreOpId.Modulo), literal(divisor)];

  appendDo(firstRule, ...increment());

  for (const when of [
    [n, op(CoreOpId.EqualTo), literal(2), latch],
    [n, op(CoreOpId.GreaterThan), literal(2), toggle],
    [n, op(CoreOpId.NotEqualTo), literal(2), toggle],
    [...nMod(3), op(CoreOpId.NotEqualTo), literal(2), nth, literal(3)],
    [...nMod(2), op(CoreOpId.EqualTo), literal(0), nth],
  ]) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, tiles.emitWhen);
  }

  const restart = page.appendNewRule()!;
  appendWhen(restart, n, op(CoreOpId.EqualTo), literal(3));
  appendDo(restart, pageTiles.restartPage);

  const leave = page.appendNewRule()!;
  appendWhen(leave, n, op(CoreOpId.EqualTo), literal(7));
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Latch.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Toggle.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Nth.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.RestartPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  const pageOne = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // The restart is requested on think 3, the switch away on think 7 and the
    // switch back on think 8.
    const thinksOf = (actionId: number) =>
      [...actionCallsBySite(variant.trace, actionId).values()].map((calls) => calls.map((call) => call.think));
    assert.deepEqual(thinksOf(CoreHostActions.RestartPage.actionId), [[3]]);
    assert.deepEqual(thinksOf(CoreHostActions.SwitchPage.actionId), [[7], [8]]);

    // Each entry's bits run over page 1's thinks: 1 to 7, then 9 to 15.
    const samples = (reads: string, gives: string) => ({ thinks: pageOne, reads, gives });
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Latch.actionId), [
      samples("01000000000000", "01111110000000"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Toggle.actionId), [
      samples("00111111111111", "00111111111111"),
      samples("10111111111111", "11000001111111"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Nth.actionId), [
      samples("10110111101101", "00000100000001"),
      samples("01010100101010", "00010000001000"),
    ]);

    // One entry per `emit when` call site, in authoring order.
    const result = (thinks: number[], trueOn: number[]) =>
      thinks.map((think) => [think, trueOn.includes(think) ? "bool 1" : "nil"]);
    const fromThree = pageOne.filter((think) => think >= 3);
    const afterEntry = pageOne.filter((think) => think >= 9);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        result([2, 3, 4, 5, 6, 7], [2]),
        result(fromThree, fromThree),
        result([1, 2, ...afterEntry], [1, ...afterEntry]),
        result([6, 15], [6, 15]),
        result([4, 12], [4, 12]),
      ]
    );
  }
});
