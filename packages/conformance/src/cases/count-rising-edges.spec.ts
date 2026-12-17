/**
 * Corpus case `count-rising-edges`. Six call sites of the core `count` shaper
 * over eight thinks:
 *
 * ```
 * DO [x = counter mod 4]
 * WHEN [( x > 1 ) count >= 2]                   DO [emit 1]
 * WHEN [( x > 1 ) count once]                   DO [emit when]
 * WHEN [x threshold above 3 below 1 count]      DO [emit when]
 * DO [emit x count]
 * WHEN [counter mod 3]                          DO [emit ( x == 3 ) count]
 * WHEN [( 1 + signal period 2 ) count]          DO [emit when]
 * ```
 *
 * `x` reads 1, 2, 3, 0, 1, 2, 3, 0 on thinks 1 to 8. `count` reads the bit of
 * the operand before it, the truthiness of its value, and gives the number of
 * samples whose bit is true where the sample before at its call site was not;
 * before the first sample that bit counts as false, and the count starts at
 * 0. The trace pins:
 *
 * - The first site's bit, `x > 1`, is true on thinks 2, 3, 6 and 7. It counts
 *   0 on think 1, adds 1 on the rises of thinks 2 and 6, and adds nothing
 *   while the bit stays true or is false. The number compares as any number
 *   does: the rule fires from think 6, where the count reaches 2.
 * - The second site reads the same bit as the first and keeps a count of its
 *   own, so the two give the same numbers; with the other sites, which read
 *   other bits on the same thinks, they pin that each call site counts apart.
 *   A `once` after it reads the number's
 *   truthiness, 0 then 1, and fires on think 2, where DO receives the number,
 *   1, the value of the signal before the chain.
 * - The third site counts the rises of a `threshold` that goes true on thinks
 *   3 and 7. Its number gates its rule on truthiness, so the rule does not
 *   fire on thinks 1 and 2, where the count is 0, and receives the count
 *   from think 3 on.
 * - The fourth site's bit is the truthiness of `x`, true on the first sample:
 *   a bit true on the first sample counts 1.
 * - The fifth site stands on the DO side of a rule that fires on the thinks
 *   whose counter is not a multiple of 3, so it samples on thinks 1, 2, 4, 5,
 *   7 and 8 alone. Its bit, `x == 3`, rises on think 3, which it does not
 *   sample, and on think 7: it counts the second rise only.
 * - The sixth site's operand is nothing on the odd thinks, where the signal
 *   is absent. A bit-reading shaper reads nothing as false and is called all
 *   the same, so the site samples on every think and counts each even think's
 *   rise; its number is never nothing.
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
  coreCountTile,
  coreOnceTile,
  coreThresholdTiles,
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
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "count-rising-edges";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const count = coreCountTile(environment);
  const once = coreOnceTile(environment);
  const { threshold, above, below } = coreThresholdTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const x = numberVariable(brainDef, "x");
  const xAboveOne = () => grouped(environment, x, op(CoreOpId.GreaterThan), literal(1));

  appendDo(firstRule, x, op(CoreOpId.Assign), tiles.counter, op(CoreOpId.Modulo), literal(4));

  const compared = page.appendNewRule()!;
  appendWhen(compared, ...xAboveOne(), count, op(CoreOpId.GreaterThanOrEqualTo), literal(2));
  appendDo(compared, tiles.emit, literal(1));

  const chained = page.appendNewRule()!;
  appendWhen(chained, ...xAboveOne(), count, once);
  appendDo(chained, tiles.emitWhen);

  const afterThreshold = page.appendNewRule()!;
  appendWhen(afterThreshold, x, threshold, above, literal(3), below, literal(1), count);
  appendDo(afterThreshold, tiles.emitWhen);

  appendDo(page.appendNewRule()!, tiles.emit, x, count);

  const sampledWhenFired = page.appendNewRule()!;
  appendWhen(sampledWhenFired, tiles.counter, op(CoreOpId.Modulo), literal(3));
  appendDo(sampledWhenFired, tiles.emit, ...grouped(environment, x, op(CoreOpId.EqualTo), literal(3)), count);

  const absent = page.appendNewRule()!;
  appendWhen(
    absent,
    ...grouped(environment, literal(1), op(CoreOpId.Add), tiles.signal, tiles.period, literal(2)),
    count
  );
  appendDo(absent, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Count.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Threshold.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const numbers = (values: number[]) => values.map(n);

    // One entry per `count` call site, in authoring order: the bit each
    // sample reads and the number it gives.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Count.actionId).map((site) => ({
        thinks: site.thinks,
        reads: site.args.map(bitOf).join(""),
        gives: site.results,
      })),
      [
        { thinks: everyThink, reads: "01100110", gives: numbers([0, 1, 1, 1, 1, 2, 2, 2]) },
        { thinks: everyThink, reads: "01100110", gives: numbers([0, 1, 1, 1, 1, 2, 2, 2]) },
        { thinks: everyThink, reads: "00100010", gives: numbers([0, 0, 1, 1, 1, 1, 2, 2]) },
        { thinks: everyThink, reads: "11101110", gives: numbers([1, 1, 1, 1, 2, 2, 2, 2]) },
        { thinks: [1, 2, 4, 5, 7, 8], reads: "000010", gives: numbers([0, 0, 0, 0, 1, 1]) },
        { thinks: everyThink, reads: "01010101", gives: numbers([0, 1, 1, 2, 2, 3, 3, 4]) },
      ]
    );

    // The `once` after the second site fires on the count's first truthy sample.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Once.actionId).map((site) => site.results.map(bitOf).join("")),
      ["01000000"]
    );

    // One entry per `emit` call site, in authoring order: the thinks it runs
    // on and its argument on each.
    const atThinks = (pairs: [number, number][]) => pairs.map(([think, value]) => [think, n(value)]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.args])
      ),
      [
        atThinks([
          [6, 1],
          [7, 1],
          [8, 1],
        ]),
        atThinks(everyThink.map((think, index) => [think, [1, 1, 1, 1, 2, 2, 2, 2][index]!])),
        atThinks([
          [1, 0],
          [2, 0],
          [4, 0],
          [5, 0],
          [7, 1],
          [8, 1],
        ]),
      ]
    );

    // One entry per `emit when` call site, in authoring order: each firing
    // receives the count.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        atThinks([[2, 1]]),
        atThinks([
          [3, 1],
          [4, 1],
          [5, 1],
          [6, 1],
          [7, 2],
          [8, 2],
        ]),
        atThinks([
          [2, 1],
          [3, 1],
          [4, 2],
          [5, 2],
          [6, 3],
          [7, 3],
          [8, 4],
        ]),
      ]
    );
  }
});
