/**
 * The body of an asynchronous bytecode action runs on the execution context of
 * the fiber that dispatched it, the brain's one context. It reads the clock
 * (`time`, `dt`, `currentTick`) of the think each of its slices runs in, and the
 * VM binds `currentCallSiteId` and `currentRuleFuncId` from the running fiber's
 * frames at the start of every slice and around every call, so two bodies that
 * interleave each read their own.
 *
 * The fixture's action body reads the `probe` struct field (a read the VM binds
 * nothing for, so it sees what the slice-start bind left), adds one to its
 * call-site variable 0 through the host function `inc`, passes that count to the
 * host action `see`, awaits the asynchronous host action `hold` (whose handle
 * the test settles), and repeats the probe, count and `see` after the wait.
 * `see` and the probe record what the context they are handed holds, with the
 * think they ran in. Rules A and B dispatch the action at call sites 5 and 6
 * and await it; rule C reads the probe and calls `see` itself.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { Dict, List, type ReadonlyList, UniqueSet } from "@wendoo/core";
import {
  type ActionDescriptor,
  type AsyncHandle,
  BrainActionRegistry,
  BrainRuntime,
  BYTECODE_VERSION,
  type BytecodeExecutableAction,
  type ExecutionContext,
  extractNumberValue,
  type FunctionBytecode,
  FunctionRegistry,
  type HostActionBinding,
  type Instr,
  mkCallDef,
  mkNativeStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  Op,
  type PageMetadata,
  type PlatformServices,
  type Program,
  TRUE_VALUE,
  TypeRegistry,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

/** funcIds of the three root rules and of the action's body. */
const RULE_A = 0;
const RULE_B = 1;
const RULE_C = 2;
const BODY_FUNC_ID = 3;

/** Call sites of rule A's and rule B's dispatch of the action. */
const DISPATCH_SITE_A = 5;
const DISPATCH_SITE_B = 6;

/** Call-site operands (`c`) of the calls the body and rule C make. */
const BODY_INC_SITE = 40;
const BODY_SEE_SITE = 41;
const BODY_HOLD_SITE = 42;
const RULE_C_SEE_SITE = 9;

/**
 * The call site a call with operand `c` binds inside the body placed at `p`:
 * `S * (p + 1) + c`, where `S` is the program's call-site count, one more than
 * its largest operand `BODY_HOLD_SITE` ("Callsite-id binding discipline" of the
 * VM contract).
 */
function boundSite(p: number, c: number): number {
  return (BODY_HOLD_SITE + 1) * (p + 1) + c;
}

/** Stable registry ids of the host actions `see` and `hold`, and of the host function `inc`. */
const SEE_ACTION_ID = 4311;
const HOLD_ACTION_ID = 4312;
const INC_FN_ID = 4313;

/** Key of the asynchronous bytecode action. */
const BODY_ACTION_KEY = "user::context-reader";

/** Name of the struct type whose field getter records the context it is handed. */
const PROBE_TYPE_NAME = "ActionBodyContextProbe";
/** The one field of the probe struct type, and the one entry of the strings pool. */
const PROBE_FIELD_NAME = "seen";

/** Values pool: 0 is `true`, 1 is nil, 2 is the probe struct (filled per harness). */
const VALUE_TRUE = 0;
const VALUE_NIL = 1;
const VALUE_PROBE = 2;

/** What a `see` call or a probe read found on the context it was handed. */
interface Reading {
  /** `see` for a host action call, `probe` for a field read. */
  via: "see" | "probe";
  /** The count passed to `see`; absent for a probe read. */
  n?: number;
  callSiteId: number | undefined;
  ruleFuncId: number | undefined;
  time: number;
  dt: number;
  tick: number;
  /** The think the reading was taken in, numbered from 1. */
  think: number;
}

interface Harness {
  runtime: BrainRuntime;
  readings: Reading[];
  /** The `hold` handles in the order the bodies took them. */
  held: AsyncHandle[];
  /** Run the next think at `at` ms (default: the think's number times 1000). */
  think(at?: number): void;
}

function mkFunc(code: Instr[], numParams: number, name: string): FunctionBytecode {
  return { code: List.from(code), numParams, name };
}

