/**
 * Corpus case `struct-store-back-hooked`. `SET_FIELD_BACK` over a source
 * whose type registers a field setter, run by one bytecode-bound action:
 *
 * ```
 * DO [store back hooked]
 * ```
 *
 * The source is an `Anchor`, read from the `anchor` of a new `Mount`. The body
 * runs the instruction twice and emits, in order:
 *
 * | emit | value                                                     |
 * | ---- | --------------------------------------------------------- |
 * | 1    | `at` of the value left on the stack: the stored `Point`   |
 * | 2    | the number pushed under the source                        |
 * | 3    | `y` of another `Anchor` over the host object: the stored  |
 * | 4    | the source after a run with the name `extra`              |
 * | 5    | its field `extra`: nil                                    |
 *
 * The first store back gives `at`, which `Anchor` declares, a `Point`, and the
 * type's setter carries it to the host object, whose fields start as 1.5 and
 * 2.25. `Point` has no `at`, so the first emit would be nil if the instruction
 * left the stored value on the stack in place of the source. `Anchor` declares no `extra`: a stored one would be an added field, and
 * the source's token would carry it.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_STORE_BACK_BODY, ConformanceHostActions } from "../profile";

const CASE_ID = "struct-store-back-hooked";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.storeBackHooked);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);
  assertCompiledOps(minted.program, [{ op: Op.SET_FIELD_BACK }]);

  const { point, below } = CONFORMANCE_STORE_BACK_BODY;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const number = (value: number) => numberToken(value, variant.precision);
    const emits = [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].flat();
    assert.deepEqual(
      emits.map((call) => call.args),
      [`struct 2 ${number(point.x)} ${number(point.y)}`, number(below), number(point.y), "opaque", "nil"]
    );
  }
});
