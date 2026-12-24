/**
 * Calls of a function that takes a receiver.
 *
 * A function that declares a receiver (`FunctionBytecode.takesReceiver`) has it
 * as parameter 0, counted in `numParams`; the parameters after it are its
 * argument parameters. Which value the receiver gets depends on the call:
 *
 * | call                 | receiver                       | arity                        |
 * | -------------------- | ------------------------------ | ---------------------------- |
 * | `CALL_MEMBER_ARGS`   | the value below the arguments  | lenient, argument parameters |
 * | `CALL_INDIRECT_ARGS` | nil                            | lenient, argument parameters |
 * | `CALL_INDIRECT`      | nil                            | strict, argument parameters  |
 * | `CALL`, a new fiber  | the first argument             | strict, `numParams`          |
 */

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { List } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  BYTECODE_VERSION,
  CoreTypeIds,
  ErrorCode,
  type ExecutionContext,
  type Fiber,
  type FunctionBytecode,
  type Instr,
  mkFunctionValue,
  mkListValue,
  mkNumberValue,
  mkStringValue,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type Program,
  type StringValue,
  type Value,
  VM,
  type VmRunResult,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

let services: BrainServices;

before(() => {
  services = __test__createBrainServices();
});

// -- Helpers --

function mkFunc(code: Instr[], numParams = 0, numLocals?: number): FunctionBytecode {
  return { code: List.from(code), numParams, numLocals };
}

function mkReceiverFunc(code: Instr[], numParams: number, numLocals?: number): FunctionBytecode {
  return { ...mkFunc(code, numParams, numLocals), takesReceiver: true };
}

function mkProgram(functions: FunctionBytecode[], constants: Value[]): Program {
  return {
    version: BYTECODE_VERSION,
    functions: List.from(functions),
    constantPools: {
      numbers: List.empty<number>(),
      strings: List.empty<string>(),
      values: List.from(constants),
    },
    variableNames: List.empty<string>(),
    entryPoint: 0,
  };
}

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

function run(prog: Program, args: Value[] = []): { result: VmRunResult; fiber: Fiber } {
  const runtime = __test__createPlatformServices({
    runtime: { functions: services.runtime.functions, types: services.runtime.types },
  }).runtime;
  const vm = new VM(prog, runtime);
  const fiber = vm.spawnFiber(1, 0, List.from(args), mkCtx());
  fiber.instrBudget = 1_000_000;
  const result = vm.runFiber(fiber, {
    onHandleCompleted: () => {},
    enqueueRunnable: () => {},
    getFiber: () => undefined,
  });
  return { result, fiber };
}

function resultOf(prog: Program, args: Value[] = []): Value {
  const { result } = run(prog, args);
  if (result.status !== VmStatus.DONE) assert.fail(`expected DONE, got ${JSON.stringify(result)}`);
  assert.ok(result.result);
  return result.result;
}

function assertNumber(prog: Program, expected: number, args: Value[] = []): void {
  const v = resultOf(prog, args);
  assert.equal(v.t, NativeType.Number);
  assert.equal((v as NumberValue).v, expected);
}

function assertNil(prog: Program): void {
  assert.equal(resultOf(prog).t, NativeType.Nil);
}

function assertFault(prog: Program, code: ErrorCode): void {
  const { result } = run(prog);
  if (result.status !== VmStatus.FAULT) assert.fail(`expected FAULT, got ${JSON.stringify(result)}`);
  assert.equal(result.error.code, code);
}

const RECEIVER = 100;
const ARG0 = 10;
const ARG1 = 20;
const ARG2 = 30;
const SENTINEL = 999;

const K_FUNC = 0;
const K_RECEIVER = 1;
const K_ARG0 = 2;
const K_ARG2 = 4;
const K_SENTINEL = 5;

/** The constant pool of every program below, addressed by the `K_*` indices; the function value names function 1. */
const CONSTANTS: Value[] = [
  mkFunctionValue(1),
  mkNumberValue(RECEIVER),
  mkNumberValue(ARG0),
  mkNumberValue(ARG1),
  mkNumberValue(ARG2),
  mkNumberValue(SENTINEL),
];

const RET: Instr = { op: Op.RET };

function pushConst(a: number): Instr {
  return { op: Op.PUSH_CONST_VAL, a };
}

/** Pushes the first `n` of ARG0, ARG1, ARG2. */
function pushArgs(n: number): Instr[] {
  return [K_ARG0, K_ARG0 + 1, K_ARG2].slice(0, n).map(pushConst);
}

function returnLocal(a: number): Instr[] {
  return [{ op: Op.LOAD_LOCAL, a }, RET];
}

