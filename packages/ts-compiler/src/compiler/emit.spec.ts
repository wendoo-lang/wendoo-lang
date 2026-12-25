import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compiler } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import { mkFunctionValue, mkNumberValue, mkStringValue, Op } from "@wendoo/core/runtime";
import { emitFunction } from "./emit.js";
import type { IrNode } from "./ir.js";

const services = __test__createBrainServices();

/** Emits `ir` as a function of two parameters over `pool`, with the receiver flag passed as given. */
function emit(ir: readonly IrNode[], takesReceiver?: boolean, pool = new compiler.ConstantPool()) {
  const result = emitFunction(
    ir,
    2,
    2,
    "f",
    pool,
    undefined,
    undefined,
    undefined,
    undefined,
    services.runtime.functions,
    0,
    takesReceiver
  );
  assert.deepEqual(result.diagnostics, []);
  return result.bytecode;
}

describe("emitFunction: a function that takes a receiver", () => {
  test("a CallMemberArgs node is one CALL_MEMBER_ARGS with its argument count", () => {
    const { code } = emit([
      { kind: "PushConst", value: mkFunctionValue(0) },
      { kind: "PushConst", value: mkNumberValue(100) },
      { kind: "PushConst", value: mkNumberValue(10) },
      { kind: "CallMemberArgs", argc: 1 },
      { kind: "Return" },
    ]);
    assert.equal(code.size(), 5);
    assert.deepEqual(code.get(3), { op: Op.CALL_MEMBER_ARGS, a: 1 });
  });

  test("the function record holds the flag only when it is true", () => {
    const ir: IrNode[] = [{ kind: "LoadLocal", index: 0 }, { kind: "Return" }];
    const taking = emit(ir, true);
    assert.equal(taking.takesReceiver, true);
    assert.equal(taking.numParams, 2);
    assert.ok(!("takesReceiver" in emit(ir, false)));
    assert.ok(!("takesReceiver" in emit(ir)));
  });
});

describe("emitFunction: a store back into a field", () => {
  test("a SetFieldBack node puts its name below the value and ends in SET_FIELD_BACK", () => {
    const pool = new compiler.ConstantPool();
    pool.addString("other");
    const nameIdx = pool.addString("pos");
    const { code } = emit(
      [
        { kind: "LoadLocal", index: 0 },
        { kind: "LoadLocal", index: 1 },
        { kind: "SetFieldBack", fieldName: "pos" },
        { kind: "Return" },
      ],
      undefined,
      pool
    );
    assert.deepEqual(code.toArray().slice(2), [
      { op: Op.PUSH_CONST_STR, a: nameIdx },
      { op: Op.SWAP },
      { op: Op.SET_FIELD_BACK },
      { op: Op.RET },
    ]);
  });

  test("a SetFieldBackDynamic node is one SET_FIELD_BACK", () => {
    const { code } = emit([
      { kind: "LoadLocal", index: 0 },
      { kind: "PushConst", value: mkStringValue("pos") },
      { kind: "LoadLocal", index: 1 },
      { kind: "SetFieldBackDynamic" },
      { kind: "Return" },
    ]);
    assert.deepEqual(code.toArray().slice(3), [{ op: Op.SET_FIELD_BACK }, { op: Op.RET }]);
  });
});
