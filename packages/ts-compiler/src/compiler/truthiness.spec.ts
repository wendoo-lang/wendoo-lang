/**
 * The truthiness of a value at every place the compiler tests one: `!`, the
 * condition of `if`, `while`, `do`, `for` and `?:`, the left operand of `&&` and
 * `||`, the target of `&&=` and `||=`, and the result of the callback of `filter`,
 * `some`, `every`, `find` and `findIndex`. The static type of the value chooses the
 * test, and the result is TypeScript's.
 *
 * Most cases are about two kinds of value the VM's own test counts otherwise than
 * TypeScript. An empty list, map or buffer is falsy to the VM and an
 * object, so truthy, in TypeScript. Every member of an enum is truthy to the VM,
 * and TypeScript goes by the member's value, so one whose value is `0` or `""` is
 * falsy.
 *
 * The sets `testsupport/compare/sets/truthiness.ts` and `enum-as-primitive.ts`
 * compare more values in more uses with TypeScript's own code.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { List } from "@wendoo/core";
import {
  CoreOpId,
  CoreTypeIds,
  mkBooleanValue,
  mkNativeStructValue,
  mkNumberValue,
  mkStringValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type Value,
} from "@wendoo/core/runtime";
import { RowHost } from "../testsupport/compare/host-services.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import {
  type CompiledEntry,
  compileEntry,
  instructionsOf,
  mkUserSourceHost,
  runProgram,
  type UserSourceHost,
} from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** Module-level text every sensor of this file has. */
const ABOVE = `enum E { Z, O }
enum S { E = "", A = "a" }
interface P { a: number }
class K { a = 0; }
function id<T>(v: T): T { return v; }
function twice(n: number): number { return n * 2; }
let hits = 0;
function hit(): boolean { hits += 1; return true; }
function mark<T>(v: T): T { hits += 1; return v; }`;

/** A sensor whose `onExecute` body is `body`. */
interface Sensor {
  body: string;
  /** The return type of `onExecute`; `number` by default. */
  returns?: string;
  /** Module-level text beside `ABOVE`. */
  above?: string;
  /** The declared arguments, and what their slots hold. */
  args?: string;
  slots?: readonly Value[];
  async?: boolean;
  /** The host, and the names of its types the source uses. */
  host?: UserSourceHost;
  types?: readonly string[];
}

function compile({ body, returns = "number", above = "", args = "", async, host, types = [] }: Sensor): CompiledEntry {
  return compileEntry(
    {
      "entry.ts": `import { ${["type Context", "modifier", "optional", "param", "Sensor", ...types.map((name) => `type ${name}`)].join(", ")} } from "wendoo";
${ABOVE}
${above}
export default Sensor({
  name: "truthiness",
  args: [${args}],
  ${async ? "async " : ""}onExecute(ctx: Context, args): ${async ? `Promise<${returns}>` : returns} { ${body} },
});`,
    },
    host
  );
}

/** What `sensor` gives, as a JavaScript value. The compile reports nothing. */
function run(sensor: Sensor): unknown {
  const compiled = compile(sensor);
  assert.ok(compiled.kind === "program", JSON.stringify(compiled));
  assert.deepEqual(compiled.diagnostics, []);
  const { host, slots } = sensor;
  const outcome = runProgram(compiled.program, { host, args: slots });
  assert.ok(outcome.kind === "value", JSON.stringify(outcome));
  assert.ok(outcome.value !== undefined);
  // A result here is a boolean, a number, a text or nothing, for which no type is looked up.
  return outcome.value.t === NativeType.Nil ? undefined : (outcome.value as { v: unknown }).v;
}

