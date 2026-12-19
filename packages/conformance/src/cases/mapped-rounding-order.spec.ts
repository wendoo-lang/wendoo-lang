/**
 * Corpus case `mapped-rounding-order`. Two `mapped` call sites on literal
 * inputs, whose results show the order in which `mapped` rounds, over one
 * think:
 *
 * ```
 * DO [emit 1 mapped to 3 as 0 to 7]
 * DO [emit 33 mapped from 0 to 100 as 0 to 9]
 * ```
 *
 * `mapped` rounds each step by the profile's rounding `r`: the share of the
 * way along the input range first, `t = r(r(x - inLow) / span)`, then the
 * output, `r(outLow + r(t * r(outHigh - outLow)))`. The trace pins it:
 *
 * - The first site's `t` is a third, and the result is `t` times 7. At f32
 *   that is fround(fround(1 / 3) * 7), 2.3333335, where a body that divides
 *   last or rounds only its result gives fround(7 / 3), 2.3333333; at f64 it
 *   is (1 / 3) * 7, 2.333333333333333, where dividing last gives
 *   2.3333333333333335.
 * - The second site's `t` is 0.33, rounded at f32 before it scales 9:
 *   fround(fround(0.33) * 9) at f32 and 0.33 * 9 at f64.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, coreMappedTiles, newBrain, numberLiteral } from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "mapped-rounding-order";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { mapped, from, inputTo, as, outputTo } = coreMappedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendDo(firstRule, tiles.emit, literal(1), mapped, inputTo, literal(3), as, literal(0), outputTo, literal(7));
  appendDo(
    page.appendNewRule()!,
    tiles.emit,
    literal(33),
    mapped,
    from,
    literal(0),
    inputTo,
    literal(100),
    as,
    literal(0),
    outputTo,
    literal(9)
  );

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Mapped.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId },
  ]);

  const f = Math.fround;
  const expected = {
    f32: [f(f(1 / 3) * 7), f(f(0.33) * 9)],
    f64: [(1 / 3) * 7, 0.33 * 9],
  };
  assert.notEqual(expected.f32[0], f(7 / 3));
  assert.notEqual(expected.f64[0], 7 / 3);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const results = expected[variant.precision].map(n);

    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Mapped.actionId).map((site) => ({
        thinks: site.thinks,
        args: site.args,
        results: site.results,
      })),
      [
        { thinks: [1], args: [`${n(1)} nil ${n(3)} ${n(0)} ${n(7)}`], results: [results[0]] },
        { thinks: [1], args: [`${n(33)} ${n(0)} ${n(100)} ${n(0)} ${n(9)}`], results: [results[1]] },
      ]
    );

    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.args)
      ),
      [[results[0]], [results[1]]]
    );
  }
});
