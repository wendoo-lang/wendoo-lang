/**
 * Corpus case `async-shaper-value-reader`. The asynchronous value shaper
 * `defer double`, which settles with twice the number it is handed one think
 * after its dispatch, inside a WHEN expression, in an actuator's argument and
 * after an operand that is nothing on some thinks, over nine thinks:
 *
 * ```
 * WHEN [counter defer double + 1]        DO [emit when]
 *                                        DO [emit counter defer double]
 * WHEN [signal period 3 defer double]    DO [emit when]
 * ```
 *
 * `defer double` reads the operand directly before it, receives its value in
 * its signal slot, and parks its rule where it stands. On the next think the
 * rule resumes there and the enclosing expression goes on with the settled
 * value: the first rule adds 1 to it and its WHEN result is 2c + 1 for the
 * count c read before the park; the second rule, whose empty WHEN fires every
 * think, parks in its DO and passes 2c to `emit`. Each rule completes on its
 * resume think and samples again on the next, so the counters read on the odd
 * thinks alone.
 *
 * `signal period 3` is nothing on every think but each third, and a value
 * reader is not called on nothing: on those thinks `defer double` is not
 * dispatched, the third rule does not park, its result is nothing and the rule
 * does not fire, so the rule samples again on the very next think -- thinks 1
 * and 2 both read the signal. On thinks 3, 6 and 9 the signal is 0, which is
 * dispatched and parks the rule; the settled 0 reaches the gate on the resume
 * think, where the presence gate of a bare presence-gated sensor followed by a
 * value shaper reads it as present, so the rule fires with 0 on thinks 4 and 7.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, newBrain, numberLiteral, operatorTile } from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  eventKinds,
  mintCase,
  numberToken,
  shaperSamples,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "async-shaper-value-reader";

/** Amount the first rule adds to the settled value. */
const OFFSET = 1;

/** Period of the signal: present, as the number 0, on every third think. */
const SIGNAL_PERIOD = 3;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const plus = operatorTile(environment, CoreOpId.Add);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.counter, tiles.deferDouble, plus, literal(OFFSET));
  appendDo(firstRule, tiles.emitWhen);

  appendDo(page.appendNewRule()!, tiles.emit, tiles.counter, tiles.deferDouble);

  const absent = page.appendNewRule()!;
  appendWhen(absent, tiles.signal, tiles.period, literal(SIGNAL_PERIOD), tiles.deferDouble);
  appendDo(absent, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferDouble.actionId },
    { op: Op.AWAIT },
    { op: Op.WHEN_END_PRESENT },
  ]);

  const counter = `action ${ConformanceHostActions.Counter.actionId.toString(16)}`;
  const deferDouble = `action ${ConformanceHostActions.DeferDouble.actionId.toString(16)}`;
  const signal = `action ${ConformanceHostActions.Signal.actionId.toString(16)}`;
  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const emitWhen = `action ${ConformanceHostActions.EmitWhen.actionId.toString(16)}`;
  const doubled = [counter, deferDouble, counter, deferDouble];
  // The first two rules park on the odd thinks and resume on the even ones.
  // The third parks on thinks 3, 6 and 9 and resumes on the think after;
  // on every other think it reads the signal and completes unparked.
  const perThink = [
    [...doubled, signal],
    [emitWhen, emit, signal],
    [...doubled, signal, deferDouble],
    [emitWhen, emit, emitWhen],
    [...doubled, signal],
    [emitWhen, emit, signal, deferDouble],
    [emitWhen, ...doubled],
    [emitWhen, emit, signal],
    [...doubled, signal, deferDouble],
  ];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);
    const n = (value: number) => numberToken(value, variant.precision);
    const atThinks = (pairs: [number, number][]) => pairs.map(([think, value]) => [think, n(value)]);
    const results = (actionId: number) =>
      [...actionCallsBySite(variant.trace, actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      );

    // One entry per `defer double` call site, in authoring order: each
    // receives its operand's value in its signal slot and returns a pending
    // handle; the third is dispatched only on the thinks the signal is present.
    const counted = {
      thinks: [1, 3, 5, 7, 9],
      args: [1, 2, 3, 4, 5].map(n),
      results: ["async", "async", "async", "async", "async"],
    };
    assert.deepEqual(shaperSamples(variant.trace, ConformanceHostActions.DeferDouble.actionId), [
      counted,
      counted,
      { thinks: [3, 6, 9], args: [n(0), n(0), n(0)], results: ["async", "async", "async"] },
    ]);

    // The signal is read on every think the third rule is not parked: nothing
    // twice in a row at the start, then 0 every third think.
    assert.deepEqual(results(ConformanceHostActions.Signal.actionId), [
      [
        [1, "nil"],
        [2, "nil"],
        [3, n(0)],
        [5, "nil"],
        [6, n(0)],
        [8, "nil"],
        [9, n(0)],
      ],
    ]);

    // The settled value goes on into the expression enclosing the shaper.
    assert.deepEqual(results(ConformanceHostActions.EmitWhen.actionId), [
      atThinks([
        [2, 2 * 1 + OFFSET],
        [4, 2 * 2 + OFFSET],
        [6, 2 * 3 + OFFSET],
        [8, 2 * 4 + OFFSET],
      ]),
      atThinks([
        [4, 0],
        [7, 0],
      ]),
    ]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.args])
      ),
      [
        atThinks([
          [2, 2],
          [4, 4],
          [6, 6],
          [8, 8],
        ]),
      ]
    );
  }
});
