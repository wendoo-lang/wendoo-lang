import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext } from "@wendoo/core/runtime";
import {
  type BooleanValue,
  ContextTypeIds,
  CoreTypeIds,
  type EnumValue,
  HandleTable,
  isEnumValue,
  isListValue,
  isMapValue,
  isStructValue,
  type ListValue,
  type MapValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type Scheduler,
  type StringValue,
  type StructTypeDef,
  type StructValue,
  type Value,
  ValueDict,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { buildCallDef } from "./call-def-builder.js";
import { compileUserTile } from "./compile.js";
import { CompileDiagCode, LoweringDiagCode, ValidatorDiagCode } from "./diag-codes.js";
import { qualifiedClassName } from "./symbol-keys.js";
import type { UserAuthoredProgram } from "./types.js";

let services: BrainServices;

function toVmServices(b: BrainServices) {
  return __test__createPlatformServices({ runtime: { functions: b.runtime.functions, types: b.runtime.types } })
    .runtime;
}

function mkCtx(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    services: __test__createPlatformServices({
      runtime: { functions: services.runtime.functions, types: services.runtime.types },
    }),
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
    ...overrides,
  };
}

function mkScheduler(): Scheduler {
  return {
    onHandleCompleted: () => {},
    enqueueRunnable: () => {},
    getFiber: () => undefined,
  };
}

function mkArgsList(entries: Record<number, Value>): List<Value> {
  const args = List.empty<Value>();
  for (const [key, value] of Object.entries(entries)) {
    const idx = Number(key);
    while (args.size() <= idx) {
      args.push(NIL_VALUE);
    }
    args.set(idx, value);
  }
  return args;
}

function runActivation(prog: UserAuthoredProgram, handles: HandleTable, callsiteVars?: List<Value>): void {
  const runFn = (funcId: number): void => {
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, funcId, List.empty<Value>(), mkCtx());
    if (callsiteVars) {
      fiber.callsiteVars = callsiteVars;
    }
    fiber.instrBudget = 1000;
    const result = vm.runFiber(fiber, mkScheduler());
    assert.equal(result.status, VmStatus.DONE);
  };
  if (prog.initializerFuncId !== undefined) {
    runFn(prog.initializerFuncId);
  }
  if (prog.activationFuncId !== undefined) {
    runFn(prog.activationFuncId);
  }
}
describe("user-authored enum declarations", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("local enum member lowers to EnumValue and resolves a qualified output type", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Direction {
  Up = "north",
  Down = "south",
}

export default Sensor({
  name: "local-user-enum",
  onExecute(ctx: Context): Direction {
    return Direction.Up;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const typeId = mkTypeId(NativeType.Enum, qualifiedClassName(TEST_PROJECT_NAMESPACE, "/user-code.ts", "Direction"));
    assert.equal(prog.outputType, typeId);

    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, typeId);
      assert.equal(ev.v, "Up");
    }
  });

  test("local string enum supports equality and string conversion sites", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Direction {
  Up = "north",
  Down = "south",
}

function label(text: string): string {
  return text + "!";
}

export default Sensor({
  name: "local-string-enum-conversion",
  onExecute(ctx: Context): string {
    const same = Direction.Up === Direction.Up;
    if (!same) {
      return "bad";
    }
    // @ts-ignore testing runtime implicit string enum conversion
    return label(Direction.Down);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal(runResult.result!.t, NativeType.String);
      assert.equal((runResult.result as StringValue).v, "south!");
    }
  });

  test("local numeric enum works in numeric conversion sites", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Throttle {
  Idle = 0,
  Fast = 2,
}

export default Sensor({
  name: "local-numeric-enum",
  onExecute(ctx: Context): number {
    const speed = Throttle.Fast;
    // @ts-ignore testing runtime implicit numeric enum conversion
    const first: number = speed;
    // @ts-ignore testing runtime implicit numeric enum conversion
    const second: number = speed;
    return first + second;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 4);
    }
  });

  test("empty enum can be referenced as a type", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

enum Empty {}

export default Sensor({
  name: "empty-enum-type",
  onExecute(ctx: Context): boolean {
    let value: Empty | null = null;
    return value === null;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, true);
    }
  });
});

describe("enum value literals", () => {
  before(async () => {
    services = __test__createBrainServices();
    const types = services.runtime.types;
    const dirTypeId = mkTypeId(NativeType.Enum, "Direction");
    if (!types.get(dirTypeId)) {
      types.addEnumType("Direction", {
        atomId: 1024,
        symbols: List.from([
          { key: "north", label: "North", value: "north" },
          { key: "south", label: "South", value: "south" },
          { key: "east", label: "East", value: "east" },
          { key: "west", label: "West", value: "west" },
        ]),
        defaultKey: "north",
      });
    }
  });

  test("string literal with enum type annotation produces EnumValue", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, type Direction } from "wendoo";

export default Sensor({
  name: "enum-literal",
  onExecute(ctx: Context): Direction {
    const d: Direction = "north";
    return d;
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, mkTypeId(NativeType.Enum, "Direction"));
      assert.equal(ev.v, "north");
    }
  });

  test("enum value as function argument", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, type Direction } from "wendoo";

function identity(d: Direction): Direction {
  return d;
}

export default Sensor({
  name: "enum-arg",
  onExecute(ctx: Context): Direction {
    return identity("south");
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, mkTypeId(NativeType.Enum, "Direction"));
      assert.equal(ev.v, "south");
    }
  });

  test("enum value as return value", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, type Direction } from "wendoo";

