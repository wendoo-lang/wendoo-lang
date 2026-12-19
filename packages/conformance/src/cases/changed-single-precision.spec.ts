/**
 * Corpus case `changed-single-precision`. One `changed by` call site whose
 * difference the profile's rounding decides, over three thinks:
 *
 * ```
 * DO [n = n + 1]
 * DO [emit flag ( 3 + ( n - 1 ) * 99999997 ) changed by 100000000]
 * ```
 *
 * The site reads 3 on think 1, the reference, then 3 + 99999997 and
 * 3 + 2 * 99999997, each step rounded by the profile. `changed` computes
 * d = abs(r(input - reference)) with `r` the profile's rounding:
 *
 * - At f32 the input on think 2 is 100000000 (fround(99999997) is 1e8 and
 *   fround(3 + 1e8) is 1e8), and fround(1e8 - 3) is 1e8 itself, at the
 *   amount: true, 1e8 the reference; think 3 reads 2e8, 1e8 away: true. It
 *   gives 011. A body that does not round the difference gives 99999997 on
 *   think 2, under the amount.
 * - At f64 think 2 reads 1e8, 99999997 from the reference: false, the
 *   reference kept; think 3 reads 199999997, past the amount: true. It gives
 *   001.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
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

const CASE_ID = "changed-single-precision";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { changed, by } = coreChangedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  appendDo(
    page.appendNewRule()!,
    tiles.emitFlag,
    ...grouped(
      environment,
      literal(3),
      op(CoreOpId.Add),
      ...grouped(environment, n, op(CoreOpId.Subtract), literal(1)),
      op(CoreOpId.Multiply),
      literal(99999997)
    ),
    changed,
    by,
    literal(100000000)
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

  const f = Math.fround;
  assert.equal(f(1e8 - 3), 1e8);
  const expected = {
    f32: { inputs: [3, f(3 + f(99999997)), f(3 + f(2 * f(99999997)))], gives: "011" },
    f64: { inputs: [3, 3 + 99999997, 3 + 2 * 99999997], gives: "001" },
  };
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const { inputs, gives } = expected[variant.precision];
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Changed.actionId).map((site) => ({
        thinks: site.thinks,
        args: site.args,
        gives: site.results.map(bitOf).join(""),
      })),
      [{ thinks: [1, 2, 3], args: inputs.map((input) => `${n(input)} ${n(1e8)}`), gives }]
    );
  }
});
