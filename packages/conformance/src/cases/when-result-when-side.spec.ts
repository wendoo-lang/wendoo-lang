/**
 * Corpus case `when-result-when-side`. What `read when`, which returns the
 * WHEN result a read at its position gets, receives on WHEN sides, over six
 * thinks:
 *
 * ```
 * WHEN [counter]
 *   WHEN [read when]                         DO [emit when]
 * WHEN [counter]
 *   WHEN [1 defer double + read when]        DO [emit when]
 * WHEN [read when or counter]                DO [emit when]
 * WHEN [counter]
 *   DO []
 *     WHEN [read when]                       DO [emit when]
 * ```
 *
 * `WHEN_START` clears the running rule's own WHEN result, so a read while its
 * WHEN section is being evaluated reaches the WHEN result of the nearest
 * enclosing rule that holds one: the parent's value of the firing that spawned
 * the rule, or nil in a root rule.
 *
 * The first root rule fires on every think with its counter, 1 to 6, and its
 * child's `read when` reads that count on each think. A reading of the child's
 * own WHEN result of the think before would show 1 from think 2 on.
 *
 * The second child parks inside its WHEN section: the operands of `+`
 * evaluate left to right, `defer double` resolves one think after its
 * dispatch, and `read when`, the right operand, runs when the child resumes.
 * The second root rule does not respawn while its child is live, so it fires
 * on thinks 1, 3 and 5 with counts 1, 2 and 3; the child reads them on thinks
 * 2, 4 and 6, and its DO reads its own result, 2 plus the count.
 *
 * The third root rule's `read when` reads nil on every think. Its WHEN side
 * evaluates to `true` (`read when` gives nil, so `or` gives the counter
 * converted to a Boolean), which its DO reads; a reading of the rule's own
 * WHEN result of the think before would show `true` from think 2 on.
 *
 * The fourth root rule's child has no WHEN side, so it holds no WHEN result,
 * and the grandchild's read walks up through it to the root's count, 1 to 6.
 * A read of the parent's WHEN result alone would give nil.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreOpId } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, newBrain, numberLiteral, operatorTile } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, mintCase, numberToken, traceLines } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "when-result-when-side";

/** The number `defer double` doubles ahead of the parked child's read. */
const DOUBLED = 1;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const or = operatorTile(environment, CoreOpId.Or);
  const plus = operatorTile(environment, CoreOpId.Add);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.counter);
  const reader = firstRule.appendNewRule();
  appendWhen(reader, tiles.readWhen);
  appendDo(reader, tiles.emitWhen);

  const parkingParent = page.appendNewRule()!;
  appendWhen(parkingParent, tiles.counter);
  const parked = parkingParent.appendNewRule();
  appendWhen(parked, literal(DOUBLED), tiles.deferDouble, plus, tiles.readWhen);
  appendDo(parked, tiles.emitWhen);

  const root = page.appendNewRule()!;
  appendWhen(root, tiles.readWhen, or, tiles.counter);
  appendDo(root, tiles.emitWhen);

  const walkRoot = page.appendNewRule()!;
  appendWhen(walkRoot, tiles.counter);
  const holdsNone = walkRoot.appendNewRule();
  const walker = holdsNone.appendNewRule();
  appendWhen(walker, tiles.readWhen);
  appendDo(walker, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const calls = (actionId: number) =>
      [...actionCallsBySite(variant.trace, actionId).values()].map((site) =>
        site.map((call) => [call.think, call.result])
      );
    const everyThink = (value: (think: number) => string) => [1, 2, 3, 4, 5, 6].map((think) => [think, value(think)]);

    // One entry per `read when` call site, in authoring order: the thinks it
    // runs on and the WHEN result it reads on each.
    assert.deepEqual(calls(ConformanceHostActions.ReadWhen.actionId), [
      everyThink(n),
      [
        [2, n(1)],
        [4, n(2)],
        [6, n(3)],
      ],
      everyThink(() => "nil"),
      everyThink(n),
    ]);

    // Each DO reads its own rule's WHEN result.
    assert.deepEqual(calls(ConformanceHostActions.EmitWhen.actionId), [
      everyThink(n),
      [
        [2, n(2 * DOUBLED + 1)],
        [4, n(2 * DOUBLED + 2)],
        [6, n(2 * DOUBLED + 3)],
      ],
      everyThink(() => "bool 1"),
      everyThink(n),
    ]);

    // The parked child dispatches `defer double` on the thinks its parent fires.
    assert.deepEqual(
      calls(ConformanceHostActions.DeferDouble.actionId).map((site) => site.map(([think]) => think)),
      [[1, 3, 5]]
    );
  }
});
