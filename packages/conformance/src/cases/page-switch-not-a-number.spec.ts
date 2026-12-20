/**
 * Corpus case `page-switch-not-a-number`. A one-page brain that asks every
 * think for the page a not-a-number reading names:
 *
 * ```
 * WHEN [on page entered] DO [emit 1]
 * DO [emit 2]
 * DO [switch page [not a number]]
 * ```
 *
 * The profile's `not a number` sensor returns a number that is not a number,
 * which a placed value passes on to the call as it is. Such a page number is
 * not a whole number and names no page, so the request is a no-op, as one
 * outside the brain's pages is. The trace pins it: the ungated rule emits on
 * every think, and `on page entered` is true only on the first, so the page is
 * never deactivated and reactivated behind the request.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { Op } from "@wendoo/core/runtime";
import { appendDo, appendWhen, conformanceTiles, corePageTiles, newBrain, numberLiteral } from "../authoring";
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

const CASE_ID = "page-switch-not-a-number";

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
  appendDo(page.appendNewRule()!, pageTiles.switchPage, tiles.notANumber);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assert.equal(minted.program.pages.size(), 1);
  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.SwitchPage.actionId },
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.OnPageEntered.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.NotANumber.actionId },
  ]);

  const entered = `action ${CoreHostActions.OnPageEntered.actionId.toString(16)}`;
  const emit = `action ${ConformanceHostActions.Emit.actionId.toString(16)}`;
  const notANumber = `action ${ConformanceHostActions.NotANumber.actionId.toString(16)}`;
  const switchPage = `action ${CoreHostActions.SwitchPage.actionId.toString(16)}`;
  // Every think reads the entry gate, runs the ungated emit, reads the sensor
  // and dispatches the switch with its reading; only the first think passes the gate.
  const perThink = [
    [entered, emit, emit, notANumber, switchPage],
    [entered, emit, notANumber, switchPage],
    [entered, emit, notANumber, switchPage],
  ];
  for (const variant of minted.variants) {
    const token = (value: number) => numberToken(value, variant.precision);
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const ticks = traceEventsByTick(variant.trace);
    assert.equal(ticks.length, minted.entry.schedule.length);
    assert.deepEqual(ticks.map(eventKinds), perThink);

    // The switch is dispatched with the not-a-number reading on every think.
    assert.deepEqual(
      traceLines(variant.trace, `${switchPage} `).map((line) => line.slice(line.indexOf(" args ") + 1)),
      perThink.map(() => `args 2 ${token(Number.NaN)} nil result void`)
    );

    // The gate is true once, so nothing reactivated the page after the request.
    assert.deepEqual(resultsOf(variant.trace, CoreHostActions.OnPageEntered.actionId), ["bool 1", "bool 0", "bool 0"]);

    // The ungated rule emits 2 on every think: one page, held.
    assert.deepEqual(emittedValues(variant.trace), [token(1), token(2), token(2), token(2)]);
  }
});
