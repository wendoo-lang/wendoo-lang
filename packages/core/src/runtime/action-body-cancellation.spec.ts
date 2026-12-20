/**
 * Leaving a page cancels the body of an asynchronous bytecode action with the
 * rule that dispatched it. `ACTION_CALL_ASYNC` runs the body in a fiber of its
 * own, with a pending handle the dispatching rule awaits; a page change, a page
 * restart and `shutdown` cancel that fiber and its handle with the page's rule
 * fibers. A body dispatched and not yet started never starts; a body waiting on
 * a host handle does not resume when the host settles that handle.
 *
 * The fixture's action body marks `start`, awaits the asynchronous host action
 * `hold` (whose handle the test settles), then marks `end`. Each mark records
 * the think it ran in (`start@2`). Page 0 holds the rules of the `Shape` a test
 * runs; page 1 is empty.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { Dict, List, UniqueSet } from "@wendoo/core";
import {
  type ActionDescriptor,
  type AsyncHandle,
  BrainActionRegistry,
  BrainRuntime,
  BYTECODE_VERSION,
  type BytecodeExecutableAction,
  extractNumberValue,
  type FunctionBytecode,
  type HandleId,
  HandleOutcome,
  type HostActionBinding,
  type Instr,
  mkCallDef,
  NIL_VALUE,
  Op,
  type PageMetadata,
  type PlatformServices,
  type Program,
  param,
  TRUE_VALUE,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

/** funcId of the root rule on page 0. */
const ROOT_FUNC_ID = 0;

/** funcId of the child rule the child-rule fixture nests under the root. */
const CHILD_FUNC_ID = 1;

/** funcId of the second root rule of the mid-round fixture, which leaves the page. */
const LEAVER_FUNC_ID = 2;

/** funcId of the asynchronous action's body. */
const BODY_FUNC_ID = 3;

/** `Program.actions` slot of the asynchronous bytecode action. */
const BODY_ACTION_SLOT = 0;

/** Call-site id of the dispatch of the asynchronous bytecode action. */
const BODY_CALL_SITE_ID = 5;

/** Key of the asynchronous bytecode action. */
const BODY_ACTION_KEY = "user::slow-act";

/** Stable registry id of the synchronous host action the body marks through. */
const MARK_ACTION_ID = 4301;

/** Stable registry id of the asynchronous host action the body awaits. */
const HOLD_ACTION_ID = 4302;

/** Stable registry id of the synchronous host action that leaves the page. */
const LEAVE_ACTION_ID = 4303;

/** Number pool: index 0 is the action's argument, 1 marks `start`, 2 marks `end`. */
const NUMBERS = [7, 1, 2];

/** Values pool: index 0 is `true`, index 1 is nil. */
const VALUES = [TRUE_VALUE, NIL_VALUE];

/** What the fixture's host actions and the brain report, in order. */
interface Observed {
  /** Marks of the body, each with the think it ran in, and `hold@k` at each host wait. */
  log: string[];
  /** The `hold` handles in the order the body took them. */
  held: AsyncHandle[];
  /** Handle id of each dispatch of the bytecode action. */
  bodyDispatches: HandleId[];
  /** Every handle settle, in order. */
  settles: { handleId: HandleId; outcome: HandleOutcome }[];
  /** Every fiber that parked, with the handle it parked on. */
  waits: { fiberId: number; handleId: HandleId }[];
  /** Every cancelled fiber, in order. */
  cancelled: number[];
}

interface Harness {
  runtime: BrainRuntime;
  observed: Observed;
  /** Run one think, numbered from 1. */
  think(): void;
}

function mkFunc(code: Instr[], numParams: number, name: string): FunctionBytecode {
  return { code: List.from(code), numParams, name };
}

/** A rule whose WHEN passes and whose DO runs `body`, spawning `spawns` once its DO has ended. */
function mkRule(body: Instr[], spawns: number[]): Instr[] {
  const spawnCode: Instr[] = spawns.map((funcId) => ({ op: Op.SPAWN_RULE, a: funcId }));
  return [
    { op: Op.WHEN_START },
    { op: Op.PUSH_CONST_VAL, a: 0 },
    { op: Op.WHEN_END, a: 4 + body.length + spawnCode.length },
    { op: Op.DO_START },
    ...body,
    { op: Op.DO_END },
    ...spawnCode,
    { op: Op.JMP, a: 1 },
    { op: Op.PUSH_CONST_VAL, a: 1 },
    { op: Op.RET },
  ];
}

/** A DO side dispatching the asynchronous bytecode action with one argument and awaiting its handle. */
const dispatchBody: Instr[] = [
  { op: Op.PUSH_CONST_NUM, a: 0 },
  { op: Op.ACTION_CALL_ASYNC, a: BODY_ACTION_SLOT, b: 1, c: BODY_CALL_SITE_ID },
  { op: Op.AWAIT },
  { op: Op.POP },
];

