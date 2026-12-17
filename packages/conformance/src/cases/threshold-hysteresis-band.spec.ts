/**
 * Corpus case `threshold-hysteresis-band`. Six call sites of the core
 * `threshold` shaper reading an input that climbs and falls, over eight thinks:
 *
 * ```
 * DO [x = counter * ( 8 - counter )]
 * WHEN [x threshold above 16 below 7]        DO [emit when]
 * WHEN [x threshold above 15 below 5]        DO [emit 2]
 * WHEN [x threshold above 12 below 15]       DO [emit 3]
 * WHEN [x threshold below 0]                 DO [emit 4]
 * WHEN [x threshold above 16 below 7 once]   DO [emit when]
 * DO [emit flag x threshold above 16 below 7]
 * ```
 *
 * `x` reads 7, 12, 15, 16, 15, 12, 7, 0 on thinks 1 to 8. `threshold` gives
 * true where its input is at or above the rise bound (`above`); otherwise
 * false where the input is at or below the fall bound (`below`); otherwise the
 * side its call site held before, which is false before the first sample. The
 * trace pins each part of that rule:
 *
 * - The first rule's band runs from 16 down to 7. It holds false on the way up
 *   (12 and 15 on thinks 2 and 3), goes true at exactly 16 on think 4, holds
 *   true on the way down (15 and 12 on thinks 5 and 6), and goes false at
 *   exactly 7 on think 7. Strict comparisons would miss both bounds; a plain
 *   at-or-above comparison would drop the held thinks 5 and 6.
 * - The second rule's first sample, 7, lies between its bounds 15 and 5 and
 *   gives false: the side held before the first sample is false. The same
 *   rule holds true down to 7 on think 7 and falls on think 8.
 * - The third rule's bounds cross: 12 to rise, 15 to fall. The rise check
 *   comes first, so it wins the samples both claim (12 and 15) and the rule is
 *   true from think 2 to 6. A body that checked the fall bound first would
 *   give false on thinks 2, 3, 5 and 6.
 * - The fourth rule gives `below` alone, so its rise bound is the default,
 *   0.5: true on every positive input and false on the 0 of think 8, where a
 *   rise bound of 0 would claim the sample first.
 * - Each call site holds its own side. The first, fifth and sixth sites read
 *   the same input with the same bounds and give the same sides; the other
 *   three, with other bounds, give other sides on the same thinks, and a state
 *   shared by the sites would carry one site's side into the next.
 * - A rule whose WHEN side ends in `threshold` gates on its Boolean, and the
 *   Boolean is the WHEN result: `emit when` receives `true` on thinks 4 to 6.
 *   A `once` after it reads that Boolean as its bit and fires on its rise,
 *   think 4, where DO receives `true` too, the value of the signal before the
 *   chain.
 * - On the DO side the Boolean lands in the actuator's argument: `emit flag`
 *   runs on every think and receives the side of each.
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

const CASE_ID = "threshold-hysteresis-band";

/** What `x` reads on each think, in think order. */
const INPUTS = [7, 12, 15, 16, 15, 12, 7, 0];

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { threshold, above, below } = coreThresholdTiles(environment);
  const once = coreOnceTile(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const x = numberVariable(brainDef, "x");
  const band = () => [threshold, above, literal(16), below, literal(7)];

  appendDo(
    firstRule,
    x,
    operatorTile(environment, CoreOpId.Assign),
    tiles.counter,
    operatorTile(environment, CoreOpId.Multiply),
    ...grouped(environment, literal(8), operatorTile(environment, CoreOpId.Subtract), tiles.counter)
  );

  const held = page.appendNewRule()!;
  appendWhen(held, x, ...band());
  appendDo(held, tiles.emitWhen);

  const firstInBand = page.appendNewRule()!;
  appendWhen(firstInBand, x, threshold, above, literal(15), below, literal(5));
  appendDo(firstInBand, tiles.emit, literal(2));

  const crossed = page.appendNewRule()!;
  appendWhen(crossed, x, threshold, above, literal(12), below, literal(15));
  appendDo(crossed, tiles.emit, literal(3));

  const fallOnly = page.appendNewRule()!;
  appendWhen(fallOnly, x, threshold, below, literal(0));
  appendDo(fallOnly, tiles.emit, literal(4));

  const chained = page.appendNewRule()!;
  appendWhen(chained, x, ...band(), once);
  appendDo(chained, tiles.emitWhen);

  appendDo(page.appendNewRule()!, tiles.emitFlag, x, ...band());

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Threshold.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitFlag.actionId },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Threshold.actionId);

    // Each call site reads `x`, then its rise and fall bounds; a bound left
    // out is nil.
    const reads = (rise: string, fall: string) => INPUTS.map((input) => `${n(input)} ${rise} ${fall}`);
    assert.deepEqual(
      samples.map((site) => site.args),
      [
        reads(n(16), n(7)),
        reads(n(15), n(5)),
        reads(n(12), n(15)),
        reads("nil", n(0)),
        reads(n(16), n(7)),
        reads(n(16), n(7)),
      ]
    );

    // One entry per `threshold` call site, in authoring order: the side each
    // sample gives.
    assert.deepEqual(
      samples.map((site) => ({ thinks: site.thinks, gives: site.results.map(bitOf).join("") })),
      [
        { thinks: everyThink, gives: "00011100" },
        { thinks: everyThink, gives: "00111110" },
        { thinks: everyThink, gives: "01111100" },
        { thinks: everyThink, gives: "11111110" },
        { thinks: everyThink, gives: "00011100" },
        { thinks: everyThink, gives: "00011100" },
      ]
    );

    // The `once` after the fifth site fires on the rise of its Boolean.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Once.actionId).map((site) => site.results.map(bitOf).join("")),
      ["00010000"]
    );

    // One entry per `emit when` call site: each firing receives the Boolean.
    const yes = "bool 1";
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [4, yes],
          [5, yes],
          [6, yes],
        ],
        [[4, yes]],
      ]
    );

    // One entry per `emit` call site: the thinks its rule fires on.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.think)
      ),
      [
        [3, 4, 5, 6, 7],
        [2, 3, 4, 5, 6],
        [1, 2, 3, 4, 5, 6, 7],
      ]
    );

    // On the DO side the Boolean is the argument `emit flag` receives.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitFlag.actionId).values()].map((calls) => ({
        thinks: calls.map((call) => call.think),
        args: calls.map((call) => bitOf(call.args)).join(""),
      })),
      [{ thinks: everyThink, args: "00011100" }]
    );
  }
});
