/**
 * Corpus case `latch-hold`. Seven call sites of the core `latch` shaper, six
 * in root rules and one in a child rule, over eight thinks:
 *
 * ```
 * WHEN [counter mod 3 - 1 latch]          DO [emit when]
 * WHEN [counter mod 3 - 1 latch invert]   DO [emit when]
 * WHEN [counter latch]                    DO [emit when]
 * WHEN [counter > 3 latch invert latch]   DO [emit when]
 * WHEN [signal period 3 latch]            DO [emit when]
 * WHEN [counter mod 2]
 *   WHEN [signal period 2 latch]          DO [emit when]
 * ```
 *
 * `latch` gives true from the first sample whose bit is true and on every
 * sample after it, whatever the bit, until its call site's state resets; the
 * held bit is false after a reset. Each root counter reads the think's
 * ordinal.
 *
 * - `counter mod 3 - 1` is 0, 1, -1, 0, 1, -1, 0, 1, its bit 0, 1, 1, 0, 1, 1,
 *   0, 1: `latch` holds from think 2, and the first rule fires on thinks 2 to
 *   8. DO reads the signal's value where its bit is true and nil where `latch`
 *   holds a false bit, thinks 4 and 7.
 * - `latch` then `invert` is true until the first true sample: the second
 *   rule fires on think 1 alone, reading nil.
 * - A bit true on the first sample holds at once: the third rule fires on
 *   every think.
 * - Two `latch` in one chain keep two held bits. The first holds from think
 *   4, where `counter > 3` turns true; the `invert` after it is true on thinks
 *   1 to 3, so the second holds from think 1, and the rule fires on every
 *   think, reading nil while `counter > 3` is false and `true` after. A held
 *   bit shared by the two call sites would hold the first from think 2.
 * - A bare presence-gated sensor's presence is the bit: `signal period 3`
 *   delivers the falsy 0 on thinks 3 and 6, so `latch` holds from think 3 and
 *   DO reads 0 on thinks 3 and 6 and nil on the others.
 * - A child rule's `latch` samples only on the thinks its parent fires, the
 *   odd ones. Its signal is delivered on the even thinks alone, so `latch`
 *   never reads a true bit and the child never fires, though the signal is
 *   there on every second think.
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

const CASE_ID = "latch-hold";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { latch, invert } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const wave = () => [tiles.counter, op(CoreOpId.Modulo), literal(3), op(CoreOpId.Subtract), literal(1)];

  appendWhen(firstRule, ...wave(), latch);
  appendDo(firstRule, tiles.emitWhen);

  const until = page.appendNewRule()!;
  appendWhen(until, ...wave(), latch, invert);
  appendDo(until, tiles.emitWhen);

  const first = page.appendNewRule()!;
  appendWhen(first, tiles.counter, latch);
  appendDo(first, tiles.emitWhen);

  const chained = page.appendNewRule()!;
  appendWhen(chained, tiles.counter, op(CoreOpId.GreaterThan), literal(3), latch, invert, latch);
  appendDo(chained, tiles.emitWhen);

  const presence = page.appendNewRule()!;
  appendWhen(presence, tiles.signal, tiles.period, literal(3), latch);
  appendDo(presence, tiles.emitWhen);

  const parent = page.appendNewRule()!;
  appendWhen(parent, tiles.counter, op(CoreOpId.Modulo), literal(2));
  const child = parent.appendNewRule();
  appendWhen(child, tiles.signal, tiles.period, literal(2), latch);
  appendDo(child, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Latch.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per `latch` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Latch.actionId), [
      { thinks: everyThink, reads: "01101101", gives: "01111111" },
      { thinks: everyThink, reads: "01101101", gives: "01111111" },
      { thinks: everyThink, reads: "11111111", gives: "11111111" },
      { thinks: everyThink, reads: "00011111", gives: "00011111" },
      { thinks: everyThink, reads: "11100000", gives: "11111111" },
      { thinks: everyThink, reads: "00100100", gives: "00111111" },
      { thinks: [1, 3, 5, 7], reads: "0000", gives: "0000" },
    ]);

    // One entry per `emit when` call site that ran, in authoring order: the
    // thinks it runs on and the WHEN result it reads on each.
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [2, n(1)],
          [3, n(-1)],
          [4, "nil"],
          [5, n(1)],
          [6, n(-1)],
          [7, "nil"],
          [8, n(1)],
        ],
        [[1, "nil"]],
        everyThink.map((think) => [think, n(think)]),
        everyThink.map((think) => [think, think > 3 ? "bool 1" : "nil"]),
        everyThink.slice(2).map((think) => [think, think % 3 === 0 ? n(0) : "nil"]),
      ]
    );
  }
});
