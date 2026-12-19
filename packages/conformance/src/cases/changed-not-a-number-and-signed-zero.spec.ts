/**
 * Corpus case `changed-not-a-number-and-signed-zero`. Three `changed` call
 * sites without `by` over numbers that are not-a-number or zero, over five
 * thinks:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n % 2 == 1]   DO [x = 0]
 * WHEN [n % 2 == 0]   DO [x = not a number]
 * DO [emit flag not a number changed]
 * DO [emit flag x changed]
 * DO [emit flag ( ( n % 2 - 1 ) * 0 ) changed]
 * ```
 *
 * `n` climbs by one on every think, and `x` holds 0 on the odd thinks and
 * not-a-number on the even ones. Two numbers are the same when they are equal
 * or both not-a-number. The trace pins:
 *
 * - The first site reads not-a-number on every think and gives 00000: a body
 *   comparing with `==` alone gives true from the second think on.
 * - The second site reads `x` and gives 01111: not-a-number differs from
 *   every number.
 * - The third site reads 0 on the odd thinks and -0 on the even ones, and
 *   gives 00000: 0 and -0 are equal numbers.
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

const CASE_ID = "changed-not-a-number-and-signed-zero";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { changed } = coreChangedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const x = numberVariable(brainDef, "x");
  const flag = (...operand: IBrainTileDef[]) => appendDo(page.appendNewRule()!, tiles.emitFlag, ...operand, changed);

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  const parity = () => [n, op(CoreOpId.Modulo), literal(2)];
  const write = (odd: number, ...value: IBrainTileDef[]) => {
    const rule = page.appendNewRule()!;
    appendWhen(rule, ...parity(), op(CoreOpId.EqualTo), literal(odd));
    appendDo(rule, x, op(CoreOpId.Assign), ...value);
  };
  write(1, literal(0));
  write(0, tiles.notANumber);
  flag(tiles.notANumber);
  flag(x);
  flag(
    ...grouped(
      environment,
      ...grouped(environment, ...parity(), op(CoreOpId.Subtract), literal(1)),
      op(CoreOpId.Multiply),
      literal(0)
    )
  );

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Changed.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitFlag.actionId },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Changed.actionId);
    const [nan, zero, minusZero] = [n(Number.NaN), n(0), n(-0)];
    assert.notEqual(zero, minusZero);

    assert.deepEqual(
      samples.map((site) => ({ thinks: site.thinks, args: site.args, gives: site.results.map(bitOf).join("") })),
      [
        { thinks: [1, 2, 3, 4, 5], args: [nan, nan, nan, nan, nan].map((x) => `${x} nil`), gives: "00000" },
        { thinks: [1, 2, 3, 4, 5], args: [zero, nan, zero, nan, zero].map((x) => `${x} nil`), gives: "01111" },
        {
          thinks: [1, 2, 3, 4, 5],
          args: [zero, minusZero, zero, minusZero, zero].map((x) => `${x} nil`),
          gives: "00000",
        },
      ]
    );
  }
});
