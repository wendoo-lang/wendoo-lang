/**
 * A host async dispatch that faults before its body returns frees the handle it
 * allocated.
 *
 * `HOST_CALL_ASYNC` and `HOST_ACTION_CALL_ASYNC` check handle capacity (a
 * capped dispatch), take their arguments, allocate a pending handle, push its value, bind the
 * execution context, emit the dispatch event (the action path) and call the
 * host body. A raise in any step after the allocation and before the body has
 * returned faults the fiber with the code the dispatch loop gives that raise
 * and deletes the handle, so the fault holds no slot of `maxHandles` and a
 * later dispatch finds that slot free. A body that returns owns its handle: it
 * stays pending until the host settles it. Both paths are held to the one behavior
 * by the same tests, on hand-assembled programs with a small handle cap.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  type AsyncHandle,
  BrainActionRegistry,
  BYTECODE_VERSION,
  ErrorCode,
  type ErrorValue,
  type ExecutionContext,
  FiberScheduler,
  FiberState,
  FunctionRegistry,
  HandleState,
  type Instr,
  mkCallDef,
  mkNumberValue,
  NIL_VALUE,
  Op,
  type Program,
  VM,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

const MAX_HANDLES = 2;
/** Rounds `runRounds` runs: more than the cap, so a handle leaked per round would fill the table. */
const ROUNDS = MAX_HANDLES + 2;
const emptyCallDef = mkCallDef({ type: "seq", items: [] });

/** One host async dispatch path and the ids of its raising and its holding body. */
interface DispatchPath {
  name: string;
  op: Op;
  raiseId: number;
  holdId: number;
}

const paths: DispatchPath[] = [
  { name: "HOST_CALL_ASYNC (host function)", op: Op.HOST_CALL_ASYNC, raiseId: 7102, holdId: 7101 },
  { name: "HOST_ACTION_CALL_ASYNC (host action)", op: Op.HOST_ACTION_CALL_ASYNC, raiseId: 7202, holdId: 7201 },
];

/** Function ids of the program every test runs. */
const RAISE_FUNC = 0;
const HOLD_FUNC = 1;
const FULL_STACK_HOLD_FUNC = 2;
/** The operand-stack cap of a VM whose full-stack dispatch overflows on its handle push. */
const FULL_STACK_SIZE = 2;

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

/**
 * Function 0 dispatches the raising body, function 1 the holding body, and
 * function 2 the holding body over an operand stack it fills to
 * `FULL_STACK_SIZE` first; each function dispatches with no argument, then
 * awaits and returns.
 */
function mkProgram(path: DispatchPath): Program {
  const dispatch = (id: number): Instr[] => [{ op: path.op, a: id, b: 0, c: 0 }, { op: Op.AWAIT }, { op: Op.RET }];
  const fill: Instr[] = [];
  for (let i = 0; i < FULL_STACK_SIZE; i++) {
    fill.push({ op: Op.PUSH_CONST_VAL, a: 0 });
  }
  return {
    version: BYTECODE_VERSION,
    functions: List.from([
      { code: List.from(dispatch(path.raiseId)), numParams: 0 },
      { code: List.from(dispatch(path.holdId)), numParams: 0 },
      { code: List.from([...fill, ...dispatch(path.holdId)]), numParams: 0 },
    ]),
    constantPools: { numbers: List.empty<number>(), strings: List.empty<string>(), values: List.from([NIL_VALUE]) },
    variableNames: List.empty<string>(),
    entryPoint: 0,
  };
}

/**
 * A VM over `mkProgram(path)` capped at `MAX_HANDLES`, with both bodies
 * registered on the path's kind (host functions or host actions). The raising
 * body keeps the handle it is handed, then throws; the holding body keeps each
 * handle it is handed and never settles it. `maxStackSize` and a raising dispatch event are opt-in.
 */
