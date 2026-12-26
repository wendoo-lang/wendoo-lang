/**
 * Targeted VM unit tests.
 *
 * These test VM internals that are hard to exercise through the Brain API:
 * - Stack operations and opcode handlers
 * - Fiber state machine transitions
 * - Async await/resume and handle completion
 * - Exception handling (TRY/THROW/END_TRY)
 * - deepCopyValue and isTruthy
 * - FiberScheduler tick, spawn, cancel, gc
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { Dict, List, type ReadonlyList } from "@wendoo/core";
import { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type AsyncHandle,
  BrainActionRegistry,
  BYTECODE_VERSION,
  ContextTypeIds,
  CoreOpId,
  CoreTypeAtomId,
  CoreTypeIds,
  ErrorCode,
  type ExecutionContext,
  errorCodeName,
  FALSE_VALUE,
  type Fiber,
  type FiberDoneEvent,
  type FiberFaultEvent,
  FiberScheduler,
  FiberState,
  type FunctionBytecode,
  type FunctionValue,
  getAddedField,
  HandleState,
  HandleTable,
  type HostActionBinding,
  type Instr,
  isFunctionValue,
  isOverflowError,
  mkBooleanValue,
  mkCallDef,
  mkFunctionValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type Program,
  type ProgramTypeEntry,
  type StructValue,
  setAddedField,
  TRUE_VALUE,
  type Value,
  ValueDict,
  VM,
  type VmRunResult,
  VmStatus,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

let nextTypeAtomId = 20000;

function mkTestAtomId(): number {
  return nextTypeAtomId++;
}

function toVmServices(b: BrainServices) {
  return __test__createPlatformServices({
    runtime: { functions: b.runtime.functions, types: b.runtime.types },
  }).runtime;
}

/**
 * Build the VM runtime services with `action` registered in a fresh action
 * registry, returning the runtime tier and the stable id assigned to the action
 * so a test can emit `HOST_ACTION_CALL` / `HOST_ACTION_CALL_ASYNC` against it.
 */
function vmServicesWithAction(b: BrainServices, action: HostActionBinding) {
  const actions = new BrainActionRegistry();
  const registered = actions.register(action);
  const runtime = __test__createPlatformServices({
    runtime: { functions: b.runtime.functions, types: b.runtime.types, actions },
  }).runtime;
  const actionId = registered.binding === "host" ? (registered.id ?? 0) : 0;
  return { runtime, actionId };
}

// -- Helpers --

function mkProgram(functions: FunctionBytecode[], constants: Value[] = [], variableNames: string[] = []): Program {
  return {
    version: BYTECODE_VERSION,
    functions: List.from(functions),
    constantPools: {
      numbers: List.empty<number>(),
      strings: List.empty<string>(),
      values: List.from(constants),
    },
    variableNames: List.from(variableNames),
    entryPoint: 0,
  };
}

function mkFunc(code: Instr[], numParams = 0, name?: string): FunctionBytecode {
  return { code: List.from(code), numParams, name };
}

function mkCtx(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  const slots = List.empty<Value>();
  return {
    services: __test__createPlatformServices(),
    getVariableBySlot: (slotId: number) => slots.at(slotId) ?? NIL_VALUE,
    setVariableBySlot: (slotId: number, value: Value) => {
      while (slots.size() <= slotId) slots.push(NIL_VALUE);
      slots.set(slotId, value);
    },
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
    ...overrides,
  };
}

function mkSchedulerCallbacks() {
  return {
    onHandleCompleted: () => {},
    enqueueRunnable: () => {},
    getFiber: () => undefined,
  };
}

// ---- Struct fields and deep copies ----

describe("VM -- closed struct field opcodes", () => {
  test("STRUCT_SET_FIELD stores into the slot of the field whose fieldIndex is its operand", () => {
    const typeId = mkTypeId(NativeType.Struct, "IndexedPair");
    if (!services.runtime.types.get(typeId)) {
      services.runtime.types.addStructType("IndexedPair", {
        atomId: mkTestAtomId(),
        fields: List.from([
          { name: "left", typeId: CoreTypeIds.Number, fieldIndex: 0 },
          { name: "right", typeId: CoreTypeIds.Number, fieldIndex: 1 },
        ]),
      });
    }
    const prog: Program = {
      version: BYTECODE_VERSION,
      functions: List.from([
        mkFunc([
          { op: Op.STRUCT_NEW, b: 0 },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.STRUCT_SET_FIELD, a: 1 },
          { op: Op.PUSH_CONST_STR, a: 0 },
          { op: Op.GET_FIELD },
          { op: Op.RET },
        ]),
      ]),
      constantPools: {
        numbers: List.empty<number>(),
        strings: List.from(["right"]),
        values: List.from([mkNumberValue(42)]),
      },
      types: List.from<ProgramTypeEntry>([
        {
          tag: "struct",
          typeId,
          name: "IndexedPair",
          maxFieldId: 1,
          fields: List.from([
            { name: "left", fieldIndex: 0 },
            { name: "right", fieldIndex: 1 },
          ]),
        },
      ]),
      variableNames: List.empty<string>(),
      entryPoint: 0,
    };
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 42);
    }
  });

  test("GET_FIELD resolves the field name to its id and dispatches native-backed structs by id", () => {
    const typeId = mkTypeId(NativeType.Struct, "V33NativePoint");
    if (!services.runtime.types.get(typeId)) {
      services.runtime.types.addStructType("V33NativePoint", {
        atomId: mkTestAtomId(),
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
        fieldGetter: (source, fieldId) => {
          if (fieldId === 0) {
            return mkNumberValue((source.native as { x: number }).x);
          }
          return undefined;
        },
      });
    }
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_STR, a: 0 },
          { op: Op.GET_FIELD },
          { op: Op.RET },
        ]),
      ],
      [{ t: NativeType.Struct, typeId, native: { x: 77 }, v: List.empty<Value>() }]
    );
    prog.constantPools.strings.push("x");
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 77);
    }
  });

  test("SET_FIELD stores the reference, so a later change to the stored struct is seen through the field", () => {
    const mkPlain = (name: string, field: string, value: Value): Value => {
      const typeId = mkTypeId(NativeType.Struct, name);
      if (!services.runtime.types.get(typeId)) {
        services.runtime.types.addStructType(name, {
          atomId: mkTestAtomId(),
          fields: List.from([{ name: field, typeId: CoreTypeIds.Any, fieldIndex: 0 }]),
        });
      }
      return { t: NativeType.Struct, typeId, v: List.from<Value>([value]) };
    };
    const inner = mkPlain("SetFieldInner", "n", mkNumberValue(7));
    const outer = mkPlain("SetFieldOuter", "held", NIL_VALUE);
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.SET_FIELD }, // outer.held = inner -> [outer]
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.STRUCT_SET_FIELD, a: 0 }, // inner.n = 99 -> [outer, inner]
          { op: Op.POP },
          { op: Op.PUSH_CONST_STR, a: 0 },
          { op: Op.GET_FIELD },
          { op: Op.PUSH_CONST_STR, a: 1 },
          { op: Op.GET_FIELD }, // outer.held.n
          { op: Op.RET },
        ]),
      ],
      [outer, mkStringValue("held"), inner, mkNumberValue(99)]
    );
    prog.constantPools.strings.push("held");
    prog.constantPools.strings.push("n");
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;
    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 99);
    }
  });
});

describe("VM -- native struct dispatch by field id", () => {
  /** Runs `prog` with `strings` as its string pool. */
  function runToNumber(prog: Program, strings: string[] = []): VmRunResult {
    prog.constantPools.strings = List.from(strings);
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;
    return vm.runFiber(fiber, mkSchedulerCallbacks());
  }

  test("STRUCT_SET_FIELD dispatches a native struct through the id-based fieldSetter", () => {
    const typeId = mkTypeId(NativeType.Struct, "P2NativeSet");
    if (!services.runtime.types.get(typeId)) {
      services.runtime.types.addStructType("P2NativeSet", {
        atomId: mkTestAtomId(),
        fields: List.from([
          { name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 },
          { name: "y", typeId: CoreTypeIds.Number, fieldIndex: 1, readOnly: true },
        ]),
        fieldGetter: (source, fieldId) => {
          const native = source.native as { x: number; y: number };
          if (fieldId === 0) return mkNumberValue(native.x);
          if (fieldId === 1) return mkNumberValue(native.y);
          return undefined;
        },
        // id 0 (x) is writable; id 1 (y) rejects the write (read-only).
        fieldSetter: (source, fieldId, value) => {
          if (fieldId === 0) {
            (source.native as { x: number }).x = (value as NumberValue).v;
            return true;
          }
          return false;
        },
      });
    }

    // Writing x (id 0) routes through the setter, then reading it back yields the new value.
    const writable: Value = { t: NativeType.Struct, typeId, native: { x: 1, y: 2 }, v: List.empty<Value>() };
    const ok = runToNumber(
      mkProgram(
        [
          mkFunc([
            { op: Op.PUSH_CONST_VAL, a: 0 },
            { op: Op.PUSH_CONST_VAL, a: 1 },
            { op: Op.STRUCT_SET_FIELD, a: 0 },
            { op: Op.PUSH_CONST_STR, a: 0 },
            { op: Op.GET_FIELD },
            { op: Op.RET },
          ]),
        ],
        [writable, mkNumberValue(99)]
      ),
      ["x"]
    );
    assert.equal(ok.status, VmStatus.DONE);
    if (ok.status === VmStatus.DONE) {
      assert.equal((ok.result as NumberValue).v, 99);
    }

    // Writing y (id 1) -- the setter returns false, which faults the fiber.
    const readonly: Value = { t: NativeType.Struct, typeId, native: { x: 1, y: 2 }, v: List.empty<Value>() };
    const rejected = runToNumber(
      mkProgram(
        [
          mkFunc([
            { op: Op.PUSH_CONST_VAL, a: 0 },
            { op: Op.PUSH_CONST_VAL, a: 1 },
            { op: Op.STRUCT_SET_FIELD, a: 1 },
            { op: Op.RET },
          ]),
        ],
        [readonly, mkNumberValue(99)]
      )
    );
    assert.equal(rejected.status, VmStatus.FAULT);
  });

  describe("a store the fieldSetter rejects, inside a TRY", () => {
    const typeId = mkTypeId(NativeType.Struct, "RejectingSetter");
    const thrown: Value = { t: "err", e: { code: ErrorCode.ScriptError, message: "thrown" } };
    let setterCalls = 0;

    before(() => {
      services.runtime.types.addStructType("RejectingSetter", {
        atomId: mkTestAtomId(),
        fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
        fieldSetter: () => {
          setterCalls++;
          return false;
        },
      });
    });

    /** Runs `body` inside a `TRY` whose catch target returns the caught error. The body starts at pc 1. */
    function runInTry(body: Instr[]): VmRunResult {
      const code: Instr[] = [
        { op: Op.TRY, a: body.length + 3 },
        ...body,
        { op: Op.END_TRY },
        { op: Op.RET },
        { op: Op.RET }, // the catch target
      ];
      const struct: Value = { t: NativeType.Struct, typeId, v: List.empty<Value>() };
      const prog = mkProgram([mkFunc(code)], [struct, mkStringValue("x"), mkNumberValue(5), thrown]);
      const vm = new VM(prog, toVmServices(services));
      const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
      fiber.instrBudget = 100;
      return vm.runFiber(fiber, mkSchedulerCallbacks());
    }

    const push = (constant: number): Instr => ({ op: Op.PUSH_CONST_VAL, a: constant });
    const stores: [string, Instr[]][] = [
      ["SET_FIELD", [push(0), push(1), push(2), { op: Op.SET_FIELD }]],
      ["STRUCT_SET_FIELD", [push(0), push(2), { op: Op.STRUCT_SET_FIELD, a: 0 }]],
    ];
    for (const [mnemonic, body] of stores) {
      test(`the TRY does not catch the rejection of a ${mnemonic}: the fiber faults with ScriptError at the store`, () => {
        // A THROW in the place of the store reaches the catch target, so the TRY is live there.
        const caught = runInTry([...body.slice(0, -1), push(3), { op: Op.THROW }]);
        assert.equal(caught.status, VmStatus.DONE);
        if (caught.status === VmStatus.DONE) assert.equal(caught.result?.t, "err");

        setterCalls = 0;
        const rejected = runInTry(body);
        assert.equal(setterCalls, 1);
        assert.equal(rejected.status, VmStatus.FAULT);
        if (rejected.status === VmStatus.FAULT) {
          assert.equal(rejected.error.code, ErrorCode.ScriptError);
          assert.equal(rejected.error.site?.pc, body.length);
        }
      });
    }
  });

  test("STRUCT_DEEP_COPY copies a struct so mutating the copy leaves the original untouched", () => {
    const typeId = mkTypeId(NativeType.Struct, "P2CopyPair");
    if (!services.runtime.types.get(typeId)) {
      services.runtime.types.addStructType("P2CopyPair", {
        atomId: mkTestAtomId(),
        fields: List.from([{ name: "n", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
      });
    }
    const original: Value = { t: NativeType.Struct, typeId, v: List.from<Value>([mkNumberValue(7)]) };
    const result = runToNumber(
      mkProgram(
        [
          mkFunc([
            { op: Op.PUSH_CONST_VAL, a: 0 }, // original
            { op: Op.DUP },
            { op: Op.STRUCT_DEEP_COPY }, // -> [original, copy]
            { op: Op.PUSH_CONST_VAL, a: 1 }, // 99
            { op: Op.STRUCT_SET_FIELD, a: 0 }, // copy.n = 99 -> [original, copy]
            { op: Op.POP }, // drop the copy -> [original]
            { op: Op.PUSH_CONST_STR, a: 0 },
            { op: Op.GET_FIELD }, // original.n (unchanged)
            { op: Op.RET },
          ]),
        ],
        [original, mkNumberValue(99)]
      ),
      ["n"]
    );
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 7);
    }
  });

  test("STRUCT_DEEP_COPY is a no-op for a non-struct value", () => {
    const result = runToNumber(
      mkProgram(
        [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.STRUCT_DEEP_COPY }, { op: Op.RET }])],
        [mkNumberValue(5)]
      )
    );
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 5);
    }
  });
});

/**
 * A struct value holds, beside the slots of its type, added fields: a name and
 * a value each, in the order the names were first stored. `SET_FIELD` with a
 * name the value's type lacks stores one, and `GET_FIELD` with such a name
 * reads one, or nil when the value has none. A value holding none carries no
 * `added` member.
 *
 * Fixture types: `Pair` (registered, fields `left` = 0 and `right` = 1),
 * `Wide` (registered, fields `tag` = 0 and `left` = 2, so slot 1 is a hole),
 * `Hooked` (registered, native-backed, field `x` = 0 routed through hooks that
 * log each call), `Fading` (registered, native-backed, whose `exists` hook
 * reads the host object) and `Local` (field `n` = 0, held by the program type
 * table alone). Type-table indices follow {@link kTypes}.
 */
