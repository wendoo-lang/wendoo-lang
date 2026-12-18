/**
 * Corpus case `timing-shapers-child-gap`. The core timing shapers in child
 * rules whose parent fires on one think in five, over eleven thinks 100 ms
 * apart:
 *
 * ```
 * WHEN [counter mod 5 == 1]
 *   WHEN [counter sustained 0.3]     DO [emit when]
 *   WHEN [counter sustained]         DO [emit when]
 *   WHEN [counter == 1 linger 0.3]   DO [emit when]
 *   WHEN [counter == 1 linger]       DO [emit when]
 *   WHEN [counter cooldown 0.3]      DO [emit when]
 *   WHEN [counter cooldown]          DO [emit when]
 * ```
 *
 * Think `i` is at `100 * i` ms. The parent fires on thinks 1, 6 and 11, so
 * each child samples only then, its own counter reading 1, 2, 3. The timing
 * shapers run on the clock, not on a count of samples: the time between two
 * samples counts whole, however many thinks lie between, and the 500 ms gap
 * moves each in one step. The duration left out is 1 second.
 *
 * - `sustained 0.3`: the run begins on think 1; on think 6 it has lasted 500
 *   ms and gives true. Left out, it gives false there and true on think 11, at
 *   1000 ms. A clock that started again after a sample it did not take, or a
 *   run timed by its samples, would give false on think 6.
 * - `linger 0.3`: the true sample on think 1 is the last; on think 6, 500 ms
 *   after it, the window has ended. Left out, the window is open on think 6
 *   and has ended on think 11.
 * - `cooldown 0.3` passes on every sample, each at least 300 ms after the
 *   last; left out, it passes thinks 1 and 11 and holds back think 6.
 *
 * DO reads the child's signal value where its bit is true and nil on the
 * think `linger` adds.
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

const CASE_ID = "timing-shapers-child-gap";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { sustained, linger, cooldown } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const firstSample = () => [tiles.counter, op(CoreOpId.EqualTo), literal(1)];

  appendWhen(firstRule, tiles.counter, op(CoreOpId.Modulo), literal(5), op(CoreOpId.EqualTo), literal(1));
  for (const when of [
    [tiles.counter, sustained, literal(0.3)],
    [tiles.counter, sustained],
    [...firstSample(), linger, literal(0.3)],
    [...firstSample(), linger],
    [tiles.counter, cooldown, literal(0.3)],
    [tiles.counter, cooldown],
  ]) {
    const child = firstRule.appendNewRule();
    appendWhen(child, ...when);
    appendDo(child, tiles.emitWhen);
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
    { op: Op.SPAWN_RULE },
  ]);

  const sampled = [1, 6, 11];
  const samples = (reads: string, gives: string) => ({ thinks: sampled, reads, gives });
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      samples("111", "011"),
      samples("111", "001"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Linger.actionId), [
      samples("100", "100"),
      samples("100", "110"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Cooldown.actionId), [
      samples("111", "111"),
      samples("111", "101"),
    ]);

    // One entry per `emit when` call site that ran, in authoring order.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [6, n(2)],
          [11, n(3)],
        ],
        [[11, n(3)]],
        [[1, "bool 1"]],
        [
          [1, "bool 1"],
          [6, "nil"],
        ],
        [
          [1, n(1)],
          [6, n(2)],
          [11, n(3)],
        ],
        [
          [1, n(1)],
          [11, n(3)],
        ],
      ]
    );
  }
});
