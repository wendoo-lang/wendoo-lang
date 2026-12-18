/**
 * Corpus case `sustained-held-run`. Eight call sites of the core `sustained`
 * shaper, over fourteen thinks 100 ms apart:
 *
 * ```
 * WHEN [counter mod 6 sustained 0.3]               DO [emit when]
 * WHEN [counter sustained]                         DO [emit when]
 * WHEN [counter mod 2 sustained 0.1]               DO [emit when]
 * WHEN [counter mod 2 sustained 0]                 DO [emit when]
 * WHEN [counter mod 2 sustained -1]                DO [emit when]
 * WHEN [counter sustained 0.2 sustained 0.2]       DO [emit when]
 * WHEN [signal period 1 sustained 0.1]             DO [emit when]
 * ```
 *
 * `sustained` keeps the time the current run of true samples began, none
 * after a reset. A true sample with no run begins one at its own time; a
 * false sample ends the run and gives false; a true sample gives true when
 * its time less the run's start is the duration or more. The duration `d`
 * seconds is `round(d * 1000)` milliseconds, `round` the profile's result
 * rounding, and 1 second when left out. Think `i` is at `100 * i` ms, and each
 * root counter reads `i`.
 *
 * - `counter mod 6` is false on thinks 6 and 12 alone. The first run begins on
 *   think 1 at 100 ms and has lasted 300 ms on think 4, exactly the duration:
 *   `sustained 0.3` is true there and on think 5, and the false sample on
 *   think 6 ends the run. The next begins on think 7 and is true on thinks 10
 *   and 11. 0.3 is held at f32 as 0.300000011920929, whose unrounded product
 *   with 1000 lies past 300; rounded by the profile it is 300, so the boundary
 *   falls on think 4 at either precision. A strict comparison, or the
 *   unrounded product, would put it on think 5.
 * - Left out, the duration is 1 second: the run that begins on think 1 is
 *   true from think 11, at 1100 ms.
 * - `counter mod 2` is true on the odd thinks alone, so every run is a single
 *   sample, held for no time: with a positive duration it never gives true,
 *   and with 0 or a negative one every true sample gives true.
 * - Two `sustained` in one chain keep two runs: the first is true from think 3
 *   at 300 ms, which begins the second's run, true from think 5. A start shared
 *   by the two would end the first's run on the second's false samples.
 * - A bare presence-gated sensor's presence is the bit: `signal period 1`
 *   delivers the falsy 0 on every think, and `sustained 0.1` is true from
 *   think 2, exactly 100 ms into the run, reading 0.
 *
 * `sustained` gives true only on true samples, so DO reads the signal's value
 * on every think the rule fires.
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

const CASE_ID = "sustained-held-run";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { sustained } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const countMod = (divisor: number) => [tiles.counter, op(CoreOpId.Modulo), literal(divisor)];

  const whens = [
    [...countMod(6), sustained, literal(0.3)],
    [tiles.counter, sustained],
    [...countMod(2), sustained, literal(0.1)],
    [...countMod(2), sustained, literal(0)],
    [...countMod(2), sustained, literal(-1)],
    [tiles.counter, sustained, literal(0.2), sustained, literal(0.2)],
    [tiles.signal, tiles.period, literal(1), sustained, literal(0.1)],
  ];
  for (const [index, when] of whens.entries()) {
    const rule = index === 0 ? firstRule : page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, tiles.emitWhen);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Sustained.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = Array.from({ length: 14 }, (_, index) => index + 1);
  const samples = (reads: string, gives: string) => ({ thinks: everyThink, reads, gives });
  const odd = "10".repeat(7);
  const all = "1".repeat(14);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // One entry per `sustained` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      samples("11111011111011", "00011000011000"),
      samples(all, "00000000001111"),
      samples(odd, "0".repeat(14)),
      samples(odd, odd),
      samples(odd, odd),
      samples(all, "00111111111111"),
      samples("00111111111111", "00001111111111"),
      samples(all, "01111111111111"),
    ]);

    // One entry per `emit when` call site that ran, in authoring order.
    const reading = (thinks: number[], value: (think: number) => number) =>
      thinks.map((think) => [think, n(value(think))]);
    const oddThinks = everyThink.filter((think) => think % 2 === 1);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        reading([4, 5, 10, 11], (think) => think % 6),
        reading([11, 12, 13, 14], (think) => think),
        reading(oddThinks, () => 1),
        reading(oddThinks, () => 1),
        reading(everyThink.slice(4), (think) => think),
        reading(everyThink.slice(1), () => 0),
      ]
    );
  }
});
