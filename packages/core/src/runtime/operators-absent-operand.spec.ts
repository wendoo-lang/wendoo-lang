/**
 * Every core operator host function called with an operand that is nothing
 * (nil), and, where the operator takes numbers, with not-a-number, pinning the
 * rule for its class: arithmetic is nil, a number or string comparison is
 * false, string `+` is nil, the comparisons with nil test presence, an enum
 * comparison is false, boolean `not` is true, and boolean `==` and `!=` are
 * false. Boolean `not`, `==`, and `!=` are also pinned on operands that are
 * neither a boolean nor nothing.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { List } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  CoreFuncId,
  ErrorCode,
  type ExecutionContext,
  FALSE_VALUE,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  TRUE_VALUE,
  UNKNOWN_VALUE,
  type Value,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";

const services = __test__createBrainServices();

const ctx: ExecutionContext = {
  services: __test__createPlatformServices(),
  getVariableBySlot: () => NIL_VALUE,
  setVariableBySlot: () => {},
  getSystemVarBySlot: () => NIL_VALUE,
  setSystemVarBySlot: () => {},
  time: 0,
  dt: 0,
  currentTick: 0,
};

/** Calls the core sync host function `fnId` with `args` as its positional arg buffer. */
function call(fnId: number, ...args: Value[]): Value {
  const entry = services.runtime.functions.getSyncById(fnId);
  assert.ok(entry, `no sync host function registered for id ${fnId}`);
  return entry.fn.exec(ctx, List.from(args));
}

const NAN = mkNumberValue(Number.NaN);
const ONE = mkNumberValue(1);
const ERROR_VALUE: Value = { t: "err", e: { code: ErrorCode.ScriptError, message: "operand" } };

/** A name for `v` in a test message. */
function describeValue(v: Value): string {
  switch (v.t) {
    case NativeType.Number:
    case NativeType.Boolean:
      return `${v.t} ${v.v}`;
    case NativeType.String:
      return `string "${v.v}"`;
    default:
      return String(v.t);
  }
}

/** Every binary arithmetic and bitwise operator over numbers, by host function id. */
const BINARY_ARITHMETIC: readonly [string, number][] = [
  ["+", CoreFuncId.OpAddNumber],
  ["-", CoreFuncId.OpSubtractNumber],
  ["*", CoreFuncId.OpMultiplyNumber],
  ["/", CoreFuncId.OpDivideNumber],
  ["%", CoreFuncId.OpModuloNumber],
  ["**", CoreFuncId.OpPowerNumber],
  ["&", CoreFuncId.OpBitwiseAndNumber],
  ["|", CoreFuncId.OpBitwiseOrNumber],
  ["^", CoreFuncId.OpBitwiseXorNumber],
  ["<<", CoreFuncId.OpLeftShiftNumber],
  [">>", CoreFuncId.OpRightShiftNumber],
];

/** Every unary arithmetic operator over numbers, by host function id. */
const UNARY_ARITHMETIC: readonly [string, number][] = [
  ["negate", CoreFuncId.OpNegateNumber],
  ["bitwise not", CoreFuncId.OpBitwiseNotNumber],
];

/** Every comparison over numbers, by host function id. */
const NUMBER_COMPARISONS: readonly [string, number][] = [
  ["<", CoreFuncId.OpLessThanNumber],
  ["<=", CoreFuncId.OpLessThanOrEqualToNumber],
  [">", CoreFuncId.OpGreaterThanNumber],
  [">=", CoreFuncId.OpGreaterThanOrEqualToNumber],
  ["==", CoreFuncId.OpEqualToNumber],
  ["!=", CoreFuncId.OpNotEqualToNumber],
];

/** Operands that make a number operator's operand invalid: nothing, not-a-number, and a value of another kind. */
const INVALID_NUMBER_OPERANDS: readonly Value[] = [NIL_VALUE, NAN, TRUE_VALUE, mkStringValue("1")];

