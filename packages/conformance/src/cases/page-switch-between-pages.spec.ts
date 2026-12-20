/**
 * Corpus case `page-switch-between-pages`. A two-page brain whose first page
 * asks every think for page 1.5, a number between its two pages:
 *
 * ```
 * page 1: WHEN [on page entered] DO [emit 1]      page 2: DO [emit 3]
 *         DO [emit 2]
 *         DO [switch page 1.5]
 * ```
 *
 * A page number that is not a whole number names no page, so the request is a
 * no-op, as one outside the brain's pages is: the first page keeps running and
 * the second never activates. The trace pins it: the ungated rule emits 2 on
 * every think, `on page entered` is true only on the first, and nothing emits 3.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendPage,
  appendWhen,
  conformanceTiles,
  corePageTiles,
  newBrain,
  numberLiteral,
} from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "page-switch-between-pages";

/** The 1-based page number the case requests, between the brain's two pages. */
const BETWEEN_PAGES = 1.5;

/** The single argument value token of each `emit` line, in emission order. */
function emittedValues(trace: string): string[] {
  return traceLines(trace, `action ${ConformanceHostActions.Emit.actionId.toString(16)} `).map((line) =>
    line.split(" ").slice(6, 8).join(" ")
  );
}

/** The single returned value token of each line whose action id is `actionId`, in emission order. */
function resultsOf(trace: string, actionId: number): string[] {
  return traceLines(trace, `action ${actionId.toString(16)} `).map((line) => {
    const tokens = line.split(" ");
    return tokens.slice(tokens.indexOf("result") + 1).join(" ");
  });
}

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, pageTiles.onPageEntered);
  appendDo(firstRule, tiles.emit, literal(1));
  appendDo(page.appendNewRule()!, tiles.emit, literal(2));
  appendDo(page.appendNewRule()!, pageTiles.switchPage, literal(BETWEEN_PAGES));

  const second = appendPage(brainDef);
  appendDo(second.firstRule, tiles.emit, literal(3));

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assert.equal(minted.program.pages.size(), 2, "the requested page number lies between the brain's two pages");
  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.OnPageEntered.actionId },
  ]);

  const entered = `action ${CoreHostActions.OnPageEntered.actionId.toString(16)}`;
  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const switchPage = `action ${CoreHostActions.SwitchPage.actionId.toString(16)}`;
  // Every think runs the first page: it reads the entry gate, runs the ungated
  // emit, and dispatches the switch; only the first think passes the gate.
  const perThink = [
    [entered, emit, emit, switchPage],
    [entered, emit, switchPage],
    [entered, emit, switchPage],
  ];
  for (const variant of minted.variants) {
    const token = (value: number) => numberToken(value, variant.precision);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const ticks = traceEventsByTick(variant.trace);
    assert.equal(ticks.length, minted.entry.schedule.length);
    assert.deepEqual(ticks.map(eventKinds), perThink);

    // The switch carries the number between the pages on every think.
    assert.deepEqual(
      traceLines(variant.trace, `${switchPage} `).map((line) => line.slice(line.indexOf(" args ") + 1)),
      perThink.map(() => `args 2 ${token(BETWEEN_PAGES)} nil result void`)
    );

    // The gate is true once, so nothing reactivated the page after the request.
    assert.deepEqual(resultsOf(variant.trace, CoreHostActions.OnPageEntered.actionId), ["bool 1", "bool 0", "bool 0"]);

    // The first page emits 1 once and 2 on every think; the second page never runs.
    assert.deepEqual(emittedValues(variant.trace), [token(1), token(2), token(2), token(2)]);
  }
});
