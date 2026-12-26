import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, runtime } from "@wendoo/core";
import { type BrainServices, mkVariableTileId } from "@wendoo/core/brain";
import { __test__appendTile, __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { BrainDef, type BrainRuleDef } from "@wendoo/core/brain/model";
import { BrainTileOperatorDef, BrainTileVariableDef } from "@wendoo/core/brain/tiles";
import type { ExecutionContext } from "@wendoo/core/runtime";
import {
  type BooleanValue,
  ContextTypeIds,
  CoreTypeIds,
  type EnumValue,
  extractNumberValue,
  HandleTable,
  isEnumValue,
  isFunctionValue,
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
import { registerUserTile } from "../runtime/registration-bridge.js";
import { buildUserTileMetadata } from "../runtime/user-tile-metadata.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { buildCallDef } from "./call-def-builder.js";
import { compileUserTile } from "./compile.js";
import { CompileDiagCode, LoweringDiagCode, ValidatorDiagCode } from "./diag-codes.js";
import type { UserAuthoredProgram } from "./types.js";

let services: BrainServices;

function toVmServices(b: BrainServices) {
  return __test__createPlatformServices({ runtime: { functions: b.runtime.functions, types: b.runtime.types } })
    .runtime;
}

function mkCtx(overrides: Partial<ExecutionContext> = {}): ExecutionContext {
  return {
    services: __test__createPlatformServices(),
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
describe("function references and indirect calls", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("passing a named function as argument and calling via indirect call", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function double(n: number): number {
  return n * 2;
}

function apply(fn: (n: number) => number, x: number): number {
  return fn(x);
}

export default Sensor({
  name: "test-fn-ref",
  args: [
    optional(param("val", { type: "number", default: 5 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    return apply(double, args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const args = mkArgsList({ 0: mkNumberValue(5) });
    const fiber = vm.spawnFiber(1, 0, args, ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 10);
    }
  });

  test("function reference stored in local variable and called indirectly", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function triple(n: number): number {
  return n * 3;
}

export default Sensor({
  name: "test-fn-local",
  args: [
    optional(param("val", { type: "number", default: 4 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    const fn = triple;
    return fn(args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const args = mkArgsList({ 0: mkNumberValue(4) });
    const fiber = vm.spawnFiber(1, 0, args, ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 12);
    }
  });

  test("a named function passed as a value runs in a brain whose rules' functions are linked before the tile's", () => {
    // `double` reaches `apply` as a function-value constant. The brain linker
    // places the tile's functions after the rules' own and offsets the
    // constant's funcId with them, so the indirect call reaches `double`.
    const source = `
import { Sensor, type Context } from "wendoo";

function double(n: number): number {
  return n * 2;
}

function apply(fn: (n: number) => number, x: number): number {
  return fn(x);
}

export default Sensor({
  name: "test-fn-ref-in-brain",
  onExecute(ctx: Context): number {
    return apply(double, 5);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");
    assert.ok(
      result.program.constantPools.values.toArray().some(isFunctionValue),
      "the program holds a function-value constant"
    );
    registerUserTile(result.program, services);
    const metadata = buildUserTileMetadata(result.program, (name) => services.runtime.types.resolveByName(name));
    assert.ok(metadata, "expected tile metadata");

    const out = new BrainTileVariableDef(
      mkVariableTileId("fn-ref-in-brain"),
      "fn-ref-in-brain",
      CoreTypeIds.Number,
      "fn-ref-in-brain"
    );
    const brainDef = new BrainDef(services);
    const pageResult = brainDef.appendNewPage();
    assert.ok(pageResult.success);
    // DO fn-ref-in-brain = test-fn-ref-in-brain
    const rule = pageResult.value!.page.children().get(0) as BrainRuleDef;
    for (const tile of [out, new BrainTileOperatorDef("assign", {}, services), metadata.actionTile]) {
      __test__appendTile(rule.do(), tile as never);
    }

    const brain = brainDef.compile();
    brain.initialize();
    brain.startup();
    brain.think(16);
    assert.equal(extractNumberValue(brain.getVariable("fn-ref-in-brain")), 10);
  });
});

// ---- Closures ----

describe("closures", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("simple closure: makeAdder pattern", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function makeAdder(n: number): (x: number) => number {
  return (x: number): number => x + n;
}

export default Sensor({
  name: "test-closure-adder",
  args: [
    optional(param("val", { type: "number", default: 3 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    const add5 = makeAdder(5);
    return add5(args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const args = mkArgsList({ 0: mkNumberValue(3) });
    const fiber = vm.spawnFiber(1, 0, args, ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 8);
    }
  });

  test("closure over multiple variables", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function makeLinear(a: number, b: number): (x: number) => number {
  return (x: number): number => a * x + b;
}

export default Sensor({
  name: "test-closure-multi",
  args: [
    optional(param("val", { type: "number", default: 4 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    const linear = makeLinear(3, 7);
    return linear(args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const args = mkArgsList({ 0: mkNumberValue(4) });
    const fiber = vm.spawnFiber(1, 0, args, ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 19);
    }
  });

  test("arrow function with no captures compiles as plain function ref", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function apply(fn: (n: number) => number, x: number): number {
  return fn(x);
}

export default Sensor({
  name: "test-no-capture",
  args: [
    optional(param("val", { type: "number", default: 7 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    return apply((x: number): number => x * 2, args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const args = mkArgsList({ 0: mkNumberValue(7) });
    const fiber = vm.spawnFiber(1, 0, args, ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 14);
    }
  });

  test("closure captures local variable from enclosing scope", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

export default Sensor({
  name: "test-capture-local",
  args: [
    optional(param("val", { type: "number", default: 10 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    const threshold = args.val!;
    const fn = (x: number): number => x + threshold;
    return fn(5);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const args = mkArgsList({ 0: mkNumberValue(10) });
    const fiber = vm.spawnFiber(1, 0, args, ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 15);
    }
  });

  test("concise arrow function body (expression, not block)", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function apply(fn: (n: number) => number, x: number): number {
  return fn(x);
}

export default Sensor({
  name: "test-concise-arrow",
  args: [
    optional(param("val", { type: "number", default: 6 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    const offset = 100;
    return apply((x: number): number => x + offset, args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program, "expected program to be produced");

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const ctx = mkCtx();

    const args = mkArgsList({ 0: mkNumberValue(6) });
    const fiber = vm.spawnFiber(1, 0, args, ctx);
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 106);
    }
  });
});

describe("function type signatures", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("callback parameter gets typed FunctionTypeDef TypeId", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function apply(fn: (n: number) => number, x: number): number {
  return fn(x);
}

function double(n: number): number {
  return n * 2;
}

export default Sensor({
  name: "test-fn-sig",
  args: [
    optional(param("val", { type: "number", default: 5 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    return apply(double, args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const args = mkArgsList({ 0: mkNumberValue(5) });
    const fiber = vm.spawnFiber(1, 0, args, mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 10);
    }
  });

  test("different callback signatures resolve to different function TypeIds", () => {
    const registry = services.runtime.types;
    const id1 = registry.getOrCreateFunctionType({
      paramTypeIds: List.from([CoreTypeIds.Number]),
      returnTypeId: CoreTypeIds.Number,
    });
    const id2 = registry.getOrCreateFunctionType({
      paramTypeIds: List.from([CoreTypeIds.String]),
      returnTypeId: CoreTypeIds.Boolean,
    });
    assert.notEqual(id1, id2);
    const def1 = registry.get(id1)!;
    const def2 = registry.get(id2)!;
    assert.equal(def1.coreType, NativeType.Function);
    assert.equal(def2.coreType, NativeType.Function);
  });

  test("closure with typed callback compiles and runs correctly", () => {
    const source = `
import { Sensor, optional, param, type Context } from "wendoo";

function makeTransformer(factor: number): (x: number) => number {
  return (x: number): number => x * factor;
}

export default Sensor({
  name: "test-closure-sig",
  args: [
    optional(param("val", { type: "number", default: 3 })),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    const t = makeTransformer(10);
    return t(args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const args = mkArgsList({ 0: mkNumberValue(3) });
    const fiber = vm.spawnFiber(1, 0, args, mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 30);
    }
  });
});