describe("VM -- added struct fields", () => {
  const kPairId = mkTypeId(NativeType.Struct, "AddedPair");
  const kWideId = mkTypeId(NativeType.Struct, "AddedWide");
  const kHookedId = mkTypeId(NativeType.Struct, "AddedHooked");
  const kFadingId = mkTypeId(NativeType.Struct, "AddedFading");
  const kLocalId = mkTypeId(NativeType.Struct, "AddedLocal");
  const kPairIdx = 0;
  const kWideIdx = 1;
  const kLocalIdx = 2;
  const hookCalls: string[] = [];

  /** Program type-table entry of a struct type whose fields are `[name, id]` pairs. */
  const structEntry = (typeId: string, name: string, fields: [string, number][]): ProgramTypeEntry => ({
    tag: "struct",
    typeId,
    name,
    maxFieldId: Math.max(...fields.map(([, id]) => id)),
    fields: List.from(fields.map(([fieldName, fieldIndex]) => ({ name: fieldName, fieldIndex }))),
  });
  const kTypes = [
    structEntry(kPairId, "AddedPair", [
      ["left", 0],
      ["right", 1],
    ]),
    structEntry(kWideId, "AddedWide", [
      ["tag", 0],
      ["left", 2],
    ]),
    structEntry(kLocalId, "AddedLocal", [["n", 0]]),
  ];

  before(() => {
    const types = services.runtime.types;
    const number = (name: string, fieldIndex: number) => ({ name, typeId: CoreTypeIds.Number, fieldIndex });
    types.addStructType("AddedPair", {
      atomId: mkTestAtomId(),
      fields: List.from([number("left", 0), number("right", 1)]),
    });
    types.addStructType("AddedWide", {
      atomId: mkTestAtomId(),
      fields: List.from([number("tag", 0), number("left", 2)]),
    });
    types.addStructType("AddedHooked", {
      atomId: mkTestAtomId(),
      fields: List.from([number("x", 0)]),
      fieldGetter: (source, fieldId) => {
        hookCalls.push(`get ${fieldId}`);
        return mkNumberValue((source.native as { x: number }).x);
      },
      fieldSetter: (source, fieldId, value) => {
        hookCalls.push(`set ${fieldId}`);
        (source.native as { x: number }).x = (value as NumberValue).v;
        return true;
      },
    });
    types.addStructType("AddedFading", {
      atomId: mkTestAtomId(),
      fields: List.from([number("x", 0)]),
      exists: (source) => (source.native as { alive: boolean }).alive,
    });
  });

  const n = mkNumberValue;
  const struct = (typeId: string, ...slots: Value[]): StructValue => ({
    t: NativeType.Struct,
    typeId,
    v: List.from<Value>(slots),
  });
  const pair = (left: number, right: number): StructValue => struct(kPairId, n(left), n(right));
  const push = (constant: number): Instr => ({ op: Op.PUSH_CONST_VAL, a: constant });
  const get: Instr = { op: Op.GET_FIELD };
  const set: Instr = { op: Op.SET_FIELD };

  /** Runs `code`, then `RET`, over `constants` and the fixture's type table. */
  function run(code: Instr[], constants: Value[], ctx = mkCtx()): VmRunResult {
    const prog = mkProgram([mkFunc([...code, { op: Op.RET }])], constants, ["kept"]);
    prog.types = List.from(kTypes);
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, 0, List.empty(), ctx);
    fiber.instrBudget = 100;
    return vm.runFiber(fiber, mkSchedulerCallbacks());
  }

  /** The value `code` leaves on top of the stack. Fails the test when the fiber does not finish. */
  function valueOf(code: Instr[], constants: Value[], ctx = mkCtx()): Value | undefined {
    const result = run(code, constants, ctx);
    assert.equal(result.status, VmStatus.DONE);
    return result.status === VmStatus.DONE ? result.result : undefined;
  }

  /** The value `GET_FIELD` reads from `source` under `name`. */
  const read = (source: Value | undefined, name: string): Value | undefined =>
    valueOf([push(0), push(1), get], [source!, mkStringValue(name)]);

  /** Stores each `[name, value]` into `target` with `SET_FIELD`, in order, and returns `target`. */
  function store<T extends Value>(target: T, ...fields: [string, Value][]): T {
    for (const [name, value] of fields) {
      const left = valueOf([push(0), push(1), push(2), set], [target, mkStringValue(name), value]);
      assert.equal(left, target, "SET_FIELD leaves the struct it stored into");
    }
    return target;
  }

  /** The added fields of `value` as `[name, value]` pairs, in order. */
  const addedOf = (value: Value | undefined): [string, Value][] =>
    (value as StructValue).added?.toArray().map((field) => [field.name, field.value]) ?? [];

  /** The result of `STRUCT_COPY_EXCEPT` over `source`, typed by table entry `typeIdx` when given. */
  const copyExcept = (source: Value, exclude: string[], typeIdx?: number): StructValue =>
    valueOf(
      [push(0), ...exclude.map((_, i) => push(i + 1)), { op: Op.STRUCT_COPY_EXCEPT, a: exclude.length, b: typeIdx }],
      [source, ...exclude.map(mkStringValue)]
    ) as StructValue;

  test("a name the type lacks reads back the value stored under it, and nil before a store", () => {
    const value = pair(1, 2);
    assert.deepEqual(read(value, "tag"), NIL_VALUE);
    store(value, ["tag", n(7)]);
    assert.deepEqual(read(value, "tag"), n(7));
    assert.deepEqual(read(value, "other"), NIL_VALUE, "another name the type lacks stays absent");
    assert.deepEqual(value.v, pair(1, 2).v, "the slots of the type are untouched");
  });

  test("added fields keep the order of first store, and a second store replaces the value in place", () => {
    const value = store(pair(1, 2), ["z", n(1)], ["a", n(2)], ["z", n(3)]);
    assert.deepEqual(addedOf(value), [
      ["z", n(3)],
      ["a", n(2)],
    ]);
  });

  test("a stored nil keeps the field, holding nil", () => {
    const value = store(pair(1, 2), ["first", n(1)], ["tag", n(7)], ["first", NIL_VALUE], ["fresh", NIL_VALUE]);
    assert.deepEqual(read(value, "first"), NIL_VALUE);
    assert.deepEqual(addedOf(value), [
      ["first", NIL_VALUE],
      ["tag", n(7)],
      ["fresh", NIL_VALUE],
    ]);
  });

  test("a store is a pure store: a struct is held by reference", () => {
    const held = pair(1, 2);
    const value = store(pair(3, 4), ["held", held]);
    assert.equal(addedOf(value)[0]?.[1], held);
  });

  test("a name the type has goes to its slot, and the value carries no `added` member", () => {
    const value = store(pair(1, 2), ["right", n(9)]);
    assert.deepEqual(value.v, pair(1, 9).v);
    assert.equal("added" in value, false);
    assert.equal("added" in (valueOf([push(0), { op: Op.STRUCT_DEEP_COPY }], [value]) as StructValue), false);
    assert.equal("added" in copyExcept(value, [], kPairIdx), false);
  });

  test("a struct type the program type table alone holds resolves its names the same way", () => {
    const value = valueOf(
      [{ op: Op.STRUCT_NEW, b: kLocalIdx }, push(0), push(1), set, push(2), push(3), set],
      [mkStringValue("n"), n(5), mkStringValue("tag"), n(6)]
    ) as StructValue;
    assert.equal(value.typeId, kLocalId);
    assert.deepEqual(value.v?.toArray(), [n(5)]);
    assert.deepEqual(addedOf(value), [["tag", n(6)]]);
    assert.deepEqual(read(value, "tag"), n(6));
  });

  test("a host-backed value keeps an added field itself, and no hook is called for the name", () => {
    const native = { x: 1 };
    const value: StructValue = { ...struct(kHookedId), native };
    hookCalls.length = 0;
    store(value, ["tag", n(7)]);
    assert.deepEqual(read(value, "tag"), n(7));
    assert.deepEqual(read(value, "other"), NIL_VALUE);
    assert.deepEqual(hookCalls, []);
    assert.deepEqual(native, { x: 1 }, "the host object is untouched");

    store(value, ["x", n(4)]);
    assert.deepEqual(read(value, "x"), n(4));
    assert.deepEqual(hookCalls, ["set 0", "get 0"], "a declared name goes through the hooks");
    assert.deepEqual(addedOf(value), [["tag", n(7)]]);
  });

  test("STRUCT_SET_FIELD does not write an added field", () => {
    const value = store(pair(1, 2), ["tag", n(7)]);
    valueOf([push(0), push(1), { op: Op.STRUCT_SET_FIELD, a: 1 }], [value, n(8)]);
    assert.deepEqual(value.v, pair(1, 8).v);
    assert.deepEqual(addedOf(value), [["tag", n(7)]]);
  });

  test("an added field changes neither the type, INSTANCE_OF, nor truthiness", () => {
    const value = store(pair(1, 2), ["tag", n(7)]);
    assert.deepEqual(addedOf(value), [["tag", n(7)]]);
    assert.equal(value.typeId, kPairId);
    assert.deepEqual(valueOf([push(0), { op: Op.INSTANCE_OF, a: kPairIdx }], [value]), TRUE_VALUE);
    assert.deepEqual(valueOf([push(0), { op: Op.INSTANCE_OF, a: kWideIdx }], [value]), FALSE_VALUE);

    const truthy = (tested: Value): Value | undefined =>
      valueOf(
        [push(0), { op: Op.JMP_IF_FALSE, a: 3 }, push(1), { op: Op.RET }, push(2)],
        [tested, TRUE_VALUE, FALSE_VALUE]
      );
    assert.deepEqual(truthy(value), TRUE_VALUE);
    const gone: StructValue = { ...struct(kFadingId, n(0)), native: { alive: false } };
    assert.deepEqual(truthy(store(gone, ["tag", n(7)])), FALSE_VALUE, "the exists hook alone decides");
  });

  test("STRUCT_DEEP_COPY copies added fields: a later store into the original does not reach the copy", () => {
    const value = store(pair(1, 2), ["b", n(7)], ["a", pair(3, 4)]);
    const copy = valueOf([push(0), { op: Op.STRUCT_DEEP_COPY }], [value]) as StructValue;
    assert.deepEqual(
      addedOf(copy).map(([name]) => name),
      ["b", "a"]
    );

    store(value, ["b", n(8)], ["late", n(9)]);
    store(addedOf(value)[1]?.[1] as StructValue, ["left", n(5)]);
    assert.deepEqual(read(copy, "b"), n(7));
    assert.deepEqual(read(copy, "late"), NIL_VALUE);
    assert.deepEqual(read(read(copy, "a"), "left"), n(3), "a struct in an added field is itself copied");
  });

  test("a deep copy through a cycle of added fields ends, and the cycle closes on the copy", () => {
    const value = pair(1, 2);
    const other = store(pair(3, 4), ["back", value]);
    store(value, ["other", other]);
    const copy = valueOf([push(0), { op: Op.STRUCT_DEEP_COPY }], [value]);
    assert.notEqual(copy, value);
    assert.deepEqual(read(copy, "left"), n(1));
    const copiedOther = read(copy, "other");
    assert.notEqual(copiedOther, other);
    assert.deepEqual(read(copiedOther, "left"), n(3), "the copy holds the added field");
    assert.equal(read(copiedOther, "back"), copy, "the cycle closes on the copy");
  });

  test("STORE_VAR_SLOT stores a copy that has the added fields", () => {
    const value = store(pair(1, 2), ["tag", n(7)]);
    const ctx = mkCtx();
    const kept = valueOf(
      [push(0), { op: Op.STORE_VAR_SLOT, a: 0 }, { op: Op.LOAD_VAR_SLOT, a: 0 }],
      [value],
      ctx
    ) as StructValue;
    assert.notEqual(kept, value);
    store(value, ["tag", n(8)]);
    assert.deepEqual(addedOf(kept), [["tag", n(7)]]);
  });

  test("STRUCT_COPY_EXCEPT with no replacement type carries added fields but the excluded ones", () => {
    const value = store(pair(1, 2), ["b", n(7)], ["a", n(8)], ["c", n(9)]);
    const copy = copyExcept(value, ["right", "a"]);
    assert.equal(copy.typeId, kPairId);
    assert.deepEqual(copy.v?.toArray(), [n(1), NIL_VALUE]);
    assert.deepEqual(addedOf(copy), [
      ["b", n(7)],
      ["c", n(9)],
    ]);
    store(value, ["b", n(0)]);
    assert.deepEqual(read(copy, "b"), n(7), "the copy's added fields are its own");
  });

  test("STRUCT_COPY_EXCEPT puts each field in the slot the result's type gives its name, else in an added field", () => {
    const value = store(pair(1, 2), ["b", n(7)], ["tag", n(8)], ["a", n(9)]);
    const copy = copyExcept(value, ["a"], kWideIdx);
    assert.equal(copy.typeId, kWideId);
    assert.deepEqual(copy.v?.toArray(), [n(8), NIL_VALUE, n(1)], "`tag` and `left` land in their slots");
    assert.deepEqual(addedOf(copy), [
      ["right", n(2)],
      ["b", n(7)],
    ]);
    assert.deepEqual(addedOf(copyExcept(value, ["right", "b", "a"], kWideIdx)), []);
  });

  test("STRUCT_COPY_EXCEPT leaves the result's slot nil when it excludes the added field of that name", () => {
    const copy = copyExcept(store(pair(1, 2), ["tag", n(8)]), ["tag"], kWideIdx);
    assert.deepEqual(copy.v?.toArray(), [NIL_VALUE, NIL_VALUE, n(1)]);
    assert.deepEqual(addedOf(copy), [["right", n(2)]]);
  });

  test("a field of the type takes precedence over an added field of its name", () => {
    // A value held while its type is defined again with one more field, `left`, is in this state.
    const value: StructValue = {
      ...pair(1, 2),
      added: List.from([
        { name: "left", value: n(99) },
        { name: "b", value: n(7) },
      ]),
    };
    assert.deepEqual(read(value, "left"), n(1));
    for (const typeIdx of [undefined, kPairIdx]) {
      const copy = copyExcept(value, [], typeIdx);
      assert.deepEqual(copy.v?.toArray(), [n(1), n(2)]);
      assert.deepEqual(addedOf(copy), [["b", n(7)]]);
    }
    assert.deepEqual(copyExcept(value, [], kWideIdx).v?.toArray(), [NIL_VALUE, NIL_VALUE, n(1)]);

    // The result's type has no `left`: the field of the source's type becomes the added one.
    const local = copyExcept(value, ["right"], kLocalIdx);
    assert.deepEqual(addedOf(local), [
      ["left", n(1)],
      ["b", n(7)],
    ]);
  });

  test("STRUCT_COPY_EXCEPT that takes a host-backed source's type keeps the source's added fields", () => {
    const value = store({ ...struct(kHookedId), native: { x: 1 } }, ["b", n(7)], ["a", n(8)]);
    const copy = copyExcept(value, ["x", "a"]);
    assert.equal(copy.typeId, kHookedId);
    assert.deepEqual(addedOf(copy), [["b", n(7)]]);
  });

  test("GET_FIELD on a value that is not a struct reads nil, and SET_FIELD on one faults", () => {
    assert.deepEqual(read(n(1), "tag"), NIL_VALUE);
    const result = run([push(0), push(1), push(2), set], [n(1), mkStringValue("tag"), n(7)]);
    assert.equal(result.status, VmStatus.FAULT);
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.ScriptError);
    }
  });
});

/**
 * A deep copy has the shape of its source: a struct reached more than once from
 * the copied value, through slots or added fields, is copied once, and every
 * reference to it in the copy is to that one copy. Each rule is checked for both
 * opcodes that deep-copy, listed in {@link kCopies}. A list is shared by the
 * copy and its source, so it holds the source's structs in both.
 *
 * `CopyShape` is known to no registry; its values hold what the test puts in
 * them. `CopySnapped` is registered and native-backed, and its `snapshotNative`
 * hook returns a handle of its own and logs it.
 */