/** A rule whose WHEN passes and whose DO runs `body`. */
function mkRule(body: Instr[]): Instr[] {
  return [
    { op: Op.WHEN_START },
    { op: Op.PUSH_CONST_VAL, a: VALUE_TRUE },
    { op: Op.WHEN_END, a: 4 + body.length },
    { op: Op.DO_START },
    ...body,
    { op: Op.DO_END },
    { op: Op.JMP, a: 1 },
    { op: Op.PUSH_CONST_VAL, a: VALUE_NIL },
    { op: Op.RET },
  ];
}

/** Read the probe struct's field and drop the value. */
const probeRead: Instr[] = [
  { op: Op.PUSH_CONST_VAL, a: VALUE_PROBE },
  { op: Op.PUSH_CONST_STR, a: 0 },
  { op: Op.GET_FIELD },
  { op: Op.POP },
];

/** A DO side dispatching the action at `callSiteId` and awaiting its handle. */
function dispatchAt(callSiteId: number): Instr[] {
  return [{ op: Op.ACTION_CALL_ASYNC, a: 0, b: 0, c: callSiteId }, { op: Op.AWAIT }, { op: Op.POP }];
}

/** Rule C's DO side: the probe, then `see` with count 0. */
const ruleCBody: Instr[] = [
  ...probeRead,
  { op: Op.PUSH_CONST_NUM, a: 0 },
  { op: Op.HOST_ACTION_CALL, a: SEE_ACTION_ID, b: 1, c: RULE_C_SEE_SITE },
  { op: Op.POP },
];

/** The body's probe, count and `see`, run once before the wait and once after. */
const countAndSee: Instr[] = [
  ...probeRead,
  { op: Op.LOAD_CALLSITE_VAR, a: 0 },
  { op: Op.HOST_CALL, a: INC_FN_ID, b: 1, c: BODY_INC_SITE },
  { op: Op.STORE_CALLSITE_VAR, a: 0 },
  { op: Op.LOAD_CALLSITE_VAR, a: 0 },
  { op: Op.HOST_ACTION_CALL, a: SEE_ACTION_ID, b: 1, c: BODY_SEE_SITE },
  { op: Op.POP },
];

/** The action's body: count and see, await `hold`, count and see. */
const actionBody: Instr[] = [
  ...countAndSee,
  { op: Op.HOST_ACTION_CALL_ASYNC, a: HOLD_ACTION_ID, b: 0, c: BODY_HOLD_SITE },
  { op: Op.AWAIT },
  { op: Op.POP },
  ...countAndSee,
  { op: Op.PUSH_CONST_VAL, a: VALUE_NIL },
  { op: Op.RET },
];