function setup(path: DispatchPath, opts: { maxStackSize?: number; dispatchEventRaises?: boolean } = {}) {
  const held: AsyncHandle[] = [];
  const keptByRaise: AsyncHandle[] = [];
  let raiseCalls = 0;
  const raise = (_ctx: ExecutionContext, _args: unknown, handle: AsyncHandle): void => {
    raiseCalls++;
    keptByRaise.push(handle);
    throw new Error("host body raised");
  };
  const hold = (_ctx: ExecutionContext, _args: unknown, handle: AsyncHandle): void => {
    held.push(handle);
  };
  const functions = new FunctionRegistry();
  const actions = new BrainActionRegistry();
  if (path.op === Op.HOST_CALL_ASYNC) {
    functions.register(path.raiseId, "raise", true, { exec: raise }, emptyCallDef);
    functions.register(path.holdId, "hold", true, { exec: hold }, emptyCallDef);
  } else {
    actions.register({
      binding: "host",
      id: path.raiseId,
      descriptor: { key: "raise", kind: "actuator", callDef: emptyCallDef, isAsync: true },
      execAsync: raise,
    });
    actions.register({
      binding: "host",
      id: path.holdId,
      descriptor: { key: "hold", kind: "actuator", callDef: emptyCallDef, isAsync: true },
      execAsync: hold,
    });
  }
  const faults: ErrorValue[] = [];
  const vm = new VM(mkProgram(path), __test__createPlatformServices({ runtime: { functions, actions } }).runtime, {
    maxHandles: MAX_HANDLES,
    ...(opts.maxStackSize !== undefined ? { maxStackSize: opts.maxStackSize } : {}),
    events: {
      onFiberFault: (payload) => {
        faults.push(payload.err);
      },
      ...(opts.dispatchEventRaises
        ? {
            onHostActionDispatch: () => {
              throw new Error("dispatch listener raised");
            },
          }
        : {}),
    },
  });
  const scheduler = new FiberScheduler(vm, { defaultBudget: 1000, autoGcHandles: true });
  return { vm, scheduler, faults, held, keptByRaise, raiseCalls: () => raiseCalls };
}

/**
 * Runs `ROUNDS` rounds, each spawning one fiber of `funcId` and running one
 * think (`tick` then `gc`). Records, per round, the fiber's state after the
 * tick and the live handle count after the think.
 */
function runRounds(env: ReturnType<typeof setup>, funcId: number) {
  const states: FiberState[] = [];
  const liveHandles: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const id = env.scheduler.spawn(funcId, List.empty(), mkCtx());
    env.scheduler.tick();
    states.push(env.scheduler.getFiber(id)!.state);
    env.scheduler.gc();
    liveHandles.push(env.vm.handles.size());
  }
  return { states, liveHandles };
}

const every = <T>(value: T): T[] => Array.from({ length: ROUNDS }, () => value);

