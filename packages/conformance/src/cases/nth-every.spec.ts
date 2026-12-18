/**
 * Corpus case `nth-every`. Seven call sites of the core `nth` shaper reading
 * the same signal with different numbers, over eighteen thinks:
 *
 * ```
 * WHEN [counter mod 3 nth]       DO [emit when]
 * WHEN [counter mod 3 nth 3]     DO [emit when]
 * WHEN [counter mod 3 nth 1]     DO [emit when]
 * WHEN [counter mod 3 nth 0]     DO [emit when]
 * WHEN [counter mod 3 nth -2]    DO [emit when]
 * WHEN [counter mod 3 nth 2.5]   DO [emit when]
 * WHEN [counter mod 3 nth 2.4]   DO [emit when]
 * ```
 *
 * `nth` keeps a count and the bit it last read, 0 and false after a reset. A
 * sample whose bit is true where the bit before was false is a rise and adds 1
 * to the count; a rise that brings the count to `n` or more gives true and
 * sets the count to 0 again; every other sample gives false. Each counter
 * reads the think's ordinal, so `counter mod 3` is 1, 2, 0, 1, 2, 0, ... and
 * its bit 1, 1, 0, repeated: it rises on thinks 1, 4, 7, 10, 13 and 16, the
 * first of them the first sample after the reset, and it is held true on the
 * thinks after each rise, which count nothing.
 *
 * - `n` left out is 2: the first rule fires on the 2nd, 4th and 6th rise,
 *   thinks 4, 10 and 16. A count left standing after a firing would fire on
 *   every rise from the 2nd.
 * - `n` 3 fires on the 3rd and 6th rise, thinks 7 and 16.
 * - `n` 1, 0 and -2 fire on every rise: the count reaches 1 on each, which is
 *   `n` or more.
 * - `n` 2.5 and 2.4 are compared as they are, not rounded: the count meets
 *   each on the 3rd rise, so both fire on thinks 7 and 16, as `n` 3 does. A
 *   number rounded to the nearest whole one would make 2.4 a 2 and fire on
 *   the 2nd rise.
 *
 * DO reads the signal's value, 1 on every rise.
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
  shaperSamples,
  slotTokens,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "nth-every";

/** The number placed after each `nth`, in rule order; undefined where it is left out. */
const EVERY = [undefined, 3, 1, 0, -2, 2.5, 2.4];

/** The thinks `counter mod 3` rises on. */
const RISES = [1, 4, 7, 10, 13, 16];

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { nth } = coreBitShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  for (const [index, n] of EVERY.entries()) {
    const rule = index === 0 ? firstRule : page.appendNewRule()!;
    const placed = n === undefined ? [] : [literal(n)];
    appendWhen(rule, tiles.counter, operatorTile(environment, CoreOpId.Modulo), literal(3), nth, ...placed);
    appendDo(rule, tiles.emitWhen);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Nth.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  const everyThink = Array.from({ length: 18 }, (_, index) => index + 1);
  const firingOn = (thinks: number[]) => everyThink.map((think) => (thinks.includes(think) ? "1" : "0")).join("");
  const firings = [[4, 10, 16], [7, 16], RISES, RISES, RISES, [7, 16], [7, 16]];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    // One entry per `nth` call site, in rule order.
    const reads = "110".repeat(6);
    assert.deepEqual(
      bitShaperSamples(variant.trace, CoreHostActions.Nth.actionId),
      firings.map((thinks) => ({ thinks: everyThink, reads, gives: firingOn(thinks) }))
    );

    // Each `nth` reads its number on every sample; one left out reads nil.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Nth.actionId).map((site) => [...new Set(site.args.map(slotTokens))]),
      EVERY.map((every) => [every === undefined ? "nil" : n(every)])
    );

    // One entry per `emit when` call site, in rule order.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      firings.map((thinks) => thinks.map((think) => [think, n(1)]))
    );
  }
});
