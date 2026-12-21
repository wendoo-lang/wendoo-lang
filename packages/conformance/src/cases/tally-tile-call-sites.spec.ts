/**
 * Corpus case `tally-tile-call-sites`. One bytecode-bound action placed in two
 * rules:
 *
 * ```
 * page 1: DO [tally tile]
 *         DO [tally tile]
 * ```
 *
 * `tally tile`'s entry function calls the host function `tally` and emits the
 * count, then calls its second function, which does the same. `tally` counts
 * in the per-callsite host state of the call site it is bound to. A call made
 * inside an action body binds `S * (p + 1) + c`, where `p` is the call site of
 * the body, `c` the call's operand and `S` the program's call-site count, so
 * each of the four `tally` calls of a think -- two functions under two
 * placements -- counts in a call site of its own: every `emit` of think n
 * emits n. One count shared by the two placements would emit 1 and 2 on think
 * 1; one shared by the two functions would emit 1 and then 2 in one placement.
 * The two `emit` calls of each placement bind call sites of their own too, so
 * the trace shows four `emit` call sites, each emitting 1, 2, 3.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { ConformanceHostActions, ConformanceHostFunctions } from "../profile";

const CASE_ID = "tally-tile-call-sites";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.tallyTile);
  appendDo(page.appendNewRule()!, tiles.tallyTile);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.ACTION_CALL },
    { op: Op.HOST_CALL, a: ConformanceHostFunctions.Tally.fnId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const bySite = actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId);
    const counts = [1, 2, 3].map((n) => numberToken(n, variant.precision));
    assert.equal(bySite.size, 4, "two emit calls under each of two placements");
    for (const [site, calls] of bySite) {
      assert.deepEqual(
        calls.map((call) => call.args),
        counts,
        `emit call site ${site}`
      );
      assert.deepEqual(
        calls.map((call) => call.think),
        [1, 2, 3],
        `emit call site ${site}`
      );
    }
  }
});
