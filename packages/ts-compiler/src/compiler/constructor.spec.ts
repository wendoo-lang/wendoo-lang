/**
 * A constructor runs in TypeScript's order for the target the compiler checks
 * with: the defaults of its parameters, its parameter properties
 * (`constructor(public v: number)`) stored in parameter order, the field
 * initializers, its body. A parameter property is a field of the class, of the
 * parameter's name and type.
 *
 * The set `testsupport/compare/sets/constructors.ts` holds the same rule over
 * every modifier, body, type and holder, against TypeScript's own code. The
 * cases here also cover what that code cannot be asked about: the registered
 * type, a brain that reads the field, a System's state.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { StructTypeDef } from "@wendoo/core/runtime";
import type { Row } from "../testsupport/compare/row.js";
import { runRow } from "../testsupport/compare/run-row.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { compileEntry, compileUserSource, mkUserSourceHost } from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** What the program of a row gives, or how it ends without a value. */
function given(row: Omit<Row, "title">): string {
  const { end } = runRow({ title: "constructor", ...row });
  return end.kind === "value" ? end.text : JSON.stringify(end);
}

/** A case: the module-level text, the body of the sensor, what it gives, and the modules it imports. */
type Case = readonly [above: string, body: string, gives: string, files?: Record<string, string>];

function runCases(cases: Readonly<Record<string, Case>>): void {
  for (const [title, [above, body, gives, files]] of Object.entries(cases)) {
    test(title, () => assert.equal(given({ above, body, files }), gives));
  }
}

/** `mark(d)` writes the digit `d` at the end of `log` and gives it. */
const MARK = "let log = 0;\nfunction mark(d: number): number { log = log * 10 + d; return d; }";

describe("a parameter property is a field that holds the argument", () => {
  runCases({
    "public, read from outside": ["class C { constructor(public v: number) {} }", "return new C(7).v;", "7"],
    "readonly, read from outside": ["class C { constructor(readonly v: number) {} }", "return new C(7).v;", "7"],
    "public readonly, read from outside": [
      "class C { constructor(public readonly v: number) {} }",
      "return new C(7).v;",
      "7",
    ],
    "private, read in a method": [
      "class C { constructor(private v: number) {} get(): number { return this.v; } }",
      "return new C(7).get();",
      "7",
    ],
    "protected, read in a method": [
      "class C { constructor(protected v: number) {} get(): number { return this.v; } }",
      "return new C(7).get();",
      "7",
    ],
    "private, read and stored through an accessor": [
      "class C { constructor(private n: number) {} get g(): number { return this.n * 2; } set g(x: number) { this.n = x; } }",
      "const c = new C(3); const before = c.g; c.g = 5; return before * 100 + c.g;",
      "610",
    ],
    "beside plain parameters": [
      "class C { t = 0; constructor(n: number, public a: number, m: number) { this.t = n * 10 + m; } }",
      "const c = new C(1, 2, 3); return c.t * 10 + c.a;",
      "132",
    ],
    "beside a declared field": [
      "class C { w = 5; constructor(public v: number) {} }",
      "const c = new C(7); return c.w * 10 + c.v;",
      "57",
    ],
    "optional, given and left out": [
      "class C { constructor(public v?: number) {} }",
      "return (new C(5).v ?? 2) * 10 + (new C().v ?? 2);",
      "52",
    ],
    "of a struct type, shared with the caller": [
      "interface P { x: number }\nclass C { constructor(public p: P) {} }",
      "const p: P = { x: 3 }; const c = new C(p); c.p.x = 5; return p.x;",
      "5",
    ],
    "of a class of another module": [
      'import { C } from "./c";',
      "return new C(7).v;",
      "7",
      { "c.ts": "export class C { constructor(public v: number) {} }" },
    ],
    "of each of two classes of one name": [
      'import { C as D } from "./c";\nclass C { constructor(public v: number) {} }',
      "return new C(1).v * 10 + new D(2, 3).v;",
      "13",
      { "c.ts": "export class C { constructor(private k: number, public v: number) {} }" },
    ],
  });
});

describe("a parameter property is stored before the body runs", () => {
  runCases({
    "a body that reads it": [
      "class C { w = 0; constructor(public v: number) { this.w = this.v + 1; } }",
      "return new C(7).w;",
      "8",
    ],
    "a body that stores it in itself": [
      "class C { constructor(public v: number) { this.v = this.v; } }",
      "return new C(7).v;",
      "7",
    ],
    "a body that assigns a readonly one again": [
      "class C { constructor(readonly v: number) { this.v = this.v * 2; } }",
      "return new C(7).v;",
      "14",
    ],
    "a body that assigns the parameter, not the property": [
      "class C { constructor(public v: number) { v = 9; } }",
      "return new C(7).v;",
      "7",
    ],
    "a body that leaves early": [
      "class C { constructor(public v: number, n: number) { if (n > 0) { return; } this.v = 9; } }",
      "return new C(7, 1).v * 10 + new C(7, 0).v;",
      "79",
    ],
  });
});

