/**
 * `!x` on an operand typed `boolean`, by the value that stands there: the negation
 * of the VM's own truthiness of the value. A boolean is negated, and a number is
 * negated by its value, as TypeScript does. A number stands under `boolean` behind a
 * cast: the slot of a modifier holds the count of its occurrences, or nothing, and
 * the cases that read a slot do so through `RED` and `GREEN`, which cast it to
 * `boolean`. Nothing gives true.
 *
 * The set `testsupport/compare/sets/boolean-negation.ts` compares the uses of a
 * negation with TypeScript's own code.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FALSE_VALUE, mkNumberValue, NIL_VALUE, TRUE_VALUE, type Value } from "@wendoo/core/runtime";
import { compileEntry, runProgram, runUserSource } from "../testsupport/run-user-source.js";

/** One occurrence of a modifier, as its slot holds it. */
const PLACED = mkNumberValue(1);
const LEFT_OUT = NIL_VALUE;

/** The slots of the modifiers `red` and `green`, each cast to `boolean`. */
const RED = "((args.red as number | boolean | undefined) as boolean)";
const GREEN = "((args.green as number | boolean | undefined) as boolean)";

/** The parts of the sensor's source a case can write otherwise. */
interface SensorParts {
  /** Module-level text; none by default. */
  above?: string;
  /** The return type of `onExecute`; `boolean` by default. */
  returns?: "boolean" | "number";
  /** The declaration of the argument `red`, which `optional(...)` wraps; a modifier by default. */
  red?: string;
}

/** What a sensor with the modifiers `red` and `green` gives with `slots` in them. */
function runWithSlots(
  body: string,
  slots: readonly [red: Value, green: Value],
  { above = "", returns = "boolean", red = 'modifier("modifier.color.red", { label: "red" })' }: SensorParts = {}
): Value | undefined {
  const compiled = compileEntry({
    "entry.ts": `import { type Context, modifier, optional, repeated, Sensor } from "wendoo";
${above}
export default Sensor({
  name: "button",
  args: [
    optional(${red}),
    optional(modifier("modifier.color.green", { label: "green" })),
  ],
  onExecute(ctx: Context, args): ${returns} {
    ${body}
  },
});`,
  });
  assert.ok(compiled.kind === "program", JSON.stringify(compiled));
  assert.deepEqual(compiled.diagnostics, []);
  const outcome = runProgram(compiled.program, { args: slots });
  assert.ok(outcome.kind === "value", JSON.stringify(outcome));
  return outcome.value;
}

/** What `body` gives with `red` in the slot of the modifier `red`. */
function runWithRed(body: string, red: Value, parts?: SensorParts): Value | undefined {
  return runWithSlots(body, [red, LEFT_OUT], parts);
}

describe("a modifier cast to `boolean`", () => {
  test("its negation is false when it is placed and true when it is left out", () => {
    assert.deepEqual(runWithRed(`return !${RED};`, PLACED), FALSE_VALUE);
    assert.deepEqual(runWithRed(`return !${RED};`, LEFT_OUT), TRUE_VALUE);
  });

  test("its negation is false when it is placed three times", () => {
    const red = 'repeated(modifier("modifier.color.red", { label: "red" }))';
    assert.deepEqual(runWithRed(`return !${RED};`, mkNumberValue(3), { red }), FALSE_VALUE);
  });

  const BUTTONS = `const redHeld = held(0); const greenHeld = held(1);
    if (!${RED} && !${GREEN}) { return redHeld || greenHeld; }
    return (${RED} && redHeld) || (${GREEN} && greenHeld);`;
  /** What the button sensor gives, as true or false, with the buttons `held` down. */
  function pressed(slots: readonly [red: Value, green: Value], held: { red: boolean; green: boolean }): boolean {
    const above = `function held(i: number): boolean { return [${held.red}, ${held.green}][i]; }`;
    const given = runWithSlots(BUTTONS, slots, { above });
    assert.ok(given !== undefined);
    // An operand of `&&` that is nothing is given as it is.
    assert.ok([TRUE_VALUE, FALSE_VALUE, NIL_VALUE].some((value) => value.t === given.t));
    return given.t === TRUE_VALUE.t && given.v === true;
  }

  test("a sensor reads the button of the modifier that is placed, and both buttons when none is", () => {
    const red = { red: true, green: false };
    const green = { red: false, green: true };
    const none = { red: false, green: false };
    assert.equal(pressed([PLACED, LEFT_OUT], red), true, "red placed, red held");
    assert.equal(pressed([PLACED, LEFT_OUT], green), false, "red placed, green held");
    assert.equal(pressed([LEFT_OUT, PLACED], red), false, "green placed, red held");
    assert.equal(pressed([LEFT_OUT, PLACED], green), true, "green placed, green held");
    assert.equal(pressed([LEFT_OUT, LEFT_OUT], green), true, "none placed, green held");
    assert.equal(pressed([LEFT_OUT, LEFT_OUT], none), false, "none placed, none held");
  });
});