/** A DO side awaiting the asynchronous host action `hold` directly. */
const holdBody: Instr[] = [
  { op: Op.HOST_ACTION_CALL_ASYNC, a: HOLD_ACTION_ID, b: 0, c: 0 },
  { op: Op.AWAIT },
  { op: Op.POP },
];

/** A DO side calling the synchronous host action that leaves the page. */
const leaveBody: Instr[] = [{ op: Op.HOST_ACTION_CALL, a: LEAVE_ACTION_ID, b: 0, c: 0 }, { op: Op.POP }];

/** The asynchronous action's body: mark `start`, await `hold`, mark `end`. */
const actionBody: Instr[] = [
  { op: Op.PUSH_CONST_NUM, a: 1 },
  { op: Op.HOST_ACTION_CALL, a: MARK_ACTION_ID, b: 1, c: 0 },
  { op: Op.POP },
  { op: Op.HOST_ACTION_CALL_ASYNC, a: HOLD_ACTION_ID, b: 0, c: 0 },
  { op: Op.AWAIT },
  { op: Op.POP },
  { op: Op.PUSH_CONST_NUM, a: 2 },
  { op: Op.HOST_ACTION_CALL, a: MARK_ACTION_ID, b: 1, c: 0 },
  { op: Op.POP },
  { op: Op.PUSH_CONST_VAL, a: 1 },
  { op: Op.RET },
];

/** The page-0 shapes the tests run. */
type Shape =
  /** The root rule dispatches the action. */
  | "root"
  /** The root rule spawns a child rule, and the child dispatches the action. */
  | "child"
  /** The root rule dispatches the action; a second root rule, later in the round, leaves the page. */
  | "midRound"
  /** The root rule awaits the asynchronous host action `hold` itself. */
  | "hostAction";

function mkProgram(shape: Shape): Program {
  const rootDo = shape === "child" ? [] : shape === "hostAction" ? holdBody : dispatchBody;
  const rootSpawns = shape === "child" ? [CHILD_FUNC_ID] : [];
  const functions = [
    mkFunc(mkRule(rootDo, rootSpawns), 0, "root"),
    mkFunc(mkRule(dispatchBody, []), 0, "child"),
    mkFunc(mkRule(leaveBody, []), 0, "leaver"),
    mkFunc(actionBody, 1, "slow-act"),
  ];
  const ruleFuncIds = new UniqueSet<number>();
  ruleFuncIds.add(ROOT_FUNC_ID);
  ruleFuncIds.add(CHILD_FUNC_ID);
  ruleFuncIds.add(LEAVER_FUNC_ID);
  const ruleAncestors = new Dict<number, number>();
  ruleAncestors.set(CHILD_FUNC_ID, ROOT_FUNC_ID);
  const descriptor: ActionDescriptor = {
    key: BODY_ACTION_KEY,
    kind: "actuator",
    callDef: mkCallDef(param("amount")),
    isAsync: true,
  };
  const action: BytecodeExecutableAction = {
    binding: "bytecode",
    descriptor,
    entryFuncId: BODY_FUNC_ID,
    numStateSlots: 0,
  };
  return {
    version: BYTECODE_VERSION,
    functions: List.from(functions),
    constantPools: { numbers: List.from(NUMBERS), strings: List.empty<string>(), values: List.from(VALUES) },
    variableNames: List.empty<string>(),
    entryPoint: ROOT_FUNC_ID,
    ruleFuncIds,
    ruleAncestors,
    actions: List.from([action]),
  };
}

function makePage(pageIndex: number, rootRuleFuncIds: number[]): PageMetadata {
  return {
    pageIndex,
    pageId: `page-${pageIndex}-id`,
    pageName: `page-${pageIndex}`,
    rootRuleFuncIds: List.from(rootRuleFuncIds),
    actionCallSites: List.empty(),
  };
}

function mkHostAction(
  id: number,
  key: string,
  isAsync: boolean
): Pick<HostActionBinding, "binding" | "id" | "descriptor"> {
  return {
    binding: "host",
    id,
    descriptor: { key, kind: "actuator", callDef: mkCallDef({ type: "seq", items: [] }), isAsync },
  };
}

