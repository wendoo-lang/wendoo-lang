/**
 * Corpus case `timing-fraction-of-millisecond`. The timing shapers and the
 * `timeout` sensor with a duration of 0.0124 seconds, 12.4 ms, over four
 * thinks at 100, 112, 113 and 212 ms:
 *
 * ```
 * WHEN [counter sustained 0.0124]        DO [emit 1]
 * WHEN [counter == 1 linger 0.0124]      DO [emit 2]
 * WHEN [counter cooldown 0.0124]         DO [emit 3]
 * WHEN [timeout 0.0124]                  DO [emit 4]
 * ```
 *
 * A duration `d` seconds is `round(d * 1000)` milliseconds, `round` the
 * profile's result rounding, and the milliseconds keep their fraction: 12.4
 * at f64, and 12.4000006 at f32, where 0.0124 is held as 0.0123999998. Both
 * lie between 12 and 13, so every sample below falls on the same side at
 * either precision. Each counter reads the think's ordinal.
 *
 * - `sustained`: the run begins on think 1 at 100 ms. Think 2 is 12 ms into it,
 *   less than 12.4, and gives false; think 3, 13 ms in, gives true.
 * - `linger`: the true sample on think 1 keeps the window open on think 2, 12
 *   ms after it, and think 3, 13 ms after, has ended it.
 * - `cooldown`: think 1 passes; think 2, 12 ms after it, is held back; think
 *   3, 13 ms after, passes; think 4 passes.
 * - `timeout`: the timer arms on think 1 for 112.4 ms, so think 2 at 112 ms
 *   has not reached it and think 3 fires, re-arming for 125.4 ms, which think 4
 *   reaches.
 *
 * Milliseconds rounded to a whole number, either to the nearest or down, would
 * make the duration 12 and move each of these one think earlier, onto think 2.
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
  coreTimeoutTile,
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
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "timing-fraction-of-millisecond";

/** The duration in seconds every rule reads: 12.4 ms. */
const DURATION = 0.0124;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { sustained, linger, cooldown } = coreBitShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  const whens = [
    [tiles.counter, sustained, literal(DURATION)],
    [tiles.counter, operatorTile(environment, CoreOpId.EqualTo), literal(1), linger, literal(DURATION)],
    [tiles.counter, cooldown, literal(DURATION)],
    [coreTimeoutTile(environment), literal(DURATION)],
  ];
  for (const [index, when] of whens.entries()) {
    const rule = index === 0 ? firstRule : page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, tiles.emit, literal(index + 1));
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Sustained.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Linger.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Cooldown.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Timeout.actionId },
  ]);

  const everyThink = [1, 2, 3, 4];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      { thinks: everyThink, reads: "1111", gives: "0011" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Linger.actionId), [
      { thinks: everyThink, reads: "1000", gives: "1100" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Cooldown.actionId), [
      { thinks: everyThink, reads: "1111", gives: "1011" },
    ]);

    // One entry per `emit` call site, in rule order: the thinks it fires on.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.think)
      ),
      [
        [3, 4],
        [1, 2],
        [1, 3, 4],
        [3, 4],
      ]
    );
  }
});
