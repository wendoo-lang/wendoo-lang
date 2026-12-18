/**
 * Corpus case `timing-shapers-duration-argument`. The duration of the core
 * timing shapers read from a variable that holds a not-a-number and then
 * changes, and from an expression that evaluates to nothing on the odd
 * thinks, over ten thinks 100 ms apart:
 *
 * ```
 * WHEN [counter < 3]                                    DO [d = not a number]
 * WHEN [counter == 3]                                   DO [d = 0.5]
 * WHEN [counter == 5]                                   DO [d = 0.3]
 * WHEN [counter sustained d]                            DO [emit when]
 * WHEN [counter == 1 linger d]                          DO [emit when]
 * WHEN [counter cooldown d]                             DO [emit when]
 * WHEN [counter sustained 0.3 + signal period 2]        DO [emit when]
 * WHEN [counter mod 3 == 0 linger 0.3 + signal period 2] DO [emit when]
 * WHEN [counter cooldown 0.3 + signal period 2]         DO [emit when]
 * ```
 *
 * Think `i` is at `100 * i` ms and each counter reads `i`. Each shaper reads
 * its duration on every sample. A duration that is not a number gives false,
 * after the sample's bit has done what it does on any sample in `sustained`
 * and `linger`; `cooldown` passes nothing on it.
 *
 * - `d` is not a number on thinks 1 and 2, 0.5 on thinks 3 and 4 and 0.3 from
 *   think 5. `sustained d` begins its run on think 1 though it gives false,
 *   gives false on thinks 3 and 4, 200 and 300 ms into the run, and true from
 *   think 5, 400 ms in, against 0.3. A run begun on think 3 would wait for
 *   think 6. A duration kept from its first read, not a number, would never
 *   give true, and one kept from the first number read, 0.5, would wait for
 *   think 6.
 * - `linger d` keeps think 1's true sample though it gives false there: it is
 *   true on thinks 3 and 4, 200 and 300 ms after it, against 0.5, and false
 *   from think 5, 400 ms after, against 0.3.
 * - `cooldown d` passes nothing on thinks 1 and 2, so think 3 passes, the
 *   first sample to pass since the reset; then every 300 ms, thinks 6 and 9.
 * - An argument that evaluates to nothing is the call's gate, as for any
 *   action call: `0.3 + signal period 2` is 0.3 on the even thinks and
 *   nothing on the odd ones, where the shaper is not called, the chain's bit
 *   is false and the call site's state is left as it was. `sustained` begins
 *   its run on think 2, not on think 1, and is true from think 6, 400 ms into
 *   it. `linger` never sees the true samples of thinks 3 and 9, so it is
 *   false on thinks 4 and 10, and true on thinks 6 and 8 from the one it sees
 *   on think 6. `cooldown` passes on thinks 2, 6 and 10.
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
  shaperSamples,
  slotTokens,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "timing-shapers-duration-argument";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { sustained, linger, cooldown } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const d = numberVariable(brainDef, "d");
  const halfTicking = () => [literal(0.3), op(CoreOpId.Add), tiles.signal, tiles.period, literal(2)];

  appendWhen(firstRule, tiles.counter, op(CoreOpId.LessThan), literal(3));
  appendDo(firstRule, d, op(CoreOpId.Assign), tiles.notANumber);

  const whens = [
    [
      [tiles.counter, op(CoreOpId.EqualTo), literal(3)],
      [d, op(CoreOpId.Assign), literal(0.5)],
    ],
    [
      [tiles.counter, op(CoreOpId.EqualTo), literal(5)],
      [d, op(CoreOpId.Assign), literal(0.3)],
    ],
    [[tiles.counter, sustained, d], [tiles.emitWhen]],
    [[tiles.counter, op(CoreOpId.EqualTo), literal(1), linger, d], [tiles.emitWhen]],
    [[tiles.counter, cooldown, d], [tiles.emitWhen]],
    [[tiles.counter, sustained, ...halfTicking()], [tiles.emitWhen]],
    [
      [tiles.counter, op(CoreOpId.Modulo), literal(3), op(CoreOpId.EqualTo), literal(0), linger, ...halfTicking()],
      [tiles.emitWhen],
    ],
    [[tiles.counter, cooldown, ...halfTicking()], [tiles.emitWhen]],
  ];
  for (const [when, act] of whens) {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...when!);
    appendDo(rule, ...act!);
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
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.NotANumber.actionId },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const evenThinks = [2, 4, 6, 8, 10];
  const all = (reads: string, gives: string) => ({ thinks: everyThink, reads, gives });
  const even = (reads: string, gives: string) => ({ thinks: evenThinks, reads, gives });
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      all("1111111111", "0000111111"),
      even("11111", "00111"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Linger.actionId), [
      all("1000000000", "0011000000"),
      even("00100", "00110"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Cooldown.actionId), [
      all("1111111111", "0010010010"),
      even("11111", "10101"),
    ]);

    // The duration each sample read: `d` as the rules before set it, and 0.3
    // on the even thinks.
    const durationsOf = (actionId: number) =>
      shaperSamples(variant.trace, actionId).map((site) => site.args.map(slotTokens));
    const read = [n(Number.NaN), n(Number.NaN), n(0.5), n(0.5), ...[5, 6, 7, 8, 9, 10].map(() => n(0.3))];
    const tenth = evenThinks.map(() => n(0.3));
    for (const actionId of [
      CoreHostActions.Sustained.actionId,
      CoreHostActions.Linger.actionId,
      CoreHostActions.Cooldown.actionId,
    ]) {
      assert.deepEqual(durationsOf(actionId), [read, tenth]);
    }

    // One entry per `emit when` call site that ran, in authoring order.
    const reading = (thinks: number[], value: (think: number) => string) =>
      thinks.map((think) => [think, value(think)]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        reading([5, 6, 7, 8, 9, 10], (think) => n(think)),
        reading([3, 4], () => "nil"),
        reading([3, 6, 9], (think) => n(think)),
        reading([6, 8, 10], (think) => n(think)),
        reading([6, 8], (think) => (think === 6 ? "bool 1" : "nil")),
        reading([2, 6, 10], (think) => n(think)),
      ]
    );
  }
});
