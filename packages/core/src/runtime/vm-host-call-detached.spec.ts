/**
 * `HOST_CALL_DETACHED` starts an async host function and keeps no handle
 * ("Host calls" of `docs/specs/contracts/vm-contract.md`). The body gets its
 * arguments, its call site and an `AsyncHandle` of id `NO_HANDLE_ID` whose
 * settle methods do nothing; the opcode pushes nothing, needs no free handle
 * and is legal in a frame that may not suspend.
 *
 * The hand-assembled program: function 0 calls the synchronous bytecode action
 * `plain` at call site `ACTION_SITE` and returns its result; function 1 is the
 * body of `plain`, which pushes `BELOW`, dispatches `start` with `FIRST` and
 * `SECOND`, and returns the value then on top of its stack. Each later function
 * holds one `HOST_CALL_DETACHED` and runs under no action body; three of them
 * fault before a host body is called, two for the function id they name and one
 * for want of arguments.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List, type ReadonlyList } from "@wendoo/core";
import {
  type AsyncHandle,
  BYTECODE_VERSION,
  ErrorCode,
  type ErrorValue,
  type ExecutionContext,
  FunctionRegistry,
  HandleState,
  type Instr,
  mkCallDef,
  mkNumberValue,
  NIL_VALUE,
  NO_HANDLE_ID,
  Op,
  type Program,
  type Value,
  VM,
  type VmRunResult,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

const MAX_HANDLES = 2;
const MAX_STACK_SIZE = 3;
const emptyCallDef = mkCallDef({ type: "seq", items: [] });

const START_FN_ID = 7301;
const RAISE_FN_ID = 7302;
const SETTLE_NOW_FN_ID = 7303;
const SYNC_FN_ID = 7304;
const UNREGISTERED_FN_ID = 7305;

const BELOW = 9;
const FIRST = 5;
const SECOND = 7;

/** Call-site operands of the program; `S` is its call-site count, one more than the largest. */
const ACTION_SITE = 2;
const PLAIN_START_SITE = 3;
const DIRECT_SITE = 4;
const S = DIRECT_SITE + 1;

/** Function ids of the program. */
const CALLS_PLAIN = 0;
const PLAIN_BODY = 1;
const DIRECT = 2;
const RAISES = 3;
const SETTLES_NOW = 4;
const NAMES_SYNC_FN = 5;
const NAMES_NO_FN = 6;
const LACKS_ARGUMENT = 7;
const FULL_STACK = 8;
const REUSES_SLOTS = 9;

const pushNumber = (index: number): Instr => ({ op: Op.PUSH_CONST_NUM, a: index });
const detached = (fnId: number, argc: number, c: number): Instr => ({
  op: Op.HOST_CALL_DETACHED,
  a: fnId,
  b: argc,
  c,
});
/** Pushes `BELOW`, dispatches `fnId` with no argument, and returns the value then on top. */
const dispatchAlone = (fnId: number): Instr[] => [pushNumber(0), detached(fnId, 0, DIRECT_SITE), { op: Op.RET }];

function mkProgram(): Program {
  const bodies: Instr[][] = [];
  bodies[CALLS_PLAIN] = [{ op: Op.ACTION_CALL, a: 0, b: 0, c: ACTION_SITE }, { op: Op.RET }];
  bodies[PLAIN_BODY] = [
    pushNumber(0),
    pushNumber(1),
    pushNumber(2),
    detached(START_FN_ID, 2, PLAIN_START_SITE),
    { op: Op.RET },
  ];
  bodies[DIRECT] = dispatchAlone(START_FN_ID);
  bodies[RAISES] = dispatchAlone(RAISE_FN_ID);
  bodies[SETTLES_NOW] = dispatchAlone(SETTLE_NOW_FN_ID);
  bodies[NAMES_SYNC_FN] = dispatchAlone(SYNC_FN_ID);
  bodies[NAMES_NO_FN] = dispatchAlone(UNREGISTERED_FN_ID);
  bodies[LACKS_ARGUMENT] = [pushNumber(0), detached(START_FN_ID, 2, DIRECT_SITE), { op: Op.RET }];
  bodies[FULL_STACK] = [
    pushNumber(0),
    pushNumber(0),
    pushNumber(0),
    detached(START_FN_ID, 0, DIRECT_SITE),
    { op: Op.RET },
  ];
  bodies[REUSES_SLOTS] = [
    pushNumber(0),
    pushNumber(1),
    pushNumber(2),
    detached(START_FN_ID, 2, DIRECT_SITE),
    pushNumber(0),
    pushNumber(0),
    { op: Op.RET },
  ];
  return {
    version: BYTECODE_VERSION,
    functions: List.from(bodies.map((code) => ({ code: List.from(code), numParams: 0 }))),
    constantPools: {
      numbers: List.from([BELOW, FIRST, SECOND]),
      strings: List.empty<string>(),
      values: List.empty<Value>(),
    },
    variableNames: List.empty<string>(),
    entryPoint: CALLS_PLAIN,
    actions: List.from([
      {
        binding: "bytecode" as const,
        descriptor: { key: "user::plain", kind: "actuator" as const, callDef: emptyCallDef, isAsync: false },
        entryFuncId: PLAIN_BODY,
        numStateSlots: 0,
      },
    ]),
  };
}