describe("VM -- the shape of a deep copy", () => {
  const kShapeId = mkTypeId(NativeType.Struct, "CopyShape");
  const kSnappedId = mkTypeId(NativeType.Struct, "CopySnapped");
  const kListId = mkTypeId(NativeType.List, "CopyShapes");
  const snapshots: { snapshotOf: unknown }[] = [];

  before(() => {
    services.runtime.types.addStructType("CopySnapped", {
      atomId: mkTestAtomId(),
      fields: List.from([{ name: "x", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
      snapshotNative: (source) => {
        const snapshot = { snapshotOf: source.native };
        snapshots.push(snapshot);
        return snapshot;
      },
    });
  });

  /** Runs `code`, then `RET`, over the one constant `value`, and returns the struct it leaves. */
  function structOf(code: Instr[], value: Value): StructValue {
    const prog = mkProgram([mkFunc([...code, { op: Op.RET }])], [value], ["kept"]);
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;
    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    return (result.status === VmStatus.DONE ? result.result : undefined) as StructValue;
  }

  const push: Instr = { op: Op.PUSH_CONST_VAL, a: 0 };
  const kCopies: [string, (value: Value) => StructValue][] = [
    ["STRUCT_DEEP_COPY", (value) => structOf([push, { op: Op.STRUCT_DEEP_COPY }], value)],
    [
      "STORE_VAR_SLOT",
      (value) => structOf([push, { op: Op.STORE_VAR_SLOT, a: 0 }, { op: Op.LOAD_VAR_SLOT, a: 0 }], value),
    ],
  ];

  const shape = (...slots: Value[]): StructValue => ({
    t: NativeType.Struct,
    typeId: kShapeId,
    v: List.from<Value>(slots),
  });
  const slot = (value: Value | undefined, index: number): Value | undefined => (value as StructValue).v?.at(index);
  const added = (value: Value | undefined, name: string): Value | undefined =>
    getAddedField(value as StructValue, name);

  for (const [opcode, copyOf] of kCopies) {
    test(`${opcode}: a struct in two slots is one struct in the copy, and not the source's`, () => {
      const shared = shape(mkNumberValue(1));
      const copy = copyOf(shape(shared, shared));
      assert.notEqual(slot(copy, 0), shared);
      assert.equal(slot(copy, 1), slot(copy, 0));
      assert.deepEqual(slot(slot(copy, 1), 0), mkNumberValue(1));
    });

    test(`${opcode}: a struct in two added fields, or in a slot and an added field, is one struct in the copy`, () => {
      const shared = shape(mkNumberValue(1));
      const inAdded = shape();
      setAddedField(inAdded, "a", shared);
      setAddedField(inAdded, "b", shared);
      const addedCopy = copyOf(inAdded);
      assert.notEqual(added(addedCopy, "a"), shared);
      assert.equal(added(addedCopy, "b"), added(addedCopy, "a"));

      const inBoth = shape(shared);
      setAddedField(inBoth, "a", shared);
      const bothCopy = copyOf(inBoth);
      assert.notEqual(slot(bothCopy, 0), shared);
      assert.equal(added(bothCopy, "a"), slot(bothCopy, 0));
    });

    test(`${opcode}: a struct that holds itself copies to a struct that holds itself`, () => {
      const value = shape(NIL_VALUE);
      value.v?.set(0, value);
      setAddedField(value, "self", value);
      const copy = copyOf(value);
      assert.notEqual(copy, value);
      assert.equal(slot(copy, 0), copy);
      assert.equal(added(copy, "self"), copy);
    });

    test(`${opcode}: a cycle of two structs copies to a cycle of two structs`, () => {
      const value = shape(NIL_VALUE);
      const other = shape(value);
      value.v?.set(0, other);
      const copy = copyOf(value);
      const copiedOther = slot(copy, 0);
      assert.notEqual(copy, value);
      assert.notEqual(copiedOther, other);
      assert.notEqual(copiedOther, copy);
      assert.equal(slot(copiedOther, 0), copy);
    });

    test(`${opcode}: a store into the copy's shared struct does not reach the source`, () => {
      const shared = shape(mkNumberValue(1));
      const copy = copyOf(shape(shared, shared));
      (slot(copy, 1) as StructValue).v?.set(0, mkNumberValue(9));
      assert.deepEqual(slot(shared, 0), mkNumberValue(1));
      assert.deepEqual(slot(slot(copy, 0), 0), mkNumberValue(9), "the copy's other reference sees the store");
    });

    test(`${opcode}: the copy holds the handle snapshotNative returns, called once for each copied struct`, () => {
      const snapped = (name: string): StructValue => ({
        t: NativeType.Struct,
        typeId: kSnappedId,
        v: List.empty<Value>(),
        native: name,
      });
      const shared = snapped("shared");
      setAddedField(shared, "self", shared);
      snapshots.length = 0;
      const copy = copyOf(shape(shared, snapped("other"), shared));
      assert.deepEqual(snapshots, [{ snapshotOf: "shared" }, { snapshotOf: "other" }]);
      assert.equal((slot(copy, 0) as StructValue).native, snapshots[0]);
      assert.equal((slot(copy, 1) as StructValue).native, snapshots[1]);
      assert.equal(slot(copy, 2), slot(copy, 0));
    });

    test(`${opcode}: a struct only a list holds is the same struct in the copy`, () => {
      const held = shape(mkNumberValue(1));
      const list: Value = { t: NativeType.List, typeId: kListId, v: List.from<Value>([held]) };
      const copy = copyOf(shape(list));
      assert.equal(slot(copy, 0), list);
      assert.equal(list.v.get(0), held);
    });

    test(`${opcode}: a struct that holds itself only through a list copies to one whose list holds the source`, () => {
      const items = List.empty<Value>();
      const list: Value = { t: NativeType.List, typeId: kListId, v: items };
      const value = shape(list);
      items.push(value);
      const copy = copyOf(value);
      assert.notEqual(copy, value);
      assert.equal(slot(copy, 0), list);
      assert.equal(items.get(0), value);
    });

    test(`${opcode}: a struct held directly and in a list is copied where it is held directly`, () => {
      const held = shape(mkNumberValue(1));
      const list: Value = { t: NativeType.List, typeId: kListId, v: List.from<Value>([held]) };
      const copy = copyOf(shape(held, list));
      assert.notEqual(slot(copy, 0), held);
      assert.deepEqual(slot(slot(copy, 0), 0), mkNumberValue(1));
      assert.equal(slot(copy, 1), list);
      assert.equal(list.v.get(0), held);
    });
  }
});

// ---- Stack operations ----

describe("VM -- stack operations", () => {
  test("PUSH_CONST pushes constant onto stack", () => {
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }])], [mkNumberValue(42)]);
    const vm = new VM(prog, toVmServices(services));
    const ctx = mkCtx();
    const fiber = vm.spawnFiber(1, 0, List.empty(), ctx);
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.ok(result.result !== undefined);
      assert.equal(result.result!.t, NativeType.Number);
      assert.equal((result.result as { v: number }).v, 42);
    }
  });

  test("DUP duplicates top of stack", () => {
    // Push 10, DUP, add them (via two POPs and checking result)
    // Simpler: push 10, dup, pop (discard top), ret -> returns 10
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.DUP }, { op: Op.POP }, { op: Op.RET }])],
      [mkNumberValue(10)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 10);
    }
  });

  test("SWAP exchanges top two stack values", () => {
    // Push 1, push 2, swap, pop (remove 1), ret -> returns 2
    // Wait: swap makes it [2, 1], pop removes top (1), ret returns 2
    // Actually: push 1 -> [1], push 2 -> [1, 2], swap -> [2, 1], pop -> [2], ret -> 2
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push 1
          { op: Op.PUSH_CONST_VAL, a: 1 }, // push 2
          { op: Op.SWAP }, // [2, 1]
          { op: Op.POP }, // [2]
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(1), mkNumberValue(2)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 2);
    }
  });
});

// ---- Variable operations ----

describe("VM -- variable operations", () => {
  test("STORE_VAR_SLOT and LOAD_VAR_SLOT round-trip", () => {
    const ctx = mkCtx();

    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push 99
          { op: Op.STORE_VAR_SLOT, a: 0 }, // store to slot 0 ("x")
          { op: Op.LOAD_VAR_SLOT, a: 0 }, // load slot 0 ("x")
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(99)],
      ["x"]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), ctx);
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 99);
    }
  });

  // The program built here carries no starting value for the slot.
  test("LOAD_VAR_SLOT returns NIL for a slot with no starting value", () => {
    const ctx = mkCtx();

    const prog = mkProgram([mkFunc([{ op: Op.LOAD_VAR_SLOT, a: 0 }, { op: Op.RET }])], [], ["unset"]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), ctx);
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal(result.result!.t, NativeType.Nil);
    }
  });
});

// ---- Control flow ----

describe("VM -- control flow", () => {
  test("JMP skips instructions", () => {
    // Push 1, JMP +2 (skip push 2 & pop), push 3, ret -> returns 1
    // Actually: code[0]=push 1, code[1]=JMP +3, code[2]=push 999, code[3]=pop, code[4]=push 3, ...
    // Simpler: JMP to ret
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push 42
          { op: Op.JMP, a: 2 }, // 1: JMP -> pc 1+2 = 3 (RET)
          { op: Op.PUSH_CONST_VAL, a: 1 }, // 2: push 999 (should be skipped)
          { op: Op.RET }, // 3
        ]),
      ],
      [mkNumberValue(42), mkNumberValue(999)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 42);
    }
  });

  test("JMP_IF_FALSE branches on falsy value", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push false
          { op: Op.JMP_IF_FALSE, a: 3 }, // 1: if false, JMP -> 4
          { op: Op.PUSH_CONST_VAL, a: 2 }, // 2: push 999
          { op: Op.RET }, // 3: return 999
          { op: Op.PUSH_CONST_VAL, a: 3 }, // 4: push 1 (taken branch)
          { op: Op.RET }, // 5: return 1
        ]),
      ],
      [FALSE_VALUE, TRUE_VALUE, mkNumberValue(999), mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 1);
    }
  });

  test("JMP_IF_TRUE branches on truthy value", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push true
          { op: Op.JMP_IF_TRUE, a: 3 }, // 1: if true, JMP -> 4
          { op: Op.PUSH_CONST_VAL, a: 1 }, // 2: push 999 (skipped)
          { op: Op.RET }, // 3: return 999
          { op: Op.PUSH_CONST_VAL, a: 2 }, // 4: push 1 (taken branch)
          { op: Op.RET }, // 5: return 1
        ]),
      ],
      [TRUE_VALUE, mkNumberValue(999), mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 1);
    }
  });

  /** Runs `code` over `constants` to completion and returns the value it returned. */
  function runToResult(code: Instr[], constants: Value[]): Value | undefined {
    const vm = new VM(mkProgram([mkFunc(code)], constants), toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;
    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    return result.status === VmStatus.DONE ? result.result : undefined;
  }

  test("JMP_IF_FALSE jumps on not-a-number", () => {
    const result = runToResult(
      [
        { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push not-a-number
        { op: Op.JMP_IF_FALSE, a: 3 }, // 1: if falsy, JMP -> 4
        { op: Op.PUSH_CONST_VAL, a: 1 }, // 2: push 999
        { op: Op.RET }, // 3: return 999
        { op: Op.PUSH_CONST_VAL, a: 2 }, // 4: push 1 (taken branch)
        { op: Op.RET }, // 5: return 1
      ],
      [mkNumberValue(Number.NaN), mkNumberValue(999), mkNumberValue(1)]
    );
    assert.deepEqual(result, mkNumberValue(1));
  });

  test("JMP_IF_TRUE does not jump on not-a-number", () => {
    const result = runToResult(
      [
        { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push not-a-number
        { op: Op.JMP_IF_TRUE, a: 3 }, // 1: if truthy, JMP -> 4
        { op: Op.PUSH_CONST_VAL, a: 1 }, // 2: push 1 (fall-through)
        { op: Op.RET }, // 3: return 1
        { op: Op.PUSH_CONST_VAL, a: 2 }, // 4: push 999
        { op: Op.RET }, // 5: return 999
      ],
      [mkNumberValue(Number.NaN), mkNumberValue(1), mkNumberValue(999)]
    );
    assert.deepEqual(result, mkNumberValue(1));
  });

  test("`and` lowered over a not-a-number left operand yields the left operand", () => {
    // DUP / JMP_IF_FALSE / POP / right: the shape the brain compiler lowers `and` to.
    const result = runToResult(
      [
        { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push left (not-a-number)
        { op: Op.DUP }, // 1
        { op: Op.JMP_IF_FALSE, a: 3 }, // 2: left falsy -> 5, keeping its copy
        { op: Op.POP }, // 3
        { op: Op.PUSH_CONST_VAL, a: 1 }, // 4: push right
        { op: Op.RET }, // 5
      ],
      [mkNumberValue(Number.NaN), TRUE_VALUE]
    );
    assert.equal(result?.t, NativeType.Number);
    assert.ok(Number.isNaN((result as NumberValue).v), "the result is the not-a-number left operand");
  });

  test("`or` lowered over a not-a-number left operand yields the right operand", () => {
    // DUP / JMP_IF_TRUE / POP / right: the shape the brain compiler lowers `or` to.
    const result = runToResult(
      [
        { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push left (not-a-number)
        { op: Op.DUP }, // 1
        { op: Op.JMP_IF_TRUE, a: 3 }, // 2: left truthy -> 5, keeping its copy
        { op: Op.POP }, // 3
        { op: Op.PUSH_CONST_VAL, a: 1 }, // 4: push right
        { op: Op.RET }, // 5
      ],
      [mkNumberValue(Number.NaN), mkNumberValue(7)]
    );
    assert.deepEqual(result, mkNumberValue(7));
  });
});

// ---- Function calls ----

describe("VM -- function calls", () => {
  test("CALL and RET with return value", () => {
    // func 0: CALL func 1, RET
    // func 1: PUSH 42, RET
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.CALL, a: 1, b: 0 }, // call func 1 with 0 args
          { op: Op.RET }, // return result from func 1
        ]),
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push 42
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(42)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 42);
    }
  });

  test("CALL passes arguments into callee locals", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push 10
          { op: Op.PUSH_CONST_VAL, a: 1 }, // push 20
          { op: Op.CALL, a: 1, b: 2 }, // call func 1 with 2 args
          { op: Op.RET },
        ]),
        {
          code: List.from([
            { op: Op.LOAD_LOCAL, a: 1 }, // load second arg (20)
            { op: Op.RET },
          ]),
          numParams: 2,
          numLocals: 2,
          name: "add",
        },
      ],
      [mkNumberValue(10), mkNumberValue(20)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 20);
    }
  });

  test("CALL preserves argument order (first arg is local 0)", () => {
    // Push A then B onto stack; callee should get A as local 0, B as local 1
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push "first"
          { op: Op.PUSH_CONST_VAL, a: 1 }, // push "second"
          { op: Op.CALL, a: 1, b: 2 },
          { op: Op.RET },
        ]),
        {
          code: List.from([
            { op: Op.LOAD_LOCAL, a: 0 }, // load first arg
            { op: Op.RET },
          ]),
          numParams: 2,
          numLocals: 2,
          name: "getFirst",
        },
      ],
      [mkStringValue("first"), mkStringValue("second")]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: string }).v, "first");
    }
  });

  test("CALL with single argument", () => {
    const prog = mkProgram(
      [
        mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.CALL, a: 1, b: 1 }, { op: Op.RET }]),
        {
          code: List.from([{ op: Op.LOAD_LOCAL, a: 0 }, { op: Op.RET }]),
          numParams: 1,
          numLocals: 1,
          name: "identity",
        },
      ],
      [mkNumberValue(99)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 99);
    }
  });

  test("CALL args are removed from caller stack", () => {
    // Push sentinel, push arg, call, pop return value, ret -> should return sentinel
    const prog = mkProgram(
      [
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 0 }, // push sentinel 111
            { op: Op.PUSH_CONST_VAL, a: 1 }, // push arg 222
            { op: Op.CALL, a: 1, b: 1 }, // call func 1 with 1 arg (pops 222)
            { op: Op.POP }, // pop return value
            { op: Op.RET }, // return sentinel 111
          ]),
          numParams: 0,
          numLocals: 0,
          name: "caller",
        },
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 2 }, // push 333 (return value)
            { op: Op.RET },
          ]),
          numParams: 1,
          numLocals: 1,
          name: "callee",
        },
      ],
      [mkNumberValue(111), mkNumberValue(222), mkNumberValue(333)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 111);
    }
  });

  test("callee locals include extra slots beyond params", () => {
    // func with 1 param but 3 locals -- extra slots start as NIL
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push arg 5
          { op: Op.CALL, a: 1, b: 1 },
          { op: Op.RET },
        ]),
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 1 }, // push 10
            { op: Op.STORE_LOCAL, a: 2 }, // store into extra local slot 2
            { op: Op.LOAD_LOCAL, a: 2 }, // load it back
            { op: Op.RET }, // return 10
          ]),
          numParams: 1,
          numLocals: 3,
          name: "extraLocals",
        },
      ],
      [mkNumberValue(5), mkNumberValue(10)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 10);
    }
  });

  test("nested CALL chains pass args correctly", () => {
    // func 0: push 7, call func 1(1 arg), ret
    // func 1: load local 0 (7), push 3, call func 2(2 args), ret
    // func 2: load local 0, load local 1 -> return local 0 (should be 7)
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push 7
          { op: Op.CALL, a: 1, b: 1 },
          { op: Op.RET },
        ]),
        {
          code: List.from([
            { op: Op.LOAD_LOCAL, a: 0 }, // push 7 (received arg)
            { op: Op.PUSH_CONST_VAL, a: 1 }, // push 3
            { op: Op.CALL, a: 2, b: 2 },
            { op: Op.RET },
          ]),
          numParams: 1,
          numLocals: 1,
          name: "middle",
        },
        {
          code: List.from([
            { op: Op.LOAD_LOCAL, a: 0 }, // first arg (7)
            { op: Op.RET },
          ]),
          numParams: 2,
          numLocals: 2,
          name: "leaf",
        },
      ],
      [mkNumberValue(7), mkNumberValue(3)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 7);
    }
  });

  test("callee can mutate its locals without affecting caller", () => {
    // func 0: push 50, call func 1(1 arg), ret
    // func 1: store 999 into local 0 (overwriting arg), load local 0, ret
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // push 50
          { op: Op.CALL, a: 1, b: 1 },
          { op: Op.RET },
        ]),
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 1 }, // push 999
            { op: Op.STORE_LOCAL, a: 0 }, // overwrite arg with 999
            { op: Op.LOAD_LOCAL, a: 0 },
            { op: Op.RET },
          ]),
          numParams: 1,
          numLocals: 1,
          name: "mutator",
        },
      ],
      [mkNumberValue(50), mkNumberValue(999)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 999);
    }
  });
});

