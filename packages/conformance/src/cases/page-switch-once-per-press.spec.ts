/**
 * Corpus case `page-switch-once-per-press`. A two-page brain that switches
 * pages once per rise of a condition held across the switch, over fifteen
 * thinks:
 *
 * ```
 * page 1: DO [n = n + 1]
 *         WHEN [n mod 5 > 1 invert latch]
 *           WHEN [n mod 5 > 1 once]   DO [switch page 2]
 * page 2: DO [n = n + 1]
 *         WHEN [n mod 5 > 1 invert latch]
 *           WHEN [n mod 5 > 1 once]   DO [switch page 1]
 * ```
 *
 * `n` is brain-wide and reads the think's ordinal on either page. `n mod 5 >
 * 1` is false on thinks 1, 5, 6, 10, 11 and 15 and true on the rest: it rises
 * on thinks 2, 7 and 12 and is held for three thinks each time. A switch takes
 * effect on the next think, and entering a page from another resets the
 * `latch` and `once` of its rules.
 *
 * - Think 1, page 1: the condition is false, `invert latch` holds from here,
 *   and the child's `once` takes its first sample, false.
 * - Think 2, page 1: the condition rises, the child's `once` fires and asks
 *   for page 2.
 * - Thinks 3 to 7, page 2: the condition is still held on thinks 3 and 4,
 *   so `invert` is false and the reset `latch` keeps the parent quiet; the
 *   child does not evaluate. The fall on think 5 sets the `latch`, the
 *   child's `once` samples false on thinks 5 and 6, and the rise on think 7
 *   fires it and asks for page 1.
 * - Thinks 8 to 12, page 1, entered again: the same, the fall on think 10
 *   and the rise on think 12 asking for page 2.
 * - Thinks 13 to 15, page 2: held on 13 and 14, falling on 15.
 *
 * The pages change once per rise of the condition, though it is still true
 * on the first thinks of each new page.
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
  coreBitShaperTiles,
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

const CASE_ID = "page-switch-once-per-press";

function build(environment: WendooEnvironment): IBrainDef {
  const pageTiles = corePageTiles(environment);
  const { invert, latch } = coreBitShaperTiles(environment);
  const once = coreOnceTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const n = numberVariable(brainDef, "n");
  const held = () => [n, op(CoreOpId.Modulo), literal(5), op(CoreOpId.GreaterThan), literal(1)];

  const second = appendPage(brainDef);
  for (const [onPage, first, other] of [
    [page, firstRule, 2],
    [second.page, second.firstRule, 1],
  ] as const) {
    appendDo(first, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
    const parent = onPage.appendNewRule()!;
    appendWhen(parent, ...held(), invert, latch);
    const child = parent.appendNewRule();
    appendWhen(child, ...held(), once);
    appendDo(child, pageTiles.switchPage, literal(other));
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Invert.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Latch.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
    { op: Op.SPAWN_RULE },
  ]);

  const pageOne = [1, 2, 8, 9, 10, 11, 12];
  const pageTwo = [3, 4, 5, 6, 7, 13, 14, 15];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per call site: page 1's, then page 2's.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Latch.actionId), [
      { thinks: pageOne, reads: "1000110", gives: "1100111" },
      { thinks: pageTwo, reads: "00110001", gives: "00111001" },
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: [1, 2, 10, 11, 12], reads: "01001", gives: "01001" },
      { thinks: [5, 6, 7, 15], reads: "0010", gives: "0010" },
    ]);
    // Page 1's call site asks for page 2, page 2's for page 1.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, CoreHostActions.SwitchPage.actionId).values()].map((calls) =>
        calls.map((call) => call.think)
      ),
      [[2, 12], [7]]
    );
  }
});