describe("arithmetic on an operand that is nothing, not-a-number, or not a number is nil", () => {
  for (const [name, fnId] of BINARY_ARITHMETIC) {
    test(`${name}`, () => {
      for (const bad of INVALID_NUMBER_OPERANDS) {
        assert.deepEqual(call(fnId, bad, ONE), NIL_VALUE, `${describeValue(bad)} ${name} 1`);
        assert.deepEqual(call(fnId, ONE, bad), NIL_VALUE, `1 ${name} ${describeValue(bad)}`);
        assert.deepEqual(call(fnId, bad, bad), NIL_VALUE, `${describeValue(bad)} ${name} ${describeValue(bad)}`);
      }
    });
  }

  for (const [name, fnId] of UNARY_ARITHMETIC) {
    test(`${name}`, () => {
      for (const bad of INVALID_NUMBER_OPERANDS) {
        assert.deepEqual(call(fnId, bad), NIL_VALUE, `${name} ${describeValue(bad)}`);
      }
    });
  }
});

describe("an arithmetic result that is not-a-number is nil", () => {
  test("a power whose result is not-a-number", () => {
    assert.deepEqual(call(CoreFuncId.OpPowerNumber, mkNumberValue(-1), mkNumberValue(0.5)), NIL_VALUE);
  });

  test("infinity minus infinity, and infinity times zero", () => {
    const inf = mkNumberValue(Number.POSITIVE_INFINITY);
    assert.deepEqual(call(CoreFuncId.OpSubtractNumber, inf, inf), NIL_VALUE);
    assert.deepEqual(call(CoreFuncId.OpMultiplyNumber, inf, mkNumberValue(0)), NIL_VALUE);
  });

  test("/ and % by a zero of either sign", () => {
    for (const zero of [mkNumberValue(0), mkNumberValue(-0)]) {
      assert.deepEqual(call(CoreFuncId.OpDivideNumber, ONE, zero), NIL_VALUE);
      assert.deepEqual(call(CoreFuncId.OpModuloNumber, ONE, zero), NIL_VALUE);
    }
  });
});

describe("a number comparison with an operand that is nothing, not-a-number, or not a number is false", () => {
  for (const [name, fnId] of NUMBER_COMPARISONS) {
    test(`${name}`, () => {
      for (const bad of INVALID_NUMBER_OPERANDS) {
        assert.deepEqual(call(fnId, bad, ONE), FALSE_VALUE, `${describeValue(bad)} ${name} 1`);
        assert.deepEqual(call(fnId, ONE, bad), FALSE_VALUE, `1 ${name} ${describeValue(bad)}`);
        assert.deepEqual(call(fnId, bad, bad), FALSE_VALUE, `${describeValue(bad)} ${name} ${describeValue(bad)}`);
      }
    });
  }
});

describe("string operators on an operand that is nothing or not a string", () => {
  const text = mkStringValue("a");
  const invalid: readonly Value[] = [NIL_VALUE, ONE, TRUE_VALUE];

  test("+ is nil", () => {
    for (const bad of invalid) {
      assert.deepEqual(call(CoreFuncId.OpAddString, bad, text), NIL_VALUE, `${describeValue(bad)} + "a"`);
      assert.deepEqual(call(CoreFuncId.OpAddString, text, bad), NIL_VALUE, `"a" + ${describeValue(bad)}`);
      assert.deepEqual(call(CoreFuncId.OpAddString, bad, bad), NIL_VALUE, `${describeValue(bad)} twice`);
    }
  });

  for (const [name, fnId] of [
    ["==", CoreFuncId.OpEqualToString],
    ["!=", CoreFuncId.OpNotEqualToString],
  ] as const) {
    test(`${name} is false`, () => {
      for (const bad of invalid) {
        assert.deepEqual(call(fnId, bad, text), FALSE_VALUE, `${describeValue(bad)} ${name} "a"`);
        assert.deepEqual(call(fnId, text, bad), FALSE_VALUE, `"a" ${name} ${describeValue(bad)}`);
        assert.deepEqual(call(fnId, bad, bad), FALSE_VALUE, `${describeValue(bad)} ${name} itself`);
      }
    });
  }
});

