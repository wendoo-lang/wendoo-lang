/**
 * Unit tests for {@link instrOperandMismatch}, the operand-shape validator
 * shared by the bytecode emitter and the binary codec, and for
 * {@link callSiteCount}.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import {
  callSiteCount,
  type FunctionBytecode,
  type Instr,
  instrOperandMismatch,
  OPERAND_SCHEMA,
  Op,
} from "@wendoo/core/runtime";

function fn(code: Instr[]): FunctionBytecode {
  return { code: List.from(code), numParams: 0 };
}

describe("instrOperandMismatch", () => {
  test("accepts a schema-shaped instruction for every opcode", () => {
    for (const key of Object.keys(OPERAND_SCHEMA)) {
      const op = Number(key);
      const schema = OPERAND_SCHEMA[op as Op];
      const instr: { op: number; a?: number; b?: number; c?: number } = { op };
      const slots: Array<"a" | "b" | "c"> = ["a", "b", "c"];
      // Fill every required slot; leave a trailing optional slot absent.
      for (let i = 0; i < schema.length; i++) {
        if (!schema[i].optional) {
          instr[slots[i]] = i + 1;
        }
      }
      assert.equal(instrOperandMismatch(instr), undefined, `opcode ${op} should be valid`);
    }
  });

  test("accepts an optional trailing operand present or absent", () => {
    assert.equal(instrOperandMismatch({ op: Op.LIST_NEW, a: 0 }), undefined);
    assert.equal(instrOperandMismatch({ op: Op.LIST_NEW, a: 0, b: 5 }), undefined);
  });

  test("rejects an unknown opcode", () => {
    const reason = instrOperandMismatch({ op: 9999 as Op, a: 1 });
    assert.match(reason ?? "", /unknown opcode 9999/);
  });

  test("rejects operands that are not a contiguous a,b,c prefix", () => {
    assert.match(instrOperandMismatch({ op: Op.POP, b: 1 }) ?? "", /contiguous/);
    assert.match(instrOperandMismatch({ op: Op.CALL, a: 1, c: 3 }) ?? "", /contiguous/);
  });

  test("rejects a missing required operand", () => {
    assert.match(instrOperandMismatch({ op: Op.HOST_CALL, a: 1 }) ?? "", /expects 3\.\.3 operands, got 1/);
  });

  test("rejects an extra operand", () => {
    assert.match(instrOperandMismatch({ op: Op.RET, a: 1 }) ?? "", /expects 0\.\.0 operands, got 1/);
  });
});

describe("callSiteCount", () => {
  test("is 0 for functions that hold no call instruction", () => {
    assert.equal(callSiteCount(List.empty()), 0);
    assert.equal(
      callSiteCount(List.from([fn([{ op: Op.CALL, a: 0, b: 0 }, { op: Op.PUSH_CONST_NUM, a: 7 }, { op: Op.RET }])])),
      0
    );
  });

  test("is one more than the largest call-site operand, over every call opcode", () => {
    const ops = [
      Op.HOST_CALL,
      Op.HOST_CALL_ASYNC,
      Op.HOST_CALL_DETACHED,
      Op.ACTION_CALL,
      Op.ACTION_CALL_ASYNC,
      Op.HOST_ACTION_CALL,
      Op.HOST_ACTION_CALL_ASYNC,
    ];
    for (const op of ops) {
      // The opcode under test carries the largest operand, in the second function.
      const functions = List.from([
        fn([{ op: Op.HOST_CALL, a: 0, b: 0, c: 3 }]),
        fn([
          { op, a: 0, b: 0, c: 9 },
          { op: Op.CALL, a: 50, b: 0 },
        ]),
      ]);
      assert.equal(callSiteCount(functions), 10, Op[op]);
    }
  });
});