export default Sensor({
  name: "enum-return",
  onExecute(ctx: Context): Direction {
    return "east";
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.ok(isEnumValue(runResult.result!), "expected EnumValue");
      const ev = runResult.result as EnumValue;
      assert.equal(ev.typeId, mkTypeId(NativeType.Enum, "Direction"));
      assert.equal(ev.v, "east");
    }
  });

  test("plain string literal without enum context produces StringValue", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "plain-string",
  onExecute(ctx: Context): string {
    return "hello";
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.String);
      assert.equal((runResult.result as StringValue).v, "hello");
    }
  });

  test("enum equality (===) returns true for matching values", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, type Direction } from "wendoo";

export default Sensor({
  name: "enum-eq-true",
  onExecute(ctx: Context): boolean {
    const a: Direction = "north";
    const b: Direction = "north";
    return a === b;
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, true);
    }
  });

  test("enum equality (===) returns false for different values", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, type Direction } from "wendoo";

function checkEqual(a: Direction, b: Direction): boolean {
  return a === b;
}

export default Sensor({
  name: "enum-eq-false",
  onExecute(ctx: Context): boolean {
    return checkEqual("north", "south");
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, false);
    }
  });

  test("enum inequality (!==) returns true for different values", () => {
    const ambientSource = buildAmbientDeclarations(services.runtime.types);
    const source = `
import { Sensor, type Context, type Direction } from "wendoo";

function checkNotEqual(a: Direction, b: Direction): boolean {
  return a !== b;
}

export default Sensor({
  name: "enum-neq",
  onExecute(ctx: Context): boolean {
    return checkNotEqual("north", "east");
  },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const fiber = vm.spawnFiber(1, 0, List.empty<Value>(), ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Boolean);
      assert.equal((runResult.result as BooleanValue).v, true);
    }
  });
});

/**
 * Limits of a key typed by an enum a host registers. User code sees such an enum as
 * the union of its keys, so TypeScript's own code uses the member's key as the name.
 */
describe("a computed key typed by an enum a host registers", () => {
  let ambientSource: string;

  before(() => {
    services = __test__createBrainServices();
    const types = services.runtime.types;
    types.addEnumType("Same", {
      atomId: 1024,
      symbols: List.from([
        { key: "a", label: "A", value: "a" },
        { key: "b", label: "B", value: "b" },
      ]),
      defaultKey: "a",
    });
    types.addEnumType("Swapped", {
      atomId: 1025,
      symbols: List.from([
        { key: "a", label: "A", value: "b" },
        { key: "b", label: "B", value: "a" },
      ]),
      defaultKey: "a",
    });
    ambientSource = buildAmbientDeclarations(types);
  });

  /** Runs `statements` in a function given `key`, typed `type`; `Plain` and `Accessor` hold 1 under `a` and 2 under `b`. */
  function runWithKey(type: string, key: string, statements: string) {
    const source = `
import { Sensor, type Context, type ${type} } from "wendoo";

interface Plain { a: number; b: number }
class Accessor { v = 1; b = 2; get a(): number { return this.v; } set a(x: number) { this.v = x; } }
function plain(): Plain { return { a: 1, b: 2 }; }
function go(k: ${type}): number { ${statements} }

export default Sensor({
  name: "host-enum-key",
  onExecute(ctx: Context): number { return go("${key}"); },
});
`;
    const result = compileUserTile(source, {
      projectNamespace: TEST_PROJECT_NAMESPACE,
      ambientFiles: [{ path: "ambient.d.ts", content: ambientSource }],
      services,
    });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);
    const vm = new runtime.VM(result.program, toVmServices(services), { handles: new HandleTable(100) });
    const fiber = vm.spawnFiber(1, result.program.entryFuncId, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;
    return vm.runFiber(fiber, mkScheduler());
  }

  function assertGives(type: string, statements: string, expected: number): void {
    const result = runWithKey(type, "a", statements);
    assert.equal(result.status, VmStatus.DONE, JSON.stringify(result));
    if (result.status === VmStatus.DONE) assert.equal((result.result as NumberValue).v, expected);
  }

  for (const [title, make] of [
    ["a plain struct", "const o = plain();"],
    ["a class with an accessor of the key's name", "const o = new Accessor();"],
  ]) {
    test(`names the member's key where its value is the same text, on ${title}`, () => {
      assertGives("Same", `${make} return o[k];`, 1);
      assertGives("Same", `${make} o[k] = 7; return o.a * 10 + o.b;`, 72);
      assertGives("Same", `${make} const { [k]: z } = o; return z;`, 1);
    });

    /** TypeScript's own code gives 1, 72 and 1. */
    test(`names the member's value where that is another text, on ${title}`, () => {
      assertGives("Swapped", `${make} return o[k];`, 2);
      assertGives("Swapped", `${make} o[k] = 7; return o.a * 10 + o.b;`, 17);
      assertGives("Swapped", `${make} const { [k]: z } = o; return z;`, 2);
    });

    /** The enum is not found in the type of a call. TypeScript's own code gives 1, 72 and 1. */
    test(`given by a call that the key casts, faults in a read and takes the cast's name in a store and a pattern, on ${title}`, () => {
      for (const type of ["Same", "Swapped"]) {
        const held = `${make} const pick = (): ${type} => k;`;
        const read = runWithKey(type, "a", `${held} return o[pick() as "a"];`);
        assert.equal(read.status, VmStatus.FAULT, JSON.stringify(read));
        assertGives(type, `${held} o[pick() as "a"] = 7; return o.a * 10 + o.b;`, 72);
        assertGives(type, `${held} const { [pick() as "a"]: z } = o; return z;`, 1);
      }
    });

    test(`held by a variable that the key casts, names what the variable names without the cast, on ${title}`, () => {
      assertGives("Same", `${make} return o[k as "a"];`, 1);
      assertGives("Swapped", `${make} return o[k as "a"];`, 2);
    });
  }
});
