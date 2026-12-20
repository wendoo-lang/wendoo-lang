/**
 * Corpus case `page-hook-clock`. Two pages that switch to each other every
 * third think, each reading `hook clock` on every think:
 *
 * ```
 * page 1: WHEN [hook clock]
 *         WHEN [signal period 3] DO [switch page 2]
 * page 2: WHEN [hook clock]
 *         WHEN [signal period 3] DO [switch page 1]
 * ```
 *
 * `hook clock` returns the `time`, `dt` and `currentTick` its call site's
 * activation hook last read, followed by those its deactivation hook last read
 * once that hook has run. A think stamps its clock before it carries out a
 * pending page change, so the hooks of the change read the clock of that
 * think: the clock its `tick` line records, the one the rules of the think
 * read. Page 1's activation hook at startup, before the first think, reads a
 * `time` and a `dt` of 0.
 *
 * The switch requested on think 3 is carried out on think 4 (time 64, tick 4):
 * page 1's deactivation hook and page 2's activation hook read that clock. The
 * switch back requested on think 6 is carried out on think 7 (time 112, tick
 * 7), and page 1's call site then holds that think's activation reading and
 * the think-4 deactivation reading.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import type { NumberPrecision } from "@wendoo/core/runtime";
import {
  appendDo,
  appendPage,
  appendWhen,
  conformanceTiles,
  corePageTiles,
  newBrain,
  numberLiteral,
} from "../authoring";
import { actionCallsBySite, assertCaseIsStable, mintCase, numberToken } from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "page-hook-clock";

/** Thinks between two deliveries of the sensor gating each switch. */
const SWITCH_PERIOD = 3;

/** Milliseconds every think of the manifest schedule advances. */
const STEP_MS = 16;

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const pageTiles = corePageTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);

  appendWhen(firstRule, tiles.hookClock);
  const leaveFirst = page.appendNewRule()!;
  appendWhen(leaveFirst, tiles.signal, tiles.period, literal(SWITCH_PERIOD));
  appendDo(leaveFirst, pageTiles.switchPage, literal(2));

  const second = appendPage(brainDef);
  appendWhen(second.firstRule, tiles.hookClock);
  const leaveSecond = second.page.appendNewRule()!;
  appendWhen(leaveSecond, tiles.signal, tiles.period, literal(SWITCH_PERIOD));
  appendDo(leaveSecond, pageTiles.switchPage, literal(1));

  return brainDef;
}

/** The trace's value token for a list of the clock readings `readings`, each `[time, dt, tick]`. */
function readingsToken(readings: readonly (readonly number[])[], precision: NumberPrecision): string {
  const numbers = readings.flat();
  return ["list", numbers.length.toString(16), ...numbers.map((n) => numberToken(n, precision))].join(" ");
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  const atStartup = [0, 0, 0];
  const atThink4 = [4 * STEP_MS, STEP_MS, 4];
  const atThink7 = [7 * STEP_MS, STEP_MS, 7];
  for (const variant of minted.variants) {
    const sites = [...actionCallsBySite(variant.trace, ConformanceHostActions.HookClock.actionId).values()];
    assert.equal(sites.length, 2, "one call site per page");
    const [first = [], second = []] = sites;
    const token = (...readings: (readonly number[])[]) => readingsToken(readings, variant.precision);

    assert.deepEqual(
      first.map(({ think, result }) => ({ think, result })),
      [
        { think: 1, result: token(atStartup) },
        { think: 2, result: token(atStartup) },
        { think: 3, result: token(atStartup) },
        { think: 7, result: token(atThink7, atThink4) },
      ]
    );
    assert.deepEqual(
      second.map(({ think, result }) => ({ think, result })),
      [
        { think: 4, result: token(atThink4) },
        { think: 5, result: token(atThink4) },
        { think: 6, result: token(atThink4) },
      ]
    );
  }
});
