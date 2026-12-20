/**
 * Corpus case `async-shaper-firing-record`. A rule whose trailing chain ends
 * in the asynchronous bit shaper `defer invert`, which settles with the
 * opposite of the bit it is handed two thinks after its dispatch, and an
 * `otherwise` rule below it, over nine thinks:
 *
 * ```
 * WHEN [counter mod 2 defer invert]   DO [emit 1]
 * OTHERWISE                           DO [emit 2]
 * ```
 *
 * The first rule parks in its WHEN on thinks 1, 4 and 7 and resumes two thinks
 * later. A rule parked in its WHEN has not reached its gate, so its firing
 * record reads Evaluating for the whole wait, and the `otherwise` rule, which
 * runs on every think and fires only on a DidNotFire, stays quiet. The gate
 * runs on the resume think and reads the settled bit: the counts 1, 2, 3 hand
 * in the bits 1, 0, 1, which settle as 0, 1, 0. On thinks 3 and 9 the gate
 * writes DidNotFire, and the `otherwise` rule, which runs after the resumed
 * rule in that think's round, fires; on think 6 it writes DidFire, the first
 * rule emits, and the `otherwise` rule stays quiet.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { RuleTriggerMode } from "@wendoo/core/brain";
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

const CASE_ID = "async-shaper-firing-record";

/** Divisor of the counter the first rule reads; its remainders give the bits 1, 0, 1 over the three samples. */
const DIVISOR = 2;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const mod = operatorTile(environment, CoreOpId.Modulo);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.counter, mod, literal(DIVISOR), tiles.deferInvert);
  appendDo(firstRule, tiles.emit, literal(1));

  const otherwise = page.appendNewRule()!;
  otherwise.setTrigger(RuleTriggerMode.Otherwise);
  appendDo(otherwise, tiles.emit, literal(2));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferInvert.actionId },
    { op: Op.AWAIT },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Otherwise.actionId },
    { op: Op.WHEN_END_CHAIN },
  ]);

  const counter = `action ${ConformanceHostActions.Counter.actionId.toString(16)}`;
  const deferInvert = `action ${ConformanceHostActions.DeferInvert.actionId.toString(16)}`;
  const otherwise = `action ${CoreHostActions.Otherwise.actionId.toString(16)}`;
  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  // The resumed rule runs ahead of the `otherwise` rule on its resume think.
  const perThink = [
    [counter, deferInvert, otherwise],
    [otherwise],
    [otherwise, emit],
    [counter, deferInvert, otherwise],
    [otherwise],
    [emit, otherwise],
    [counter, deferInvert, otherwise],
    [otherwise],
    [otherwise, emit],
  ];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);
    const n = (value: number) => numberToken(value, variant.precision);

    assert.deepEqual(shaperSamples(variant.trace, ConformanceHostActions.DeferInvert.actionId), [
      { thinks: [1, 4, 7], args: ["bool 1", "bool 0", "bool 1"], results: ["async", "async", "async"] },
    ]);

    // The `otherwise` reads the first rule's record on every think: true only
    // where the resumed gate wrote DidNotFire earlier in the same think.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, CoreHostActions.Otherwise.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [[1, 2, 3, 4, 5, 6, 7, 8, 9].map((think) => [think, think === 3 || think === 9 ? "bool 1" : "bool 0"])]
    );

    // One entry per `emit` call site, in authoring order.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.args])
      ),
      [
        [[6, n(1)]],
        [
          [3, n(2)],
          [9, n(2)],
        ],
      ]
    );
  }
});
