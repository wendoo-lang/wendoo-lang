/**
 * An instance of a class where another struct type is expected. TypeScript's
 * object types are structural: the instance is accepted when each member the type
 * names is a field of the class of a compatible type, or an instance accessor or
 * method of the class whose type is the member's. The value stays the instance, so
 * every member is reached on it.
 *
 * The sites are swept over the ways a value enters a type, and the types over the
 * kinds of declaration that name one. Every expected value is the one TypeScript's
 * own emitted code gives.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runRow } from "../testsupport/compare/run-row.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { runUserSources, type UserSourceOutcome } from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** Runs a sensor whose `onExecute` body is `body`; `above` precedes it and `modules` are the files it imports. */
function run(above: string, body: string, modules: Readonly<Record<string, string>> = {}): UserSourceOutcome {
  return runUserSources({
    ...modules,
    "entry.ts": `import { Sensor, StructType, System, type Context, type StructOf } from "wendoo";
${above}
export default Sensor({
  name: "class as a type",
  onExecute(ctx: Context): number {
    ${body}
  },
});
`,
  });
}

function assertGives(outcome: UserSourceOutcome, expected: number): void {
  assert.equal(outcome.kind, "value", JSON.stringify(outcome));
  assert.equal((outcome as { value?: { v?: unknown } }).value?.v, expected);
}

/** Asserts that the compile is refused with exactly the distinct `codes`. */
function assertRefused(outcome: UserSourceOutcome, codes: readonly LoweringDiagCode[]): void {
  assert.equal(outcome.kind, "diagnostics", JSON.stringify(outcome));
  if (outcome.kind !== "diagnostics") return;
  for (const code of codes) expectDiagnostic(outcome.diagnostics, code);
  assert.deepEqual([...new Set(outcome.diagnostics.map(({ code }) => code))].sort(), [...codes].sort());
}

const I = "interface I { a: number; g: number; m(n: number): number }";
const C = "class C { a = 5; get g(): number { return this.a + 10; } m(n: number): number { return n + this.a; } }";
const PLAIN = "{ a: 1, g: 2, m: (n: number): number => n }";
/** Reads the method and the accessor of `o`: 815 on an instance of `C`. */
const USE = "return o.m(3) * 100 + o.g;";

describe("an instance of a class is accepted at each site that expects an interface", () => {
  for (const [site, body, above = ""] of [
    ["a declaration", `const o: I = new C(); ${USE}`],
    ["an assignment", `let o: I = ${PLAIN}; o = new C(); ${USE}`],
    ["an argument", "return f(new C());", `function f(o: I): number { ${USE} }`],
    ["an argument of a method", "return new D().f(new C());", `class D { f(o: I): number { ${USE} } }`],
    ["an argument of a static method", "return D.f(new C());", `class D { static f(o: I): number { ${USE} } }`],
    [
      "an argument of a constructor",
      `const o = new D(new C()).v; ${USE}`,
      "class D { v: I; constructor(o: I) { this.v = o; } }",
    ],
    [
      "an argument typed as a value or nothing",
      "return f(new C() as C | undefined);",
      `function f(o: I | undefined): number { if (!o) return -1; ${USE} }`,
    ],
    [
      "an argument typed as a union",
      "return f(new C());",
      `function f(x: I | number): number { if (typeof x === "number") return x; const o = x; ${USE} }`,
    ],
    ["a return", `const o = f(); ${USE}`, "function f(): I { return new C(); }"],
    ["the expression an arrow returns", `const f = (): I => new C(); const o = f(); ${USE}`],
    ["a default parameter", "return f();", `function f(o: I = new C()): number { ${USE} }`],
    ["a branch of a ternary", `const t = 1 as number; const o: I = t > 0 ? new C() : ${PLAIN}; ${USE}`],
    ["the right of ??", `const u = undefined as I | undefined; const o: I = u ?? new C(); ${USE}`],
    ["a list literal", `const xs: I[] = [new C()]; const o = xs[0]; ${USE}`],
    ["a list of the class", `const cs = [new C()]; const xs: I[] = cs; const o = xs[0]; ${USE}`],
    ["push", `const xs: I[] = []; xs.push(new C()); const o = xs[0]; ${USE}`],
    ["an entry of a map", `const mp = new Map<string, I>(); mp.set("k", new C()); const o = mp.get("k")!; ${USE}`],
    ["a property of a literal", `const b: B = { h: new C() }; const o = b.h; ${USE}`, "interface B { h: I }"],
    ["a store to a field", `const b: B = {}; b.h = new C(); const o = b.h!; ${USE}`, "interface B { h?: I }"],
    ["a field initializer", `const o = new B().h; ${USE}`, "class B { h: I = new C(); }"],
    [
      "a store through a setter",
      `const d = new D(); d.w = new C(); const o = d.v; ${USE}`,
      `class D { v: I = ${PLAIN}; set w(o: I) { this.v = o; } }`,
    ],
  ] as const) {
    test(site, () => assertGives(run(`${I}\n${C}\n${above}`, body), 815));
  }

  test("the state of a System", () => {
    const above = `${I}\n${C}\nfunction mk(): I { return new C(); }
const S = System({ name: "S", state: { o: mk() }, think(ctx: Context): void { this.o.a += 1; } });`;
    const body = "const o = S.o; return o.m(3) * 100 + o.g;";
    const { end } = runRow({ title: "state", above, body, run: { thinks: 2 } });
    assert.deepEqual(end, { kind: "value", text: "o = 815; o = 916" });
  });
});