describe("the negation of a value that stands under `boolean`", () => {
  const slotValues: Record<string, { value: Value; negated: Value }> = {
    "the number 0 gives true": { value: mkNumberValue(0), negated: TRUE_VALUE },
    "the number -0 gives true": { value: mkNumberValue(-0), negated: TRUE_VALUE },
    "not-a-number gives true": { value: mkNumberValue(Number.NaN), negated: TRUE_VALUE },
    "a negative number gives false": { value: mkNumberValue(-1), negated: FALSE_VALUE },
    "the fraction 0.5 gives false": { value: mkNumberValue(0.5), negated: FALSE_VALUE },
    "the fraction -0.5 gives false": { value: mkNumberValue(-0.5), negated: FALSE_VALUE },
    "an infinity gives false": { value: mkNumberValue(Number.POSITIVE_INFINITY), negated: FALSE_VALUE },
    "`true` gives false": { value: TRUE_VALUE, negated: FALSE_VALUE },
    "`false` gives true": { value: FALSE_VALUE, negated: TRUE_VALUE },
    "nothing gives true": { value: NIL_VALUE, negated: TRUE_VALUE },
  };
  for (const [title, { value, negated }] of Object.entries(slotValues)) {
    test(title, () => {
      assert.deepEqual(runWithRed(`return !${RED};`, value), negated);
    });
  }

  /**
   * Values of another kind, each put under `boolean` by a cast that is false of it. "Assertions
   * Are Trusted" of the package's instructions covers them: the code is the one chosen for a
   * `boolean`, so each has the truthiness the VM gives it.
   */
  const otherKinds: Record<string, { above?: string; make: string; type: string; negated: Value }> = {
    "a text": { make: `"a"`, type: "string", negated: FALSE_VALUE },
    "an empty text": { make: `""`, type: "string", negated: TRUE_VALUE },
    "a list": { above: "const xs: number[] = [1];", make: "xs", type: "number[]", negated: FALSE_VALUE },
    "a struct": {
      above: "interface P { a: number } const p: P = { a: 1 };",
      make: "p",
      type: "P",
      negated: FALSE_VALUE,
    },
    "a member of an enum of numbers": { above: "enum E { Z, O }", make: "E.O", type: "E", negated: FALSE_VALUE },
    "a member of an enum of texts": {
      above: 'enum S { A = "a", B = "b" }',
      make: "S.A",
      type: "S",
      negated: FALSE_VALUE,
    },
    "a map": {
      above: 'const held = new Map<string, number>([["a", 1]]);',
      make: "held",
      type: "Map<string, number>",
      negated: FALSE_VALUE,
    },
    "a function": {
      above: "function twice(n: number): number { return n * 2; }",
      make: "twice",
      type: "((n: number) => number)",
      negated: FALSE_VALUE,
    },
    "a buffer": { make: "Buffer.from([1])", type: "Buffer", negated: FALSE_VALUE },
  };
  for (const [title, { above = "", make, type, negated }] of Object.entries(otherKinds)) {
    test(`${title} gives ${negated === TRUE_VALUE}`, () => {
      const outcome = runUserSource(`import { type Context, Sensor } from "wendoo";
${above}
function v(): boolean { return (${make} as ${type} | boolean) as boolean; }
export default Sensor({
  name: "negation",
  onExecute(ctx: Context): boolean { const x = v(); return !x; },
});`);
      assert.deepEqual(outcome, { kind: "value", value: negated });
    });
  }
});