for (const path of paths) {
  describe(`${path.name}: a body that raises before it returns`, () => {
    test("leaves no live handle, and the table has capacity", () => {
      const env = setup(path);
      env.scheduler.spawn(RAISE_FUNC, List.empty(), mkCtx());
      env.scheduler.tick();

      assert.equal(env.raiseCalls(), 1);
      assert.equal(env.vm.handles.size(), 0, "the faulting dispatch frees its handle at once");
      assert.equal(env.vm.handles.cappedSize(), 0);
      assert.equal(env.vm.handles.hasCapacity(), true);
    });

    test("faults the fiber with ScriptError", () => {
      const env = setup(path);
      const id = env.scheduler.spawn(RAISE_FUNC, List.empty(), mkCtx());
      env.scheduler.tick();

      assert.equal(env.scheduler.getFiber(id)!.state, FiberState.FAULT);
      assert.deepEqual(
        env.faults.map((err) => err.code),
        [ErrorCode.ScriptError]
      );
      // The fault is the dispatch's own: a VM that freed the handle and
      // swallowed the raise would fault with the same code one instruction
      // later, at the AWAIT on a handle it no longer holds.
      assert.deepEqual(
        env.faults.map((err) => err.site),
        [{ funcId: RAISE_FUNC, pc: 0 }]
      );
    });

    test("a later settle through the handle the body was given does nothing", () => {
      const env = setup(path);
      env.scheduler.spawn(RAISE_FUNC, List.empty(), mkCtx());
      env.scheduler.tick();

      const kept = env.keptByRaise[0]!;
      assert.equal(env.vm.handles.get(kept.id), undefined, "the handle is freed at the fault");
      kept.resolve(mkNumberValue(1));
      env.scheduler.tick();
      env.scheduler.gc();

      assert.equal(env.vm.handles.size(), 0);
      assert.equal(env.faults.length, 1, "the late settle faults nothing more");
    });

    test("raising dispatches past the cap each fault, none parks, and no handle is live after any think", () => {
      const env = setup(path);
      const { states, liveHandles } = runRounds(env, RAISE_FUNC);

      // A leaked handle per round would fill the cap after MAX_HANDLES rounds;
      // the later dispatches would then park (RUNNABLE) without reaching the body.
      assert.deepEqual(states, every(FiberState.FAULT));
      assert.deepEqual(liveHandles, every(0));
      assert.equal(env.raiseCalls(), ROUNDS);
      assert.deepEqual(
        env.faults.map((err) => err.code),
        every(ErrorCode.ScriptError)
      );
      assert.deepEqual(
        env.faults.map((err) => err.site),
        every({ funcId: RAISE_FUNC, pc: 0 }),
        "each fault is at the dispatch, not at the AWAIT after it"
      );
    });

    test("after them, a dispatch of a holding body reaches the body and waits on its handle", () => {
      const env = setup(path);
      runRounds(env, RAISE_FUNC);
      const id = env.scheduler.spawn(HOLD_FUNC, List.empty(), mkCtx());
      env.scheduler.tick();

      assert.equal(env.held.length, 1, "the holding body is called");
      assert.equal(env.scheduler.getFiber(id)!.state, FiberState.WAITING);
      assert.equal(env.vm.handles.get(env.held[0]!.id)?.state, HandleState.PENDING);
    });
  });

  describe(`${path.name}: the handle push overflows the operand stack`, () => {
    test("an argument-less dispatch over a full stack faults StackOverflow and leaves no live handle, round after round", () => {
      const env = setup(path, { maxStackSize: FULL_STACK_SIZE });
      const { states, liveHandles } = runRounds(env, FULL_STACK_HOLD_FUNC);

      // The dispatch pops no argument, so the push of the handle value finds the
      // stack at its cap after the handle is allocated and before the body runs.
      assert.deepEqual(states, every(FiberState.FAULT));
      assert.deepEqual(liveHandles, every(0));
      assert.deepEqual(
        env.faults.map((err) => err.code),
        every(ErrorCode.StackOverflow)
      );
      assert.deepEqual(
        env.faults.map((err) => err.site),
        every({ funcId: FULL_STACK_HOLD_FUNC, pc: FULL_STACK_SIZE }),
        "each fault is at the dispatch, not at the AWAIT after it"
      );
      assert.equal(env.held.length, 0, "the body is never called");
    });
  });

  describe(`${path.name}: a body that returns`, () => {
    test("keeps its handle pending until the host settles it", () => {
      const env = setup(path);
      const id = env.scheduler.spawn(HOLD_FUNC, List.empty(), mkCtx());
      env.scheduler.tick();
      env.scheduler.gc();

      const handle = env.held[0]!;
      assert.equal(env.vm.handles.get(handle.id)?.state, HandleState.PENDING, "a think boundary leaves it pending");
      assert.equal(env.scheduler.getFiber(id)!.state, FiberState.WAITING);

      handle.resolve(mkNumberValue(1));
      env.scheduler.tick();
      env.scheduler.gc();

      assert.equal(env.scheduler.getFiber(id), undefined, "the resumed fiber finished and was collected");
      assert.equal(env.faults.length, 0);
      assert.equal(env.vm.handles.size(), 0, "a settled handle is collected");
    });
  });
}

describe("HOST_ACTION_CALL_ASYNC (host action): the dispatch event raises", () => {
  test("the dispatch faults ScriptError, leaves no live handle and never calls the body, round after round", () => {
    const env = setup(paths[1]!, { dispatchEventRaises: true });
    const { states, liveHandles } = runRounds(env, HOLD_FUNC);

    assert.deepEqual(states, every(FiberState.FAULT));
    assert.deepEqual(liveHandles, every(0));
    assert.deepEqual(
      env.faults.map((err) => err.code),
      every(ErrorCode.ScriptError)
    );
    assert.deepEqual(
      env.faults.map((err) => err.site),
      every({ funcId: HOLD_FUNC, pc: 0 }),
      "each fault is at the dispatch, not at the AWAIT after it"
    );
    assert.equal(env.held.length, 0, "the body is never called");
  });
});
