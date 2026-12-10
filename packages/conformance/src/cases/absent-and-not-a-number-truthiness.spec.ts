/**
 * Corpus case `absent-and-not-a-number-truthiness`. Truthiness of a value that
 * is nothing at run time and of not-a-number, read through `and`, `or`, and
 * the WHEN gate, and a variable assigned nothing read on later thinks:
 *
 * ```
 * WHEN [held == nil] DO [emit 1]                     -- fires from the second think on
 * WHEN [counter == 1] DO [held = pos.x]              -- fires on the first think only
 * DO [b = nil]
 * WHEN [(b and true) == nil] DO [emit 2]             -- fires
 * WHEN [(true and b) == nil] DO [emit 3]             -- fires
 * DO [emit flag b or true]                           -- bool 1
 * WHEN [(false or b) == nil] DO [emit 4]             -- fires
 * WHEN [not a number] DO [emit 5]                    -- skips
 * DO [emit all ([not a number] and true)]            -- bool 0
 * DO [emit all ([not a number] or true)]             -- bool 1
 * DO [emit all ([not a number] or 7)]                -- bool 1
 * DO [emit all ([any false] and [not a number])]     -- not dispatched
 * ```
 *
 * `pos` is a `Point` variable no rule assigns, so `pos.x` reads nil, and `held`
 * is a Number variable starting at `0`, which holds the nothing it is assigned
 * from then on. `b` is a Boolean variable.
 *
 * `and` and `or` convert each operand that is not a boolean to a boolean on
 * its own before they decide (`ConvNumberToBoolean`, which converts
 * not-a-number to `false`) and evaluate to the converted operand that decides
 * them: `and` evaluates to its converted left operand, `false`, and `or` to
 * its right operand, `true`. In `[not a number] or 7` both numbers convert:
 * the left to `false`, which does not decide, and the right to `true`, the
 * value `emit all` receives.
 *
 * `[any false]` is a sensor of the `any` type, which has no conversion to a
 * boolean, so `[any false] and [not a number]` is a type problem that
 * evaluates to nothing: both sensors dispatch, the right one although the left
 * reads false, which would decide an `and` that resolves, and `emit all` is
 * not dispatched with a value that is nothing.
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
  numberVariable,
  operatorTile,
  pointVariable,
} from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "absent-and-not-a-number-truthiness";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const operator = (opId: string) => operatorTile(environment, opId);
  const nil = nilLiteral(environment);
  const yes = booleanLiteral(environment, true);
  const no = booleanLiteral(environment, false);
  const held = numberVariable(brainDef, "held");
  const pos = pointVariable(brainDef, "pos");
  const b = booleanVariable(brainDef, "b");

  appendWhen(firstRule, held, operator(CoreOpId.EqualTo), nil);
  appendDo(firstRule, tiles.emit, literal(1));

  const assignOnce = page.appendNewRule()!;
  appendWhen(assignOnce, tiles.counter, operator(CoreOpId.EqualTo), literal(1));
  appendDo(assignOnce, held, operator(CoreOpId.Assign), pos, tiles.pointX);

  appendDo(page.appendNewRule()!, b, operator(CoreOpId.Assign), nil);

  const gateOnNil = (emitted: number, ...expression: IBrainTileDef[]) => {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...grouped(environment, ...expression), operator(CoreOpId.EqualTo), nil);
    appendDo(rule, tiles.emit, literal(emitted));
  };
  gateOnNil(2, b, operator(CoreOpId.And), yes);
  gateOnNil(3, yes, operator(CoreOpId.And), b);
  appendDo(page.appendNewRule()!, tiles.emitFlag, b, operator(CoreOpId.Or), yes);
  gateOnNil(4, no, operator(CoreOpId.Or), b);

  const notANumberGate = page.appendNewRule()!;
  appendWhen(notANumberGate, tiles.notANumber);
  appendDo(notANumberGate, tiles.emit, literal(5));

  appendDo(
    page.appendNewRule()!,
    tiles.emitAll,
    ...grouped(environment, tiles.notANumber, operator(CoreOpId.And), yes)
  );
  appendDo(page.appendNewRule()!, tiles.emitAll, ...grouped(environment, tiles.notANumber, operator(CoreOpId.Or), yes));
  appendDo(
    page.appendNewRule()!,
    tiles.emitAll,
    ...grouped(environment, tiles.notANumber, operator(CoreOpId.Or), literal(7))
  );
  appendDo(
    page.appendNewRule()!,
    tiles.emitAll,
    ...grouped(environment, tiles.anyFalse, operator(CoreOpId.And), tiles.notANumber)
  );

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.DUP },
    { op: Op.JMP_IF_FALSE },
    { op: Op.JMP_IF_TRUE },
    { op: Op.STORE_VAR_SLOT },
    { op: Op.WHEN_END },
    { op: Op.HOST_CALL, a: CoreFuncId.ConvNumberToBoolean },
  ]);

  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const flag = `action ${ConformanceHostActions.EmitFlag.actionId.toString(16)}`;
  const all = `action ${ConformanceHostActions.EmitAll.actionId.toString(16)}`;
  const counter = `action ${ConformanceHostActions.Counter.actionId.toString(16)}`;
  const notANumber = `action ${ConformanceHostActions.NotANumber.actionId.toString(16)}`;
  const anyFalse = `action ${ConformanceHostActions.AnyFalse.actionId.toString(16)}`;
  const ticks = minted.entry.schedule.length;
  // `held` reads its starting value on the first think and the nothing assigned to it on every later one.
  const emittedPerThink = (index: number): number[] => (index === 0 ? [2, 3, 4] : [1, 2, 3, 4]);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    const thinks = traceEventsByTick(variant.trace);
    assert.equal(thinks.length, ticks);
    for (const [index, lines] of thinks.entries()) {
      assert.deepEqual(eventKinds(lines), [
        ...(index === 0 ? [] : [emit]),
        counter,
        emit,
        emit,
        flag,
        emit,
        // WHEN [not a number]: the sensor dispatches and no emit follows.
        notANumber,
        notANumber,
        all,
        notANumber,
        all,
        notANumber,
        all,
        // `[any false] and [not a number]`: both sensors dispatch, and `emit all` is not dispatched with nothing.
        anyFalse,
        notANumber,
      ]);
    }

    const emitted = thinks.flatMap((_, index) => emittedPerThink(index));
    const emitLines = traceLines(variant.trace, `${emit} `);
    assert.equal(emitLines.length, emitted.length);
    for (const [index, line] of emitLines.entries()) {
      const token = numberToken(emitted[index], variant.precision);
      assert.ok(line.endsWith(`args 1 ${token} result void`), `unexpected emit line: ${line}`);
    }

    const flagLines = traceLines(variant.trace, `${flag} `);
    assert.equal(flagLines.length, ticks);
    for (const line of flagLines) {
      assert.ok(line.endsWith("args 1 bool 1 result bool 1"), `unexpected emit flag line: ${line}`);
    }

    // `and` evaluates to its left operand converted, `false`, and `or` to its right operand, `true` as it is and
    // `7` converted to `true`.
    const lists = ["bool 0", "bool 1", "bool 1"];
    const allLines = traceLines(variant.trace, `${all} `);
    assert.equal(allLines.length, lists.length * ticks);
    for (const [index, line] of allLines.entries()) {
      const token = lists[index % lists.length];
      assert.ok(line.endsWith(`args 1 list 1 ${token} result void`), `unexpected emit all line: ${line}`);
    }

    // The left operand of `[any false] and [not a number]` reads false, which would decide an `and` that resolves.
    const anyFalseLines = traceLines(variant.trace, `${anyFalse} `);
    assert.equal(anyFalseLines.length, ticks);
    for (const line of anyFalseLines) {
      assert.ok(line.endsWith("args 0 result bool 0"), `unexpected any false line: ${line}`);
    }
  }
});
