/**
 * Corpus case `threshold-absent-signal`. Five `threshold` call sites whose
 * input or bound is nothing on the odd thinks, over eight thinks:
 *
 * ```
 * WHEN [( 8 - counter + signal period 2 ) threshold above 5 below 1]   DO [emit when]
 * WHEN [signal period 2 threshold above 0]                            DO [emit when]
 * WHEN [signal period 2 threshold]                                    DO [emit when]
 * WHEN [counter threshold above signal period 2]                      DO [emit when]
 * DO [emit flag signal period 2 threshold above 0]
 * ```
 *
 * `signal period 2` delivers the number 0 on the even thinks and nothing on
 * the odd ones. A value-reading shaper is not called on a sample whose
 * operand is nothing: no dispatch, its result is nothing, and the state of
 * its call site is untouched. A call one of whose argument values is nothing
 * is not made either. The trace pins:
 *
 * - The first site reads 6, 4, 2 and 0 on the even thinks and is not called
 *   on the odd ones, so its rule does not fire there. On think 4 its input, 4,
 *   lies between its bounds 5 and 1 and gives true: the side held on think 2,
 *   kept across the gap of think 3. A side reset by the gap, or a body that
 *   reads the gap as 0, would give false there; a body called on the gap at
 *   all adds a call on think 3.
 * - The second site reads the signal's 0 itself, which is at its rise bound
 *   of 0, so it gives true and its rule fires on every even think.
 * - The third site reads the same 0 against the rise bound of 0.5 and gives
 *   false, so its rule never fires though the signal is present: a WHEN side
 *   ending in `threshold` gates on the truthiness of its Boolean, not on the
 *   presence of the sensor before it.
 * - The fourth site's operand, `counter`, is read on every think, but its rise
 *   bound is nothing on the odd thinks, so it is called on the even ones
 *   alone. A body called with the bound left nil would take the 0.5 default
 *   and give true on think 1.
 * - On the DO side the call is skipped on the odd thinks, so its result is
 *   nothing, the argument of `emit flag` is nothing, and the actuator is not
 *   called there.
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
  coreThresholdTiles,
  grouped,
  newBrain,
  numberLiteral,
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

const CASE_ID = "threshold-absent-signal";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { threshold, above, below } = coreThresholdTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const signal = () => [tiles.signal, tiles.period, literal(2)];

  appendWhen(
    firstRule,
    ...grouped(
      environment,
      literal(8),
      operatorTile(environment, CoreOpId.Subtract),
      tiles.counter,
      operatorTile(environment, CoreOpId.Add),
      ...signal()
    ),
    threshold,
    above,
    literal(5),
    below,
    literal(1)
  );
  appendDo(firstRule, tiles.emitWhen);

  const atBound = page.appendNewRule()!;
  appendWhen(atBound, ...signal(), threshold, above, literal(0));
  appendDo(atBound, tiles.emitWhen);

  const belowDefault = page.appendNewRule()!;
  appendWhen(belowDefault, ...signal(), threshold);
  appendDo(belowDefault, tiles.emitWhen);

  const absentBound = page.appendNewRule()!;
  appendWhen(absentBound, tiles.counter, threshold, above, ...signal());
  appendDo(absentBound, tiles.emitWhen);

  appendDo(page.appendNewRule()!, tiles.emitFlag, ...signal(), threshold, above, literal(0));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Threshold.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitFlag.actionId },
  ]);

  const evenThinks = [2, 4, 6, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Threshold.actionId);

    // Every site is called on the even thinks alone, with what it reads there.
    const zero = n(0);
    assert.deepEqual(
      samples.map((site) => ({ thinks: site.thinks, args: site.args })),
      [
        { thinks: evenThinks, args: [6, 4, 2, 0].map((input) => `${n(input)} ${n(5)} ${n(1)}`) },
        { thinks: evenThinks, args: evenThinks.map(() => `${zero} ${zero} nil`) },
        { thinks: evenThinks, args: evenThinks.map(() => `${zero} nil nil`) },
        { thinks: evenThinks, args: evenThinks.map((think) => `${n(think)} ${zero} nil`) },
        { thinks: evenThinks, args: evenThinks.map(() => `${zero} ${zero} nil`) },
      ]
    );
    assert.deepEqual(
      samples.map((site) => site.results.map(bitOf).join("")),
      ["1110", "1111", "0000", "1111", "1111"]
    );

    // One entry per `emit when` call site that runs, in authoring order: the
    // third rule's never does. Each firing receives the Boolean.
    const fired = (thinks: number[]) => thinks.map((think) => [think, "bool 1"]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [fired([2, 4, 6]), fired(evenThinks), fired(evenThinks)]
    );

    // `emit flag` is called only where its argument is a Boolean.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitFlag.actionId).values()].map((calls) => ({
        thinks: calls.map((call) => call.think),
        args: calls.map((call) => bitOf(call.args)).join(""),
      })),
      [{ thinks: evenThinks, args: "1111" }]
    );
  }
});
