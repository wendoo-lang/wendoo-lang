/**
 * Corpus case `changed-absent-signal`. Two `changed` call sites whose input
 * or amount is nothing on the odd thinks, over eight thinks:
 *
 * ```
 * DO [n = n + 1]
 * DO [emit flag ( n - n % 4 + signal period 2 ) changed]
 * DO [emit flag n changed by signal period 2]
 * ```
 *
 * `n` climbs by one on every think, and `signal period 2` delivers the number
 * 0 on the even thinks and nothing on the odd ones. A value-reading shaper is
 * not called on a sample whose operand is nothing, nor when one of its
 * argument values is: no dispatch, and its call site's state is untouched.
 * The trace pins:
 *
 * - The first site is called on the even thinks alone, reading 0, 4, 4, 8,
 *   and gives 0101: on think 6 it compares with think 4's 4, kept across the
 *   gap of think 5. A body called on the gap, or one that forgets on it,
 *   gives another string of bits or more calls.
 * - The second site's operand is read on every think, but its amount is
 *   nothing on the odd thinks, so it is called on the even ones alone,
 *   reading 2, 4, 6, 8 with an amount of 0, and gives 0111.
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

const CASE_ID = "changed-absent-signal";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { changed, by } = coreChangedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const signal = () => [tiles.signal, tiles.period, literal(2)];

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  appendDo(
    page.appendNewRule()!,
    tiles.emitFlag,
    ...grouped(
      environment,
      n,
      op(CoreOpId.Subtract),
      n,
      op(CoreOpId.Modulo),
      literal(4),
      op(CoreOpId.Add),
      ...signal()
    ),
    changed
  );
  appendDo(page.appendNewRule()!, tiles.emitFlag, n, changed, by, ...signal());

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Changed.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitFlag.actionId },
  ]);

  const evenThinks = [2, 4, 6, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Changed.actionId).map((site) => ({
        thinks: site.thinks,
        args: site.args,
        gives: site.results.map(bitOf).join(""),
      })),
      [
        { thinks: evenThinks, args: [0, 4, 4, 8].map((input) => `${n(input)} nil`), gives: "0101" },
        { thinks: evenThinks, args: [2, 4, 6, 8].map((input) => `${n(input)} ${n(0)}`), gives: "0111" },
      ]
    );
  }
});
