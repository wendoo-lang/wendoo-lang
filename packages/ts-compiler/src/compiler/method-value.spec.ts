/**
 * A method read as a value, and what a call passes as `this`.
 *
 * The read of member `n` of a struct value gives, in this order: what an accessor
 * `n` of the value's own class gives; else the value's field `n`, where it holds
 * something; else the method `n` of the value's own class, where it has one
 * declaration and a body, as a function value; else nothing.
 *
 * A function does not remember the object it was read from. A call written on an
 * object (`o.f(3)`, and each spelling of it) passes that object, so a method
 * stored in another object computes with the other object. A call of a function
 * value that is written on no object passes nothing: a method called so has
 * nothing as `this`. A read through nothing gives nothing, and so does a call
 * through it of a name some class declares as a method, where TypeScript's code
 * throws. A call through nothing of any other name faults.
 *
 * Every expected number is the one TypeScript's own emitted code gives, unless a
 * comment at the case or its `describe` says otherwise. `NOTHING` stands where that code throws, or gives not-a-number, on the absent `this` or on
 * a field the receiver lacks. A case with `$T` in its source runs with the class
 * and with an interface in its place.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NativeType } from "@wendoo/core/runtime";
import { runRow } from "../testsupport/compare/run-row.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { compileUserSource, runUserSource, type UserSourceOutcome } from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";
import type { UserAuthoredProgram } from "./types.js";

const FAULT = "fault";
const NOTHING = "nothing";
type End = number | typeof FAULT | typeof NOTHING;

/** A sensor whose `onExecute` body is `body`, after `above`. */
function sensor(above: string, body: string): string {
  return `import { Sensor, StructType, System, type Context, type StructOf } from "wendoo";
${above}
export default Sensor({
  name: "method value",
  onExecute(ctx: Context): number {
    ${body}
  },
});
`;
}

function run(above: string, body: string): UserSourceOutcome {
  return runUserSource(sensor(above, body));
}

function assertEnds(outcome: UserSourceOutcome, expected: End): void {
  if (expected === FAULT) {
    assert.equal(outcome.kind, "fault", JSON.stringify(outcome));
    return;
  }
  assert.equal(outcome.kind, "value", JSON.stringify(outcome));
  const { value } = outcome as Extract<UserSourceOutcome, { kind: "value" }>;
  if (expected === NOTHING) {
    assert.ok(value === undefined || value.t === NativeType.Nil, JSON.stringify(outcome));
    return;
  }
  assert.equal((value as { v?: unknown } | undefined)?.v, expected);
}

function assertRefused(outcome: UserSourceOutcome, code: LoweringDiagCode): void {
  assert.equal(outcome.kind, "diagnostics", JSON.stringify(outcome));
  if (outcome.kind === "diagnostics") expectDiagnostic(outcome.diagnostics, code);
}

/** What a case is called, the body it runs, how it ends, and more module-level text. */
type Case = readonly [title: string, body: string, expected: End, above?: string];

/**
 * Runs each case of `cases` below `above`. One with `$T` in it runs twice: `$T` is
 * the class `own`, and then the interface `held`. `$T2` is the class `C2` in the first.
 */
function runCases(above: string, cases: readonly Case[], own = "C", held = "I"): void {
  for (const [title, body, expected, more = ""] of cases) {
    const source = `${above}\n${more}`;
    if (!body.includes("$T")) {
      test(title, () => assertEnds(run(source, body), expected));
      continue;
    }
    test(`${title}, under the class`, () =>
      assertEnds(run(source, body.replaceAll("$T2", "C2").replaceAll("$T", own)), expected));
    test(`${title}, under an interface`, () =>
      assertEnds(run(source, body.replaceAll("$T2", held).replaceAll("$T", held)), expected));
  }
}

const TYPES = `type Fn = (n: number) => number;
interface I { a: number; m(n: number): number; n(n: number): number }
class C { a = 5; m(n: number): number { return n + this.a; } n(n: number): number { return n * this.a; } }
class C2 { a = 50; m(n: number): number { return n + this.a * 2; } n(n: number): number { return n - this.a; } }
interface PF { k: number; a: number; fn: Fn }
interface G { a: number; m(n: number): number }
class Tests { a = 5; m(n: number): number { return this ? n + 1 : -1; } }
class Bare { a = 5; m(n: number): number { return n + 40; } }
let calls = 0;
function count<X>(x: X): X { calls++; return x; }`;
const O = "const o: $T = new C();";
const P = `${O} const p: PF = { k: 9, a: 9, fn: o.m };`;

describe("a method stored on another object is called with that object", () => {
  runCases(TYPES, [
    ["on an instance of another class", `${O} const o2: $T2 = new C2(); o2.m = o.m; return o2.m(3);`, 53],
    [
      "in an optional field of its own object",
      "const o: HF & I = new CH(); o.h = o.m; return o.h(3);",
      8,
      "interface HF { a: number; h?: Fn } class CH { a = 5; h?: Fn; m(n: number): number { return n + this.a; } n(n: number): number { return n; } }",
    ],
    ["in a field of a literal", `${P} return p.fn(3);`, 12],
    ["in a spread copy", `${P} const q: PF = { ...p, a: 20 }; return q.fn(3);`, 23],
    [
      "in a field a constructor fills",
      `${O} return new H(o.m).fn(3);`,
      4,
      "class H { a = 1; fn: Fn; constructor(f: Fn) { this.fn = f; } }",
    ],
    [
      "by the constructor of its own class",
      "const c = new K3(); return c.fn(3);",
      8,
      "class K3 { a = 5; fn: Fn; constructor() { this.fn = this.m; } m(n: number): number { return n + this.a; } }",
    ],
    [
      "by a field initializer of its own class",
      "return new K3().fn(3);",
      8,
      "class K3 { a = 5; fn: Fn = this.m; m(n: number): number { return n + this.a; } }",
    ],
    [
      "by a function it is given to",
      `${O} return keep(o.m);`,
      73,
      "function keep(f: Fn): number { const p: PF = { k: 0, a: 70, fn: f }; return p.fn(3); }",
    ],
    [
      "under its own name, by the constructor of its class",
      "const c: G = new K4(); return c.m(3);",
      8,
      "class K4 { a = 5; constructor() { this.m = this.m; } m(n: number): number { return n + this.a; } }",
    ],
    [
      "from one element of a list to another",
      "const p: $T[] = [new C(), new C()]; p[0].a = 9; p[0].m = p[1].m; return p[0].m(3);",
      12,
    ],
    ["and stored back", "const p: $T[] = [new C()]; const old = p[0].m; p[0].m = old; return p[0].m(3);", 8],
    [
      "and stored back after a read under a key",
      `${O} const k = "m" as "m" | "a"; const v = o[k]; const p: I[] = [o]; p[0].m = v as Fn; return p[0].m(3);`,
      8,
    ],
    [
      "it stores to that object",
      "const p: PF = { k: 9, a: 9, fn: new S6().m }; return p.fn(3) * 1000 + p.a;",
      13010,
      "class S6 { a = 5; m(n: number): number { this.a = this.a + 1; return n + this.a; } }",
    ],
  ]);
});

