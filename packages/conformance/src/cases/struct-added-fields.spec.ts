/**
 * Corpus case `struct-added-fields`. One root rule that captures an
 * asynchronous `Point` value, then stores and reads fields its type lacks,
 * `tag` and `mark`, by name:
 *
 * ```
 * WHEN [pos = defer point] DO [pos.tag = 7.25]
 *   DO [copy = pos]
 *   DO [pos.tag = 9.5]
 *   DO [copy.mark = waypoint]
 *   DO [emit pos.tag]
 *   DO [emit copy.tag]
 *   DO [emit pos.mark]
 *   DO [emit pos]
 *   DO [emit copy]
 * ```
 *
 * `Point` declares `x` and `y` alone, so `SET_FIELD` and `GET_FIELD`, given the
 * names `tag` and `mark`, find no field of the type. A store adds the field to
 * the value or replaces the one it has; the deep copy at `STORE_VAR_SLOT`
 * gives `copy` added fields of its own, so the later store into `pos` leaves
 * `copy.tag` at 7.25 and the store of `mark` leaves `pos` without one. The read
 * of `pos.mark` is nil, so the emit it is placed in does not dispatch. The
 * whole-value emits pin the token of a value with added fields: their count
 * before the slots, and after the slots each field in the order of first store.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { CoreTypeIds, type IBrainDef, type WendooEnvironment } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  addedFieldAccessor,
  appendDo,
  appendWhen,
  conformanceTiles,
  newBrain,
  numberLiteral,
  operatorTile,
  pointVariable,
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
import {
  CONFORMANCE_POINT_CONSTANT,
  CONFORMANCE_POINT_READING,
  CONFORMANCE_POINT_TYPE_ID,
  ConformanceHostActions,
} from "../profile";

const CASE_ID = "struct-added-fields";

/** Value stored as `pos.tag` before the copy; exactly representable at f32. */
const FIRST_TAG = 7.25;

/** Value stored as `pos.tag` after the copy; exactly representable at f32. */
const SECOND_TAG = 9.5;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const assign = () => operatorTile(environment, CoreOpId.Assign);

  const pos = pointVariable(brainDef, "pos");
  const copy = pointVariable(brainDef, "copy");
  const tag = addedFieldAccessor(brainDef, CONFORMANCE_POINT_TYPE_ID, "tag", CoreTypeIds.Number);
  const mark = addedFieldAccessor(brainDef, CONFORMANCE_POINT_TYPE_ID, "mark", CONFORMANCE_POINT_TYPE_ID);

  appendWhen(firstRule, pos, assign(), tiles.deferPoint);
  appendDo(firstRule, pos, tag, assign(), numberLiteral(environment, brainDef, FIRST_TAG));

  appendDo(firstRule.appendNewRule()!, copy, assign(), pos);
  appendDo(firstRule.appendNewRule()!, pos, tag, assign(), numberLiteral(environment, brainDef, SECOND_TAG));
  appendDo(firstRule.appendNewRule()!, copy, mark, assign(), tiles.pointWaypoint);
  appendDo(firstRule.appendNewRule()!, tiles.emit, pos, tag);
  appendDo(firstRule.appendNewRule()!, tiles.emit, copy, tag);
  appendDo(firstRule.appendNewRule()!, tiles.emit, pos, mark);
  appendDo(firstRule.appendNewRule()!, tiles.emit, pos);
  appendDo(firstRule.appendNewRule()!, tiles.emit, copy);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.STORE_VAR_SLOT }]);
  assertCompiledStructOps(minted.program, ["set tag", "set mark", "get tag", "get mark"]);

  const readEvent = `action ${ConformanceHostActions.DeferPoint.actionId.toString(16)}`;
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  // The rule dispatches and parks on the odd thinks; on the even thinks it
  // resumes and the cascade emits all but the nil read of `pos.mark`.
  const resumed = [emitEvent, emitEvent, emitEvent, emitEvent];
  const perThink = [[readEvent], resumed, [readEvent], resumed];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    const number = (value: number) => numberToken(value, variant.precision);
    const slots = ({ x, y }: { x: number; y: number }) => `${number(x)} ${number(y)}`;
    const reading = slots(CONFORMANCE_POINT_READING);
    const tokens = [
      number(SECOND_TAG),
      number(FIRST_TAG),
      `struct 2 added 1 ${reading} "tag" ${number(SECOND_TAG)}`,
      `struct 2 added 2 ${reading} "tag" ${number(FIRST_TAG)} "mark" struct 2 ${slots(CONFORMANCE_POINT_CONSTANT)}`,
    ];
    for (const [index, line] of traceLines(variant.trace, `${emitEvent} `).entries()) {
      assert.ok(line.endsWith(` args 1 ${tokens[index % tokens.length]} result void`), `unexpected emit line: ${line}`);
    }
  }
});