function mkProgram(probe: ReturnType<typeof mkNativeStructValue>): Program {
  const functions = [
    mkFunc(mkRule(dispatchAt(DISPATCH_SITE_A)), 0, "rule-a"),
    mkFunc(mkRule(dispatchAt(DISPATCH_SITE_B)), 0, "rule-b"),
    mkFunc(mkRule(ruleCBody), 0, "rule-c"),
    mkFunc(actionBody, 0, "context-reader"),
  ];
  const ruleFuncIds = new UniqueSet<number>();
  ruleFuncIds.add(RULE_A);
  ruleFuncIds.add(RULE_B);
  ruleFuncIds.add(RULE_C);
  const descriptor: ActionDescriptor = {
    key: BODY_ACTION_KEY,
    kind: "actuator",
    callDef: mkCallDef({ type: "seq", items: [] }),
    isAsync: true,
  };
  const action: BytecodeExecutableAction = {
    binding: "bytecode",
    descriptor,
    entryFuncId: BODY_FUNC_ID,
    numStateSlots: 1,
  };
  return {
    version: BYTECODE_VERSION,
    functions: List.from(functions),
    constantPools: {
      numbers: List.from([0]),
      strings: List.from([PROBE_FIELD_NAME]),
      values: List.from([TRUE_VALUE, NIL_VALUE, probe]),
    },
    variableNames: List.empty<string>(),
    entryPoint: RULE_A,
    ruleFuncIds,
    ruleAncestors: new Dict<number, number>(),
    actions: List.from([action]),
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

/** A brain of one page whose root rules are `roots`; nothing has started. */
function mkHarness(roots: number[]): Harness {
  const readings: Reading[] = [];
  const held: AsyncHandle[] = [];
  let thinkNo = 0;

  const read = (via: Reading["via"], ctx: ExecutionContext, n?: number): Reading => ({
    via,
    ...(n === undefined ? {} : { n }),
    callSiteId: ctx.currentCallSiteId,
    ruleFuncId: ctx.currentRuleFuncId,
    time: ctx.time,
    dt: ctx.dt,
    tick: ctx.currentTick,
    think: thinkNo,
  });

  const types = new TypeRegistry();
  const probeFieldTypeId = types.addNilType("ActionBodyContextProbeField", 20003);
  types.addStructType(PROBE_TYPE_NAME, {
    atomId: 20001,
    fields: List.from([{ name: PROBE_FIELD_NAME, typeId: probeFieldTypeId, fieldIndex: 0 }]),
    fieldGetter: (_source, _fieldId, ctx) => {
      readings.push(read("probe", ctx));
      return NIL_VALUE;
    },
  });
  const probe = mkNativeStructValue(mkTypeId(NativeType.Struct, PROBE_TYPE_NAME), {});

  const functions = new FunctionRegistry();
  functions.register(
    INC_FN_ID,
    "probe.inc",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const current = args.get(0)!;
        return mkNumberValue(current.t === NativeType.Number ? extractNumberValue(current)! + 1 : 1);
      },
    },
    mkCallDef({ type: "seq", items: [] })
  );

  const actions = new BrainActionRegistry();
  actions.register({
    ...mkHostAction(SEE_ACTION_ID, "probe.see", false),
    execSync: (ctx, args) => {
      readings.push(read("see", ctx, extractNumberValue(args.get(args.size() - 1))));
      return VOID_VALUE;
    },
  });
  actions.register({
    ...mkHostAction(HOLD_ACTION_ID, "probe.hold", true),
    execAsync: (_ctx, _args, handle) => {
      held.push(handle);
    },
  });

  const all = __test__createPlatformServices({ runtime: { actions, functions, types } });
  const hostServices: Omit<PlatformServices, "brain"> = { runtime: all.runtime, shared: all.shared, app: all.app };
  const page: PageMetadata = {
    pageIndex: 0,
    pageId: "page-0-id",
    pageName: "page-0",
    rootRuleFuncIds: List.from(roots),
    actionCallSites: List.empty(),
  };
  const runtime = new BrainRuntime(mkProgram(probe), List.from([page]), hostServices);

  return {
    runtime,
    readings,
    held,
    think: (at) => {
      thinkNo += 1;
      runtime.think(at ?? thinkNo * 1000);
    },
  };
}

/** The readings taken by `via` while `ruleFuncId` was bound, in order. */
function readingsOf(h: Harness, via: Reading["via"], ruleFuncId: number): Reading[] {
  return h.readings.filter((r) => r.via === via && r.ruleFuncId === ruleFuncId);
}

describe("an asynchronous bytecode action's body reads the clock of the think it runs in", () => {
  test("a body dispatched in think 1 reads each think's time, dt and tick when it starts and when it resumes", () => {
    // Thinks at uneven times, so each think's dt differs from the one before.
    const h = mkHarness([RULE_A]);
    h.runtime.startup();
    h.think(1000);
    h.think(2000);
    h.think(3500);
    h.think(4000);
    h.held[0]!.resolve(VOID_VALUE);
    h.think(6500);
    // The rule dispatches the body mid-round in think 1; the body first runs in
    // think 2, and the settle after think 4 resumes it in think 5.
    const seen = readingsOf(h, "see", RULE_A).map(({ time, dt, tick, think }) => ({ time, dt, tick, think }));
    assert.deepEqual(seen, [
      { time: 2000, dt: 1000, tick: 2, think: 2 },
      { time: 6500, dt: 2500, tick: 5, think: 5 },
    ]);
  });
});