describe("the negation of an operand that gives a number, by how the operand is written", () => {
  const ZERO = mkNumberValue(0);
  type Slots = readonly [red: Value, green: Value];
  /** `counted` are slots that make the operand a count, and `zero` slots that make it 0. */
  const operands: Record<string, { body: string; counted: Slots; zero: Slots; above?: string }> = {
    "an `&&`": { body: `return !(${RED} && ${GREEN});`, counted: [PLACED, PLACED], zero: [PLACED, ZERO] },
    "an `||`": { body: `return !(${RED} || ${GREEN});`, counted: [LEFT_OUT, PLACED], zero: [LEFT_OUT, ZERO] },
    "a `??`": { body: `return !(${RED} ?? ${GREEN});`, counted: [LEFT_OUT, PLACED], zero: [ZERO, PLACED] },
    "a `?:`": {
      body: `return !(ctx.time >= 0 ? ${RED} : ${GREEN});`,
      counted: [PLACED, ZERO],
      zero: [ZERO, PLACED],
    },
    "an element of a list": {
      body: `const xs: boolean[] = [${RED}, ${GREEN}]; const i = 1; return !xs[i];`,
      counted: [ZERO, PLACED],
      zero: [PLACED, ZERO],
    },
    "a parameter of an arrow function": {
      body: `const negated = (x: boolean): boolean => !x; return negated(${RED});`,
      counted: [PLACED, LEFT_OUT],
      zero: [ZERO, LEFT_OUT],
    },
    "a call typed as the literal `true`": {
      above: "function v(x: boolean): true { return x as true; }",
      body: `return !v(${RED});`,
      counted: [PLACED, LEFT_OUT],
      zero: [ZERO, LEFT_OUT],
    },
    "a call typed as the literal `false`": {
      above: "function v(x: boolean): false { return x as false; }",
      body: `return !v(${RED});`,
      counted: [PLACED, LEFT_OUT],
      zero: [ZERO, LEFT_OUT],
    },
  };
  for (const [title, { body, counted, zero, above }] of Object.entries(operands)) {
    test(`${title} gives false for a count and true for 0`, () => {
      assert.deepEqual(runWithSlots(body, counted, { above }), FALSE_VALUE);
      assert.deepEqual(runWithSlots(body, zero, { above }), TRUE_VALUE);
    });
  }
});

describe("a negated count in an expression", () => {
  test("a double negation gives the boolean the count stands for", () => {
    assert.deepEqual(runWithRed(`return !!${RED};`, PLACED), TRUE_VALUE);
    assert.deepEqual(runWithRed(`return !!${RED};`, mkNumberValue(0)), FALSE_VALUE);
  });

  test("the negation is a boolean, which equals `true` or `false`", () => {
    const body = `const b = !${RED}; return b === true ? 1 : b === false ? 0 : 2;`;
    assert.deepEqual(runWithRed(body, PLACED, { returns: "number" }), mkNumberValue(0));
    assert.deepEqual(runWithRed(body, mkNumberValue(0), { returns: "number" }), mkNumberValue(1));
  });

  test("the operand is evaluated once", () => {
    const above = `let calls = 0;
function count(n: number): boolean { calls = calls + 1; return (n as number | boolean) as boolean; }`;
    assert.deepEqual(
      runWithRed("const b = !count(1); return b ? -1 : calls;", LEFT_OUT, { above, returns: "number" }),
      mkNumberValue(1)
    );
    assert.deepEqual(
      runWithRed("const b = !count(0); return b ? calls : -1;", LEFT_OUT, { above, returns: "number" }),
      mkNumberValue(1)
    );
  });

  test("the arguments around a negation keep their places", () => {
    const above = "function f(a: number, b: boolean, c: number): number { return a * 100 + (b ? 10 : 0) + c; }";
    assert.deepEqual(runWithRed(`return f(1, !${RED}, 2);`, PLACED, { above, returns: "number" }), mkNumberValue(102));
    assert.deepEqual(
      runWithRed(`return f(1, !${RED}, 2);`, mkNumberValue(0), { above, returns: "number" }),
      mkNumberValue(112)
    );
  });

  test("the left operand of an addition is kept while a negation on the right is tested", () => {
    const body = `const a = 5; return a + (!${RED} ? 1 : 0);`;
    assert.deepEqual(runWithRed(body, PLACED, { returns: "number" }), mkNumberValue(5));
    assert.deepEqual(runWithRed(body, mkNumberValue(0), { returns: "number" }), mkNumberValue(6));
  });
});
