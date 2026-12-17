/**
 * Corpus case `when-result-shaper-chain`. What `emit when`, which returns the
 * WHEN result its rule reads, receives under rules whose WHEN side ends in a
 * `once`, over six thinks:
 *
 * ```
 * WHEN [echo 7]
 *   WHEN [counter mod 3 once]          DO [emit when]
 *     DO [emit when]
 *   DO [emit when]
 * WHEN [counter mod 2]                 DO [emit 1]
 * OTHERWISE [counter + 10 once]        DO [emit when]
 * OTHERWISE                            DO [emit 2]
 * WHEN [defer read 5 ticks 2 once]     DO [emit when]
 * ```
 *
 * A rule whose WHEN side ends in a trailing chain gates on the chain's last
 * bit, and when it fires, its WHEN result is the value of the signal before
 * the chain, or nil when the signal's bit was false, never the chain's bit;
 * it is set at the head of DO through core host function 109 as the rule's
 * own WHEN result. `once` never fires on a false bit, so no rule here shows
 * the nil. The trace pins what the rest means for a VM that implements the
 * setter: the first child rule delivers its signal's value, `counter mod 3`,
 * 1 on thinks 1 and 4 (the count is 4 there), and not `true`; its own child,
 * which has no WHEN side and captures no WHEN result, reads the same; and the
 * enclosing rule's own result, 7, reaches its second child on every think,
 * untouched by the setter running beneath it.
 *
 * Under an `otherwise` the trailing chain samples only on the thinks the rule
 * is armed: the second root rule does not fire on the even thinks, which arms
 * the third, so the third rule's counter and `once` sample on thinks 2, 4 and
 * 6 alone, and it fires on think 2 with 11, its counter's first count plus
 * 10. On thinks 4 and 6 its `once` gives false and the fourth rule fires.
 *
 * A signal read asynchronously parks the rule before the trailing chain:
 * `defer read` resolves two thinks after its dispatch, the rule resumes on
 * think 3, `once` takes its first sample there and fires, and DO receives 5,
 * the value the read resolved to. The rule respawns on think 4, parks again
 * and resumes on think 6, where `once` gives false.
 *
 * The rules compile to opcodes outside `EXCLUDED_OPS`, and to no
 * `TYPE_CHECK`, so the case replays on every corpus VM.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { RuleTriggerMode } from "@wendoo/core/brain";
import { CoreFuncId, CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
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
  compiledInstructions,
  EXCLUDED_OPS,
  mintCase,
  numberToken,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "when-result-shaper-chain";

/** Value the enclosing rule's WHEN side evaluates to on every think. */
const ENCLOSING_VALUE = 7;

/** Amount the `otherwise` rule adds to its count. */
const OFFSET = 10;

/** Value the asynchronous read resolves to. */
const DEFERRED_VALUE = 5;

/** Thinks the asynchronous read waits before it resolves. */
const DEFER_TICKS = 2;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const once = coreOnceTile(environment);
  const mod = operatorTile(environment, CoreOpId.Modulo);
  const plus = operatorTile(environment, CoreOpId.Add);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.echo, literal(ENCLOSING_VALUE));
  const shaped = firstRule.appendNewRule();
  appendWhen(shaped, tiles.counter, mod, literal(3), once);
  appendDo(shaped, tiles.emitWhen);
  appendDo(shaped.appendNewRule(), tiles.emitWhen);
  appendDo(firstRule.appendNewRule(), tiles.emitWhen);

  const head = page.appendNewRule()!;
  appendWhen(head, tiles.counter, mod, literal(2));
  appendDo(head, tiles.emit, literal(1));

  const armed = page.appendNewRule()!;
  armed.setTrigger(RuleTriggerMode.Otherwise);
  appendWhen(armed, tiles.counter, plus, literal(OFFSET), once);
  appendDo(armed, tiles.emitWhen);

  const last = page.appendNewRule()!;
  last.setTrigger(RuleTriggerMode.Otherwise);
  appendDo(last, tiles.emit, literal(2));

  const deferred = page.appendNewRule()!;
  appendWhen(deferred, tiles.deferRead, literal(DEFERRED_VALUE), tiles.ticks, literal(DEFER_TICKS), once);
  appendDo(deferred, tiles.emitWhen);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitWhen.actionId },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: ConformanceHostActions.DeferRead.actionId },
  ]);
  assert.deepEqual(
    compiledInstructions(minted.program).filter((ins) => EXCLUDED_OPS.has(ins.op) || ins.op === Op.TYPE_CHECK),
    [],
    "the program carries no excluded opcode and no TYPE_CHECK"
  );

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const atThinks = (pairs: [number, number][]) => pairs.map(([think, value]) => [think, n(value)]);

    // One entry per `once` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: [1, 2, 3, 4, 5, 6], reads: "110110", gives: "100100" },
      { thinks: [2, 4, 6], reads: "111", gives: "100" },
      { thinks: [3, 6], reads: "11", gives: "10" },
    ]);

    // One entry per `emit when` call site, in authoring order: the thinks it
    // runs on and the WHEN result it receives on each.
    const enclosing: [number, number][] = [1, 2, 3, 4, 5, 6].map((think) => [think, ENCLOSING_VALUE]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.EmitWhen.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        atThinks([
          [1, 1],
          [4, 1],
        ]),
        atThinks([
          [1, 1],
          [4, 1],
        ]),
        atThinks(enclosing),
        atThinks([[2, 1 + OFFSET]]),
        atThinks([[3, DEFERRED_VALUE]]),
      ]
    );

    // The rules that emit a number fire on the thinks their gate admits.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.args])
      ),
      [
        atThinks([
          [1, 1],
          [3, 1],
          [5, 1],
        ]),
        atThinks([
          [4, 2],
          [6, 2],
        ]),
      ]
    );

    // The asynchronous read is dispatched on the thinks its rule spawns fresh.
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.DeferRead.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        [
          [1, "async"],
          [4, "async"],
        ],
      ]
    );
  }
});
