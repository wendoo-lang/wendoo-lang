/**
 * Corpus case `async-shaper-chain-park`. Two rules whose trailing chain holds
 * the asynchronous bit shaper `defer invert`, which settles with the opposite
 * of the bit it is handed two thinks after its dispatch, over twelve thinks:
 *
 * ```
 * WHEN [counter mod 3 defer invert]          DO [emit when]
 * WHEN [counter mod 3 defer invert invert]   DO [emit when]
 * ```
 *
 * Each rule reads its counter, hands the bit of `counter mod 3` to `defer
 * invert` in its signal slot, and parks there. Nothing of a parked rule runs:
 * no counter read, no `invert`, no DO. The handle settles before the second
 * think after the dispatch, and the rule resumes in that think at the shaper's
 * position with the settled bit: the first rule's gate reads it, and the second
 * rule's `invert` reads it in its signal slot. The counter is not read on the
 * resume, so the settled bit is the one computed from the bit handed in at the
 * call. A resumed rule completes in its resume think and respawns on the next,
 * so each rule's WHEN samples on thinks 1, 4, 7 and 10 alone, once every three
 * thinks for a wait of two, and each counter reads 1 to 4 on them.
 *
 * The counts mod 3 are 1, 2, 0, 1, so the bits handed in are 1, 1, 0, 1 and the
 * settled bits 0, 0, 1, 0. The first rule fires on think 9 alone, where the
 * signal's bit was false: its WHEN result is nil. The second rule's `invert`
 * gives 1, 1, 0, 1, so it fires on thinks 3, 6 and 12, and its WHEN result
 * there is the value of the signal before the chain as it was sampled before
 * the park -- 1, 2 and 1 -- which waits below the chain's bit across the park.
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
  eventKinds,
  mintCase,
  numberToken,
  shaperSamples,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "async-shaper-chain-park";

/** Divisor of the counter both rules read; its remainders give the signal 1, 2, 0, 1 over the four samples. */
const DIVISOR = 3;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { invert } = coreBitShaperTiles(environment);
  const mod = operatorTile(environment, CoreOpId.Modulo);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.counter, mod, literal(DIVISOR), tiles.deferInvert);
  appendDo(firstRule, tiles.emitWhen);

  const followed = page.appendNewRule()!;
  appendWhen(followed, tiles.counter, mod, literal(DIVISOR), tiles.deferInvert, invert);
  appendDo(followed, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferInvert.actionId },
    { op: Op.AWAIT },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Invert.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const counter = `action ${ConformanceHostActions.Counter.actionId.toString(16)}`;
  const deferInvert = `action ${ConformanceHostActions.DeferInvert.actionId.toString(16)}`;
  const invert = `action ${CoreHostActions.Invert.actionId.toString(16)}`;
  const emitWhen = `action ${ConformanceHostActions.EmitWhen.actionId.toString(16)}`;
  const sample = [counter, deferInvert, counter, deferInvert];
  // The thinks between a dispatch and its resume carry no event of either
  // rule. On think 9 the first rule fires and its DO precedes the second
  // rule's `invert`; on the other resume thinks only the second rule fires.
  const perThink = [
    sample,
    [],
    [invert, emitWhen],
    sample,
    [],
    [invert, emitWhen],
    sample,
    [],
    [emitWhen, invert],
    sample,
    [],
    [invert, emitWhen],
  ];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);
    const n = (value: number) => numberToken(value, variant.precision);
    const atThinks = (pairs: [number, number][]) => pairs.map(([think, value]) => [think, n(value)]);

    // Each counter is read on the sampling thinks alone, never on a resume.
    const counted = atThinks([
      [1, 1],
      [4, 2],
      [7, 3],
      [10, 4],
    ]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Counter.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [counted, counted]
    );

    // Each `defer invert` call site receives the bit of `counter mod 3` in its
    // signal slot, and returns a pending handle.
    const dispatched = {
      thinks: [1, 4, 7, 10],
      args: ["bool 1", "bool 1", "bool 0", "bool 1"],
      results: ["async", "async", "async", "async"],
    };
    assert.deepEqual(shaperSamples(variant.trace, ConformanceHostActions.DeferInvert.actionId), [
      dispatched,
      dispatched,
    ]);

    // The `invert` after it reads the settled bit, the opposite of the bit
    // handed in, on each resume think.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Invert.actionId), [
      { thinks: [3, 6, 9, 12], reads: "0010", gives: "1101" },
    ]);

    // One entry per `emit when` call site, in authoring order: the WHEN result
    // each rule's DO receives on the resume thinks it fires.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [[9, "nil"]],
        atThinks([
          [3, 1],
          [6, 2],
          [12, 1],
        ]),
      ]
    );
  }
});
