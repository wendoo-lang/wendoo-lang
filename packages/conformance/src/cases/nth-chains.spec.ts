/**
 * Corpus case `nth-chains`. The core `nth` shaper beside `once`, twice in one
 * chain, after a bare presence-gated sensor and in a child rule, over eighteen
 * thinks:
 *
 * ```
 * WHEN [counter mod 3 once nth]     DO [emit when]
 * WHEN [counter mod 3 nth once]     DO [emit when]
 * WHEN [counter mod 3 nth nth]      DO [emit when]
 * WHEN [signal period 2 nth 3]      DO [emit when]
 * WHEN [counter mod 2]
 *   WHEN [signal period 3 nth]      DO [emit when]
 * ```
 *
 * `nth` counts the rises of its bit, a true bit after a false one or first
 * after a reset, and gives true on the rise that brings the count to `n` or
 * more, 2 when left out, where the count starts at 0 again. Each root counter
 * reads the think's ordinal: `counter mod 3` rises on thinks 1, 4, 7, 10, 13
 * and 16 and is held true on the thinks after each.
 *
 * - `once` before or after `nth` changes nothing: `once` rises on exactly the
 *   samples its bit rises on, and the pulses of `nth` are single samples with
 *   a false one between any two. Both rules fire on the 2nd, 4th and 6th
 *   rise, thinks 4, 10 and 16, as `nth` alone does.
 * - Two `nth` in one chain keep two counts: the second counts the pulses of
 *   the first, thinks 4, 10 and 16, and fires on its 2nd, think 10. With a
 *   count and bit shared by the two, the second would read every pulse of the
 *   first as no rise and never fire.
 * - A bare presence-gated sensor's presence is the bit: `signal period 2`
 *   delivers the falsy 0 on the even thinks and nothing between, so every
 *   even think is a rise and `nth 3` fires on thinks 6, 12 and 18, reading 0.
 * - A child rule's `nth` samples only on the thinks its parent fires, the odd
 *   ones, and compares each sample's bit with the one before at its call site.
 *   `signal period 3` is delivered on thinks 3, 6, 9, 12, 15 and 18; the child
 *   reads it on 3, 9 and 15, each a rise, and fires on the 2nd, think 9. The
 *   deliveries on the even thinks fall between two samples and count nothing.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  coreBitShaperTiles,
  coreOnceTile,
  newBrain,
  numberLiteral,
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

const CASE_ID = "nth-chains";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { nth } = coreBitShaperTiles(environment);
  const once = coreOnceTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const countMod = (divisor: number) => [tiles.counter, op(CoreOpId.Modulo), literal(divisor)];

  appendWhen(firstRule, ...countMod(3), once, nth);
  appendDo(firstRule, tiles.emitWhen);

  for (const when of [
    [...countMod(3), nth, once],
    [...countMod(3), nth, nth],
    [tiles.signal, tiles.period, literal(2), nth, literal(3)],
  ]) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, tiles.emitWhen);
  }

  const parent = page.appendNewRule()!;
  appendWhen(parent, ...countMod(2));
  const child = parent.appendNewRule();
  appendWhen(child, tiles.signal, tiles.period, literal(3), nth);
  appendDo(child, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Nth.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = Array.from({ length: 18 }, (_, index) => index + 1);
  const oddThinks = everyThink.filter((think) => think % 2 === 1);
  const on = (thinks: readonly number[], among: readonly number[] = everyThink) =>
    among.map((think) => (thinks.includes(think) ? "1" : "0")).join("");
  const rises = [1, 4, 7, 10, 13, 16];
  const pulses = [4, 10, 16];
  const evenThinks = everyThink.filter((think) => think % 2 === 0);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per `nth` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Nth.actionId), [
      { thinks: everyThink, reads: on(rises), gives: on(pulses) },
      { thinks: everyThink, reads: "110".repeat(6), gives: on(pulses) },
      { thinks: everyThink, reads: "110".repeat(6), gives: on(pulses) },
      { thinks: everyThink, reads: on(pulses), gives: on([10]) },
      { thinks: everyThink, reads: on(evenThinks), gives: on([6, 12, 18]) },
      { thinks: oddThinks, reads: on([3, 9, 15], oddThinks), gives: on([9], oddThinks) },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: everyThink, reads: "110".repeat(6), gives: on(rises) },
      { thinks: everyThink, reads: on(pulses), gives: on(pulses) },
    ]);

    // One entry per `emit when` call site, in authoring order.
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        pulses.map((think) => [think, n(1)]),
        pulses.map((think) => [think, n(1)]),
        [[10, n(1)]],
        [6, 12, 18].map((think) => [think, n(0)]),
        [[9, n(0)]],
      ]
    );
  }
});