// ---- Local variables ----

describe("VM -- local variables", () => {
  test("LOAD_LOCAL and STORE_LOCAL work within a function", () => {
    // func with 0 params, 2 locals
    // PUSH 5, STORE_LOCAL 0, PUSH 10, STORE_LOCAL 1, LOAD_LOCAL 0, LOAD_LOCAL 1 -> stack has [5, 10]
    // Pop 10, return 5
    const prog = mkProgram(
      [
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 0 }, // push 5
            { op: Op.STORE_LOCAL, a: 0 }, // local[0] = 5
            { op: Op.PUSH_CONST_VAL, a: 1 }, // push 10
            { op: Op.STORE_LOCAL, a: 1 }, // local[1] = 10
            { op: Op.LOAD_LOCAL, a: 0 }, // push local[0] (5)
            { op: Op.RET },
          ]),
          numParams: 0,
          numLocals: 2,
          name: "test",
        },
      ],
      [mkNumberValue(5), mkNumberValue(10)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 5);
    }
  });

  test("locals are isolated between frames", () => {
    // func 0: PUSH 99, STORE_LOCAL 0, CALL func 1, POP, LOAD_LOCAL 0, RET
    // func 1: PUSH 1, STORE_LOCAL 0, LOAD_LOCAL 0, RET
    // func 0 should return 99, not 1
    const prog = mkProgram(
      [
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 0 }, // push 99
            { op: Op.STORE_LOCAL, a: 0 }, // local[0] = 99
            { op: Op.CALL, a: 1, b: 0 },
            { op: Op.POP }, // discard callee result
            { op: Op.LOAD_LOCAL, a: 0 }, // load MY local[0] -> should be 99
            { op: Op.RET },
          ]),
          numParams: 0,
          numLocals: 1,
          name: "caller",
        },
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 1 }, // push 1
            { op: Op.STORE_LOCAL, a: 0 }, // local[0] = 1
            { op: Op.LOAD_LOCAL, a: 0 }, // push 1
            { op: Op.RET },
          ]),
          numParams: 0,
          numLocals: 1,
          name: "callee",
        },
      ],
      [mkNumberValue(99), mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 99);
    }
  });

  test("entry function receives args as locals via spawnFiber", () => {
    const prog = mkProgram(
      [{ code: List.from([{ op: Op.LOAD_LOCAL, a: 0 }, { op: Op.RET }]), numParams: 1, numLocals: 1, name: "entry" }],
      [mkNumberValue(77)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.from([mkNumberValue(77)]), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 77);
    }
  });

  test("LOAD_LOCAL out of bounds faults as ScriptError", () => {
    const prog = mkProgram([
      {
        code: List.from([
          { op: Op.LOAD_LOCAL, a: 5 }, // only 1 local, index 5 is oob
          { op: Op.RET },
        ]),
        numParams: 0,
        numLocals: 1,
        name: "test",
      },
    ]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.ScriptError);
    }
  });
});

// ---- Out-of-bounds operands fault gracefully ----

describe("VM -- malformed bytecode faults as ScriptError", () => {
  function expectScriptErrorFault(prog: Program): void {
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 1000;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT, "expected fiber to fault");
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.ScriptError);
    }
  }

  test("PUSH_CONST out-of-bounds constant index faults", () => {
    expectScriptErrorFault(mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 99 }, { op: Op.RET }])], []));
  });

  test("LOAD_VAR_SLOT out-of-bounds slot index faults", () => {
    expectScriptErrorFault(mkProgram([mkFunc([{ op: Op.LOAD_VAR_SLOT, a: 7 }, { op: Op.RET }])], [], []));
  });

  test("STORE_VAR_SLOT out-of-bounds slot index faults", () => {
    expectScriptErrorFault(
      mkProgram(
        [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.STORE_VAR_SLOT, a: 7 }, { op: Op.RET }])],
        [NIL_VALUE],
        []
      )
    );
  });

  test("STRUCT_NEW with a non-zero reserved operand faults", () => {
    expectScriptErrorFault(mkProgram([mkFunc([{ op: Op.STRUCT_NEW, a: 1 }, { op: Op.RET }])], []));
  });

  test("JMP target out of bounds faults via PC bounds check", () => {
    expectScriptErrorFault(mkProgram([mkFunc([{ op: Op.JMP, a: 99 }, { op: Op.RET }])], []));
  });

  test("CALL with unknown funcId faults", () => {
    expectScriptErrorFault(mkProgram([mkFunc([{ op: Op.CALL, a: 99, b: 0 }, { op: Op.RET }])], []));
  });

  test("CALL with mismatched argc faults", () => {
    expectScriptErrorFault(
      mkProgram(
        [mkFunc([{ op: Op.CALL, a: 1, b: 0 }, { op: Op.RET }], 0, "main"), mkFunc([{ op: Op.RET }], 2, "callee")],
        []
      )
    );
  });

  test("CALL_INDIRECT with bad funcId faults", () => {
    // Push a fabricated FunctionValue referencing a missing funcId, then CALL_INDIRECT with 0 args.
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.CALL_INDIRECT, a: 0 }, { op: Op.RET }])],
      [mkFunctionValue(99)]
    );
    expectScriptErrorFault(prog);
  });

  test("INSTANCE_OF with non-string constant faults", () => {
    expectScriptErrorFault(
      mkProgram(
        [
          mkFunc([
            { op: Op.PUSH_CONST_VAL, a: 0 },
            { op: Op.PUSH_CONST_VAL, a: 1 },
            { op: Op.INSTANCE_OF, a: 1 },
            { op: Op.RET },
          ]),
        ],
        [NIL_VALUE, mkNumberValue(42)]
      )
    );
  });

  test("LOAD_CAPTURE without captures faults", () => {
    expectScriptErrorFault(mkProgram([mkFunc([{ op: Op.LOAD_CAPTURE, a: 0 }, { op: Op.RET }])], []));
  });

  test("HOST_CALL with unknown fnId faults", () => {
    expectScriptErrorFault(
      mkProgram([mkFunc([{ op: Op.MAP_NEW }, { op: Op.HOST_CALL, a: 99999, c: 0 }, { op: Op.RET }])], [])
    );
  });

  test("THROW of a non-error value faults as ScriptError", () => {
    expectScriptErrorFault(
      mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.THROW }])], [mkNumberValue(1)])
    );
  });

  test("Unknown opcode faults", () => {
    // 255 is not assigned in the Op enum.
    expectScriptErrorFault(mkProgram([mkFunc([{ op: 255 as unknown as Op }, { op: Op.RET }])], []));
  });

  test("the reserved opcode number 114 faults with a struct on the stack", () => {
    const struct: Value = {
      t: NativeType.Struct,
      typeId: mkTypeId(NativeType.Struct, "ReservedOpcodeOperand"),
      v: List.from<Value>([mkNumberValue(7)]),
    };
    expectScriptErrorFault(
      mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RESERVED_114, a: 0 }, { op: Op.RET }])], [struct])
    );
  });

  test("the reserved opcode number 122 faults with a struct, a field name and a value on the stack", () => {
    const struct: Value = {
      t: NativeType.Struct,
      typeId: mkTypeId(NativeType.Struct, "ReservedOpcodeOperand"),
      v: List.from<Value>([mkNumberValue(7)]),
    };
    const pushes = [0, 1, 2].map((a) => ({ op: Op.PUSH_CONST_VAL, a }));
    expectScriptErrorFault(
      mkProgram(
        [mkFunc([...pushes, { op: 122 as Op }, { op: Op.RET }])],
        [struct, mkStringValue("x"), mkNumberValue(5)]
      )
    );
  });

  test("randomized Instr arrays never let a platform throw escape runFiber", () => {
    // Construct random Instr objects from the assigned Op values plus a couple of
    // unassigned opcodes; pick wild operand values; run each program. The dispatch
    // try/catch must convert every failure to a ScriptError fault.
    const ops: number[] = [];
    const seen = new Set<number>();
    for (const key of Object.keys(Op)) {
      const v = (Op as unknown as Record<string, number | string>)[key];
      if (typeof v === "number" && !seen.has(v)) {
        seen.add(v);
        ops.push(v);
      }
    }
    ops.push(200, 250, 255);

    const constants: Value[] = [
      NIL_VALUE,
      TRUE_VALUE,
      FALSE_VALUE,
      mkNumberValue(0),
      mkNumberValue(-1),
      mkStringValue("x"),
      mkFunctionValue(0),
      mkFunctionValue(99),
    ];

    let seed = 0x12345678;
    function nextRand(): number {
      seed = (seed * 1664525 + 1013904223) | 0;
      return seed >>> 0;
    }

    const TRIALS = 200;
    const PROG_LEN = 12;

    for (let trial = 0; trial < TRIALS; trial++) {
      const code: Instr[] = [];
      for (let i = 0; i < PROG_LEN; i++) {
        const op = ops[nextRand() % ops.length] as Op;
        code.push({
          op,
          a: (nextRand() % 200) - 50,
          b: (nextRand() % 200) - 50,
          c: (nextRand() % 200) - 50,
        });
      }
      code.push({ op: Op.RET });

      const prog = mkProgram([mkFunc(code, 0, `fuzz-${trial}`)], constants, ["x", "y"]);
      const vm = new VM(prog, toVmServices(services));
      const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
      fiber.instrBudget = 200;

      let result: ReturnType<typeof vm.runFiber>;
      try {
        result = vm.runFiber(fiber, mkSchedulerCallbacks());
      } catch (e) {
        assert.fail(`trial ${trial}: platform throw escaped runFiber: ${String(e)}`);
      }

      // Acceptable terminal states for a randomized program: DONE (rare), YIELDED
      // (budget exhausted on a tight loop), or FAULT with a controlled tag
      // (ScriptError for malformed bytecode; StackUnderflow when a POP-family
      // op runs on an empty stack; StackOverflow if a tight loop exceeds caps).
      if (result.status === VmStatus.FAULT) {
        const tag = result.error.code;
        assert.ok(
          tag === ErrorCode.ScriptError || tag === ErrorCode.StackUnderflow || tag === ErrorCode.StackOverflow,
          `trial ${trial}: fault tag must be controlled, got ${errorCodeName(tag)}`
        );
      } else {
        assert.ok(
          result.status === VmStatus.DONE || result.status === VmStatus.YIELDED,
          `trial ${trial}: unexpected status ${String(result.status)}`
        );
      }
    }
  });
});

// ---- Callsite-persistent variables ----

