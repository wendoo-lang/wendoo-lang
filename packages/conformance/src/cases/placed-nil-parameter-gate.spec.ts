/**
 * Corpus case `placed-nil-parameter-gate`. An actuator and a sensor called
 * with a value placed after a parameter word, read off a `Point` variable no
 * rule assigns, beside the same calls given the nil literal and given a number
 * variable a rule assigns:
 *
 * ```
 * DO [defer echo 1 ticks lost.x]
 * WHEN [signal period lost.x]  DO [emit 1]
 * DO [defer echo 2 ticks nil]
 * WHEN [signal period nil]     DO [emit 2]
 * DO [n = 1]
 * DO [defer echo 3 ticks n]
 * WHEN [signal period n]       DO [emit 3]
 * ```
 *
 * A value placed after a parameter word is tested for nothing as a bare value
 * is. `lost.x` reads nil, so neither call reading it ever dispatches and the
 * sensor's rule never fires. A literal is not tested: the calls given the nil
 * literal dispatch with nil in the parameter's slot, which each action reads
 * as its default of one tick. The calls given the assigned variable dispatch
 * with its value. The trace pins that only the four calls given the nil
 * literal or the variable dispatch, and that nothing faults.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  newBrain,
  nilLiteral,
  numberLiteral,
  numberVariable,
  operatorTile,
  pointVariable,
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
import { ConformanceHostActions } from "../profile";

const CASE_ID = "placed-nil-parameter-gate";

/** Value the assigned variable holds, a period and a tick count of one. */
const ASSIGNED = 1;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  const lost = pointVariable(brainDef, "lost");
  appendDo(firstRule, tiles.deferEcho, literal(1), tiles.ticks, lost, tiles.pointX);
  const lostSignal = page.appendNewRule()!;
  appendWhen(lostSignal, tiles.signal, tiles.period, lost, tiles.pointX);
  appendDo(lostSignal, tiles.emit, literal(1));

  appendDo(page.appendNewRule()!, tiles.deferEcho, literal(2), tiles.ticks, nilLiteral(environment));
  const nilSignal = page.appendNewRule()!;
  appendWhen(nilSignal, tiles.signal, tiles.period, nilLiteral(environment));
  appendDo(nilSignal, tiles.emit, literal(2));

  const n = numberVariable(brainDef, "n");
  appendDo(page.appendNewRule()!, n, operatorTile(environment, CoreOpId.Assign), literal(ASSIGNED));
  appendDo(page.appendNewRule()!, tiles.deferEcho, literal(3), tiles.ticks, n);
  const presentSignal = page.appendNewRule()!;
  appendWhen(presentSignal, tiles.signal, tiles.period, n);
  appendDo(presentSignal, tiles.emit, literal(3));

  return brainDef;
}

/** The ` args ...` tail of a trace event line: its arguments and its result. */
function argsTail(line: string): string {
  return line.slice(line.indexOf(" args ") + 1);
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotEqualToNumberNil },
    { op: Op.JMP_IF_FALSE },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Signal.actionId },
  ]);

  const deferEchoEvent = `action ${ConformanceHostActions.DeferEcho.actionId.toString(16)}`;
  const signalEvent = `action ${ConformanceHostActions.Signal.actionId.toString(16)}`;
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  // The deferring rules park for one tick after each dispatch; the sensor rules fire every think.
  const dispatching = [deferEchoEvent, signalEvent, emitEvent, deferEchoEvent, signalEvent, emitEvent];
  const parked = [signalEvent, emitEvent, signalEvent, emitEvent];
  const perThink = [dispatching, parked, dispatching];

  for (const variant of minted.variants) {
    const token = (value: number) => numberToken(value, variant.precision);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    // Each pair holds the call given the nil literal, then the call given the variable.
    const deferEchoTails = [`args 2 ${token(2)} nil async`, `args 2 ${token(3)} ${token(ASSIGNED)} async`];
    const signalTails = [`args 1 nil result ${token(0)}`, `args 1 ${token(ASSIGNED)} result ${token(0)}`];
    const emitTails = [`args 1 ${token(2)} result void`, `args 1 ${token(3)} result void`];
    assert.deepEqual(traceLines(variant.trace, `${deferEchoEvent} `).map(argsTail), [
      ...deferEchoTails,
      ...deferEchoTails,
    ]);
    const perFiring = [signalTails[0], emitTails[0], signalTails[1], emitTails[1]];
    assert.deepEqual(
      traceLines(variant.trace, "action ")
        .filter((line) => !line.startsWith(`${deferEchoEvent} `))
        .map(argsTail),
      [...perFiring, ...perFiring, ...perFiring]
    );
  }
});
