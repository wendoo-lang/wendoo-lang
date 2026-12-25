/**
 * `SET_FIELD_BACK`: `[source, fieldName, value] -> [source]`.
 *
 * A `fieldGetter` can hand out a copy of what the host holds, so a front-end
 * that compiles `a.b.c = v` stores into the copy of `b` it read and then stores
 * that copy back into `a`. The instruction stores only where `source` is a
 * struct whose own type registers a `fieldSetter` and declares `fieldName`.
 * Everywhere else it stores nothing, calls nothing and leaves `source` as it is.
 *
 * Fixture types, each with a struct field `pos`:
 *
 * | type       | held by                  | hooks                                    |
 * | ---------- | ------------------------ | ---------------------------------------- |
 * | `Hooked`   | the registry             | both; field `locked` rejects every store |
 * | `ReadOnly` | the registry             | `fieldGetter` alone                      |
 * | `Plain`    | the registry             | none                                     |
 * | `Local`    | the program's type table | none                                     |
 *
 * `Vec`, the type of `pos`, is registered and has the one field `x`.
 */

import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  BYTECODE_VERSION,
  CoreTypeIds,
  ErrorCode,
  type ExecutionContext,
  type Instr,
  mkBooleanValue,
  mkFunctionValue,
  mkListValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type Program,
  type StructValue,
  type Value,
  ValueDict,
  VM,
  type VmRunResult,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

const kVecId = mkTypeId(NativeType.Struct, "BackVec");
const kHookedId = mkTypeId(NativeType.Struct, "BackHooked");
const kReadOnlyId = mkTypeId(NativeType.Struct, "BackReadOnly");
const kPlainId = mkTypeId(NativeType.Struct, "BackPlain");
const kLocalId = mkTypeId(NativeType.Struct, "BackLocal");

/** Field ids of `Hooked`. `pos` is not 0, so a setter call shows that the id is the field's own. */
const kLockedField = 0;
const kPosField = 3;

/** The host object behind a value of `Hooked` or `ReadOnly`. */
interface Host {
  x: number;
}

let services: BrainServices;
/** Field ids the getter was called with, in order. */
let reads: number[] = [];
/** Field ids and values the setter was called with, in order. */
let stores: { fieldId: number; value: Value }[] = [];

const n = mkNumberValue;
const vec = (x: number): StructValue => ({ t: NativeType.Struct, typeId: kVecId, v: List.from<Value>([n(x)]) });
const hosted = (typeId: string, native: Host): StructValue => ({
  t: NativeType.Struct,
  typeId,
  native,
  v: List.empty<Value>(),
});
/** A struct of `typeId` that holds `pos` in slot 0. */
const holding = (typeId: string, pos: Value): StructValue => ({
  t: NativeType.Struct,
  typeId,
  v: List.from<Value>([pos]),
});
const xOf = (value: Value | undefined): number => ((value as StructValue).v!.get(0) as NumberValue).v;

before(() => {
  services = __test__createBrainServices();
  const types = services.runtime.types;
  types.addStructType("BackVec", {
    atomId: 20001,
    fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
  });
  const getter = (source: StructValue, fieldId: number): Value => {
    reads.push(fieldId);
    return vec((source.native as Host).x);
  };
  types.addStructType("BackHooked", {
    atomId: 20002,
    fields: List.from([
      { name: "locked", typeId: kVecId, fieldIndex: kLockedField },
      { name: "pos", typeId: kVecId, fieldIndex: kPosField },
    ]),
    fieldGetter: getter,
    fieldSetter: (source, fieldId, value) => {
      stores.push({ fieldId, value });
      if (fieldId === kLockedField) return false;
      (source.native as Host).x = xOf(value);
      return true;
    },
  });
  types.addStructType("BackReadOnly", {
    atomId: 20003,
    fields: List.from([{ name: "pos", typeId: kVecId, fieldIndex: 0 }]),
    fieldGetter: getter,
  });
  types.addStructType("BackPlain", {
    atomId: 20004,
    fields: List.from([{ name: "pos", typeId: kVecId, fieldIndex: 0 }]),
  });
});

beforeEach(() => {
  reads = [];
  stores = [];
});

const push = (constant: number): Instr => ({ op: Op.PUSH_CONST_VAL, a: constant });
const back: Instr = { op: Op.SET_FIELD_BACK };

function mkCtx(): ExecutionContext {
  return {
    services: __test__createPlatformServices(),
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
  };
}