/** A brain of two pages whose page 0 has `shape`; nothing has started. */
function mkHarness(shape: Shape): Harness {
  const observed: Observed = { log: [], held: [], bodyDispatches: [], settles: [], waits: [], cancelled: [] };
  let thinkNo = 0;
  const leave: { run: () => void } = { run: () => {} };

  const actions = new BrainActionRegistry();
  actions.register({
    ...mkHostAction(MARK_ACTION_ID, "probe.mark", false),
    execSync: (_ctx, args) => {
      const which = extractNumberValue(args.get(args.size() - 1));
      observed.log.push(`${which === 1 ? "start" : "end"}@${thinkNo}`);
      return VOID_VALUE;
    },
  });
  actions.register({
    ...mkHostAction(HOLD_ACTION_ID, "probe.hold", true),
    execAsync: (_ctx, _args, handle) => {
      observed.log.push(`hold@${thinkNo}`);
      observed.held.push(handle);
    },
  });
  actions.register({
    ...mkHostAction(LEAVE_ACTION_ID, "probe.leave", false),
    execSync: () => {
      leave.run();
      return VOID_VALUE;
    },
  });

  const all = __test__createPlatformServices({ runtime: { actions } });
  const hostServices: Omit<PlatformServices, "brain"> = { runtime: all.runtime, shared: all.shared, app: all.app };
  const page0Roots = shape === "midRound" ? [ROOT_FUNC_ID, LEAVER_FUNC_ID] : [ROOT_FUNC_ID];
  const runtime = new BrainRuntime(
    mkProgram(shape),
    List.from([makePage(0, page0Roots), makePage(1, [])]),
    hostServices,
    undefined,
    undefined,
    {
      onFiberCancelled: ({ fiberId }) => {
        observed.cancelled.push(fiberId);
      },
    }
  );
  leave.run = () => runtime.requestPageChange(1);

  const events = runtime.events();
  events.on("host_action_dispatched", (payload) => {
    if (payload.descriptor.key === BODY_ACTION_KEY && payload.handleId !== undefined) {
      observed.bodyDispatches.push(payload.handleId);
    }
  });
  events.on("handle_settled", (payload) => {
    observed.settles.push({ handleId: payload.handleId, outcome: payload.outcome });
  });
  events.on("fiber_waiting", (payload) => {
    observed.waits.push({ fiberId: payload.fiberId, handleId: payload.handleId });
  });

  return {
    runtime,
    observed,
    think: () => {
      thinkNo += 1;
      runtime.think(thinkNo * 1000);
    },
  };
}

/** The ways a test leaves page 0. */
type Leave = "pageChange" | "restart" | "shutdown";

function leavePage(h: Harness, how: Leave): void {
  if (how === "pageChange") h.runtime.requestPageChange(1);
  else if (how === "restart") h.runtime.requestPageRestart();
  else h.runtime.shutdown();
}

/** The outcomes of every settle of `handleId`, in order. */
function outcomesOf(observed: Observed, handleId: HandleId): HandleOutcome[] {
  return observed.settles.filter((s) => s.handleId === handleId).map((s) => s.outcome);
}

/** The fibers that parked on `handleId`. */
function waitersOn(observed: Observed, handleId: HandleId): number[] {
  return observed.waits.filter((w) => w.handleId === handleId).map((w) => w.fiberId);
}

/**
 * Leave page 0 after the first think, which dispatched the body without
 * starting it (a body is dispatched mid-round and first runs in the next
 * round), then think twice more. Asserts that the body never starts and that
 * its fiber and its handle are cancelled at the leave.
 */
function assertNotStartedBodyCancelled(shape: "root" | "child", how: Leave): void {
  const h = mkHarness(shape);
  h.runtime.startup();
  h.think();
  assert.equal(h.observed.bodyDispatches.length, 1, "the first think dispatches the body");
  assert.equal(h.observed.log.length, 0, "a body dispatched mid-round has not started");
  const dispatchHandle = h.observed.bodyDispatches[0]!;
  const ruleFibers = waitersOn(h.observed, dispatchHandle);

  leavePage(h, how);
  // The fiber cancelled beside the rule fibers the cascade cancels is the body's.
  const bodyFibers = h.observed.cancelled.filter((id) => !ruleFibers.includes(id));
  assert.equal(bodyFibers.length, 1, "the body's fiber is cancelled at the leave");
  assert.deepEqual(outcomesOf(h.observed, dispatchHandle), [HandleOutcome.CANCELLED]);

  if (how === "shutdown") h.runtime.startup();
  h.think();
  h.think();
  // After a restart or a start, page 0's rule dispatches a fresh body in the
  // first think after the leave, and that body first runs in the think after
  // it. A `start` in the first think after the leave could only come from the
  // body dispatched before the leave.
  assert.equal(h.observed.log.includes("start@2"), false, `log: ${h.observed.log.join(" ")}`);
  if (how === "pageChange") assert.deepEqual(h.observed.log, []);
}

/**
 * Leave page 0 while the body waits on `hold`, think once (starting the brain
 * again first after a shutdown), settle that wait, and think twice more.
 * Asserts that the body's fiber and its handle are cancelled at the leave and
 * that the settle resumes nothing.
 */