describe("the members of the class stand for the members the type names", () => {
  for (const [title, above, body, expected] of [
    [
      "a getter alone, for a readonly member",
      "interface R { readonly g: number } class G { get g(): number { return 4; } }",
      "const o: R = new G(); return o.g;",
      4,
    ],
    [
      "a getter that gives an enum",
      'enum E { A = "a", B = "b" } interface R { e: E } class G { get e(): E { return E.B; } }',
      "const o: R = new G(); return o.e === E.B ? 1 : 0;",
      1,
    ],
    [
      "a class with a private field, and an `implements`",
      "interface R { m(): number } class G implements R { private x = 4; m(): number { return this.x; } }",
      "const o: R = new G(); return o.m();",
      4,
    ],
    [
      "a class held in a field of a class, under an interface held in a field of an interface",
      `${I} ${C} interface O { inner: I } class Out { inner = new C(); }`,
      `const x: O = new Out(); const o = x.inner; ${USE}`,
      815,
    ],
    [
      "a class a getter gives, under an interface held in a field of an interface",
      `${I} ${C} interface O { inner: I } class Out { get inner(): C { return new C(); } }`,
      `const x: O = new Out(); const o = x.inner; ${USE}`,
      815,
    ],
    [
      "a class and an interface that each hold themselves",
      "interface N { v: number; next?: N; m(): number } class Node1 { v = 1; next?: Node1; m(): number { return this.v; } }",
      "const n = new Node1(); n.next = new Node1(); n.next.v = 4; const o: N = n; return o.m() * 10 + o.next!.m();",
      14,
    ],
    [
      "an optional method the class has",
      `interface P { a: number; m?(n: number): number } ${C}`,
      "const o: P = new C(); return (o.m?.(3) ?? -1) * 10 + o.m!(3);",
      88,
    ],
    [
      "an optional field the class has a getter for",
      `interface P { a: number; g?: number } ${C}`,
      "const o: P = new C(); return o.g ?? -1;",
      15,
    ],
  ] as const) {
    test(title, () => assertGives(run(above, body), expected));
  }

  // TypeScript accepts both: an object without an optional member is of the type.
  for (const [title, member] of [
    ["method", "z?(n: number): number"],
    ["field", "z?: number"],
  ]) {
    test(`an optional ${title} the class lacks is refused`, () => {
      const above = `interface P { a: number; ${member} } ${C}`;
      const { NoConversionToTargetType, StructurallyIncompatibleTypes } = LoweringDiagCode;
      assertRefused(run(above, "const o: P = new C(); return o.a;"), [
        NoConversionToTargetType,
        StructurallyIncompatibleTypes,
      ]);
      assertRefused(run(`${above} function f(o: P): number { return o.a; }`, "return f(new C());"), [
        NoConversionToTargetType,
      ]);
    });
  }

  test("under a host struct type the instance keeps its accessor", () => {
    const above = "class V { y = 2; get x(): number { return 5; } }";
    const body = "const v: HostVec = new V(); return v.x * 10 + v.y;";
    assert.deepEqual(runRow({ title: "host type", above, body }).end, { kind: "value", text: "52" });
  });
});

