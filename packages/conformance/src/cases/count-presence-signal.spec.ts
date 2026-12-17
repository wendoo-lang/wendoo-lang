/**
 * Corpus case `count-presence-signal`. `count` after a bare presence-gated
 * sensor, on both sides of a rule, beside one after the same sensor's value
 * in arithmetic, over six thinks:
 *
 * ```
 * WHEN [signal period 2 count]        DO [emit when]
 * DO [emit signal period 2 count]
 * DO [emit ( 0 + signal period 2 ) count]
 * ```
 *
 * `signal period 2` delivers the number 0 on the even thinks and nothing on
 * the odd ones. After a bare presence-gated sensor, a bit-reading shaper reads
 * the sensor's presence as its bit, so the falsy 0 reads true and nothing
 * reads false. The first two sites therefore count a rise on every even think:
 * 0, 1, 1, 2, 2, 3. The number they give gates the first rule on its
 * truthiness, so the rule does not fire on think 1, where the count is 0, and
 * fires on every think after, the odd ones included, receiving the count as
 * its WHEN result. The third site's operand is an arithmetic expression, not
 * a bare sensor, so its bit is the truthiness of the value: the 0 and the
 * nothing both read false, and its count stays 0.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, NativeType, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  coreCountTile,
  grouped,
  newBrain,
  numberLiteral,
  operatorTile,
} from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  bitOf,
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "count-presence-signal";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const count = coreCountTile(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const signal = () => [tiles.signal, tiles.period, literal(2)];

  appendWhen(firstRule, ...signal(), count);
  appendDo(firstRule, tiles.emitWhen);

  appendDo(page.appendNewRule()!, tiles.emit, ...signal(), count);

  appendDo(
    page.appendNewRule()!,
    tiles.emit,
    ...grouped(environment, literal(0), operatorTile(environment, CoreOpId.Add), ...signal()),
    count
  );

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Count.actionId },
    { op: Op.TYPE_CHECK, a: NativeType.Nil },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const presenceCounts = [0, 1, 1, 2, 2, 3].map(n);

    // One entry per `count` call site, in authoring order.
    assert.deepEqual(
      shaperSamples(variant.trace, CoreHostActions.Count.actionId).map((site) => ({
        thinks: site.thinks,
        reads: site.args.map(bitOf).join(""),
        gives: site.results,
      })),
      [
        { thinks: everyThink, reads: "010101", gives: presenceCounts },
        { thinks: everyThink, reads: "010101", gives: presenceCounts },
        { thinks: everyThink, reads: "000000", gives: everyThink.map(() => n(0)) },
      ]
    );

    // The WHEN rule fires once its count is truthy and receives the count.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) => ({
        thinks: calls.map((call) => call.think),
        results: calls.map((call) => call.result),
      })),
      [{ thinks: [2, 3, 4, 5, 6], results: presenceCounts.slice(1) }]
    );

    // Each DO-side count lands in its `emit` on every think.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => call.args)
      ),
      [presenceCounts, everyThink.map(() => n(0))]
    );
  }
});