describe("each spelling of a call on an object passes the object", () => {
  const Q = "const q: $T | undefined = new C() as $T | undefined;";
  runCases(TYPES, [
    ["o.m(3)", `${O} return o.m(3);`, 8],
    ["(o.m)(3)", `${O} return (o.m)(3);`, 8],
    ["o.m?.(3)", `${O} return o.m?.(3);`, 8],
    ["o?.m(3)", `${Q} return q?.m(3) ?? -1;`, 8],
    ["o?.m?.(3)", `${Q} return q?.m?.(3) ?? -1;`, 8],
    ['o["m"](3)', `${O} return o["m"](3);`, 8],
    ["o.m!(3)", `${O} return o.m!(3);`, 8],
    ["(o.m as Fn)(3)", `${O} return (o.m as Fn)(3);`, 8],
    ["a function field: (p.fn)(3)", `${P} return (p.fn)(3);`, 12],
    ["a function field: p.fn?.(3)", `${P} return p.fn?.(3);`, 12],
    ["a function field: p?.fn(3)", `${P} return p?.fn(3);`, 12],
    ["a function field: p?.fn?.(3)", `${P} return p?.fn?.(3);`, 12],
    ['a function field: p["fn"](3)', `${P} return p["fn"](3);`, 12],
    ["a function field: p.fn!(3)", `${P} return p.fn!(3);`, 12],
    ["a function field: (p.fn as Fn)(3)", `${P} return (p.fn as Fn)(3);`, 12],
    ["a function field: (p?.fn)(3)", `${P} return (p?.fn)(3);`, 12],
    [
      "an element of a list, whose receiver is the list",
      "const o: G = new Tests(); return [o.m][0](3) * 10 + [o.m, o.m][1](4);",
      45,
    ],
    ["an element of a list, whose field `a` is not there", `${O} return [o.m][0](3);`, NOTHING],
    [
      "an element under a variable index, whose field `a` is not there",
      `${O} const fs: Fn[] = [o.m, o.n]; const i = 1; return fs[i](3);`,
      NOTHING,
    ],
  ]);

  runCases(TYPES, [
    ["the object is evaluated once", `${P} const v = count(p).fn(3); return calls * 100 + v;`, 112],
    ["the object is evaluated once, with ?.()", `${P} const v = count(p).fn?.(3); return calls * 100 + v;`, 112],
    [
      "the object and the key are evaluated once",
      `${O} const v = count(o)[count("m" as "m" | "n")](3); return calls * 100 + v;`,
      208,
    ],
    [
      "the arguments run after the member is read",
      `${P} function sw(): number { p.fn = (n: number): number => -n; return 3; } return p.fn(sw());`,
      12,
    ],
  ]);
});

describe("a function that takes no receiver gets the arguments alone", () => {
  runCases(TYPES, [
    ["an arrow in a field", "const p: PF = { k: 9, a: 9, fn: (n: number): number => n + 1 }; return p.fn(3);", 4],
    [
      "a closure with a capture in a field",
      "const z = 8; const p: PF = { k: 9, a: 9, fn: (n: number): number => n + z }; return p.fn(3);",
      11,
    ],
    [
      "a static method in a field",
      "const p: PF = { k: 9, a: 9, fn: SM.sm }; return p.fn(3);",
      4,
      "class SM { static sm(n: number): number { return n + 1; } }",
    ],
    [
      "a function declaration in a field",
      "const p: PF = { k: 9, a: 9, fn: hf }; return p.fn(3);",
      4,
      "function hf(n: number): number { return n + 1; }",
    ],
    ["fewer parameters than arguments", "const p: PF = { k: 9, a: 9, fn: (): number => 6 }; return p.fn(3);", 6],
  ]);
});

describe("a call that is written on no object passes nothing", () => {
  const TESTED = "const o: G = new Tests();";
  const UNUSED = "const o: G = new Bare();";
  const FORMS: readonly (readonly [string, string])[] = [
    ["a variable", "const f = o.m; return f(3);"],
    ["a pattern", "const { m } = o; return m(3);"],
    ["a callback of a list", "return [3].map(o.m)[0];"],
    ["what a Map gives", 'const mp = new Map<string, Fn>(); mp.set("k", o.m); return mp.get("k")!(3);'],
    ["an element of a list put in a variable", "const fs: Fn[] = [o.m]; const f = fs[0]; return f(3);"],
    ["a parameter", "const on = (f: Fn): number => f(3); return on(o.m);"],
  ];
  runCases(
    TYPES,
    FORMS.flatMap(([form, use]): Case[] => [
      [`${form}: a method that reads a field of this gives nothing`, `${O} ${use}`, NOTHING],
      [`${form}: a method that tests this takes the other branch`, `${TESTED} ${use}`, -1],
      [`${form}: a method that reads no this gives its value`, `${UNUSED} ${use}`, 43],
    ])
  );
  runCases("", [
    [
      "a comparator",
      "const o = new S(); return [3, 1, 2].sort(o.by)[0];",
      1,
      "class S { by(a: number, b: number): number { return a - b; } }",
    ],
    [
      "a predicate",
      "const o = new S(); return [3, 1, 2].filter(o.odd).length;",
      2,
      "class S { odd(n: number): boolean { return n % 2 === 1; } }",
    ],
  ]);
});