/**
 * An accessor or a method of the class stands for a member of the type only where
 * its type is the member's: the same type, a compatible struct type, or one of
 * those where the member can also be nothing. A call goes by the type it sees, so
 * the arguments and the result of a member of another type would be taken for what
 * they are not. TypeScript accepts every class here but the ones it refuses for a
 * field too.
 */
describe("a member of the class whose type is not the one the type names", () => {
  const { NoConversionToTargetType, StructurallyIncompatibleTypes } = LoweringDiagCode;
  const ENUMS = 'enum E { X = "xv", Y = "yv" } enum N { P = 3, Q = 5 }';
  for (const [title, declared, own, body] of [
    [
      "a getter that gives an enum, under a string",
      "readonly s: string",
      "get s(): E { return E.X; }",
      "return o.s.length;",
    ],
    ["a method that gives an enum, under a string", "s(): string", "s(): E { return E.X; }", "return o.s().length;"],
    [
      "a getter that gives an enum, under a number",
      "readonly s: number",
      "get s(): N { return N.P; }",
      "return o.s + 1;",
    ],
    ["a method that gives an enum, under a number", "s(): number", "s(): N { return N.P; }", "return o.s() + 1;"],
    [
      "a method that takes a number, under one that takes an enum",
      "s(n: N): number",
      "s(n: number): number { return n + 1; }",
      "return o.s(N.P);",
    ],
    [
      "a method that gives a class, under one that gives an interface",
      "s(): Q",
      "s(): K { return new K(); }",
      "return o.s().v;",
    ],
  ] as const) {
    test(`${title}, is refused`, () => {
      const above = `${ENUMS} interface Q { v: number } class K { v = 4; } interface S { ${declared} } class G { ${own} }`;
      assertRefused(run(above, `const o: S = new G(); ${body}`), [
        NoConversionToTargetType,
        StructurallyIncompatibleTypes,
      ]);
      assertRefused(run(`${above} function f(o: S): number { ${body} }`, "return f(new G());"), [
        NoConversionToTargetType,
      ]);
    });
  }

  // The first signatures are the same, and the second gives an enum in place of a string or a number.
  for (const [title, above, body] of [
    [
      "a string",
      'interface S { m(x: number): string; m(x: string): string } class G { a = 1; m(x: number): string; m(x: string): E; m(x: string | number): string { return typeof x === "string" ? ((E.X as E | string) as string) : "q"; } }',
      'return o.m("a").length;',
    ],
    [
      "a number",
      "interface S { m(x: number): number; m(x: number, y: number): number } class G { m(x: number): number; m(x: number, y: number): N; m(x: number, y?: number): number | N { return N.P; } }",
      "return o.m(1, 2) + 1;",
    ],
  ]) {
    test(`an overloaded method, whose second signature gives an enum under ${title}, is refused`, () => {
      assertRefused(run(`${ENUMS} ${above}`, `const o: S = new G(); ${body}`), [
        NoConversionToTargetType,
        StructurallyIncompatibleTypes,
      ]);
      assertRefused(run(`${ENUMS} ${above} function f(o: S): number { ${body} }`, "return f(new G());"), [
        NoConversionToTargetType,
      ]);
    });
  }

  // A limit: the types are the same, and `any` hides that the value is a member of an enum. TypeScript's own code gives 2 and 1.
  for (const [title, use, expected] of [
    ["its length", "return (o.s() as string).length;", 1],
    ["its text", 'return (o.s() as string) === "xv" ? 1 : 0;', 0],
  ] as const) {
    test(`a method declared any that gives an enum, under one declared any, gives the member: ${title}`, () =>
      assertGives(
        run(`${ENUMS} interface S { s(): any } class G { s(): any { return E.X; } }`, `const o: S = new G(); ${use}`),
        expected
      ));
  }

  for (const [title, declared, own] of [
    ["one without it, under a rest parameter", "m(...r: number[])", "m(a: number, b: number)"],
    ["a later rest parameter, under an earlier one", "m(...r: number[])", "m(n: number, ...r: number[])"],
    ["one without it, under a later rest parameter", "m(n: number, ...r: number[])", "m(a: number, b: number)"],
    ["an earlier rest parameter, under a later one", "m(n: number, ...r: number[])", "m(...r: number[])"],
    ["a rest parameter, under one without it", "m(a: number, b: number)", "m(...r: number[])"],
    ["a rest parameter after the ones declared", "m(a: number, b: number)", "m(a: number, b: number, ...r: number[])"],
    ["an optional parameter, under a required one", "m(a: number, b: number)", "m(a: number, b?: number)"],
    ["an optional parameter, under one without it", "m(a: number, b: number)", "m(a: number, b: number, c?: number)"],
    ["a required parameter, under an optional one", "m(a: number, b?: number)", "m(a: number, b: number)"],
    ["a default, under one without the parameter", "m(a: number, b: number)", "m(a: number, b: number, c: number = 4)"],
    ["a default, under an optional parameter", "m(a: number, b?: number)", "m(a: number, b: number = 4)"],
    ["fewer parameters", "m(a: number, b: number)", "m(a: number)"],
  ]) {
    test(`the parameters of a method: ${title}, is refused`, () => {
      const above = `interface S { ${declared}: number } class G { ${own}: number { return 1; } }`;
      assertRefused(run(above, "const o: S = new G(); return o.m(1, 2);"), [
        NoConversionToTargetType,
        StructurallyIncompatibleTypes,
      ]);
    });
  }

  // A default does not change the type of its parameter where the member requires the parameter.
  for (const [title, above, body, expected] of [
    [
      "a default, under a required parameter",
      "interface S { m(n: number): number } class G { m(n: number = 4): number { return n + 10; } }",
      "const o: S = new G(); return o.m(1) * 100 + [5, 6].map(o.m)[1];",
      1116,
    ],
    [
      "a getter that gives a class, under an optional field of an interface",
      "interface Q { v: number } class K { v = 4; } interface S { k?: Q } class G { get k(): K { return new K(); } }",
      "const o: S = new G(); return o.k?.v ?? -1;",
      4,
    ],
    [
      "a getter and a setter, under a field",
      "interface S { g: number } class G { x = 1; get g(): number { return this.x; } set g(v: number) { this.x = v * 2; } }",
      "const o: S = new G(); o.g = 4; return o.g;",
      8,
    ],
  ] as const) {
    test(`${title}, is accepted`, () => assertGives(run(above, body), expected));
  }

  // TypeScript accepts it: a list type is compared by its id, and `K[]` is another type than `N[]`.
  test("a field that is a list of instances, under a list of an interface, is refused", () => {
    const above =
      "interface N { m(): number } class K { m(): number { return 3; } } interface H { xs: N[] } class KH { xs: K[] = [new K()]; }";
    assertRefused(run(above, "const h: H = new KH(); return h.xs[0].m();"), [
      NoConversionToTargetType,
      StructurallyIncompatibleTypes,
    ]);
  });
});