describe("the comparisons with nil test presence", () => {
  test("nil == nil is true, nil != nil is false, and not nil is true", () => {
    assert.deepEqual(call(CoreFuncId.OpEqualToNil, NIL_VALUE, NIL_VALUE), TRUE_VALUE);
    assert.deepEqual(call(CoreFuncId.OpNotEqualToNil, NIL_VALUE, NIL_VALUE), FALSE_VALUE);
    assert.deepEqual(call(CoreFuncId.OpNotNil, NIL_VALUE), TRUE_VALUE);
  });

  const typed: readonly {
    readonly name: string;
    readonly present: readonly Value[];
    readonly eqTypeNil: number;
    readonly eqNilType: number;
    readonly neTypeNil: number;
    readonly neNilType: number;
  }[] = [
    {
      name: "number",
      present: [mkNumberValue(0), NAN, ONE],
      eqTypeNil: CoreFuncId.OpEqualToNumberNil,
      eqNilType: CoreFuncId.OpEqualToNilNumber,
      neTypeNil: CoreFuncId.OpNotEqualToNumberNil,
      neNilType: CoreFuncId.OpNotEqualToNilNumber,
    },
    {
      name: "boolean",
      present: [FALSE_VALUE, TRUE_VALUE],
      eqTypeNil: CoreFuncId.OpEqualToBooleanNil,
      eqNilType: CoreFuncId.OpEqualToNilBoolean,
      neTypeNil: CoreFuncId.OpNotEqualToBooleanNil,
      neNilType: CoreFuncId.OpNotEqualToNilBoolean,
    },
    {
      name: "string",
      present: [mkStringValue(""), mkStringValue("a")],
      eqTypeNil: CoreFuncId.OpEqualToStringNil,
      eqNilType: CoreFuncId.OpEqualToNilString,
      neTypeNil: CoreFuncId.OpNotEqualToStringNil,
      neNilType: CoreFuncId.OpNotEqualToNilString,
    },
  ];
  for (const entry of typed) {
    test(`a ${entry.name} operand that is nothing is == nil and not != nil, in either order`, () => {
      assert.deepEqual(call(entry.eqTypeNil, NIL_VALUE, NIL_VALUE), TRUE_VALUE);
      assert.deepEqual(call(entry.eqNilType, NIL_VALUE, NIL_VALUE), TRUE_VALUE);
      assert.deepEqual(call(entry.neTypeNil, NIL_VALUE, NIL_VALUE), FALSE_VALUE);
      assert.deepEqual(call(entry.neNilType, NIL_VALUE, NIL_VALUE), FALSE_VALUE);
    });

    test(`a present ${entry.name} operand, a falsy one included, is != nil and not == nil, in either order`, () => {
      for (const value of entry.present) {
        const label = describeValue(value);
        assert.deepEqual(call(entry.eqTypeNil, value, NIL_VALUE), FALSE_VALUE, `${label} == nil`);
        assert.deepEqual(call(entry.eqNilType, NIL_VALUE, value), FALSE_VALUE, `nil == ${label}`);
        assert.deepEqual(call(entry.neTypeNil, value, NIL_VALUE), TRUE_VALUE, `${label} != nil`);
        assert.deepEqual(call(entry.neNilType, NIL_VALUE, value), TRUE_VALUE, `nil != ${label}`);
      }
    });
  }
});

describe("an enum comparison with an operand that is not an enum value of the same type is false", () => {
  const red: Value = { t: NativeType.Enum, typeId: mkTypeId(NativeType.Enum, "OperatorsAbsentSpecColor"), v: "red" };
  const otherRed: Value = {
    t: NativeType.Enum,
    typeId: mkTypeId(NativeType.Enum, "OperatorsAbsentSpecShade"),
    v: "red",
  };

  for (const [name, fnId] of [
    ["==", CoreFuncId.OpEqualToEnum],
    ["!=", CoreFuncId.OpNotEqualToEnum],
  ] as const) {
    test(`${name}`, () => {
      assert.deepEqual(call(fnId, NIL_VALUE, red), FALSE_VALUE, `nil ${name} red`);
      assert.deepEqual(call(fnId, red, NIL_VALUE), FALSE_VALUE, `red ${name} nil`);
      assert.deepEqual(call(fnId, NIL_VALUE, NIL_VALUE), FALSE_VALUE, `nil ${name} nil`);
      assert.deepEqual(call(fnId, red, otherRed), FALSE_VALUE, `red ${name} red of another type`);
    });
  }
});

