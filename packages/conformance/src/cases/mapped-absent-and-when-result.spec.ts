/**
 * Corpus case `mapped-absent-and-when-result`. Five `mapped` call sites whose
 * input or an argument is nothing on the odd thinks, or whose input `to` is
 * not placed, over four thinks:
 *
 * ```
 * WHEN [signal period 2 mapped to 4 as 0 to 8]        DO [emit when]
 * WHEN [counter mapped from signal period 2 to 8]     DO [emit when]
 * WHEN [counter mapped to 8 < 0.5]                    DO [emit when]
 * DO [emit counter mapped to 8 as signal period 2]
 * DO [emit counter mapped from 0]
 * ```
 *
 * `signal period 2` delivers the number 0 on the even thinks and nothing on
 * the odd ones; `counter` reads the think's ordinal. A value-reading shaper is
 * not called on a sample whose operand is nothing, nor when an argument value
 * that is not a literal is nothing: no dispatch, and its result is nothing.
 * The trace pins:
 *
 * - The first site is called on the even thinks alone, reads the signal's 0
 *   and gives 0. Its number passes the signal's presence on, so the rule fires
 *   there on a 0, and `emit when` receives that 0 as the WHEN result.
 * - The second site's `from` is nothing on the odd thinks, so it is called on
 *   the even ones alone, where it gives 0.25 and 0.5, the WHEN results its rule
 *   hands to `emit when`.
 * - The third site is called on every think and gives 0.125, 0.25, 0.375 and
 *   0.5; the comparison is the WHEN result, true on thinks 1 to 3.
 * - On the DO side the fourth site's `as` is nothing on the odd thinks, so
 *   neither it nor `emit` is called there; on the even thinks `emit` receives
 *   0.25 and 0.5.
 * - The fifth site's input `to` is not placed: the call is incomplete, which
 *   the build reports as a warning, and it is made on every think with that
 *   slot nil and gives nothing, so `emit` is never called.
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

const CASE_ID = "mapped-absent-and-when-result";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { mapped, from, inputTo, as, outputTo } = coreMappedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const signal = () => [tiles.signal, tiles.period, literal(2)];

  appendWhen(firstRule, ...signal(), mapped, inputTo, literal(4), as, literal(0), outputTo, literal(8));
  appendDo(firstRule, tiles.emitWhen);

  const absentFrom = page.appendNewRule()!;
  appendWhen(absentFrom, tiles.counter, mapped, from, ...signal(), inputTo, literal(8));
  appendDo(absentFrom, tiles.emitWhen);

  const compared = page.appendNewRule()!;
  appendWhen(
    compared,
    tiles.counter,
    mapped,
    inputTo,
    literal(8),
    operatorTile(environment, CoreOpId.LessThan),
    literal(0.5)
  );
  appendDo(compared, tiles.emitWhen);

  appendDo(page.appendNewRule()!, tiles.emit, tiles.counter, mapped, inputTo, literal(8), as, ...signal());
  appendDo(page.appendNewRule()!, tiles.emit, tiles.counter, mapped, from, literal(0));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Mapped.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.Emit.actionId },
  ]);

  const evenThinks = [2, 4];
  const everyThink = [1, 2, 3, 4];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const zero = n(0);

    // Each site, in authoring order: the thinks it is called on, what it reads
    // (the input, `from`, the input `to`, `as`, the output `to`), and what it gives.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Mapped.actionId).map((site) => ({
        thinks: site.thinks,
        args: site.args,
        results: site.results,
      })),
      [
        { thinks: evenThinks, args: [0, 0].map(() => `${zero} nil ${n(4)} ${zero} ${n(8)}`), results: [zero, zero] },
        {
          thinks: evenThinks,
          args: evenThinks.map((think) => `${n(think)} ${zero} ${n(8)} nil nil`),
          results: [n(0.25), n(0.5)],
        },
        {
          thinks: everyThink,
          args: everyThink.map((think) => `${n(think)} nil ${n(8)} nil nil`),
          results: [0.125, 0.25, 0.375, 0.5].map(n),
        },
        {
          thinks: evenThinks,
          args: evenThinks.map((think) => `${n(think)} nil ${n(8)} ${zero} nil`),
          results: [n(0.25), n(0.5)],
        },
        {
          thinks: everyThink,
          args: everyThink.map((think) => `${n(think)} ${zero} nil nil nil`),
          results: everyThink.map(() => "nil"),
        },
      ]
    );

    // One entry per `emit when` call site that runs, in authoring order: the WHEN result each firing receives.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [2, zero],
          [4, zero],
        ],
        [
          [2, n(0.25)],
          [4, n(0.5)],
        ],
        [1, 2, 3].map((think) => [think, "bool 1"]),
      ]
    );

    // `emit` runs where its argument is a number: the fourth site's even thinks; the fifth site's never.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.args])
      ),
      [
        [
          [2, n(0.25)],
          [4, n(0.5)],
        ],
      ]
    );
  }
});
