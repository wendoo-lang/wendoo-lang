/**
 * The core enum host functions on every kind of operand. `OpEqualToEnum` and
 * `OpNotEqualToEnum` compare two members by symbol identity; where either
 * operand is a number or a text, they compare by value, a number at the profile
 * precision and a member by its declared value as `ConvEnumToValue` gives it.
 * `ConvEnumToString`, `ConvEnumToNumber` and `ConvEnumToValue` take a number or a
 * text as the value itself.
 *
 * A comparison that has no answer is false under both operators: an operand of
 * any other kind, a member whose symbol value does not resolve beside a number
 * or a text, and a not-a-number operand, which core's number `==` and `!=` treat
 * the same way.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  CoreFuncId,
  createF32ProfileNumerics,
  createProgramServices,
  type ExecutionContext,
  type IProgramServices,
  mkNumberValue,
  mkStringValue,
  NativeType,
  NIL_VALUE,
  type ProfileNumerics,
  type ProgramTypeEntry,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

const services = __test__createBrainServices();
const types = services.runtime.types;

/** Number-valued: `Two` and `AlsoTwo` have one value, and `Tenth` is not exact at f32. */
const SPEED = types.addEnumType("EnumOperandsSpeed", {
  atomId: 20001,
  symbols: List.from([
    { key: "Zero", label: "Zero", value: 0 },
    { key: "Two", label: "Two", value: 2 },
    { key: "AlsoTwo", label: "AlsoTwo", value: 2 },
    { key: "Tenth", label: "Tenth", value: 0.1 },
  ]),
  defaultKey: "Zero",
});

/** String-valued: `Digit` has a text that reads as a number. */
const LABEL = types.addEnumType("EnumOperandsLabel", {
  atomId: 20002,
  symbols: List.from([
    { key: "Empty", label: "Empty", value: "" },
    { key: "Ready", label: "Ready", value: "ready" },
    { key: "Digit", label: "Digit", value: "2" },
  ]),
  defaultKey: "Empty",
});

/** A number-valued enum only the program's type table holds. */
const PROGRAM_MODE = "enum:</m.ts::Mode>";

const program = createProgramServices(
  {
    version: 1,
    functions: List.empty(),
    constantPools: { numbers: List.empty(), strings: List.empty(), values: List.empty() },
    variableNames: List.empty(),
    types: List.from<ProgramTypeEntry>([
      { tag: "enum", typeId: PROGRAM_MODE, name: "/m.ts::Mode", symbols: List.from([{ key: "Go", value: 7 }]) },
    ]),
  },
  List.empty()
);

function mkCtx(overrides: { numerics?: ProfileNumerics; program?: IProgramServices } = {}): ExecutionContext {
  return {
    services: __test__createPlatformServices({
      runtime: { types },
      ...(overrides.numerics ? { app: { numerics: overrides.numerics } } : {}),
      ...(overrides.program ? { program: overrides.program } : {}),
    }),
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
  };
}

const f64 = mkCtx();
const f32 = mkCtx({ numerics: createF32ProfileNumerics() });

function call(ctx: ExecutionContext, fnId: number, ...args: Value[]): Value {
  const entry = services.runtime.functions.getSyncById(fnId);
  assert.ok(entry, `no sync host function registered for id ${fnId}`);
  return entry.fn.exec(ctx, List.from(args));
}

/** Asserts that the host function itself throws on `operand`: only its call is inside the check. */
function assertFaults(fnId: number, operand: Value): void {
  const entry = services.runtime.functions.getSyncById(fnId);
  assert.ok(entry, `no sync host function registered for id ${fnId}`);
  const args = List.from([operand]);
  assert.throws(() => entry.fn.exec(f64, args));
}

function member(typeId: string, key: string): Value {
  return { t: NativeType.Enum, typeId, v: key };
}

const num = mkNumberValue;
const text = mkStringValue;
const NAN = num(Number.NaN);
const LIST: Value = { t: NativeType.List, typeId: "list:<number>", v: List.from<Value>([num(2)]) };