describe("a constructor runs defaults, parameter properties, field initializers and body, in this order", () => {
  runCases({
    "a default before an initializer": [
      `${MARK}\nclass C { w = mark(2); constructor(v: number = mark(1)) {} }`,
      "new C(); return log;",
      "12",
    ],
    "a default, an initializer, the body": [
      `${MARK}\nclass C { w = mark(2); constructor(public v: number = mark(1)) { mark(3); } }`,
      "new C(); return log;",
      "123",
    ],
    "a property that holds its default": [
      "class C { constructor(public v: number = 4) {} }",
      "return new C().v * 10 + new C(5).v;",
      "45",
    ],
    "an initializer that reads a property": [
      "class C { w = this.v + 1; constructor(public v: number) {} }",
      "return new C(7).w;",
      "8",
    ],
    "an initializer that reads a property with a default": [
      "class C { w = this.v * 4; constructor(public v: number = 4) {} }",
      "return new C().w;",
      "16",
    ],
    "a default that reads the property of an earlier parameter, which holds nothing yet": [
      "class C { constructor(public v: number, public k: number | undefined = this.v) {} }",
      "return new C(7).k ?? 3;",
      "3",
    ],
    "a default written inside a destructured parameter, before an initializer": [
      `${MARK}\ninterface P { a?: number; b: number }
class C { w = mark(2); t = 0; constructor({ a = mark(1), b }: P) { this.t = a + b; } }`,
      "const c = new C({ b: 2 }); return log * 10 + c.t;",
      "123",
    ],
    "a later default that assigns the parameter of an earlier property, stored after all defaults": [
      "class C { constructor(public v: number, public k: number = (v = v + 1)) {} }",
      "const c = new C(7); return c.v * 10 + c.k;",
      "88",
    ],
    "the names of the fields, parameter properties first": [
      "class C { w = 1; constructor(public v: number, readonly u: number) {} }",
      'let names = ""; for (const k in new C(7, 8)) { names = names + k; } return names === "vuw" ? 1 : 0;',
      "1",
    ],
  });
});

/** `new K(1)` gives what the constructor returns where that is an object, and the instance where it is not. */
describe("a constructor that returns a value", () => {
  const above = (returned: string, helpers = ""): string => `const pool = new Map<string, K>();
const arr: K[] = [];
${helpers}
class Q { a = 7; get g(): number { return 70; } m(n: number): number { return n + 700; } }
function mk(): K { return new Q() as K; }
class K { a = 1; constructor(f: number) { ${returned} } get g(): number { return 10; } m(n: number): number { return n + 100; } }`;
  const USES =
    "const k = new K(1); return [new K(1).m(3), new K(1).g, new K(1).m?.(3) ?? -5, k.m(3), k.a].join() === EXPECTED ? 1 : 0;";
  const cases = (returns: Readonly<Record<string, string>>, expected: string, helpers = ""): Record<string, Case> =>
    Object.fromEntries(
      Object.entries(returns).map(([title, returned]): [string, Case] => [
        title,
        [above(returned, helpers), USES.replace("EXPECTED", JSON.stringify(expected)), "1"],
      ])
    );
  const Q = "new Q() as K";
  describe("no object: `new` gives the instance", () => {
    runCases(
      cases(
        {
          "what a Map gives for a key it lacks": 'return pool.get("x")!;',
          "an element past the end of a list": "return arr[4];",
          "undefined behind a cast": "return (undefined as K | undefined) as K;",
          "null behind a cast": "return (null as K | null) as K;",
          "a number behind a cast": "return (5 as number | K) as K;",
          "a text behind a cast": 'return ("t" as string | K) as K;',
          "a boolean behind a cast": "return (true as boolean | K) as K;",
          this: "return this;",
        },
        "103,10,103,103,1"
      )
    );
    runCases(
      cases(
        {
          "an any that is nothing": "return nothing();",
          "an any that is a number": "return five();",
        },
        "103,10,103,103,1",
        "function nothing(): any { return undefined; }\nfunction five(): any { return 5; }"
      )
    );
  });
  describe("an object: `new` gives that object", () => {
    runCases(
      cases(
        {
          directly: `return ${Q};`,
          "through a helper": "return mk();",
          "in an if": `if (f > 0) { return ${Q}; }`,
          "in a ?:": `return f > 0 ? (${Q}) : this;`,
        },
        "703,70,703,703,7"
      )
    );
  });
  runCases({
    "a return that is not reached, and one without a value: the instance": [
      `class K { a = 1; constructor(f: number) { if (f > 0) { return ${Q}; } if (f < 0) return; this.a = 2; } m(n: number): number { return n + 100; } }
class Q { a = 7; m(n: number): number { return n + 700; } }`,
      "return new K(1).m(3) * 1000000 + new K(0).m(3) * 1000 + new K(0).a * 100 + new K(-1).a;",
      "703103201",
    ],
    "a map is an object": [
      above("return (new Map<string, number>() as Map<string, number> | K) as K;"),
      "return new K(1).m?.(3) ?? -5;",
      "-5",
    ],
    "a function is an object": [
      above("return (((n: number): number => n) as ((n: number) => number) | K) as K;"),
      "return new K(1).m?.(3) ?? -5;",
      "-5",
    ],
    "a buffer is an object": [
      above("const b = Buffer.from([1, 2, 3]); return (b as Buffer | K) as K;"),
      "const k = new K(1); return (Buffer.isBuffer(k) ? 100 : 0) + ((new K(1) as K | Buffer) as Buffer).length() * 10 + (new K(1).a ?? 9);",
      "139",
    ],
    "a member of an enum is no object": [
      `enum E { A = "x", B = "y" }\n${above("const e = E.A; return (e as E | K) as K;")}`,
      "return new K(1).m(3) * 10 + new K(1).a;",
      "1031",
    ],
  });

  test("the promise of a host method is an object", () => {
    const promise =
      'class K { a = 1; constructor(w: Widget) { return (w.fetchData("u") as Promise<string> | K) as K; } get g(): number { return 10; } }';
    const body = "const k = new K(args.w!); return [k.a ?? -9, new K(args.w!).a ?? -9, new K(args.w!).g ?? -9].join();";
    assert.equal(
      given({ above: promise, body, returns: "string", hostValues: { w: "Widget" } }),
      JSON.stringify("-9,-9,-9")
    );
  });
  // A limit: a call of an async function of user code gives its value here, and a number is no object. TypeScript gives -9.
  test("what an unawaited call of an async function gives is its value, and `new` gives the instance", () => {
    const later =
      "async function later(): Promise<number> { return 5; } class K { a = 1; constructor(f: number) { return (later() as Promise<number> | K) as K; } }";
    assert.equal(given({ above: later, body: "return new K(1).a ?? -9;" }), "1");
  });
});

