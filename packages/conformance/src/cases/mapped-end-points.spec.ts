/**
 * Corpus case `mapped-end-points`. Three `mapped` call sites whose output
 * ranges have ends the line through them misses by rounding, fed inputs at,
 * inside and past the ends of the input range and not-a-number, over six
 * thinks:
 *
 * ```
 * WHEN [counter == 1] DO [x = -5]
 * WHEN [counter == 2] DO [x = 0]
 * WHEN [counter == 3] DO [x = 1]
 * WHEN [counter == 4] DO [x = 6]
 * WHEN [counter == 5] DO [x = not a number]
 * WHEN [counter == 6] DO [x = 0]
 * DO [emit x mapped to 1 as -3 to 0.3]
 * DO [emit x mapped to 1 as 1.1 to 0.1]
 * DO [emit x mapped from 1 to 0 as -3 to 0.3]
 * ```
 *
 * `mapped` tests where its input stands on the input range before it draws
 * the line: an input at or below the range's start gives `as`, one at or past
 * its end gives the output `to`, each exactly as its literal reads at the
 * profile's precision. The ends here are chosen so the line misses them:
 * at f64, -3 + (0.3 - -3) is 0.2999999999999998, and 1.1 + (0.1 - 1.1) is
 * 0.10000000000000009, both inside the output range, so a body that draws the
 * line at the input range's end gives those on think 3. The trace pins:
 *
 * - The first site gives -3 on thinks 1, 2 and 6, an input below and at the
 *   start, and 0.3 on thinks 3 and 4, at and past the end.
 * - The second site, its output range written backwards, gives 1.1 and 0.1
 *   the same way.
 * - The third site's input range runs backwards, from 1 to 0, so an input of
 *   1 or more gives -3 and an input of 0 or less gives 0.3: 6 lies past 1,
 *   and -5 past 0.
 * - Not-a-number on think 5 fails both end tests and gives not-a-number at
 *   every site, which `emit` receives as it is.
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
  coreMappedTiles,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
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

const CASE_ID = "mapped-end-points";

/** The value `x` is assigned on each think, in think order; `undefined` stands for not-a-number. */
const INPUTS = [-5, 0, 1, 6, undefined, 0];

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { mapped, from, inputTo, as, outputTo } = coreMappedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const x = numberVariable(brainDef, "x");

  for (const [index, input] of INPUTS.entries()) {
    const setter = index === 0 ? firstRule : page.appendNewRule()!;
    const value: IBrainTileDef = input === undefined ? tiles.notANumber : literal(input);
    appendWhen(setter, tiles.counter, operatorTile(environment, CoreOpId.EqualTo), literal(index + 1));
    appendDo(setter, x, operatorTile(environment, CoreOpId.Assign), value);
  }

  const sites = [
    [inputTo, literal(1), as, literal(-3), outputTo, literal(0.3)],
    [inputTo, literal(1), as, literal(1.1), outputTo, literal(0.1)],
    [from, literal(1), inputTo, literal(0), as, literal(-3), outputTo, literal(0.3)],
  ];
  for (const words of sites) appendDo(page.appendNewRule()!, tiles.emit, x, mapped, ...words);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Mapped.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.NotANumber.actionId },
  ]);

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number | undefined) => numberToken(value ?? Number.NaN, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Mapped.actionId);

    // Each site is called on every think, not-a-number included.
    const reads = (...slots: (number | undefined)[]) =>
      INPUTS.map((input) => [n(input), ...slots.map((slot) => (slot === undefined ? "nil" : n(slot)))].join(" "));
    assert.deepEqual(
      samples.map((site) => site.args),
      [reads(undefined, 1, -3, 0.3), reads(undefined, 1, 1.1, 0.1), reads(1, 0, -3, 0.3)]
    );

    // The ends exactly as their literals read, and not-a-number on think 5.
    const gives = [
      [-3, -3, 0.3, 0.3, undefined, -3],
      [1.1, 1.1, 0.1, 0.1, undefined, 1.1],
      [0.3, 0.3, -3, -3, undefined, 0.3],
    ];
    assert.deepEqual(
      samples.map((site) => ({ thinks: site.thinks, results: site.results })),
      gives.map((numbers) => ({ thinks: [1, 2, 3, 4, 5, 6], results: numbers.map(n) }))
    );

    // Each number is the argument its `emit` receives, not-a-number included.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.args)
      ),
      gives.map((numbers) => numbers.map(n))
    );
  }
});