describe("two bodies that interleave each read their own rule, call site and call-site variables", () => {
  /**
   * Rules A, B and C on one page. A and B dispatch in think 1; both bodies
   * start in think 2 and wait. The test settles B's wait after think 3 and A's
   * after think 4, so B resumes in think 4 and A in think 5. Rule C runs every
   * think.
   */
  function runInterleaved(): Harness {
    const h = mkHarness([RULE_A, RULE_B, RULE_C]);
    h.runtime.startup();
    h.think();
    h.think();
    h.think();
    assert.equal(h.held.length, 2, "both bodies wait on hold");
    h.held[1]!.resolve(VOID_VALUE);
    h.think();
    h.held[0]!.resolve(VOID_VALUE);
    h.think();
    return h;
  }

  test("a host call from each body sees that body's rule and the call's own call site, at start and after the wait", () => {
    const h = runInterleaved();
    // A host call binds the call site of the call being made, inside a body
    // `S * (p + 1) + c` for the body's placement `p` and the call's operand `c`
    // (`boundSite`), so each body's `see` reports a call site of its own; the
    // rule is the one that dispatched the body, carried by the body's entry
    // frame.
    const sites = (ruleFuncId: number) =>
      readingsOf(h, "see", ruleFuncId).map(({ n, callSiteId, think }) => ({ n, callSiteId, think }));
    assert.deepEqual(sites(RULE_A), [
      { n: 1, callSiteId: boundSite(DISPATCH_SITE_A, BODY_SEE_SITE), think: 2 },
      { n: 2, callSiteId: boundSite(DISPATCH_SITE_A, BODY_SEE_SITE), think: 5 },
    ]);
    assert.deepEqual(sites(RULE_B), [
      { n: 1, callSiteId: boundSite(DISPATCH_SITE_B, BODY_SEE_SITE), think: 2 },
      { n: 2, callSiteId: boundSite(DISPATCH_SITE_B, BODY_SEE_SITE), think: 4 },
    ]);
  });

  test("a read with no bind of its own sees the body's dispatch call site and rule at the start of every slice", () => {
    const h = runInterleaved();
    const probes = (ruleFuncId: number) =>
      readingsOf(h, "probe", ruleFuncId).map(({ callSiteId, think }) => ({ callSiteId, think }));
    assert.deepEqual(probes(RULE_A), [
      { callSiteId: DISPATCH_SITE_A, think: 2 },
      { callSiteId: DISPATCH_SITE_A, think: 5 },
    ]);
    assert.deepEqual(probes(RULE_B), [
      { callSiteId: DISPATCH_SITE_B, think: 2 },
      { callSiteId: DISPATCH_SITE_B, think: 4 },
    ]);
  });

  test("a rule running between the bodies' slices sees its own rule and call sites", () => {
    const h = runInterleaved();
    // Rule C runs in every think, after the bodies that run in it. At the start
    // of its slice no action is bound; its `see` binds that call's own site.
    const ruleC = h.readings.filter((r) => r.ruleFuncId === RULE_C);
    assert.equal(ruleC.length, 10, "rule C reads the probe and calls see in each of five thinks");
    for (const reading of ruleC) {
      const expected = reading.via === "probe" ? undefined : RULE_C_SEE_SITE;
      assert.equal(reading.callSiteId, expected, `${reading.via}@${reading.think}`);
    }
    // In each think a body runs in, rule C's slice follows the body's.
    for (const think of [2, 4, 5]) {
      const lastBody = h.readings.findLastIndex((r) => r.think === think && r.ruleFuncId !== RULE_C);
      const firstRuleC = h.readings.findIndex((r) => r.think === think && r.ruleFuncId === RULE_C);
      assert.ok(lastBody >= 0 && lastBody < firstRuleC, `think ${think}: a body runs before rule C`);
    }
    // Every reading of the run names one of the three rules.
    for (const reading of h.readings) {
      assert.ok([RULE_A, RULE_B, RULE_C].includes(reading.ruleFuncId!), `${reading.via}@${reading.think}`);
    }
  });

  test("each body counts in its own call-site variable", () => {
    const h = runInterleaved();
    // One call-site variable shared by the two bodies would count 1, 2 at the
    // starts and 3, 4 at the resumes.
    const counts = (ruleFuncId: number) => readingsOf(h, "see", ruleFuncId).map((r) => r.n);
    assert.deepEqual(counts(RULE_A), [1, 2]);
    assert.deepEqual(counts(RULE_B), [1, 2]);
  });
});