describe("the read of a member as a value", () => {
  const HM = `${TYPES}
interface HM { a: number; m: Fn }
interface MaybeM { a: number; m?: Fn }
class Get { a = 1; get m(): Fn { return (n: number): number => n + 1; } }
class Other { a = 2; m(n: number): number { return n + 9; } }`;
  runCases(HM, [
    ["an accessor of the value's class", "const o: HM = new Get(); const f = o.m; return f(3);", 4],
    [
      "an accessor of the value's class, and the method of another's, under one type",
      "const xs: HM[] = [new Get(), new Other()]; const f = xs[0].m; const g = xs[1].m; return f(3) * 100 + g(3);",
      412,
    ],
    [
      "a function the field of the name holds, before the method",
      "const o = new Other(); const p: HM = o; p.m = (n: number): number => n + 100; const f = o.m; const g = new Other().m; return f(3) * 100 + g(3);",
      10312,
    ],
    [
      "the method of one of two classes under a union",
      "const o = new Bare() as Bare | Other; const f = o.m; return f(3);",
      43,
    ],
    [
      "the method of the other class under a union",
      "const o = new Other() as Bare | Other; const f = o.m; return f(3);",
      12,
    ],
    ["under a literal key", 'const o = new Bare(); const f = o["m"]; return f(3);', 43],
    ["with ?.", "const o = new Bare() as Bare | undefined; const f = o?.m; return f ? f(3) : -1;", 43],
    ["with ?. on nothing", "const o = undefined as Bare | undefined; const f = o?.m; return f ? f(3) : -1;", -1],
    ["in a pattern", "const { m: f } = new Bare(); return f(3);", 43],
    ["in a pattern with a default", "const { m: f = (n: number): number => n } = new Bare(); return f(3);", 43],
    [
      "under a key of several names",
      'const o = new Bare(); const k = "m" as "m" | "a"; const f = o[k] as Fn; return f(3);',
      43,
    ],
    [
      "under a key of several names, on a union of two classes",
      'const o = new Other() as Bare | Other; const k = "m" as "m" | "a"; const f = o[k] as Fn; return f(3);',
      12,
    ],
    [
      "in a pattern under a key of several names",
      'const k = "m" as "m" | "a"; const { [k]: f } = new Bare(); return (f as Fn)(3);',
      43,
    ],
    ["as a condition", "const o = new Bare(); if (o.m as Fn | undefined) return 1; return 0;", 1],
    ["its typeof", 'const o = new Bare(); return typeof o.m === "function" ? 1 : 0;', 1],
    ["of an object that has none", "const o: MaybeM = { a: 1 }; const f = o.m; return f ? 1 : 0;", 0],
  ]);

  // A limit: a field that holds nothing and no field are the same to a read. TypeScript's own code gives 0.
  runCases(HM, [
    [
      "a method set to nothing on one object reads as the method",
      "const o = new Other(); (o as MaybeM).m = undefined; return (o as MaybeM).m ? 1 : 0;",
      1,
    ],
  ]);

  runCases(TYPES, [
    [
      "a getter that gives a method: the call passes the object",
      'const o: IGG = new GG(); return o.g(3) * 100 + o["g"](3);',
      808,
      "interface IGG { a: number; readonly g: Fn } class GG { a = 5; get g(): Fn { return this.m; } m(n: number): number { return n + this.a; } }",
    ],
    [
      "a getter that gives a method, under the class",
      'const o = new GG(); return o.g(3) * 100 + (o["g"])(3);',
      808,
      "class GG { a = 5; get g(): Fn { return this.m; } m(n: number): number { return n + this.a; } }",
    ],
  ]);

  /** The interface of the name gives the type a member no part of the class declares. */
  const MERGED = "interface M { extra: number } class M { a = 1; m(n: number): number { return n; } }";
  test("a member that is no field, accessor or method is refused at a read", () =>
    assertRefused(run(MERGED, "const o = new M(); return o.extra;"), LoweringDiagCode.PropertyNotOnStruct));
  test("a member that is no field, accessor or method is refused at a store", () =>
    assertRefused(run(MERGED, "const o = new M(); o.extra = 1; return 1;"), LoweringDiagCode.PropertyNotOnStruct));

  /** `Widget` is a struct type of the host with a method `getMode`, whose code is not in the program. */
  for (const [title, use, code] of [
    ["a read under a key of several names", "const v = o[key]; return 1;", LoweringDiagCode.ElementAccessOnNonListType],
    ["a read under a literal key", 'const v = o["getMode"]; return 1;', LoweringDiagCode.ElementAccessOnNonListType],
    [
      "a call under a key of several names",
      "return (o[key] as () => number)();",
      LoweringDiagCode.ElementAccessOnNonListType,
    ],
    [
      "a store under a key of several names",
      "const fail = (): never => { while (true) {} }; o[key] = fail(); return 1;",
      LoweringDiagCode.ElementAccessAssignOnNonListType,
    ],
  ] as const) {
    test(`${title} that names a method of a host struct, on a union with a class, is refused`, () => {
      const { end } = runRow({
        title,
        hostValues: { w: "Widget" },
        above: "class D { getMode(): number { return 3; } level = 4; }",
        body: `const o = args.w! as Widget | D; const key = "getMode" as "getMode" | "level"; ${use}`,
      });
      assert.equal(end.kind, "diagnostics", JSON.stringify(end));
      assert.deepEqual(end.kind === "diagnostics" && end.diagnostics.map((d) => d.code), [code]);
    });
  }
});

/**
 * On an object of several struct types a key that may name a method is read only
 * where every such method is one of a class or a System of the program. A host value stands
 * behind an interface as an instance does, and its method is in no value.
 */
describe("a key that may name a method, on an object of several struct types", () => {
  const ABOVE = `interface A1 { id: number; getValue(key: string): number }
interface B1 { id: number; getValue(key: string): number; z?: number }
class One { id = 3; getValue(key: string): number { return 9; } }
class Two { id = 4; getValue(key: string): number { return 8; } }`;
  const USES = {
    "a read": "return (o[key] as unknown) ? 1 : 0;",
    "a call": 'return o[key]("k");',
    "a call with ?.()": 'return o[key]?.("k") ?? -1;',
  };
  const end = (declared: string, use: string) =>
    runRow({
      title: "several struct types",
      hostValues: { w: "Widget" },
      above: `${ABOVE}\ntype V = (key: string) => number;`,
      body: `${declared} const o = xs[0]; const key = "getValue" as "getValue" | "id"; ${use.replace("o[key]", "(o[key] as V)")}`,
    }).end;
  for (const [use, text] of Object.entries(USES)) {
    for (const [holder, declared] of [
      ["two interfaces, holding a host value", "const xs: (A1 | B1)[] = [args.w!];"],
      ["a class and an interface, holding a host value", "const xs: (One | B1)[] = [args.w!];"],
      ["a class and an interface, holding an instance", "const xs: (One | B1)[] = [new One()];"],
    ]) {
      test(`${use}, on a union of ${holder}, is refused`, () => {
        const given = end(declared, text);
        assert.equal(given.kind, "diagnostics", JSON.stringify(given));
        assert.deepEqual(given.kind === "diagnostics" && given.diagnostics.map((d) => d.code), [
          LoweringDiagCode.ElementAccessOnNonListType,
        ]);
      });
    }
    test(`${use}, on a union of two classes, reaches the method of the value's class`, () =>
      assert.deepEqual(end("const xs: (One | Two)[] = [new Two()];", text), {
        kind: "value",
        text: use === "a read" ? "1" : "8",
      }));
  }
});

/**
 * `m?(n: number): number;` in a class declares a member and gives it no function: a
 * new instance holds nothing under the name, and a read under a key finds nothing.
 */
describe("a method a class declares without a body is no function value", () => {
  const ABOVE = `type Fn = (n: number) => number;
interface OI { a: number; m?(n: number): number }
class O { a = 1; m?(n: number): number; }
const fallback = (n: number): number => n + 4;`;
  const MADE = "const o = new O();";
  for (const [title, body] of [
    ["a condition", `${MADE} return o.m ? 1 : 0;`],
    ["a negated condition", `${MADE} if (!o.m) return 1; return 2;`],
    ["typeof", `${MADE} return typeof o.m === "function" ? 1 : 0;`],
    ["a pattern", "const { m } = new O(); return m ? 1 : 0;"],
    ["a pattern with a default", "const { m = fallback } = new O(); return m(3);"],
    ["the left of ??", `${MADE} const f = o.m ?? fallback; return f(3);`],
    ["the left of ||", `${MADE} const f = o.m || fallback; return f(3);`],
    ["a property of a literal", `${MADE} const p: OI = { a: 1, m: o.m }; return p.m ? 1 : 0;`],
    ["the target of a store", `${MADE} o.m = fallback; return 1;`],
  ]) {
    test(`under the class it is refused: ${title}`, () =>
      assertRefused(run(ABOVE, body), LoweringDiagCode.PropertyNotOnStruct));
  }
  test("under this it is refused: a condition", () => {
    const above =
      "class B { speed = 2; onHit?(n: number): number; hit(n: number): number { if (this.onHit) return this.onHit(n); return n * this.speed; } }";
    assertRefused(run(above, "return new B().hit(3);"), LoweringDiagCode.PropertyNotOnStruct);
  });
  test("the class is refused under an interface that has the member", () => {
    assertRefused(run(ABOVE, "const o: OI = new O(); return o.m ? 1 : 0;"), LoweringDiagCode.NoConversionToTargetType);
    const above = `${ABOVE} function f(o: OI): number { return o.m ? 1 : 0; }`;
    assertRefused(run(above, "return f(new O());"), LoweringDiagCode.NoConversionToTargetType);
  });
  runCases(ABOVE, [
    [
      "a read under a key of several names gives nothing",
      `${MADE} const key = "m" as "m" | "a"; return o[key] ? 1 : 0;`,
      0,
    ],
    ["a read behind a cast to the interface gives nothing", "const o = new O() as OI; return o.m ? 1 : 0;", 0],
    ["a call with ?.() gives nothing", `${MADE} return o.m?.(3) ?? -1;`, -1],
    // TypeScript's code throws: the member is called although the instance holds nothing under its name.
    ["a call with ! gives nothing", `${MADE} return o.m!(3);`, NOTHING],
  ]);
});

