/**
 * Corpus case `struct-native-added-field`. One root rule capturing an
 * asynchronous native-backed `Anchor` value and storing a field its type lacks,
 * `tag`, by name:
 *
 * ```
 * WHEN [obj = defer anchor] DO [obj.tag = 7.25]
 *   DO [copy = obj]
 *   DO [obj.tag = 9.5]
 *   DO [emit obj.tag]
 *   DO [emit copy.tag]
 *   DO [emit obj.x]
 *   DO [emit obj]
 * ```
 *
 * `Anchor`'s field setter rejects every field id the type does not declare, and
 * a rejected write faults, so a run with no fault shows the stores of `tag`
 * never reach the setter. The field stays on the struct value: `obj` and `copy`
 * front one anchor host object, and each keeps its own `tag`. `obj.x` reads the
 * host object's untouched `x`, and the value whole renders `opaque` followed by
 * its added field.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { CoreTypeIds, type IBrainDef, type WendooEnvironment } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  addedFieldAccessor,
  anchorVariable,
  appendDo,
  appendWhen,
  conformanceTiles,
  newBrain,
  numberLiteral,
  operatorTile,
} from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  assertCompiledStructOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { CONFORMANCE_ANCHOR_READING, CONFORMANCE_ANCHOR_TYPE_ID, ConformanceHostActions } from "../profile";

const CASE_ID = "struct-native-added-field";

/** Value stored as `obj.tag` before the copy; exactly representable at f32. */
const FIRST_TAG = 7.25;

/** Value stored as `obj.tag` after the copy; exactly representable at f32. */
const SECOND_TAG = 9.5;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const assign = () => operatorTile(environment, CoreOpId.Assign);

  const obj = anchorVariable(brainDef, "obj");
  const copy = anchorVariable(brainDef, "copy");
  const tag = addedFieldAccessor(brainDef, CONFORMANCE_ANCHOR_TYPE_ID, "tag", CoreTypeIds.Number);

  appendWhen(firstRule, obj, assign(), tiles.deferAnchor);
  appendDo(firstRule, obj, tag, assign(), numberLiteral(environment, brainDef, FIRST_TAG));

  appendDo(firstRule.appendNewRule()!, copy, assign(), obj);
  appendDo(firstRule.appendNewRule()!, obj, tag, assign(), numberLiteral(environment, brainDef, SECOND_TAG));
  appendDo(firstRule.appendNewRule()!, tiles.emit, obj, tag);
  appendDo(firstRule.appendNewRule()!, tiles.emit, copy, tag);
  appendDo(firstRule.appendNewRule()!, tiles.emit, obj, tiles.anchorX);
  appendDo(firstRule.appendNewRule()!, tiles.emit, obj);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.STORE_VAR_SLOT }]);
  assertCompiledStructOps(minted.program, ["set tag", "get tag", "get x"]);

  const readEvent = `action ${ConformanceHostActions.DeferAnchor.actionId.toString(16)}`;
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  // The rule dispatches and parks on the odd thinks; on the even thinks it
  // resumes and the cascade follows.
  const resumed = [emitEvent, emitEvent, emitEvent, emitEvent];
  const perThink = [[readEvent], resumed, [readEvent], resumed];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    const number = (value: number) => numberToken(value, variant.precision);
    const tokens = [
      number(SECOND_TAG),
      number(FIRST_TAG),
      number(CONFORMANCE_ANCHOR_READING.x),
      `opaque added 1 "tag" ${number(SECOND_TAG)}`,
    ];
    for (const [index, line] of traceLines(variant.trace, `${emitEvent} `).entries()) {
      assert.ok(line.endsWith(` args 1 ${tokens[index % tokens.length]} result void`), `unexpected emit line: ${line}`);
    }
  }
});
