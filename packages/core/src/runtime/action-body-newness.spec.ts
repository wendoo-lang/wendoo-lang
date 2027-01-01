/**
 * Whether the body of an asynchronous bytecode action counts as new ("Rule
 * newness" of `docs/specs/contracts/vm-contract.md`): in its first slice it is
 * as new as its rule was in the think that dispatched it, and from its second
 * slice on it is not new.
 *
 * The hand-built program has two root rules, each gated on a switch of its own
 * the test sets before a think. A rule asks in its DO, then dispatches the
 * action its case names, and awaits it unless the case says otherwise. The
 * action `report` asks at its start and from a function it calls, waits for a
 * host handle the test settles after the think, and asks again. The action
 * `relay` dispatches `report` and awaits it.
 *
 * A body starts in the think after its dispatch. So for a rule that awaits
 * `report`, dispatched in think N: the body asks in think N + 1, asks again in
 * think N + 2, the rule resumes in think N + 3 and is checked again in think
 * N + 4.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List, type ReadonlyList, UniqueSet } from "@wendoo/core";
import {
  type AsyncHandle,
  BrainRuntime,
  BYTECODE_VERSION,
  type BytecodeExecutableAction,
  type ExecutionContext,
  extractNumberValue,
  FALSE_VALUE,
  type FunctionBytecode,
  FunctionRegistry,
  type Instr,
  isCurrentRuleNew,
  mkCallDef,
  NIL_VALUE,
  Op,
  type PageMetadata,
  type Program,
  TRUE_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

/** funcIds of the program's functions; the two rules are 0 and 1. */
const REPORT_BODY = 2;
const REPORT_HELPER = 3;
const RELAY_BODY = 4;

/** Action slots. */
const REPORT = 0;
const RELAY = 1;

/** Registry ids of the host functions. */
const GATE_FN_ID = 4321;
const ASK_FN_ID = 4322;
const WAIT_FN_ID = 4323;

/** Where an answer was asked for, by the number `ask` is called with. */
const PLACES = ["rule", "start", "helper", "after wait"] as const;

const NO_SLOTS = mkCallDef({ type: "seq", items: [] });

/** What a rule of the program dispatches. */
interface RuleCase {
  readonly action: typeof REPORT | typeof RELAY;
  /** False drops the handle, so the rule is checked again in the next think. */
  readonly awaited: boolean;
}

const AWAITED_REPORT: RuleCase = { action: REPORT, awaited: true };

function mkFunc(code: Instr[]): FunctionBytecode {
  return { code: List.from(code), numParams: 0 };
}

/** Call `ask` for the place `PLACES[place]`, dropping the result. */
function ask(place: number): Instr[] {
  return [{ op: Op.PUSH_CONST_NUM, a: place }, { op: Op.HOST_CALL, a: ASK_FN_ID, b: 1, c: 0 }, { op: Op.POP }];
}

const RETURN_NIL: Instr[] = [{ op: Op.PUSH_CONST_VAL, a: 0 }, { op: Op.RET }];

function mkRule(index: number, { action, awaited }: RuleCase): Instr[] {
  const body: Instr[] = [
    ...ask(0),
    { op: Op.ACTION_CALL_ASYNC, a: action, b: 0, c: 1 + index },
    ...(awaited ? [{ op: Op.AWAIT }] : []),
    { op: Op.POP },
  ];
  return [
    { op: Op.WHEN_START },
    { op: Op.PUSH_CONST_NUM, a: index },
    { op: Op.HOST_CALL, a: GATE_FN_ID, b: 1, c: 0 },
    { op: Op.WHEN_END, a: 3 + body.length },
    { op: Op.DO_START },
    ...body,
    { op: Op.DO_END },
    ...RETURN_NIL,
  ];
}

function mkProgram(rules: readonly [RuleCase, RuleCase]): Program {
  const ruleFuncIds = new UniqueSet<number>();
  ruleFuncIds.add(0);
  ruleFuncIds.add(1);
  const action = (key: string, entryFuncId: number): BytecodeExecutableAction => ({
    binding: "bytecode",
    descriptor: { key, kind: "actuator", callDef: NO_SLOTS, isAsync: true },
    entryFuncId,
    numStateSlots: 0,
  });
  return {
    version: BYTECODE_VERSION,
    functions: List.from([
      mkFunc(mkRule(0, rules[0])),
      mkFunc(mkRule(1, rules[1])),
      mkFunc([
        ...ask(1),
        { op: Op.CALL, a: REPORT_HELPER, b: 0 },
        { op: Op.POP },
        { op: Op.HOST_CALL_ASYNC, a: WAIT_FN_ID, b: 0, c: 0 },
        { op: Op.AWAIT },
        { op: Op.POP },
        ...ask(3),
        ...RETURN_NIL,
      ]),
      mkFunc([...ask(2), ...RETURN_NIL]),
      mkFunc([{ op: Op.ACTION_CALL_ASYNC, a: REPORT, b: 0, c: 3 }, { op: Op.AWAIT }, { op: Op.POP }, ...RETURN_NIL]),
    ]),
    constantPools: {
      numbers: List.from([0, 1, 2, 3]),
      strings: List.empty<string>(),
      values: List.from<Value>([NIL_VALUE]),
    },
    variableNames: List.empty<string>(),
    ruleFuncIds,
    actions: List.from([action("user::report", REPORT_BODY), action("user::relay", RELAY_BODY)]),
  };
}