/** One call of a host body: its arguments, its handle, and the call site and rule the context held. */
interface BodyCall {
  /** The list the body was passed, kept past the call. */
  keptArgs: ReadonlyList<Value>;
  /** The arguments, copied during the call. */
  args: Value[];
  handle: AsyncHandle;
  callSiteId: number | undefined;
  ruleFuncId: number | undefined;
}

/** A VM over the program whose handle table holds `MAX_HANDLES` pending handles. */
function setup() {
  const calls: BodyCall[] = [];
  const record = (ctx: ExecutionContext, args: ReadonlyList<Value>, handle: AsyncHandle): void => {
    calls.push({
      keptArgs: args,
      args: args.toArray(),
      handle,
      callSiteId: ctx.currentCallSiteId,
      ruleFuncId: ctx.currentRuleFuncId,
    });
  };
  const functions = new FunctionRegistry();
  functions.register(START_FN_ID, "start", true, { exec: record }, emptyCallDef);
  functions.register(
    RAISE_FN_ID,
    "raise",
    true,
    {
      exec: (ctx, args, handle) => {
        record(ctx, args, handle);
        throw new Error("host body raised");
      },
    },
    emptyCallDef
  );
  functions.register(
    SETTLE_NOW_FN_ID,
    "settle now",
    true,
    {
      exec: (ctx, args, handle) => {
        record(ctx, args, handle);
        settleEveryWay(handle);
      },
    },
    emptyCallDef
  );
  functions.register(SYNC_FN_ID, "sync", false, { exec: () => NIL_VALUE }, emptyCallDef);

  const events: string[] = [];
  const faults: ErrorValue[] = [];
  const services = __test__createPlatformServices({
    runtime: { functions },
    program: {
      // `CALLS_PLAIN` and `DIRECT` are rules.
      getRuleFuncIdForFunc: (funcId) => (funcId === CALLS_PLAIN || funcId === DIRECT ? funcId : undefined),
      getEnumSymbolValue: () => undefined,
      getPrecedingSiblingRuleFuncId: () => undefined,
    },
  });
  const vm = new VM(mkProgram(), services.runtime, {
    maxHandles: MAX_HANDLES,
    maxStackSize: MAX_STACK_SIZE,
    events: {
      onFiberDone: () => events.push("done"),
      onFiberWaiting: () => events.push("waiting"),
      onHostActionDispatch: () => events.push("dispatch"),
      onHostActionReturn: () => events.push("return"),
      onHandleSettle: () => events.push("settle"),
      onFiberFault: ({ err }) => {
        events.push("fault");
        faults.push(err);
      },
    },
  });
  const live = Array.from({ length: MAX_HANDLES }, () => vm.handles.createPending());
  const completed: number[] = [];
  vm.handles.events.on("completed", (id) => completed.push(id));

  const ctx: ExecutionContext = {
    services,
    getVariableBySlot: () => NIL_VALUE,
    setVariableBySlot: () => {},
    getSystemVarBySlot: () => NIL_VALUE,
    setSystemVarBySlot: () => {},
    time: 0,
    dt: 0,
    currentTick: 0,
  };
  /** Runs function `funcId` in a fresh fiber for one slice of `budget` instructions. */
  const run = (funcId: number, budget = 50): VmRunResult => {
    const fiber = vm.spawnFiber(1, funcId, List.empty(), ctx);
    fiber.instrBudget = budget;
    return vm.runFiber(fiber, {
      onHandleCompleted: () => {},
      enqueueRunnable: () => {},
      getFiber: () => undefined,
    });
  };
  /** Asserts the table holds the handles it was filled with, each pending, and has settled none. */
  const assertTableUntouched = (): void => {
    assert.equal(vm.handles.size(), MAX_HANDLES);
    assert.equal(vm.handles.cappedSize(), MAX_HANDLES);
    assert.deepEqual(
      live.map((id) => vm.handles.get(id)?.state),
      live.map(() => HandleState.PENDING)
    );
    assert.deepEqual(completed, []);
  };
  return { vm, ctx, run, calls, events, faults, live, completed, assertTableUntouched };
}

function settleEveryWay(handle: AsyncHandle): void {
  handle.resolve(mkNumberValue(1));
  handle.reject(ErrorCode.HostError);
  handle.cancel();
}

