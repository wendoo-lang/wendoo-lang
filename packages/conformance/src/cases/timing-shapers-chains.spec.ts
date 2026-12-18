/**
 * Corpus case `timing-shapers-chains`. The core timing shapers beside `once`
 * in a trailing chain, over fourteen thinks 100 ms apart:
 *
 * ```
 * WHEN [counter mod 6 sustained 0.3 once]     DO [emit when]
 * WHEN [counter once sustained 0.1]           DO [emit when]
 * WHEN [counter mod 4 once cooldown 0.5]      DO [emit when]
 * ```
 *
 * Think `i` is at `100 * i` ms and each counter reads `i`. Order matters in a
 * chain: each shaper reads the bit the one before it gives.
 *
 * - `sustained` then `once` fires once per long enough run: `counter mod 6` is
 *   false on thinks 6 and 12, `sustained 0.3` is true on thinks 4, 5, 10 and
 *   11, and `once` passes the first of each pair.
 * - `once` then `sustained` never fires for a positive duration: `once` is
 *   true for the single sample on think 1, and a run of one sample is held for
 *   no time.
 * - `once` then `cooldown` passes a rise and drops the rises in the duration
 *   after it: `counter mod 4` rises on thinks 1, 5, 9 and 13, and `cooldown
 *   0.5` passes think 1, drops think 5, 400 ms after it, passes think 9, 800 ms
 *   after it, and drops think 13. A dropped rise does not move the wait.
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
  coreBitShaperTiles,
  coreOnceTile,
  newBrain,
  numberLiteral,
  operatorTile,
} from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  bitShaperSamples,
  mintCase,
  numberToken,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "timing-shapers-chains";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { sustained, cooldown } = coreBitShaperTiles(environment);
  const once = coreOnceTile(environment);
  const op = (opId: string) => operatorTile(environment, opId);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.counter, op(CoreOpId.Modulo), literal(6), sustained, literal(0.3), once);
  appendDo(firstRule, tiles.emitWhen);

  const late = page.appendNewRule()!;
  appendWhen(late, tiles.counter, once, sustained, literal(0.1));
  appendDo(late, tiles.emitWhen);

  const limited = page.appendNewRule()!;
  appendWhen(limited, tiles.counter, op(CoreOpId.Modulo), literal(4), once, cooldown, literal(0.5));
  appendDo(limited, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Sustained.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Cooldown.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
  ]);

  const everyThink = Array.from({ length: 14 }, (_, index) => index + 1);
  const samples = (reads: string, gives: string) => ({ thinks: everyThink, reads, gives });
  const firstOnly = `1${"0".repeat(13)}`;
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);

    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Sustained.actionId), [
      samples("11111011111011", "00011000011000"),
      samples(firstOnly, "0".repeat(14)),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      samples("00011000011000", "00010000010000"),
      samples("1".repeat(14), firstOnly),
      samples("11101110111011", "10001000100010"),
    ]);
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Cooldown.actionId), [
      samples("10001000100010", "10000000100000"),
    ]);

    // One entry per `emit when` call site that ran, in authoring order.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [4, n(4)],
          [10, n(4)],
        ],
        [
          [1, n(1)],
          [9, n(1)],
        ],
      ]
    );
  }
});