describe("a parameter property reaches what reads the type of a class", () => {
  /** The fields of the struct type registered for the class `C` of `source`: name, type and whether each is optional. */
  function registeredFields(source: string): unknown[] {
    const host = mkUserSourceHost();
    const entry = compileEntry(
      {
        "entry.ts": `import { Sensor, type Context } from "wendoo";
${source}
export default Sensor({ name: "s", onExecute(ctx: Context): number { const c: C | undefined = undefined; return 1; } });`,
      },
      host
    );
    assert.equal(entry.kind, "program", JSON.stringify(entry));
    const types = host.services.runtime.types;
    const typeId = types.resolveByName("test-project:/entry.ts::C");
    assert.ok(typeId, "the class is registered");
    const fields: unknown[] = [];
    (types.get(typeId) as StructTypeDef).fields.forEach(({ name, typeId, fieldIndex, optional }) => {
      fields.push({ name, typeId, fieldIndex, optional });
    });
    return fields;
  }

  test("it is registered as the declared field of its type is", () => {
    const above = 'interface P { x: number }\nenum E { A = "a" }';
    assert.deepEqual(
      registeredFields(
        `${above}\nclass C { constructor(public a: number, private b?: string, readonly p: P = { x: 1 }, public e = E.A, public xs: number[] = []) {} }`
      ),
      registeredFields(
        `${above}\nclass C { a: number = 0; private b?: string; readonly p: P = { x: 1 }; e = E.A; xs: number[] = []; }`
      )
    );
  });

  // A tuple cannot be the type of a field.
  for (const [title, member, column] of [
    ["a parameter property", "constructor(public v: [number, number]) {}", 23],
    ["the written-out field", "v: [number, number]; constructor(v: [number, number]) { this.v = v; }", 11],
  ] as const) {
    test(`${title} of a type that cannot be a field is refused where it is declared`, () => {
      const { diagnostics } = compileUserSource(`import { Sensor, type Context } from "wendoo";
class C { ${member} }
export default Sensor({ name: "s", onExecute(ctx: Context): number { return 1; } });`).results.get("entry.ts")!;
      const diag = expectDiagnostic(diagnostics, LoweringDiagCode.UnresolvableClassFieldType);
      assert.deepEqual([diag.line, diag.column], [2, column]);
    });
  }

  const VEC = "class C { constructor(public x: number, readonly y: number) {} }";

  test("a brain reads it from a sensor's result", () => {
    const row = { above: VEC, returns: "C", body: "return new C(7, 8);" };
    assert.equal(given({ ...row, run: { thinks: 1 } }), "o = {x: 7, y: 8}");
  });

  test("a System's state holds an instance", () => {
    const above = `${VEC}
const S = System({ name: "s", state: { c: new C(1, 2) }, think(ctx: Context) { this.c = new C(this.c.x + 1, 5); } });`;
    assert.equal(given({ above, body: "return S.c.x * 10 + S.c.y;", run: { thinks: 2 } }), "o = 12; o = 25");
  });
});
