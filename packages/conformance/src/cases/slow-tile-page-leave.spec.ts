/**
 * Corpus case `slow-tile-page-leave`. An asynchronous bytecode-bound action
 * whose page is left, once while its body waits on a host handle and then each
 * time before its body has started:
 *
 * ```
 * page 1: DO [slow tile]
 *         WHEN [signal period 2] DO [switch page 2]
 * page 2: DO [switch page 1]
 * ```
 *
 * `slow tile`'s body emits 1, awaits `defer echo 7 ticks 3`, emits 2, awaits
 * the same again, then emits 3. A body dispatched by `ACTION_CALL_ASYNC` first
 * runs in the round after its dispatch. On think 1 the first rule dispatches
 * the body; on think 2 the body emits 1 and parks on its first wait, and the
 * second rule switches page 2, whose rule switches back on think 3. From then
 * on page 1 is entered on every even think, and its first rule dispatches a
 * body that the second rule's switch, later in the same round, leaves before
 * it starts. The cancellation cascade cancels each body with its page: the
 * parked one does not resume when its wait settles, and no later one starts.
 * The trace pins one emit of 1, no emit of 2, a single wait dispatched, and no
 * fault.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendPage,
  appendWhen,
  conformanceTiles,
  corePageTiles,
  newBrain,
  numberLiteral,
} from "../authoring";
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

const CASE_ID = "slow-tile-page-leave";

/** Thinks between two deliveries of the sensor gating the switch away from page 1. */
const SWITCH_PERIOD = 2;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendDo(firstRule, tiles.slowTile);

  const switcher = page.appendNewRule()!;
  appendWhen(switcher, tiles.signal, tiles.period, literal(SWITCH_PERIOD));
  appendDo(switcher, pageTiles.switchPage, literal(2));

  const second = appendPage(brainDef);
  appendDo(second.firstRule, pageTiles.switchPage, literal(1));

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
  // Think 2: the body dispatched on think 1 runs before the switch. Thinks 4
  // and 6: the body dispatched in the round never runs. No think holds the
  // emit of 2 the parked body would make on resuming.
  const perThink = [
    [tile, signal],
    [emit, wait, signal, switchPage],
    [switchPage],
    [tile, signal, switchPage],
    [switchPage],
    [tile, signal, switchPage],
  ];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0, "a cancelled body ends without faulting");
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    const emitted = traceLines(variant.trace, `${emit} `).map((line) => line.split(" ").slice(6, 8).join(" "));
    assert.deepEqual(emitted, [numberToken(CONFORMANCE_SLOW_TILE_BODY.before, variant.precision)]);
    assert.equal(traceLines(variant.trace, `${wait} `).length, 1, "only the first body reaches its wait");
  }
});
