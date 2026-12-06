/**
 * Corpus case `placed-nil-stops-later-values`. Actuator calls whose first
 * placed value reads nil off a `Point` variable no rule assigns, and whose
 * later value is a read of the core random sensor, beside the same calls whose
 * first value is a number variable a rule assigns:
 *
 * ```
 * DO [emit all lost.x random]
 * DO [defer echo lost.x ticks random]
 * DO [n = 2]
 * DO [emit all n random]
 * DO [defer echo n ticks random]
 * ```
 *
 * A placed value that is nothing suppresses its call where it is placed: no
 * value placed after it evaluates. `lost.x` reads nil, so the random sensor
 * placed after it -- an element of the same repeated slot, and a parameter's
 * value -- is never read, and neither call dispatches. The calls whose first
 * value is the assigned variable read the sensor and dispatch. Every random
 * read takes the next draw of one shared stream, so the trace pins both that
 * no suppressed call reads the sensor and that the dispatching calls carry the
 * draws in order.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  conformanceTiles,
  coreRandomTile,
  newBrain,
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
import { CONFORMANCE_RANDOM_DRAWS, ConformanceHostActions } from "../profile";

const CASE_ID = "placed-nil-stops-later-values";

/** Value the assigned variable holds; exactly representable at f32. */
const ASSIGNED = 2;

/** The ` args ...` tail of a trace event line: its arguments and its result. */
function argsTail(line: string): string {
  return line.slice(line.indexOf(" args ") + 1);
}

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const random = coreRandomTile(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);

  const lost = pointVariable(brainDef, "lost");
  appendDo(firstRule, tiles.emitAll, lost, tiles.pointX, random);
  appendDo(page.appendNewRule()!, tiles.deferEcho, lost, tiles.pointX, tiles.ticks, random);

  const n = numberVariable(brainDef, "n");
  appendDo(
    page.appendNewRule()!,
    n,
    operatorTile(environment, CoreOpId.Assign),
    numberLiteral(environment, brainDef, ASSIGNED)
  );
  appendDo(page.appendNewRule()!, tiles.emitAll, n, random);
  appendDo(page.appendNewRule()!, tiles.deferEcho, n, tiles.ticks, random);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotEqualToNumberNil },
    { op: Op.JMP_IF_FALSE },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Random.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitAll.actionId },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
  ]);

  const randomEvent = `action ${CoreHostActions.Random.actionId.toString(16)}`;
  const emitAllEvent = `action ${ConformanceHostActions.EmitAll.actionId.toString(16)}`;
  const deferEchoEvent = `action ${ConformanceHostActions.DeferEcho.actionId.toString(16)}`;
  // Only the calls given the assigned variable read the sensor; the deferring one parks for a tick.
  const dispatching = [randomEvent, emitAllEvent, randomEvent, deferEchoEvent];
  const perThink = [dispatching, [randomEvent, emitAllEvent], dispatching];

  for (const variant of minted.variants) {
    const token = (value: number) => numberToken(value, variant.precision);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    // No suppressed call took a draw, so the five reads carry the stream's five draws in order.
    const draws = CONFORMANCE_RANDOM_DRAWS.map(token);
    assert.deepEqual(
      traceLines(variant.trace, `${randomEvent} `).map(argsTail),
      draws.map((draw) => `args 0 result ${draw}`)
    );
    const [first, second, third, fourth, fifth] = draws;
    assert.deepEqual(
      traceLines(variant.trace, `${emitAllEvent} `).map(argsTail),
      [first, third, fourth].map((draw) => `args 1 list 2 ${token(ASSIGNED)} ${draw} result void`)
    );
    assert.deepEqual(
      traceLines(variant.trace, `${deferEchoEvent} `).map(argsTail),
      [second, fifth].map((draw) => `args 2 ${token(ASSIGNED)} ${draw} async`)
    );
  }
});