describe("VM -- callsite-persistent variables", () => {
  test("LOAD_CALLSITE_VAR and STORE_CALLSITE_VAR read/write current action state slots", () => {
    const prog = mkProgram(
      [
        {
          code: List.from([{ op: Op.ACTION_CALL, a: 0, b: 0, c: 9 }, { op: Op.RET }]),
          numParams: 0,
          numLocals: 0,
          name: "root",
        },
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 1 },
            { op: Op.STORE_CALLSITE_VAR, a: 0 },
            { op: Op.LOAD_CALLSITE_VAR, a: 0 },
            { op: Op.RET },
          ]),
          numParams: 0,
          numLocals: 0,
          name: "action-entry",
        },
      ],
      [NIL_VALUE, mkNumberValue(42)]
    );
    const handles = new HandleTable(100);
    const vm = new VM(
      {
        ...prog,
        actions: List.from([
          {
            binding: "bytecode" as const,
            descriptor: {
              key: "test-vm-action-state-helper-call",
              kind: "actuator" as const,
              callDef: mkCallDef({ type: "bag", items: [] }),
              isAsync: false,
            },
            entryFuncId: 1,
            numStateSlots: 1,
          },
        ]),
      } as Program,
      toVmServices(services),
      { handles }
    );
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 42);
    }
  });

  test("LOAD_CALLSITE_VAR without an action binding faults", () => {
    const prog = mkProgram([
      {
        code: List.from([{ op: Op.LOAD_CALLSITE_VAR, a: 0 }, { op: Op.RET }]),
        numParams: 0,
        numLocals: 0,
        name: "test",
      },
    ]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
  });

  test("action state slots persist across helper CALLs within the same action", () => {
    const prog = mkProgram(
      [
        {
          code: List.from([{ op: Op.ACTION_CALL, a: 0, b: 0, c: 4 }, { op: Op.RET }]),
          numParams: 0,
          numLocals: 0,
          name: "root",
        },
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 1 },
            { op: Op.STORE_CALLSITE_VAR, a: 0 },
            { op: Op.CALL, a: 2, b: 0 },
            { op: Op.RET },
          ]),
          numParams: 0,
          numLocals: 0,
          name: "action-entry",
        },
        {
          code: List.from([{ op: Op.LOAD_CALLSITE_VAR, a: 0 }, { op: Op.RET }]),
          numParams: 0,
          numLocals: 0,
          name: "action-helper",
        },
      ],
      [NIL_VALUE, mkNumberValue(100)]
    );
    const handles = new HandleTable(100);
    const vm = new VM(
      {
        ...prog,
        actions: List.from([
          {
            binding: "bytecode" as const,
            descriptor: {
              key: "test-vm-action-state-slots",
              kind: "actuator" as const,
              callDef: mkCallDef({ type: "bag", items: [] }),
              isAsync: false,
            },
            entryFuncId: 1,
            numStateSlots: 1,
          },
        ]),
      } as Program,
      toVmServices(services),
      { handles }
    );
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 100);
    }
  });

  test("distinct action callsites in the same rule fiber keep independent host-backed state", () => {
    const seenValues: number[] = [];
    const action: HostActionBinding = {
      binding: "host",
      id: 3101,
      descriptor: {
        key: "test-vm-host-action-state-isolation",
        kind: "actuator",
        callDef: mkCallDef({ type: "bag", items: [] }),
        isAsync: false,
      },
      execSync: (ctx: ExecutionContext) => {
        const callSiteId = ctx.currentCallSiteId!;
        const nextValue = ((ctx.services.brain.callsite.getHostState(callSiteId) as number | undefined) ?? 0) + 1;
        ctx.services.brain.callsite.setHostState(callSiteId, nextValue);
        seenValues.push(nextValue);
        return mkNumberValue(nextValue);
      },
    };
    const { runtime, actionId } = vmServicesWithAction(services, action);
    const prog = mkProgram(
      [
        mkFunc(
          [
            { op: Op.HOST_ACTION_CALL, a: actionId, b: 0, c: 1 },
            { op: Op.POP },
            { op: Op.HOST_ACTION_CALL, a: actionId, b: 0, c: 2 },
            { op: Op.POP },
            { op: Op.HOST_ACTION_CALL, a: actionId, b: 0, c: 1 },
            { op: Op.RET },
          ],
          0,
          "root"
        ),
      ],
      [NIL_VALUE]
    );

    const vm = new VM(prog, runtime);
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 2);
    }
    assert.deepEqual(seenValues, [1, 1, 2]);
  });
});

// ---- Fiber state machine ----

describe("VM -- fiber state machine", () => {
  test("fiber starts in RUNNABLE state", () => {
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }])], [NIL_VALUE]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());

    assert.equal(fiber.state, FiberState.RUNNABLE);
  });

  test("fiber transitions to DONE on completion", () => {
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }])], [NIL_VALUE]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(fiber.state, FiberState.DONE);
  });

  test("fiber transitions to CANCELLED when cancelled", () => {
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }])], [NIL_VALUE]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());

    vm.cancelFiber(fiber, mkSchedulerCallbacks());

    assert.equal(fiber.state, FiberState.CANCELLED);
  });

  test("budget exhaustion returns YIELDED", () => {
    // Loop: JMP back to self
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 0: push nil
          { op: Op.POP }, // 1: pop
          { op: Op.JMP, a: -2 }, // 2: jump back to 0
        ]),
      ],
      [NIL_VALUE]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 5;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.YIELDED);
    assert.equal(fiber.state, FiberState.RUNNABLE);
  });
});

// ---- Action calls ----

describe("VM -- action calls", () => {
  test("ACTION_CALL resolves action slot through executable actions", () => {
    let seenCallSiteId: number | undefined;

    const action: HostActionBinding = {
      binding: "host",
      id: 3102,
      descriptor: {
        key: "test-vm-action-call",
        kind: "actuator",
        callDef: mkCallDef({ type: "bag", items: [] }),
        isAsync: false,
      },
      execSync: (ctx: ExecutionContext) => {
        seenCallSiteId = ctx.currentCallSiteId;
        return mkNumberValue(321);
      },
    };
    const { runtime, actionId } = vmServicesWithAction(services, action);

    const prog = mkProgram(
      [mkFunc([{ op: Op.HOST_ACTION_CALL, a: actionId, b: 0, c: 9 }, { op: Op.RET }])],
      [NIL_VALUE]
    );

    const vm = new VM(prog, runtime);
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 321);
    }
    assert.equal(seenCallSiteId, 9);
  });

  test("ACTION_CALL passes host-bound action args as positional stack values", () => {
    let observed: List<Value> | undefined;
    const action: HostActionBinding = {
      binding: "host",
      id: 3103,
      descriptor: {
        key: "test-vm-action-call-positional-host",
        kind: "sensor",
        callDef: mkCallDef({
          type: "seq",
          items: [
            { type: "arg", tileId: "action.arg.a", name: "a", required: true },
            { type: "arg", tileId: "action.arg.b", name: "b", required: true },
          ],
        }),
        isAsync: false,
      },
      execSync: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const snap = List.empty<Value>();
        for (let i = 0; i < args.size(); i++) snap.push(args.get(i));
        observed = snap;
        const a = args.get(0) as NumberValue;
        const b = args.get(1) as NumberValue;
        return mkNumberValue(a.v + b.v);
      },
    };
    const { runtime, actionId } = vmServicesWithAction(services, action);

    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.STACK_SET_REL, a: 1 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.STACK_SET_REL, a: 0 },
          { op: Op.HOST_ACTION_CALL, a: actionId, b: 2, c: 12 },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(7), mkNumberValue(11), NIL_VALUE]
    );

    const vm = new VM(prog, runtime);
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 18);
    }
    assert.ok(observed, "action should have observed positional args");
    assert.equal((observed!.get(0) as NumberValue).v, 7);
    assert.equal((observed!.get(1) as NumberValue).v, 11);
  });

  test("ACTION_CALL out-of-bounds slot faults as ScriptError", () => {
    const prog = {
      ...mkProgram([mkFunc([{ op: Op.ACTION_CALL, a: 1, b: 0, c: 0 }, { op: Op.RET }])], [NIL_VALUE]),
      actions: List.from([
        {
          binding: "bytecode" as const,
          descriptor: {
            key: "test-vm-action-verifier",
            kind: "actuator" as const,
            callDef: mkCallDef({ type: "bag", items: [] }),
            isAsync: false,
          },
          entryFuncId: 0,
          numStateSlots: 0,
        },
      ]),
    };

    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.ScriptError);
    }
  });

  test("ACTION_CALL_ASYNC preserves host-backed handle behavior", () => {
    const handles = new HandleTable(100);
    const action: HostActionBinding = {
      binding: "host",
      id: 3104,
      descriptor: {
        key: "test-vm-action-call-async-host",
        kind: "actuator",
        callDef: mkCallDef({ type: "bag", items: [] }),
        isAsync: true,
      },
      execAsync: (_ctx, _args, handle) => {
        handle.resolve(mkNumberValue(654));
      },
    };
    const { runtime, actionId } = vmServicesWithAction(services, action);
    const prog = mkProgram(
      [mkFunc([{ op: Op.HOST_ACTION_CALL_ASYNC, a: actionId, b: 0, c: 7 }, { op: Op.AWAIT }, { op: Op.RET }])],
      [NIL_VALUE]
    );

    const vm = new VM(prog, runtime, { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 654);
    }
  });

  test("ACTION_CALL_ASYNC passes host-bound action args as an owned snapshot", () => {
    let captured: ReadonlyList<Value> | undefined;
    const action: HostActionBinding = {
      binding: "host",
      id: 3105,
      descriptor: {
        key: "test-vm-action-call-async-positional-host",
        kind: "actuator",
        callDef: mkCallDef({
          type: "seq",
          items: [
            { type: "arg", tileId: "action.async.a", name: "a", required: true },
            { type: "arg", tileId: "action.async.b", name: "b", required: true },
          ],
        }),
        isAsync: true,
      },
      execAsync: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        captured = args;
      },
    };
    const { runtime, actionId } = vmServicesWithAction(services, action);
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.STACK_SET_REL, a: 1 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.STACK_SET_REL, a: 0 },
          { op: Op.HOST_ACTION_CALL_ASYNC, a: actionId, b: 2, c: 13 },
          { op: Op.POP },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.POP },
          { op: Op.POP },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(23), mkNumberValue(29), NIL_VALUE]
    );

    const vm = new VM(prog, runtime);
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    assert.ok(captured, "async action should capture args");
    assert.equal(captured!.size(), 2);
    assert.equal((captured!.get(0) as NumberValue).v, 23);
    assert.equal((captured!.get(1) as NumberValue).v, 29);
  });

  test("ACTION_CALL routes sync bytecode actions through the current fiber and caller TRY handlers", () => {
    const errVal: Value = { t: "err", e: { code: ErrorCode.ScriptError, message: "bytecode boom" } };
    const descriptor = {
      key: "test-vm-action-call-bytecode-throw",
      kind: "actuator" as const,
      callDef: mkCallDef({ type: "bag", items: [] }),
      isAsync: false,
    };
    const prog = {
      ...mkProgram(
        [
          mkFunc(
            [
              { op: Op.TRY, a: 6 },
              { op: Op.ACTION_CALL, a: 0, b: 0, c: 5 },
              { op: Op.END_TRY },
              { op: Op.PUSH_CONST_VAL, a: 2 },
              { op: Op.RET },
              { op: Op.POP },
              { op: Op.PUSH_CONST_VAL, a: 1 },
              { op: Op.RET },
            ],
            0,
            "root"
          ),
          mkFunc([{ op: Op.PUSH_CONST_VAL, a: 3 }, { op: Op.THROW }], 0, "action-entry"),
        ],
        [NIL_VALUE, mkNumberValue(77), mkNumberValue(999), errVal]
      ),
      actions: List.from([
        {
          binding: "bytecode" as const,
          descriptor,
          entryFuncId: 1,
          numStateSlots: 0,
        },
      ]),
    };

    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 77);
    }
  });

  test("ACTION_CALL seeds bytecode action args as positional locals after injected ctx", () => {
    const descriptor = {
      key: "test-vm-action-call-bytecode-positional-locals",
      kind: "sensor" as const,
      callDef: mkCallDef({
        type: "seq",
        items: [
          { type: "arg", tileId: "bytecode.action.a", name: "a", required: true },
          { type: "arg", tileId: "bytecode.action.b", name: "b", required: true },
        ],
      }),
      isAsync: false,
    };
    const prog = {
      ...mkProgram(
        [
          mkFunc([
            { op: Op.PUSH_CONST_VAL, a: 2 },
            { op: Op.PUSH_CONST_VAL, a: 2 },
            { op: Op.PUSH_CONST_VAL, a: 0 },
            { op: Op.STACK_SET_REL, a: 1 },
            { op: Op.PUSH_CONST_VAL, a: 1 },
            { op: Op.STACK_SET_REL, a: 0 },
            { op: Op.ACTION_CALL, a: 0, b: 2, c: 14 },
            { op: Op.RET },
          ]),
          {
            code: List.from([{ op: Op.LOAD_LOCAL, a: 2 }, { op: Op.RET }]),
            numParams: 3,
            numLocals: 5,
            injectCtxTypeIdx: 0,
            name: "action-entry",
          },
        ],
        [mkNumberValue(31), mkNumberValue(37), NIL_VALUE]
      ),
      types: List.from<ProgramTypeEntry>([
        { tag: "atom", typeId: ContextTypeIds.Context, atomId: CoreTypeAtomId.Context },
      ]),
      actions: List.from([
        {
          binding: "bytecode" as const,
          descriptor,
          entryFuncId: 1,
          numStateSlots: 0,
        },
      ]),
    };

    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 37);
    }
  });

  test("ACTION_CALL bytecode actions preserve the caller rule for host calls", () => {
    let seenRuleFuncId: number | undefined;

    const hostFnEntry = services.runtime.functions.register(
      4001,
      "test-vm-bytecode-action-rule-host",
      false,
      {
        exec: (ctx: ExecutionContext) => {
          seenRuleFuncId = ctx.currentRuleFuncId;
          return mkNumberValue(7);
        },
      },
      mkCallDef({ type: "bag", items: [] })
    );

    const descriptor = {
      key: "test-vm-action-call-bytecode-rule",
      kind: "actuator" as const,
      callDef: mkCallDef({ type: "bag", items: [] }),
      isAsync: false,
    };
    const prog = {
      ...mkProgram(
        [
          mkFunc([{ op: Op.ACTION_CALL, a: 0, b: 0, c: 5 }, { op: Op.RET }], 0, "root"),
          mkFunc([{ op: Op.HOST_CALL, a: hostFnEntry.id, b: 0, c: 11 }, { op: Op.RET }], 0, "action-entry"),
        ],
        [NIL_VALUE]
      ),
      actions: List.from([
        {
          binding: "bytecode" as const,
          descriptor,
          entryFuncId: 1,
          numStateSlots: 0,
        },
      ]),
    };

    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(
      1,
      0,
      List.empty(),
      mkCtx({
        services: __test__createPlatformServices({
          runtime: { functions: services.runtime.functions, types: services.runtime.types },
          program: {
            getRuleFuncIdForFunc: (funcId: number) => (funcId === 0 ? 0 : undefined),
            getEnumSymbolValue: () => undefined,
            getPrecedingSiblingRuleFuncId: () => undefined,
          },
        }),
      })
    );
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 7);
    }
    assert.equal(seenRuleFuncId, 0);
  });

  test("sync bytecode actions fault if an indirect call reaches a suspension point at runtime", () => {
    const descriptor = {
      key: "test-vm-action-sync-indirect-yield",
      kind: "actuator" as const,
      callDef: mkCallDef({ type: "bag", items: [] }),
      isAsync: false,
    };
    const prog = {
      ...mkProgram(
        [
          mkFunc([{ op: Op.ACTION_CALL, a: 0, b: 0, c: 4 }, { op: Op.RET }], 0, "root"),
          mkFunc([{ op: Op.PUSH_CONST_VAL, a: 1 }, { op: Op.CALL_INDIRECT, a: 0 }, { op: Op.RET }], 0, "action-entry"),
          mkFunc([{ op: Op.YIELD }, { op: Op.PUSH_CONST_VAL, a: 2 }, { op: Op.RET }], 0, "indirect-helper"),
        ],
        [NIL_VALUE, mkFunctionValue(2), mkNumberValue(5)]
      ),
      actions: List.from([
        {
          binding: "bytecode" as const,
          descriptor,
          entryFuncId: 1,
          numStateSlots: 0,
        },
      ]),
    };

    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.FAULT);
    assert.equal(fiber.state, FiberState.FAULT);
  });

  test("ACTION_CALL_ASYNC runs bytecode actions on child fibers and resolves the returned handle", () => {
    const descriptor = {
      key: "test-vm-action-call-async-bytecode",
      kind: "actuator" as const,
      callDef: mkCallDef({ type: "bag", items: [] }),
      isAsync: true,
    };
    const prog = {
      ...mkProgram(
        [
          mkFunc([{ op: Op.ACTION_CALL_ASYNC, a: 0, b: 0, c: 3 }, { op: Op.AWAIT }, { op: Op.RET }], 0, "root"),
          mkFunc([{ op: Op.PUSH_CONST_VAL, a: 1 }, { op: Op.YIELD }, { op: Op.RET }], 0, "action-entry"),
        ],
        [NIL_VALUE, mkNumberValue(42)]
      ),
      actions: List.from([
        {
          binding: "bytecode" as const,
          descriptor,
          entryFuncId: 1,
          numStateSlots: 0,
        },
      ]),
    };

    let rootFiberId = -1;
    let rootResult: Value | undefined;
    const vm = new VM(prog, toVmServices(services), {
      events: {
        onFiberDone: (payload) => {
          if (payload.fiberId === rootFiberId) rootResult = payload.retv;
        },
      },
    });
    const scheduler = new FiberScheduler(vm, {
      defaultBudget: 100,
      autoGcHandles: true,
    });
    rootFiberId = scheduler.spawn(0, List.empty(), mkCtx());

    // Round-based ticks: the child fiber spawned by ACTION_CALL_ASYNC, its
    // YIELD resume, and the root's handle resume each land in a later round.
    for (let i = 0; i < 4; i++) {
      scheduler.tick();
    }

    const rootFiber = scheduler.getFiber(rootFiberId);
    assert.ok(rootFiber !== undefined, "root fiber should still be tracked until gc");
    assert.equal(rootFiber!.state, FiberState.DONE);
    assert.ok(rootResult !== undefined, "async bytecode action should resolve the outer handle");
    assert.equal((rootResult as NumberValue).v, 42);
  });

  test("HOST_ACTION_CALL_ASYNC rolls back the handle when host execAsync throws synchronously", () => {
    const action: HostActionBinding = {
      binding: "host",
      id: 3106,
      descriptor: {
        key: "test-vm-action-call-async-host-throw",
        kind: "actuator",
        callDef: mkCallDef({ type: "bag", items: [] }),
        isAsync: true,
      },
      execAsync: (_ctx: ExecutionContext, _args: ReadonlyList<Value>) => {
        throw new Error("execAsync sync throw");
      },
    };
    const { runtime, actionId } = vmServicesWithAction(services, action);
    const prog = mkProgram(
      [mkFunc([{ op: Op.HOST_ACTION_CALL_ASYNC, a: actionId, b: 0, c: 9 }, { op: Op.AWAIT }, { op: Op.RET }])],
      [NIL_VALUE]
    );

    const handles = new HandleTable(100);
    const vm = new VM(prog, runtime, { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const sizeBefore = handles.size();
    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT, "fiber should fault on synchronous execAsync throw");
    assert.equal(handles.size(), sizeBefore, "handle table must not grow after synchronous execAsync throw");
  });
});

