/**
 * Corpus case `enum-primitive-operands`. The core enum functions given a number
 * or a text where a member of the enum is expected, called by one
 * bytecode-bound action:
 *
 * ```
 * DO [enum operands]
 * ```
 *
 * The body compares each operand pair with `OpEqualToEnum` and then with
 * `OpNotEqualToEnum`, and then converts a number and a text with
 * `ConvEnumToString`, `ConvEnumToNumber` (a number only: a text faults it) and
 * `ConvEnumToValue`, and emits each result. An operand that is no member stands
 * for the member it is the value of, so a pair is equal exactly when the two
 * values are of one kind and the same, and `!=` is the negation of `==` for
 * every pair. A VM that takes members only gives false for both.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreFuncId, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import { actionCallsBySite, assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { CONFORMANCE_ENUM_COMPARISONS, CONFORMANCE_ENUM_CONVERSIONS, ConformanceHostActions } from "../profile";

const CASE_ID = "enum-primitive-operands";

/** What `==` gives for each operand pair of the profile's list, in its order; `!=` gives the opposite. */
const EQUAL: readonly (readonly [string, boolean])[] = [
  ["low and its number", true],
  ["its number and low", true],
  ["low and another number", false],
  ["another number and low", false],
  ["calm and its text", true],
  ["its text and calm", true],
  ["calm and another text", false],
  ["low and its number written as a text", false],
  ["a number and itself", true],
  ["two numbers", false],
  ["a text and itself", true],
  ["two texts", false],
];

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  appendDo(firstRule, tiles.enumOperands);
  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);
  assertCompiledOps(minted.program, [
    { op: Op.HOST_CALL, a: CoreFuncId.OpEqualToEnum },
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotEqualToEnum },
    { op: Op.HOST_CALL, a: CoreFuncId.ConvEnumToString },
    { op: Op.HOST_CALL, a: CoreFuncId.ConvEnumToNumber },
    { op: Op.HOST_CALL, a: CoreFuncId.ConvEnumToValue },
  ]);
  assert.equal(EQUAL.length, CONFORMANCE_ENUM_COMPARISONS.length);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const emits = [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].flat();
    const results = emits.map((call) => call.args);
    assert.equal(results.length, EQUAL.length * 2 + CONFORMANCE_ENUM_CONVERSIONS.length);
    for (const [index, [pair, equal]] of EQUAL.entries()) {
      assert.deepEqual(
        results.slice(index * 2, index * 2 + 2),
        equal ? ["bool 1", "bool 0"] : ["bool 0", "bool 1"],
        `== and != of ${pair}`
      );
    }
    assert.deepEqual(results.slice(EQUAL.length * 2), [
      `string "-2.5"`,
      `string "soft blue"`,
      numberToken(-2.5, variant.precision),
      numberToken(-2.5, variant.precision),
      `string "soft blue"`,
    ]);
  }
});
