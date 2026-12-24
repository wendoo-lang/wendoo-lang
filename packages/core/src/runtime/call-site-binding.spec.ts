/**
 * The call site the VM binds for a call instruction ("Callsite-id binding
 * discipline" of `docs/specs/contracts/vm-contract.md`): a call made under no
 * action body binds its operand `c`; a call made inside an action body binds
 * `S * (p + 1) + c`, where `p` is the call site of the innermost action body
 * and `S` the program's call-site count, one more than its largest operand.
 *
 * The hand-built program: rules A and B dispatch the asynchronous bytecode
 * action `outer` at call sites `P_A` and `P_B` and await it; rule A first makes
 * a host call `rec` of its own. `outer`'s body makes each kind of host call:
 * `rec` (`HOST_CALL`), `wait` (`HOST_CALL_ASYNC`), `see` (`HOST_ACTION_CALL`)
 * and `hold` (`HOST_ACTION_CALL_ASYNC`), each awaited call settled by the test
 * after the think it was made in; then it reads the `probe` struct field (a
 * read the VM binds nothing for), and calls the synchronous bytecode action
 * `inner`, which sets its call-site variable 0 through the host function `inc`
 * (to 100 when unset, else one more) and passes the count to `rec`. A System's
 * `think` calls `rec` every think. `rec`, `wait`, `see`,
 * `hold` and the probe record the call site and rule the context holds.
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
  type HostActionReturnEvent,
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

/** funcIds of the program's functions. */
const RULE_A = 0;
const RULE_B = 1;
const OUTER_BODY = 2;
const INNER_BODY = 3;
const SYSTEM_INIT = 4;
const SYSTEM_THINK = 5;

/** Action slots of `outer` and `inner`. */
const OUTER_SLOT = 0;
const INNER_SLOT = 1;

/** Call-site operands, one per call instruction of the program. */
const RULE_A_REC_SITE = 0;
const P_A = 2;
const P_B = 3;
const OUTER_REC_SITE = 10;
const OUTER_WAIT_SITE = 11;
const OUTER_SEE_SITE = 12;
const OUTER_HOLD_SITE = 13;
const OUTER_INNER_SITE = 14;
const INNER_INC_SITE = 15;
const INNER_REC_SITE = 16;
const THINK_REC_SITE = 17;

/** The program's call-site count: one more than its largest operand, `THINK_REC_SITE`. */
const S = THINK_REC_SITE + 1;

/** The call site of a call with operand `c` made inside the body placed at `p`. */
function bound(p: number, c: number): number {
  return S * (p + 1) + c;
}

/** Registry ids of the host functions `rec`, `wait` and `inc` and the host actions `see` and `hold`. */
const REC_FN_ID = 4321;
const WAIT_FN_ID = 4322;
const INC_FN_ID = 4323;
const SEE_ACTION_ID = 4324;
const HOLD_ACTION_ID = 4325;

/** Tags `rec` is called with. */
const TAG_RULE = 1;
const TAG_OUTER = 2;
const TAG_THINK = 3;

const PROBE_TYPE_NAME = "CallSiteBindingProbe";
/** The one field of the probe struct type, and the one entry of the strings pool. */
const PROBE_FIELD_NAME = "seen";

/** Values pool: 0 is `true`, 1 is nil, 2 is the probe struct. */
const VALUE_TRUE = 0;
const VALUE_NIL = 1;
const VALUE_PROBE = 2;

/** What a host call or a probe read found on the context. */
interface Reading {
  via: "rec" | "wait" | "see" | "hold" | "probe";
  /** The number passed to `rec`: a tag, or `inner`'s count (at least 100). */
  n?: number;
  callSiteId: number | undefined;
  ruleFuncId: number | undefined;
}