/** Runs `code`, then `RET`, over `constants` and a type table that holds `Local`. */
function run(code: Instr[], constants: Value[]): VmRunResult {
  const prog: Program = {
    version: BYTECODE_VERSION,
    functions: List.from([{ code: List.from([...code, { op: Op.RET }]), numParams: 0 }]),
    constantPools: { numbers: List.empty<number>(), strings: List.empty<string>(), values: List.from(constants) },
    types: List.from([
      {
        tag: "struct" as const,
        typeId: kLocalId,
        name: "BackLocal",
        maxFieldId: 0,
        fields: List.from([{ name: "pos", fieldIndex: 0 }]),
      },
    ]),
    variableNames: List.empty<string>(),
    entryPoint: 0,
  };
  const runtime = __test__createPlatformServices({
    runtime: { functions: services.runtime.functions, types: services.runtime.types },
  }).runtime;
  const vm = new VM(prog, runtime);
  const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
  fiber.instrBudget = 100;
  return vm.runFiber(fiber, {
    onHandleCompleted: () => {},
    enqueueRunnable: () => {},
    getFiber: () => undefined,
  });
}

/** The value `code` leaves on top of the stack. Fails the test when the fiber does not finish. */
function valueOf(code: Instr[], constants: Value[]): Value | undefined {
  const result = run(code, constants);
  assert.equal(result.status, VmStatus.DONE);
  return result.status === VmStatus.DONE ? result.result : undefined;
}

/** Stores `value` back into `source` under `name`, and checks that the instruction leaves `source` itself. */
function storeBack(source: Value, name: string, value: Value): void {
  assert.equal(valueOf([push(0), push(1), push(2), back], [source, mkStringValue(name), value]), source);
}

/** Checks that `result` is a fault of `code` raised at instruction `pc`. */
function assertFault(result: VmRunResult, code: ErrorCode, pc: number): void {
  assert.equal(result.status, VmStatus.FAULT);
  if (result.status === VmStatus.FAULT) {
    assert.equal(result.error.code, code);
    assert.equal(result.error.site?.pc, pc);
  }
}

describe("VM -- SET_FIELD_BACK on a type with a fieldSetter", () => {
  test("a declared name: the setter gets the field's id and the value itself", () => {
    const native: Host = { x: 1 };
    const value = vec(5);
    storeBack(hosted(kHookedId, native), "pos", value);
    assert.equal(stores.length, 1);
    assert.equal(stores[0]!.fieldId, kPosField);
    assert.equal(stores[0]!.value, value, "the value is not copied");
    assert.deepEqual(native, { x: 5 });
    assert.deepEqual(reads, []);
  });

  test("a name the type does not declare: no setter call and no added field", () => {
    const source = hosted(kHookedId, { x: 1 });
    storeBack(source, "tag", vec(5));
    assert.deepEqual(stores, []);
    assert.equal(source.added, undefined);
  });

  test("an added field of the name keeps its value", () => {
    const held = vec(1);
    const source: StructValue = { ...hosted(kHookedId, { x: 1 }), added: List.from([{ name: "tag", value: held }]) };
    storeBack(source, "tag", vec(5));
    assert.deepEqual(stores, []);
    assert.equal(source.added?.size(), 1);
    assert.equal(source.added?.get(0).value, held);
  });

  test("a setter that returns false faults with ScriptError at the instruction", () => {
    const result = run([push(0), push(1), push(2), back], [hosted(kHookedId, { x: 1 }), mkStringValue("locked"), n(5)]);
    assertFault(result, ErrorCode.ScriptError, 3);
    assert.deepEqual(
      stores.map((store) => store.fieldId),
      [kLockedField]
    );
  });

  test("an enclosing TRY does not catch the rejection", () => {
    const result = run(
      [{ op: Op.TRY, a: 6 }, push(0), push(1), push(2), back, { op: Op.END_TRY }, push(2)],
      [hosted(kHookedId, { x: 1 }), mkStringValue("locked"), n(5)]
    );
    assertFault(result, ErrorCode.ScriptError, 4);
    assert.equal(stores.length, 1);
  });
});

