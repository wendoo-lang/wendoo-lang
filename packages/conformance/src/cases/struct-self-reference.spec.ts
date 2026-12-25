/**
 * Corpus case `struct-self-reference`. One root rule emitting the reading of
 * `ring`, a struct value that reaches itself, then copying a second reading
 * through two variables and storing into the copy through its own loop:
 *
 * ```
 * DO [emit ring]
 *   DO [loop = ring]
 *   DO [copy = loop]
 *   DO [copy.next.x = 8.5]
 *   DO [emit copy.x]
 *   DO [emit loop]
 *   DO [emit copy]
 * ```
 *
 * The value read holds itself in `next`, and one second `Ring`, whose `next` is
 * the value read, in both its added fields, `held` and `again`. A token prints
 * each struct once and numbers it, so the value read is `ref 0` where it is met
 * again, in its own `next` and in the second value's, and the second value is
 * printed under `held` and is `ref 1` under `again`. Each `STORE_VAR_SLOT`
 * deep-copies, and the copy closes its loops on itself: `copy.next` is `copy`,
 * so the store through it is read as `copy.x`, and `loop` renders as the
 * reading does.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain, numberLiteral, operatorTile, ringVariable } from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  compiledStructOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { CONFORMANCE_RING_READING, ConformanceHostActions, ConformanceRingAddedName } from "../profile";

const CASE_ID = "struct-self-reference";

/** Value stored into the copy through its `next`; exactly representable at f32. */
const STORED_X = 8.5;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const assign = () => operatorTile(environment, CoreOpId.Assign);

  const loop = ringVariable(brainDef, "loop");
  const copy = ringVariable(brainDef, "copy");

  appendDo(firstRule, tiles.emit, tiles.ring);
  appendDo(firstRule.appendNewRule()!, loop, assign(), tiles.ring);
  appendDo(firstRule.appendNewRule()!, copy, assign(), loop);
  appendDo(
    firstRule.appendNewRule()!,
    copy,
    tiles.ringNext,
    tiles.ringX,
    assign(),
    numberLiteral(environment, brainDef, STORED_X)
  );
  appendDo(firstRule.appendNewRule()!, tiles.emit, copy, tiles.ringX);
  appendDo(firstRule.appendNewRule()!, tiles.emit, loop);
  appendDo(firstRule.appendNewRule()!, tiles.emit, copy);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.STORE_VAR_SLOT }]);
  // No type with a field setter declares `next`, so nothing stores it back: the read of `emit` follows.
  assert.deepEqual(compiledStructOps(minted.program), ["get next", "copy", "set x", "get x"]);

  const readEvent = `action ${ConformanceHostActions.Ring.actionId.toString(16)}`;
  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const perThink = [readEvent, emitEvent, readEvent, emitEvent, emitEvent, emitEvent];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), [perThink, perThink]);

    const number = (value: number) => numberToken(value, variant.precision);
    const ringToken = (x: number) =>
      `struct 2 added 2 ${number(x)} ref 0 "${ConformanceRingAddedName.Held}" ` +
      `struct 2 ${number(CONFORMANCE_RING_READING.held)} ref 0 "${ConformanceRingAddedName.Again}" ref 1`;
    const reading = ringToken(CONFORMANCE_RING_READING.outer);
    for (const line of traceLines(variant.trace, `${readEvent} `)) {
      assert.ok(line.endsWith(` args 0 result ${reading}`), `unexpected ring line: ${line}`);
    }
    const tokens = [reading, number(STORED_X), reading, ringToken(STORED_X)];
    for (const [index, line] of traceLines(variant.trace, `${emitEvent} `).entries()) {
      assert.ok(line.endsWith(` args 1 ${tokens[index % tokens.length]} result void`), `unexpected emit line: ${line}`);
    }
  }
});
