/**
 * Corpus case `receiver-tile-indirect-calls`. One bytecode-bound action:
 *
 * ```
 * page 1: DO [receiver tile]
 * ```
 *
 * The body of `receiver tile` calls two functions of its own through their
 * function values, each by `CALL_MEMBER_ARGS`, then `CALL_INDIRECT_ARGS`, then
 * `CALL_INDIRECT`. The first takes a receiver and one argument and emits both,
 * each at a call site of its own; the second takes one argument and emits it:
 *
 * | call                          | emits      |
 * | ----------------------------- | ---------- |
 * | first, `CALL_MEMBER_ARGS`     | `100`, `1` |
 * | first, `CALL_INDIRECT_ARGS`   | nil, `2`   |
 * | first, `CALL_INDIRECT`        | nil, `3`   |
 * | second, `CALL_MEMBER_ARGS`    | `4`        |
 * | second, `CALL_INDIRECT_ARGS`  | `5`        |
 * | second, `CALL_INDIRECT`       | `6`        |
 *
 * A receiver passed to the second function would emit 100 in place of 4, and an
 * argument passed as the receiver would emit 2 in place of nil. `CALL_INDIRECT`
 * passes one argument to a function of two parameters, one of them the
 * receiver, and does not fault: its arity rule counts the parameters after the
 * receiver. The other two calls pass a surplus second argument, which is dropped.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_RECEIVER_TILE_BODY, ConformanceHostActions } from "../profile";

const CASE_ID = "receiver-tile-indirect-calls";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.receiverTile);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.CALL_MEMBER_ARGS, a: 2 },
    { op: Op.CALL_INDIRECT_ARGS, a: 2 },
    { op: Op.CALL_INDIRECT, a: 1 },
  ]);

  const { receiver, toTaking, toPlain } = CONFORMANCE_RECEIVER_TILE_BODY;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const number = (value: number) => numberToken(value, variant.precision);
    const bySite = actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId);
    assert.deepEqual(
      [...bySite.values()].map((calls) => calls.map((call) => call.args)),
      [[number(receiver), "nil", "nil"], toTaking.map(number), toPlain.map(number)],
      "the receivers, the arguments after them, and the arguments of the function that takes no receiver"
    );
  }
});