/**
 * A limit. The names a `for...in` gives are those of the static type, so under an
 * interface the accessors and methods it names are among them. TypeScript's own
 * code gives the fields the instance holds, one here.
 */
describe("a for...in over an instance held under an interface gives the names the interface has", () => {
  const COUNT = "let n = 0; for (const k in o) { n++; } return n;";
  for (const [title, above] of [
    [
      "a method",
      "interface I { a: number; m(x: number): number } class C { a = 5; m(x: number): number { return x; } }",
    ],
    ["an accessor", "interface I { a: number; g: number } class C { a = 5; get g(): number { return 1; } }"],
  ]) {
    test(`${title}, at a declaration`, () => assertGives(run(above, `const o: I = new C(); ${COUNT}`), 2));
    test(`${title}, as an argument`, () =>
      assertGives(run(`${above} function f(o: I): number { ${COUNT} }`, "return f(new C());"), 2));
    test(`${title}: under the class it gives the fields alone`, () =>
      assertGives(run(above, `const o = new C(); ${COUNT}`), 1));
  }
});

/** A kind of declaration that names a type `ref`, and the names of it another module imports. */
interface Kind {
  readonly title: string;
  readonly declared: string;
  readonly ref: string;
  readonly exported: readonly string[];
  /** Set where the type has no method: the use then reads the fields alone. */
  readonly fieldsAlone?: true;
}

