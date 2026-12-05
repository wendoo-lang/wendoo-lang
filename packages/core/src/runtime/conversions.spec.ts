import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  CoreFuncId,
  type ExecutionContext,
  FALSE_VALUE,
  mkNumberValue,
  mkStringValue,
  NIL_VALUE,
  TRUE_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

const services = __test__createBrainServices();

const ctx: ExecutionContext = {
  services: __test__createPlatformServices(),
  getVariableBySlot: () => NIL_VALUE,
  setVariableBySlot: () => {},
  getSystemVarBySlot: () => NIL_VALUE,
  setSystemVarBySlot: () => {},
  time: 0,
  dt: 0,
  currentTick: 0,
};

/** Calls the core conversion host function `fnId` on `value`. */
function convert(fnId: number, value: Value): Value {
  const entry = services.runtime.functions.getSyncById(fnId);
  assert.ok(entry, `no sync host function registered for id ${fnId}`);
  return entry.fn.exec(ctx, List.from([value]));
}

describe("a core conversion to boolean has the truthiness of its operand", () => {
  test("number to boolean is false for zero of either sign and for not-a-number", () => {
    assert.deepEqual(convert(CoreFuncId.ConvNumberToBoolean, mkNumberValue(0)), FALSE_VALUE);
    assert.deepEqual(convert(CoreFuncId.ConvNumberToBoolean, mkNumberValue(-0)), FALSE_VALUE);
    assert.deepEqual(convert(CoreFuncId.ConvNumberToBoolean, mkNumberValue(Number.NaN)), FALSE_VALUE);
  });

  test("number to boolean is true for every other number", () => {
    assert.deepEqual(convert(CoreFuncId.ConvNumberToBoolean, mkNumberValue(5)), TRUE_VALUE);
    assert.deepEqual(convert(CoreFuncId.ConvNumberToBoolean, mkNumberValue(-0.5)), TRUE_VALUE);
  });

  test("string to boolean is false for the empty string only", () => {
    assert.deepEqual(convert(CoreFuncId.ConvStringToBoolean, mkStringValue("")), FALSE_VALUE);
  });

  test("string to boolean is true for a string of spaces and for any other string", () => {
    assert.deepEqual(convert(CoreFuncId.ConvStringToBoolean, mkStringValue("   ")), TRUE_VALUE);
    assert.deepEqual(convert(CoreFuncId.ConvStringToBoolean, mkStringValue("x")), TRUE_VALUE);
  });
});
