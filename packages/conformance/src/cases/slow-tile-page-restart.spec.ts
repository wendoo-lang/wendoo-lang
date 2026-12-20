/**
 * Corpus case `slow-tile-page-restart`. An asynchronous bytecode-bound action
 * whose page restarts each time its body waits on a host handle:
 *
 * ```
 * page 1: DO [slow tile]
 *         WHEN [signal period 2] DO [switch page 1]
 * ```
 *
 * `slow tile`'s body emits 1, awaits `defer echo 7 ticks 3`, emits 2, awaits
 * the same again, then emits 3. A `switch page` to the current page restarts
 * it. On each odd think the first rule dispatches a body; on the even think
 * after it the body emits 1 and parks on its first wait, and the second rule
 * restarts the page later in the same round. The cancellation cascade cancels
 * the parked body with the page's rules, so it does not resume when its wait
 * settles, and the body the restarted rule dispatches is the only one that
 * runs after the restart. No body runs past its first wait. The trace pins
 * three emits of 1, no emit of 2, three waits dispatched, and no fault.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, corePageTiles, newBrain, numberLiteral } from "../authoring";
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

const CASE_ID = "slow-tile-page-restart";

/** Thinks between two deliveries of the sensor gating the restart. */
const RESTART_PERIOD = 2;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendDo(firstRule, tiles.slowTile);

  const restarter = page.appendNewRule()!;
  appendWhen(restarter, tiles.signal, tiles.period, literal(RESTART_PERIOD));
  appendDo(restarter, pageTiles.switchPage, literal(1));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.ACTION_CALL_ASYNC },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  const tile = "tile 0";
  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const wait = `action ${ConformanceHostActions.DeferEcho.actionId.toString(16)}`;
  const signal = `action ${ConformanceHostActions.Signal.actionId.toString(16)}`;
  const switchPage = `action ${CoreHostActions.SwitchPage.actionId.toString(16)}`;
  // Odd thinks: the restarted (or first) rule dispatches a body. Even thinks:
  // that body emits 1 and parks, then the restart cancels it; no think holds
  // the emit of 2 a parked body would make on resuming after its wait settles.
  const dispatchThink = [tile, signal];
  const restartThink = [emit, wait, signal, switchPage];
  const perThink = [dispatchThink, restartThink, dispatchThink, restartThink, dispatchThink, restartThink];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0, "a cancelled body ends without faulting");
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    const before = numberToken(CONFORMANCE_SLOW_TILE_BODY.before, variant.precision);
    const emitted = traceLines(variant.trace, `${emit} `).map((line) => line.split(" ").slice(6, 8).join(" "));
    assert.deepEqual(emitted, [before, before, before]);
  }
});
