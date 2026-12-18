/**
 * Corpus case `invert-chains`. The core `invert` shaper ahead of other
 * shapers in a trailing chain, over eight thinks:
 *
 * ```
 * WHEN [counter mod 4 > 1 invert once]   DO [emit when]
 * WHEN [counter mod 4 invert invert]     DO [emit when]
 * WHEN [counter mod 4 invert toggle]     DO [emit when]
 * WHEN [counter mod 4 invert latch]      DO [emit when]
 * ```
 *
 * Each counter reads the think's ordinal, so `counter mod 4` is 1, 2, 3, 0,
 * 1, 2, 3, 0 and its bit 1, 1, 1, 0, 1, 1, 1, 0.
 *
 * - The falling edge: `counter mod 4 > 1` is 0, 1, 1, 0, 0, 1, 1, 0, so
 *   `invert` gives 1, 0, 0, 1, 1, 0, 0, 1 and `once` fires on its rises,
 *   thinks 1, 4 and 8. Think 1 is the first sample after the reset, where the
 *   signal is false, so it fires there as well as on the two falls; on think 5
 *   the signal stays false and `once` holds. The signal's bit is false on
 *   every firing think, so DO reads nil.
 * - Two `invert` in one chain give the signal's own bit back, so the second
 *   rule fires on every think the count is not a multiple of 4. The WHEN
 *   result depends on the signal's bit alone, not on what the chain did with
 *   it: DO reads the value, 1, 2, 3, on each firing.
 * - `invert` gives true on thinks 4 and 8. `toggle` flips on at think 4 and
 *   off at think 8, so the third rule fires on thinks 4 to 7; `latch` holds
 *   from think 4, so the fourth fires on thinks 4 to 8. On thinks 4 and 8 the
 *   signal's bit is false and DO reads nil; on thinks 5 to 7 it is true and DO
 *   reads the value, though an `invert` stands in the chain. A WHEN result set
 *   to nil wherever a shaper of the chain reads a false bit would read nil on
 *   every think of these two rules: `toggle` and `latch` read false on thinks
 *   5 to 7.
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

const CASE_ID = "invert-chains";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { invert, toggle, latch } = coreBitShaperTiles(environment);
  const once = coreOnceTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const countMod4 = () => [tiles.counter, op(CoreOpId.Modulo), literal(4)];

  appendWhen(firstRule, ...countMod4(), op(CoreOpId.GreaterThan), literal(1), invert, once);
  appendDo(firstRule, tiles.emitWhen);

  for (const chain of [
    [invert, invert],
    [invert, toggle],
    [invert, latch],
  ]) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...countMod4(), ...chain);
    appendDo(rule, tiles.emitWhen);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Invert.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Toggle.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Latch.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per `invert` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Invert.actionId), [
      { thinks: everyThink, reads: "01100110", gives: "10011001" },
      { thinks: everyThink, reads: "11101110", gives: "00010001" },
      { thinks: everyThink, reads: "00010001", gives: "11101110" },
      { thinks: everyThink, reads: "11101110", gives: "00010001" },
      { thinks: everyThink, reads: "11101110", gives: "00010001" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: everyThink, reads: "10011001", gives: "10010001" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Toggle.actionId), [
      { thinks: everyThink, reads: "00010001", gives: "00011110" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Latch.actionId), [
      { thinks: everyThink, reads: "00010001", gives: "00011111" },
    ]);

    // One entry per `emit when` call site, in authoring order: the thinks it
    // runs on and the WHEN result it reads on each.
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [1, "nil"],
          [4, "nil"],
          [8, "nil"],
        ],
        [
          [1, n(1)],
          [2, n(2)],
          [3, n(3)],
          [5, n(1)],
          [6, n(2)],
          [7, n(3)],
        ],
        [
          [4, "nil"],
          [5, n(1)],
          [6, n(2)],
          [7, n(3)],
        ],
        [
          [4, "nil"],
          [5, n(1)],
          [6, n(2)],
          [7, n(3)],
          [8, "nil"],
        ],
      ]
    );
  }
});
