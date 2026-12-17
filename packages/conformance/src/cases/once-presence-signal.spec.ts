/**
 * Corpus case `once-presence-signal`. Two rules whose WHEN side is a bare
 * presence-gated sensor followed by `once`, over six thinks:
 *
 * ```
 * WHEN [signal period 1 once]   DO [emit when]
 * WHEN [signal period 2 once]   DO [emit when]
 * ```
 *
 * `signal` delivers the number `0` on the thinks its period divides and nil on
 * the rest. A trailing chain whose signal is a bare presence-gated sensor
 * hands its first shaper the signal's presence as the bit, so the falsy `0`
 * reads true. The first rule's signal is present on every think: `once` reads
 * true on each sample and fires on think 1 alone. The second's is present on
 * the even thinks and absent between them, so `once` sees a rise on each even
 * think and fires on every one. Each firing delivers `0`, the signal's value,
 * as the WHEN result; a truthiness bit would never have fired.
 *
 * The presence test compiles to `TYPE_CHECK`, which the corpus VM with the
 * smallest opcode set does not implement, so the case does not replay there;
 * the program carries no opcode of `EXCLUDED_OPS`.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreFuncId, NativeType, Op } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, coreOnceTile, newBrain, numberLiteral } from "../authoring";
import {
  actionCallsBySite,
  assertCaseIsStable,
  assertCompiledOps,
  bitShaperSamples,
  compiledInstructions,
  EXCLUDED_OPS,
  mintCase,
  numberToken,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "once-presence-signal";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const once = coreOnceTile(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.signal, tiles.period, literal(1), once);
  appendDo(firstRule, tiles.emitWhen);

  const alternate = page.appendNewRule()!;
  appendWhen(alternate, tiles.signal, tiles.period, literal(2), once);
  appendDo(alternate, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
    { op: Op.TYPE_CHECK, a: NativeType.Nil },
  ]);
  assert.deepEqual(
    compiledInstructions(minted.program).filter((ins) => EXCLUDED_OPS.has(ins.op)),
    [],
    "the program carries no excluded opcode"
  );

  const everyThink = [1, 2, 3, 4, 5, 6];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per `once` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: everyThink, reads: "111111", gives: "100000" },
      { thinks: everyThink, reads: "010101", gives: "010101" },
    ]);

    // One entry per `emit when` call site, in authoring order: each firing
    // receives the signal's `0`.
    const zero = numberToken(0, variant.precision);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [[1, zero]],
        [
          [2, zero],
          [4, zero],
          [6, zero],
        ],
      ]
    );
  }
});