// ---- Async await/resume ----

describe("VM -- async await/resume", () => {
  test("AWAIT on pending handle transitions to WAITING", () => {
    // We need a HOST_CALL_ASYNC to create a handle, then AWAIT it.
    // Simpler: directly test via handle operations
    const handles = new HandleTable(100);
    const hid = handles.createPending();

    // Build program: push handle value, AWAIT, RET
    const handleValue: Value = { t: "handle" as const, id: hid };
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.AWAIT }, { op: Op.RET }])],
      [handleValue]
    );
    let waitingFiberId: number | undefined;
    const vm = new VM(prog, toVmServices(services), {
      handles,
      events: {
        onFiberWaiting: (payload) => {
          waitingFiberId = payload.fiberId;
        },
      },
    });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.WAITING);
    assert.equal(fiber.state, FiberState.WAITING);
    assert.equal(waitingFiberId, 1);
  });

  test("AWAIT on already-resolved handle returns immediately", () => {
    const handles = new HandleTable(100);
    const hid = handles.createPending();
    handles.resolve(hid, mkNumberValue(55));

    const handleValue: Value = { t: "handle" as const, id: hid };
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.AWAIT }, { op: Op.RET }])],
      [handleValue]
    );
    const vm = new VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 55);
    }
  });

  test("resumeFiberFromHandle resumes WAITING fiber", () => {
    const handles = new HandleTable(100);
    const hid = handles.createPending();

    const handleValue: Value = { t: "handle" as const, id: hid };
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.AWAIT }, { op: Op.RET }])],
      [handleValue]
    );
    const vm = new VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    let enqueuedId: number | undefined;
    const callbacks = {
      ...mkSchedulerCallbacks(),
      enqueueRunnable: (fid: number) => {
        enqueuedId = fid;
      },
    };

    // First run: AWAIT suspends the fiber
    vm.runFiber(fiber, callbacks);
    assert.equal(fiber.state, FiberState.WAITING);

    // Resolve the handle
    handles.resolve(hid, mkNumberValue(100));

    // Resume the fiber
    vm.resumeFiberFromHandle(fiber, hid, callbacks);

    assert.equal(fiber.state, FiberState.RUNNABLE);
    assert.equal(enqueuedId, 1);

    // Run again to complete
    fiber.instrBudget = 100;
    const result = vm.runFiber(fiber, callbacks);

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 100);
    }
  });
});

// ---- Exception handling ----

describe("VM -- exception handling", () => {
  test("TRY/THROW catches and pushes error value", () => {
    // TRY (catch -> 4), PUSH err, THROW, [catch]: POP error, PUSH 1, RET
    const errVal: Value = { t: "err", e: { code: ErrorCode.ScriptError, message: "test" } };
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.TRY, a: 3 }, // 0: TRY, catch at pc 0+3 = 3
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 1: push error value
          { op: Op.THROW }, // 2: throw
          { op: Op.POP }, // 3: [catch] pop the error
          { op: Op.END_TRY }, // 4: exit try
          { op: Op.PUSH_CONST_VAL, a: 1 }, // 5: push 1 (success)
          { op: Op.RET }, // 6
        ]),
      ],
      [errVal, mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 1);
    }
  });

  test("uncaught THROW faults the fiber", () => {
    const errVal: Value = { t: "err", e: { code: ErrorCode.ScriptError, message: "uncaught" } };
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.THROW }])], [errVal]);
    let faultedId: number | undefined;
    const vm = new VM(prog, toVmServices(services), {
      events: {
        onFiberFault: (payload) => {
          faultedId = payload.fiberId;
        },
      },
    });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());

    assert.equal(result.status, VmStatus.FAULT);
    assert.equal(fiber.state, FiberState.FAULT);
    assert.equal(faultedId, 1);
  });
});

// ---- List operations ----

describe("VM -- list operations", () => {
  test("LIST_NEW, LIST_PUSH, LIST_LEN", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW }, // 0: push empty list
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 1: push 42
          { op: Op.LIST_PUSH }, // 2: list.push(42)
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 3: push 42 again
          { op: Op.LIST_PUSH }, // 4: list.push(42)
          { op: Op.LIST_LEN }, // 5: push list.length
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(42)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 2);
    }
  });

  test("LIST_GET returns element at index", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.LIST_GET },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(30), mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 20);
    }
  });

  test("LIST_GET returns nil for out-of-bounds index", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_GET },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(99)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal(result.result!.t, NativeType.Nil);
    }
  });

  test("LIST_SET mutates element at index", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.LIST_SET },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.LIST_GET },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(0), mkNumberValue(99)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 99);
    }
  });

  test("LIST_POP removes and returns last element", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.LIST_PUSH },
          { op: Op.LIST_POP },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(30)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 30);
    }
  });

  test("LIST_POP on empty list returns nil", () => {
    const prog = mkProgram([mkFunc([{ op: Op.LIST_NEW }, { op: Op.LIST_POP }, { op: Op.RET }])], []);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal(result.result!.t, NativeType.Nil);
    }
  });

  test("LIST_SHIFT removes and returns first element", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.LIST_PUSH },
          { op: Op.LIST_SHIFT },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(30)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 10);
    }
  });

  test("LIST_SHIFT on empty list returns nil", () => {
    const prog = mkProgram([mkFunc([{ op: Op.LIST_NEW }, { op: Op.LIST_SHIFT }, { op: Op.RET }])], []);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal(result.result!.t, NativeType.Nil);
    }
  });

  test("LIST_REMOVE removes element at index and returns it", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.LIST_PUSH },
          { op: Op.DUP },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.LIST_REMOVE },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(30), mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 20);
    }
  });

  test("LIST_INSERT inserts element at index", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.DUP },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.LIST_INSERT },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.LIST_GET },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(30), mkNumberValue(1), mkNumberValue(20)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 20);
    }
  });

  test("LIST_SWAP swaps elements at two indices", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.LIST_PUSH },
          { op: Op.DUP },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.PUSH_CONST_VAL, a: 4 },
          { op: Op.LIST_SWAP },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.LIST_GET },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(30), mkNumberValue(0), mkNumberValue(2)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 30);
    }
  });

  test("LIST_SWAP is void (does not push a result)", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.LIST_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.LIST_PUSH },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.LIST_PUSH },
          { op: Op.DUP },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.PUSH_CONST_VAL, a: 3 },
          { op: Op.LIST_SWAP },
          { op: Op.LIST_LEN },
          { op: Op.RET },
        ]),
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(0), mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 2);
    }
  });
});

// ---- Map operations ----

describe("VM -- map operations", () => {
  test("MAP_NEW, MAP_SET, MAP_GET", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.MAP_NEW }, // 0: push empty map
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 1: push key "foo"
          { op: Op.PUSH_CONST_VAL, a: 1 }, // 2: push value 99
          { op: Op.MAP_SET }, // 3: map.set("foo", 99)
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 4: push key "foo"
          { op: Op.MAP_GET }, // 5: push map.get("foo")
          { op: Op.RET },
        ]),
      ],
      [mkStringValue("foo"), mkNumberValue(99)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 99);
    }
  });

  test("MAP_HAS returns boolean", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.MAP_NEW },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.MAP_SET },
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.MAP_HAS },
          { op: Op.RET },
        ]),
      ],
      [mkStringValue("key"), mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal(result.result!.t, NativeType.Boolean);
      assert.equal((result.result as { v: boolean }).v, true);
    }
  });
});

// ---- WHEN/DO boundaries ----

describe("VM -- WHEN/DO boundaries", () => {
  test("WHEN_END skips DO when falsy", () => {
    // WHEN_START, push false, WHEN_END(skip to 6), DO_START, push 999, DO_END, push nil, RET
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.WHEN_START }, // 0
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 1: push false
          { op: Op.WHEN_END, a: 5 }, // 2: if falsy, JMP to pc 2+5 = 7
          { op: Op.DO_START }, // 3
          { op: Op.PUSH_CONST_VAL, a: 2 }, // 4: push 999 (should be skipped)
          { op: Op.POP }, // 5: pop 999
          { op: Op.DO_END }, // 6
          { op: Op.PUSH_CONST_VAL, a: 1 }, // 7: push nil (end label)
          { op: Op.RET }, // 8
        ]),
      ],
      [FALSE_VALUE, NIL_VALUE, mkNumberValue(999)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      // Should return NIL (skipped the DO section)
      assert.equal(result.result!.t, NativeType.Nil);
    }
  });

  test("WHEN_END continues to DO when truthy", () => {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.WHEN_START }, // 0
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 1: push true
          { op: Op.WHEN_END, a: 5 }, // 2: if truthy, continue to 3
          { op: Op.DO_START }, // 3
          { op: Op.PUSH_CONST_VAL, a: 1 }, // 4: push 42
          { op: Op.DO_END }, // 5
          // No POP needed -- 42 is on stack
          // Normally the compiler emits endLabel + pushConst NIL + RET
          // but for this test, just ret with the 42 on stack
          { op: Op.RET }, // 6
        ]),
      ],
      [TRUE_VALUE, mkNumberValue(42)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 42);
    }
  });

  /**
   * Runs a WHEN section whose value is not-a-number, closed by `gate`, and
   * returns what the rule returned: 42 when the gate fired, nil when it skipped.
   */
  function runNotANumberWhen(gate: Op): Value | undefined {
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.WHEN_START }, // 0
          { op: Op.PUSH_CONST_VAL, a: 0 }, // 1: push not-a-number
          { op: gate, a: 4 }, // 2: on a skip, JMP to pc 2+4 = 6
          { op: Op.DO_START }, // 3
          { op: Op.PUSH_CONST_VAL, a: 1 }, // 4: push 42
          { op: Op.RET }, // 5: return 42
          { op: Op.PUSH_CONST_VAL, a: 2 }, // 6: push nil (end label)
          { op: Op.RET }, // 7
        ]),
      ],
      [mkNumberValue(Number.NaN), mkNumberValue(42), NIL_VALUE]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;
    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    return result.status === VmStatus.DONE ? result.result : undefined;
  }

  test("WHEN_END skips DO when the WHEN value is not-a-number", () => {
    assert.equal(runNotANumberWhen(Op.WHEN_END)?.t, NativeType.Nil);
  });

  test("WHEN_END_PRESENT continues to DO when the WHEN value is not-a-number", () => {
    assert.deepEqual(runNotANumberWhen(Op.WHEN_END_PRESENT), mkNumberValue(42));
  });
});

// ---- Type check ----

describe("VM -- type check", () => {
  test("TYPE_CHECK with NativeType.Number on NumberValue pushes TRUE_VALUE", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.TYPE_CHECK, a: NativeType.Number }, { op: Op.RET }])],
      [mkNumberValue(42)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.deepStrictEqual(result.result, TRUE_VALUE);
    }
  });

  test("TYPE_CHECK with NativeType.Number on StringValue pushes FALSE_VALUE", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.TYPE_CHECK, a: NativeType.Number }, { op: Op.RET }])],
      [mkStringValue("hello")]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.deepStrictEqual(result.result, FALSE_VALUE);
    }
  });

  test("TYPE_CHECK with NativeType.Nil on NIL_VALUE pushes TRUE_VALUE", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.TYPE_CHECK, a: NativeType.Nil }, { op: Op.RET }])],
      [NIL_VALUE]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.deepStrictEqual(result.result, TRUE_VALUE);
    }
  });

  test("TYPE_CHECK with NativeType.String on StringValue pushes TRUE_VALUE", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.TYPE_CHECK, a: NativeType.String }, { op: Op.RET }])],
      [mkStringValue("hello")]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.deepStrictEqual(result.result, TRUE_VALUE);
    }
  });

  test("TYPE_CHECK with NativeType.Boolean on BooleanValue pushes TRUE_VALUE", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.TYPE_CHECK, a: NativeType.Boolean }, { op: Op.RET }])],
      [TRUE_VALUE]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.deepStrictEqual(result.result, TRUE_VALUE);
    }
  });

  test("TYPE_CHECK with NativeType.Boolean on NumberValue pushes FALSE_VALUE", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.TYPE_CHECK, a: NativeType.Boolean }, { op: Op.RET }])],
      [mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.deepStrictEqual(result.result, FALSE_VALUE);
    }
  });
});

// ---- CALL_INDIRECT ----

