/**
 * Corpus case `lone-parameter-word`. A sensor and an actuator each called
 * with a parameter word that has no value after it:
 *
 * ```
 * WHEN [signal period]  DO [emit 1]
 * DO [defer echo 7 ticks]
 * ```
 *
 * A lone parameter word places no value. Neither parameter declares that its
 * value may be left out, so the build reports the missing value as a warning
 * and still produces the program. Each call runs with nil in the word's slot,
 * which each action reads as its default of one tick: `signal` reads its
 * signal every think and its rule fires, and `defer echo` parks its rule for
 * one tick and dispatches again on the think after it resumes. The trace pins
 * that each dispatch line carries `nil` in the word's slot.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { ParseDiagCode } from "@wendoo/core/brain/compiler";
import { Op } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, newBrain, numberLiteral } from "../authoring";
import { createConformanceEnvironment } from "../environment";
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

const CASE_ID = "lone-parameter-word";

/** Value `defer echo` is given and its handle resolves to; exactly representable at f32. */
const ECHOED = 7;

/** Reading `signal` returns on a think its period divides. */
const SIGNAL_READING = 0;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.signal, tiles.period);
  appendDo(firstRule, tiles.emit, literal(1));

  appendDo(page.appendNewRule()!, tiles.deferEcho, literal(ECHOED), tiles.ticks);

  return brainDef;
}

test(`${CASE_ID}: the build reports each missing value as a warning and still produces the program`, () => {
  const environment = createConformanceEnvironment("f64");
  const built = environment.linkBrain(build(environment));
  assert.ok(built.program, "a lone parameter word does not withhold the program");
  const reported: string[] = [];
  for (let i = 0; i < built.diagnostics.size(); i++) {
    const diagnostic = built.diagnostics.get(i)!;
    reported.push(`${diagnostic.code}:${diagnostic.severity}`);
  }
  const missingValue = `${ParseDiagCode.ExpectedExpressionInSubExpr}:warning`;
  assert.deepEqual(reported, [missingValue, missingValue]);
});

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Signal.actionId },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferEcho.actionId },
    { op: Op.AWAIT },
  ]);

  const signalEvent = `action ${ConformanceHostActions.Signal.actionId.toString(16)}`;
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const deferEchoEvent = `action ${ConformanceHostActions.DeferEcho.actionId.toString(16)}`;
  // `signal` reads its signal every think; `defer echo` dispatches, parks one tick, and dispatches again.
  const perThink = [
    [signalEvent, emitEvent, deferEchoEvent],
    [signalEvent, emitEvent],
    [signalEvent, emitEvent, deferEchoEvent],
  ];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    for (const line of traceLines(variant.trace, `${signalEvent} `)) {
      assert.ok(
        line.endsWith(`args 1 nil result ${numberToken(SIGNAL_READING, variant.precision)}`),
        `unexpected signal line: ${line}`
      );
    }
    for (const line of traceLines(variant.trace, `${deferEchoEvent} `)) {
      assert.ok(
        line.endsWith(`args 2 ${numberToken(ECHOED, variant.precision)} nil async`),
        `unexpected defer echo line: ${line}`
      );
    }
  }
});