/**
 * The compiler takes the first signature of an overloaded method for its type, and
 * the body has another: a caller of the value would lay its arguments out for a
 * signature the body does not have. A direct call is laid out for the body.
 */
describe("an overloaded method of a class is no function value", () => {
  const ABOVE = `type Fn = (x: number) => number;
interface S { m(x: number): number }
interface P { fn: Fn }
class G { a = 1; m(x: number): number; m(x: number, ...y: number[]): number { return x * 100 + y.length; } }
class H { a = 2; m(x: number): number { return x + 1; } }
class None { m(): number; m(x: number): number; m(...y: number[]): number { return y.length + 100; } }
class Optional { m(x: number): number; m(x: number, y: number): number; m(x: number, y?: number): number { return x * 10 + (y ?? 7); } }
function apply(f: Fn): number { return f(1); }`;
  const MADE = "const o = new G();";
  const { PropertyNotOnStruct, NoConversionToTargetType, ElementAccessOnNonListType } = LoweringDiagCode;
  for (const [title, body] of [
    ["a variable", `${MADE} const f = o.m; return f(1);`],
    ["a pattern", `${MADE} const { m } = o; return m(1);`],
    ["a literal key", `${MADE} const f = o["m"]; return f(1);`],
    ["an element of a list", `${MADE} return [o.m][0](1);`],
    ["a call with ?.() of a variable", `${MADE} const f = o.m; return f?.(1);`],
    ["a branch of a ?:", `${MADE} const f = o.a > 0 ? o.m : o.m; return f(1);`],
    ["an argument", `${MADE} return apply(o.m);`],
    ["a property of a literal", `${MADE} const p: P = { fn: o.m }; return p.fn(1);`],
    ["in a callback", `${MADE} return [1].map((n: number): number => apply(o.m))[0];`],
    ["as a callback", `${MADE} return [1].map(o.m)[0];`],
    ["the target of a store", `${MADE} o.m = (x: number): number => x; return 1;`],
    ["one with no parameter first", "const f = new None().m; return f();"],
    ["one without a rest parameter", "const f = new Optional().m; return f(1);"],
  ]) {
    test(`under the class it is refused: ${title}`, () => assertRefused(run(ABOVE, body), PropertyNotOnStruct));
  }
  for (const [title, above, body] of [
    ["a declaration", "", "const o: S = new G(); const f = o.m; return f(1);"],
    ["an argument", "function on(o: S): number { const f = o.m; return f(1); }", "return on(new G());"],
    ["a return", "function mk(): S { return new G(); }", "const f = mk().m; return f(1);"],
    ["a declaration, for a call", "", "const o: S = new G(); return o.m(1);"],
  ]) {
    test(`the class is refused under an interface that has the member: ${title}`, () =>
      assertRefused(run(`${ABOVE}\n${above}`, body), NoConversionToTargetType));
  }
  test("a key that may name it, on a union of classes, is refused", () =>
    assertRefused(
      run(ABOVE, 'const o = new H() as G | H; const key = "m" as "m" | "a"; return (o[key] as unknown) ? 1 : 0;'),
      ElementAccessOnNonListType
    ));
  const KEY = 'const key = "m" as "m" | "a";';
  // TypeScript's own code gives 1 and 100: the key finds the method.
  runCases(ABOVE, [
    ["a read under a key of several names gives nothing", `${MADE} ${KEY} return (o[key] as unknown) ? 1 : 0;`, 0],
    ["a call with ?.() under one gives nothing", `${MADE} ${KEY} return (o[key] as Fn)?.(1) ?? -1;`, -1],
    ["a call under one faults", `${MADE} ${KEY} return (o[key] as Fn)(1);`, FAULT],
  ]);
  runCases(ABOVE, [
    ["a direct call: o.m(1)", `${MADE} return o.m(1);`, 100],
    ["a direct call: o.m?.(1)", `${MADE} return o.m?.(1);`, 100],
    ["a direct call: (o.m)(1)", `${MADE} return (o.m)(1);`, 100],
    ["a direct call: o.m!(1)", `${MADE} return o.m!(1);`, 100],
    ['a direct call: o["m"](1)', `${MADE} return o["m"](1);`, 100],
    ["a direct call on new", "return new G().m(2);", 200],
    ["a direct call behind a cast to an interface", "const o = new G() as S; return o.m(1);", 100],
    ["a direct call for each signature", "const o = new None(); return o.m() * 1000 + o.m(4);", 100101],
    [
      "a direct call with and without an optional parameter",
      "const o = new Optional(); return o.m(1) * 1000 + o.m(1, 2);",
      17012,
    ],
  ]);
});

/**
 * A limit. A class type is structural, so a host value is assignable to it. Its
 * methods are in no value: a read gives nothing, and its call faults. TypeScript's own
 * code reads the method, and its call gives 42.
 */
describe("a host value held under a class type has none of its own methods as values", () => {
  const ABOVE = `type V = (key: string) => number;
class One { id = 3; getValue(key: string): number { return 9; } }
class Two { id = 4; getValue(key: string): number { return 8; } }`;
  const KEY = 'const key = "getValue" as "getValue" | "id";';
  for (const [title, body, expected] of [
    ["a read under one class", "const o: One = args.w!; const f = o.getValue; return (f as unknown) ? 1 : 0;", "0"],
    ["a call of what the read gives", 'const o: One = args.w!; const f = o.getValue; return f("k");', FAULT],
    [
      "a read under a key, on a union of classes",
      `const o: One | Two = args.w!; ${KEY} return (o[key] as unknown) ? 1 : 0;`,
      "0",
    ],
    ["a call under a key", `const o: One | Two = args.w!; ${KEY} return (o[key] as V)("k");`, FAULT],
  ]) {
    test(`a host value: ${title}`, () => {
      const { end } = runRow({ title, hostValues: { w: "Widget" }, above: ABOVE, body });
      assert.equal(end.kind === "value" ? end.text : end.kind, expected, JSON.stringify(end));
    });
  }
});

/** A System's methods are fields of its value, so they are found under a class type, whose own method of the name is another function. */
describe("a System held under a class type has its own methods as values", () => {
  const ABOVE = `class Own { a = 1; own(n: number): number { return n; } two(n: number): number { return n; } }
const Sys = System({ name: "S", state: { a: 4 }, own(n: number): number { return n + this.a; }, two(n: number): number { return n * 2; } });`;
  runCases(ABOVE, [
    ["a call on the System", "const o: Own = Sys; return o.own(3);", 7],
    ["a read, called bare", "const o: Own = Sys; const f = o.two; return f(3);", 6],
    // The call passes nothing as `this`, where TypeScript throws.
    ["a read of one that uses this, called bare", "const o: Own = Sys; const f = o.own; return f(3);", NOTHING],
  ]);
});

