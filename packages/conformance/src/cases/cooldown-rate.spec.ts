/**
 * Corpus case `cooldown-rate`. Eight call sites of the core `cooldown`
 * shaper, over fourteen thinks 100 ms apart:
 *
 * ```
 * WHEN [counter cooldown 0.3]                   DO [emit when]
 * WHEN [counter mod 4 != 2 cooldown 0.3]        DO [emit when]
 * WHEN [counter cooldown]                       DO [emit when]
 * WHEN [counter cooldown 0]                     DO [emit when]
 * WHEN [counter cooldown -1]                    DO [emit when]
 * WHEN [counter cooldown 0.2 cooldown 0.3]      DO [emit when]
 * WHEN [signal period 2 cooldown 0.3]           DO [emit when]
 * ```
 *
 * `cooldown` keeps the time of the last sample it passed, none after a reset.
 * A true sample passes, gives true and is kept when no sample is kept or its
 * own time less the kept one's is the duration or more; every other sample,
 * a false one or a true one held back, gives false and changes nothing. The
 * duration `d` seconds is `round(d * 1000)` milliseconds, `round` the
 * profile's result rounding, and 1 second when left out. Think `i` is at
 * `100 * i` ms, and each root counter reads `i`.
 *
 * - A bit held true passes on think 1, the first sample after the reset, and
 *   then every 300 ms, exactly the duration: thinks 4, 7, 10 and 13. 0.3 is
 *   held at f32 as 0.300000011920929, whose unrounded product with 1000 lies
 *   past 300; rounded by the profile it is 300, so the passes fall on the
 *   same thinks at either precision. A strict comparison, or the unrounded
 *   product, would pass every fourth think.
 * - `counter mod 4 != 2` is false on thinks 2, 6, 10 and 14. It passes on
 *   thinks 1, 4, 7 and 11: the true samples on thinks 3, 5, 8, 9, 12 and 13
 *   are held back and dropped, and neither they nor the false samples move
 *   the wait. A held-back sample that restarted the wait would hold back
 *   think 4, and a false one that ended it would pass think 3.
 * - Left out, the duration is 1 second: think 1 passes, then think 11.
 * - With 0 or a negative duration every true sample passes.
 * - Two `cooldown` in one chain keep two last passed samples: the first
 *   passes every 200 ms, thinks 1, 3, 5, ..., and the second passes the ones
 *   300 ms or more apart, thinks 1, 5, 9 and 13. A time shared by the two
 *   would hold back the second's first sample.
 * - A bare presence-gated sensor's presence is the bit: `signal period 2`
 *   delivers the falsy 0 on the even thinks, and `cooldown 0.3` passes thinks
 *   2, 6, 10 and 14, reading 0.
 *
 * `cooldown` gives true only on true samples, so DO reads the signal's value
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

const CASE_ID = "cooldown-rate";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { cooldown } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  const whens = [
    [tiles.counter, cooldown, literal(0.3)],
    [tiles.counter, op(CoreOpId.Modulo), literal(4), op(CoreOpId.NotEqualTo), literal(2), cooldown, literal(0.3)],
    [tiles.counter, cooldown],
    [tiles.counter, cooldown, literal(0)],
    [tiles.counter, cooldown, literal(-1)],
    [tiles.counter, cooldown, literal(0.2), cooldown, literal(0.3)],
    [tiles.signal, tiles.period, literal(2), cooldown, literal(0.3)],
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Cooldown.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = Array.from({ length: 14 }, (_, index) => index + 1);
  const samples = (reads: string, gives: string) => ({ thinks: everyThink, reads, gives });
  const on = (thinks: readonly number[]) => everyThink.map((think) => (thinks.includes(think) ? "1" : "0")).join("");
  const all = "1".repeat(14);
  const evenThinks = everyThink.filter((think) => think % 2 === 0);
  const oddThinks = everyThink.filter((think) => think % 2 === 1);
  const firings = {
    held: [1, 4, 7, 10, 13],
    gapped: [1, 4, 7, 11],
    defaulted: [1, 11],
    chained: [1, 5, 9, 13],
    presence: [2, 6, 10, 14],
  };
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // One entry per `cooldown` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Cooldown.actionId), [
      samples(all, on(firings.held)),
      samples("10111011101110", on(firings.gapped)),
      samples(all, on(firings.defaulted)),
      samples(all, all),
      samples(all, all),
      samples(all, on(oddThinks)),
      samples(on(oddThinks), on(firings.chained)),
      samples(on(evenThinks), on(firings.presence)),
    ]);

    // One entry per `emit when` call site, in authoring order.
    const reading = (thinks: readonly number[], value: (think: number) => string) =>
      thinks.map((think) => [think, value(think)]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        reading(firings.held, (think) => n(think)),
        reading(firings.gapped, () => "bool 1"),
        reading(firings.defaulted, (think) => n(think)),
        reading(everyThink, (think) => n(think)),
        reading(everyThink, (think) => n(think)),
        reading(firings.chained, (think) => n(think)),
        reading(firings.presence, () => n(0)),
      ]
    );
  }
});
