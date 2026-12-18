/**
 * Corpus case `invert-level`. Two call sites of the core `invert` shaper, one
 * in a child rule, over eight thinks:
 *
 * ```
 * WHEN [counter mod 2 * 7]
 *   WHEN [counter mod 2 invert]     DO [emit when]
 *     DO [emit when]
 *   DO [emit when]
 * WHEN [signal period 2 invert]     DO [emit when]
 * ```
 *
 * `invert` reads a bit and gives true where it is false, false where it is
 * true, and keeps nothing. The parent rule fires on the odd thinks, with 7 as
 * its WHEN result. Its first child samples only then, its counter reading 1,
 * 2, 3, 4 on thinks 1, 3, 5, 7, so its bit is 1, 0, 1, 0 and `invert` gives
 * 0, 1, 0, 1: the child fires on thinks 3 and 7. A trailing chain gives its
 * rule the signal's value as the WHEN result when the signal's bit was true
 * and nil when it was false; `invert` fires only on a false bit, so DO reads
 * nil on every think it fires. The head of DO sets that nil as the child's own
 * WHEN result: the grandchild, which captures none, reads nil too, and the
 * parent's own result, 7, reaches its second child on every odd think, left as
 * it was by the setter beneath it. A reading of the WHEN result as the chain's
 * bit would show `true`, and one that wrote the nil to the enclosing rule
 * would show nil in the second child.
 *
 * The second root rule's signal is a bare presence-gated sensor, so its
 * presence is the bit: `signal` delivers the falsy number 0 on the even thinks,
 * which reads true, and `invert` gives false there; on the odd thinks it
 * delivers nothing and the rule fires, reading nil.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  coreBitShaperTiles,
  newBrain,
  numberLiteral,
  operatorTile,
} from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  bitShaperSamples,
  mintCase,
  numberToken,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "invert-level";

/** The factor the parent rule's WHEN side multiplies its odd bit by: its WHEN result. */
const ENCLOSING_VALUE = 7;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { invert } = coreBitShaperTiles(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(
    firstRule,
    tiles.counter,
    op(CoreOpId.Modulo),
    literal(2),
    op(CoreOpId.Multiply),
    literal(ENCLOSING_VALUE)
  );
  const shaped = firstRule.appendNewRule();
  appendWhen(shaped, tiles.counter, op(CoreOpId.Modulo), literal(2), invert);
  appendDo(shaped, tiles.emitWhen);
  appendDo(shaped.appendNewRule(), tiles.emitWhen);
  appendDo(firstRule.appendNewRule(), tiles.emitWhen);

  const presence = page.appendNewRule()!;
  appendWhen(presence, tiles.signal, tiles.period, literal(2), invert);
  appendDo(presence, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Invert.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per `invert` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Invert.actionId), [
      { thinks: [1, 3, 5, 7], reads: "1010", gives: "0101" },
      { thinks: [1, 2, 3, 4, 5, 6, 7, 8], reads: "01010101", gives: "10101010" },
    ]);

    // One entry per `emit when` call site, in authoring order: the thinks it
    // runs on and the WHEN result it reads on each.
    const enclosing = numberToken(ENCLOSING_VALUE, variant.precision);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [3, "nil"],
          [7, "nil"],
        ],
        [
          [3, "nil"],
          [7, "nil"],
        ],
        [1, 3, 5, 7].map((think) => [think, enclosing]),
        [1, 3, 5, 7].map((think) => [think, "nil"]),
      ]
    );
  }
});