/** `other` and `g` are a method and a getter of the class of `go` and `ge`, which reach them through `this`. */
describe("a member reached through this in a method is found on the object the call passes", () => {
  const ABOVE = `${TYPES}
interface IT { a: number; go(n: number): number; ge(n: number): number }
class TH { a = 5; get g(): number { return 40; } other(n: number): number { return n + 1; } go(n: number): number { return this.other(n); } ge(n: number): number { return this.g + n; } }
class T2 { a = 6; get g(): number { return 80; } other(n: number): number { return n + 800; } go(n: number): number { return n; } }
interface PO { k: number; a: number; other: Fn; g: number; fn: Fn }`;
  const T = "const o: $T = new TH();";
  const LITERAL = "k: 1, a: 1, other: (n: number): number => n + 500, g: 7";
  runCases(
    ABOVE,
    [
      ["a method, on its own object", `${T} return o.go(3);`, 4],
      ["an accessor, on its own object", `${T} return o.ge(3);`, 43],
      ["a method, on an instance of another class", `${T} const t = new T2(); t.go = o.go; return t.go(3);`, 803],
      ["an accessor, on an instance of another class", `${T} const t = new T2(); t.go = o.ge; return t.go(3);`, 83],
      ["a method, on a literal that has it", `${T} const p: PO = { ${LITERAL}, fn: o.go }; return p.fn(3);`, 503],
      ["an accessor, on a literal that has it", `${T} const p: PO = { ${LITERAL}, fn: o.ge }; return p.fn(3);`, 10],
      ["a method, on a literal without it", `${T} const p: PF = { k: 1, a: 1, fn: o.go }; return p.fn(3);`, FAULT],
      ["an accessor, on a literal without it", `${T} const p: PF = { k: 1, a: 1, fn: o.ge }; return p.fn(3);`, NOTHING],
      ["a method, with nothing as this", `${T} const f = o.go; return f(3);`, NOTHING],
      ["an accessor, with nothing as this", `${T} const f = o.ge; return f(3);`, NOTHING],
    ],
    "TH",
    "IT"
  );
  runCases("", [
    [
      "a store to an accessor, on a literal that has a field of the name",
      "const p: P = { a: 2, g: 3, s: new C().s }; const r = p.s(9); return r * 100 + p.g * 10 + p.a;",
      292,
      "class C { a = 1; set g(v: number) { this.a = v; } s(n: number): number { this.g = n; return this.a; } } interface P { a: number; g: number; s(n: number): number }",
    ],
  ]);
});

describe("a call under a key of several names, or with no name known at compile time", () => {
  const M = 'const key = "m" as "m" | "n";';
  const S = 'const key: string = "n";';
  runCases(TYPES, [
    ["o[key](3)", `${O} ${M} return o[key](3);`, 8],
    ["o[key](3), the other name", `${O} const key = "n" as "m" | "n"; return o[key](3);`, 15],
    ["o[key]?.(3)", `${O} ${M} return o[key]?.(3);`, 8],
    ["(o[key])(3)", `${O} ${M} return (o[key])(3);`, 8],
    ["(o[key] as Fn)(3)", `${O} ${M} return (o[key] as Fn)(3);`, 8],
    ["a key typed as one name that holds the other", `${O} const key = "n" as string as "m"; return o[key](3);`, 15],
    ["a string variable behind a cast", `${O} ${S} return (o[key as "m" | "n"])(3);`, 15],
    ["a string variable behind a cast, with ?.()", `${O} ${S} return o[key as "m" | "n"]?.(3);`, 15],
    ["read into a variable first: nothing as this", `${O} ${M} const f = o[key]; return f(3);`, NOTHING],
    [
      "in a loop over the names",
      `${O} let t = 0; for (const k of ["m", "n"] as ("m" | "n")[]) { t = t * 100 + o[k](3); } return t;`,
      815,
    ],
    ["the key runs once", `${O} const v = o[count("m" as "m" | "n")](3); return calls * 100 + v;`, 108],
    ["method values on a literal", `${O} const q: I = { a: 30, m: o.m, n: o.n }; ${M} return q[key](3);`, 33],
    ...["", "?."].flatMap((chain): Case[] => [
      [
        `a union, holding the first class, o[key]${chain}(3)`,
        `const o = new C() as C | C2; ${M} return o[key]${chain}(3);`,
        8,
      ],
      [
        `a union, holding the second class, o[key]${chain}(3)`,
        `const o = new C2() as C | C2; ${M} return o[key]${chain}(3);`,
        103,
      ],
      [
        `an object literal, o[key]${chain}(3)`,
        `const o: I = { a: 1, m: (n: number): number => n + 5, n: (n: number): number => n }; ${M} return o[key]${chain}(3);`,
        8,
      ],
    ]),
  ]);
});

describe("a function stored under the name of a method on an object typed as the class", () => {
  const ARROW = "(n: number): number => n + 1";
  const cls = (constructorBody: string, goBody = ""): string =>
    `class S5 { a = 5; constructor() { ${constructorBody} } m(n: number): number { return n + this.a; } go(): void { ${goBody} } }`;
  const MADE = "const c: $T = new S5();";
  const GONE = "const s = new S5(); s.go(); const c: $T = s;";
  runCases(
    TYPES,
    [
      ['this["m"] = fn in a constructor', `${MADE} return c.m(3);`, 4, cls(`this["m"] = ${ARROW};`)],
      ["this.m = fn in a constructor", `${MADE} return c.m(3);`, 4, cls(`this.m = ${ARROW};`)],
      ["this.m = fn in a method", `${GONE} return c.m(3);`, 4, cls("", `this.m = ${ARROW};`)],
      ['this["m"] = fn in a method', `${GONE} return c.m(3);`, 4, cls("", `this["m"] = ${ARROW};`)],
      ["self.m = fn", `${MADE} return c.m(3);`, 4, cls(`const self = this; self.m = ${ARROW};`)],
      ["c.m = fn", `${MADE} c.m = ${ARROW}; return c.m(3);`, 4, cls("")],
      ['c["m"] = fn', `${MADE} c["m"] = ${ARROW}; return c.m(3);`, 4, cls("")],
      ["c.m = fn, then a read", `${MADE} c.m = ${ARROW}; const f = c.m; return f(3);`, 4, cls("")],
      ["the value of c.m = fn", `${MADE} const f = (c.m = ${ARROW}); return f(3) * 100 + c.m(4);`, 405, cls("")],
      ["c.m = the method of another class", `${MADE} c.m = new C2().m; return c.m(3);`, 13, cls("")],
      [
        "on one of two objects",
        `${MADE} const d: $T = new S5(); c.m = ${ARROW}; return c.m(3) * 100 + d.m(3);`,
        408,
        cls(""),
      ],
    ],
    "S5",
    "G"
  );
});

