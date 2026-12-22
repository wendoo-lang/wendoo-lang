/**
 * A TypeScript object used through a type that declares one more optional
 * field, then given that field. The object is a struct value of its own
 * struct type, which lacks the name, so the store keeps the field on the
 * value and every read of it through any alias gives the stored value, as in
 * JavaScript. Each test compiles one sensor through the project harness, runs
 * it in the VM and asserts the number it returns.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NativeType, type NumberValue } from "@wendoo/core/runtime";
import { runUserSource } from "../testsupport/run-user-source.js";

/** The number a sensor whose onExecute body is `body` returns; `above` precedes the declaration. */
function runNumber(above: string, body: string): number {
  const outcome = runUserSource(`import { Sensor, type Context } from "wendoo";
${above}
export default Sensor({
  name: "gained field probe",
  onExecute(ctx: Context): number {
    ${body}
  },
});
`);
  assert.ok(outcome.kind === "value" && outcome.value, `expected a value: ${JSON.stringify(outcome)}`);
  assert.equal(outcome.value.t, NativeType.Number);
  return (outcome.value as NumberValue).v;
}

describe("a field stored under a name the object's own type lacks", () => {
  test("is read back, one field per name, through the type that declares it", () => {
    const value = runNumber(
      "interface O { y: number; z?: number }",
      `const a = { y: 1 };
    const o: O = a;
    const o2: O & { w?: number } = o;
    o2.w = 7;
    o.z = 5;
    return (o.z ?? 0) * 10 + (o2.w ?? 0);`
    );
    assert.equal(value, 57);
  });

  test("is kept on an object read back out of a list", () => {
    const value = runNumber(
      "interface O { y: number; z?: number }",
      `const a = { y: 1 };
    const list: O[] = [];
    list.push(a);
    const o: O = list[0];
    const o2: O & { w?: number } = o;
    o2.w = 7;
    o.z = 5;
    return (o.z ?? 0) * 10 + (o2.w ?? 0);`
    );
    assert.equal(value, 57);
  });

  test("is kept on a class instance a method stores into through `this`", () => {
    const value = runNumber(
      "class K { y = 1; tag(): void { const s: { y: number; z?: number } = this; s.z = 4; } }",
      `const k = new K();
    k.tag();
    const o: { y: number; z?: number } = k;
    return o.z ?? -1;`
    );
    assert.equal(value, 4);
  });
});