/** A program that calls `callee` as `receiver.f(...)` with `argc` arguments and returns its result. */
function memberCall(argc: number, callee: FunctionBytecode): Program {
  return mkProgram(
    [
      mkFunc([pushConst(K_FUNC), pushConst(K_RECEIVER), ...pushArgs(argc), { op: Op.CALL_MEMBER_ARGS, a: argc }, RET]),
      callee,
    ],
    CONSTANTS
  );
}

/** A program that calls `callee` as `f(...)` through `op` with `argc` arguments and returns its result. */
function bareCall(op: Op.CALL_INDIRECT | Op.CALL_INDIRECT_ARGS, argc: number, callee: FunctionBytecode): Program {
  return mkProgram([mkFunc([pushConst(K_FUNC), ...pushArgs(argc), { op, a: argc }, RET]), callee], CONSTANTS);
}

// ---- CALL_MEMBER_ARGS ----

describe("VM -- CALL_MEMBER_ARGS on a callee that takes a receiver", () => {
  test("the receiver is parameter 0 and the arguments follow it", () => {
    assertNumber(memberCall(2, mkReceiverFunc(returnLocal(0), 3)), RECEIVER);
    assertNumber(memberCall(2, mkReceiverFunc(returnLocal(1), 3)), ARG0);
    assertNumber(memberCall(2, mkReceiverFunc(returnLocal(2), 3)), ARG1);
  });

  test("missing arguments are nil and the receiver stays", () => {
    assertNumber(memberCall(1, mkReceiverFunc(returnLocal(0), 3)), RECEIVER);
    assertNumber(memberCall(1, mkReceiverFunc(returnLocal(1), 3)), ARG0);
    assertNil(memberCall(1, mkReceiverFunc(returnLocal(2), 3)));
    assertNumber(memberCall(0, mkReceiverFunc(returnLocal(0), 3)), RECEIVER);
    assertNil(memberCall(0, mkReceiverFunc(returnLocal(1), 3)));
  });

  test("surplus arguments are dropped", () => {
    assertNumber(memberCall(3, mkReceiverFunc(returnLocal(0), 2)), RECEIVER);
    assertNumber(memberCall(3, mkReceiverFunc(returnLocal(1), 2)), ARG0);
    assertNumber(memberCall(3, mkReceiverFunc(returnLocal(0), 1)), RECEIVER);
  });

  test("the receiver is the value on the stack, not a copy of it", () => {
    const list = mkListValue(CoreTypeIds.Number, List.empty<Value>());
    const prog = mkProgram(
      [mkFunc([pushConst(0), pushConst(1), { op: Op.CALL_MEMBER_ARGS, a: 0 }, RET]), mkReceiverFunc(returnLocal(0), 1)],
      [mkFunctionValue(1), list]
    );
    assert.equal(resultOf(prog), list);
  });

  test("a nil receiver and a string receiver arrive as they are", () => {
    const withReceiver = (receiver: Value, local: number) =>
      mkProgram(
        [
          mkFunc([pushConst(0), pushConst(1), pushConst(2), { op: Op.CALL_MEMBER_ARGS, a: 1 }, RET]),
          mkReceiverFunc(returnLocal(local), 2),
        ],
        [mkFunctionValue(1), receiver, mkNumberValue(ARG0)]
      );
    assertNil(withReceiver(NIL_VALUE, 0));
    assertNumber(withReceiver(NIL_VALUE, 1), ARG0);
    assert.equal((resultOf(withReceiver(mkStringValue("a"), 0)) as StringValue).v, "a");
  });

  test("a closure gets its captures, the receiver and the argument", () => {
    const callClosure = (body: Instr[]) =>
      mkProgram(
        [
          mkFunc([
            pushConst(K_ARG2),
            { op: Op.MAKE_CLOSURE, a: 1, b: 1 },
            pushConst(K_RECEIVER),
            pushConst(K_ARG0),
            { op: Op.CALL_MEMBER_ARGS, a: 1 },
            RET,
          ]),
          mkReceiverFunc(body, 2),
        ],
        CONSTANTS
      );
    assertNumber(callClosure([{ op: Op.LOAD_CAPTURE, a: 0 }, RET]), ARG2);
    assertNumber(callClosure(returnLocal(0)), RECEIVER);
    assertNumber(callClosure(returnLocal(1)), ARG0);
  });
});