function assertDoneWith(result: VmRunResult, value: number): void {
  assert.ok(result.status === VmStatus.DONE);
  assert.deepEqual(result.result, mkNumberValue(value));
}

describe("HOST_CALL_DETACHED", () => {
  test("runs the body once in a synchronous action frame over a full handle table, in one slice", () => {
    const env = setup();
    assert.equal(env.vm.handles.hasCapacity(), false);

    // The arguments are popped and nothing is pushed, so `plain` returns the value below them.
    assertDoneWith(env.run(CALLS_PLAIN), BELOW);

    assert.equal(env.calls.length, 1);
    assert.deepEqual(env.calls[0]!.args, [mkNumberValue(FIRST), mkNumberValue(SECOND)]);
    assert.deepEqual(env.faults, []);
    env.assertTableUntouched();
  });

  test("binds the call's own call site and its rule for the body, and the frame's call site again after it", () => {
    const inAction = setup();
    // Five instructions: the action call, the three pushes and the dispatch.
    assert.equal(inAction.run(CALLS_PLAIN, 5).status, VmStatus.YIELDED);
    assert.equal(inAction.calls[0]!.callSiteId, S * (ACTION_SITE + 1) + PLAIN_START_SITE);
    assert.equal(inAction.calls[0]!.ruleFuncId, CALLS_PLAIN);
    assert.equal(inAction.ctx.currentCallSiteId, ACTION_SITE);

    const direct = setup();
    assert.equal(direct.run(DIRECT, 2).status, VmStatus.YIELDED);
    assert.equal(direct.calls[0]!.callSiteId, DIRECT_SITE);
    assert.equal(direct.calls[0]!.ruleFuncId, DIRECT);
    assert.equal(direct.ctx.currentCallSiteId, undefined);
  });

  test("the arguments a body keeps are its own once the fiber reuses their stack slots", () => {
    const env = setup();
    // Six instructions: up to the two pushes of `BELOW` into the slots the arguments left.
    assert.equal(env.run(REUSES_SLOTS, 6).status, VmStatus.YIELDED);
    assert.deepEqual(env.calls[0]!.keptArgs.toArray(), [mkNumberValue(FIRST), mkNumberValue(SECOND)]);
  });

  test("a settle inside the call does nothing", () => {
    const env = setup();
    assertDoneWith(env.run(SETTLES_NOW), BELOW);
    assert.equal(env.calls.length, 1);
    env.assertTableUntouched();
  });

  test("a later settle does nothing, to the handles live at the call and to one allocated after it", () => {
    const env = setup();
    env.run(DIRECT);
    const kept = env.calls[0]!.handle;
    settleEveryWay(kept);
    env.assertTableUntouched();

    env.vm.handles.delete(env.live[0]!);
    const later = env.vm.handles.createPending();
    settleEveryWay(kept);
    assert.equal(env.vm.handles.get(later)?.state, HandleState.PENDING);
    assert.deepEqual(env.completed, []);

    assert.equal(kept.id, NO_HANDLE_ID);
    assert.ok(![...env.live, later].includes(kept.id), "no handle of the table has the id");
  });

  test("reports no event of its own", () => {
    const env = setup();
    env.run(DIRECT);
    settleEveryWay(env.calls[0]!.handle);
    assert.deepEqual(env.events, ["done"]);
  });

  test("a body that raises faults ScriptError at the dispatch and leaves no handle", () => {
    const env = setup();
    assert.equal(env.run(RAISES).status, VmStatus.FAULT);
    assert.equal(env.calls.length, 1);
    assert.deepEqual(
      env.faults.map(({ code, site }) => ({ code, site })),
      [{ code: ErrorCode.ScriptError, site: { funcId: RAISES, pc: 1 } }]
    );
    settleEveryWay(env.calls[0]!.handle);
    env.assertTableUntouched();
  });

  test("an id of a synchronous function, or of none, faults ScriptError", () => {
    for (const funcId of [NAMES_SYNC_FN, NAMES_NO_FN]) {
      const env = setup();
      assert.equal(env.run(funcId).status, VmStatus.FAULT);
      assert.deepEqual(
        env.faults.map(({ code, site }) => ({ code, site })),
        [{ code: ErrorCode.ScriptError, site: { funcId, pc: 1 } }]
      );
    }
  });

  test("fewer values on the stack than arguments faults StackUnderflow and never calls the body", () => {
    const env = setup();
    assert.equal(env.run(LACKS_ARGUMENT).status, VmStatus.FAULT);
    assert.deepEqual(
      env.faults.map(({ code }) => code),
      [ErrorCode.StackUnderflow]
    );
    assert.equal(env.calls.length, 0);
  });

  test("a dispatch of no argument over an operand stack at its cap runs", () => {
    const env = setup();
    assertDoneWith(env.run(FULL_STACK), BELOW);
    assert.equal(env.calls.length, 1);
  });
});