/** The answers of `==` and `!=`; "neither" is false under both. */
type Answer = "equal" | "unequal" | "neither";

/** Asserts what `==` and `!=` give for the two operands, in both orders. */
function assertCompares(a: Value, b: Value, answer: Answer, ctx: ExecutionContext = f64): void {
  for (const [left, right] of [
    [a, b],
    [b, a],
  ] as const) {
    assert.deepEqual(
      {
        eq: call(ctx, CoreFuncId.OpEqualToEnum, left, right),
        ne: call(ctx, CoreFuncId.OpNotEqualToEnum, left, right),
      },
      {
        eq: { t: NativeType.Boolean, v: answer === "equal" },
        ne: { t: NativeType.Boolean, v: answer === "unequal" },
      }
    );
  }
}

describe("enum == and !=", () => {
  test("two members of one enum compare by symbol, not by value", () => {
    assertCompares(member(SPEED, "Two"), member(SPEED, "Two"), "equal");
    assertCompares(member(SPEED, "Two"), member(SPEED, "Zero"), "unequal");
    assertCompares(member(SPEED, "Two"), member(SPEED, "AlsoTwo"), "unequal");
    assertCompares(member(LABEL, "Ready"), member(LABEL, "Ready"), "equal");
    assertCompares(member(LABEL, "Ready"), member(LABEL, "Empty"), "unequal");
  });

  test("members of two enums are neither equal nor unequal", () => {
    assertCompares(member(SPEED, "Two"), member(LABEL, "Digit"), "neither");
    assertCompares(member(SPEED, "Two"), member(PROGRAM_MODE, "Go"), "neither", mkCtx({ program }));
  });

  test("a member and a number or a text compare by the member's declared value", () => {
    assertCompares(member(SPEED, "Two"), num(2), "equal");
    assertCompares(member(SPEED, "AlsoTwo"), num(2), "equal");
    assertCompares(member(SPEED, "Zero"), num(0), "equal");
    assertCompares(member(SPEED, "Two"), num(3), "unequal");
    assertCompares(member(LABEL, "Ready"), text("ready"), "equal");
    assertCompares(member(LABEL, "Empty"), text(""), "equal");
    assertCompares(member(LABEL, "Ready"), text("Ready"), "unequal");
  });

  test("a member of an enum of the program's type table compares by its declared value", () => {
    const ctx = mkCtx({ program });
    assertCompares(member(PROGRAM_MODE, "Go"), num(7), "equal", ctx);
    assertCompares(member(PROGRAM_MODE, "Go"), num(8), "unequal", ctx);
  });

  test("a member's number and a number operand are compared at the precision of the executing profile", () => {
    assertCompares(member(SPEED, "Tenth"), num(0.1), "equal");
    assertCompares(member(SPEED, "Tenth"), num(0.1), "equal", f32);
    assertCompares(num(Math.fround(0.1)), num(0.1), "unequal");
    assertCompares(num(Math.fround(0.1)), num(0.1), "equal", f32);
    assertCompares(member(SPEED, "Tenth"), num(Math.fround(0.1)), "unequal");
    assertCompares(member(SPEED, "Tenth"), num(Math.fround(0.1)), "equal", f32);
  });

  test("two operands that are no member compare by kind and value", () => {
    assertCompares(num(2), num(2), "equal");
    assertCompares(num(2), num(3), "unequal");
    assertCompares(text("ready"), text("ready"), "equal");
    assertCompares(text("ready"), text("Ready"), "unequal");
  });

  test("a number and a text are never equal", () => {
    assertCompares(num(2), text("2"), "unequal");
    assertCompares(member(SPEED, "Two"), text("2"), "unequal");
    assertCompares(member(LABEL, "Digit"), num(2), "unequal");
  });

  test("a not-a-number operand is neither equal nor unequal, as in a number comparison", () => {
    for (const other of [NAN, num(2), text("ready"), member(SPEED, "Two"), member(LABEL, "Ready")]) {
      assertCompares(NAN, other, "neither");
    }
    for (const fnId of [CoreFuncId.OpEqualToNumber, CoreFuncId.OpNotEqualToNumber]) {
      assert.deepEqual(call(f64, fnId, NAN, num(2)), { t: NativeType.Boolean, v: false });
    }
  });

  test("an operand that is nothing or of another kind is neither equal nor unequal", () => {
    for (const bad of [NIL_VALUE, VOID_VALUE, TRUE_VALUE, LIST]) {
      for (const other of [bad, num(2), text("ready"), member(SPEED, "Two"), member(LABEL, "Ready")]) {
        assertCompares(bad, other, "neither");
      }
    }
  });

  test("a member whose symbol value does not resolve is neither beside a number or a text", () => {
    for (const typeId of [SPEED, LABEL]) {
      assertCompares(member(typeId, "Missing"), num(2), "neither");
      assertCompares(member(typeId, "Missing"), text("Missing"), "neither");
    }
  });
});

