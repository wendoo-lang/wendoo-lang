import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { Dict, List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import type { ExecutionContext } from "@wendoo/core/runtime";
import {
  type BooleanValue,
  BYTECODE_VERSION,
  type FunctionBytecode,
  HandleTable,
  type MapValue,
  mkNumberValue,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type PageMetadata,
  type Scheduler,
  type UnlinkedBrainProgram,
  type Value,
  ValueDict,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { compileUserTile } from "../compiler/compile.js";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { linkUserPrograms } from "./linker.js";

function mkCtx(
  overrides: Omit<Partial<ExecutionContext>, "callSiteState"> & { callSiteState?: Dict<number, unknown> } = {}
): ExecutionContext {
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
  } as ExecutionContext;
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

function mkEmptyBrainProgram(): UnlinkedBrainProgram {
  const emptyPage: PageMetadata = {
    pageIndex: 0,
    pageId: "page-0",
    pageName: "Page 0",
    rootRuleFuncIds: List.empty(),
    actionCallSites: List.empty(),
  };
  return {
    version: BYTECODE_VERSION,
    functions: List.empty(),
    constantPools: {
      numbers: List.empty<number>(),
      strings: List.empty<string>(),
      values: List.empty(),
    },
    variableNames: List.empty(),
    entryPoint: 0,
    ruleIndex: Dict.empty(),
    actionRefs: List.empty(),
    pages: List.from([emptyPage]),
  };
}

function mkBrainProgramWithStubFunction(): UnlinkedBrainProgram {
  const stubFn: FunctionBytecode = {
    code: List.from([{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }]),
    numParams: 0,
    numLocals: 0,
    name: "brain-stub",
  };
  const emptyPage: PageMetadata = {
    pageIndex: 0,
    pageId: "page-0",
    pageName: "Page 0",
    rootRuleFuncIds: List.from([0]),
    actionCallSites: List.empty(),
  };
  return {
    version: BYTECODE_VERSION,
    functions: List.from([stubFn]),
    constantPools: {
      numbers: List.empty<number>(),
      strings: List.empty<string>(),
      values: List.from([mkNumberValue(99) as Value]),
    },
    variableNames: List.empty(),
    entryPoint: 0,
    ruleIndex: Dict.empty(),
    actionRefs: List.empty(),
    pages: List.from([emptyPage]),
  };
}

const CALL_OPS = new Set<number>([
  Op.HOST_CALL,
  Op.HOST_CALL_ASYNC,
  Op.ACTION_CALL,
  Op.ACTION_CALL_ASYNC,
  Op.HOST_ACTION_CALL,
  Op.HOST_ACTION_CALL_ASYNC,
]);

/** The call-site operands of the call instructions of `functions`, in order. */
function callOperands(functions: readonly FunctionBytecode[]): number[] {
  const operands: number[] = [];
  for (const fn of functions) {
    for (const ins of fn.code.toArray()) {
      if (CALL_OPS.has(ins.op)) operands.push(ins.c ?? 0);
    }
  }
  return operands;
}

function resolveLinkedFuncId(linkInfo: { functionOffset: number }, localFuncId: number): number {
  return linkInfo.functionOffset + localFuncId;
}

describe("linker", () => {
  let services: BrainServices;
  function toVmServices(b: BrainServices) {
    return __test__createPlatformServices({ runtime: { functions: b.runtime.functions, types: b.runtime.types } })
      .runtime;
  }
  before(() => {
    services = __test__createBrainServices();
  });

  test("constant pool indices are correct after merging", () => {
    const brainProg = mkBrainProgramWithStubFunction();
    assert.equal(brainProg.constantPools.values.size(), 1);

    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "const-sensor",
  onExecute(ctx: Context): number {
    return 42;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);

    const userProg = result.program!;
    const userConstCount = userProg.constantPools.values.size();
    assert.ok(userConstCount > 0, "user program should have constants");

    const { linkedProgram, linkedArtifacts } = linkUserPrograms(brainProg, [userProg]);

    assert.equal(linkedProgram.constantPools.values.size(), 1 + userConstCount);
    assert.equal((linkedProgram.constantPools.values.get(0) as NumberValue).v, 99);

    assert.equal(linkedArtifacts.length, 1);
    assert.equal(resolveLinkedFuncId(linkedArtifacts[0], userProg.entryFuncId), userProg.entryFuncId + 1);
  });

  test("CALL to a user helper function resolves correctly in the linked program", () => {
    const brainProg = mkBrainProgramWithStubFunction();

    const source = `
import { Sensor, param, type Context } from "wendoo";

function double(x: number): number {
  return x + x;
}

export default Sensor({
  name: "call-helper",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number }): number {
    return double(args.val);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const userProg = result.program!;
    const funcOffset = brainProg.functions.size();

    const { linkedProgram, linkedArtifacts } = linkUserPrograms(brainProg, [userProg]);

    assert.equal(linkedProgram.functions.size(), brainProg.functions.size() + userProg.functions.size());

    const linkedEntryFuncId = resolveLinkedFuncId(linkedArtifacts[0], userProg.entryFuncId);
    const entryFn = linkedProgram.functions.get(linkedEntryFuncId);
    const hasRemappedCall = entryFn.code.toArray().some((instr) => instr.op === Op.CALL && instr.a! >= funcOffset);
    assert.ok(hasRemappedCall, "entry function should have a CALL instruction with remapped funcId");
  });

  test("linked program's user function is callable by funcId from brain code", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "return-42",
  onExecute(ctx: Context): number {
    return 42;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, []);
    assert.ok(result.program);

    const brainProg = mkEmptyBrainProgram();
    const { linkedProgram, linkedArtifacts } = linkUserPrograms(brainProg, [result.program!]);

    const linkedEntryFuncId = resolveLinkedFuncId(linkedArtifacts[0], result.program!.entryFuncId);
    const handles = new HandleTable(100);
    const vm = new runtime.VM(linkedProgram, toVmServices(services), { handles });

    const fiber = vm.spawnFiber(1, linkedEntryFuncId, List.empty<Value>(), mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 42);
    }
  });

  test("linked user program with helper function executes correctly", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

function triple(n: number): number {
  return n + n + n;
}

export default Sensor({
  name: "triple-sensor",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number }): number {
    return triple(args.val);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const brainProg = mkBrainProgramWithStubFunction();
    const { linkedProgram, linkedArtifacts } = linkUserPrograms(brainProg, [result.program!]);

    const linkedEntryFuncId = resolveLinkedFuncId(linkedArtifacts[0], result.program!.entryFuncId);
    const handles = new HandleTable(100);
    const vm = new runtime.VM(linkedProgram, toVmServices(services), { handles });

    const args = mkArgsList({ 0: mkNumberValue(7) });
    const fiber = vm.spawnFiber(1, linkedEntryFuncId, args, mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.ok(runResult.result);
      assert.equal(runResult.result!.t, NativeType.Number);
      assert.equal((runResult.result as NumberValue).v, 21);
    }
  });

  test("multiple user programs link correctly with independent offsets", () => {
    const source1 = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "sensor-a",
  onExecute(ctx: Context): number {
    return 10;
  },
});
`;
    const source2 = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "sensor-b",
  onExecute(ctx: Context): number {
    return 20;
  },
});
`;
    const result1 = compileUserTile(source1, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    const result2 = compileUserTile(source2, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result1.diagnostics, []);
    assert.deepStrictEqual(result2.diagnostics, []);
    assert.ok(result1.program);
    assert.ok(result2.program);

    const brainProg = mkBrainProgramWithStubFunction();
    const { linkedProgram, linkedArtifacts } = linkUserPrograms(brainProg, [result1.program!, result2.program!]);

    assert.equal(linkedArtifacts.length, 2);
    assert.ok(
      resolveLinkedFuncId(linkedArtifacts[0], result1.program!.entryFuncId) <
        resolveLinkedFuncId(linkedArtifacts[1], result2.program!.entryFuncId)
    );

    const handles = new HandleTable(100);
    const vm = new runtime.VM(linkedProgram, toVmServices(services), { handles });

    const fiber1 = vm.spawnFiber(
      1,
      resolveLinkedFuncId(linkedArtifacts[0], result1.program!.entryFuncId),
      List.empty<Value>(),
      mkCtx()
    );
    fiber1.instrBudget = 1000;
    const run1 = vm.runFiber(fiber1, mkScheduler());
    assert.equal(run1.status, VmStatus.DONE);
    if (run1.status === VmStatus.DONE) {
      assert.equal((run1.result as NumberValue).v, 10);
    }

    const fiber2 = vm.spawnFiber(
      2,
      resolveLinkedFuncId(linkedArtifacts[1], result2.program!.entryFuncId),
      List.empty<Value>(),
      mkCtx()
    );
    fiber2.instrBudget = 1000;
    const run2 = vm.runFiber(fiber2, mkScheduler());
    assert.equal(run2.status, VmStatus.DONE);
    if (run2.status === VmStatus.DONE) {
      assert.equal((run2.result as NumberValue).v, 20);
    }
  });

  test("activationFuncId is remapped after linking", () => {
    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "with-page-enter",
  onExecute(ctx: Context): boolean {
    return true;
  },
  onPageEntered(ctx: Context): void {
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const userProg = result.program!;
    assert.ok(userProg.activationFuncId !== undefined, "user program should have activationFuncId");

    const brainProg = mkBrainProgramWithStubFunction();
    const funcOffset = brainProg.functions.size();

    const { linkedArtifacts } = linkUserPrograms(brainProg, [userProg]);

    assert.equal(
      resolveLinkedFuncId(linkedArtifacts[0], userProg.activationFuncId!),
      userProg.activationFuncId! + funcOffset
    );
  });

  test("brain program's original functions are preserved after linking", () => {
    const brainProg = mkBrainProgramWithStubFunction();

    const source = `
import { Sensor, type Context } from "wendoo";

export default Sensor({
  name: "preserve-test",
  onExecute(ctx: Context): number {
    return 1;
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(result.program);

    const { linkedProgram } = linkUserPrograms(brainProg, [result.program!]);

    const originalFn = linkedProgram.functions.get(0);
    assert.equal(originalFn.name, "brain-stub");
    assert.equal(originalFn.code.size(), 2);
    assert.equal(originalFn.code.get(0).op, Op.PUSH_CONST_VAL);
    assert.equal(originalFn.code.get(0).a, 0);

    const handles = new HandleTable(100);
    const vm = new runtime.VM(linkedProgram, toVmServices(services), { handles });
    const fiber = vm.spawnFiber(1, 0, List.empty(), mkCtx());
    fiber.instrBudget = 1000;
    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 99);
    }
  });

  test("each user program's call-site operands are offset by the call-site count before it", () => {
    // The base program's two rule-level calls take operands 0 and 1, so its
    // count is 2. Each user program counts its operands from 0; the first is
    // offset by 2, the second by 2 plus the first's count (1 + its largest
    // operand), so the linked program's operands are disjoint.
    const ruleFn: FunctionBytecode = {
      code: List.from([
        { op: Op.HOST_CALL, a: 0, b: 0, c: 0 },
        { op: Op.HOST_ACTION_CALL, a: 0, b: 0, c: 1 },
        { op: Op.RET },
      ]),
      numParams: 0,
      numLocals: 0,
      name: "rule",
    };
    const brainProg: UnlinkedBrainProgram = { ...mkEmptyBrainProgram(), functions: List.from([ruleFn]) };
    const sourceOf = (name: string) => `
import { Sensor, param, type Context } from "wendoo";

function twice(x: number): number {
  return x + x;
}

export default Sensor({
  name: "${name}",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number }): number {
    return twice(args.val) * 3 - 1;
  },
});
`;
    const first = compileUserTile(sourceOf("operands-a"), { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    const second = compileUserTile(sourceOf("operands-b"), { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.ok(first.program && second.program);
    const firstOperands = callOperands(first.program.functions.toArray());
    const secondOperands = callOperands(second.program.functions.toArray());
    assert.ok(firstOperands.length >= 3, "each user program makes several host calls");

    const { linkedProgram, linkedArtifacts } = linkUserPrograms(brainProg, [first.program, second.program]);

    const linked = linkedProgram.functions.toArray();
    const firstCount = 1 + Math.max(...firstOperands);
    assert.deepEqual(callOperands(linked.slice(0, 1)), [0, 1], "the base program's operands are untouched");
    assert.deepEqual(
      callOperands(linked.slice(1, 1 + first.program.functions.size())),
      firstOperands.map((c) => c + 2)
    );
    assert.deepEqual(
      callOperands(linked.slice(1 + first.program.functions.size())),
      secondOperands.map((c) => c + 2 + firstCount)
    );
    const all = callOperands(linked);
    assert.equal(new Set(all).size, all.length, `operands: ${JSON.stringify(all)}`);

    // Each linked program's debug call sites carry the linked operands of the
    // instructions they name.
    let checked = 0;
    for (const artifact of linkedArtifacts) {
      for (const fn of artifact.linkedDebugMetadata!.functions) {
        for (const site of fn.callSites) {
          assert.equal(
            site.callSiteId,
            linked[fn.compiledFuncId]!.code.get(site.pc).c,
            `${fn.prettyName} pc ${site.pc}`
          );
          checked += 1;
        }
      }
    }
    assert.equal(
      checked,
      firstOperands.length + secondOperands.length,
      "every call instruction has its debug call site"
    );
  });

  test("FunctionValue constants have funcId remapped after linking", () => {
    const source = `
import { Sensor, param, type Context } from "wendoo";

function double(x: number): number {
  return x + x;
}

function apply(f: (n: number) => number, v: number): number {
  return f(v);
}

export default Sensor({
  name: "fn-ref-linker",
  args: [
    param("val", { type: "number" }),
  ],
  onExecute(ctx: Context, args: { val: number }): number {
    return apply(double, args.val);
  },
});
`;
    const result = compileUserTile(source, { projectNamespace: TEST_PROJECT_NAMESPACE, services });
    assert.deepStrictEqual(result.diagnostics, [], `Unexpected diagnostics: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(result.program);

    const userProg = result.program!;
    const brainProg = mkBrainProgramWithStubFunction();
    const funcOffset = brainProg.functions.size();

    const originalFuncConsts = userProg.constantPools.values
      .toArray()
      .filter((c): c is { t: NativeType.Function; funcId: number } => c.t === NativeType.Function);
    assert.ok(originalFuncConsts.length > 0, "user program should have at least one FunctionValue constant");

    const { linkedProgram, linkedArtifacts } = linkUserPrograms(brainProg, [userProg]);

    const constOffset = brainProg.constantPools.values.size();
    for (const origFc of originalFuncConsts) {
      const origIndex = userProg.constantPools.values.toArray().indexOf(origFc);
      const linkedConst = linkedProgram.constantPools.values.get(constOffset + origIndex);
      assert.equal(linkedConst.t, NativeType.Function);
      assert.equal(
        (linkedConst as { funcId: number }).funcId,
        origFc.funcId + funcOffset,
        `FunctionValue at const index ${origIndex} should have funcId remapped by funcOffset ${funcOffset}`
      );
    }

    const linkedEntryFuncId = resolveLinkedFuncId(linkedArtifacts[0], userProg.entryFuncId);
    const handles = new HandleTable(100);
    const vm = new runtime.VM(linkedProgram, toVmServices(services), { handles });
    const args = mkArgsList({ 0: mkNumberValue(5) });
    const fiber = vm.spawnFiber(1, linkedEntryFuncId, args, mkCtx());
    fiber.instrBudget = 1000;

    const runResult = vm.runFiber(fiber, mkScheduler());
    assert.equal(runResult.status, VmStatus.DONE);
    if (runResult.status === VmStatus.DONE) {
      assert.equal((runResult.result as NumberValue).v, 10);
    }
  });
});