describe("`!` on an argument", () => {
  const ARGS = `optional(param("flag", { type: "boolean" })), optional(param("count", { type: "number" })),
    optional(param("label", { type: "string" })), optional(modifier("modifier.truthiness.fast", { label: "fast" }))`;
  const SLOTS = ["flag", "count", "label", "fast"] as const;
  /** The value of one slot, the others left out, and what `!` gives for it. */
  const cases: readonly [title: string, slot: (typeof SLOTS)[number], value: Value, negated: boolean][] = [
    ["a boolean left out", "flag", NIL_VALUE, true],
    ["`false`", "flag", mkBooleanValue(false), true],
    ["`true`", "flag", mkBooleanValue(true), false],
    ["a number left out", "count", NIL_VALUE, true],
    ["0", "count", mkNumberValue(0), true],
    ["not-a-number", "count", mkNumberValue(Number.NaN), true],
    ["5", "count", mkNumberValue(5), false],
    ["a text left out", "label", NIL_VALUE, true],
    ["the empty text", "label", mkStringValue(""), true],
    ["a text", "label", mkStringValue("a"), false],
    ["a modifier left out", "fast", NIL_VALUE, true],
    ["a modifier placed once", "fast", mkNumberValue(1), false],
    ["a modifier placed three times", "fast", mkNumberValue(3), false],
  ];
  for (const [title, slot, value, negated] of cases) {
    const slots = SLOTS.map((name) => (name === slot ? value : NIL_VALUE));
    test(`${title}: \`!args.${slot}\` is ${negated}, and \`!!args.${slot}\` is ${!negated}`, () => {
      assert.equal(run({ body: `return !args.${slot};`, returns: "boolean", args: ARGS, slots }), negated);
      assert.equal(run({ body: `return !!args.${slot};`, returns: "boolean", args: ARGS, slots }), !negated);
    });
  }
});

