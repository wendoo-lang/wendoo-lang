/**
 * Corpus case `implicit-conversions-absent-operand`. Each core implicit
 * conversion of an operator operand and of an assigned value, applied to `n`,
 * `b`, and `s`, a Number, a Boolean, and a String variable each assigned
 * nothing by the first rules:
 *
 * ```
 * DO [n = nil]    DO [b = nil]    DO [s = nil]       -- three rules
 * DO [emit flag not n]                  DO [emit flag not s]
 * DO [emit flag (1 + b) == nil]         DO [emit flag (1 + s) == nil]
 * DO [emit flag ("score " + n) == nil]  DO [emit flag ("a" + b) == nil]
 * DO [boolFromNumber = n]    DO [boolFromString = s]    DO [numberFromBool = b]
 * DO [numberFromString = s]  DO [stringFromNumber = n]  DO [stringFromBool = b]
 * DO [emit flag <each of the six> == nil]               -- six rules
 * ```
 *
 * Every conversion is skipped and nil stands in its place. The program carries
 * no opcode in `EXCLUDED_OPS`. The trace pins twelve emit flag dispatches each
 * think, each carrying `bool 1`, and no fault.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  booleanVariable,
  conformanceTiles,
  grouped,
  newBrain,
  nilLiteral,
  numberLiteral,
  numberVariable,
  operatorTile,
  stringLiteral,
  stringVariable,
} from "../authoring";
import {
  assertCaseIsStable,
  compiledInstructions,
  EXCLUDED_OPS,
  eventKinds,
  mintCase,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "implicit-conversions-absent-operand";

/** The six core conversion host functions; the program carries one call to each for an operand and one for an assigned value. */
const CONVERSIONS = [
  CoreFuncId.ConvNumberToBoolean,
  CoreFuncId.ConvStringToBoolean,
  CoreFuncId.ConvBooleanToNumber,
  CoreFuncId.ConvStringToNumber,
  CoreFuncId.ConvNumberToString,
  CoreFuncId.ConvBooleanToString,
] as const;

/** Emit flag dispatches of a think: six operand rules and six assigned-value rules. */
const FLAGS_PER_TICK = 12;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const operator = (opId: string) => operatorTile(environment, opId);
  const nil = nilLiteral(environment);
  const n = numberVariable(brainDef, "n");
  const b = booleanVariable(brainDef, "b");
  const s = stringVariable(brainDef, "s");

  appendDo(firstRule, n, operator(CoreOpId.Assign), nil);
  appendDo(page.appendNewRule()!, b, operator(CoreOpId.Assign), nil);
  appendDo(page.appendNewRule()!, s, operator(CoreOpId.Assign), nil);

  const flag = (...expression: IBrainTileDef[]) => {
    appendDo(page.appendNewRule()!, tiles.emitFlag, ...expression);
  };
  const isNil = (...expression: IBrainTileDef[]) => [
    ...grouped(environment, ...expression),
    operator(CoreOpId.EqualTo),
    nil,
  ];
  const one = () => numberLiteral(environment, brainDef, 1);
  flag(operator(CoreOpId.Not), n);
  flag(operator(CoreOpId.Not), s);
  flag(...isNil(one(), operator(CoreOpId.Add), b));
  flag(...isNil(one(), operator(CoreOpId.Add), s));
  flag(...isNil(stringLiteral(environment, brainDef, "score "), operator(CoreOpId.Add), n));
  flag(...isNil(stringLiteral(environment, brainDef, "a"), operator(CoreOpId.Add), b));

  const assigned: [IBrainTileDef, IBrainTileDef][] = [
    [booleanVariable(brainDef, "boolFromNumber"), n],
    [booleanVariable(brainDef, "boolFromString"), s],
    [numberVariable(brainDef, "numberFromBool"), b],
    [numberVariable(brainDef, "numberFromString"), s],
    [stringVariable(brainDef, "stringFromNumber"), n],
    [stringVariable(brainDef, "stringFromBool"), b],
  ];
  for (const [target, value] of assigned) {
    appendDo(page.appendNewRule()!, target, operator(CoreOpId.Assign), value);
  }
  for (const [target] of assigned) {
    flag(target, operator(CoreOpId.EqualTo), nil);
  }

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  const instructions = compiledInstructions(minted.program);
  const conversionSites = instructions.flatMap((ins, index) =>
    ins.op === Op.HOST_CALL && (CONVERSIONS as readonly number[]).includes(ins.a ?? -1) ? [index] : []
  );
  assert.deepEqual(
    conversionSites.map((index) => instructions[index].a).sort(),
    [...CONVERSIONS, ...CONVERSIONS].sort(),
    "the program calls each core conversion twice"
  );
  for (const index of conversionSites) {
    assert.equal(instructions[index - 1].op, Op.JMP_IF_FALSE, "the nothing test jumps past the conversion");
    assert.equal(instructions[index + 1].op, Op.JMP, "the converted value jumps past the nil that stands for nothing");
  }
  assert.deepEqual(
    instructions.filter((ins) => EXCLUDED_OPS.has(ins.op)),
    [],
    "the program carries no excluded opcode"
  );

  const flagEvent = `action ${ConformanceHostActions.EmitFlag.actionId.toString(16)}`;
  const think = Array.from({ length: FLAGS_PER_TICK }, () => flagEvent);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(
      traceEventsByTick(variant.trace).map(eventKinds),
      minted.entry.schedule.map(() => think)
    );
    for (const line of traceLines(variant.trace, `${flagEvent} `)) {
      assert.ok(line.endsWith("args 1 bool 1 result bool 1"), `unexpected emit flag line: ${line}`);
    }
  }
});
