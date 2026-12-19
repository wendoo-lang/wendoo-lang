/**
 * Corpus case `changed-deadband-reference`. Seven `changed by` call sites over
 * eight thinks:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n == 3]           DO [s = "go"]
 * WHEN [n % 2 == 1]       DO [a = not a number]
 * WHEN [n % 2 == 0]       DO [a = 15]
 * WHEN [n % 3 == 0]       DO [x = not a number]
 * WHEN [n % 3 != 0]       DO [x = n * 10]
 * WHEN [n == 1]           DO [y = not a number]
 * WHEN [n > 1]            DO [y = n * 10]
 * DO [emit flag ( ( n - 4 ) * ( n - 4 ) ) changed by 4]
 * DO [emit flag ( n - n % 2 ) changed by 0]
 * DO [emit flag ( n - n % 2 ) changed by -5]
 * DO [emit flag ( n * 10 ) changed by a]
 * DO [emit flag x changed by 15]
 * DO [emit flag s changed by 1]
 * DO [emit flag y changed by 15]
 * ```
 *
 * `n` climbs by one on every think; `s` is a string variable, the empty
 * string until think 3; `a` holds not-a-number on the odd thinks and 15 on
 * the even ones; `x` holds not-a-number on every third think and ten times
 * `n` on the others; `y` holds not-a-number on think 1 and ten times `n` from
 * think 2. With a number input, the first sample is the reference; a
 * not-a-number reference gives way to the next input, which gives false; else
 * a sample gives true when d = abs(input - reference) is above 0 and at least
 * the amount, its input then the reference. The trace pins:
 *
 * - The first site reads 9, 4, 1, 0, 1, 4, 9, 16 and gives 01010111: from 9,
 *   4 is 5 away; from 4, 1 is 3 away and keeps the reference, so 0 is 4 away;
 *   from 0 the input climbs. A body that moves the reference on every sample
 *   gives false at 0.
 * - The second and third sites read 0, 2, 2, 4, 4, 6, 6, 8 with amounts 0 and
 *   -5 and give 01010101: true exactly when the input differs from the
 *   reference, false on a sample that has not moved.
 * - The fourth site reads 10 to 80 by tens with the amount `a`, and gives
 *   00010101: from 10, think 2's 20 is 10 away; think 3 reads false and keeps
 *   the reference, so think 4's 40 is 30 away. A body that moves the
 *   reference on a not-a-number amount gives false on think 4.
 * - The fifth site reads `x`, 10, 20, not-a-number, 40, 50, not-a-number,
 *   70, 80, with an amount of 15 and gives 00010010: a not-a-number input reads false
 *   and keeps the reference.
 * - The sixth site reads a string, which `by` does not measure: the
 *   comparison is the exact one, and it gives 00100000.
 * - The seventh site reads not-a-number, then 20 to 80 by tens, with an
 *   amount of 15, and gives 00010101: 20 replaces the not-a-number reference
 *   and gives false, 30 is 10 from it, 40 is 20 from it and becomes the
 *   reference. A body that keeps a not-a-number reference gives 00000000; one
 *   that gives true on replacing it gives true on think 2.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  coreChangedTiles,
  grouped,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
  stringLiteral,
  stringVariable,
} from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  bitOf,
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "changed-deadband-reference";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { changed, by } = coreChangedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const s = stringVariable(brainDef, "s");
  const a = numberVariable(brainDef, "a");
  const x = numberVariable(brainDef, "x");
  const y = numberVariable(brainDef, "y");
  const flag = (operand: IBrainTileDef[], amount: IBrainTileDef[]) =>
    appendDo(page.appendNewRule()!, tiles.emitFlag, ...operand, changed, by, ...amount);

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  const write = (when: IBrainTileDef[], target: IBrainTileDef, ...value: IBrainTileDef[]) => {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...when);
    appendDo(rule, target, op(CoreOpId.Assign), ...value);
  };
  const modulo = (by: number, test: string, at: number) => [n, op(CoreOpId.Modulo), literal(by), op(test), literal(at)];
  write([n, op(CoreOpId.EqualTo), literal(3)], s, stringLiteral(environment, brainDef, "go"));
  write(modulo(2, CoreOpId.EqualTo, 1), a, tiles.notANumber);
  write(modulo(2, CoreOpId.EqualTo, 0), a, literal(15));
  write(modulo(3, CoreOpId.EqualTo, 0), x, tiles.notANumber);
  write(modulo(3, CoreOpId.NotEqualTo, 0), x, n, op(CoreOpId.Multiply), literal(10));
  write([n, op(CoreOpId.EqualTo), literal(1)], y, tiles.notANumber);
  write([n, op(CoreOpId.GreaterThan), literal(1)], y, n, op(CoreOpId.Multiply), literal(10));

  const fromFour = () => grouped(environment, n, op(CoreOpId.Subtract), literal(4));
  flag(grouped(environment, ...fromFour(), op(CoreOpId.Multiply), ...fromFour()), [literal(4)]);
  const evenFloor = () => grouped(environment, n, op(CoreOpId.Subtract), n, op(CoreOpId.Modulo), literal(2));
  flag(evenFloor(), [literal(0)]);
  flag(evenFloor(), [literal(-5)]);
  flag(grouped(environment, n, op(CoreOpId.Multiply), literal(10)), [a]);
  flag([x], [literal(15)]);
  flag([s], [literal(1)]);
  flag([y], [literal(15)]);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Changed.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitFlag.actionId },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Changed.actionId);
    const nan = Number.NaN;
    const sampled = (inputs: readonly number[], amounts: readonly number[]) =>
      inputs.map((input, i) => `${n(input)} ${n(amounts[i])}`);
    const each = (amount: number) => everyThink.map(() => amount);

    assert.deepEqual(
      samples.slice(0, 5).map((site) => ({ thinks: site.thinks, args: site.args })),
      [
        { thinks: everyThink, args: sampled([9, 4, 1, 0, 1, 4, 9, 16], each(4)) },
        { thinks: everyThink, args: sampled([0, 2, 2, 4, 4, 6, 6, 8], each(0)) },
        { thinks: everyThink, args: sampled([0, 2, 2, 4, 4, 6, 6, 8], each(-5)) },
        {
          thinks: everyThink,
          args: sampled([10, 20, 30, 40, 50, 60, 70, 80], [nan, 15, nan, 15, nan, 15, nan, 15]),
        },
        { thinks: everyThink, args: sampled([10, 20, nan, 40, 50, nan, 70, 80], each(15)) },
      ]
    );
    assert.deepEqual(
      { thinks: samples[6].thinks, args: samples[6].args },
      { thinks: everyThink, args: sampled([nan, 20, 30, 40, 50, 60, 70, 80], each(15)) }
    );
    assert.deepEqual(samples[5].thinks, everyThink);
    assert.deepEqual(
      samples.map((site) => site.results.map(bitOf).join("")),
      ["01010111", "01010101", "01010101", "00010101", "00010010", "00100000", "00010101"]
    );
  }
});