describe("`!` on a value of every type", () => {
  /** A static type, an expression of it, and what `!` gives for the value under the type and under `T | undefined`. */
  const cases: readonly [type: string, make: string, negated: boolean][] = [
    ["boolean", "true", false],
    ["boolean", "false", true],
    ["number", "0", true],
    ["number", "Math.sqrt(-1)", true],
    ["number", "5", false],
    ["number", "-0.5", false],
    ["string", '""', true],
    ["string", '"a"', false],
    ["string", '"0"', false],
    ["number[]", "[]", false],
    ["number[]", "[1]", false],
    ["Map<string, number>", "new Map<string, number>()", false],
    ["Map<string, number>", 'new Map<string, number>([["a", 1]])', false],
    ["Buffer", "Buffer.from([])", false],
    ["Buffer", "Buffer.from([1])", false],
    ["P", "{ a: 0 }", false],
    ["K", "new K()", false],
    ["((n: number) => number)", "twice", false],
    ["E", "E.Z", true],
    ["E", "E.O", false],
    ["S", "S.E", true],
    ["S", "S.A", false],
  ];
  for (const [type, make, negated] of cases) {
    test(`${make} under \`${type}\` gives ${negated}, and so it does under \`${type} | undefined\``, () => {
      for (const held of [type, `${type} | undefined`]) {
        const x = `const x = id<${held}>(${make});`;
        assert.equal(run({ body: `${x} return !x;`, returns: "boolean" }), negated, held);
        assert.equal(run({ body: `${x} return !!x;`, returns: "boolean" }), !negated, held);
      }
    });
  }

  for (const type of new Set(cases.map(([type]) => type))) {
    test(`nothing under \`${type} | undefined\` gives true`, () => {
      const body = `const x = id<${type} | undefined>(undefined); return !x;`;
      assert.equal(run({ body, returns: "boolean" }), true);
    });
  }

  /** `Mortal` is a struct type of the host whose existence hook answers `alive` of the host's object. */
  const kMortal = mkTypeId(NativeType.Struct, "Mortal");
  const mortalHost = mkUserSourceHost(({ runtime: { types } }) => {
    types.addStructType("Mortal", {
      atomId: 1600,
      fields: List.from([{ name: "tag", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
      fieldGetter: (source) => mkNumberValue((source.native as { tag: number }).tag),
      exists: (source) => (source.native as { alive: boolean }).alive,
    });
  });
  for (const type of ["Mortal", "Mortal | undefined"]) {
    test(`a struct its host reports gone gives true under \`${type}\`, and one that exists gives false`, () => {
      for (const alive of [true, false]) {
        const sensor = {
          above: `function negated(m: ${type}): boolean { return !m; }
function tested(m: ${type}): boolean { if (m) return true; return false; }`,
          returns: "boolean",
          args: 'param("m", { type: "Mortal" })',
          slots: [mkNativeStructValue(kMortal, { alive, tag: 7 })],
          host: mortalHost,
          types: ["Mortal"],
        };
        const m = type === "Mortal" ? "args.m!" : "args.m";
        assert.equal(run({ ...sensor, body: `return negated(${m});` }), !alive);
        assert.equal(run({ ...sensor, body: `return tested(${m});` }), alive);
      }
    });
  }
});

describe("the places that test a value", () => {
  /** A value: its static type, the expression that gives it, and its truthiness. */
  const values: Record<string, readonly [type: string, make: string, truthy: boolean]> = {
    "an empty list": ["number[]", "[]", true],
    "an empty map": ["Map<string, number>", "new Map<string, number>()", true],
    "a member of value 0": ["E", "E.Z", false],
    "a member of an empty text": ["S", "S.E", false],
    "a number, 0, under a union with a list": ["number | number[]", "0", false],
    "an empty list under a union with a number": ["number | number[]", "id<number[]>([])", true],
    "the number 5 under `unknown`": ["unknown", "5", true],
    "the number 0 under `unknown`": ["unknown", "0", false],
    "an empty list under `unknown`": ["unknown", "id<number[]>([])", true],
    "an empty map under `unknown`": ["unknown", "new Map<string, number>()", true],
    "an empty buffer under `unknown`": ["unknown", "Buffer.from([])", true],
    "an empty buffer under a union with a number": ["number | Buffer", "Buffer.from([])", true],
    "the number 0 under a union with a buffer": ["number | Buffer", "0", false],
    "a struct under `unknown`": ["unknown", "id<P>({ a: 0 })", true],
    "nothing under `unknown`": ["unknown", "undefined", false],
    "a member of value 0 under `unknown`": ["unknown", "E.Z", false],
    "a member of an empty text under `unknown`": ["unknown", "S.E", false],
  };
  /**
   * Statements that test `x`, of type `T`, and return 1 where it is truthy and 0 where
   * it is falsy. `hit()` and `mark(...)` count in `hits` the times the right side runs.
   */
  const sites: Record<string, string> = {
    if: "if (x) return 1; return 0;",
    "if with else": "if (x) { return 1; } else { return 0; }",
    while: "while (x) { return 1; } return 0;",
    do: "let n = 0; do { n += 1; if (n === 2) return 1; } while (x); return 0;",
    for: "for (; x; ) { return 1; } return 0;",
    "?:": "return x ? 1 : 0;",
    "&&": "if (x && hit()) { return hits; } return hits;",
    "||": "if (x || hit()) { return 1 - hits; } return 2;",
    "&&=": "let v = x; v &&= mark(x); return hits;",
    "||=": "let v = x; v ||= mark(x); return 1 - hits;",
    "filter, a callback in place": "return [1].filter(() => x).length;",
    "filter, a callback by name": "const pick = (n: number): T => x; return [1].filter(pick).length;",
    "some, a callback in place": "return [1].some(() => x) ? 1 : 0;",
    "some, a callback by name": "const pick = (n: number): T => x; return [1].some(pick) ? 1 : 0;",
    "every, a callback in place": "return [1].every(() => x) ? 1 : 0;",
    "every, a callback by name": "const pick = (n: number): T => x; return [1].every(pick) ? 1 : 0;",
    "find, a callback in place": "return [1].find(() => x) ?? 0;",
    "find, a callback by name": "const pick = (n: number): T => x; return [1].find(pick) ?? 0;",
    "findIndex, a callback in place": "return [1].findIndex(() => x) + 1;",
    "findIndex, a callback by name": "const pick = (n: number): T => x; return [1].findIndex(pick) + 1;",
  };
  for (const [value, [type, make, truthy]] of Object.entries(values)) {
    for (const [site, body] of Object.entries(sites)) {
      test(`${value} is ${truthy ? "truthy" : "falsy"}: ${site}`, () => {
        const given = run({ above: `type T = ${type};`, body: `const x = id<T>(${make}); ${body}` });
        assert.equal(given, truthy ? 1 : 0);
      });
    }
  }

  test("a callback that is a function of the module is tested by its return type", () => {
    const above = "function empty(n: number): number[] { return []; } function zero(n: number): E { return E.Z; }";
    assert.equal(run({ above, body: "return [1, 2].filter(empty).length;" }), 2);
    assert.equal(run({ above, body: "return [1, 2].filter(zero).length;" }), 0);
  });
});

describe("an enum with two members whose value is falsy", () => {
  test("not-a-number and 0: each is falsy, and a third member is truthy", () => {
    const above = "enum M { None = 0, Unknown = 0 / 0, One = 1 }";
    for (const [member, truthy] of [
      ["M.None", 0],
      ["M.Unknown", 0],
      ["M.One", 1],
    ]) {
      assert.equal(run({ above, body: `const m = id<M>(${member}); if (m) return 1; return 0;` }), truthy, `${member}`);
      assert.equal(run({ above, body: `const m = id<M>(${member}); return !m ? 0 : 1;` }), truthy, `!${member}`);
    }
  });

  test("two keys of a host's enum with the value 0: the host's value of either key is falsy", () => {
    const kLevel = mkTypeId(NativeType.Enum, "Level");
    const host = mkUserSourceHost(({ runtime: { types } }) => {
      types.addEnumType("Level", {
        atomId: 1602,
        symbols: List.from([
          { key: "off", label: "off", value: 0 },
          { key: "idle", label: "idle", value: 0 },
          { key: "on", label: "on", value: 1 },
        ]),
        defaultKey: "off",
      });
    });
    for (const [key, truthy] of [
      ["off", 0],
      ["idle", 0],
      ["on", 1],
    ] as const) {
      const sensor = {
        args: 'param("level", { type: "Level" })',
        slots: [{ t: NativeType.Enum, typeId: kLevel, v: key } as Value],
        host,
      };
      assert.equal(run({ ...sensor, body: "const e = args.level!; if (e) return 1; return 0;" }), truthy, key);
      assert.equal(run({ ...sensor, body: "const e = args.level!; return !e ? 0 : 1;" }), truthy, key);
    }
  });
});

describe("`!` in front of a condition", () => {
  const values: Record<string, readonly [type: string, make: string]> = {
    "`true`": ["boolean", "true"],
    "`false`": ["boolean", "false"],
    "the number 5": ["number", "5"],
    "the number 0": ["number", "0"],
    "an empty list": ["number[]", "[]"],
    "a list left out": ["number[] | undefined", "undefined"],
    "a member of value 1": ["E", "E.O"],
    "a member of value 0": ["E", "E.Z"],
  };
  /** A form with `!`, and the form without it that gives the same. */
  const forms: readonly [negated: string, writtenOut: string][] = [
    ["if (!x) return 1; return 0;", "if (x) return 0; return 1;"],
    ["if (!x) { return 1; } else { return 0; }", "if (x) { return 0; } else { return 1; }"],
    ["if (!!x) return 1; return 0;", "if (x) return 1; return 0;"],
    ["if (!(x)) return 1; return 0;", "if (x) return 0; return 1;"],
    ["if (!(!(x))) return 1; return 0;", "if (x) return 1; return 0;"],
    ["while (!x) { return 1; } return 0;", "while (x) { return 0; } return 1;"],
    ["let n = 0; do { n += 1; if (n === 2) return 1; } while (!x); return 0;", "if (x) return 0; return 1;"],
    ["for (; !x; ) { return 1; } return 0;", "for (; x; ) { return 0; } return 1;"],
    ["return !x ? 1 : 0;", "return x ? 0 : 1;"],
  ];
  for (const [value, [type, make]] of Object.entries(values)) {
    for (const [negated, writtenOut] of forms) {
      test(`${value}: "${negated}" gives what "${writtenOut}" gives`, () => {
        const x = `const x = id<${type}>(${make});`;
        assert.equal(run({ body: `${x} ${negated}` }), run({ body: `${x} ${writtenOut}` }));
      });
    }
  }

  test("`if (!b)` on a boolean runs no more instructions than `if (b)`", () => {
    // Both take the branch, so the runs differ in the test alone.
    const instructions = (condition: string, b: boolean): number => {
      const compiled = compile({ body: `const b = id<boolean>(${b}); if (${condition}) return 1; return 0;` });
      assert.ok(compiled.kind === "program", JSON.stringify(compiled));
      return instructionsOf(compiled.program);
    };
    assert.ok(instructions("!b", false) <= instructions("b", true));
  });
});

describe("a `not` overload of the host", () => {
  /** How often the host's `not` of a `Gate` is called. */
  let calls = 0;
  const kGate = mkTypeId(NativeType.Struct, "Gate");
  const host = mkUserSourceHost((services) => {
    services.runtime.types.addStructType("Gate", {
      atomId: 1601,
      fields: List.from([{ name: "tag", typeId: CoreTypeIds.Number, fieldIndex: 0 }]),
      fieldGetter: () => mkNumberValue(7),
    });
    const exec = (): Value => {
      calls += 1;
      return mkBooleanValue(true);
    };
    services.edit.operatorOverloads.unary(CoreOpId.Not, kGate, CoreTypeIds.Boolean, 7900, { exec }, false);
  });
  /** What `body` gives, with the gate in `s`, and the calls of the overload it makes. The overload gives true. */
  function runGate(body: string, type = "Gate"): { gives: unknown; calls: number } {
    calls = 0;
    const gives = run({
      above: `function test(s: ${type}): number { ${body} }`,
      body: `return test(args.s${type === "Gate" ? "!" : ""});`,
      args: 'param("s", { type: "Gate" })',
      slots: [mkNativeStructValue(kGate, {})],
      host,
      types: ["Gate"],
    });
    return { gives, calls };
  }

  /** Each gives 1 by the overload's true. The truthiness of a present struct would give 0. */
  const negations: Record<string, string> = {
    "as a value": "const n = !s; return n ? 1 : 0;",
    "in `if`": "if (!s) return 1; return 0;",
    "in `while`": "while (!s) { return 1; } return 0;",
    "in `?:`": "return !s ? 1 : 0;",
    "in parentheses": "if ((!(s))) return 1; return 0;",
    "in `!!s`": "if (!!s) return 0; return 1;",
  };
  for (const [place, body] of Object.entries(negations)) {
    test(`\`!s\` ${place} is one call of it`, () => {
      assert.deepEqual(runGate(body), { gives: 1, calls: 1 });
    });
  }

  test("a test of the value does not call it", () => {
    assert.deepEqual(runGate("if (s) return 1; return 0;"), { gives: 1, calls: 0 });
    assert.deepEqual(runGate("return s ? 1 : 0;"), { gives: 1, calls: 0 });
  });

  test("`!s` under a type that admits `undefined` is the negation of the truthiness", () => {
    assert.deepEqual(runGate("return !s ? 1 : 0;", "Gate | undefined"), { gives: 0, calls: 0 });
  });
});

describe("a tested expression is evaluated once", () => {
  const above = `let calls = 0;
function next(): E | number[] { calls += 1; return E.Z; }
function list(): E | number[] { calls += 1; return id<number[]>([]); }
function some(): unknown { calls += 1; return E.O; }`;
  for (const call of ["next()", "list()", "some()"]) {
    /** Statements that test the call, each followed by the return of the number of calls. */
    const tests: Record<string, string> = {
      "the operand of `!`": `const b = !${call};`,
      "a condition": `if (${call}) { hits += 1; }`,
      "a negated condition": `if (!${call}) { hits += 1; }`,
      "the left side of `&&`": `if (${call} && hit()) { hits += 1; }`,
      "the left side of `||`": `if (${call} || hit()) { hits += 1; }`,
    };
    for (const [place, body] of Object.entries(tests)) {
      test(`${call} as ${place}`, () => {
        assert.equal(run({ above, body: `${body} return calls;` }), 1);
      });
    }
  }

  test("an assignment as the operand of `!`", () => {
    assert.equal(run({ body: "let z = 1; const b = !(z -= 1); return b ? z : -1;" }), 0);
    assert.equal(run({ body: "let z = 3; if (!(z -= 1)) return -1; return z;" }), 2);
  });
});

describe("the value of `&&` and `||`", () => {
  test("is the operand that decides", () => {
    assert.equal(run({ body: "const xs = id<number[]>([]); return xs && 7;" }), 7);
    assert.equal(run({ body: "const xs = id<number[]>([]); return (xs || [1, 2]).length;" }), 0);
    assert.equal(run({ body: "const e = id<E>(E.Z); return (e || 5) as number;" }), 5);
  });

  test("a member that decides an `&&` or an `||` is given as the member", () => {
    assert.equal(run({ body: "const e = id<E>(E.Z); const r = (e && 5) as E; return r === E.Z ? 1 : 0;" }), 1);
    assert.equal(run({ body: "const e = id<E>(E.Z); const r = e && E.O; return r === E.Z ? 1 : 0;" }), 1);
    assert.equal(run({ body: "const e = id<S>(S.E); const r = e && S.A; return r === S.E ? 1 : 0;" }), 1);
    assert.equal(run({ body: "const e = id<E>(E.O); const r = e || E.Z; return r === E.O ? 1 : 0;" }), 1);
  });
});

describe("a member of an enum that an operator gives as a number or a text", () => {
  const above = `enum N { Zero, Two = 2 }
enum T { None = "", Word = "word" }`;
  const numbers = { member: "N.Two", falsy: "N.Zero", e: "N", prim: "number", some: "7", none: "0" };
  const texts = { member: "T.Word", falsy: "T.None", e: "T", prim: "string", some: '"k"', none: '""' };
  type Kind = typeof numbers;
  /**
   * Declarations that give the member `m` of enum `e` as `r`, typed as its primitive.
   * `some` is a truthy value of the primitive type and `none` its falsy one. `falsy` marks
   * the form that gives the falsy member.
   */
  const forms: Record<string, { falsy?: true; declare: (kind: Kind) => string }> = {
    "the left of `&&`": {
      falsy: true,
      declare: ({ falsy, e, prim, some }) => `const m = id<${e}>(${falsy}); const r = m && id<${prim}>(${some});`,
    },
    // TypeScript types the `&&` alone as `0 | N`, which names the enum; the `||` around it gives a number.
    "the right of `&&`": {
      declare: ({ member, e, prim, some, none }) =>
        `const m = id<${e}>(${member}); const r = (id<${prim}>(${some}) && m) || id<${prim}>(${none});`,
    },
    "the right of `&&` after a list": {
      declare: ({ member, e, prim }) => `const m = id<${e}>(${member}); const r: ${prim} = id<number[]>([]) && m;`,
    },
    "the left of `||`": {
      declare: ({ member, e, prim, some }) => `const m = id<${e}>(${member}); const r = m || id<${prim}>(${some});`,
    },
    "the right of `||`": {
      declare: ({ member, e, prim, none }) => `const m = id<${e}>(${member}); const r = id<${prim}>(${none}) || m;`,
    },
    "the left of `??`": {
      declare: ({ member, e, prim, some }) =>
        `const m = id<${e} | undefined>(${member}); const r = m ?? id<${prim}>(${some});`,
    },
    "the right of `??`": {
      declare: ({ member, e, prim }) =>
        `const m = id<${e}>(${member}); const r = id<${prim} | undefined>(undefined) ?? m;`,
    },
    "the first branch of `?:`": {
      declare: ({ member, e, prim, some }) =>
        `const m = id<${e}>(${member}); const r = id<boolean>(true) ? m : id<${prim}>(${some});`,
    },
    "the second branch of `?:`": {
      declare: ({ member, e, prim, some }) =>
        `const m = id<${e}>(${member}); const r = id<boolean>(false) ? id<${prim}>(${some}) : m;`,
    },
    "the right side of `||=`": {
      declare: ({ member, e, prim, none }) => `const m = id<${e}>(${member}); let r = id<${prim}>(${none}); r ||= m;`,
    },
    "the right side of `&&=`": {
      declare: ({ member, e, prim, some }) => `const m = id<${e}>(${member}); let r = id<${prim}>(${some}); r &&= m;`,
    },
    "the right side of `??=`": {
      declare: ({ member, e, prim }) =>
        `const m = id<${e}>(${member}); let held = id<${prim} | undefined>(undefined); held ??= m; const r = held;`,
    },
  };
  for (const [place, { falsy, declare }] of Object.entries(forms)) {
    test(`${place} computes as the number`, () => {
      const given = falsy ? 0 : 2;
      assert.equal(run({ above, body: `${declare(numbers)} return r + 1;` }), given + 1);
      assert.equal(run({ above, body: `${declare(numbers)} return r === ${given} ? 1 : 0;` }), 1);
    });
    test(`${place} computes as the text`, () => {
      const given = falsy ? "" : "word";
      assert.equal(run({ above, body: `${declare(texts)} return r.length;` }), given.length);
      assert.equal(run({ above, body: `${declare(texts)} return r === "${given}" ? 1 : 0;` }), 1);
      assert.equal(run({ above, body: `${declare(texts)} return r + "!";`, returns: "string" }), `${given}!`);
    });
  }

  test("it stays a member where the type of the whole names the enum", () => {
    const wholes = [
      "id<N>(N.Zero) || id<N>(N.Two)",
      "id<N>(N.Two) && id<N>(N.Two)",
      "id<N | undefined>(undefined) ?? id<N>(N.Two)",
      "id<boolean>(true) ? id<N>(N.Two) : undefined",
    ];
    for (const whole of wholes) {
      assert.equal(run({ above, body: `const r = ${whole}; return r === N.Two ? 1 : 0;` }), 1, whole);
    }
  });
});

describe("a member of an enum that an operator gives where an enum is declared", () => {
  /**
   * TypeScript lets a number stand for a numeric enum, so `n || N.Two` is a `number` that a
   * place of type `N` takes. The member stays a member there. Each form ends with the
   * element, field or value `held`.
   */
  const above = `enum N { Zero, Two = 2 }
enum S2 { X = "p", Y = "q" }
interface HasN { n: N }
class Holder { n: N = N.Zero; }`;
  const forms: Record<string, string> = {
    "an element of a list literal": "const es: N[] = [n || N.Two]; const held = es[0];",
    "an argument of `push`": "const es: N[] = []; es.push(yes ? N.Two : n); const held = es[0];",
    "a property of an object literal": "const o: HasN = { n: yes ? N.Two : n }; const held = o.n;",
    "a store to a field of a class": "const o = new Holder(); o.n = n || N.Two; const held = o.n;",
    "a value of a `Map`": 'const m = new Map<string, N>(); m.set("a", n || N.Two); const held = m.get("a")!;',
  };
  for (const [place, body] of Object.entries(forms)) {
    test(`${place}: it equals the member, and its text is that of the member's value`, () => {
      const declared = `const n = id<number>(0); const yes = id<boolean>(true); ${body}`;
      assert.equal(run({ above, body: `${declared} return held === N.Two ? 1 : 0;` }), 1);
      assert.equal(run({ above, body: `${declared} return \`\${held}\`;`, returns: "string" }), "2");
    });
  }

  test("a cast of a `?:` to the enum: it equals the member, and its text is the member's value", () => {
    const declared = 'const t = id<string>("p"); const s = (id<boolean>(false) ? t : S2.Y) as S2;';
    assert.equal(run({ above, body: `${declared} return s === S2.Y ? 1 : 0;` }), 1);
    assert.equal(run({ above, body: `${declared} return \`\${s}\`;`, returns: "string" }), "q");
  });
});

describe("an operand that is a member of one of two enums", () => {
  const above = `enum N { Zero, Two = 2 }
enum M { Zero, Three = 3 }
enum T { None = "", Word = "word" }`;

  test("two enums of numbers compute as the number", () => {
    for (const [first, given] of [
      [true, 2],
      [false, 3],
    ] as const) {
      const operand = `(id<boolean>(${first}) ? id<N>(N.Two) : id<M>(M.Three))`;
      assert.equal(run({ above, body: `const r = ${operand} || id<number>(7); return r + 1;` }), given + 1);
      assert.equal(run({ above, body: `const r = id<number>(0) || ${operand}; return r + 1;` }), given + 1);
    }
  });

  test("an enum of numbers and one of texts compute as the number or the text", () => {
    const r = (first: boolean): string =>
      `const r = (id<boolean>(${first}) ? id<N>(N.Two) : id<T>(T.Word)) || id<number | string>(7);`;
    const use = 'return typeof r === "number" ? r + 1 : r.length * 10;';
    assert.equal(run({ above, body: `${r(true)} ${use}` }), 3);
    assert.equal(run({ above, body: `${r(false)} ${use}` }), 40);
  });
});

describe("`!` on a promise", () => {
  const widgetHost = mkUserSourceHost((services) => new RowHost([]).register(services));

  /** Asserts that `body` is refused with `NotOnPromise`, in an asynchronous sensor with a `Widget` in `args.w`. */
  function expectRefused(body: string, above?: string): void {
    const compiled = compile({
      body,
      above,
      async: true,
      args: 'param("w", { type: "Widget" })',
      host: widgetHost,
    });
    assert.ok(compiled.kind === "diagnostics", JSON.stringify(compiled));
    expectDiagnostic(compiled.diagnostics, LoweringDiagCode.NotOnPromise);
  }

  test("a promise of the host that is not awaited is refused, as a value and as a condition", () => {
    expectRefused('const p = args.w!.fetchData("u"); const b = !p; return b ? 1 : 0;');
    expectRefused('const p = args.w!.fetchData("u"); if (!p) return 1; return 0;');
  });

  test("the result of an `async` function that is not awaited is refused", () => {
    const above = "async function later(): Promise<number> { return 0; }";
    expectRefused("return !later() ? 1 : 0;", above);
    expectRefused("const p: Promise<number> | undefined = later(); return !p ? 1 : 0;", above);
  });
});