describe("VM -- CALL_MEMBER_ARGS on a callee that takes no receiver", () => {
  test("the callee gets the arguments alone", () => {
    assertNumber(memberCall(2, mkFunc(returnLocal(0), 2)), ARG0);
    assertNumber(memberCall(2, mkFunc(returnLocal(1), 2)), ARG1);
  });

  test("missing arguments are nil and surplus ones are dropped", () => {
    assertNil(memberCall(1, mkFunc(returnLocal(1), 2)));
    assertNumber(memberCall(3, mkFunc(returnLocal(0), 1)), ARG0);
    assertNil(memberCall(0, mkFunc(returnLocal(0), 1)));
  });

  test("a callee of no parameters runs", () => {
    assertNumber(memberCall(2, mkFunc([pushConst(K_SENTINEL), RET])), SENTINEL);
  });
});

// ---- CALL_INDIRECT_ARGS / CALL_INDIRECT ----

describe("VM -- CALL_INDIRECT_ARGS on a callee that takes a receiver", () => {
  test("the receiver is nil and the arguments follow it", () => {
    assertNil(bareCall(Op.CALL_INDIRECT_ARGS, 2, mkReceiverFunc(returnLocal(0), 3)));
    assertNumber(bareCall(Op.CALL_INDIRECT_ARGS, 2, mkReceiverFunc(returnLocal(1), 3)), ARG0);
    assertNumber(bareCall(Op.CALL_INDIRECT_ARGS, 2, mkReceiverFunc(returnLocal(2), 3)), ARG1);
  });

  test("arity is lenient on the argument parameters", () => {
    assertNil(bareCall(Op.CALL_INDIRECT_ARGS, 1, mkReceiverFunc(returnLocal(2), 3)));
    assertNumber(bareCall(Op.CALL_INDIRECT_ARGS, 3, mkReceiverFunc(returnLocal(1), 2)), ARG0);
    assertNil(bareCall(Op.CALL_INDIRECT_ARGS, 3, mkReceiverFunc(returnLocal(0), 2)));
    assertNil(bareCall(Op.CALL_INDIRECT_ARGS, 0, mkReceiverFunc(returnLocal(0), 1)));
  });

  test("a callee that takes none gets the first argument as parameter 0", () => {
    assertNumber(bareCall(Op.CALL_INDIRECT_ARGS, 2, mkFunc(returnLocal(0), 2)), ARG0);
  });
});

describe("VM -- CALL_INDIRECT on a callee that takes a receiver", () => {
  test("argc is the number of argument parameters and the receiver is nil", () => {
    assertNil(bareCall(Op.CALL_INDIRECT, 2, mkReceiverFunc(returnLocal(0), 3)));
    assertNumber(bareCall(Op.CALL_INDIRECT, 2, mkReceiverFunc(returnLocal(1), 3)), ARG0);
    assertNumber(bareCall(Op.CALL_INDIRECT, 2, mkReceiverFunc(returnLocal(2), 3)), ARG1);
  });

  test("any other argc faults, numParams included", () => {
    assertFault(bareCall(Op.CALL_INDIRECT, 3, mkReceiverFunc(returnLocal(0), 3)), ErrorCode.ScriptError);
    assertFault(bareCall(Op.CALL_INDIRECT, 1, mkReceiverFunc(returnLocal(0), 3)), ErrorCode.ScriptError);
  });

  test("a callee that takes none has numParams argument parameters", () => {
    assertNumber(bareCall(Op.CALL_INDIRECT, 2, mkFunc(returnLocal(0), 2)), ARG0);
    assertFault(bareCall(Op.CALL_INDIRECT, 1, mkFunc(returnLocal(0), 2)), ErrorCode.ScriptError);
    assertFault(bareCall(Op.CALL_INDIRECT, 3, mkFunc(returnLocal(0), 2)), ErrorCode.ScriptError);
  });
});

// ---- Faults ----