/**
 * Runs one think per entry of `gates`, which holds both rules' switches, and
 * returns every answer as `<think>: rule <index> <place> new|old`, in order.
 */
function run(rules: readonly [RuleCase, RuleCase], gates: readonly (readonly [boolean, boolean])[]): string[] {
  const answers: string[] = [];
  const pending: AsyncHandle[] = [];
  let switches: readonly [boolean, boolean] = [false, false];

  const functions = new FunctionRegistry();
  functions.register(
    GATE_FN_ID,
    "probe.gate",
    false,
    {
      exec: (_ctx: ExecutionContext, args: ReadonlyList<Value>) =>
        switches[extractNumberValue(args.get(0)!)!] ? TRUE_VALUE : FALSE_VALUE,
    },
    NO_SLOTS
  );
  functions.register(
    ASK_FN_ID,
    "probe.ask",
    false,
    {
      exec: (ctx: ExecutionContext, args: ReadonlyList<Value>) => {
        const place = PLACES[extractNumberValue(args.get(0)!)!];
        answers.push(
          `${ctx.currentTick}: rule ${ctx.currentRuleFuncId} ${place} ${isCurrentRuleNew(ctx) ? "new" : "old"}`
        );
        return VOID_VALUE;
      },
    },
    NO_SLOTS
  );
  functions.register(
    WAIT_FN_ID,
    "probe.wait",
    true,
    {
      exec: (_ctx: ExecutionContext, _args: ReadonlyList<Value>, handle: AsyncHandle) => {
        pending.push(handle);
      },
    },
    NO_SLOTS
  );

  const { runtime, shared, app } = __test__createPlatformServices({ runtime: { functions } });
  const page: PageMetadata = {
    pageIndex: 0,
    pageId: "page-0-id",
    pageName: "page-0",
    rootRuleFuncIds: List.from([0, 1]),
    actionCallSites: List.empty(),
  };
  const brain = new BrainRuntime(mkProgram(rules), List.from([page]), { runtime, shared, app });
  brain.startup();
  gates.forEach((next, i) => {
    switches = next;
    brain.think((i + 1) * 16);
    for (const handle of pending.splice(0)) {
      handle.resolve(VOID_VALUE);
    }
  });
  return answers;
}

describe("an asynchronous action body", () => {
  test("is as new as its rule was at the dispatch, until an await carries it into a later think", () => {
    const on = [true, false] as const;
    assert.deepEqual(run([AWAITED_REPORT, AWAITED_REPORT], [on, on, on, on, on, on, on]), [
      "1: rule 0 rule new",
      "2: rule 0 start new",
      "2: rule 0 helper new",
      "3: rule 0 after wait old",
      // The rule only stays true, so its second dispatch is not new.
      "5: rule 0 rule old",
      "6: rule 0 start old",
      "6: rule 0 helper old",
      "7: rule 0 after wait old",
    ]);
  });

  // In both tests one rule dispatches in think 1 and again in think 5, where
  // the other dispatches for the first time: both bodies start in think 6.
  test("keeps its answer to itself when a body that is not new runs before one that is", () => {
    const answers = run(
      [AWAITED_REPORT, AWAITED_REPORT],
      [1, 2, 3, 4, 5, 6, 7].map((think) => [true, think >= 5] as const)
    );
    assert.deepEqual(
      answers.filter((answer) => answer.startsWith("6") || answer.startsWith("7")),
      [
        "6: rule 0 start old",
        "6: rule 0 helper old",
        "6: rule 1 start new",
        "6: rule 1 helper new",
        "7: rule 0 after wait old",
        "7: rule 1 after wait old",
      ]
    );
  });

  test("keeps its answer to itself when a body that is new runs before one that is not", () => {
    const answers = run(
      [AWAITED_REPORT, AWAITED_REPORT],
      [1, 2, 3, 4, 5, 6, 7].map((think) => [think >= 5, true] as const)
    );
    assert.deepEqual(
      answers.filter((answer) => answer.startsWith("6") || answer.startsWith("7")),
      [
        "6: rule 0 start new",
        "6: rule 0 helper new",
        "6: rule 1 start old",
        "6: rule 1 helper old",
        "7: rule 0 after wait old",
        "7: rule 1 after wait old",
      ]
    );
  });

  test("passes being new on to an action it dispatches in its first slice", () => {
    const on = [true, false] as const;
    assert.deepEqual(run([{ action: RELAY, awaited: true }, AWAITED_REPORT], [on, on, on, on]), [
      "1: rule 0 rule new",
      "3: rule 0 start new",
      "3: rule 0 helper new",
      "4: rule 0 after wait old",
    ]);
  });

  test("does not take on what its rule's later checks say", () => {
    // The rule does not wait for the body: it is checked, failing, in think 2,
    // where the body starts, and is new again in think 3, where the body resumes.
    assert.deepEqual(
      run(
        [{ action: REPORT, awaited: false }, AWAITED_REPORT],
        [
          [true, false],
          [false, false],
          [true, false],
        ]
      ),
      [
        "1: rule 0 rule new",
        "2: rule 0 start new",
        "2: rule 0 helper new",
        "3: rule 0 after wait old",
        "3: rule 0 rule new",
      ]
    );
  });
});