function assertWaitingBodyCancelled(shape: "root" | "child", how: Leave): void {
  const h = mkHarness(shape);
  h.runtime.startup();
  h.think();
  h.think();
  assert.deepEqual(h.observed.log, ["start@2", "hold@2"]);
  const dispatchHandle = h.observed.bodyDispatches[0]!;
  const bodyFiber = waitersOn(h.observed, h.observed.held[0]!.id)[0];
  assert.ok(bodyFiber !== undefined, "the body parks on the host handle");

  leavePage(h, how);
  assert.ok(h.observed.cancelled.includes(bodyFiber), "the body's fiber is cancelled at the leave");
  assert.deepEqual(outcomesOf(h.observed, dispatchHandle), [HandleOutcome.CANCELLED]);

  if (how === "shutdown") h.runtime.startup();
  h.think();
  h.observed.held[0]!.resolve(VOID_VALUE);
  h.think();
  h.think();
  assert.equal(
    h.observed.log.some((line) => line.startsWith("end@")),
    false,
    `log: ${h.observed.log.join(" ")}`
  );
}

describe("leaving a page cancels an asynchronous bytecode action's body -- not yet started", () => {
  test("a page change: the body never starts, and its fiber and handle are cancelled", () => {
    assertNotStartedBodyCancelled("root", "pageChange");
  });

  test("a page restart: the body never starts, and its fiber and handle are cancelled", () => {
    assertNotStartedBodyCancelled("root", "restart");
  });

  test("shutdown: the body never starts, and its fiber and handle are cancelled", () => {
    assertNotStartedBodyCancelled("root", "shutdown");
  });

  test("a body a child rule dispatched, on a page change: it never starts", () => {
    assertNotStartedBodyCancelled("child", "pageChange");
  });

  test("a body a child rule dispatched, on a page restart: it never starts", () => {
    assertNotStartedBodyCancelled("child", "restart");
  });

  test("a body a child rule dispatched, on shutdown: it never starts", () => {
    assertNotStartedBodyCancelled("child", "shutdown");
  });

  test("a body dispatched earlier in the round in which another rule leaves the page never starts", () => {
    const h = mkHarness("midRound");
    h.runtime.startup();
    h.think();
    // The root rule dispatched the body, then the second root rule's actuator
    // requested the page change in the same round.
    assert.equal(h.observed.bodyDispatches.length, 1);
    assert.deepEqual(outcomesOf(h.observed, h.observed.bodyDispatches[0]!), [HandleOutcome.CANCELLED]);
    h.think();
    h.think();
    assert.deepEqual(h.observed.log, []);
  });
});

describe("leaving a page cancels an asynchronous bytecode action's body -- waiting on a host handle", () => {
  test("a page change: the body is cancelled, and settling its wait resumes nothing", () => {
    assertWaitingBodyCancelled("root", "pageChange");
  });

  test("a page restart: the body is cancelled, and settling its wait resumes nothing", () => {
    assertWaitingBodyCancelled("root", "restart");
  });

  test("shutdown: the body is cancelled, and settling its wait resumes nothing", () => {
    assertWaitingBodyCancelled("root", "shutdown");
  });

  test("a body a child rule dispatched, on a page change: it is cancelled", () => {
    assertWaitingBodyCancelled("child", "pageChange");
  });

  test("a body a child rule dispatched, on a page restart: it is cancelled", () => {
    assertWaitingBodyCancelled("child", "restart");
  });

  test("a body a child rule dispatched, on shutdown: it is cancelled", () => {
    assertWaitingBodyCancelled("child", "shutdown");
  });
});

describe("a body whose page is not left, and a host action's handle across a page change", () => {
  test("a body that is not interrupted runs to its end and resolves its handle", () => {
    const h = mkHarness("root");
    h.runtime.startup();
    h.think();
    h.think();
    h.observed.held[0]!.resolve(VOID_VALUE);
    h.think();
    assert.deepEqual(h.observed.log, ["start@2", "hold@2", "end@3"]);
    assert.deepEqual(outcomesOf(h.observed, h.observed.bodyDispatches[0]!), [HandleOutcome.RESOLVED]);
  });

  test("an asynchronous host action dispatched before a page change is untouched by the VM", () => {
    const h = mkHarness("hostAction");
    h.runtime.startup();
    h.think();
    assert.deepEqual(h.observed.log, ["hold@1"]);
    const hold = h.observed.held[0]!;

    h.runtime.requestPageChange(1);
    h.think();
    // The VM settles a host action's handle only through the host's own calls.
    assert.deepEqual(outcomesOf(h.observed, hold.id), []);

    hold.resolve(VOID_VALUE);
    h.think();
    assert.deepEqual(outcomesOf(h.observed, hold.id), [HandleOutcome.RESOLVED]);
    assert.deepEqual(h.observed.log, ["hold@1"]);
  });
});
