/**
 * Corpus case `page-switch-once-held`. A two-page brain whose pages each
 * switch to the other on a rise of a condition, over ten thinks:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         WHEN [n mod 6 < 4 once]   DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         WHEN [n mod 6 < 4 once]   DO [switch page 1]
 * ```
 *
 * `n` is brain-wide and reads the think's ordinal on either page. `n mod 6 <
 * 4` is true on thinks 1 to 3 and 6 to 9 and false on 4, 5 and 10. A switch
 * takes effect on the next think, and entering a page from another resets
 * the `once` of its rule, so its first sample there, with the condition
 * still true, is a rise.
 *
 * - Thinks 1 to 3: the condition is held, and each think's `once` takes the
 *   first sample of its page's visit, fires and asks for the other page:
 *   page 1, page 2, page 1 in turn.
 * - Thinks 4 to 6, page 2: the condition is false on thinks 4 and 5 and
 *   rises on think 6, where `once` fires and asks for page 1.
 * - Thinks 7 to 9: held again, the pages hand back and forth on every think.
 * - Think 10, page 2: the condition is false.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendPage,
  appendWhen,
  coreOnceTile,
  corePageTiles,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  bitShaperSamples,
  mintCase,
  traceLines,
} from "../mint";

const CASE_ID = "page-switch-once-held";

function build(environment: WendooEnvironment): IBrainDef {
  const pageTiles = corePageTiles(environment);
  const once = coreOnceTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const n = numberVariable(brainDef, "n");

  const second = appendPage(brainDef);
  for (const [onPage, first, other] of [
    [page, firstRule, 2],
    [second.page, second.firstRule, 1],
  ] as const) {
    appendDo(first, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
    const rule = onPage.appendNewRule()!;
    appendWhen(rule, n, op(CoreOpId.Modulo), literal(6), op(CoreOpId.LessThan), literal(4), once);
    appendDo(rule, pageTiles.switchPage, literal(other));
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per call site: page 1's, then page 2's.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: [1, 3, 7, 9], reads: "1111", gives: "1111" },
      { thinks: [2, 4, 5, 6, 8, 10], reads: "100110", gives: "100110" },
    ]);
    // Page 1's call site asks for page 2, page 2's for page 1.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, CoreHostActions.SwitchPage.actionId).values()].map((calls) =>
        calls.map((call) => call.think)
      ),
      [
        [1, 3, 7, 9],
        [2, 6, 8],
      ]
    );
  }
});
