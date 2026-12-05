/**
 * Corpus case `absent-number-operators`. The core number operators the tile
 * language has tiles for, given an operand that is nothing at run time --
 * `pos.x`, a field read of a `Point` variable no rule assigns, so it reads
 * nil -- and given a not-a-number operand, read off the not-a-number sensor:
 *
 * - `WHEN [(pos.x OP 2) == nil] DO [emit k]` and
 *   `WHEN [(2 OP pos.x) == nil] DO [emit k]`, for each of `+ - * / %`: the
 *   operator evaluates nil, so every rule fires
 * - `WHEN [(negative pos.x) == nil]`: fires
 * - `WHEN [([not a number] + 2) == nil]`: a not-a-number operand; fires
 * - `WHEN [(B * B * B * B * B * B * B * B * B * 0) == nil]`, with `B` the
 *   number 2^127: the product overflows to infinity, at f32 after the first
 *   multiplication and at f64 after the ninth, and infinity times zero is a
 *   not-a-number result; fires
 * - `DO [emit flag pos.x CMP 2]` and `DO [emit flag 2 CMP pos.x]`, for each of
 *   `< <= > >= == !=`: the comparison evaluates false, `!=` included, and the
 *   emit carries `bool 0`
 * - `DO [emit flag [not a number] CMP 2]` and
 *   `DO [emit flag 2 CMP [not a number]]`, for each comparison: `bool 0`
 *
 * Each `== nil` gate tests the operator's result for presence, so a rule fires
 * exactly when its operator evaluated nil. A comparison's result is emitted
 * as a flag, so the trace carries the value itself.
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
import {
  assertCaseIsStable,
  assertCompiledOps,
  compiledInstructions,
  mintCase,
  numberToken,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "absent-number-operators";

/** The binary arithmetic operators, each with the host function its rules dispatch. */
const BINARY_ARITHMETIC: readonly { readonly opId: string; readonly fnId: number }[] = [
  { opId: CoreOpId.Add, fnId: CoreFuncId.OpAddNumber },
  { opId: CoreOpId.Subtract, fnId: CoreFuncId.OpSubtractNumber },
  { opId: CoreOpId.Multiply, fnId: CoreFuncId.OpMultiplyNumber },
  { opId: CoreOpId.Divide, fnId: CoreFuncId.OpDivideNumber },
  { opId: CoreOpId.Modulo, fnId: CoreFuncId.OpModuloNumber },
];

/** The number comparisons, each with the host function its rules dispatch. */
const COMPARISONS: readonly { readonly opId: string; readonly fnId: number }[] = [
  { opId: CoreOpId.LessThan, fnId: CoreFuncId.OpLessThanNumber },
  { opId: CoreOpId.LessThanOrEqualTo, fnId: CoreFuncId.OpLessThanOrEqualToNumber },
  { opId: CoreOpId.GreaterThan, fnId: CoreFuncId.OpGreaterThanNumber },
  { opId: CoreOpId.GreaterThanOrEqualTo, fnId: CoreFuncId.OpGreaterThanOrEqualToNumber },
  { opId: CoreOpId.EqualTo, fnId: CoreFuncId.OpEqualToNumber },
  { opId: CoreOpId.NotEqualTo, fnId: CoreFuncId.OpNotEqualToNumber },
];

/** Rules gating an emit on an arithmetic result being nil: both operand orders per binary operator, negate, and the two not-a-number rules. */
const NIL_GATED_RULES = BINARY_ARITHMETIC.length * 2 + 3;

/** 2^127, the largest power of two binary32 holds, exactly representable at both precisions. */
const OVERFLOW_FACTOR = 2 ** 127;

/** Factors of {@link OVERFLOW_FACTOR} whose product passes the f64 range: 2^(127 * 9) is 2^1143. */
const OVERFLOW_FACTORS = 9;

/** Rules emitting a comparison as a flag: both operand orders per comparison, once with nothing and once with not-a-number. */
const FLAG_RULES = COMPARISONS.length * 4;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const operator = (opId: string) => operatorTile(environment, opId);
  const pos = pointVariable(brainDef, "pos");
  const absent = (): IBrainTileDef[] => [pos, tiles.pointX];

  let ruleCount = 0;
  const nextRule = () => (ruleCount++ === 0 ? firstRule : page.appendNewRule()!);

  let emitted = 0;
  const gateOnNil = (...expression: IBrainTileDef[]) => {
    const rule = nextRule();
    emitted++;
    appendWhen(rule, ...grouped(environment, ...expression), operator(CoreOpId.EqualTo), nilLiteral(environment));
    appendDo(rule, tiles.emit, literal(emitted));
  };

  for (const { opId } of BINARY_ARITHMETIC) {
    gateOnNil(...absent(), operator(opId), literal(2));
    gateOnNil(literal(2), operator(opId), ...absent());
  }
  gateOnNil(operator(CoreOpId.Negate), ...absent());
  gateOnNil(tiles.notANumber, operator(CoreOpId.Add), literal(2));
  const overflow: IBrainTileDef[] = [literal(OVERFLOW_FACTOR)];
  for (let i = 1; i < OVERFLOW_FACTORS; i++) {
    overflow.push(operator(CoreOpId.Multiply), literal(OVERFLOW_FACTOR));
  }
  gateOnNil(...overflow, operator(CoreOpId.Multiply), literal(0));

  for (const operand of [absent, () => [tiles.notANumber]]) {
    for (const { opId } of COMPARISONS) {
      appendDo(nextRule(), tiles.emitFlag, ...operand(), operator(opId), literal(2));
      appendDo(nextRule(), tiles.emitFlag, literal(2), operator(opId), ...operand());
    }
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(
    minted.program,
    [...BINARY_ARITHMETIC, { fnId: CoreFuncId.OpNegateNumber }, ...COMPARISONS].map(({ fnId }) => ({
      op: Op.HOST_CALL,
      a: fnId,
    }))
  );

  const untiled = new Set<number>([
    CoreFuncId.OpPowerNumber,
    CoreFuncId.OpBitwiseAndNumber,
    CoreFuncId.OpBitwiseOrNumber,
    CoreFuncId.OpBitwiseXorNumber,
    CoreFuncId.OpBitwiseNotNumber,
    CoreFuncId.OpLeftShiftNumber,
    CoreFuncId.OpRightShiftNumber,
  ]);
  assert.deepEqual(
    compiledInstructions(minted.program).filter((ins) => ins.op === Op.HOST_CALL && untiled.has(ins.a ?? -1)),
    [],
    "the case calls only operators the tile language has tiles for"
  );

  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)} `;
  const flagEvent = `action ${ConformanceHostActions.EmitFlag.actionId.toString(16)} `;
  const ticks = minted.entry.schedule.length;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "tick ").length, ticks);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // Every nil-gated rule fires on every think, in rule order.
    const emits = traceLines(variant.trace, emitEvent);
    assert.equal(emits.length, NIL_GATED_RULES * ticks);
    for (const [index, line] of emits.entries()) {
      const token = numberToken((index % NIL_GATED_RULES) + 1, variant.precision);
      assert.ok(line.endsWith(`args 1 ${token} result void`), `unexpected emit line: ${line}`);
    }

    // Every comparison dispatches its emit with false.
    const flags = traceLines(variant.trace, flagEvent);
    assert.equal(flags.length, FLAG_RULES * ticks);
    for (const line of flags) {
      assert.ok(line.endsWith("args 1 bool 0 result bool 0"), `unexpected emit flag line: ${line}`);
    }
  }
});
