/**
 * Corpus case `placed-parameter-before-bare`. Asynchronous actuator calls that
 * place a `ticks` value before the bare value, the bare value a sensor read:
 *
 * ```
 * DO [defer echo ticks random not-a-number]
 * DO [defer echo ticks lost.x not-a-number]
 * ```
 *
 * A call's values evaluate in the order their tiles are placed, a parameter's
 * value and a bare value alike. In the first call the core random sensor, the
 * `ticks` value, is read before `not-a-number`, the bare value, and the call
 * dispatches with each in its own slot. In the second, the `ticks` value reads
 * nil off a `Point` variable no rule assigns, so the call is suppressed where
 * that value is placed: `not-a-number` is never read and the call never
 * dispatches, on any think. The trace pins the read order and that
 * `not-a-number` is read only by the first call.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreFuncId, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, coreRandomTile, newBrain, pointVariable } from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { CONFORMANCE_RANDOM_DRAWS, ConformanceHostActions } from "../profile";

const CASE_ID = "placed-parameter-before-bare";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);

  appendDo(firstRule, tiles.deferEcho, tiles.ticks, coreRandomTile(environment), tiles.notANumber);

  const lost = pointVariable(brainDef, "lost");
  appendDo(page.appendNewRule()!, tiles.deferEcho, tiles.ticks, lost, tiles.pointX, tiles.notANumber);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotEqualToNumberNil },
    { op: Op.JMP_IF_FALSE },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Random.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.NotANumber.actionId },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
  ]);

  const randomEvent = `action ${CoreHostActions.Random.actionId.toString(16)}`;
  const notANumberEvent = `action ${ConformanceHostActions.NotANumber.actionId.toString(16)}`;
  const deferEchoEvent = `action ${ConformanceHostActions.DeferEcho.actionId.toString(16)}`;
  // The `ticks` value is read before the bare value; the first call parks for a tick after each
  // dispatch, and the suppressed call reads no sensor on any think.
  const dispatching = [randomEvent, notANumberEvent, deferEchoEvent];
  const perThink = [dispatching, [], dispatching];

  for (const variant of minted.variants) {
    const token = (value: number) => numberToken(value, variant.precision);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    // Each value lands in its own slot, listed in slot order: the bare value's slot, then the `ticks` slot.
    const [first, second] = CONFORMANCE_RANDOM_DRAWS.map(token);
    assert.deepEqual(
      traceLines(variant.trace, `${deferEchoEvent} `).map((line) => line.slice(line.indexOf(" args ") + 1)),
      [first, second].map((draw) => `args 2 ${token(Number.NaN)} ${draw} async`)
    );
  }
});