describe("VM -- faults of a call that supplies a receiver", () => {
  test("a member call of a value that is no function is a ScriptError", () => {
    const callOf = (value: Value) =>
      mkProgram(
        [mkFunc([pushConst(0), pushConst(1), pushConst(1), { op: Op.CALL_MEMBER_ARGS, a: 1 }, RET])],
        [value, mkNumberValue(RECEIVER)]
      );
    assertFault(callOf(mkNumberValue(1)), ErrorCode.ScriptError);
    assertFault(callOf(NIL_VALUE), ErrorCode.ScriptError);
  });

  test("a member call of a function id out of range is a ScriptError", () => {
    const callOf = (funcId: number) =>
      mkProgram(
        [mkFunc([pushConst(0), pushConst(1), { op: Op.CALL_MEMBER_ARGS, a: 0 }, RET])],
        [mkFunctionValue(funcId), mkNumberValue(RECEIVER)]
      );
    assertFault(callOf(9), ErrorCode.ScriptError);
    assertFault(callOf(-1), ErrorCode.ScriptError);
  });

  test("a member call with too few values on the stack is a StackUnderflow", () => {
    const noReceiver = mkProgram(
      [mkFunc([pushConst(K_FUNC), { op: Op.CALL_MEMBER_ARGS, a: 0 }, RET]), mkReceiverFunc(returnLocal(0), 1)],
      CONSTANTS
    );
    assertFault(noReceiver, ErrorCode.StackUnderflow);
    const emptyStack = mkProgram([mkFunc([{ op: Op.CALL_MEMBER_ARGS, a: 2 }, RET])], CONSTANTS);
    assertFault(emptyStack, ErrorCode.StackUnderflow);
  });

  test("a function that member-calls itself without end is a StackOverflow", () => {
    const callSelf = mkReceiverFunc(
      [pushConst(K_FUNC), { op: Op.LOAD_LOCAL, a: 0 }, { op: Op.CALL_MEMBER_ARGS, a: 0 }, RET],
      1
    );
    assertFault(memberCall(0, callSelf), ErrorCode.StackOverflow);
  });

  test("a callee that declares a receiver and has numParams 0 is a ScriptError under each instruction", () => {
    const malformed = mkReceiverFunc([pushConst(K_SENTINEL), RET], 0);
    assertFault(memberCall(1, malformed), ErrorCode.ScriptError);
    assertFault(bareCall(Op.CALL_INDIRECT_ARGS, 1, malformed), ErrorCode.ScriptError);
    assertFault(bareCall(Op.CALL_INDIRECT, 0, malformed), ErrorCode.ScriptError);
  });
});

// ---- CALL, a spawned fiber, the caller's stack, locals ----

describe("VM -- CALL and a spawned fiber on a function that takes a receiver", () => {
  test("CALL passes the receiver as its first argument, with argc equal to numParams", () => {
    const callWith = (args: Instr[]) =>
      mkProgram(
        [mkFunc([...args, { op: Op.CALL, a: 1, b: args.length }, RET]), mkReceiverFunc(returnLocal(0), 2)],
        CONSTANTS
      );
    assertNumber(callWith([pushConst(K_RECEIVER), pushConst(K_ARG0)]), RECEIVER);
    assertFault(callWith([pushConst(K_ARG0)]), ErrorCode.ScriptError);
  });

  test("a fiber passes its first argument as the receiver", () => {
    const prog = (local: number) => mkProgram([mkReceiverFunc(returnLocal(local), 2)], CONSTANTS);
    const args = [mkNumberValue(1), mkNumberValue(2)];
    assertNumber(prog(0), 1, args);
    assertNumber(prog(1), 2, args);
  });
});

describe("VM -- the frame of a call that supplies a receiver", () => {
  /** Runs `call` above a sentinel, pops its result and checks that the sentinel is what is left. */
  function assertStackRestored(call: Instr[], callee: FunctionBytecode): void {
    const prog = mkProgram([mkFunc([pushConst(K_SENTINEL), ...call, { op: Op.POP }, RET]), callee], CONSTANTS);
    const { result, fiber } = run(prog);
    if (result.status !== VmStatus.DONE) assert.fail(`expected DONE, got ${JSON.stringify(result)}`);
    assert.equal((result.result as NumberValue).v, SENTINEL);
    assert.equal(fiber.vstack.size(), 1);
  }

  test("the call leaves its result alone on the caller's stack", () => {
    const member: Instr[] = [
      pushConst(K_FUNC),
      pushConst(K_RECEIVER),
      pushConst(K_ARG0),
      { op: Op.CALL_MEMBER_ARGS, a: 1 },
    ];
    assertStackRestored(member, mkReceiverFunc(returnLocal(0), 2));
    assertStackRestored(member, mkFunc(returnLocal(0), 1));
    assertStackRestored(
      [pushConst(K_FUNC), pushConst(K_ARG0), { op: Op.CALL_INDIRECT_ARGS, a: 1 }],
      mkReceiverFunc(returnLocal(1), 2)
    );
  });

  test("locals after the parameters start nil", () => {
    assertNil(memberCall(1, mkReceiverFunc(returnLocal(2), 2, 3)));
    // A surplus argument is dropped, so it does not reach the local after the parameters.
    assertNil(memberCall(3, mkReceiverFunc(returnLocal(2), 2, 3)));
    assertNil(bareCall(Op.CALL_INDIRECT_ARGS, 3, mkReceiverFunc(returnLocal(2), 2, 3)));
  });
});
