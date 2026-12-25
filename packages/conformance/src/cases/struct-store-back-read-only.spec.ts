/**
 * Corpus case `struct-store-back-read-only`. `SET_FIELD_BACK` of a value whose
 * own type has field hooks into a read-only field, run by one bytecode-bound
 * action:
 *
 * ```
 * DO [store back read-only]
 * ```
 *
 * `Mount` declares `anchor` read-only, and its field setter rejects every store
 * and counts its calls in the world. The body runs the instruction for `anchor`
 * with the `Anchor` read from it, and emits the `x` of the field. Then it runs
 * it with a `Marker` and with a `Tray`, and emits the setter's count. The three
 * values differ in the field hooks their own types register:
 *
 * | value    | field getter | field setter |
 * | -------- | ------------ | ------------ |
 * | `Anchor` | yes          | yes          |
 * | `Marker` | yes          | no           |
 * | `Tray`   | no           | yes          |
 *
 * Either hook is enough for the value to be taken for an object the field holds
 * by reference, so the setter is not called: nothing faults, and the second
 * emit shows a count of 0.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_ANCHOR_READING, ConformanceHostActions } from "../profile";

const CASE_ID = "struct-store-back-read-only";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.storeBackReadOnly);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);
  assertCompiledOps(minted.program, [{ op: Op.SET_FIELD_BACK }]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const number = (value: number) => numberToken(value, variant.precision);
    const emits = [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].flat();
    assert.deepEqual(
      emits.map((call) => call.args),
      [number(CONFORMANCE_ANCHOR_READING.x), number(0)]
    );
  }
});