describe("VM -- CALL_INDIRECT", () => {
  test("CALL_INDIRECT calls function by FunctionValue on stack", () => {
    // func 0: push FunctionValue(1), CALL_INDIRECT 0 args, RET
    // func 1: push 42, RET
    const prog = mkProgram(
      [
        mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.CALL_INDIRECT, a: 0 }, { op: Op.RET }]),
        mkFunc([{ op: Op.PUSH_CONST_VAL, a: 1 }, { op: Op.RET }]),
      ],
      [mkFunctionValue(1), mkNumberValue(42)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 42);
    }
  });

  test("CALL_INDIRECT with arguments", () => {
    // func 0: push FunctionValue(1), push 10, push 20, CALL_INDIRECT argc=2, RET
    // func 1 (2 params): LOAD_LOCAL 0, LOAD_LOCAL 1, add via return of local 1
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.CALL_INDIRECT, a: 2 },
          { op: Op.RET },
        ]),
        {
          code: List.from([{ op: Op.LOAD_LOCAL, a: 1 }, { op: Op.RET }]),
          numParams: 2,
          numLocals: 2,
          name: "callee",
        },
      ],
      [mkFunctionValue(1), mkNumberValue(10), mkNumberValue(20)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 20);
    }
  });

  test("CALL_INDIRECT with non-FunctionValue throws", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.CALL_INDIRECT, a: 0 }, { op: Op.RET }])],
      [mkNumberValue(42)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
  });

  test("FunctionValue can be created with mkFunctionValue", () => {
    const fv = mkFunctionValue(42);
    assert.equal(fv.t, NativeType.Function);
    assert.equal(fv.funcId, 42);
  });

  test("isFunctionValue type guard works", () => {
    const fv = mkFunctionValue(7);
    assert.ok(isFunctionValue(fv));
    assert.ok(!isFunctionValue(mkNumberValue(7)));
  });

  test("deepCopyValue returns FunctionValue as-is", () => {
    // FunctionValues are immutable; STORE_VAR_SLOT deep-copies, so test that
    // storing a FunctionValue via STORE_VAR_SLOT and loading it back works
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.STORE_VAR_SLOT, a: 0 },
          { op: Op.LOAD_VAR_SLOT, a: 0 },
          { op: Op.RET },
        ]),
      ],
      [mkFunctionValue(0)],
      ["myFunc"]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.ok(isFunctionValue(result.result!));
      assert.equal((result.result as { funcId: number }).funcId, 0);
    }
  });
});

// ---- CALL_INDIRECT_ARGS ----

describe("VM -- CALL_INDIRECT_ARGS", () => {
  test("truncates extra args when callee has fewer params", () => {
    // func 0: push FunctionValue(1), push 10, push 20, CALL_INDIRECT_ARGS argc=2, RET
    // func 1 (1 param): LOAD_LOCAL 0, RET -- only uses first arg
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.CALL_INDIRECT_ARGS, a: 2 },
          { op: Op.RET },
        ]),
        {
          code: List.from([{ op: Op.LOAD_LOCAL, a: 0 }, { op: Op.RET }]),
          numParams: 1,
          numLocals: 1,
          name: "callee",
        },
      ],
      [mkFunctionValue(1), mkNumberValue(10), mkNumberValue(20)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 10);
    }
  });

  test("pads with nil when callee has more params than provided", () => {
    // func 0: push FunctionValue(1), push 10, CALL_INDIRECT_ARGS argc=1, RET
    // func 1 (2 params): LOAD_LOCAL 1, RET -- returns second param (should be nil)
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.CALL_INDIRECT_ARGS, a: 1 },
          { op: Op.RET },
        ]),
        {
          code: List.from([{ op: Op.LOAD_LOCAL, a: 1 }, { op: Op.RET }]),
          numParams: 2,
          numLocals: 2,
          name: "callee",
        },
      ],
      [mkFunctionValue(1), mkNumberValue(10)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal(result.result!.t, NativeType.Nil);
    }
  });

  test("exact match works like CALL_INDIRECT", () => {
    // func 0: push FunctionValue(1), push 10, push 20, CALL_INDIRECT_ARGS argc=2, RET
    // func 1 (2 params): LOAD_LOCAL 1, RET
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.CALL_INDIRECT_ARGS, a: 2 },
          { op: Op.RET },
        ]),
        {
          code: List.from([{ op: Op.LOAD_LOCAL, a: 1 }, { op: Op.RET }]),
          numParams: 2,
          numLocals: 2,
          name: "callee",
        },
      ],
      [mkFunctionValue(1), mkNumberValue(10), mkNumberValue(20)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as { v: number }).v, 20);
    }
  });
});

// ---- MAKE_CLOSURE / LOAD_CAPTURE ----

describe("VM -- MAKE_CLOSURE and LOAD_CAPTURE", () => {
  test("MAKE_CLOSURE creates a FunctionValue with captures", () => {
    // func 0: push 42, MAKE_CLOSURE(funcId=1, captureCount=1), RET
    // The result should be a FunctionValue with captures
    const prog = mkProgram(
      [
        mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.MAKE_CLOSURE, a: 1, b: 1 }, { op: Op.RET }]),
        mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }]),
      ],
      [mkNumberValue(42)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.ok(isFunctionValue(result.result!));
      const fv = result.result as FunctionValue;
      assert.equal(fv.funcId, 1);
      assert.ok(fv.captures);
      assert.equal(fv.captures!.size(), 1);
      assert.equal((fv.captures!.get(0) as NumberValue).v, 42);
    }
  });

  test("LOAD_CAPTURE reads captured value inside closure", () => {
    // func 0: push 99, MAKE_CLOSURE(funcId=1, captureCount=1), CALL_INDIRECT(0), RET
    // func 1: LOAD_CAPTURE(0), RET
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.MAKE_CLOSURE, a: 1, b: 1 },
          { op: Op.CALL_INDIRECT, a: 0 },
          { op: Op.RET },
        ]),
        mkFunc([{ op: Op.LOAD_CAPTURE, a: 0 }, { op: Op.RET }]),
      ],
      [mkNumberValue(99)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 99);
    }
  });

  test("CALL_INDIRECT on closure attaches captures to frame", () => {
    // func 0: push 10, push 20, MAKE_CLOSURE(funcId=1, captureCount=2), push 5, CALL_INDIRECT(1), RET
    // func 1(1 param): LOAD_LOCAL(0) + LOAD_CAPTURE(0) + LOAD_CAPTURE(1) -- return capture 1
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.PUSH_CONST_VAL, a: 1 },
          { op: Op.MAKE_CLOSURE, a: 1, b: 2 },
          { op: Op.PUSH_CONST_VAL, a: 2 },
          { op: Op.CALL_INDIRECT, a: 1 },
          { op: Op.RET },
        ]),
        {
          code: List.from([{ op: Op.LOAD_CAPTURE, a: 1 }, { op: Op.RET }]),
          numParams: 1,
          numLocals: 1,
          name: "closure",
        },
      ],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(5)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 20);
    }
  });

  test("capture-by-value: modifying variable after closure creation does not affect closure", () => {
    // func 0: push 100, STORE_LOCAL(0), LOAD_LOCAL(0), MAKE_CLOSURE(funcId=1, 1),
    //         push 200, STORE_LOCAL(0),  -- modify the variable
    //         CALL_INDIRECT(0), RET
    // func 1: LOAD_CAPTURE(0), RET  -- should return 100, not 200
    const prog = mkProgram(
      [
        {
          code: List.from([
            { op: Op.PUSH_CONST_VAL, a: 0 },
            { op: Op.STORE_LOCAL, a: 0 },
            { op: Op.LOAD_LOCAL, a: 0 },
            { op: Op.MAKE_CLOSURE, a: 1, b: 1 },
            { op: Op.PUSH_CONST_VAL, a: 1 },
            { op: Op.STORE_LOCAL, a: 0 },
            { op: Op.CALL_INDIRECT, a: 0 },
            { op: Op.RET },
          ]),
          numParams: 0,
          numLocals: 1,
          name: "outer",
        },
        mkFunc([{ op: Op.LOAD_CAPTURE, a: 0 }, { op: Op.RET }]),
      ],
      [mkNumberValue(100), mkNumberValue(200)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 100);
    }
  });

  test("LOAD_CAPTURE out of bounds faults", () => {
    // func 0: MAKE_CLOSURE with 0 captures, call it
    // func 1: try LOAD_CAPTURE(0) when no captures
    const prog = mkProgram(
      [
        mkFunc([{ op: Op.MAKE_CLOSURE, a: 1, b: 0 }, { op: Op.CALL_INDIRECT, a: 0 }, { op: Op.RET }]),
        mkFunc([{ op: Op.LOAD_CAPTURE, a: 0 }, { op: Op.RET }]),
      ],
      []
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
  });
});

// ---- FiberScheduler ----

describe("FiberScheduler", () => {
  test("spawn creates a runnable fiber and tick executes it", () => {
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }])], [NIL_VALUE]);
    const vm = new VM(prog, toVmServices(services));
    const scheduler = new FiberScheduler(vm, { defaultBudget: 1000, autoGcHandles: true });

    const fiberId = scheduler.spawn(0, List.empty(), mkCtx());
    const fiber = scheduler.getFiber(fiberId);
    assert.ok(fiber !== undefined);
    assert.equal(fiber!.state, FiberState.RUNNABLE);

    const executed = scheduler.tick();
    assert.ok(executed >= 1);
    assert.equal(fiber!.state, FiberState.DONE);
  });

  test("cancel transitions fiber to CANCELLED", () => {
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.POP }, { op: Op.JMP, a: -2 }])],
      [NIL_VALUE]
    );
    const vm = new VM(prog, toVmServices(services));
    const scheduler = new FiberScheduler(vm, { defaultBudget: 1000, autoGcHandles: true });

    const fiberId = scheduler.spawn(0, List.empty(), mkCtx());
    scheduler.cancel(fiberId);

    const fiber = scheduler.getFiber(fiberId);
    assert.equal(fiber!.state, FiberState.CANCELLED);
  });

  test("gc removes completed/faulted/cancelled fibers", () => {
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }])], [NIL_VALUE]);
    const vm = new VM(prog, toVmServices(services));
    const scheduler = new FiberScheduler(vm, { defaultBudget: 1000, autoGcHandles: true });

    scheduler.spawn(0, List.empty(), mkCtx());
    scheduler.spawn(0, List.empty(), mkCtx());
    scheduler.tick();

    const stats = scheduler.getStats();
    assert.equal(stats.doneFibers, 2);

    const removed = scheduler.gc();
    assert.equal(removed, 2);

    const statsAfter = scheduler.getStats();
    assert.equal(statsAfter.totalFibers, 0);
  });

  test("scheduler resumes fiber when handle resolves", () => {
    const handles = new HandleTable(100);
    const hid = handles.createPending();

    const handleValue: Value = { t: "handle" as const, id: hid };
    const prog = mkProgram(
      [mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.AWAIT }, { op: Op.RET }])],
      [handleValue]
    );

    const vm = new VM(prog, toVmServices(services), { handles });
    const scheduler = new FiberScheduler(vm, { defaultBudget: 1000, autoGcHandles: true });

    const fiberId = scheduler.spawn(0, List.empty(), mkCtx());
    scheduler.tick();

    const fiber = scheduler.getFiber(fiberId);
    assert.equal(fiber!.state, FiberState.WAITING);

    // Resolve the handle -- this should trigger onHandleCompleted and resume the fiber
    handles.resolve(hid, mkNumberValue(77));

    // Tick again to run the resumed fiber
    scheduler.tick();

    assert.equal(fiber!.state, FiberState.DONE);
  });
});

// ---- HandleTable ----

describe("HandleTable", () => {
  test("createPending, resolve, get", () => {
    const table = new HandleTable(10);
    const id = table.createPending();
    const h = table.get(id);

    assert.ok(h !== undefined);
    assert.equal(h!.state, HandleState.PENDING);

    table.resolve(id, mkNumberValue(42));
    assert.equal(h!.state, HandleState.RESOLVED);
    assert.equal((h!.result as { v: number }).v, 42);
  });

  test("reject sets state and error", () => {
    const table = new HandleTable(10);
    const id = table.createPending();

    table.reject(id, { code: ErrorCode.HostError, message: "fail" });
    const h = table.get(id)!;
    assert.equal(h.state, HandleState.REJECTED);
    assert.equal(h.error!.message, "fail");
  });

  test("cancel sets state", () => {
    const table = new HandleTable(10);
    const id = table.createPending();

    table.cancel(id);
    const h = table.get(id)!;
    assert.equal(h.state, HandleState.CANCELLED);
  });

  test("gc removes non-pending handles with no waiters", () => {
    const table = new HandleTable(10);
    const id1 = table.createPending();
    const id2 = table.createPending();

    table.resolve(id1, NIL_VALUE);
    // id2 still pending

    const removed = table.gc();
    assert.equal(removed, 1);
    assert.ok(table.get(id1) === undefined);
    assert.ok(table.get(id2) !== undefined);
  });
});

// ---- Error code names ----

describe("ErrorCode", () => {
  test("errorCodeName matches the prior string-tag form", () => {
    assert.equal(errorCodeName(ErrorCode.Timeout), "Timeout");
    assert.equal(errorCodeName(ErrorCode.Cancelled), "Cancelled");
    assert.equal(errorCodeName(ErrorCode.HostError), "HostError");
    assert.equal(errorCodeName(ErrorCode.ScriptError), "ScriptError");
    assert.equal(errorCodeName(ErrorCode.StackOverflow), "StackOverflow");
    assert.equal(errorCodeName(ErrorCode.StackUnderflow), "StackUnderflow");
  });
});

// ---- Capacity overflow surfaces as ErrorCode.StackOverflow ----

describe("VM -- overflow faults", () => {
  test("operand stack overflow surfaces as ErrorCode.StackOverflow", () => {
    // Tight loop that pushes a constant forever. PUSH_CONST advances pc to 1,
    // then JMP -1 returns pc to 0, looping the push without ever popping.
    const prog = mkProgram(
      [
        mkFunc([
          { op: Op.PUSH_CONST_VAL, a: 0 },
          { op: Op.JMP, a: -1 },
        ]),
      ],
      [mkNumberValue(1)]
    );
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100), maxStackSize: 8 });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 1000;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.StackOverflow);
    }
  });

  test("frame depth overflow surfaces as ErrorCode.StackOverflow", () => {
    // Function 0 recurses into itself unconditionally, exhausting maxFrameDepth.
    const prog = mkProgram([mkFunc([{ op: Op.CALL, a: 0, b: 0 }, { op: Op.RET }])]);
    const vm = new VM(prog, toVmServices(services), {
      handles: new HandleTable(100),
      maxFrameDepth: 8,
      maxStackSize: 1024,
    });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 1000;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.StackOverflow);
    }
  });

  test("handler stack overflow surfaces as ErrorCode.StackOverflow", () => {
    // Tight loop pushing TRY frames without END_TRY: TRY advances pc by 1,
    // JMP -2 returns pc to 0, looping handler installation.
    const prog = mkProgram([
      mkFunc([
        { op: Op.TRY, a: 10 },
        { op: Op.JMP, a: -1 },
      ]),
    ]);
    const vm = new VM(prog, toVmServices(services), { handles: new HandleTable(100), maxHandlers: 8 });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 1000;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.StackOverflow);
    }
  });

  test("HandleTable.createPending throws OverflowError when full", () => {
    const handles = new HandleTable(2);
    handles.createPending();
    handles.createPending();
    let caught: unknown;
    try {
      handles.createPending();
    } catch (e) {
      caught = e;
    }
    assert.ok(isOverflowError(caught), "expected OverflowError to be thrown");
  });

  test("operand stack underflow surfaces as ErrorCode.StackUnderflow", () => {
    // POP on an empty operand stack: malformed bytecode that hits the
    // pop() underflow guard.
    const prog = mkProgram([mkFunc([{ op: Op.POP }, { op: Op.RET }])]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 100;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.FAULT);
    if (result.status === VmStatus.FAULT) {
      assert.equal(result.error.code, ErrorCode.StackUnderflow);
    }
  });
});

// ---- Operator monomorphization ----

/**
 * Build a BrainServices that wraps `services.runtime.types` with a Proxy that increments
 * `counter.n` for every property access (including method calls). Used to assert
 * that the dispatch hot path does not consult the type registry for primitive
 * arithmetic.
 */
function makeServicesWithTypeAccessCounter(base: BrainServices, counter: { n: number }): BrainServices {
  const countingTypes = new Proxy(base.runtime.types, {
    get(target, prop, receiver) {
      counter.n++;
      return Reflect.get(target, prop, receiver);
    },
  });
  return new BrainServices({
    runtime: {
      types: countingTypes,
      functions: base.runtime.functions,
      operatorTable: base.runtime.operatorTable,
      actions: base.runtime.actions,
    },
    edit: base.edit,
    shared: base.shared,
    app: base.app,
  });
}

