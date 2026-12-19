/**
 * Corpus case `changed-exact-kinds`. Four `changed` call sites without `by`,
 * one over each kind of value the profile can produce, over six thinks:
 *
 * ```
 * DO [n = n + 1]
 * WHEN [n == 3]   DO [s = "go"]
 * WHEN [n == 5]   DO [s = "Go"]
 * WHEN [n == 3]   DO [m = seek]
 * DO [emit flag ( n - n % 2 ) changed]
 * DO [emit flag ( n % 3 == 0 ) changed]
 * DO [emit flag s changed]
 * DO [emit flag m changed]
 * ```
 *
 * `n` climbs by one on every think; `s` is a string variable, starting at
 * the empty string; `m` a `Mode` variable, holding nothing until think 3. The
 * first sample of each call site gives false; each later one gives true when
 * its input is not the same as the sample before. The trace pins:
 *
 * - The number site reads 0, 2, 2, 4, 4, 6 and gives 010101: equal numbers
 *   read false.
 * - The Boolean site reads false, false, true, false, false, true and gives
 *   001101: a fall reads true as a rise does.
 * - The string site reads "", "", "go", "go", "Go", "Go" and gives 001010:
 *   strings compare exactly, case included.
 * - The enum site is not called while `m` holds nothing; its first call, on
 *   think 3, gives false, and `seek` after `seek` reads false.
 *
 * The profile cannot produce a second member of `Mode`, nor a second enum
 * type: it registers one enum type and one literal of it, and no sensor or
 * operator gives an enum value. So the trace shows no change between enum
 * values; the runtime spec of `changed` holds those.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, IBrainTileDef, WendooEnvironment } from "@wendoo/core/app";
import { CoreHostActions } from "@wendoo/core/app";
import { CoreOpId, Op } from "@wendoo/core/runtime";
import {
  appendDo,
  appendWhen,
  conformanceTiles,
  coreChangedTiles,
  grouped,
  modeVariable,
  newBrain,
  numberLiteral,
  numberVariable,
  operatorTile,
  stringLiteral,
  stringVariable,
} from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  bitOf,
  mintCase,
  numberToken,
  shaperSamples,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "changed-exact-kinds";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { changed } = coreChangedTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);
  const literal = (value: number) => numberLiteral(environment, brainDef, value);
  const op = (opId: string) => operatorTile(environment, opId);
  const n = numberVariable(brainDef, "n");
  const s = stringVariable(brainDef, "s");
  const m = modeVariable(brainDef, "m");

  appendDo(firstRule, n, op(CoreOpId.Assign), n, op(CoreOpId.Add), literal(1));
  const write = (at: number, ...assignment: IBrainTileDef[]) => {
    const rule = page.appendNewRule()!;
    appendWhen(rule, n, op(CoreOpId.EqualTo), literal(at));
    appendDo(rule, ...assignment);
  };
  write(3, s, op(CoreOpId.Assign), stringLiteral(environment, brainDef, "go"));
  write(5, s, op(CoreOpId.Assign), stringLiteral(environment, brainDef, "Go"));
  write(3, m, op(CoreOpId.Assign), tiles.modeSeek);

  const flag = (...operand: IBrainTileDef[]) => appendDo(page.appendNewRule()!, tiles.emitFlag, ...operand, changed);
  flag(...grouped(environment, n, op(CoreOpId.Subtract), n, op(CoreOpId.Modulo), literal(2)));
  flag(...grouped(environment, n, op(CoreOpId.Modulo), literal(3), op(CoreOpId.EqualTo), literal(0)));
  flag(s);
  flag(m);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.HOST_ACTION_CALL, a: CoreHostActions.Changed.actionId },
    { op: Op.HOST_ACTION_CALL, a: ConformanceHostActions.EmitFlag.actionId },
  ]);

  const everyThink = [1, 2, 3, 4, 5, 6];
  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    const n = (value: number) => numberToken(value, variant.precision);
    const samples = shaperSamples(variant.trace, CoreHostActions.Changed.actionId);

    assert.deepEqual(
      samples.map((site) => site.thinks),
      [everyThink, everyThink, everyThink, [3, 4, 5, 6]]
    );
    assert.deepEqual(
      samples[0].args,
      [0, 2, 2, 4, 4, 6].map((input) => `${n(input)} nil`)
    );
    assert.deepEqual(samples[1].args, [
      "bool 0 nil",
      "bool 0 nil",
      "bool 1 nil",
      "bool 0 nil",
      "bool 0 nil",
      "bool 1 nil",
    ]);
    assert.deepEqual(
      samples.map((site) => site.results.map(bitOf).join("")),
      ["010101", "001101", "001010", "0000"]
    );
  }
});
