/**
 * A page lifecycle hook reads the clock of the think it runs in. A think stamps
 * `time`, `dt` and `currentTick` before it carries out a pending page change,
 * so the exited hooks of the page left, the entered hooks of the page entered
 * and the rule bodies of that think read the same three values. The hooks that
 * run when the brain starts read a `time`, a `dt` and a `currentTick` of 0, on
 * every start; the exited hooks `shutdown` runs belong to no think and read the
 * clock of the last think.
 *
 * Each page holds a call site of a host action whose `onPageEntered` and
 * `onPageExited` record the clock, a call site of a bytecode action whose
 * activation and deactivation hooks record it through a host action, and a
 * rule whose DO records it through the same host action.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List, UniqueSet } from "@wendoo/core";
import {
  type ActionCallSiteEntry,
  BrainActionRegistry,
  BrainRuntime,
  BYTECODE_VERSION,
  type BytecodeExecutableAction,
  type ExecutionContext,
  extractNumberValue,
  type FunctionBytecode,
  type Instr,
  mkCallDef,
  NIL_VALUE,
  Op,
  type PageMetadata,
  type PlatformServices,
  type Program,
  TRUE_VALUE,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

/** funcId of the rule on each page. */
const RULE_FUNC_ID = 0;

/** funcId of the bytecode action's body, which no test dispatches. */
const BODY_FUNC_ID = 1;

/** funcId of the bytecode action's activation hook. */
const ACTIVATION_FUNC_ID = 2;

/** funcId of the bytecode action's deactivation hook. */
const DEACTIVATION_FUNC_ID = 3;

/** Stable registry id of the host action whose page hooks record the clock. */
const HOOKED_ACTION_ID = 4401;

/** Stable registry id of the synchronous host action that records the clock for bytecode. */
const READ_ACTION_ID = 4402;

/** Who read the clock: the number a bytecode reader passes to the read action, by its pool index. */
const READERS = ["bytecode.entered", "bytecode.exited", "body"] as const;

/** One read of the clock. */
interface Reading {
  who: string;
  time: number;
  dt: number;
  tick: number;
}

function mkFunc(code: Instr[], name: string): FunctionBytecode {
  return { code: List.from(code), numParams: 0, name };
}

/** Code that records the clock as the reader at number-pool index `reader`. */
function readClock(reader: number): Instr[] {
  return [
    { op: Op.PUSH_CONST_NUM, a: reader },
    { op: Op.HOST_ACTION_CALL, a: READ_ACTION_ID, b: 1, c: 0 },
    { op: Op.POP },
  ];
}

/** A function that records the clock as `reader`, then returns. */
function mkReader(reader: number, name: string): FunctionBytecode {
  return mkFunc([...readClock(reader), { op: Op.PUSH_CONST_VAL, a: 1 }, { op: Op.RET }], name);
}

function mkProgram(): Program {
  const ruleBody = readClock(2);
  const rule: Instr[] = [
    { op: Op.WHEN_START },
    { op: Op.PUSH_CONST_VAL, a: 0 },
    { op: Op.WHEN_END, a: 3 + ruleBody.length },
    { op: Op.DO_START },
    ...ruleBody,
    { op: Op.DO_END },
    { op: Op.PUSH_CONST_VAL, a: 1 },
    { op: Op.RET },
  ];
  const action: BytecodeExecutableAction = {
    binding: "bytecode",
    descriptor: {
      key: "user::clock-act",
      kind: "actuator",
      callDef: mkCallDef({ type: "seq", items: [] }),
      isAsync: false,
    },
    entryFuncId: BODY_FUNC_ID,
    activationFuncId: ACTIVATION_FUNC_ID,
    deactivationFuncId: DEACTIVATION_FUNC_ID,
    numStateSlots: 0,
  };
  const ruleFuncIds = new UniqueSet<number>();
  ruleFuncIds.add(RULE_FUNC_ID);
  return {
    version: BYTECODE_VERSION,
    functions: List.from([
      mkFunc(rule, "rule"),
      mkFunc([{ op: Op.PUSH_CONST_VAL, a: 1 }, { op: Op.RET }], "clock-act"),
      mkReader(0, "clock-act.onPageEntered"),
      mkReader(1, "clock-act.onPageExited"),
    ]),
    constantPools: {
      numbers: List.from([0, 1, 2]),
      strings: List.empty<string>(),
      values: List.from([TRUE_VALUE, NIL_VALUE]),
    },
    variableNames: List.empty<string>(),
    entryPoint: RULE_FUNC_ID,
    ruleFuncIds,
    actions: List.from([action]),
  };
}

