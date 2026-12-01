/**
 * Corpus case `modulo-operator`. Seven rules with no WHEN section, each
 * emitting what the core number modulo operator evaluated to:
 *
 * - `DO [emit 7 mod 3]` -- `1`.
 * - `DO [emit -7 mod 3]` -- `-1`: the remainder takes the sign of the dividend.
 * - `DO [emit 7 mod -3]` -- `1`: the sign of the divisor does not matter.
 * - `DO [emit -6 mod 3]` -- negative zero, whose sign bit the trace renders.
 * - `DO [emit 10.5 mod 3]` -- `1.5`, every operand exact at both precisions.
 * - `DO [emit 10.1 mod 3]` -- `10.1` is not exact at f32, so the two precision
 *   variants emit different remainders.
 * - `DO [emit 5 mod 0]` -- the divisor is zero, so the operator evaluates nil,
 *   and an emit whose placed value evaluates to nil does not dispatch.
 *
 * Negative operands are negative number literals, so every rule's only host
 * call besides the emit is the modulo overload.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import type { NumberPrecision } from "@wendoo/core/runtime";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain, numberLiteral, operatorTile } from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceEventsByTick } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "modulo-operator";

/** Dividend and divisor of each emitting rule, in rule order; the zero-divisor rule follows them. */
const OPERANDS: readonly (readonly [number, number])[] = [
  [7, 3],
  [-7, 3],
  [7, -3],
  [-6, 3],
  [10.5, 3],
  [10.1, 3],
];

/** The remainder each emitting rule emits at `precision`, in rule order. */
function expectedRemainders(precision: NumberPrecision): number[] {
  const tenPointOneMod3 = precision === "f32" ? 1.1000003814697266 : 1.0999999999999996;
  return [1, -1, 1, -0, 1.5, tenPointOneMod3];
}

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const modulo = () => operatorTile(environment, CoreOpId.Modulo);

  for (const [index, [dividend, divisor]] of OPERANDS.entries()) {
    const rule = index === 0 ? firstRule : page.appendNewRule()!;
    appendDo(rule, tiles.emit, literal(dividend), modulo(), literal(divisor));
  }

  const moduloByZero = page.appendNewRule()!;
  appendDo(moduloByZero, tiles.emit, literal(5), modulo(), literal(0));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_CALL, a: CoreFuncId.OpModuloNumber }]);

  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)} `;
  for (const variant of minted.variants) {
    const ticks = traceEventsByTick(variant.trace);
    assert.equal(ticks.length, minted.entry.schedule.length);
    const expected = expectedRemainders(variant.precision).map((value) => numberToken(value, variant.precision));
    for (const [index, lines] of ticks.entries()) {
      const emitted = lines
        .filter((line) => line.startsWith(emitEvent))
        .map((line) => line.replace(/^.* args 1 (.*) result void$/, "$1"));
      assert.deepEqual(emitted, expected, `think ${index + 1} emits each remainder once, in rule order`);
      assert.ok(
        lines.every((line) => !line.startsWith("fault ")),
        `think ${index + 1} faults nowhere`
      );
    }
  }
});