describe("VM -- SET_FIELD_BACK stores nothing in any other value", () => {
  for (const [title, typeId] of [
    ["a plain registered type", kPlainId],
    ["a type the program's type table alone holds", kLocalId],
  ] as const) {
    test(`${title}: a declared name keeps its slot, and no name becomes an added field`, () => {
      const held = vec(1);
      const source = holding(typeId, held);
      storeBack(source, "pos", vec(5));
      storeBack(source, "tag", vec(5));
      assert.equal(source.v?.size(), 1);
      assert.equal(source.v?.get(0), held);
      assert.equal(xOf(held), 1);
      assert.equal(source.added, undefined);
    });
  }

  test("a plain registered type: an added field of the name keeps its value", () => {
    const held = vec(1);
    const source: StructValue = { ...holding(kPlainId, NIL_VALUE), added: List.from([{ name: "tag", value: held }]) };
    storeBack(source, "tag", vec(5));
    assert.equal(source.added?.size(), 1);
    assert.equal(source.added?.get(0).value, held);
  });

  test("a type with a fieldGetter alone: nothing is stored and the getter is not called", () => {
    const native: Host = { x: 1 };
    const source = hosted(kReadOnlyId, native);
    storeBack(source, "pos", vec(5));
    storeBack(source, "tag", vec(5));
    assert.deepEqual(native, { x: 1 });
    assert.deepEqual(reads, []);
    assert.equal(source.v?.size(), 0);
    assert.equal(source.added, undefined);
  });

  const others: [string, Value][] = [
    ["nil", NIL_VALUE],
    ["a number", n(1)],
    ["a string", mkStringValue("pos")],
    ["a boolean", mkBooleanValue(true)],
    ["a list", mkListValue("list:<number>", List.from<Value>([n(1)]))],
    ["a map", { t: NativeType.Map, typeId: "map:<any>", v: new ValueDict([["pos", n(1)]]) }],
    ["a function", mkFunctionValue(0)],
  ];
  for (const [title, source] of others) {
    test(`${title}: no fault, and the source is left as it is`, () => {
      storeBack(source, "pos", vec(5));
      if (source.t === NativeType.List) assert.deepEqual(source.v.toArray(), [n(1)]);
      if (source.t === NativeType.Map) assert.deepEqual(source.v.get("pos"), n(1));
    });
  }
});

describe("VM -- SET_FIELD_BACK and the stack", () => {
  test("a fieldName that is no string faults with ScriptError, whatever the source is", () => {
    for (const source of [hosted(kHookedId, { x: 1 }), NIL_VALUE]) {
      // A string name on the same source runs, so the fault is the name's.
      storeBack(source, "tag", vec(5));
      for (const fieldName of [NIL_VALUE, n(3)]) {
        assertFault(run([push(0), push(1), push(2), back], [source, fieldName, vec(5)]), ErrorCode.ScriptError, 3);
      }
    }
    assert.deepEqual(stores, []);
  });

  test("fewer than three values fault with StackUnderflow", () => {
    const constants = [mkStringValue("pos"), vec(5)];
    assertFault(run([back], constants), ErrorCode.StackUnderflow, 0);
    assertFault(run([push(1), back], constants), ErrorCode.StackUnderflow, 1);
    assertFault(run([push(0), push(1), back], constants), ErrorCode.StackUnderflow, 2);
  });

  test("it takes three values and leaves the source in their place, and the next instruction runs", () => {
    const below = vec(9);
    const constants = [below, hosted(kHookedId, { x: 1 }), mkStringValue("pos"), vec(5)];
    assert.equal(valueOf([push(0), push(1), push(2), push(3), back, { op: Op.POP }], constants), below);
  });
});

/**
 * `source.pos.x = 5` as a chain of instructions: read `pos`, store `x` into the
 * value read and, where `storesBack` is true, store that value back under `pos`.
 */
describe("VM -- a store through a chain of field reads", () => {
  /** Runs the chain over `source`. `between` runs after the read and before the store, on `[source, pos]`. */
  function storeThroughChain(source: Value, storesBack: boolean, between: Instr[] = [], extra: Value[] = []): void {
    const code: Instr[] = [
      push(0),
      { op: Op.DUP },
      push(1),
      { op: Op.GET_FIELD }, // [source, pos]
      ...between,
      push(2),
      push(3),
      { op: Op.SET_FIELD }, // pos.x = 5 -> [source, pos]
      ...(storesBack ? [push(1), { op: Op.SWAP }, back] : [{ op: Op.POP }]),
    ];
    assert.equal(valueOf(code, [source, mkStringValue("pos"), mkStringValue("x"), n(5), ...extra]), source);
  }

  test("a host object whose getter hands out a copy changes through the store back", () => {
    const native: Host = { x: 1 };
    storeThroughChain(hosted(kHookedId, native), false);
    assert.deepEqual(native, { x: 1 }, "the store into the copy alone does not reach the host object");
    storeThroughChain(hosted(kHookedId, native), true);
    assert.deepEqual(native, { x: 5 });
  });

  test("a plain object keeps the struct that replaced the one read", () => {
    const first = vec(1);
    const replacement = vec(2);
    const source = holding(kPlainId, first);
    const replacePos: Instr[] = [push(0), push(1), push(4), { op: Op.SET_FIELD }, { op: Op.POP }];
    storeThroughChain(source, true, replacePos, [replacement]);
    assert.equal(source.v?.get(0), replacement);
    assert.equal(xOf(replacement), 2);
    assert.equal(xOf(first), 5, "the store went into the struct that was read");
  });
});
