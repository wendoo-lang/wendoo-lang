/**
 * Corpus case `placed-nil-async-suppressed`. An asynchronous sensor and an
 * asynchronous actuator each given a `ticks` value that reads nil off a
 * `Point` variable no rule assigns:
 *
 * ```
 * WHEN [defer read 1 ticks lost.x]  DO [emit 1]
 * DO [defer echo 2 ticks lost.x]
 *   DO [emit 2]
 * ```
 *
 * A suppressed asynchronous call records no dispatch line, and the rule
 * that makes it does not park. The sensor never dispatches and reads nil,
 * so its rule never fires. The actuator's rule does not park: its child
 * rule, spawned after the call, runs in the same think, and the rule runs
 * again on every later think. The trace pins that the child rule's emit is
 * the only line of every think.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreFuncId, Op } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, newBrain, numberLiteral, pointVariable } from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "placed-nil-async-suppressed";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  const lost = pointVariable(brainDef, "lost");
  appendWhen(firstRule, tiles.deferRead, literal(1), tiles.ticks, lost, tiles.pointX);
  appendDo(firstRule, tiles.emit, literal(1));

  const deferring = page.appendNewRule()!;
  appendDo(deferring, tiles.deferEcho, literal(2), tiles.ticks, lost, tiles.pointX);
  appendDo(deferring.appendNewRule()!, tiles.emit, literal(2));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotEqualToNumberNil },
    { op: Op.JMP_IF_FALSE },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferRead.actionId },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
    { op: Op.AWAIT },
  ]);

  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  // Neither asynchronous call dispatches, and the child rule emits on every think.
  const perThink = minted.entry.schedule.map(() => [emitEvent]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);
    for (const line of traceLines(variant.trace, `${emitEvent} `)) {
      assert.ok(line.endsWith(`args 1 ${numberToken(2, variant.precision)} result void`), `unexpected emit: ${line}`);
    }
  }
});
