/**
 * Corpus case `bit-shaper-compositions`. Combinations of the edge and memory
 * shapers, and of `count`, over twelve thinks:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n mod 5 > 2 latch]
 *   WHEN [n mod 5 > 2 invert once]   DO [emit when]
 * WHEN [n mod 5 > 2 latch once]      DO [emit when]
 * WHEN [n mod 2 toggle once]         DO [emit when]
 * WHEN [n mod 5 > 2 once invert]     DO [emit when]
 * WHEN [( n mod 3 ) count == 3]      DO [emit when]
 * WHEN [( n mod 3 ) count == 3 once] DO [emit when]
 * ```
 *
 * `n` reads the think's ordinal. `n mod 5 > 2` is false on thinks 1 and 2,
 * true on 3 and 4, false on 5 to 7, true on 8 and 9 and false on 10 to 12:
 * it rises on thinks 3 and 8 and falls on 5 and 10. `n mod 2` is truthy on
 * the odd thinks. `n mod 3` is truthy except on thinks 3, 6, 9 and 12, so
 * it rises on thinks 1, 4, 7 and 10.
 *
 * - The strict falling edge. The parent's `latch` is true from think 3, the
 *   first think its signal is true, so the child evaluates on thinks 3 to 12
 *   only. The child's `once` takes its first sample on think 3, where the
 *   signal is true and `invert` gives false, so it fires on the falls alone,
 *   thinks 5 and 10, and stays quiet on thinks 1 and 2, where the signal is
 *   false. The signal's bit is false on both firings, so DO reads nil.
 * - `latch once` fires once, on think 3: `latch` rises there and holds.
 * - `toggle once`: `toggle` turns on at the rises of thinks 1, 5 and 9 and
 *   off at those of 3, 7 and 11, so `once` fires on the 1st, 3rd and 5th
 *   rise, thinks 1, 5 and 9, the rise on the first sample counting as the
 *   1st. DO reads the signal's value, 1.
 * - `once invert` fires on every think but the rises, thinks 3 and 8. DO
 *   reads true on thinks 4 and 9, where the signal is true, and nil on the
 *   rest.
 * - `count` reads the group's bit and gives 1 on thinks 1 to 3, 2 on 4 to 6,
 *   3 on 7 to 9 and 4 on 10 to 12. `count == 3` is true on thinks 7 to 9,
 *   from the third rise until the fourth, through the false think 9, and
 *   the rule fires on each; `once` after it fires on think 7 alone. DO reads
 *   the comparison's value, true. Each `count` keeps its own count.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  coreBitShaperTiles,
  coreCountTile,
  coreOnceTile,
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
  bitShaperSamples,
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "bit-shaper-compositions";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { invert, latch, toggle } = coreBitShaperTiles(environment);
  const once = coreOnceTile(environment);
  const count = coreCountTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const n = numberVariable(brainDef, "n");
  const nMod = (divisor: number) => [n, op(CoreOpId.Modulo), literal(divisor)];
  const runs = () => [...nMod(5), op(CoreOpId.GreaterThan), literal(2)];
  const countIsThree = () => [...grouped(environment, ...nMod(3)), count, op(CoreOpId.EqualTo), literal(3)];

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));

  const parent = page.appendNewRule()!;
  appendWhen(parent, ...runs(), latch);
  const child = parent.appendNewRule();
  appendWhen(child, ...runs(), invert, once);
  appendDo(child, tiles.emitWhen);

  for (const when of [
    [...runs(), latch, once],
    [...nMod(2), toggle, once],
    [...runs(), once, invert],
    countIsThree(),
    [...countIsThree(), once],
  ]) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, tiles.emitWhen);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Latch.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Invert.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Toggle.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Count.actionId },
    { op: Op.SPAWN_RULE },
  ]);

  const everyThink = Array.from({ length: 12 }, (_, index) => index + 1);
  const fromThree = everyThink.slice(2);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // One entry per call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Latch.actionId), [
      { thinks: everyThink, reads: "001100011000", gives: "001111111111" },
      { thinks: everyThink, reads: "001100011000", gives: "001111111111" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Invert.actionId), [
      { thinks: fromThree, reads: "1100011000", gives: "0011100111" },
      { thinks: everyThink, reads: "001000010000", gives: "110111101111" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Toggle.actionId), [
      { thinks: everyThink, reads: "101010101010", gives: "110011001100" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: fromThree, reads: "0011100111", gives: "0010000100" },
      { thinks: everyThink, reads: "001111111111", gives: "001000000000" },
      { thinks: everyThink, reads: "110011001100", gives: "100010001000" },
      { thinks: everyThink, reads: "001100011000", gives: "001000010000" },
      { thinks: everyThink, reads: "000000111000", gives: "000000100000" },
    ]);
    const counts = [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4].map(n);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Count.actionId).map((site) => ({
        thinks: site.thinks,
        reads: site.args.map(bitOf).join(""),
        gives: site.results,
      })),
      [
        { thinks: everyThink, reads: "110110110110", gives: counts },
        { thinks: everyThink, reads: "110110110110", gives: counts },
      ]
    );

    // One entry per `emit when` call site that ran, in authoring order: the
    // thinks it runs on and the WHEN result it reads on each.
    const yes = "bool 1";
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [5, "nil"],
          [10, "nil"],
        ],
        [[3, yes]],
        [
          [1, n(1)],
          [5, n(1)],
          [9, n(1)],
        ],
        [
          [1, "nil"],
          [2, "nil"],
          [4, yes],
          [5, "nil"],
          [6, "nil"],
          [7, "nil"],
          [9, yes],
          [10, "nil"],
          [11, "nil"],
          [12, "nil"],
        ],
        [
          [7, yes],
          [8, yes],
          [9, yes],
        ],
        [[7, yes]],
      ]
    );
  }
});
