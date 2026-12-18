/**
 * Corpus case `toggle-rising-edges`. Seven call sites of the core `toggle`
 * shaper, six in root rules and one in a child rule, over eight thinks:
 *
 * ```
 * WHEN [counter mod 4 - 1 toggle]      DO [emit when]
 * WHEN [counter toggle]                DO [emit when]
 * WHEN [counter mod 2 toggle]          DO [emit when]
 * WHEN [counter mod 2 toggle toggle]   DO [emit when]
 * WHEN [signal period 3 toggle]        DO [emit when]
 * WHEN [counter mod 2]
 *   WHEN [signal period 2 toggle]      DO [emit when]
 * ```
 *
 * `toggle` keeps a held bit and the bit it last read, both false after a
 * reset. A sample whose bit is true where the bit before was false flips the
 * held bit; every sample stores its bit and gives the held bit. Each root
 * counter reads the think's ordinal.
 *
 * - `counter mod 4 - 1` is 0, 1, 2, -1, 0, 1, 2, -1, its bit 0, 1, 1, 1, 0, 1,
 *   1, 1: it rises on thinks 2 and 6, so `toggle` is on for thinks 2 to 5 and
 *   off from think 6. It flips on a rise, not while the bit is held: a bit
 *   held true on thinks 3 and 4 flips nothing. DO reads the value where the
 *   signal's bit is true and nil on think 5, where it is false.
 * - A bit true on the first sample is a rise, since the bit before a reset's
 *   first sample counts as false: the second rule's `toggle` turns on at think
 *   1 and stays on.
 * - `counter mod 2` rises on every odd think, so the third rule's `toggle` is
 *   on for thinks 1, 2, 5, 6. Two `toggle` in one chain keep two states: the
 *   second reads the first's held bit, which rises on thinks 1 and 5, and is
 *   on for thinks 1 to 4. A state shared by the two would flip on other
 *   thinks.
 * - A bare presence-gated sensor's presence is the bit: `signal period 3`
 *   delivers the falsy 0 on thinks 3 and 6, each a rise, so `toggle` is on
 *   for thinks 3 to 5, and DO reads 0 on think 3 and nil on 4 and 5.
 * - A child rule's `toggle` samples only on the thinks its parent fires, the
 *   odd ones; its signal is delivered on the even thinks alone, so every rise
 *   and fall lies between two samples, and it never turns on.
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

const CASE_ID = "toggle-rising-edges";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { toggle } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const countMod = (divisor: number) => [tiles.counter, op(CoreOpId.Modulo), literal(divisor)];

  appendWhen(firstRule, ...countMod(4), op(CoreOpId.Subtract), literal(1), toggle);
  appendDo(firstRule, tiles.emitWhen);

  for (const when of [
    [tiles.counter, toggle],
    [...countMod(2), toggle],
    [...countMod(2), toggle, toggle],
    [tiles.signal, tiles.period, literal(3), toggle],
  ]) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, tiles.emitWhen);
  }

  const parent = page.appendNewRule()!;
  appendWhen(parent, ...countMod(2));
  const child = parent.appendNewRule();
  appendWhen(child, tiles.signal, tiles.period, literal(2), toggle);
  appendDo(child, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Toggle.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per `toggle` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Toggle.actionId), [
      { thinks: everyThink, reads: "01110111", gives: "01111000" },
      { thinks: everyThink, reads: "11111111", gives: "11111111" },
      { thinks: everyThink, reads: "10101010", gives: "11001100" },
      { thinks: everyThink, reads: "10101010", gives: "11001100" },
      { thinks: everyThink, reads: "11001100", gives: "11110000" },
      { thinks: everyThink, reads: "00100100", gives: "00111000" },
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
          [3, n(2)],
          [4, n(-1)],
          [5, "nil"],
        ],
        everyThink.map((think) => [think, n(think)]),
        [
          [1, n(1)],
          [2, "nil"],
          [5, n(1)],
          [6, "nil"],
        ],
        [
          [1, n(1)],
          [2, "nil"],
          [3, n(1)],
          [4, "nil"],
        ],
        [
          [3, n(0)],
          [4, "nil"],
          [5, "nil"],
        ],
      ]
    );
  }
});
