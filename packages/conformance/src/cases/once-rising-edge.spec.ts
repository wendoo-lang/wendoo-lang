/**
 * Corpus case `once-rising-edge`. Five call sites of the core `once` shaper,
 * in four rules on one page (the third rule has two), over eight thinks:
 *
 * ```
 * WHEN [counter mod 4 > 1 once]        DO [emit 1]
 * WHEN [counter once]                  DO [emit 2]
 * WHEN [counter mod 4 > 1 once once]   DO [emit 3]
 * WHEN [counter mod 2]
 *   WHEN [counter once]                DO [emit 4]
 * ```
 *
 * Each `counter` call site counts 1, 2, 3, ... on the thinks it is read.
 * `once` gives true on a sample whose bit is true where its call site's sample
 * before read false, and its first sample after a reset counts the bit before
 * as false. The trace pins four things. The first rule's bit is true on thinks
 * 2, 3, 6 and 7, and `once` gives true on the rises, thinks 2 and 6. A bit
 * true on the first sample gives true at once, so the second rule fires on
 * think 1 alone. Two `once` in one chain are two call sites, each with its own
 * previous bit: the second reads the first's pulse, which rises on thinks 2
 * and 6, so the third rule fires on those; a shared bit would keep it quiet.
 * And a child rule's `once` samples only on the thinks its parent fires, the
 * odd ones, and compares each sample with the one before at its call site,
 * however many thinks lie between, so it fires on think 1 alone.
 *
 * The rules compile to opcodes outside `EXCLUDED_OPS`, and to no
 * `TYPE_CHECK`, so the case replays on every corpus VM.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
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

const CASE_ID = "once-rising-edge";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const once = coreOnceTile(environment);
  const mod = operatorTile(environment, CoreOpId.Modulo);
  const greater = operatorTile(environment, CoreOpId.GreaterThan);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.counter, mod, literal(4), greater, literal(1), once);
  appendDo(firstRule, tiles.emit, literal(1));

  const first = page.appendNewRule()!;
  appendWhen(first, tiles.counter, once);
  appendDo(first, tiles.emit, literal(2));

  const chained = page.appendNewRule()!;
  appendWhen(chained, tiles.counter, mod, literal(4), greater, literal(1), once, once);
  appendDo(chained, tiles.emit, literal(3));

  const parent = page.appendNewRule()!;
  appendWhen(parent, tiles.counter, mod, literal(2));
  const child = parent.appendNewRule();
  appendWhen(child, tiles.counter, once);
  appendDo(child, tiles.emit, literal(4));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
  ]);
  const instructions = compiledInstructions(minted.program);
  assert.deepEqual(
    instructions.filter((ins) => EXCLUDED_OPS.has(ins.op) || ins.op === Op.TYPE_CHECK),
    [],
    "the program carries no excluded opcode and no TYPE_CHECK"
  );

  const everyThink = [1, 2, 3, 4, 5, 6, 7, 8];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);

    // One entry per `once` call site, in authoring order.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: everyThink, reads: "01100110", gives: "01000100" },
      { thinks: everyThink, reads: "11111111", gives: "10000000" },
      { thinks: everyThink, reads: "01100110", gives: "01000100" },
      { thinks: everyThink, reads: "01000100", gives: "01000100" },
      { thinks: [1, 3, 5, 7], reads: "1111", gives: "1000" },
    ]);

    // One entry per `emit` call site, in authoring order: the thinks it fires
    // on and the value it emits on each.
    const fired = (value: number, thinks: number[]) => ({
      thinks,
      args: thinks.map(() => numberToken(value, variant.precision)),
    });
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) => ({
        thinks: calls.map((call) => call.think),
        args: calls.map((call) => call.args),
      })),
      [fired(1, [2, 6]), fired(2, [1]), fired(3, [2, 6]), fired(4, [1])]
    );
  }
});
