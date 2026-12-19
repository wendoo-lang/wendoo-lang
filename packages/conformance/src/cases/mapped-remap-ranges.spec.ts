/**
 * Corpus case `mapped-remap-ranges`. Seven `mapped` call sites reading one
 * input over five thinks, each handing its number to `emit`:
 *
 * ```
 * WHEN [counter == 1] DO [x = 0]
 * WHEN [counter == 2] DO [x = 16]
 * WHEN [counter == 3] DO [x = 32]
 * WHEN [counter == 4] DO [x = 48]
 * WHEN [counter == 5] DO [x = 64]
 * DO [emit x mapped to 64]
 * DO [emit x mapped from 32 to 64]
 * DO [emit x mapped to 64 as 2]
 * DO [emit x mapped to 64 to 8 as 0]
 * DO [emit x mapped from 64 to 0 as 0 to 8]
 * DO [emit x mapped to 64 as 8 to 0]
 * DO [emit x mapped from 16 to 16 as 3 to 7]
 * ```
 *
 * `mapped` remaps its input linearly from the input range (`from`, 0 left
 * out, to the input `to`) onto the output range (`as`, 0 left out, to the
 * output `to`, 1 left out). Every input and every result here is a binary
 * fraction, exact at both precisions, so each site gives the same numbers in
 * both variants. The trace pins:
 *
 * - The first site leaves `from`, `as` and the output `to` out: 0 to 64 onto
 *   0 to 1, so 0, 0.25, 0.5, 0.75, 1. Each slot left out arrives as nil.
 * - The second site's input range starts at 32: 0 and 16 lie below it and read
 *   as its start, 0; 48 reads 0.5. A body that does not hold an input below
 *   the range gives -1 and -0.5 there.
 * - The third site gives `as` alone, 2, above the output `to` left out, 1: the
 *   output range runs backwards from 2 down to 1, so 2, 1.75, 1.5, 1.25, 1.
 * - The fourth site places the output `to` before `as`; its slots are the same
 *   as for `as 0 to 8`: 0, 2, 4, 6, 8.
 * - The fifth site's input range runs backwards, from 64 to 0, and the sixth
 *   site's output range does, from 8 to 0. Both are the same line through the
 *   same two points: 8, 6, 4, 2, 0.
 * - The seventh site's input range has zero width, so every input gives its
 *   `as`, 3, 16 included, where the range stands.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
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

const CASE_ID = "mapped-remap-ranges";

/** The value `x` is assigned on each think, in think order. */
const INPUTS = [0, 16, 32, 48, 64];

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { mapped, from, inputTo, as, outputTo } = coreMappedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const x = numberVariable(brainDef, "x");

  for (const [index, input] of INPUTS.entries()) {
    const setter = index === 0 ? firstRule : page.appendNewRule()!;
    appendWhen(setter, tiles.counter, operatorTile(environment, CoreOpId.EqualTo), literal(index + 1));
    appendDo(setter, x, operatorTile(environment, CoreOpId.Assign), literal(input));
  }

  const sites = [
    [inputTo, literal(64)],
    [from, literal(32), inputTo, literal(64)],
    [inputTo, literal(64), as, literal(2)],
    [inputTo, literal(64), outputTo, literal(8), as, literal(0)],
    [from, literal(64), inputTo, literal(0), as, literal(0), outputTo, literal(8)],
    [inputTo, literal(64), as, literal(8), outputTo, literal(0)],
    [from, literal(16), inputTo, literal(16), as, literal(3), outputTo, literal(7)],
  ];
  for (const words of sites) appendDo(page.appendNewRule()!, tiles.emit, x, mapped, ...words);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Mapped.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId },
  ]);

  const everyThink = [1, 2, 3, 4, 5];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Mapped.actionId);

    // Each sample reads `x`, then `from`, the input `to`, `as` and the output
    // `to`, nil where left out, whatever order the words were placed in.
    const reads = (...slots: (number | undefined)[]) =>
      INPUTS.map((input) => [input, ...slots].map((slot) => (slot === undefined ? "nil" : n(slot))).join(" "));
    assert.deepEqual(
      samples.map((site) => site.args),
      [
        reads(undefined, 64, undefined, undefined),
        reads(32, 64, undefined, undefined),
        reads(undefined, 64, 2, undefined),
        reads(undefined, 64, 0, 8),
        reads(64, 0, 0, 8),
        reads(undefined, 64, 8, 0),
        reads(16, 16, 3, 7),
      ]
    );

    // One entry per `mapped` call site, in authoring order: the number each sample gives.
    const gives = [
      [0, 0.25, 0.5, 0.75, 1],
      [0, 0, 0, 0.5, 1],
      [2, 1.75, 1.5, 1.25, 1],
      [0, 2, 4, 6, 8],
      [8, 6, 4, 2, 0],
      [8, 6, 4, 2, 0],
      [3, 3, 3, 3, 3],
    ];
    assert.deepEqual(
      samples.map((site) => ({ thinks: site.thinks, results: site.results })),
      gives.map((numbers) => ({ thinks: everyThink, results: numbers.map(n) }))
    );

    // Each number is the argument its `emit` receives.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.args)
      ),
      gives.map((numbers) => numbers.map(n))
    );
  }
});
