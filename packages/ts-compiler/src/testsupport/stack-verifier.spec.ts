import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NIL_VALUE } from "@wendoo/core/runtime";
import { type LoweredFunctionCheck, setLoweredFunctionCheck } from "../compiler/emit.js";
import type { IrNode } from "../compiler/ir.js";
import { compileUserSource } from "./run-user-source.js";
import { type StackProblemKind, verifyStack } from "./stack-verifier.js";

const push: IrNode = { kind: "PushConst", value: NIL_VALUE };
const pop: IrNode = { kind: "Pop" };
const ret: IrNode = { kind: "Return" };
const label = (labelId: number): IrNode => ({ kind: "Label", labelId });
const jump = (labelId: number): IrNode => ({ kind: "Jump", labelId });
const jumpIfFalse = (labelId: number): IrNode => ({ kind: "JumpIfFalse", labelId });
const jumpIfTrue = (labelId: number): IrNode => ({ kind: "JumpIfTrue", labelId });

const LOOP_BODY = 1;
const LOOP_CONDITION = 2;

/** A loop whose condition stands after its body, so only the backward jump of the condition reaches the body. */
function loopOf(...body: IrNode[]): IrNode[] {
  return [
    jump(LOOP_CONDITION),
    label(LOOP_BODY),
    ...body,
    label(LOOP_CONDITION),
    push,
    jumpIfTrue(LOOP_BODY),
    push,
    ret,
  ];
}

const ELSE = 1;
const END = 2;

/** An if/else that returns the value its branches leave. */
function branchesOf(whenTrue: IrNode[], whenFalse: IrNode[]): IrNode[] {
  return [push, jumpIfFalse(ELSE), ...whenTrue, jump(END), label(ELSE), ...whenFalse, label(END), ret];
}

describe("the stack verifier: consistent IR has no problem", () => {
  const cases: [string, IrNode[]][] = [
    ["a push and a return", [push, ret]],
    ["two branches that meet at one height", branchesOf([push], [push])],
    ["a loop whose body only a later backward jump reaches", loopOf(push, pop)],
    // The emitted IR has a buffer of two slots and a StackSetRel that moves the value into slot 1.
    [
      "a host call that names its argument slots",
      [push, { kind: "HostCall", fnName: "f", argc: 2, argSlotIds: [1] }, ret],
    ],
    [
      "a member call above its function value, its receiver and its arguments",
      [push, push, push, push, { kind: "CallMemberArgs", argc: 2 }, ret],
    ],
    [
      "a store-back above its struct and its value",
      [push, push, { kind: "SetFieldBack", fieldName: "x" }, push, push, { kind: "SetFieldBackDynamic" }, ret],
    ],
    ["nodes no path reaches", [push, ret, pop, { kind: "StackSetRel", d: 5 }, push, push, ret, pop]],
    // The debugger's boundary on an Await is inside an expression, whose other operands are on the stack.
    [
      "an Await marked as a statement above height zero",
      [push, push, { kind: "Await", isStatementBoundary: true }, pop, ret],
    ],
  ];
  for (const [title, ir] of cases) {
    test(title, () => {
      assert.deepEqual(verifyStack(ir), []);
    });
  }
});

describe("the stack verifier: each kind of problem", () => {
  const cases: [string, IrNode[], StackProblemKind, number][] = [
    ["a Pop on an empty stack", [pop, push, ret], "underflow", 0],
    ["a Return on an empty stack", [ret], "underflow", 0],
    [
      "a member call with its receiver left out",
      [push, push, push, { kind: "CallMemberArgs", argc: 2 }, ret],
      "underflow",
      3,
    ],
    ["a store-back with its struct left out", [push, { kind: "SetFieldBack", fieldName: "x" }, ret], "underflow", 1],
    [
      "a store-back by a name on the stack with its struct left out",
      [push, push, { kind: "SetFieldBackDynamic" }, ret],
      "underflow",
      2,
    ],
    ["two branches that meet at different heights", branchesOf([push], [push, push]), "join", 7],
    ["a loop body that leaves a value", loopOf(push, push, pop), "join", 5],
    [
      "a StackSetRel below the bottom of the stack",
      [push, push, { kind: "StackSetRel", d: 1 }, ret],
      "set-out-of-reach",
      2,
    ],
    ["a Return above another value", [push, push, ret], "return-leaves-values", 2],
    [
      "a statement that starts with a value on the stack",
      [push, { ...push, isStatementBoundary: true }, pop, ret],
      "statement-not-at-zero",
      1,
    ],
    ["IR that ends without a Return", [push, pop], "runs-off-end", 2],
    ["empty IR", [], "runs-off-end", 0],
  ];
  for (const [title, ir, kind, index] of cases) {
    test(title, () => {
      const found = verifyStack(ir).map((problem) => ({ kind: problem.kind, index: problem.index }));
      assert.deepEqual(found, [{ kind, index }]);
    });
  }
});

describe("the check of lowered functions", () => {
  const source = `import { Sensor, type Context } from "wendoo";
function twice(n: number): number { return n * 2; }
export default Sensor({ name: "checked", onExecute(ctx: Context): number { return twice(3); } });`;

  /** Compiles `source` with `check` in place of the installed check, which is put back. */
  function compileWith(check: LoweredFunctionCheck) {
    const replaced = setLoweredFunctionCheck(check);
    try {
      return compileUserSource(source);
    } finally {
      setLoweredFunctionCheck(replaced);
    }
  }

  test("a compile calls it for every function of the program", () => {
    const checked: string[] = [];
    const compiled = compileWith((ir, name) => {
      assert.ok(ir.length > 0, name);
      checked.push(name);
    }).results.get("entry.ts");
    assert.ok(compiled?.program);
    assert.deepEqual(
      checked,
      compiled.program.functions.toArray().map((fn) => fn.name)
    );
    assert.ok(checked.includes("twice"), checked.join(", "));
  });

  test("a check that throws makes the compile throw", () => {
    const thrown = new Error("refused by the check");
    assert.throws(
      () =>
        compileWith(() => {
          throw thrown;
        }),
      (error) => error === thrown
    );
  });
});