interface Harness {
  readings: Reading[];
  returns: HostActionReturnEvent[];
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

/** Call `rec` with number constant `numIdx` at call site `c`, dropping the result. */
function recAt(numIdx: number, c: number): Instr[] {
  return [{ op: Op.PUSH_CONST_NUM, a: numIdx }, { op: Op.HOST_CALL, a: REC_FN_ID, b: 1, c }, { op: Op.POP }];
}

/** Dispatch `outer` at call site `c` and await it. */
function dispatchOuterAt(c: number): Instr[] {
  return [{ op: Op.ACTION_CALL_ASYNC, a: OUTER_SLOT, b: 0, c }, { op: Op.AWAIT }, { op: Op.POP }];
}

/** Numbers pool: index 0 holds 0, the argument `outer` passes to `see`; index i >= 1 holds tag i. */
const NUMBERS = [0, TAG_RULE, TAG_OUTER, TAG_THINK];

function mkProgram(probe: Value): Program {
  const outerBody: Instr[] = [
    ...recAt(TAG_OUTER, OUTER_REC_SITE),
    { op: Op.HOST_CALL_ASYNC, a: WAIT_FN_ID, b: 0, c: OUTER_WAIT_SITE },
    { op: Op.AWAIT },
    { op: Op.POP },
    { op: Op.PUSH_CONST_NUM, a: 0 },
    { op: Op.HOST_ACTION_CALL, a: SEE_ACTION_ID, b: 1, c: OUTER_SEE_SITE },
    { op: Op.POP },
    { op: Op.HOST_ACTION_CALL_ASYNC, a: HOLD_ACTION_ID, b: 0, c: OUTER_HOLD_SITE },
    { op: Op.AWAIT },
    { op: Op.POP },
    { op: Op.PUSH_CONST_VAL, a: VALUE_PROBE },
    { op: Op.PUSH_CONST_STR, a: 0 },
    { op: Op.GET_FIELD },
    { op: Op.POP },
    { op: Op.ACTION_CALL, a: INNER_SLOT, b: 0, c: OUTER_INNER_SITE },
    { op: Op.POP },
    { op: Op.PUSH_CONST_VAL, a: VALUE_NIL },
    { op: Op.RET },
  ];
  const innerBody: Instr[] = [
    { op: Op.LOAD_CALLSITE_VAR, a: 0 },
    { op: Op.HOST_CALL, a: INC_FN_ID, b: 1, c: INNER_INC_SITE },
    { op: Op.STORE_CALLSITE_VAR, a: 0 },
    { op: Op.LOAD_CALLSITE_VAR, a: 0 },
    { op: Op.HOST_CALL, a: REC_FN_ID, b: 1, c: INNER_REC_SITE },
    { op: Op.POP },
    { op: Op.PUSH_CONST_VAL, a: VALUE_NIL },
    { op: Op.RET },
  ];
  const functions = [
    mkFunc(mkRule([...recAt(TAG_RULE, RULE_A_REC_SITE), ...dispatchOuterAt(P_A)]), 0, "rule-a"),
    mkFunc(mkRule(dispatchOuterAt(P_B)), 0, "rule-b"),
    mkFunc(outerBody, 0, "outer"),
    mkFunc(innerBody, 0, "inner"),
    mkFunc([{ op: Op.PUSH_CONST_VAL, a: VALUE_NIL }, { op: Op.RET }], 0, "system-init"),
    mkFunc([...recAt(TAG_THINK, THINK_REC_SITE), { op: Op.PUSH_CONST_VAL, a: VALUE_NIL }, { op: Op.RET }], 0, "think"),
  ];
  const ruleFuncIds = new UniqueSet<number>();
  ruleFuncIds.add(RULE_A);
  ruleFuncIds.add(RULE_B);
  const outerDescriptor: ActionDescriptor = {
    key: "user::outer",
    kind: "actuator",
    callDef: mkCallDef({ type: "seq", items: [] }),
    isAsync: true,
  };
  const innerDescriptor: ActionDescriptor = {
    key: "user::inner",
    kind: "actuator",
    callDef: mkCallDef({ type: "seq", items: [] }),
    isAsync: false,
  };
  const actions: BytecodeExecutableAction[] = [
    { binding: "bytecode", descriptor: outerDescriptor, entryFuncId: OUTER_BODY, numStateSlots: 0 },
    { binding: "bytecode", descriptor: innerDescriptor, entryFuncId: INNER_BODY, numStateSlots: 1 },
  ];
  return {
    version: BYTECODE_VERSION,
    functions: List.from(functions),
    constantPools: {
      numbers: List.from(NUMBERS),
      strings: List.from([PROBE_FIELD_NAME]),
      values: List.from([TRUE_VALUE, NIL_VALUE, probe]),
    },
    variableNames: List.empty<string>(),
    entryPoint: RULE_A,
    ruleFuncIds,
    ruleAncestors: new Dict<number, number>(),
    actions: List.from(actions),
    systems: List.from([{ name: "ticker", storeSlot: 0, initFuncId: SYSTEM_INIT, thinkFuncId: SYSTEM_THINK }]),
  };
}

/** Start the brain and run `thinks` thinks, settling every pending wait and hold after each. */
function run(thinks: number): Harness {
  const readings: Reading[] = [];
  const returns: HostActionReturnEvent[] = [];
  const pending: AsyncHandle[] = [];
  const read = (via: Reading["via"], ctx: ExecutionContext, n?: number): void => {
    readings.push({
      via,
      ...(n === undefined ? {} : { n }),
      callSiteId: ctx.currentCallSiteId,
      ruleFuncId: ctx.currentRuleFuncId,
    });
  };

  const types = new TypeRegistry();
  const probeFieldTypeId = types.addNilType("CallSiteBindingProbeField", 20004);
  types.addStructType(PROBE_TYPE_NAME, {
    atomId: 20002,
    fields: List.from([{ name: PROBE_FIELD_NAME, typeId: probeFieldTypeId, fieldIndex: 0 }]),
    fieldGetter: (_source, _fieldId, ctx) => {
      read("probe", ctx);
      return NIL_VALUE;
    },
  });
  const probe = mkNativeStructValue(mkTypeId(NativeType.Struct, PROBE_TYPE_NAME), {});

  const noSlots = mkCallDef({ type: "seq", items: [] });
  const functions = new FunctionRegistry();
  functions.register(
    REC_FN_ID,
    "probe.rec",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        read("rec", ctx, extractNumberValue(args.get(0)!));
        return VOID_VALUE;
      },
    },
    noSlots
  );
  functions.register(
    WAIT_FN_ID,
    "probe.wait",
    true,
    {
      exec: (ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle) => {
        read("wait", ctx);
        pending.push(handle);
      },
    },
    noSlots
  );
  functions.register(
    INC_FN_ID,
    "probe.inc",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const current = args.get(0)!;
        return mkNumberValue(current.t === NativeType.Number ? extractNumberValue(current)! + 1 : 100);
      },
    },
    noSlots
  );

  const actions = new BrainActionRegistry();
  actions.register({
    binding: "host",
    id: SEE_ACTION_ID,
    descriptor: { key: "probe.see", kind: "actuator", callDef: noSlots, isAsync: false },
    execSync: (ctx) => {
      read("see", ctx);
      return VOID_VALUE;
    },
  });
  actions.register({
    binding: "host",
    id: HOLD_ACTION_ID,
    descriptor: { key: "probe.hold", kind: "actuator", callDef: noSlots, isAsync: true },
    execAsync: (ctx, _args, handle) => {
      read("hold", ctx);
      pending.push(handle);
    },
  });

  const all = __test__createPlatformServices({ runtime: { actions, functions, types } });
  const hostServices: Omit<PlatformServices, "brain"> = { runtime: all.runtime, shared: all.shared, app: all.app };
  const page: PageMetadata = {
    pageIndex: 0,
    pageId: "page-0-id",
    pageName: "page-0",
    rootRuleFuncIds: List.from([RULE_A, RULE_B]),
    actionCallSites: List.empty(),
  };
  const runtime = new BrainRuntime(mkProgram(probe), List.from([page]), hostServices, undefined, undefined, {
    onHostActionReturn: (payload) => {
      returns.push(payload);
    },
  });
  runtime.startup();
  for (let i = 1; i <= thinks; i++) {
    runtime.think(i * 1000);
    while (pending.length > 0) {
      pending.shift()!.resolve(VOID_VALUE);
    }
  }
  return { readings, returns };
}

