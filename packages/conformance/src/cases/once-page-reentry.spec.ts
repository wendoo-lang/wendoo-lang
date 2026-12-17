/**
 * Corpus case `once-page-reentry`. A two-page brain whose first page fires a
 * `once` on its signal's first sample, restarts itself, and switches away and
 * back, over nine thinks:
 *
 * ```
 * page 1: WHEN [counter once]   DO [emit 1]
 *         WHEN [counter == 2]   DO [restart page]
 *         WHEN [counter == 4]   DO [switch page 2]
 * page 2: WHEN [counter == 2]   DO [switch page 1]
 * ```
 *
 * The `once` call site's previous bit resets when its page becomes active from
 * another page, and at startup; a page restart resets nothing. Its signal, a
 * count, is true on every sample, so it never falls. The trace pins the
 * consequences: `once` fires on think 1, the first sample after startup; page
 * 1 restarts itself on think 2 and `once` stays quiet on think 3, since the
 * restart keeps its previous bit true; page 1 switches to page 2 on think 5,
 * page 2 switches back on its second think, think 7, and `once` fires again on
 * think 8, the first sample of the second visit.
 *
 * The restart cancels page 1's fibers when the second rule requests it, so
 * the third rule, which has not run on think 2 by then, reads its counter on
 * thinks 1 and 3 to 5 and reaches 4 on think 5.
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
  appendPage,
  appendWhen,
  conformanceTiles,
  coreOnceTile,
  corePageTiles,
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
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "once-page-reentry";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const once = coreOnceTile(environment);
  const equal = operatorTile(environment, CoreOpId.EqualTo);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.counter, once);
  appendDo(firstRule, tiles.emit, literal(1));

  const restart = page.appendNewRule()!;
  appendWhen(restart, tiles.counter, equal, literal(2));
  appendDo(restart, pageTiles.restartPage);

  const leave = page.appendNewRule()!;
  appendWhen(leave, tiles.counter, equal, literal(4));
  appendDo(leave, pageTiles.switchPage, literal(2));

  const second = appendPage(brainDef);
  appendWhen(second.firstRule, tiles.counter, equal, literal(2));
  appendDo(second.firstRule, pageTiles.switchPage, literal(1));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Once.actionId },
    { op: Op.HOST_CALL, a: CoreFuncId.ContextSetWhenResult },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.RestartPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
  ]);
  assert.deepEqual(
    compiledInstructions(minted.program).filter((ins) => EXCLUDED_OPS.has(ins.op) || ins.op === Op.TYPE_CHECK),
    [],
    "the program carries no excluded opcode and no TYPE_CHECK"
  );

  const counter = `action ${ConformanceHostActions.Counter.actionId.toString(16)}`;
  const once = `action ${CoreHostActions.Once.actionId.toString(16)}`;
  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const restart = `action ${CoreHostActions.RestartPage.actionId.toString(16)}`;
  const switchPage = `action ${CoreHostActions.SwitchPage.actionId.toString(16)}`;
  const pageOne = [counter, once, counter, counter];
  const perThink = [
    [counter, once, emit, counter, counter],
    [counter, once, counter, restart],
    pageOne,
    pageOne,
    [...pageOne, switchPage],
    [counter],
    [counter, switchPage],
    [counter, once, emit, counter, counter],
    [counter, once, counter, restart],
  ];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), perThink);

    // `once` reads a true bit on every sample and gives true on the first of
    // each visit of page 1, never after the restart.
    assert.deepEqual(bitShaperSamples(variant.trace, CoreHostActions.Once.actionId), [
      { thinks: [1, 2, 3, 4, 5, 8, 9], reads: "1111111", gives: "1000010" },
    ]);
    const n = (value: number) => numberToken(value, variant.precision);
    const atThinks = (pairs: [number, number][]) => pairs.map(([think, value]) => [think, n(value)]);
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Emit.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.args])
      ),
      [
        atThinks([
          [1, 1],
          [8, 1],
        ]),
      ]
    );

    // Each counter call site, in authoring order, counts on across the restart
    // and starts again from 1 on each visit of its page.
    const pageOneVisits: [number, number][] = [
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 4],
      [5, 5],
      [8, 1],
      [9, 2],
    ];
    assert.deepEqual(
      [...actionCallsBySite(variant.trace, ConformanceHostActions.Counter.actionId).values()].map((calls) =>
        calls.map((call) => [call.think, call.result])
      ),
      [
        atThinks(pageOneVisits),
        atThinks(pageOneVisits),
        atThinks([
          [1, 1],
          [3, 2],
          [4, 3],
          [5, 4],
          [8, 1],
        ]),
        atThinks([
          [6, 1],
          [7, 2],
        ]),
      ]
    );
  }
});