describe("VM -- operator monomorphization", () => {
  test("primitive number arithmetic does not consult ITypeRegistry on the dispatch hot path", () => {
    const resolved = services.edit.operatorOverloads.resolve(CoreOpId.Add, [CoreTypeIds.Number, CoreTypeIds.Number]);
    assert.ok(resolved !== undefined, "add(number, number) overload must be registered");
    const addFnId = resolved!.overload.fnEntry!.id;

    // Tight number-heavy loop: 1000 iterations of `1 + 1` via HOST_CALL.
    const ITER = 1000;
    const code: Instr[] = [];
    for (let i = 0; i < ITER; i++) {
      code.push({ op: Op.PUSH_CONST_VAL, a: 0 });
      code.push({ op: Op.PUSH_CONST_VAL, a: 0 });
      code.push({ op: Op.HOST_CALL, a: addFnId, b: 2, c: 0 });
      code.push({ op: Op.POP });
    }
    code.push({ op: Op.PUSH_CONST_VAL, a: 0 });
    code.push({ op: Op.RET });

    const prog = mkProgram([mkFunc(code)], [mkNumberValue(1)]);

    const counter = { n: 0 };
    const countedServices = makeServicesWithTypeAccessCounter(services, counter);
    const vm = new VM(prog, toVmServices(countedServices));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = ITER * 4 + 10;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    assert.equal(counter.n, 0, `expected 0 ITypeRegistry accesses during primitive arithmetic, got ${counter.n}`);
  });

  test("counter wrapper observes type-registry access (positive control)", () => {
    // Positive control: directly invoking a method on the wrapped registry must
    // increment the counter, ensuring the previous test's zero count is meaningful.
    const counter = { n: 0 };
    const countedServices = makeServicesWithTypeAccessCounter(services, counter);
    countedServices.runtime.types.get(CoreTypeIds.Number);
    assert.ok(counter.n > 0, "counter must observe registry access");
  });
});

// ---- Slot-keyed variable dispatch ----

describe("VM -- slot-keyed variable dispatch", () => {
  test("LOAD_VAR_SLOT / STORE_VAR_SLOT do not call name-keyed getVariable / setVariable", () => {
    const slots = List.empty<Value>();
    const counter = { name: 0, slot: 0 };
    const counterServices = __test__createPlatformServices({
      brainVars: {
        getByName: () => {
          counter.name++;
          return NIL_VALUE;
        },
        setByName: () => {
          counter.name++;
        },
        clearByName: () => {
          counter.name++;
        },
      },
    });
    const ctx: ExecutionContext = {
      services: counterServices,
      getVariableBySlot: (slotId: number) => {
        counter.slot++;
        return slots.at(slotId) ?? NIL_VALUE;
      },
      setVariableBySlot: (slotId: number, value: Value) => {
        counter.slot++;
        while (slots.size() <= slotId) slots.push(NIL_VALUE);
        slots.set(slotId, value);
      },
      getSystemVarBySlot: () => NIL_VALUE,
      setSystemVarBySlot: () => {},
      time: 0,
      dt: 0,
      currentTick: 0,
    };

    const ITER = 200;
    const code: Instr[] = [];
    for (let i = 0; i < ITER; i++) {
      code.push({ op: Op.PUSH_CONST_VAL, a: 0 });
      code.push({ op: Op.STORE_VAR_SLOT, a: 0 });
      code.push({ op: Op.LOAD_VAR_SLOT, a: 0 });
      code.push({ op: Op.POP });
    }
    code.push({ op: Op.PUSH_CONST_VAL, a: 0 });
    code.push({ op: Op.RET });

    const prog = mkProgram([mkFunc(code)], [mkNumberValue(7)], ["x"]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), ctx);
    fiber.instrBudget = ITER * 5 + 10;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    assert.equal(counter.name, 0, `expected 0 name-keyed accesses during slot dispatch, got ${counter.name}`);
    assert.equal(counter.slot, ITER * 2, "every LOAD_VAR_SLOT / STORE_VAR_SLOT should call the slot-keyed accessors");
  });
});

// ---- V4.1: New host-call ABI ----

describe("VM -- V4.1 host-call ABI (positional Sublist / owned snapshot)", () => {
  test("HOST_CALL allocates no MapValue / ValueDict across N synchronous host calls", () => {
    // Register a sync host that reads slot 0 / slot 1 and returns slot0 + slot1.
    const callDef = mkCallDef({
      type: "seq",
      items: [
        { type: "arg", tileId: "addArgs.lhs", name: "lhs", required: true },
        { type: "arg", tileId: "addArgs.rhs", name: "rhs", required: true },
      ],
    });
    const fnEntry = services.runtime.functions.register(
      4002,
      "$$test_v4_1_add",
      false,
      {
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
          const a = args.get(0) as NumberValue;
          const b = args.get(1) as NumberValue;
          return mkNumberValue(a.v + b.v);
        },
      },
      callDef
    );

    // Spy on MapValue/ValueDict construction by patching ValueDict's
    // prototype constructor via a counter wrapper.
    const allocCounts = { dict: 0 };
    const origCtor = ValueDict.prototype.constructor;
    function PatchedValueDict(this: ValueDict) {
      allocCounts.dict++;
      // Forward to the original constructor.
      Reflect.apply(origCtor, this, []);
    }
    Object.setPrototypeOf(PatchedValueDict.prototype, ValueDict.prototype);

    const ITER = 100;
    const code: Instr[] = [];
    // Push N=2 NIL fillers, fill slot 0 and slot 1, HOST_CALL, POP result.
    for (let i = 0; i < ITER; i++) {
      code.push({ op: Op.PUSH_CONST_VAL, a: 1 }); // NIL filler slot 0
      code.push({ op: Op.PUSH_CONST_VAL, a: 1 }); // NIL filler slot 1
      code.push({ op: Op.PUSH_CONST_VAL, a: 0 }); // operand for slot 0
      code.push({ op: Op.STACK_SET_REL, a: 1 });
      code.push({ op: Op.PUSH_CONST_VAL, a: 0 }); // operand for slot 1
      code.push({ op: Op.STACK_SET_REL, a: 0 });
      code.push({ op: Op.HOST_CALL, a: fnEntry.id, b: 2, c: 0 });
      code.push({ op: Op.POP });
    }
    code.push({ op: Op.PUSH_CONST_VAL, a: 0 });
    code.push({ op: Op.RET });

    const prog = mkProgram([mkFunc(code)], [mkNumberValue(3), NIL_VALUE]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = ITER * 8 + 10;

    // Reset counter and install the patched ValueDict for the run.
    allocCounts.dict = 0;
    const beforeProto = ValueDict.prototype.constructor;
    ValueDict.prototype.constructor = PatchedValueDict as never;

    let result: ReturnType<typeof vm.runFiber>;
    try {
      result = vm.runFiber(fiber, mkSchedulerCallbacks());
    } finally {
      ValueDict.prototype.constructor = beforeProto;
      services.runtime.functions.unregister("$$test_v4_1_add");
    }

    assert.equal(result.status, VmStatus.DONE);
    assert.equal(
      allocCounts.dict,
      0,
      `expected 0 ValueDict allocations across ${ITER} sync host calls, got ${allocCounts.dict}`
    );
  });

  test("HostAsyncFn receives an owned snapshot that survives operand-stack reuse", () => {
    let captured: { args: ReadonlyList<Value>; handleId: number } | undefined;
    const callDef = mkCallDef({
      type: "seq",
      items: [
        { type: "arg", tileId: "asyncCapture.a", name: "a", required: true },
        { type: "arg", tileId: "asyncCapture.b", name: "b", required: true },
      ],
    });
    const fnEntry = services.runtime.functions.register(
      4003,
      "$$test_v4_1_async_capture",
      true,
      {
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle) => {
          captured = { args, handleId: handle.id };
        },
      },
      callDef
    );

    const code: Instr[] = [
      // Open 2-wide buffer for HOST_CALL_ASYNC, fill with 7 and 11.
      { op: Op.PUSH_CONST_VAL, a: 1 }, // NIL filler
      { op: Op.PUSH_CONST_VAL, a: 1 }, // NIL filler
      { op: Op.PUSH_CONST_VAL, a: 0 }, // 7
      { op: Op.STACK_SET_REL, a: 1 },
      { op: Op.PUSH_CONST_VAL, a: 2 }, // 11
      { op: Op.STACK_SET_REL, a: 0 },
      { op: Op.HOST_CALL_ASYNC, a: fnEntry.id, b: 2, c: 0 },
      // After the host call returns, scribble on the operand stack to
      // ensure the async snapshot does not alias the live vstack.
      { op: Op.POP }, // discard the handle pushed by HOST_CALL_ASYNC
      { op: Op.PUSH_CONST_VAL, a: 0 },
      { op: Op.PUSH_CONST_VAL, a: 0 },
      { op: Op.POP },
      { op: Op.POP },
      { op: Op.PUSH_CONST_VAL, a: 1 },
      { op: Op.RET },
    ];

    const prog = mkProgram([mkFunc(code)], [mkNumberValue(7), NIL_VALUE, mkNumberValue(11)]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 50;

    let result: ReturnType<typeof vm.runFiber>;
    try {
      result = vm.runFiber(fiber, mkSchedulerCallbacks());
    } finally {
      services.runtime.functions.unregister("$$test_v4_1_async_capture");
    }

    assert.equal(result.status, VmStatus.DONE);
    assert.ok(captured, "async host should have been invoked");
    // Even after the operand stack has been reused, the captured args
    // still report the original values.
    assert.equal(captured!.args.size(), 2);
    assert.equal((captured!.args.get(0) as NumberValue).v, 7);
    assert.equal((captured!.args.get(1) as NumberValue).v, 11);
  });

  test("STACK_SET_REL writes pop-then-set to vstack[top - d]", () => {
    // Stack: [10, 20, 30, 40] (deepest..top). After
    // STACK_SET_REL 2: pop 40, write to vstack[top - 2] = vstack[0].
    // Result: [40, 20, 30].
    const code: Instr[] = [
      { op: Op.PUSH_CONST_VAL, a: 0 }, // 10
      { op: Op.PUSH_CONST_VAL, a: 1 }, // 20
      { op: Op.PUSH_CONST_VAL, a: 2 }, // 30
      { op: Op.PUSH_CONST_VAL, a: 3 }, // 40
      { op: Op.STACK_SET_REL, a: 2 },
      // Stack: [40, 20, 30]. Pop the top three to confirm.
      { op: Op.POP }, // 30
      { op: Op.POP }, // 20
      { op: Op.RET }, // returns 40
    ];

    const prog = mkProgram(
      [mkFunc(code)],
      [mkNumberValue(10), mkNumberValue(20), mkNumberValue(30), mkNumberValue(40)]
    );
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 50;

    const result = vm.runFiber(fiber, mkSchedulerCallbacks());
    assert.equal(result.status, VmStatus.DONE);
    if (result.status === VmStatus.DONE) {
      assert.equal((result.result as NumberValue).v, 40);
    }
  });

  test("slot-keyed access: supplied vs unsupplied slots resolve correctly", () => {
    // 4-slot host fn: tiles "spy.s0".."spy.s3". Test sparse supply
    // (slot 0 and slot 3 only).
    const callDef = mkCallDef({
      type: "seq",
      items: [
        { type: "arg", tileId: "spy.s0", name: "s0" },
        { type: "arg", tileId: "spy.s1", name: "s1" },
        { type: "arg", tileId: "spy.s2", name: "s2" },
        { type: "arg", tileId: "spy.s3", name: "s3" },
      ],
    });
    let observed: List<Value> | undefined;
    const fnEntry = services.runtime.functions.register(
      4004,
      "$$test_v4_1_spy",
      false,
      {
        // Sync hosts must read into locals before returning -- the
        // sublist view aliases the operand stack which is popped on the
        // way back out. Snapshot here so the test can assert post-call.
        exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
          const snap = List.empty<Value>();
          for (let i = 0; i < args.size(); i++) snap.push(args.get(i));
          observed = snap;
          return NIL_VALUE;
        },
      },
      callDef
    );

    // Buffer width N=4. Supply slot 0 = 100, slot 3 = 300; slots 1, 2 stay NIL.
    const code: Instr[] = [
      { op: Op.PUSH_CONST_VAL, a: 1 }, // NIL slot 0
      { op: Op.PUSH_CONST_VAL, a: 1 }, // NIL slot 1
      { op: Op.PUSH_CONST_VAL, a: 1 }, // NIL slot 2
      { op: Op.PUSH_CONST_VAL, a: 1 }, // NIL slot 3
      // Slot 0 (s0): d = N-1-0 = 3
      { op: Op.PUSH_CONST_VAL, a: 0 }, // 100
      { op: Op.STACK_SET_REL, a: 3 },
      // Slot 3 (s3): d = N-1-3 = 0
      { op: Op.PUSH_CONST_VAL, a: 2 }, // 300
      { op: Op.STACK_SET_REL, a: 0 },
      { op: Op.HOST_CALL, a: fnEntry.id, b: 4, c: 0 },
      { op: Op.RET },
    ];

    const prog = mkProgram([mkFunc(code)], [mkNumberValue(100), NIL_VALUE, mkNumberValue(300)]);
    const vm = new VM(prog, toVmServices(services));
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 50;

    let result: ReturnType<typeof vm.runFiber>;
    try {
      result = vm.runFiber(fiber, mkSchedulerCallbacks());
    } finally {
      services.runtime.functions.unregister("$$test_v4_1_spy");
    }
    assert.equal(result.status, VmStatus.DONE);
    assert.ok(observed);

    // Slot 0 supplied -> 100; slot 3 supplied -> 300; slots 1,2 NIL.
    assert.equal(observed!.size(), 4);
    assert.equal((observed!.get(0) as NumberValue).v, 100);
    assert.equal(observed!.get(1).t, NativeType.Nil, "slot 1 must be NIL");
    assert.equal(observed!.get(2).t, NativeType.Nil, "slot 2 must be NIL");
    assert.equal((observed!.get(3) as NumberValue).v, 300);
  });
});

// ---- VMEvents passivity ----

describe("VM -- VMEvents passivity", () => {
  test("event observer does not affect fiber execution outcome", () => {
    const prog = mkProgram([mkFunc([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }])], [mkNumberValue(42)]);

    // Run without observer
    const vm1 = new VM(prog, toVmServices(services));
    const fiber1 = vm1.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber1.instrBudget = 100;
    const result1 = vm1.runFiber(fiber1, mkSchedulerCallbacks());

    // Run with observer that records every call
    const donePayloads: FiberDoneEvent[] = [];
    const faultPayloads: FiberFaultEvent[] = [];
    const vm2 = new VM(prog, toVmServices(services), {
      events: {
        onFiberDone: (payload) => {
          donePayloads.push(payload);
        },
        onFiberFault: (payload) => {
          faultPayloads.push(payload);
        },
      },
    });
    const fiber2 = vm2.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber2.instrBudget = 100;
    const result2 = vm2.runFiber(fiber2, mkSchedulerCallbacks());

    // Final execution state must be identical
    assert.deepEqual(result1, result2);
    // Observer fired once for completion
    assert.equal(donePayloads.length, 1);
    assert.equal(donePayloads[0].fiberId, 1);
    assert.equal((donePayloads[0].retv as NumberValue).v, 42);
    assert.equal(faultPayloads.length, 0);
  });
});