describe("boolean not, ==, and != on an operand that is nothing", () => {
  test("not of nothing is true", () => {
    assert.deepEqual(call(CoreFuncId.OpNotBoolean, NIL_VALUE), TRUE_VALUE);
  });

  test("== with one operand that is nothing is false, against true and against false, in either order", () => {
    for (const present of [TRUE_VALUE, FALSE_VALUE]) {
      assert.deepEqual(call(CoreFuncId.OpEqualToBoolean, NIL_VALUE, present), FALSE_VALUE, `nil == ${present.v}`);
      assert.deepEqual(call(CoreFuncId.OpEqualToBoolean, present, NIL_VALUE), FALSE_VALUE, `${present.v} == nil`);
    }
  });

  test("!= with one operand that is nothing is false, against true and against false, in either order", () => {
    for (const present of [TRUE_VALUE, FALSE_VALUE]) {
      assert.deepEqual(call(CoreFuncId.OpNotEqualToBoolean, NIL_VALUE, present), FALSE_VALUE, `nil != ${present.v}`);
      assert.deepEqual(call(CoreFuncId.OpNotEqualToBoolean, present, NIL_VALUE), FALSE_VALUE, `${present.v} != nil`);
    }
  });

  test("== and != with both operands nothing are false", () => {
    assert.deepEqual(call(CoreFuncId.OpEqualToBoolean, NIL_VALUE, NIL_VALUE), FALSE_VALUE);
    assert.deepEqual(call(CoreFuncId.OpNotEqualToBoolean, NIL_VALUE, NIL_VALUE), FALSE_VALUE);
  });
});

describe("boolean not, ==, and != on an operand that is neither a boolean nor nothing", () => {
  const notBooleans: readonly Value[] = [
    ONE,
    mkNumberValue(0),
    mkStringValue("x"),
    VOID_VALUE,
    UNKNOWN_VALUE,
    ERROR_VALUE,
  ];

  test("not is true", () => {
    for (const bad of notBooleans) {
      assert.deepEqual(call(CoreFuncId.OpNotBoolean, bad), TRUE_VALUE, `not ${describeValue(bad)}`);
    }
  });

  for (const [name, fnId] of [
    ["==", CoreFuncId.OpEqualToBoolean],
    ["!=", CoreFuncId.OpNotEqualToBoolean],
  ] as const) {
    test(`${name} with one such operand is false, against true and against false, in either order`, () => {
      for (const bad of notBooleans) {
        for (const present of [TRUE_VALUE, FALSE_VALUE]) {
          const label = describeValue(bad);
          assert.deepEqual(call(fnId, bad, present), FALSE_VALUE, `${label} ${name} ${present.v}`);
          assert.deepEqual(call(fnId, present, bad), FALSE_VALUE, `${present.v} ${name} ${label}`);
        }
      }
    });

    test(`${name} with both operands such is false`, () => {
      for (const bad of notBooleans) {
        assert.deepEqual(call(fnId, bad, bad), FALSE_VALUE, `${describeValue(bad)} ${name} itself`);
        assert.deepEqual(call(fnId, bad, NIL_VALUE), FALSE_VALUE, `${describeValue(bad)} ${name} nil`);
      }
    });
  }
});

describe("boolean not, ==, and != on two booleans", () => {
  test("not negates", () => {
    assert.deepEqual(call(CoreFuncId.OpNotBoolean, TRUE_VALUE), FALSE_VALUE);
    assert.deepEqual(call(CoreFuncId.OpNotBoolean, FALSE_VALUE), TRUE_VALUE);
  });

  test("== and != compare", () => {
    for (const a of [TRUE_VALUE, FALSE_VALUE]) {
      for (const b of [TRUE_VALUE, FALSE_VALUE]) {
        assert.deepEqual(call(CoreFuncId.OpEqualToBoolean, a, b), a.v === b.v ? TRUE_VALUE : FALSE_VALUE);
        assert.deepEqual(call(CoreFuncId.OpNotEqualToBoolean, a, b), a.v !== b.v ? TRUE_VALUE : FALSE_VALUE);
      }
    }
  });
});
