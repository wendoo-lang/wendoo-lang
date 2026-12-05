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
 * dispatches. Besides `TYPE_CHECK`, the program carries no opcode in
 * `EXCLUDED_OPS`. The trace pins each dispatch carrying its value as the
 * gathered list's one element.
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
  eventKinds,
  mintCase,
  numberToken,
  traceEventsByTick,
  traceLines,
} from "../mint";
import { ConformanceHostActions } from "../profile";

const CASE_ID = "placed-any-falsy-values-pass";

/** Opcodes the program must not carry, so a VM that implements `TYPE_CHECK` and none of these replays it. */
const EXCLUDED_OPS = new Set<number>([
  Op.SWAP,
  Op.LOAD_SYSTEM_VAR,
  Op.STORE_SYSTEM_VAR,
  Op.CALL,
  Op.ACTION_CALL,
  Op.ACTION_CALL_ASYNC,
  Op.LIST_GET,
  Op.LIST_SET,
  Op.LIST_LEN,
  Op.LIST_POP,
  Op.LIST_SHIFT,
  Op.LIST_REMOVE,
  Op.LIST_INSERT,
  Op.LIST_SWAP,
  Op.MAP_NEW,
  Op.MAP_SET,
  Op.MAP_GET,
  Op.MAP_HAS,
  Op.MAP_DELETE,
  Op.STRUCT_NEW,
  Op.STRUCT_COPY_EXCEPT,
  Op.GET_FIELD,
  Op.SET_FIELD,
  Op.LOAD_LOCAL,
  Op.STORE_LOCAL,
  Op.LOAD_CALLSITE_VAR,
  Op.STORE_CALLSITE_VAR,
  Op.INSTANCE_OF,
  Op.CALL_INDIRECT,
  Op.CALL_INDIRECT_ARGS,
  Op.MAKE_CLOSURE,
  Op.LOAD_CAPTURE,
]);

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