describe("the parameters of a method called as a value", () => {
  const ABOVE = `${TYPES}
type FnO = (n?: number) => number;
interface Q { fn: FnO }
interface IR { a: number; r(...x: number[]): number; q(n: number, ...x: number[]): number }
class R { a = 5; m(n: number = 4): number { return n + 10; } r(...x: number[]): number { return x.length; } q(n: number, ...x: number[]): number { return n * 10 + x.length; } }`;
  const R = "const o: $T = new R();";
  runCases(
    ABOVE,
    [
      ["a default, given nothing", "const o = new R(); const f = o.m; return f();", 14],
      ["a default, in a field, given nothing", "const o = new R(); const p: Q = { fn: o.m }; return p.fn();", 14],
      ["a rest parameter alone, no argument", `${R} const f = o.r; return f();`, 0],
      ["a rest parameter alone, one argument", `${R} const f = o.r; return f(1);`, 1],
      ["a rest parameter alone, two arguments", `${R} const f = o.r; return f(1, 2);`, 2],
      ["a rest parameter after one, one argument", `${R} const f = o.q; return f(3);`, 30],
      ["a rest parameter after one, three arguments", `${R} const f = o.q; return f(3, 4, 5);`, 32],
      ["a rest parameter, called on the object", `${R} return o.r() * 100 + o.r(1, 2) * 10 + o.q(3) + o.q(3, 4);`, 81],
      // A limit: the caller builds no list, so the parameter holds nothing. TypeScript's own code gives 30.
      [
        "a rest parameter, cast to a type without it",
        `${R} const f = (o.q as typeof o.q | Fn) as Fn; return f(3);`,
        FAULT,
      ],
      [
        "a rest parameter, cast to a type without it, in a field",
        `${R} const p: PF = { k: 1, a: 1, fn: (o.q as typeof o.q | Fn) as Fn }; return p.fn(3);`,
        FAULT,
      ],
    ],
    "R",
    "IR"
  );

  const CLOSURE = "const f = (n: number = 4, ...rest: number[]): number => n + rest.length * 100;";
  runCases("type F1 = (n: number) => number; type F0 = () => number;", [
    ["a closure with a rest parameter, one argument", `${CLOSURE} return f(3);`, 3],
    ["a closure with a rest parameter, no argument", `${CLOSURE} return f();`, 4],
    ["a closure with a rest parameter, three arguments", `${CLOSURE} return f(3, 4, 5);`, 203],
    // The same limit. TypeScript's own code gives 3 and 4.
    [
      "a closure with one, cast to a type without it, one argument",
      `${CLOSURE} const g = (f as ((n: number, ...rest: number[]) => number) | F1) as F1; return g(3);`,
      FAULT,
    ],
    [
      "a closure with one, cast to a type without it, no argument",
      `${CLOSURE} const g = (f as typeof f | F0) as F0; return g();`,
      FAULT,
    ],
  ]);

  /** TypeScript's code throws: what the spread names is no list. */
  describe("a spread of nothing as the only element of a rest list faults", () => {
    const SUM = "{ let t = 0; for (const v of x) t += v; return t; }";
    const NONE = "const g: number[][] = [[1, 2]];";
    runCases("", [
      ["a function", `${NONE} return sum(...g[3]);`, FAULT, `function sum(...x: number[]): number ${SUM}`],
      ["a method", `${NONE} return new S().m(...g[3]);`, FAULT, `class S { m(...x: number[]): number ${SUM} }`],
      ["a static method", `${NONE} return S.m(...g[3]);`, FAULT, `class S { static m(...x: number[]): number ${SUM} }`],
      ["an arrow", `${NONE} const sum = (...x: number[]): number => ${SUM}; return sum(...g[3]);`, FAULT],
    ]);
  });
  runCases("", [
    [
      "a direct call that gives a rest parameter nothing passes an empty list",
      "const f = (...x: number[]): number => x.length + 1; return size() * 100 + new S().m() * 10 + f();",
      111,
      "function size(...x: number[]): number { return x.length + 1; } class S { m(...x: number[]): number { return x.length + 1; } }",
    ],
  ]);

  /**
   * TypeScript accepts the class. A call lays its arguments out for the type it
   * sees, so the method would get a single value where its list belongs.
   */
  describe("a class whose method has a rest parameter is refused under an interface whose member has none", () => {
    const LIMIT = `${TYPES}
interface NoRest { m(n: number): number }
class Rest { m(n: number, ...rest: number[]): number { return n + rest.length; } }`;
    for (const [title, body] of [
      ["its method as a callback of a list", "const o: NoRest = new Rest(); return [5, 6].map(o.m)[1];"],
      [
        "its method under a type of two parameters",
        "const o: NoRest = new Rest(); const f: (a: number, b: number) => number = o.m; return f(5, 6);",
      ],
    ]) {
      test(title, () => assertRefused(run(LIMIT, body), LoweringDiagCode.NoConversionToTargetType));
    }
  });
});

/** `new K(q)` gives `q`, and `new L(p)` gives `p`, because the constructor returns it. */
describe("a constructor that returns another object: a member of `new` is that object's", () => {
  const ABOVE = `class Q { a = 7; get g(): number { return 70; } m(n: number): number { return n + 700; } }
class K { a = 1; constructor(o: Q) { return o as K; } get g(): number { return 10; } m(n: number): number { return n + 100; } }
interface PL { a: number; g: number; m: (n: number) => number }
class L { a = 1; constructor(o: PL) { if (o) { return o as L; } } get g(): number { return 10; } m(n: number): number { return n + 100; } }
class Nests { a = 1; constructor() { const f = (): number => { return 1; }; this.a = f(); } get g(): number { return 10 + this.a; } m(n: number): number { return n + 100; } }
const lit = (): PL => ({ a: 5, g: 50, m: (n: number): number => n + 500 });`;
  runCases(ABOVE, [
    ["a call", "return new K(new Q()).m(3);", 703],
    ["a getter", "return new K(new Q()).g;", 70],
    ["a field", "return new K(new Q()).a;", 7],
    ["a call with ?.()", "return new K(new Q()).m?.(3);", 703],
    ["the method as a value", "const f = new K(new Q()).m; return f(3);", 703],
    ["the method in a pattern", "const { m } = new K(new Q()); return m(3);", 703],
    ["through a variable", "const k = new K(new Q()); return k.m(3) + k.g;", 773],
    ["a getter's name on a literal, returned in a branch", "return new L(lit()).g;", 50],
    ["a function of a literal", "return new L(lit()).m(3);", 503],
    ["a function of a literal, as a value", "const f = new L(lit()).m; return f(3);", 503],
    [
      "a `return` of a function inside the constructor is not the constructor's",
      "return new Nests().g * 1000 + new Nests().m(3);",
      11103,
    ],
  ]);
});

