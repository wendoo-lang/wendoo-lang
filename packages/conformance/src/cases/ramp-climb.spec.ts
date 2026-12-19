/**
 * Corpus case `ramp-climb`. Two `ramp` call sites over twelve thinks 100 ms
 * apart, think `i` at `100 * i` ms:
 *
 * ```
 * DO [n = n + 1]
 * DO [emit ( n % 6 > 1 ) ramp 0.2]
 * DO [emit ( n < 13 ) ramp]
 * ```
 *
 * `ramp` keeps the time its bit rose and gives 0 on a false sample, which
 * forgets it; on a true sample it gives the share of the duration elapsed
 * since the rise, exactly 1 from the end on (`shaper-ramp-climb`).
 *
 * - `n % 6 > 1` is true on thinks 2 to 5 and 8 to 11. Each rise gives 0, the
 *   next think 0.5, the one after exactly 1, 200 ms on, and 1 again past the
 *   end; the false think after gives 0, and the second rise climbs from 0
 *   again. A body that keeps the rise across the fall gives 1 on think 8.
 * - `n < 13` is true on every think: the first sample after the reset is the
 *   rise, and with the duration left out, 1 second, the climb gives r(k / 10)
 *   on think `k + 1` and exactly 1 on think 11.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  conformanceTiles,
  coreClockValueShaperTiles,
  grouped,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
} from "../authoring";
import { assertCaseIsStable, assertCompiledOps, mintCase, numberToken, shaperSamples, traceLines } from "../mint";

const CASE_ID = "ramp-climb";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { ramp } = coreClockValueShaperTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  appendDo(
    page.appendNewRule()!,
    tiles.emit,
    ...grouped(environment, n, op(CoreOpId.Modulo), literal(6), op(CoreOpId.GreaterThan), literal(1)),
    ramp,
    literal(0.2)
  );
  appendDo(page.appendNewRule()!, tiles.emit, ...grouped(environment, n, op(CoreOpId.LessThan), literal(13)), ramp);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [{ op: Op.HOST_ACTION_CALL, a: CoreHostActions.Ramp.actionId }]);

  const everyThink = Array.from({ length: 12 }, (_, index) => index + 1);
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const r = variant.precision === "f32" ? Math.fround : (value: number) => value;
    const held = everyThink.map((think) => (think >= 11 ? 1 : r((100 * (think - 1)) / 1000)));
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Ramp.actionId).map((site) => ({
        thinks: site.thinks,
        gives: site.results,
      })),
      [[0, 0, 0.5, 1, 1, 0, 0, 0, 0.5, 1, 1, 0], held].map((values) => ({ thinks: everyThink, gives: values.map(n) }))
    );
  }
});
