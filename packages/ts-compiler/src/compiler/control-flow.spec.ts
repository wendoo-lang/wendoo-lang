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
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { buildCallDef } from "./call-def-builder.js";
import { compileUserTile } from "./compile.js";
import { CompileDiagCode, DescriptorDiagCode, LoweringDiagCode, ValidatorDiagCode } from "./diag-codes.js";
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
describe("control flow + local variables", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("if/else returns correct value for true branch", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "test-if",
  args: [
    param("x", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { x: number | undefined }): boolean {
    if (args.x! > 5) {
      return true;
    } else {
      return false;
    }
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });

    const args = mkArgsList({ 0: mkNumberValue(10) });
    const fiber = vm.spawnFiber(1, 0, args, mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as BooleanValue).v, true);
    }
  });

  test("if/else returns correct value for false branch", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "test-if",
  args: [
    param("x", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { x: number | undefined }): boolean {
    if (args.x! > 5) {
      return true;
    } else {
      return false;
    }
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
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
      assert.equal((runResult.result as BooleanValue).v, false);
    }
  });

  test("if without else", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-if-no-else",
  onExecute(ctx: Context): number {
    let x = 10;
    if (x > 5) {
      x = x + 1;
    }
    return x;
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
      assert.equal((runResult.result as NumberValue).v, 11);
    }
  });

  test("while loop counting to N", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "test-while",
  args: [
    param("n", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { n: number | undefined }): number {
    let count = 0;
    let i = 0;
    while (i < args.n!) {
      count = count + 1;
      i = i + 1;
    }
    return count;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 5);
    }
  });

  test("do...while loop runs at least once", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-do-while",
  onExecute(ctx: Context): number {
    let count = 0;
    do {
      count = count + 1;
    } while (false);
    return count;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 1);
    }
  });

  test("do...while loop with multiple iterations", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "test-do-while-multi",
  args: [
    param("n", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { n: number | undefined }): number {
    let sum = 0;
    let i = 0;
    do {
      sum = sum + i;
      i = i + 1;
    } while (i < args.n!);
    return sum;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });

    const args = mkArgsList({ 0: mkNumberValue(4) });
    const fiber = vm.spawnFiber(1, 0, args, mkCtx());
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      // 0 + 1 + 2 + 3 = 6
      assert.equal((runResult.result as NumberValue).v, 6);
    }
  });

  test("break in do...while loop", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-do-while-break",
  onExecute(ctx: Context): number {
    let i = 0;
    do {
      if (i >= 3) {
        break;
      }
      i = i + 1;
    } while (true);
    return i;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 3);
    }
  });

  test("continue in do...while loop", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-do-while-continue",
  onExecute(ctx: Context): number {
    let sum = 0;
    let i = 0;
    do {
      i = i + 1;
      if (i === 2 || i === 4 || i === 6) {
        continue;
      }
      sum = sum + i;
    } while (i < 6);
    return sum;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      // odd numbers 1..6: 1 + 3 + 5 = 9
      assert.equal((runResult.result as NumberValue).v, 9);
    }
  });

  test("for loop runs correct number of iterations", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "test-for",
  args: [
    param("n", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { n: number | undefined }): number {
    let sum = 0;
    for (let i = 0; i < args.n!; i = i + 1) {
      sum = sum + i;
    }
    return sum;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });

    const args = mkArgsList({ 0: mkNumberValue(4) });
    const fiber = vm.spawnFiber(1, 0, args, mkCtx());
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      // 0 + 1 + 2 + 3 = 6
      assert.equal((runResult.result as NumberValue).v, 6);
    }
  });

  test("for loop with i++ increment", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-for-pp",
  onExecute(ctx: Context): number {
    let sum = 0;
    for (let i = 0; i < 3; i++) {
      sum = sum + i;
    }
    return sum;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      // 0 + 1 + 2 = 3
      assert.equal((runResult.result as NumberValue).v, 3);
    }
  });

  test("shadowed variables return correct value", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-shadow",
  onExecute(ctx: Context): number {
    let x = 1;
    {
      let x = 2;
    }
    return x;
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
      assert.equal((runResult.result as NumberValue).v, 1);
    }
  });

  test("break exits while loop", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-break",
  onExecute(ctx: Context): number {
    let i = 0;
    while (true) {
      if (i >= 5) {
        break;
      }
      i = i + 1;
    }
    return i;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 5);
    }
  });

  test("continue skips iteration in for loop", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-continue",
  onExecute(ctx: Context): number {
    let sum = 0;
    for (let i = 0; i < 10; i = i + 1) {
      if (i === 3) {
        continue;
      }
      sum = sum + i;
    }
    return sum;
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
    fiber.instrBudget = 50000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      // 0+1+2+4+5+6+7+8+9 = 42
      assert.equal((runResult.result as NumberValue).v, 42);
    }
  });

  test("switch executes matching case", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-switch-match",
  onExecute(ctx: Context): number {
    const x: number = 2;
    switch (x) {
      case 1:
        return 10;
      case 2:
        return 20;
      default:
        return 30;
    }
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 20);
    }
  });

  test("switch can match a case after default", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-switch-case-after-default",
  onExecute(ctx: Context): number {
    const x: number = 3;
    switch (x) {
      case 1:
        return 10;
      default:
        return 30;
      case 3:
        return 40;
    }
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 40);
    }
  });

  test("switch default can fall through to later cases", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-switch-default-fallthrough",
  onExecute(ctx: Context): number {
    let sum = 0;
    const x: number = 9;
    switch (x) {
      case 1:
        sum = sum + 1;
        break;
      default:
        sum = sum + 10;
      case 2:
        sum = sum + 100;
    }
    return sum;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 110);
    }
  });

  test("break exits switch without breaking the loop", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-switch-break",
  onExecute(ctx: Context): number {
    let total = 0;
    for (let i = 0; i < 3; i = i + 1) {
      switch (i) {
        case 1:
          total = total + 10;
          break;
        default:
          total = total + 1;
          break;
      }
      total = total + 100;
    }
    return total;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 312);
    }
  });

  test("continue inside switch continues the enclosing loop", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-switch-continue",
  onExecute(ctx: Context): number {
    let sum = 0;
    for (let i = 0; i < 5; i = i + 1) {
      switch (i) {
        case 2:
          continue;
        default:
          sum = sum + i;
      }
    }
    return sum;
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
    fiber.instrBudget = 10000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 8);
    }
  });

  test("nested blocks produce correct variable indices", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "test-nested",
  onExecute(ctx: Context): number {
    let result = 0;
    {
      let a = 10;
      {
        let b = 20;
        result = a + b;
      }
    }
    return result;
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
      assert.equal((runResult.result as NumberValue).v, 30);
    }
  });

  test("else-if chains execute correctly", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

export default Sensor({
  name: "test-elseif",
  args: [
    param("x", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { x: number | undefined }): number {
    if (args.x! > 10) {
      return 3;
    } else if (args.x! > 5) {
      return 2;
    } else {
      return 1;
    }
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);

    // x = 15 -> return 3
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, 0, mkArgsList({ 0: mkNumberValue(15) }), mkCtx());
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 3);
      }
    }

    // x = 7 -> return 2
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, 0, mkArgsList({ 0: mkNumberValue(7) }), mkCtx());
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 2);
      }
    }

    // x = 2 -> return 1
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, 0, mkArgsList({ 0: mkNumberValue(2) }), mkCtx());
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 1);
      }
    }
  });
});

