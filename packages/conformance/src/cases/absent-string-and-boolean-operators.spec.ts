/**
 * Corpus case `absent-string-and-boolean-operators`. The core string and
 * boolean operators on `s`, a String variable, and `b` and `c`, Boolean
 * variables, each assigned nothing by the first rules; the trace pins:
 *
 * ```
 * DO [s = nil]    DO [b = nil]    DO [c = nil]   -- three rules
 * WHEN [(s + "a") == nil] DO [emit 1]   -- fires
 * WHEN [("a" + s) == nil] DO [emit 2]   -- fires
 * DO [emit flag s == "a"]               -- bool 0
 * DO [emit flag "a" == s]               -- bool 0
 * DO [emit flag s != "a"]               -- bool 0
 * DO [emit flag "a" != s]               -- bool 0
 * DO [emit flag not b]                  -- bool 1
 * DO [emit flag b == false]             -- bool 0
 * DO [emit flag true == b]              -- bool 0
 * DO [emit flag b != true]              -- bool 0
 * DO [emit flag false != b]             -- bool 0
 * DO [emit flag b == c]                 -- bool 0
 * DO [emit flag b != c]                 -- bool 0
 * ```
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  booleanLiteral,
  booleanVariable,
  conformanceTiles,
  grouped,
  newBrain,
  nilLiteral,
  numberLiteral,
  operatorTile,
  stringLiteral,
  stringVariable,
} from "../authoring";
import { assertCaseIsStable, assertCompiledOps, compiledInstructions, mintCase, traceLines } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "absent-string-and-boolean-operators";

/** Emits of a think: the two rules gating on string `+` evaluating nil. */
const EMITS_PER_TICK = 2;

/** The rendered bool token each emit-flag rule carries, in rule order. */
const FLAG_TOKENS = [
  "bool 0",
  "bool 0",
  "bool 0",
  "bool 0",
  "bool 1",
  "bool 0",
  "bool 0",
  "bool 0",
  "bool 0",
  "bool 0",
  "bool 0",
] as const;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const operator = (opId: string) => operatorTile(environment, opId);
  const text = () => stringLiteral(environment, brainDef, "a");
  const nil = nilLiteral(environment);
  const s = stringVariable(brainDef, "s");
  const b = booleanVariable(brainDef, "b");
  const c = booleanVariable(brainDef, "c");

  appendDo(firstRule, s, operator(CoreOpId.Assign), nil);
  appendDo(page.appendNewRule()!, b, operator(CoreOpId.Assign), nil);
  appendDo(page.appendNewRule()!, c, operator(CoreOpId.Assign), nil);

  let emitted = 0;
  const gateOnNil = (...expression: IBrainTileDef[]) => {
    const rule = page.appendNewRule()!;
    emitted++;
    appendWhen(rule, ...grouped(environment, ...expression), operator(CoreOpId.EqualTo), nil);
    appendDo(rule, tiles.emit, numberLiteral(environment, brainDef, emitted));
  };
  gateOnNil(s, operator(CoreOpId.Add), text());
  gateOnNil(text(), operator(CoreOpId.Add), s);

  const flags: IBrainTileDef[][] = [
    [s, operator(CoreOpId.EqualTo), text()],
    [text(), operator(CoreOpId.EqualTo), s],
    [s, operator(CoreOpId.NotEqualTo), text()],
    [text(), operator(CoreOpId.NotEqualTo), s],
    [operator(CoreOpId.Not), b],
    [b, operator(CoreOpId.EqualTo), booleanLiteral(environment, false)],
    [booleanLiteral(environment, true), operator(CoreOpId.EqualTo), b],
    [b, operator(CoreOpId.NotEqualTo), booleanLiteral(environment, true)],
    [booleanLiteral(environment, false), operator(CoreOpId.NotEqualTo), b],
    [b, operator(CoreOpId.EqualTo), c],
    [b, operator(CoreOpId.NotEqualTo), c],
  ];
  for (const flag of flags) {
    appendDo(page.appendNewRule()!, tiles.emitFlag, ...flag);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.STORE_VAR_SLOT },
    { op: Op.HOST_CALL, a: CoreFuncId.OpAddString },
    { op: Op.HOST_CALL, a: CoreFuncId.OpEqualToString },
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotEqualToString },
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotBoolean },
    { op: Op.HOST_CALL, a: CoreFuncId.OpEqualToBoolean },
    { op: Op.HOST_CALL, a: CoreFuncId.OpNotEqualToBoolean },
  ]);
  const conversions = new Set<number>([
    CoreFuncId.ConvNumberToString,
    CoreFuncId.ConvStringToNumber,
    CoreFuncId.ConvNumberToBoolean,
    CoreFuncId.ConvBooleanToNumber,
    CoreFuncId.ConvStringToBoolean,
    CoreFuncId.ConvBooleanToString,
  ]);
  assert.deepEqual(
    compiledInstructions(minted.program).filter((ins) => ins.op === Op.HOST_CALL && conversions.has(ins.a ?? -1)),
    [],
    "no operand reaches its operator through an implicit conversion"
  );

  const emitEvent = `action ${ConformanceHostActions.Emit.actionId.toString(16)} `;
  const flagEvent = `action ${ConformanceHostActions.EmitFlag.actionId.toString(16)} `;
  const ticks = minted.entry.schedule.length;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "tick ").length, ticks);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.equal(traceLines(variant.trace, emitEvent).length, EMITS_PER_TICK * ticks);

    const flagLines = traceLines(variant.trace, flagEvent);
    assert.equal(flagLines.length, FLAG_TOKENS.length * ticks);
    for (const [index, line] of flagLines.entries()) {
      const token = FLAG_TOKENS[index % FLAG_TOKENS.length];
      assert.ok(line.endsWith(`args 1 ${token} result ${token}`), `unexpected emit flag line: ${line}`);
    }
  }
});
