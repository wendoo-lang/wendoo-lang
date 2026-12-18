/**
 * Corpus case `linger-window`. Seven call sites of the core `linger` shaper,
 * over fourteen thinks 100 ms apart:
 *
 * ```
 * WHEN [counter mod 6 < 3 linger 0.3]          DO [emit when]
 * WHEN [counter == 1 linger]                   DO [emit when]
 * WHEN [counter mod 2 linger 0]                DO [emit when]
 * WHEN [counter mod 2 linger -1]               DO [emit when]
 * WHEN [counter == 1 linger 0.2 linger 0.2]    DO [emit when]
 * WHEN [signal period 4 linger 0.2]            DO [emit when]
 * ```
 *
 * `linger` keeps the time of the last true sample, none after a reset. A true
 * sample is kept as the last and gives true; a false sample gives true when a
 * last true sample is kept and its own time less that one's is less than the
 * duration, else false. The duration `d` seconds is `round(d * 1000)`
 * milliseconds, `round` the profile's result rounding, and 1 second when left
 * out. Think `i` is at `100 * i` ms, and each root counter reads `i`.
 *
 * - `counter mod 6 < 3` is true on thinks 1, 2, 6, 7, 8, 12, 13, 14. After the
 *   fall on think 3, the last true sample is think 2's, so `linger 0.3` is true
 *   on thinks 3 and 4 and false on think 5, exactly 300 ms after it. Every
 *   true sample starts the window again: timed from think 1, where the bit
 *   rose, it would end on think 4. The same holds after think 8. 0.3 is held
 *   at f32 as 0.300000011920929, whose unrounded product with 1000 lies past
 *   300; rounded by the profile it is 300, so the window ends on think 5 at
 *   either precision. A comparison of at most the duration, or the unrounded
 *   product, would keep it true there.
 * - Left out, the duration is 1 second: a single true sample on think 1 keeps
 *   the rule firing through think 10 and ends at think 11, 1000 ms after.
 * - With 0 or a negative duration only true samples give true.
 * - Two `linger` in one chain keep two last true samples: the first is true on
 *   thinks 1 and 2, its window ending on think 3, and the second, reading it,
 *   is true through think 3 and ends on think 4. A time shared by the two
 *   would keep the first true longer.
 * - A bare presence-gated sensor's presence is the bit: `signal period 4`
 *   delivers the falsy 0 on thinks 4, 8 and 12. Its first sample, on think 1,
 *   is false with no true sample kept, and gives false; `linger 0.2` is true on
 *   each delivery and on the think after, and false 200 ms after.
 *
 * DO reads the signal's value on a firing think whose bit is true, and nil on
 * the thinks `linger` adds after the fall.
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

const CASE_ID = "linger-window";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { linger } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const countMod = (divisor: number) => [tiles.counter, op(CoreOpId.Modulo), literal(divisor)];
  const firstThink = () => [tiles.counter, op(CoreOpId.EqualTo), literal(1)];

  const whens = [
    [...countMod(6), op(CoreOpId.LessThan), literal(3), linger, literal(0.3)],
    [...firstThink(), linger],
    [...countMod(2), linger, literal(0)],
    [...countMod(2), linger, literal(-1)],
    [...firstThink(), linger, literal(0.2), linger, literal(0.2)],
    [tiles.signal, tiles.period, literal(4), linger, literal(0.2)],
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Linger.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = Array.from({ length: 14 }, (_, index) => index + 1);
  const samples = (reads: string, gives: string) => ({ thinks: everyThink, reads, gives });
  const odd = "10".repeat(7);
  const firstOnly = `1${"0".repeat(13)}`;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // One entry per `linger` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Linger.actionId), [
      samples("11000111000111", "11110111110111"),
      samples(firstOnly, "11111111110000"),
      samples(odd, odd),
      samples(odd, odd),
      samples(firstOnly, "11000000000000"),
      samples("11000000000000", "11100000000000"),
      samples("00010001000100", "00011001100110"),
    ]);

    // One entry per `emit when` call site, in authoring order: `true` or the
    // delivered 0 where the signal's bit is true, nil on the thinks after.
    const reading = (thinks: number[], trueOn: number[], value: string) =>
      thinks.map((think) => [think, trueOn.includes(think) ? value : "nil"]);
    const oddThinks = everyThink.filter((think) => think % 2 === 1);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        reading([1, 2, 3, 4, 6, 7, 8, 9, 10, 12, 13, 14], [1, 2, 6, 7, 8, 12, 13, 14], "bool 1"),
        reading(everyThink.slice(0, 10), [1], "bool 1"),
        reading(oddThinks, oddThinks, n(1)),
        reading(oddThinks, oddThinks, n(1)),
        reading([1, 2, 3], [1], "bool 1"),
        reading([4, 5, 8, 9, 12, 13], [4, 8, 12], n(0)),
      ]
    );
  }
});
