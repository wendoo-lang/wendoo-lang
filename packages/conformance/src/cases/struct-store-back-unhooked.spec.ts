/**
 * Corpus case `struct-store-back-unhooked`. `SET_FIELD_BACK` over sources with
 * no field setter, run by one bytecode-bound action:
 *
 * ```
 * DO [store back unhooked]
 * ```
 *
 * The body runs the instruction four times with the number 9 and emits what
 * each leaves on the stack, which is the source as it was:
 *
 * | source              | field name | emits               |
 * | ------------------- | ---------- | ------------------- |
 * | `Point` 3.25, 0.5   | `x`        | the `Point`, intact |
 * | `Point` 3.25, 0.5   | `extra`    | the `Point`, intact |
 * | nil                 | `x`        | nil                 |
 * | the number 4        | `x`        | the number 4        |
 *
 * A store into a declared field would show 9 in the first token, and an added
 * field would show in the second. A source that is no struct does not fault,
 * where `SET_FIELD` does.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_STORE_BACK_BODY, ConformanceHostActions } from "../profile";

const CASE_ID = "struct-store-back-unhooked";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.storeBackUnhooked);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);
  assertCompiledOps(minted.program, [{ op: Op.SET_FIELD_BACK }]);

  const { plain, numberSource } = CONFORMANCE_STORE_BACK_BODY;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const number = (value: number) => numberToken(value, variant.precision);
    const point = `struct 2 ${number(plain.x)} ${number(plain.y)}`;
    const emits = [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].flat();
    assert.deepEqual(
      emits.map((call) => call.args),
      [point, point, "nil", number(numberSource)]
    );
  }
});
