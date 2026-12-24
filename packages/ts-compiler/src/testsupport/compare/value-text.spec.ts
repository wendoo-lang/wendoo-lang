/** One text for a value of the VM and for the JavaScript value it stands for. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  type ListValue,
  mkBooleanValue,
  mkBufferValueFromHex,
  mkClosedStructValue,
  mkFunctionValue,
  mkListValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  setAddedField,
  type Value,
  ValueDict,
  VOID_VALUE,
} from "@wendoo/core/runtime";
import { hostStruct } from "./host.js";
import { RowHost } from "./host-services.js";
import { jsValueOf, valueText } from "./value-text.js";

const services = __test__createBrainServices();
const host = new RowHost([]);
host.register(services);
const { types } = services.runtime;

const LIST = mkTypeId(NativeType.List, "list of anything");
const MAP = mkTypeId(NativeType.Map, "map of anything");
const VEC = mkTypeId(NativeType.Struct, "HostVec");
const USER_ENUM = types.withOwner("dynamic", () =>
  types.addEnumType("project:/entry.ts::Mode", {
    symbols: List.from([
      { key: "Stop", label: "Stop", value: 0 },
      { key: "Go", label: "Go", value: 2 },
    ]),
    defaultKey: "Stop",
  })
);

const num = mkNumberValue;
const list = (...items: Value[]): ListValue => mkListValue(LIST, List.from(items));
const vec = (...fields: Value[]): ReturnType<typeof mkClosedStructValue> => mkClosedStructValue(VEC, List.from(fields));

function map(...entries: [string | number, Value][]): Value {
  const dict = new ValueDict();
  for (const [key, value] of entries) dict.set(key, value);
  return { t: NativeType.Map, typeId: MAP, v: dict };
}

function withAdded(name: string, value: Value): Value {
  const struct = vec(num(1), num(2));
  setAddedField(struct, name, value);
  return struct;
}

const vmCycle = list(num(1));
vmCycle.v.push(vmCycle);
const jsCycle: unknown[] = [1];
jsCycle.push(jsCycle);

class WithMembers {
  y = 2;
  x = 1;
  get sum(): number {
    return this.x + this.y;
  }
}

describe("comparison: the text of a value", () => {
  /** A value of the VM, the JavaScript value it stands for, and the text of both. */
  const pairs: [string, Value | undefined, unknown, string][] = [
    ["no value", undefined, undefined, "nothing"],
    ["nil and null", NIL_VALUE, null, "nothing"],
    ["void", VOID_VALUE, undefined, "nothing"],
    ["not-a-number is not nothing", num(Number.NaN), Number.NaN, "NaN"],
    ["a list keeps its not-a-numbers", list(num(Number.NaN), NIL_VALUE), [Number.NaN, undefined], "[NaN, nothing]"],
    ["a number", num(1.5), 1.5, "1.5"],
    ["minus zero", num(-0), -0, "-0"],
    ["a boolean", mkBooleanValue(false), false, "false"],
    ["a string", mkStringValue('a "b"'), 'a "b"', '"a \\"b\\""'],
    ["a string of digits is no number", mkStringValue("1"), "1", '"1"'],
    ["the empty string is not nothing", mkStringValue(""), "", '""'],
    ["a list keeps its order and its nothings", list(num(2), NIL_VALUE, num(1)), [2, undefined, 1], "[2, nothing, 1]"],
    ["a struct is its fields by name", vec(num(1), num(2)), { y: 2, x: 1 }, "{x: 1, y: 2}"],
    ["a field that holds nothing is left out", vec(num(1), NIL_VALUE), { x: 1, y: undefined }, "{x: 1}"],
    ["an accessor of a class is no field", vec(num(1), num(2)), new WithMembers(), "{x: 1, y: 2}"],
    ["a field a struct gained", withAdded("a", num(3)), { x: 1, y: 2, a: 3 }, "{a: 3, x: 1, y: 2}"],
    ["a record", map(["b", num(2)], ["a", NIL_VALUE]), { b: 2, a: undefined }, "{b: 2}"],
    ["a map", map(["b", num(2)], ["a", num(1)]), new Map(Object.entries({ b: 2, a: 1 })), "{a: 1, b: 2}"],
    ["a map with number keys", map([1, num(2)]), new Map([[1, 2]]), "{1: 2}"],
    ["values within values", list(vec(list(), num(0))), [{ x: [], y: 0 }], "[{x: [], y: 0}]"],
    ["a list that holds itself", vmCycle, jsCycle, "[1, cycle]"],
    ["a function", mkFunctionValue(4), () => 4, "function"],
    ["a member of an enum of user code", { t: NativeType.Enum, typeId: USER_ENUM, v: "Go" }, 2, "2"],
    [
      "a member of a host enum is its value",
      { t: NativeType.Enum, typeId: mkTypeId(NativeType.Enum, "HX"), v: "a" },
      "b",
      '"b"',
    ],
    [
      "a hooked host struct",
      host.startValue(hostStruct("HostTwin")!),
      { pos: { x: 1, y: 2 }, facing: { x: 1, y: 0 } },
      "{facing: {x: 1, y: 0}, pos: {x: 1, y: 2}}",
    ],
  ];
  for (const [title, vmValue, jsValue, text] of pairs) {
    test(title, () => {
      assert.equal(valueText(jsValueOf(vmValue, types)), text, "the value of the VM");
      assert.equal(valueText(jsValue), text, "the JavaScript value");
    });
  }

  test("one struct held twice is its fields twice, not a cycle", () => {
    const shared = vec(num(1), num(2));
    assert.equal(valueText(jsValueOf(list(shared, shared), types)), "[{x: 1, y: 2}, {x: 1, y: 2}]");
  });

  test("a buffer is its bytes", () => {
    assert.equal(valueText(jsValueOf(mkBufferValueFromHex("0aff"), types)), "buffer 0aff");
  });
});
