/**
 * Corpus case `absent-bitwise-and-power-operators`. The core power, bitwise,
 * and shift operators given an operand that is nothing at run time -- `pos.x`,
 * a field read of a `Point` variable no rule assigns, so it reads nil:
 *
 * - `WHEN [(pos.x OP 2) == nil] DO [emit k]` and
 *   `WHEN [(2 OP pos.x) == nil] DO [emit k]`, for each of `** & | ^ << >>`:
 *   the operator evaluates nil, so every rule fires
 * - `WHEN [(bitnot pos.x) == nil]`: fires
 *
 * These operators have no tile in the tile language; the case reaches them
 * through operator tiles built directly. Each `== nil` gate tests the
 * operator's result for presence, so a rule fires exactly when its operator
 * evaluated nil.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  grouped,
  newBrain,
  nilLiteral,
  numberLiteral,
  operatorTile,
  pointVariable,
} from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, traceLines } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "absent-bitwise-and-power-operators";

/** The binary power, bitwise, and shift operators, each with the host function its rules dispatch. */
const BINARY_OPERATORS: readonly { readonly opId: string; readonly fnId: number }[] = [
  { opId: CoreOpId.Power, fnId: CoreFuncId.OpPowerNumber },
  { opId: CoreOpId.BitwiseAnd, fnId: CoreFuncId.OpBitwiseAndNumber },
  { opId: CoreOpId.BitwiseOr, fnId: CoreFuncId.OpBitwiseOrNumber },
  { opId: CoreOpId.BitwiseXor, fnId: CoreFuncId.OpBitwiseXorNumber },
  { opId: CoreOpId.LeftShift, fnId: CoreFuncId.OpLeftShiftNumber },
  { opId: CoreOpId.RightShift, fnId: CoreFuncId.OpRightShiftNumber },
];

/** Rules of the case, each gating an emit on its operator's result being nil: both operand orders per binary operator, and bitwise not. */
const NIL_GATED_RULES = BINARY_OPERATORS.length * 2 + 1;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const operator = (opId: string) => operatorTile(environment, opId);
  const pos = pointVariable(brainDef, "pos");
  const absent = (): IBrainTileDef[] => [pos, tiles.pointX];

  let emitted = 0;
  const gateOnNil = (...expression: IBrainTileDef[]) => {
    const rule = emitted === 0 ? firstRule : page.appendNewRule()!;
    emitted++;
    appendWhen(rule, ...grouped(environment, ...expression), operator(CoreOpId.EqualTo), nilLiteral(environment));
    appendDo(rule, tiles.emit, literal(emitted));
  };

  for (const { opId } of BINARY_OPERATORS) {
    gateOnNil(...absent(), operator(opId), literal(2));
    gateOnNil(literal(2), operator(opId), ...absent());
  }
  gateOnNil(operator(CoreOpId.BitwiseNot), ...absent());

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(
    minted.program,
    [...BINARY_OPERATORS, { fnId: CoreFuncId.OpBitwiseNotNumber }].map(({ fnId }) => ({ op: Op.HOST_CALL, a: fnId }))
  );

  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)} `;
  const ticks = minted.entry.schedule.length;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "tick ").length, ticks);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // Every rule fires on every think, in rule order.
    const emits = traceLines(variant.trace, emitEvent);
    assert.equal(emits.length, NIL_GATED_RULES * ticks);
    for (const [index, line] of emits.entries()) {
      const token = numberToken((index % NIL_GATED_RULES) + 1, variant.precision);
      assert.ok(line.endsWith(`args 1 ${token} result void`), `unexpected emit line: ${line}`);
    }
  }
});