/** A page holding the rule, a call site of the hooked host action and one of the bytecode action. */
function makePage(pageIndex: number): PageMetadata {
  const sites: ActionCallSiteEntry[] = [
    { binding: "host", callSiteId: 10 + 2 * pageIndex, actionId: HOOKED_ACTION_ID },
    { binding: "bytecode", callSiteId: 11 + 2 * pageIndex, actionSlot: 0 },
  ];
  return {
    pageIndex,
    pageId: `page-${pageIndex}-id`,
    pageName: `page-${pageIndex}`,
    rootRuleFuncIds: List.from([RULE_FUNC_ID]),
    actionCallSites: List.from(sites),
  };
}

/** A two-page brain and the clock readings it has made so far; nothing has started. */
function mkBrain(): { runtime: BrainRuntime; readings: Reading[] } {
  const readings: Reading[] = [];
  const record = (who: string, ctx: ExecutionContext) => {
    readings.push({ who, time: ctx.time, dt: ctx.dt, tick: ctx.currentTick });
  };
  const noArgs = mkCallDef({ type: "seq", items: [] });

  const actions = new BrainActionRegistry();
  actions.register({
    binding: "host",
    id: HOOKED_ACTION_ID,
    descriptor: { key: "probe.hooked", kind: "actuator", callDef: noArgs, isAsync: false },
    execSync: () => VOID_VALUE,
    onPageEntered: (ctx) => record("host.entered", ctx),
    onPageExited: (ctx) => record("host.exited", ctx),
  });
  actions.register({
    binding: "host",
    id: READ_ACTION_ID,
    descriptor: { key: "probe.read-clock", kind: "actuator", callDef: noArgs, isAsync: false },
    execSync: (ctx, args) => {
      record(READERS[extractNumberValue(args.get(args.size() - 1)) ?? 0], ctx);
      return VOID_VALUE;
    },
  });

  const all = __test__createPlatformServices({ runtime: { actions } });
  const hostServices: Omit<PlatformServices, "brain"> = { runtime: all.runtime, shared: all.shared, app: all.app };
  const runtime = new BrainRuntime(mkProgram(), List.from([makePage(0), makePage(1)]), hostServices);
  return { runtime, readings };
}

/** The readings after the first `from` of them. */
function since(readings: Reading[], from: number): Reading[] {
  return readings.slice(from);
}

describe("the clock a page hook reads", () => {
  test("a page change carried out in a think runs its hooks on that think's clock", () => {
    const { runtime, readings } = mkBrain();
    runtime.startup();
    runtime.think(1000);
    runtime.think(1016);
    runtime.requestPageChange(1);
    const before = readings.length;
    runtime.think(1032);

    const clock = { time: 1032, dt: 16, tick: 3 };
    assert.deepEqual(since(readings, before), [
      { who: "host.exited", ...clock },
      { who: "bytecode.exited", ...clock },
      { who: "host.entered", ...clock },
      { who: "bytecode.entered", ...clock },
      { who: "body", ...clock },
    ]);
  });

  test("the entered hooks at startup read time 0, dt 0 and tick 0", () => {
    const { runtime, readings } = mkBrain();
    runtime.startup();

    assert.deepEqual(readings, [
      { who: "host.entered", time: 0, dt: 0, tick: 0 },
      { who: "bytecode.entered", time: 0, dt: 0, tick: 0 },
    ]);
  });

  test("the entered hooks at a start after shutdown read time 0, dt 0 and tick 0", () => {
    const { runtime, readings } = mkBrain();
    runtime.startup();
    runtime.think(1000);
    runtime.think(1016);
    runtime.think(1032);
    runtime.shutdown();
    const before = readings.length;
    runtime.startup();

    assert.deepEqual(since(readings, before), [
      { who: "host.entered", time: 0, dt: 0, tick: 0 },
      { who: "bytecode.entered", time: 0, dt: 0, tick: 0 },
    ]);
  });

  test("the exited hooks that shutdown runs read the clock of the last think", () => {
    // Shutdown runs outside any think, so nothing stamps a clock for it.
    const { runtime, readings } = mkBrain();
    runtime.startup();
    runtime.think(1000);
    runtime.think(2000);
    const before = readings.length;
    runtime.shutdown();

    const clock = { time: 2000, dt: 1000, tick: 2 };
    assert.deepEqual(since(readings, before), [
      { who: "host.exited", ...clock },
      { who: "bytecode.exited", ...clock },
    ]);
  });

  test("a page restart runs no hook", () => {
    const { runtime, readings } = mkBrain();
    runtime.startup();
    runtime.think(1000);
    runtime.think(1016);
    runtime.requestPageRestart();
    const before = readings.length;
    runtime.think(1032);

    assert.deepEqual(since(readings, before), [{ who: "body", time: 1032, dt: 16, tick: 3 }]);
  });
});