/** The object of a call in the chain is evaluated once, and the call gets it. */
describe("a ?. chain through a call", () => {
  const ABOVE = `${TYPES}
interface Me { a: number; m(n: number): number; me(): Me }
class CM { a = 5; m(n: number): number { return n + this.a; } me(): Me { return this; } no(): Me { return (undefined as Me | undefined) as Me; } }
interface L { a: number; g: Fn }
interface H { a: number; f?: (n: number) => L }
function mk(): CM { calls++; return new CM(); }
function mkI(): Me { calls++; return new CM(); }
function lit(n: number): L { return { a: n, g: (k: number): number => k + n }; }
function none(n: number): L { return (undefined as L | undefined) as L; }
function mkH(): H { calls++; return { a: 1, f: lit }; }
class K7 { a = 2; h(): L { return lit(this.a); } }
class R7 { a = 7; h: () => L; constructor(k: K7) { this.h = k.h; } }
interface OH { a: number; h?: () => L }
function mkR(): OH { calls++; return new R7(new K7()) as OH; }`;
  runCases(ABOVE, [
    ["a function field", "const o = mkH(); return o.f?.(3).g(4) ?? -1;", 7],
    ["a function field, its object evaluated once", "const v = mkH().f?.(3).g(4) ?? -1; return calls * 100 + v;", 107],
    ["a function field that is not there", "const o: H = { a: 1 }; return o.f?.(3).g(4) ?? -1;", -1],
    [
      "a function field that gives nothing: a field of nothing is called",
      "const o: H = { a: 1, f: none }; return o.f?.(3).g(4) ?? -1;",
      FAULT,
    ],
    [
      "a variable that gives nothing",
      "const f = none as ((n: number) => L) | undefined; return f?.(3).g(4) ?? -1;",
      FAULT,
    ],
    ["a variable", "const f = lit as ((n: number) => L) | undefined; return f?.(3).g(4) ?? -1;", 7],
    ["a method value in a field, which reads this", "const v = mkR().h?.().g(4) ?? -1; return calls * 100 + v;", 111],
    ["a method", "const o = new CM(); return o.me?.().m(3) ?? -1;", 8],
    ["a method, its object evaluated once", "const v = mk().me?.().m(3) ?? -1; return calls * 100 + v;", 108],
    [
      "a method of an interface, its object evaluated once",
      "const v = mkI().me?.().m(3) ?? -1; return calls * 100 + v;",
      108,
    ],
    // TypeScript's code throws: the chain does not guard what `no` gives, and a method called on nothing gives nothing.
    [
      "a method that gives nothing: a method of nothing is called",
      "const v = mk().no?.().m(3) ?? -1; return calls * 100 + v;",
      99,
    ],
    ["a property after the call", "const v = mk().me?.().a ?? -1; return calls * 100 + v;", 105],
    ["two optional calls", "const v = mk().me?.().me?.().m(3) ?? -1; return calls * 100 + v;", 108],
    [
      "an optional object and an optional call",
      "const o = mk() as CM | undefined; const v = o?.me?.().m(3) ?? -1; return calls * 100 + v;",
      108,
    ],
    [
      "a function that gives an instance",
      "const f = (() => new CM()) as (() => CM) | undefined; return f?.().m(3) ?? -1;",
      8,
    ],
    [
      "?. before a function field with !",
      "const o = { a: 1, f: lit } as H; const q = o as H | undefined; return q?.f!(3).a ?? -1;",
      3,
    ],
    ["?. before a function field", "const o: L | undefined = lit(3) as L | undefined; return o?.g(4) ?? -1;", 7],
    [
      "?. on nothing before a function field",
      "const o: L | undefined = none(3) as L | undefined; return o?.g(4) ?? -1;",
      -1,
    ],
    [
      "?. before a function field under a key",
      'const o: L | undefined = lit(3) as L | undefined; return o?.["g"](4) ?? -1;',
      7,
    ],
  ]);
});

/**
 * A limit. A key typed as one method's name names that method in a store and in a
 * pattern, whichever name it holds. TypeScript's own code goes by the name the key
 * holds, and gives 8103 and 15.
 */
describe("a key typed as one method's name that holds the name of another", () => {
  const HELD = 'const k: string = "n";';
  runCases(TYPES, [
    [
      "a read takes the name the key holds",
      `${O} ${HELD} const f = o[k as "m"]; return (f as Fn | undefined) ? 1 : 0;`,
      1,
    ],
    [
      "a store goes to the name of the key's type",
      `${O} ${HELD} o[k as "m"] = (n: number): number => n + 100; return o.m(3) * 1000 + o.n(3);`,
      103015,
    ],
  ]);
  runCases("class C { m(n: number): number { return n + 5; } n(n: number): number { return n * 5; } }", [
    ["a read, called", `const o = new C(); ${HELD} const f = o[k as "m"]; return f(3);`, 15],
    [
      "a pattern binds the name of the key's type",
      `const o = new C(); ${HELD} const { [k as "m"]: f } = o; return f(3);`,
      8,
    ],
  ]);
});

describe("a call of a function field whose arguments are calls of function fields", () => {
  const ABOVE = `type Fn = (n: number) => number; type F2 = (a: number, b: number) => number;
interface OB { a: number; f: F2; g: Fn }
class M { a = 5; f(a: number, b: number): number { return a * 100 + b + this.a; } g(n: number): number { return n + this.a; } }`;
  const LITERAL =
    "const o: OB = { a: 5, f: (a: number, b: number): number => a * 100 + b, g: (n: number): number => n + 1 };";
  runCases(ABOVE, [
    ["one level", `${LITERAL} return o.f(o.g(1), o.g(2));`, 203],
    ["two levels", `${LITERAL} return o.f(o.f(o.g(1), o.g(2)), o.f(o.g(3), o.g(4)));`, 20705],
    [
      "method values, which read the object",
      "const m = new M(); const o: OB = { a: 7, f: m.f, g: m.g }; return o.f(o.g(1), o.g(2));",
      816,
    ],
    ["methods", "const o: OB = new M(); return o.f(o.g(1), o.g(2));", 612],
    [
      "in a loop",
      `${LITERAL} let t = 0; for (let i = 0; i < 3; i++) { t = t * 2 + o.f(o.g(i), o.g(t)); } return t;`,
      1813,
    ],
  ]);
});

/** Limits, each with what TypeScript's own code gives. */
describe("a method value where its receiver, its use or its caller does not fit it", () => {
  const STORES = "class W { b = 1; w(n: number): number { this.b = n; return 7; } }";
  const TEXT = `class A { s = "ab"; t(): number { return \`\${this.s}!\`.length; } }`;
  runCases(TYPES, [
    // TypeScript gives 7: a list takes the property.
    ["called as an element of a list, one that stores through this faults", "return [new W().w][0](3);", FAULT, STORES],
    [
      "called as an element of a list held in a variable, one that stores through this faults",
      "const fs: Fn[] = [new W().w]; return fs[0](3);",
      FAULT,
      STORES,
    ],
    // TypeScript gives 10, the length of "undefined!".
    [
      "one that builds a text from a field its receiver lacks faults",
      "const h: H = { f: 5, t: new A().t }; return h.t();",
      FAULT,
      `${TEXT} interface H { f: number; t(): number }`,
    ],
    [
      "one that builds a text from a field its receiver has gives its value",
      'const h: H = { s: "abcd", t: new A().t }; return h.t();',
      5,
      `${TEXT} interface H { s: string; t(): number }`,
    ],
    // TypeScript gives 4.
    [
      "as the key of a Map it faults, as an arrow does",
      `${O.replace("$T", "C")} const mp = new Map<Fn, number>(); mp.set(o.m, 4); return mp.get(o.m) ?? -1;`,
      FAULT,
    ],
    // TypeScript gives 13 and 12: the arguments are laid out for the signature the call sees.
    [
      "called under a key, on a union whose classes have a rest parameter at different positions, it gives nothing",
      'const o = new B() as D | B; const k = "s" as "s" | "t"; return o[k](4);',
      NOTHING,
      "class D { s(n: number, ...x: number[]): number { return n + 1; } t(n: number): number { return n; } } class B { s(...x: number[]): number { return x[0] + 9; } t(n: number): number { return n; } }",
    ],
    [
      "called under a key that may name a method with a rest parameter, one with optional parameters gives nothing",
      'const o = new R(); const k = "t" as "t" | "r"; return o[k](1, 2);',
      NOTHING,
      "class R { r(...x: number[]): number { return x.length; } t(a?: number, b?: number): number { return (a ?? 0) * 10 + (b ?? 0); } }",
    ],
    // TypeScript gives 1, 0 and 0, and a text for the sum.
    ["cast to a list, its length faults", "return ((new C().m as Fn | number[]) as number[]).length;", FAULT],
    [
      "cast to a record, a read of an entry faults",
      'return ((new C().m as Fn | Record<string, number>) as Record<string, number>)["a"];',
      FAULT,
    ],
    ["cast to a text, its length faults", "return ((new C().m as Fn | string) as string).length;", FAULT],
    ["cast to a number, arithmetic gives nothing", "return ((new C().m as Fn | number) as number) + 1;", NOTHING],
  ]);
});

