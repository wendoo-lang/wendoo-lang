/**
 * Corpus case `value-shaper-compositions`. Value shapers combined with each
 * other, with a comparison and with the timing shapers, over fourteen thinks
 * 100 ms apart:
 *
 * ```
 * DO [n = n + 1]
 * DO [v = 40]
 * WHEN [n == 4]  DO [v = 0]
 * WHEN [n > 7]   DO [v = 0]
 * DO [u = n mod 2 * 6 + 10]
 * WHEN [n > 8]   DO [u = 30]
 * DO [w = 80]
 * WHEN [u smoothed 0.4 changed by 5]           DO [emit when]
 * WHEN [u changed by 5]                        DO [emit when]
 * WHEN [v smoothed 0.4 < 20 sustained 0.2]     DO [emit when]
 * WHEN [v changed by 10 linger 0.3]            DO [emit when]
 * WHEN [v mapped to w smoothed 0.4 > 0.25]     DO [emit when]
 * WHEN [v threshold above 30 smoothed 0.4]     DO [emit when]
 * ```
 *
 * Think `i` is at `100 * i` ms and `n` reads `i`. `v` is 40 on thinks 1 to 3
 * and 5 to 7, and 0 on think 4 and from think 8. `u` jitters, 16 on the odd
 * thinks and 10 on the even ones, until think 9, from which it is 30. With
 * thinks 100 ms apart, a `smoothed 0.4` moves a quarter of the way from
 * where its line started to its input on each think. A change of the input
 * starts a new line from the number it gives on that think.
 *
 * - De-noised change. `u smoothed 0.4` gives 16 on thinks 1 and 2, then
 *   stays between 13.1 and 14.9 while `u` jitters: 14.5, 14.875, 13.66,
 *   14.24, 13.18 and 13.89 on thinks 3 to 8. On think 9, the step to 30, it
 *   gives where it stands, 12.91, then 17.19, 21.46, 25.73 and exactly 30 on
 *   think 13. `changed by 5` takes 16, its first sample, as the reference:
 *   the smoothed jitter never moves 5 from it, and the climb does on think 11
 *   (21.46) and from there on think 13 (30): one firing per 5 of movement.
 *   Without `smoothed`, `changed by 5` fires on every jitter, a move of 6,
 *   and on the step: thinks 2 to 9.
 * - `v smoothed 0.4 < 20 sustained 0.2`: the comparison reads the smoothed
 *   number, which the one-think dip of think 4 moves only to 30 on think 5,
 *   and which falls under 20 on think 10 (18.75) after the drop of think 8.
 *   `sustained 0.2` reads the comparison and is true from think 12, 200 ms
 *   on. DO reads the comparison's value, true.
 * - `v changed by 10` is true on thinks 4, 5 and 8, each a move of 40, and
 *   `linger 0.3` keeps it true for the two thinks after each, until think 10,
 *   300 ms after the most recent. DO reads true on thinks 4, 5 and 8 and nil
 *   on the thinks `linger` adds.
 * - `v mapped to w smoothed 0.4 > 0.25`: `smoothed` follows the argument
 *   value `w` and reads the result of `mapped`, 0.5 or 0, not `w`. It gives
 *   0.5, then 0.375 to 0.46875 after the dip, and falls past 0.25 on think 10
 *   (0.234375), so the rule fires on thinks 1 to 9.
 * - `v threshold above 30 smoothed 0.4`: `smoothed` reads the Boolean
 *   `threshold` gives, converted to 1 or 0, and moves between them: 1, then
 *   0.75 to 0.9375 after the dip, then down to exactly 0 on think 12. Its
 *   number gates the rule on truthiness, so the rule fires on thinks 1 to 11,
 *   and DO reads the number.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  coreBitShaperTiles,
  coreChangedTiles,
  coreClockValueShaperTiles,
  coreMappedTiles,
  coreThresholdTiles,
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

const CASE_ID = "value-shaper-compositions";

/** The signal slot's token among a value shaper sample's argument tokens: its first two words. */
function signalOf(args: string): string {
  return args.split(" ").slice(0, 2).join(" ");
}

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { sustained, linger } = coreBitShaperTiles(environment);
  const { smoothed } = coreClockValueShaperTiles(environment);
  const { changed, by } = coreChangedTiles(environment);
  const { mapped, inputTo } = coreMappedTiles(environment);
  const { threshold, above } = coreThresholdTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const [n, u, v, w] = ["n", "u", "v", "w"].map((name) => numberVariable(brainDef, name));
  const assign = (variable: IBrainTileDef, ...value: IBrainTileDef[]) => [variable, op(CoreOpId.Assign), ...value];

  appendDo(firstRule, ...assign(n, n, op(CoreOpId.Add), literal(1)));
  appendDo(page.appendNewRule()!, ...assign(v, literal(40)));
  for (const [compare, at] of [
    [CoreOpId.EqualTo, 4],
    [CoreOpId.GreaterThan, 7],
  ] as const) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, n, op(compare), literal(at));
    appendDo(rule, ...assign(v, literal(0)));
  }
  appendDo(
    page.appendNewRule()!,
    ...assign(u, n, op(CoreOpId.Modulo), literal(2), op(CoreOpId.Multiply), literal(6), op(CoreOpId.Add), literal(10))
  );
  const step = page.appendNewRule()!;
  appendWhen(step, n, op(CoreOpId.GreaterThan), literal(8));
  appendDo(step, ...assign(u, literal(30)));
  appendDo(page.appendNewRule()!, ...assign(w, literal(80)));

  for (const when of [
    [u, smoothed, literal(0.4), changed, by, literal(5)],
    [u, changed, by, literal(5)],
    [v, smoothed, literal(0.4), op(CoreOpId.LessThan), literal(20), sustained, literal(0.2)],
    [v, changed, by, literal(10), linger, literal(0.3)],
    [v, mapped, inputTo, w, smoothed, literal(0.4), op(CoreOpId.GreaterThan), literal(0.25)],
    [v, threshold, above, literal(30), smoothed, literal(0.4)],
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Smoothed.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Changed.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Sustained.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Linger.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Mapped.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Threshold.actionId },
  ]);

  const everyThink = Array.from({ length: 14 }, (_, index) => index + 1);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const numbers = (values: number[]) => values.map(n);

    // One entry per `smoothed` call site, in authoring order.
    const smoothed = shaperSamples(variant.trace, CoreHostActions.Smoothed.actionId);
    assert.deepEqual(
      smoothed.map((site) => site.thinks),
      [everyThink, everyThink, everyThink, everyThink]
    );
    const [jitter, dropped, mappedSite, thresholdSite] = smoothed;
    assert.deepEqual(jitter!.results.slice(12), numbers([30, 30]));
    assert.deepEqual(dropped!.results, numbers([40, 40, 40, 40, 30, 32.5, 35, 37.5, 28.125, 18.75, 9.375, 0, 0, 0]));
    assert.deepEqual(
      mappedSite!.results,
      numbers([0.5, 0.5, 0.5, 0.5, 0.375, 0.40625, 0.4375, 0.46875, 0.3515625, 0.234375, 0.1171875, 0, 0, 0])
    );
    assert.deepEqual(
      thresholdSite!.results,
      numbers([1, 1, 1, 1, 0.75, 0.8125, 0.875, 0.9375, 0.703125, 0.46875, 0.234375, 0, 0, 0])
    );

    // Each shaper reads what the one before it gives: `changed` the smoothed
    // number, `smoothed` the result of `mapped`, not `w`, and the 1 or 0 the
    // Boolean of `threshold` converts to.
    const changedSites = shaperSamples(variant.trace, CoreHostActions.Changed.actionId);
    assert.deepEqual(changedSites[0]!.args.map(signalOf), jitter!.results);
    const mappedSamples = shaperSamples(variant.trace, CoreHostActions.Mapped.actionId);
    assert.deepEqual(mappedSamples[0]!.results, numbers([0.5, 0.5, 0.5, 0, 0.5, 0.5, 0.5, 0, 0, 0, 0, 0, 0, 0]));
    assert.deepEqual(mappedSite!.args.map(signalOf), mappedSamples[0]!.results);
    const thresholdSamples = shaperSamples(variant.trace, CoreHostActions.Threshold.actionId);
    assert.deepEqual(thresholdSamples[0]!.results.map(bitOf).join(""), "11101110000000");
    assert.deepEqual(thresholdSite!.args.map(signalOf), numbers([1, 1, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]));

    // One entry per `changed` call site, in authoring order.
    assert.deepEqual(
      changedSites.map((site) => ({ thinks: site.thinks, gives: site.results.map(bitOf).join("") })),
      [
        { thinks: everyThink, gives: "00000000001010" },
        { thinks: everyThink, gives: "01111111100000" },
        { thinks: everyThink, gives: "00011001000000" },
      ]
    );
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      { thinks: everyThink, reads: "00000000011111", gives: "00000000000111" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Linger.actionId), [
      { thinks: everyThink, reads: "00011001000000", gives: "00011111110000" },
    ]);

    // One entry per `emit when` call site, in authoring order: the thinks it
    // runs on and the WHEN result it reads on each.
    const yes = "bool 1";
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [11, yes],
          [13, yes],
        ],
        [2, 3, 4, 5, 6, 7, 8, 9].map((think) => [think, yes]),
        [12, 13, 14].map((think) => [think, yes]),
        [4, 5, 6, 7, 8, 9, 10].map((think) => [think, [4, 5, 8].includes(think) ? yes : "nil"]),
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map((think) => [think, yes]),
        thresholdSite!.results.slice(0, 11).map((result, index) => [index + 1, result]),
      ]
    );
  }
});
