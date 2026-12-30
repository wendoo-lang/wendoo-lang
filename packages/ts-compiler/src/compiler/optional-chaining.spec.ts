import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { List, type ReadonlyList, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext } from "@wendoo/core/runtime";
import {
  CoreTypeIds,
  extractNumberValue,
  HandleTable,
  isStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  type Scheduler,
  type StringValue,
  type StructValue,
  type Value,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";

let services: BrainServices;

/** The tags `Bell.ring` was called with, in order. */
const rung: (number | undefined)[] = [];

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

function runSensor(source: string, args?: List<Value>): { result: Value | undefined } {
  const ambientSource = buildAmbientDeclarations(services.runtime.types);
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
  const fiberArgs = args ? args : List.empty<Value>();
  const fiber = vm.spawnFiber(1, 0, fiberArgs, ctx);
  fiber.instrBudget = 1000;

  const runResult = vm.runFiber(fiber, mkScheduler());
  assert.equal(runResult.status, VmStatus.DONE);
  if (runResult.status === VmStatus.DONE) {
    return { result: runResult.result };
  }
  return { result: undefined };
}

describe("optional chaining", () => {
  before(() => {
    services = __test__createBrainServices();

    const types = services.runtime.types;
    const numTypeId = mkTypeId(NativeType.Number, "number");
    const strTypeId = mkTypeId(NativeType.String, "string");

    const innerTypeId = mkTypeId(NativeType.Struct, "Inner");
    if (!types.get(innerTypeId)) {
      types.addStructType("Inner", {
        atomId: 1024,
        fields: List.from([
          { name: "value", typeId: numTypeId, fieldIndex: 0 },
          { name: "label", typeId: strTypeId, fieldIndex: 1 },
        ]),
      });
    }

    const outerTypeId = mkTypeId(NativeType.Struct, "Outer");
    if (!types.get(outerTypeId)) {
      types.addStructType("Outer", {
        atomId: 1025,
        fields: List.from([{ name: "inner", typeId: innerTypeId, fieldIndex: 0 }]),
      });
    }

    types.addStructType("Bell", {
      atomId: 1026,
      fields: List.from([{ name: "id", typeId: numTypeId, fieldIndex: 0 }]),
      methods: List.from([
        {
          name: "ring",
          params: List.from([{ name: "tag", typeId: numTypeId }]),
          returnTypeId: CoreTypeIds.Void,
          isAsync: false,
        },
      ]),
    });
    const ring = (_ctx: ExecutionContext, args: ReadonlyList<Value>): Value => {
      rung.push(extractNumberValue(args.get(1)));
      return NIL_VALUE;
    };
    const callDef = { callSpec: { type: "bag" as const, items: [] }, argSlots: List.empty<never>() };
    services.runtime.functions.register(6261, "Bell.ring", false, { exec: ring }, callDef);
  });

  test("a?.b!.f() skips a call of a host method, and its argument, when a is nothing", () => {
    const source = `
import { Sensor, type Bell, type Context } from "wendoo";

interface Tower { bell?: Bell }
function tower(is: boolean): Tower | undefined { return is ? { bell: { id: 1 } as Bell } : undefined; }

export default Sensor({
  name: "opt-call-past-non-null",
  onExecute(ctx: Context): number {
    const tags: number[] = [];
    const next = (): number => tags.push(0);
    tower(false)?.bell!.ring(next());
    tower(true)?.bell!.ring(next());
    return tags.length;
  },
});
`;
    rung.length = 0;
    const { result } = runSensor(source);
    assert.equal(extractNumberValue(result), 1);
    assert.deepEqual(rung, [1]);
  });

  test("obj?.field returns field value when obj is non-null", () => {
    const source = `
import { Sensor, type Context, type Inner } from "wendoo";

export default Sensor({
  name: "opt-field-nonnull",
  onExecute(ctx: Context): number {
    const obj: Inner | undefined = { value: 42, label: "hi" };
    return obj?.value ?? 0;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, 42);
  });

  test("obj?.field returns undefined when obj is null", () => {
    const source = `
import { Sensor, type Context, type Inner } from "wendoo";

export default Sensor({
  name: "opt-field-null",
  onExecute(ctx: Context): number {
    const obj = null as Inner | null;
    return obj?.value ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, -1);
  });

  test("obj?.field returns undefined when obj is undefined", () => {
    const source = `
import { Sensor, type Context, type Inner } from "wendoo";

export default Sensor({
  name: "opt-field-undef",
  onExecute(ctx: Context): number {
    const obj = undefined as Inner | undefined;
    return obj?.value ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, -1);
  });

  test("arr?.[0] returns element when arr is non-null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-elem-nonnull",
  onExecute(ctx: Context): number {
    const arr: number[] | undefined = [10, 20, 30];
    return arr?.[1] ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, 20);
  });

  test("arr?.[0] returns undefined when arr is null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-elem-null",
  onExecute(ctx: Context): number {
    const arr = null as number[] | null;
    return arr?.[0] ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, -1);
  });

  test("str?.length returns length when str is non-null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-strlen-nonnull",
  onExecute(ctx: Context): number {
    const s: string | undefined = "hello";
    return s?.length ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, 5);
  });

  test("str?.length returns undefined when str is null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-strlen-null",
  onExecute(ctx: Context): number {
    const s = null as string | null;
    return s?.length ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, -1);
  });

  test("fn?.() returns result when fn is non-null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-call-nonnull",
  onExecute(ctx: Context): number {
    const fn: (() => number) | undefined = () => 99;
    return fn?.() ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, 99);
  });

  test("fn?.() returns undefined when fn is null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-call-null",
  onExecute(ctx: Context): number {
    const fn = null as ((() => number) | null);
    return fn?.() ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, -1);
  });

  test("chained optional: obj?.inner.value with null obj", () => {
    const source = `
import { Sensor, type Context, type Outer } from "wendoo";

export default Sensor({
  name: "opt-chain-null",
  onExecute(ctx: Context): number {
    const obj = null as Outer | null;
    return obj?.inner.value ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, -1);
  });

  test("arr?.length returns length when arr is non-null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-arrlen-nonnull",
  onExecute(ctx: Context): number {
    const arr: number[] | undefined = [1, 2, 3];
    return arr?.length ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, 3);
  });

  test("arr?.length returns undefined when arr is null", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "opt-arrlen-null",
  onExecute(ctx: Context): number {
    const arr = null as number[] | null;
    return arr?.length ?? -1;
  },
});
`;
    const { result } = runSensor(source);
    assert.ok(result);
    assert.equal(result.t, NativeType.Number);
    assert.equal((result as NumberValue).v, -1);
  });
});
