/**
 * Corpus case `once-before-latch-toggle`. `once` placed before `latch` or
 * `toggle` changes nothing, over twelve thinks:
 *
 * ```
 * WHEN [counter mod 3 once latch]   DO [emit when]
 * WHEN [counter mod 3 latch]        DO [emit when]
 * WHEN [counter mod 3 once toggle]  DO [emit when]
 * WHEN [counter mod 3 toggle]       DO [emit when]
 * ```
 *
 * Each root counter reads the think's ordinal, so `counter mod 3` is 1, 2, 0
 * in turn: truthy on thinks 1 and 2, 4 and 5, 7 and 8, 10 and 11, true on the
 * first think, and rising on thinks 1, 4, 7 and 10.
 *
 * - `once` gives true on exactly the samples its bit rises on, the first
 *   sample included, and false between any two of them.
 * - `latch` holds from the first true sample it reads. Read directly, that is
 *   the signal's rise on think 1; read through `once`, it is the same think.
 *   Both rules fire on every think.
 * - `toggle` flips on each rise of the bit it reads. The rises of `once`'s
 *   output are the rises of the signal, thinks 1, 4, 7 and 10, so both
 *   toggles switch on at 1, off at 4, on at 7 and off at 10, and both rules
 *   fire on thinks 1 to 3 and 7 to 9.
 * - DO reads the value of the condition before the chain, `counter mod 3`,
 *   on a firing think where it is truthy, and nil where it is 0: the same in
 *   each pair, since each pair reads the same condition and fires alike.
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

const CASE_ID = "once-before-latch-toggle";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { latch, toggle } = coreBitShaperTiles(environment);
  const once = coreOnceTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const signal = () => [tiles.counter, op(CoreOpId.Modulo), literal(3)];

  appendWhen(firstRule, ...signal(), once, latch);
  appendDo(firstRule, tiles.emitWhen);

  for (const when of [
    [...signal(), latch],
    [...signal(), once, toggle],
    [...signal(), toggle],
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
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Latch.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Toggle.actionId },
  ]);

  const everyThink = Array.from({ length: 12 }, (_, index) => index + 1);
  const signalBits = "110".repeat(4);
  const rises = "100".repeat(4);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: everyThink, reads: signalBits, gives: rises },
      { thinks: everyThink, reads: signalBits, gives: rises },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Latch.actionId), [
      { thinks: everyThink, reads: rises, gives: "1".repeat(12) },
      { thinks: everyThink, reads: signalBits, gives: "1".repeat(12) },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Toggle.actionId), [
      { thinks: everyThink, reads: rises, gives: "111000111000" },
      { thinks: everyThink, reads: signalBits, gives: "111000111000" },
    ]);

    // One entry per `emit when` call site, in authoring order: the thinks it
    // runs on and the WHEN result it reads on each.
    const n = (value: number) => numberToken(value, variant.precision);
    const whenResult = (think: number) => (think % 3 === 0 ? "nil" : n(think % 3));
    const latched = everyThink.map((think) => [think, whenResult(think)]);
    const toggled = [1, 2, 3, 7, 8, 9].map((think) => [think, whenResult(think)]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [latched, latched, toggled, toggled]
    );
  }
});
