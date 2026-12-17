/**
 * Corpus case `placed-any-falsy-values-pass`. Actuator calls whose repeated
 * value slot takes one placed value of static type `Any`, read off sensors
 * returning falsy values:
 *
 * ```
 * DO [emit all [any zero]]
 * DO [emit all [any not a number]]
 * DO [emit all [any false]]
 * DO [emit all [any empty text]]
 * ```
 *
 * A falsy value whose static type is `Any` is a value when `TYPE_CHECK` finds
 * it a boolean, number, string, list, map, or buffer, so every call
 * dispatches. The program carries `TYPE_CHECK` and no opcode of
 * `EXCLUDED_OPS`; the corpus VM with the smallest opcode set does not
 * implement `TYPE_CHECK`, so the case does not replay there. The trace pins
 * each dispatch carrying its value as the gathered list's one element.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IBrainDef, WendooEnvironment } from "@wendoo/core/app";
import { NativeType, Op } from "@wendoo/core/runtime";
import { appendDo, conformanceTiles, newBrain } from "../authoring";
import {
  assertCaseIsStable,
  assertCompiledOps,
  compiledInstructions,
  EXCLUDED_OPS,
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "placed-any-falsy-values-pass";

function build(environment: WendooEnvironment): IBrainDef {
  const tiles = conformanceTiles(environment);
  const { brainDef, page, firstRule } = newBrain(environment, `${CASE_ID} brain`);

  appendDo(firstRule, tiles.emitAll, tiles.anyZero);
  appendDo(page.appendNewRule()!, tiles.emitAll, tiles.anyNotANumber);
  appendDo(page.appendNewRule()!, tiles.emitAll, tiles.anyFalse);
  appendDo(page.appendNewRule()!, tiles.emitAll, tiles.anyEmptyText);

  return brainDef;
}

test(`${CASE_ID}: the committed corpus artifacts are byte-stable and its traces deterministic`, () => {
  const minted = mintCase({ id: CASE_ID, build });
  assertCaseIsStable(minted);

  assertCompiledOps(minted.program, [
    { op: Op.TYPE_CHECK, a: NativeType.Boolean },
    { op: Op.TYPE_CHECK, a: NativeType.Number },
    { op: Op.TYPE_CHECK, a: NativeType.String },
    { op: Op.TYPE_CHECK, a: NativeType.List },
    { op: Op.TYPE_CHECK, a: NativeType.Map },
    { op: Op.TYPE_CHECK, a: NativeType.Buffer },
  ]);
  assert.deepEqual(
    compiledInstructions(minted.program).filter((ins) => EXCLUDED_OPS.has(ins.op)),
    [],
    "the program carries no excluded opcode"
  );

  const emitAllEvent = `action ${ConformanceHostActions.EmitAll.actionId.toString(16)}`;
  const zeroEvent = `action ${ConformanceHostActions.AnyZero.actionId.toString(16)}`;
  const notANumberEvent = `action ${ConformanceHostActions.AnyNotANumber.actionId.toString(16)}`;
  const falseEvent = `action ${ConformanceHostActions.AnyFalse.actionId.toString(16)}`;
  const emptyTextEvent = `action ${ConformanceHostActions.AnyEmptyText.actionId.toString(16)}`;
  // Every call dispatches on every think.
  const think = [
    zeroEvent,
    emitAllEvent,
    notANumberEvent,
    emitAllEvent,
    falseEvent,
    emitAllEvent,
    emptyTextEvent,
    emitAllEvent,
  ];

  for (const variant of minted.variants) {
    assert.equal(traceLines(variant.trace, "fault ").length, 0);
    assert.deepEqual(traceEventsByTick(variant.trace).map(eventKinds), [think, think]);

    const values = [
      numberToken(0, variant.precision),
      numberToken(Number.NaN, variant.precision),
      "bool 0",
      'string ""',
    ];
    const emits = traceLines(variant.trace, `${emitAllEvent} `);
    assert.deepEqual(
      emits.map((line) => line.slice(line.indexOf(" args "))),
      [...values, ...values].map((value) => ` args 1 list 1 ${value} result void`)
    );
  }
});
