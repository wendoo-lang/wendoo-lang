/**
 * Corpus case `slow-tile-clock`. An asynchronous bytecode-bound action whose
 * body runs uninterrupted:
 *
 * ```
 * page 1: DO [slow tile]
 * ```
 *
 * `slow tile`'s body emits 1, awaits `defer echo 7 ticks 3`, emits 2, awaits
 * the same again, then emits 3. `defer echo` counts its ticks from the
 * `currentTick` of the context it is called with, so each wait lands in the
 * trace three thinks after the think whose slice dispatched it. On think 1
 * the rule dispatches the body; a body dispatched by `ACTION_CALL_ASYNC` first
 * runs in the round after its dispatch, so on think 2 it emits 1 and
 * dispatches its first wait, which settles before think 5. The body resumes
 * on think 5, emits 2 and dispatches its second wait from tick 5, which
 * settles before think 8, where it emits 3. A body reading the clock of its
 * dispatch think would emit 2 on think 4 and 3 on think 5; one reading the
 * clock of its first slice for its whole life would emit 3 on think 6.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { CONFORMANCE_SLOW_TILE_BODY, ConformanceHostActions } from "../profile";

const CASE_ID = "slow-tile-clock";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.slowTile);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.ACTION_CALL_ASYNC },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
  ]);

  const tile = "tile 0";
  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const wait = `action ${ConformanceHostActions.DeferEcho.actionId.toString(16)}`;
  const perThink = [[tile], [emit, wait], [], [], [emit, wait], [], [], [emit]];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0, "the body runs to its end without faulting");
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    const emitted = traceLines(variant.trace, `${emit} `).map((line) => line.split(" ").slice(6, 8).join(" "));
    assert.deepEqual(emitted, [
      numberToken(CONFORMANCE_SLOW_TILE_BODY.before, variant.precision),
      numberToken(CONFORMANCE_SLOW_TILE_BODY.between, variant.precision),
      numberToken(CONFORMANCE_SLOW_TILE_BODY.after, variant.precision),
    ]);
  }
});
