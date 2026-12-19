/**
 * Corpus case `timing-shaper-compositions`. Combinations of the timing
 * shapers with each other and with `invert`, `nth` and `once`, over eighteen
 * thinks 100 ms apart:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n mod 8 > 3 invert sustained 0.2]       DO [emit when]
 * WHEN [n mod 8 > 3 sustained 0.2 invert]       DO [emit when]
 * WHEN [n mod 8 > 3 sustained 0.2 linger 0.3]   DO [emit when]
 * WHEN [n mod 2 nth 2 linger 0.3]               DO [emit when]
 * WHEN [n mod 2 nth 2 linger 0.5]               DO [emit when]
 * WHEN [n cooldown 0.3 once]                    DO [emit when]
 * WHEN [n cooldown 0.1 once]                    DO [emit when]
 * WHEN [n mod 5 mod 3 sustained 0.1 nth 2]      DO [emit when]
 * WHEN [n mod 5 mod 3 nth 2 sustained 0.1]      DO [emit when]
 * ```
 *
 * Think `i` is at `100 * i` ms and `n` reads `i`. Each shaper reads the bit
 * the one before it gives.
 *
 * - `n mod 8 > 3` is true on thinks 4 to 7 and 12 to 15. Under `invert` the
 *   runs are thinks 1 to 3, 8 to 11 and 16 to 18, the first starting on the
 *   first sample, and `sustained 0.2` is true from 200 ms into each: thinks
 *   3, 10, 11 and 18. The signal's bit is false there, so DO reads nil.
 * - Reversed, `sustained 0.2` is true on thinks 6, 7, 14 and 15, 200 ms into
 *   each run of the signal, and `invert` fires on every other think, the
 *   first 200 ms of each run included. DO reads true on thinks 4, 5, 12 and
 *   13 and nil on the rest.
 * - `sustained 0.2 linger 0.3` is true from think 6 to think 9 and from
 *   think 14 to think 17: from 200 ms into each run until 300 ms after the
 *   run's last true think, 7 and 15, on the thinks less than 300 ms after
 *   it. DO reads true while the signal is true and nil on thinks 8, 9, 16 and
 *   17.
 * - `n mod 2` rises on the odd thinks and `nth 2` gives a pulse on every
 *   other rise: thinks 3, 7, 11 and 15. `linger 0.3` is true on each pulse
 *   and the two thinks after it. `linger 0.5` is true from think 3 on: each
 *   pulse comes 400 ms after the one before, inside its window, and starts
 *   the window again, so think 8, 500 ms after the pulse of think 3, is
 *   true. DO reads the signal's value, 1, on the odd thinks and nil on the
 *   even ones.
 * - `n` is true on every think. `cooldown 0.3` passes thinks 1, 4, 7, 10, 13
 *   and 16, each a single think with a false think after it, so `once`
 *   passes each. `cooldown 0.1` passes every think, 100 ms after the last,
 *   so `once` reads a bit that never falls and fires on think 1 alone. DO
 *   reads `n`.
 * - `n mod 5 mod 3` is 1, 2, 0, 1, 0 in turn: runs of two thinks, starting
 *   on thinks 1, 6, 11 and 16, and runs of one, on thinks 4, 9 and 14.
 *   `sustained 0.1` is true on the second think of each run of two, thinks
 *   2, 7, 12 and 17, and never in a run of one; `nth 2` passes every other
 *   one, thinks 7 and 17, where DO reads the signal's value, 2. Reversed,
 *   `nth 2` counts the runs of one too and pulses on thinks 4, 9 and 14,
 *   each a single think, which `sustained 0.1` never holds for 100 ms: the
 *   rule never fires.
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
  coreOnceTile,
  newBrain,
  numberLiteral,
  numberVariable,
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

const CASE_ID = "timing-shaper-compositions";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { invert, nth, sustained, linger, cooldown } = coreBitShaperTiles(environment);
  const once = coreOnceTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const n = numberVariable(brainDef, "n");
  const runs = () => [n, op(CoreOpId.Modulo), literal(8), op(CoreOpId.GreaterThan), literal(3)];
  const odd = () => [n, op(CoreOpId.Modulo), literal(2)];
  const longAndShort = () => [n, op(CoreOpId.Modulo), literal(5), op(CoreOpId.Modulo), literal(3)];

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  for (const when of [
    [...runs(), invert, sustained, literal(0.2)],
    [...runs(), sustained, literal(0.2), invert],
    [...runs(), sustained, literal(0.2), linger, literal(0.3)],
    [...odd(), nth, literal(2), linger, literal(0.3)],
    [...odd(), nth, literal(2), linger, literal(0.5)],
    [n, cooldown, literal(0.3), once],
    [n, cooldown, literal(0.1), once],
    [...longAndShort(), sustained, literal(0.1), nth, literal(2)],
    [...longAndShort(), nth, literal(2), sustained, literal(0.1)],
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Invert.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Sustained.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Linger.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Nth.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Cooldown.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
  ]);

  const everyThink = Array.from({ length: 18 }, (_, index) => index + 1);
  const samples = (reads: string, gives: string) => ({ thinks: everyThink, reads, gives });
  const runs = "000111100001111000";
  const runsHeld = "000001100000011000";
  const odd = "101010101010101010";
  const everyOtherRise = "001000100010001000";
  const longAndShort = "110101101011010110";
  const everyThirdThink = "100100100100100100";
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // One entry per call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Invert.actionId), [
      samples(runs, "111000011110000111"),
      samples(runsHeld, "111110011111100111"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      samples("111000011110000111", "001000000110000001"),
      samples(runs, runsHeld),
      samples(runs, runsHeld),
      samples(longAndShort, "010000100001000010"),
      samples("000100001000010000", "0".repeat(18)),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Linger.actionId), [
      samples(runsHeld, "000001111000011110"),
      samples(everyOtherRise, "001110111011101110"),
      samples(everyOtherRise, "001111111111111111"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Nth.actionId), [
      samples(odd, everyOtherRise),
      samples(odd, everyOtherRise),
      samples("010000100001000010", "000000100000000010"),
      samples(longAndShort, "000100001000010000"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Cooldown.actionId), [
      samples("1".repeat(18), everyThirdThink),
      samples("1".repeat(18), "1".repeat(18)),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      samples(everyThirdThink, everyThirdThink),
      samples("1".repeat(18), `1${"0".repeat(17)}`),
    ]);

    // One entry per `emit when` call site that ran, in authoring order: the
    // thinks it runs on and the WHEN result it reads on each.
    const yes = "bool 1";
    const oddValue = (think: number) => [think, think % 2 === 1 ? n(1) : "nil"];
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [3, 10, 11, 18].map((think) => [think, "nil"]),
        [1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 16, 17, 18].map((think) => [
          think,
          [4, 5, 12, 13].includes(think) ? yes : "nil",
        ]),
        [6, 7, 8, 9, 14, 15, 16, 17].map((think) => [think, [6, 7, 14, 15].includes(think) ? yes : "nil"]),
        [3, 4, 5, 7, 8, 9, 11, 12, 13, 15, 16, 17].map(oddValue),
        everyThink.slice(2).map(oddValue),
        [1, 4, 7, 10, 13, 16].map((think) => [think, n(think)]),
        [[1, n(1)]],
        [
          [7, n(2)],
          [17, n(2)],
        ],
      ]
    );
  }
});