/** The call sites `via` bound while `ruleFuncId` was bound, in order. */
function sitesOf(h: Harness, via: Reading["via"], ruleFuncId: number | undefined): (number | undefined)[] {
  return h.readings.filter((r) => r.via === via && r.ruleFuncId === ruleFuncId).map((r) => r.callSiteId);
}

describe("the call site the VM binds for a call", () => {
  // Four thinks: the rules dispatch in think 1, each body starts in think 2 and
  // waits, resumes in think 3 and holds, and resumes in think 4 to its end.
  const h = run(4);

  test("each host call inside a body binds S * (p + 1) + c for the body's placement p", () => {
    for (const [rule, p] of [
      [RULE_A, P_A],
      [RULE_B, P_B],
    ] as const) {
      const recs = h.readings.filter((r) => r.via === "rec" && r.ruleFuncId === rule && r.n === TAG_OUTER);
      assert.deepEqual(
        recs.map((r) => r.callSiteId),
        [bound(p, OUTER_REC_SITE)],
        "HOST_CALL"
      );
      assert.deepEqual(sitesOf(h, "wait", rule), [bound(p, OUTER_WAIT_SITE)], "HOST_CALL_ASYNC");
      assert.deepEqual(sitesOf(h, "see", rule), [bound(p, OUTER_SEE_SITE)], "HOST_ACTION_CALL");
      assert.deepEqual(sitesOf(h, "hold", rule), [bound(p, OUTER_HOLD_SITE)], "HOST_ACTION_CALL_ASYNC");
    }
  });

  test("the action-return events report the bound call site", () => {
    // The rules' dispatches of `outer` report their own operands; `see`, `hold`
    // and the return of `inner` report the ids bound inside each body.
    const sites = h.returns.map((r) => r.callSiteId).sort((x, y) => x - y);
    const expected = [
      P_A,
      P_B,
      bound(P_A, OUTER_SEE_SITE),
      bound(P_A, OUTER_HOLD_SITE),
      bound(P_A, OUTER_INNER_SITE),
      bound(P_B, OUTER_SEE_SITE),
      bound(P_B, OUTER_HOLD_SITE),
      bound(P_B, OUTER_INNER_SITE),
    ].sort((x, y) => x - y);
    assert.deepEqual(sites, expected);
  });

  test("a rule-level call binds its operand", () => {
    const recs = h.readings.filter((r) => r.via === "rec" && r.n === TAG_RULE);
    assert.deepEqual(
      recs.map((r) => r.callSiteId),
      [RULE_A_REC_SITE]
    );
  });

  test("after a call returns the context holds the body's call site again", () => {
    assert.deepEqual(sitesOf(h, "probe", RULE_A), [P_A]);
    assert.deepEqual(sitesOf(h, "probe", RULE_B), [P_B]);
  });

  test("a function run under no action body binds its operand", () => {
    const thinks = h.readings.filter((r) => r.via === "rec" && r.n === TAG_THINK);
    assert.equal(thinks.length, 4, "the System's think runs every think");
    for (const r of thinks) {
      assert.equal(r.callSiteId, THINK_REC_SITE);
    }
  });

  test("an action called inside a body has its own call site and call-site variables for each outer placement", () => {
    // `inner` is placed at `bound(p, OUTER_INNER_SITE)`, so its `rec` binds
    // S * (that + 1) + INNER_REC_SITE. One call-site variable shared by the two
    // placements would count 100 and then 101.
    for (const [rule, p] of [
      [RULE_A, P_A],
      [RULE_B, P_B],
    ] as const) {
      const inner = h.readings.filter((r) => r.via === "rec" && r.ruleFuncId === rule && (r.n ?? 0) >= 100);
      assert.deepEqual(
        inner.map(({ n, callSiteId }) => ({ n, callSiteId })),
        [{ n: 100, callSiteId: bound(bound(p, OUTER_INNER_SITE), INNER_REC_SITE) }]
      );
    }
  });
});