test("a method that stores through this faults where this is nothing", () => {
  const above = "class S { a = 1; m(n: number): number { this.a = n; return n; } }";
  assertEnds(run(above, "const f = new S().m; return f(3);"), FAULT);
});

describe("a store of a property on a method", () => {
  const ABOVE = `${TYPES} interface X { x: number }`;
  const THIS =
    "class T { m(): number { return 5; } go(): number { ((this.m as (() => number) | X) as X).x = 7; return 1; } }";
  test("read from an object typed as its class is refused", () =>
    assertRefused(
      run(ABOVE, "const o = new C(); ((o.m as typeof o.m | X) as X).x = 7; return 1;"),
      LoweringDiagCode.PropertyOfNonStructNotSupported
    ));
  test("read from this is refused", () =>
    assertRefused(run(`${ABOVE} ${THIS}`, "return new T().go();"), LoweringDiagCode.PropertyOfNonStructNotSupported));
  // A limit: a function value behind a cast to an object type is not known to be one. TypeScript's own code gives 1.
  runCases(ABOVE, [
    [
      "read from an object typed as an interface faults",
      "const o: G = new C(); ((o.m as typeof o.m | X) as X).x = 7; return 1;",
      FAULT,
    ],
    ["held in a variable faults", "const f = new C().m; ((f as typeof f | X) as X).x = 7; return 1;", FAULT],
  ]);
});

/** A class is no object value here: a call on a static field passes nothing as `this`. */
describe("a method value held in a static field", () => {
  const ABOVE = `${TYPES} class K { static f: Fn = new Bare().m; static t: Fn = new Tests().m; }`;
  test("K.f(3) is refused", () =>
    assertRefused(run(ABOVE, "return K.f(3);"), LoweringDiagCode.UnsupportedFunctionCall));
  runCases(ABOVE, [
    ['K["f"](3)', 'return K["f"](3);', 43],
    ["(K.f)(3)", "return (K.f)(3);", 43],
    ["K.f?.(3)", "return K.f?.(3);", 43],
    ["in a variable", "const f = K.f; return f(3);", 43],
  ]);
  // A limit: TypeScript's own code passes the class as `this`, and gives 4.
  runCases(ABOVE, [['K["t"](3), a method that tests this', 'return K["t"](3);', -1]]);
});

/**
 * The rule of the brain thinks three times. A System's `think` runs after the rules,
 * so the first think reads the state as `init` left it.
 */
describe("a method value kept from one think to the next", () => {
  const thinks = (above: string, body: string): string => {
    const { end } = runRow({ title: "kept", above: `${TYPES}\n${above}`, body, run: { thinks: 3 } });
    assert.equal(end.kind, "value", JSON.stringify(end));
    return end.kind === "value" ? end.text : "";
  };
  test("in a System's state, called on the System: the state is this", () => {
    const above = `const S = System({ name: "S", state: { fn: undefined as Fn | undefined, a: 70, t: 0 }, init(ctx: Context): void { this.fn = new C().m; }, think(ctx: Context): void { this.t = this.fn!(3); } });`;
    assert.equal(thinks(above, "return S.t;"), "o = 0; o = 73; o = 73");
  });
  test("in an object the state holds, called on it from the System and from the tile", () => {
    const above = `function holder(): PF { return { k: 1, a: 70, fn: (n: number): number => -n }; }
const S = System({ name: "S", state: { h: holder(), t: 0 }, init(ctx: Context): void { this.h.fn = new C().m; }, think(ctx: Context): void { this.t = this.h.fn(3); } });`;
    assert.equal(thinks(above, "return S.h.fn(4) * 100 + S.t;"), "o = 7400; o = 7473; o = 7473");
  });
  test("in a list the state holds, put in a variable first", () => {
    const above = `function fns(): Fn[] { return [new Bare().m, new Tests().m]; }
const S = System({ name: "S", state: { fs: fns(), t: 0 }, think(ctx: Context): void { const f = this.fs[0]; const g = this.fs[1]; this.t = f(3) * 10 + g(3); } });`;
    assert.equal(thinks(above, "return S.t;"), "o = 0; o = 429; o = 429");
  });
  test("in a module-level let", () => {
    const above = "let held: Fn | undefined;";
    const body = "const was = held; held = new Bare().m; return was ? was(3) : -1;";
    assert.equal(thinks(above, body), "o = -1; o = 43; o = 43");
  });
});

describe("the functions that take a receiver", () => {
  function compile(above: string, body: string): UserAuthoredProgram {
    const compiled = compileUserSource(sensor(above, body)).results.get("entry.ts");
    assert.deepEqual(compiled?.diagnostics, []);
    assert.ok(compiled?.program);
    return compiled.program;
  }
  const taking = (program: UserAuthoredProgram): (string | undefined)[] =>
    program.functions
      .toArray()
      .filter(({ takesReceiver }) => takesReceiver)
      .map(({ name }) => name);

  test("are the instance methods of classes and the methods of Systems, and no other", () => {
    const above = `class K {
  a: number;
  constructor(a: number) { this.a = a; }
  get g(): number { return this.a; }
  set g(v: number) { this.a = v; }
  static s(n: number): number { return n; }
  m(n: number): number { return n + this.a; }
  k(n: number): number { return n; }
}
const S = System({ name: "S", state: { t: 1 }, init(ctx: Context): void { this.t = 2; }, think(ctx: Context): void { this.t += 1; }, own(n: number): number { return this.t + n; } });
function plain(n: number): number { return n; }`;
    const body =
      "const o = new K(1); o.g = 2; const z = o.g; const f = (n: number): number => n + z; return f(o.m(1)) + o.k(1) + K.s(1) + S.own(1) + plain(1);";
    const program = compile(above, body);
    assert.deepEqual(taking(program).sort(), ["K.k", "K.m", "S.own"]);
    // The record of a method counts the receiver among its parameters.
    const method = program.functions.toArray().find(({ name }) => name === "K.m");
    assert.equal(method?.numParams, 2);
  });

  test("a program without a method of a class has no function that finds a method under a key", () => {
    const READS = 'const key = "g" as "g" | "a"; return o[key];';
    const names = (above: string): (string | undefined)[] =>
      compile(above, `const o = new K(); ${READS}`)
        .functions.toArray()
        .map(({ name }) => name);
    const without = names("class K { a = 1; get g(): number { return 2; } }");
    assert.ok(!without.includes("<get-or-method-member>"), JSON.stringify(without));
    const withOne = names("class K { a = 1; get g(): number { return 2; } m(): number { return 3; } }");
    assert.ok(withOne.includes("<get-or-method-member>"), JSON.stringify(withOne));
  });
});

/**
 * The four call sites stand in a branch that does not run. The operands of a fiber
 * are bounded, and each frame holds the locals of its function.
 */
test("a method with four call sites of three arguments calls itself 200 deep", () => {
  const sites = Array.from({ length: 4 }, () => "s += this.id(n, n, n) - n;").join(" ");
  const above = `class R { a = 1; id(x: number, y: number, z: number): number { return x; } r(n: number): number { if (n === 0) return 0; let s = 0; if (n < 0) { ${sites} } return 1 + s + this.r(n - 1); } }`;
  assertEnds(run(above, "return new R().r(200);"), 200);
});