describe("helper functions + callsite-persistent state", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("helper function called from onExecute returns correct value", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

export default Sensor({
  name: "clamped",
  args: [
    param("x", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { x: number | undefined }): number {
    return clamp(args.x!, 0, 100);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);

    // x = 50 -> clamped to 50 (within range)
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(50) }), mkCtx());
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 50);
      }
    }

    // x = -10 -> clamped to 0
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(-10) }), mkCtx());
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 0);
      }
    }

    // x = 200 -> clamped to 100
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(200) }), mkCtx());
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 100);
      }
    }
  });

  test("helper function with arithmetic", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

function double(n: number): number {
  return n + n;
}

export default Sensor({
  name: "doubled",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    return double(args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(7) }), mkCtx());
    fiber.instrBudget = 1000;

    const r = vm.runFiber(fiber, mkScheduler());
    assert.equal(r.status, VmStatus.DONE);
    if (r.status === VmStatus.DONE) {
      assert.equal((r.result as NumberValue).v, 14);
    }
  });

  test("multiple helper functions can call each other", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

function addOne(n: number): number {
  return n + 1;
}

function addTwo(n: number): number {
  return addOne(addOne(n));
}

export default Sensor({
  name: "add-two",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    return addTwo(args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const vm = new runtime.VM(prog, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(10) }), mkCtx());
    fiber.instrBudget = 1000;

    const r = vm.runFiber(fiber, mkScheduler());
    assert.equal(r.status, VmStatus.DONE);
    if (r.status === VmStatus.DONE) {
      assert.equal((r.result as NumberValue).v, 12);
    }
  });

  test("top-level let persists across invocations via callsite vars", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let count = 0;

export default Sensor({
  name: "counter",
  onExecute(ctx: Context): number {
    count += 1;
    return count;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    assert.ok(prog.numStateSlots > 0, "expected numStateSlots > 0");
    assert.ok(prog.initializerFuncId !== undefined, "expected initializerFuncId to be set");

    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // First call: count should become 1
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 1);
      }
    }

    // Second call: count should become 2
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 2);
      }
    }
  });

  test("multiple top-level vars have correct slot indices", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let a = 10;
let b = 20;

export default Sensor({
  name: "multi-var",
  onExecute(ctx: Context): number {
    return a + b;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    assert.equal(prog.numStateSlots, 2);
    assert.ok(prog.initializerFuncId !== undefined);

    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // a=10, b=20 -> a+b = 30
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) {
        assert.equal((r.result as NumberValue).v, 30);
      }
    }
  });

  test("activation function resets state when callsiteVars is freshly allocated", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let count = 0;

export default Sensor({
  name: "resettable",
  onExecute(ctx: Context): number {
    count += 1;
    return count;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);

    // First callsite: activate + two calls -> 1, 2
    const callsiteVars1 = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));
    runActivation(prog, handles, callsiteVars1);
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars1;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 1);
    }
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars1;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 2);
    }

    // Fresh callsiteVars2 + activation -> resets to 0, next call -> 1
    const callsiteVars2 = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));
    runActivation(prog, handles, callsiteVars2);
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars2;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 1);
    }
  });

  test("helper function can access top-level callsite var", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

let total = 0;

function addToTotal(n: number): number {
  total = total + n;
  return total;
}

export default Sensor({
  name: "accum",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): number {
    return addToTotal(args.val!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    assert.ok(prog.numStateSlots > 0);

    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // Call with val=5 -> total becomes 5
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(5) }), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 5);
    }

    // Call with val=3 -> total becomes 8
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(3) }), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 8);
    }
  });

  test("no top-level vars produces numStateSlots=0 and no initializer or activation func", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "simple",
  onExecute(ctx: Context): number {
    return 42;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);

    assert.equal(result.program!.numStateSlots, 0);
    assert.equal(result.program!.initializerFuncId, undefined);
    assert.equal(result.program!.activationFuncId, undefined);
  });

  test("program has correct function count with helpers", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

function helper1(): number { return 1; }
function helper2(): number { return 2; }

export default Sensor({
  name: "multi-fn",
  onExecute(ctx: Context): number {
    return helper1() + helper2();
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    // 3 functions: onExecute + helper1 + helper2
    assert.equal(result.program!.functions.size(), 3);

    const handles = new HandleTable(100);
    const vm = new runtime.VM(result.program!, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, result.program!.entryFuncId, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const r = vm.runFiber(fiber, mkScheduler());
    assert.equal(r.status, VmStatus.DONE);
    if (r.status === VmStatus.DONE) {
      assert.equal((r.result as NumberValue).v, 3);
    }
  });

  test("helper with loop and local variables", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

function sum(n: number): number {
  let total = 0;
  for (let i = 0; i < n; i++) {
    total = total + i;
  }
  return total;
}

export default Sensor({
  name: "sum-sensor",
  args: [
    param("n", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { n: number | undefined }): number {
    return sum(args.n!);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const handles = new HandleTable(100);
    const vm = new runtime.VM(result.program!, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, result.program!.entryFuncId, mkArgsList({ 0: mkNumberValue(5) }), mkCtx());
    fiber.instrBudget = 10000;

    const r = vm.runFiber(fiber, mkScheduler());
    assert.equal(r.status, VmStatus.DONE);
    if (r.status === VmStatus.DONE) {
      // 0+1+2+3+4 = 10
      assert.equal((r.result as NumberValue).v, 10);
    }
  });

  test("top-level const with initializer works", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

const THRESHOLD = 10;

export default Sensor({
  name: "threshold",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number | undefined }): boolean {
    return args.val! > THRESHOLD;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // val=15 > THRESHOLD=10 -> true
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(15) }), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as BooleanValue).v, true);
    }

    // val=5 > THRESHOLD=10 -> false
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, mkArgsList({ 0: mkNumberValue(5) }), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as BooleanValue).v, false);
    }
  });
});

