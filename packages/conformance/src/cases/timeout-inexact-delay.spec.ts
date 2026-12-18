/**
 * Corpus case `timeout-inexact-delay`. A `timeout` whose delay is not exactly
 * representable at f32, read on every think over eight thinks 50 ms apart:
 *
 * ```
 * WHEN [timeout 0.1]   DO [emit 1]
 * ```
 *
 * The timer arms at its first read, think 1 at 50 ms, for `round(delay *
 * 1000)` milliseconds, `round` the profile's result rounding, and fires on the
 * first think whose time reaches the armed time, re-arming from there. 0.1 is
 * held at f32 as 0.100000001490116, whose unrounded product with 1000 lies past
 * 100; rounded by the profile it is 100, as at f64. The timer fires on thinks
 * 3, 5 and 7, exactly 100 ms apart, at either precision. The unrounded product
 * would arm it a little past 150 ms at f32 and fire on think 4, then re-arm
 * a little past 300 ms and fire on think 7.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, coreTimeoutTile, newBrain, numberLiteral } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, traceLines } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "timeout-inexact-delay";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, coreTimeoutTile(environment), literal(0.1));
  appendDo(firstRule, tiles.emit, literal(1));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Timeout.actionId }]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const thinksOf = (actionId: number) =>
      [...actionCallsBySite(variant.trace, actionId).values()].map((calls) => calls.map((call) => call.think));
    assert.deepEqual(thinksOf(CoreHostActions.Timeout.actionId), [[1, 2, 3, 4, 5, 6, 7, 8]]);
    assert.deepEqual(thinksOf(ConformanceHostActions.Emit.actionId), [[3, 5, 7]]);
  }
});
