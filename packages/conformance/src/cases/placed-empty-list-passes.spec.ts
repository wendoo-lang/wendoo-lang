/**
 * Corpus case `placed-empty-list-passes`. An actuator call whose repeated
 * value slot takes one placed value that is an empty list, read off a sensor:
 *
 * ```
 * DO [emit all [empty list]]
 * ```
 *
 * An empty list is falsy, and a value whose static type is a list type is a
 * value when `TYPE_CHECK` finds it a list, so the call dispatches. The corpus
 * VM with the smallest opcode set does not implement `TYPE_CHECK`, so the case
 * does not replay there. The trace pins the dispatch carrying the empty list
 * as the gathered list's one element.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { NativeType, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { assertCaseIsStable, assertCompiledOps, eventKinds, mintCase, traceEventsByTick, traceLines } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "placed-empty-list-passes";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);

  appendDo(firstRule, tiles.emitAll, tiles.emptyList);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.TYPE_CHECK, a: NativeType.List }]);

  const emptyListEvent = `action ${ConformanceHostActions.EmptyList.actionId.toString(16)}`;
  const emitAllEvent = `action ${ConformanceHostActions.EmitAll.actionId.toString(16)}`;
  // The call dispatches on every think.
  const think = [emptyListEvent, emitAllEvent];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), [think, think]);
    for (const line of traceLines(variant.trace, `${emitAllEvent} `)) {
      assert.ok(line.endsWith("args 1 list 1 list 0 result void"), `unexpected emit all line: ${line}`);
    }
  }
});
