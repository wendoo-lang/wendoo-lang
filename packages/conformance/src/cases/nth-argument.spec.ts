/**
 * Corpus case `nth-argument`. The number of the core `nth` shaper read from
 * a variable that changes between samples and holds a not-a-number for one,
 * and from an expression that evaluates to nothing on some samples, over ten
 * thinks:
 *
 * ```
 * DO [t = t + 1]
 * WHEN [t == 2]                                 DO [k = not a number]
 * WHEN [t == 3]                                 DO [k = 2]
 * WHEN [t mod 4 > 1 nth k]                      DO [emit when]
 * WHEN [counter mod 4 > 0 nth signal period 2]  DO [emit when]
 * ```
 *
 * `t` is the think's ordinal. `nth` reads its number on every sample; a
 * value that is not a number, not-a-number included, gives false and counts
 * nothing, after the sample's bit is stored as the bit before the next.
 *
 * - `k` is 0 on think 1, not a number on think 2 and 2 from think 3. The
 *   signal `t mod 4 > 1` is 0, 1, 1, 0, 0, 1, 1, 0, 0, 1: it rises on thinks
 *   2, 6 and 10 and is held on 3 and 7. The rise on think 2 meets the
 *   not-a-number: `nth` gives false and counts nothing, and the bit is stored,
 *   so think 3, where the bit stays true, is no rise. The rise on think 6
 *   counts 1 and the one on think 10 counts 2, which meets `k`, and the rule
 *   fires there alone. A number read once and kept would hold 0 and fire on
 *   every rise; a not-a-number that counted the rise, or that left the bit
 *   unstored so think 3 counted as a rise, would fire on think 6.
 * - An argument that evaluates to nothing is the call's gate, as for any
 *   action call: `signal period 2` delivers 0 on the even thinks and nothing
 *   on the odd ones, so `nth` is not called on an odd think. The chain's bit
 *   is then false, the rule does not fire, and the call site's count and bit
 *   are left as they were. The signal `counter mod 4 > 0` is 1, 1, 1, 0, 1, 1,
 *   1, 0, 1, 1, rising on thinks 1, 5 and 9, all odd. On thinks 2, 6 and 10
 *   `nth` is called with 0. The bit before is false on each: on think 2 it is
 *   the reset's, the skipped think 1 having stored nothing, and on thinks 6
 *   and 10 it is the false bit thinks 4 and 8 stored, the skipped thinks 5 and
 *   9 storing nothing. So each is a rise, and with `n` 0 every rise fires. A
 *   call with nil in the slot would take `n` as 2.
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

const CASE_ID = "nth-argument";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { nth } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const t = numberVariable(brainDef, "t");
  const k = numberVariable(brainDef, "k");

  appendDo(firstRule, t, op(CoreOpId.Assign), t, op(CoreOpId.Add), literal(1));

  const notANumber = page.appendNewRule()!;
  appendWhen(notANumber, t, op(CoreOpId.EqualTo), literal(2));
  appendDo(notANumber, k, op(CoreOpId.Assign), tiles.notANumber);

  const two = page.appendNewRule()!;
  appendWhen(two, t, op(CoreOpId.EqualTo), literal(3));
  appendDo(two, k, op(CoreOpId.Assign), literal(2));

  const variable = page.appendNewRule()!;
  appendWhen(variable, t, op(CoreOpId.Modulo), literal(4), op(CoreOpId.GreaterThan), literal(1), nth, k);
  appendDo(variable, tiles.emitWhen);

  const nothing = page.appendNewRule()!;
  appendWhen(
    nothing,
    tiles.counter,
    op(CoreOpId.Modulo),
    literal(4),
    op(CoreOpId.GreaterThan),
    literal(0),
    nth,
    tiles.signal,
    tiles.period,
    literal(2)
  );
  appendDo(nothing, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Nth.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.NotANumber.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const evenThinks = [2, 4, 6, 8, 10];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // One entry per `nth` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Nth.actionId), [
      { thinks: everyThink, reads: "0110011001", gives: "0000000001" },
      { thinks: evenThinks, reads: "10101", gives: "10101" },
    ]);

    // The number each sample read: `k` as the rules before set it, and the
    // 0 `signal` delivers on the even thinks.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Nth.actionId).map((site) => site.args.map(slotTokens)),
      [[n(0), n(Number.NaN), ...everyThink.slice(2).map(() => n(2))], evenThinks.map(() => n(0))]
    );

    // One entry per `emit when` call site, in authoring order.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [[[10, "bool 1"]], [2, 6, 10].map((think) => [think, "bool 1"])]
    );
  }
});