describe("activation function", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("onPageEntered resets a callsite var; next exec call sees the reset value", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let count = 0;

export default Sensor({
  name: "resettable-counter",
  onExecute(ctx: Context): number {
    count += 1;
    return count;
  },
  onPageEntered(ctx: Context): void {
    count = 0;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    assert.ok(prog.activationFuncId !== undefined, "expected activationFuncId");

    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // Call exec twice -> count = 1, then 2
    for (let expected = 1; expected <= 2; expected++) {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, expected);
    }

    runActivation(prog, handles, callsiteVars);

    // Next exec call -> count should be 1 again (reset happened)
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 1);
    }
  });

  test("source without onPageEntered emits initializer but no activation func", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let count = 0;

export default Sensor({
  name: "no-ope",
  onExecute(ctx: Context): number {
    count += 1;
    return count;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    assert.ok(prog.initializerFuncId !== undefined, "initializer should be generated when state exists");
    assert.equal(prog.activationFuncId, undefined, "no activation expected without onPageEntered");

    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // Call exec twice -> count = 1, 2
    for (let expected = 1; expected <= 2; expected++) {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, expected);
    }

    runActivation(prog, handles, callsiteVars);

    // Next exec -> count = 1 (re-initialized)
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 1);
    }
  });

  test("activation function calls user function after init (user can override init values)", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let startValue = 0;

export default Sensor({
  name: "override-init",
  onExecute(ctx: Context): number {
    startValue += 1;
    return startValue;
  },
  onPageEntered(ctx: Context): void {
    startValue = 100;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    assert.ok(prog.activationFuncId !== undefined);

    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // exec -> startValue was 100, now becomes 101
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 101);
    }
  });

  test("no activation or initializer function is emitted with no callsite vars and no onPageEntered", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "minimal",
  onExecute(ctx: Context): number {
    return 42;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);

    const prog = result.program!;
    assert.equal(prog.numStateSlots, 0);
    assert.equal(prog.initializerFuncId, undefined);
    assert.equal(prog.activationFuncId, undefined);
  });

  test("onPageEntered with local variables and control flow", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let a = 0;
let b = 0;

export default Sensor({
  name: "multi-reset",
  onExecute(ctx: Context): number {
    a += 1;
    b += 10;
    return a + b;
  },
  onPageEntered(ctx: Context): void {
    a = 5;
    b = 50;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    runActivation(prog, handles, callsiteVars);

    // exec: a=5+1=6, b=50+10=60, return 66
    {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      if (r.status === VmStatus.DONE) assert.equal((r.result as NumberValue).v, 66);
    }
  });

  test("module-scope initializer runs exactly once across multiple page activations", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let x = 0;

export default Sensor({
  name: "init-once",
  onExecute(ctx: Context): number {
    x += 1;
    return x;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const prog = result.program!;
    assert.ok(prog.initializerFuncId !== undefined, "module-scope let should produce an initializerFuncId");
    assert.equal(prog.activationFuncId, undefined, "no onPageEntered handler -- activationFuncId should be unset");

    const handles = new HandleTable(100);
    // Brain-instance-scoped callsite storage: allocated on first page activation
    // and reused across subsequent activations of the same instance.
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    const dispatchInitializer = (): void => {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.initializerFuncId!, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
    };

    const dispatchExec = (): number => {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, prog.entryFuncId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      return r.status === VmStatus.DONE ? (r.result as NumberValue).v : Number.NaN;
    };

    // First page activation: callsite is freshly allocated -> initializer fires.
    dispatchInitializer();
    assert.equal(dispatchExec(), 1);
    assert.equal(dispatchExec(), 2);

    // Page exit + re-enter (round-trip 1): callsite is preserved at the brain
    // instance scope, so the runtime would skip the initializer dispatch.
    assert.equal(dispatchExec(), 3);
    assert.equal(dispatchExec(), 4);

    // Page exit + re-enter (round-trip 2): same -- counter keeps incrementing,
    // proving x was only initialized to 0 a single time.
    assert.equal(dispatchExec(), 5);
    assert.equal(dispatchExec(), 6);
  });
});

describe("onPageExited handler", () => {
  before(() => {
    services = __test__createBrainServices();
  });

  test("descriptor recognizes property-assignment arrow form", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "exit-arrow",
  onExecute(ctx: Context): number { return 0; },
  onPageExited: (ctx: Context): void => {},
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);
    assert.ok(result.program!.deactivationFuncId !== undefined);
  });

  test("descriptor recognizes property-assignment function-expression form", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "exit-fn-expr",
  onExecute(ctx: Context): number { return 0; },
  onPageExited: function (ctx: Context): void {},
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);
    assert.ok(result.program!.deactivationFuncId !== undefined);
  });

  test("descriptor recognizes method-shorthand form", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "exit-method",
  onExecute(ctx: Context): number { return 0; },
  onPageExited(ctx: Context): void {},
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);
    assert.ok(result.program!.deactivationFuncId !== undefined);
  });

  test("missing onPageExited leaves deactivationFuncId unset", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "no-exit",
  onExecute(ctx: Context): number { return 0; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);
    assert.equal(result.program!.deactivationFuncId, undefined);
  });

  test("non-function onPageExited produces OnPageExitedMustBeFunction diag", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "exit-not-fn",
  onExecute(ctx: Context): number { return 0; },
  onPageExited: (42 as number | ((ctx: Context) => void)) as (ctx: Context) => void,
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.diagnostics.some((d) => d.code === DescriptorDiagCode.OnPageExitedMustBeFunction));
  });

  test("program with onPageEntered + onPageExited + module-init produces three distinct func ids", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let count = 0;

export default Sensor({
  name: "all-three",
  onExecute(ctx: Context): number { return count; },
  onPageEntered(ctx: Context): void { count = 0; },
  onPageExited(ctx: Context): void { count = -1; },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    const prog = result.program!;
    assert.ok(prog.initializerFuncId !== undefined);
    assert.ok(prog.activationFuncId !== undefined);
    assert.ok(prog.deactivationFuncId !== undefined);
    const ids = new Set([prog.initializerFuncId, prog.activationFuncId, prog.deactivationFuncId]);
    assert.equal(ids.size, 3);
  });

  test("onPageExited mutation persists into the next exec call (brain-instance-scoped storage)", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

let count = 0;

export default Sensor({
  name: "exit-mutates",
  onExecute(ctx: Context): number {
    count += 1;
    return count;
  },
  onPageExited(ctx: Context): void {
    count = 100;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    const prog = result.program!;
    assert.ok(prog.initializerFuncId !== undefined);
    assert.ok(prog.deactivationFuncId !== undefined);
    assert.equal(prog.activationFuncId, undefined);

    const handles = new HandleTable(100);
    const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));

    const dispatchFn = (funcId: number): Value | undefined => {
      const vm = new runtime.VM(prog, toVmServices(services), { handles });
      const fiber = vm.spawnFiber(1, funcId, List.empty<Value>(), mkCtx());
      fiber.callsiteVars = callsiteVars;
      fiber.instrBudget = 1000;
      const r = vm.runFiber(fiber, mkScheduler());
      assert.equal(r.status, VmStatus.DONE);
      return r.status === VmStatus.DONE ? r.result : undefined;
    };

    // First activation runs the initializer once; storage now holds count = 0.
    dispatchFn(prog.initializerFuncId!);
    assert.equal((dispatchFn(prog.entryFuncId) as NumberValue).v, 1);
    assert.equal((dispatchFn(prog.entryFuncId) as NumberValue).v, 2);

    // Page deactivates: onPageExited writes 100 into the persisted storage.
    dispatchFn(prog.deactivationFuncId!);

    // Re-entering the page does NOT re-run the initializer (storage survives),
    // so the next exec sees the deactivation handler's mutation.
    assert.equal((dispatchFn(prog.entryFuncId) as NumberValue).v, 101);
  });

  for (const [title, limit, expected] of [
    ["taken", 0, 5],
    ["not taken", 9, 100],
  ] as const) {
    test(`a return with no expression in onPageExited ends it there: ${title}`, () => {
      const source = `
import { Sensor, type Context } from "wendoo";

let count = 0;

export default Sensor({
  name: "exit-returns",
  onExecute(ctx: Context): number { return count; },
  onPageExited(ctx: Context): void {
    count = 5;
    if (count > ${limit}) { return; }
    count = 100;
  },
});
`;
      const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
      assert.deepStrictEqual(result.diagnostics, []);
      const prog = result.program!;
      const handles = new HandleTable(100);
      const callsiteVars = List.from<Value>(Array.from({ length: prog.numStateSlots }, () => NIL_VALUE));
      const results = [prog.initializerFuncId!, prog.deactivationFuncId!, prog.entryFuncId].map((funcId) => {
        const vm = new runtime.VM(prog, toVmServices(services), { handles });
        const fiber = vm.spawnFiber(1, funcId, List.empty<Value>(), mkCtx());
        fiber.callsiteVars = callsiteVars;
        fiber.instrBudget = 1000;
        const r = vm.runFiber(fiber, mkScheduler());
        assert.equal(r.status, VmStatus.DONE, JSON.stringify(r));
        return r.status === VmStatus.DONE ? r.result : undefined;
      });
      assert.equal((results[2] as NumberValue).v, expected);
    });
  }

  test("onPageExited body without a block produces OnPageExitedHasNoBody diag", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "exit-no-body",
  onExecute(ctx: Context): number { return 0; },
  onPageExited: (ctx: Context) => (1 as number | void) as void,
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    // Arrow with non-block expression body should trip OnPageExitedHasNoBody.
    expectDiagnostic(result.diagnostics, LoweringDiagCode.OnPageExitedHasNoBody);
  });
});
