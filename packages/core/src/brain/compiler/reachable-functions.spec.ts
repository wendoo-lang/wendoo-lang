/** Which functions of a program can run from given ones (`reachableFunctions`), on hand-made functions. */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Dict, List } from "@wendoo/core";
import { actionFuncIds, reachableFunctions } from "@wendoo/core/brain/compiler";
import { type Instr, mkFunctionValue, mkNumberValue, Op, type Value } from "@wendoo/core/runtime";

interface Setup {
  readonly constants?: readonly Value[];
  readonly systems?: ReadonlyMap<number, { initFuncId?: number; thinkFuncId?: number }>;
}

/** The ids reached from function 0 where function `i` has the code `codes[i]`, in ascending order. */
function reachedFromFirst(codes: readonly (readonly Instr[])[], { constants = [], systems }: Setup = {}): number[] {
  const functions = List.from(codes.map((code) => ({ code: List.from(code), numParams: 0 })));
  const constantPools = { numbers: List.empty<number>(), strings: List.empty<string>(), values: List.from(constants) };
  const reached = reachableFunctions({ functions, constantPools }, List.from([0]), new Dict([...(systems ?? [])]));
  return reached.toArray().sort((a, b) => a - b);
}

const ret: Instr = { op: Op.RET };
const call = (funcId: number): Instr => ({ op: Op.CALL, a: funcId, b: 0 });

describe("the functions reachable from a root", () => {
  test("are the root alone where it leads nowhere, whatever a function nothing reaches does", () => {
    assert.deepEqual(reachedFromFirst([[ret], [call(2), ret], [ret]]), [0]);
  });

  test("are those it calls, and those they call", () => {
    assert.deepEqual(reachedFromFirst([[call(2), ret], [ret], [call(3), ret], [ret]]), [0, 2, 3]);
  });

  test("are each function of a cycle, once", () => {
    assert.deepEqual(reachedFromFirst([[call(1), ret], [call(2), ret], [call(0), call(2), ret], [ret]]), [0, 1, 2]);
  });

  test("are those it makes a closure of or spawns as a rule", () => {
    const code: Instr[] = [{ op: Op.MAKE_CLOSURE, a: 1, b: 0 }, { op: Op.SPAWN_RULE, a: 3 }, ret];
    assert.deepEqual(reachedFromFirst([code, [ret], [ret], [ret]]), [0, 1, 3]);
  });

  test("are those of a function value among the constants it pushes, its captured ones included", () => {
    const capturing = mkFunctionValue(1, List.from<Value>([mkNumberValue(3), mkFunctionValue(2)]));
    const constants = [mkFunctionValue(3), capturing];
    assert.deepEqual(
      reachedFromFirst([[{ op: Op.PUSH_CONST_VAL, a: 1 }, ret], [ret], [ret], [ret]], { constants }),
      [0, 1, 2]
    );
  });

  for (const op of [Op.LOAD_SYSTEM_VAR, Op.STORE_SYSTEM_VAR]) {
    test(`are the init and the think of the System whose slot it names in ${Op[op]}, and of no other`, () => {
      const systems = new Map([
        [4, { initFuncId: 1, thinkFuncId: 2 }],
        [5, { initFuncId: 3 }],
      ]);
      assert.deepEqual(reachedFromFirst([[{ op, a: 4 }, ret], [ret], [ret], [ret]], { systems }), [0, 1, 2]);
    });
  }
});

test("the functions of an action are its body and the hooks it has", () => {
  assert.deepEqual(actionFuncIds({ entryFuncId: 4 }).toArray(), [4]);
  assert.deepEqual(
    actionFuncIds({ entryFuncId: 4, initializerFuncId: 0, activationFuncId: 7, deactivationFuncId: 2 }).toArray(),
    [4, 0, 7, 2]
  );
});