describe("the enum conversions", () => {
  test("a number is converted as a member of that value is", () => {
    for (const ctx of [f64, f32]) {
      for (const [key, value] of [
        ["Zero", 0],
        ["Two", 2],
        ["Tenth", 0.1],
      ] as const) {
        for (const fnId of [CoreFuncId.ConvEnumToString, CoreFuncId.ConvEnumToNumber, CoreFuncId.ConvEnumToValue]) {
          assert.deepEqual(call(ctx, fnId, num(value)), call(ctx, fnId, member(SPEED, key)));
        }
      }
    }
  });

  test("a number gives its text, and the number at the precision of the executing profile", () => {
    assert.deepEqual(call(f64, CoreFuncId.ConvEnumToString, num(-2.5)), text("-2.5"));
    for (const fnId of [CoreFuncId.ConvEnumToNumber, CoreFuncId.ConvEnumToValue]) {
      assert.deepEqual(call(f64, fnId, num(0.1)), num(0.1));
      assert.deepEqual(call(f32, fnId, num(0.1)), num(Math.fround(0.1)));
    }
  });

  test("a text gives itself, and faults where a number is asked for", () => {
    for (const value of ["", "ready", "2"]) {
      assert.deepEqual(call(f64, CoreFuncId.ConvEnumToString, text(value)), text(value));
      assert.deepEqual(call(f64, CoreFuncId.ConvEnumToValue, text(value)), text(value));
      assertFaults(CoreFuncId.ConvEnumToNumber, text(value));
    }
  });

  test("a member gives its declared value, and a string-valued one faults where a number is asked for", () => {
    assert.deepEqual(call(f64, CoreFuncId.ConvEnumToString, member(SPEED, "Two")), text("2"));
    assert.deepEqual(call(f64, CoreFuncId.ConvEnumToNumber, member(SPEED, "Two")), num(2));
    assert.deepEqual(call(f64, CoreFuncId.ConvEnumToValue, member(SPEED, "Two")), num(2));
    assert.deepEqual(call(f64, CoreFuncId.ConvEnumToString, member(LABEL, "Ready")), text("ready"));
    assert.deepEqual(call(f64, CoreFuncId.ConvEnumToValue, member(LABEL, "Ready")), text("ready"));
    assertFaults(CoreFuncId.ConvEnumToNumber, member(LABEL, "Ready"));
  });

  test("an operand that is nothing or of another kind, and a key the enum lacks, fault", () => {
    for (const fnId of [CoreFuncId.ConvEnumToString, CoreFuncId.ConvEnumToNumber, CoreFuncId.ConvEnumToValue]) {
      for (const bad of [NIL_VALUE, VOID_VALUE, TRUE_VALUE, LIST, member(SPEED, "Missing"), member(LABEL, "Missing")]) {
        assertFaults(fnId, bad);
      }
    }
  });
});