const KINDS: readonly Kind[] = [
  { title: "an interface", declared: I, ref: "I", exported: ["I"] },
  {
    title: "a type alias",
    declared: "type I = { a: number; g: number; m(n: number): number };",
    ref: "I",
    exported: ["I"],
  },
  {
    title: "an interface with a function field",
    declared: "interface I { a: number; g: number; m: (n: number) => number }",
    ref: "I",
    exported: ["I"],
  },
  {
    title: "a `StructType`",
    declared: 'const S = StructType({ name: "S", fields: { a: "number", g: "number" } }); type I = StructOf<typeof S>;',
    ref: "I",
    exported: ["I"],
    fieldsAlone: true,
  },
  {
    title: "another class, with a field where this one has an accessor",
    declared: "class I { a = 1; g = 2; m(n: number): number { return n; } }",
    ref: "I",
    exported: ["I"],
  },
  {
    title: "another class, with an accessor too",
    declared: "class I { a = 1; get g(): number { return 2; } m(n: number): number { return n; } }",
    ref: "I",
    exported: ["I"],
  },
  {
    title: "a generic interface",
    declared: "interface Of<T> { a: T; g: T; m(n: T): T }",
    ref: "Of<number>",
    exported: ["Of"],
  },
  {
    title: "an interface that extends another",
    declared: "interface Base { a: number; g: number } interface I extends Base { m(n: number): number }",
    ref: "I",
    exported: ["I"],
  },
  {
    title: "an intersection",
    declared: "interface A1 { a: number; g: number } interface A2 { m(n: number): number }",
    ref: "A1 & A2",
    exported: ["A1", "A2"],
  },
  { title: "a mapped type", declared: I, ref: 'Pick<I, "a" | "g" | "m">', exported: ["I"] },
];

/**
 * The kinds whose type the compiler derives. A parameter that holds one or nothing
 * is refused under `=== undefined`.
 */
const DERIVED = ["a generic interface", "an intersection", "a mapped type"];

describe("an instance under each kind of declared type", () => {
  for (const { title, declared, ref, exported, fieldsAlone } of KINDS) {
    const use = fieldsAlone ? "return o.a * 100 + o.g;" : USE;
    const gives = fieldsAlone ? 515 : 815;
    const exportedText = exported.reduce(
      (text, name) => text.replace(new RegExp(`(interface|type|class) ${name}\\b`), `export $1 ${name}`),
      declared
    );
    const typeModule = `import { StructType, type StructOf } from "wendoo";\n${exportedText}`;
    const imports = exported.map((name) => `type ${name}`).join(", ");

    describe(title, () => {
      test("declared above the use", () =>
        assertGives(run(`${declared}\n${C}`, `const o: ${ref} = new C(); ${use}`), gives));
      test("declared below the use, the class too", () => {
        const on = `function on(o: ${ref}): number { ${use} } function go(): number { return on(new C()); }`;
        assertGives(run(`${on}\n${C}\n${declared}`, "return go();"), gives);
      });
      test("beside `undefined`", () => {
        const body = `const q: ${ref} | undefined = new C(); const o = q as ${ref}; ${use}`;
        assertGives(run(`${declared}\n${C}`, body), gives);
      });
      test("an optional parameter", () => {
        const on = `function on(o?: ${ref}): number { if (o === undefined) return -1; ${use} }`;
        const outcome = run(`${declared}\n${C}\n${on}`, "return on(new C());");
        if (DERIVED.includes(title)) assertRefused(outcome, [LoweringDiagCode.CannotDetermineTypesForBinaryOp]);
        else assertGives(outcome, gives);
      });
      test("in a union with a text", () => {
        const on = `function on(x: ${ref} | string): number { if (typeof x === "string") return -1; const o = x; ${use} }`;
        assertGives(run(`${declared}\n${C}\n${on}`, "return on(new C());"), gives);
      });
      test("in a union with another struct type", () => {
        const body = `const x: ${ref} | Z = new C(); const o = x as ${ref}; ${use}`;
        assertGives(run(`${declared}\ninterface Z { z: number }\n${C}`, body), gives);
      });
      test("the class in an imported module", () => {
        const body = `const o: ${ref} = new C(); ${use}`;
        assertGives(run(`import { C } from "./k";\n${declared}`, body, { "k.ts": `export ${C}` }), gives);
      });
      test("the type in an imported module", () => {
        const body = `const o: ${ref} = new C(); ${use}`;
        assertGives(run(`import { ${imports} } from "./t";\n${C}`, body, { "t.ts": typeModule }), gives);
      });
      test("the type and the use in a module that does not import the class", () => {
        const module = `${typeModule}\nexport function on(o: ${ref}): number { ${use} }`;
        assertGives(run(`import { on } from "./t";\n${C}`, "return on(new C());", { "t.ts": module }), gives);
      });
    });
  }
});
