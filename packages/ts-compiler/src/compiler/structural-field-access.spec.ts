/**
 * Struct types in user code are structural, as TypeScript's object types are:
 * a value of one struct type may stand wherever a type it is assignable to is
 * written. A field read or store finds the field by name in the value's own
 * type, so the order and number of the fields of the two types do not matter.
 *
 * In this file the narrower type is the one that declares fewer fields. Unless
 * a case says otherwise, the value's own type declares `x` before `y` and the
 * type it is used through declares `y` alone, so the storage slot of `y`
 * differs between the two. In the tables of run cases and in the cases over
 * several modules, every expected value is the one TypeScript's own emitted
 * code gives, but for the table of reads on a value that is nothing.
 */

import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";
import { List, runtime } from "@wendoo/core";
import type { BrainServices } from "@wendoo/core/brain";
import { __test__createBrainServices } from "@wendoo/core/brain/__test__";
import {
  HandleTable,
  isStructValue,
  mkClosedStructValue,
  mkNativeStructValue,
  mkNumberValue,
  mkTypeId,
  NativeType,
  NIL_VALUE,
  type NumberValue,
  Op,
  type StructTypeDef,
  type StructValue,
  type Value,
  type VmRunResult,
  VmStatus,
} from "@wendoo/core/runtime";
import { __test__createPlatformServices } from "@wendoo/core/runtime/__test__";
import { TEST_PROJECT_NAMESPACE } from "../testing/index.js";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import {
  compileUserSource,
  runUserSource,
  runUserSources,
  type UserSourceOutcome,
} from "../testsupport/run-user-source.js";
import { buildAmbientDeclarations } from "./ambient.js";
import { compileUserTile } from "./compile.js";
import { LoweringDiagCode } from "./diag-codes.js";
import type { CompileDiagnostic } from "./types.js";

interface FieldCase {
  title: string;
  /** Module-level declarations. */
  above: string;
  /** Statements of `onExecute`; the last returns the asserted value. */
  body: string;
  expected: number | string;
}

const WIDE_NARROW = `interface Wide { x: number; y: number }
interface Narrow { y: number }
function mk(): Wide { return { x: 1, y: 2 }; }`;

const READ = `${WIDE_NARROW}
function read(n: Narrow): number { return n.y; }`;

const NESTED = `interface Inner { x: number; y: number }
interface InnerNarrow { y: number }
interface Outer { p: number; b: Inner }
interface OuterNarrow { b: InnerNarrow }
function mk(): Outer { return { p: 7, b: { x: 1, y: 2 } }; }`;

function entry(above: string, returns: string, body: string): string {
  return `import { Sensor, StructType, type Context, type StructOf } from "wendoo";
${above}
export default Sensor({
  name: "probe",
  onExecute(ctx: Context): ${returns} {
    ${body}
  },
});
`;
}

function assertGives(outcome: UserSourceOutcome, expected: number | string): void {
  assert.equal(outcome.kind, "value", JSON.stringify(outcome));
  const value = (outcome as { value: Value | undefined }).value as { v?: unknown } | undefined;
  assert.equal(value?.v, expected);
}

function runCases(cases: readonly FieldCase[]): void {
  for (const { title, above, body, expected } of cases) {
    test(title, () => {
      assertGives(runUserSource(entry(above, typeof expected, body)), expected);
    });
  }
}

describe("a struct value used through another struct type: the route it takes", () => {
  runCases([
    { title: "function argument", above: READ, body: "return read(mk());", expected: 2 },
    {
      title: "method argument",
      above: `${WIDE_NARROW}\nclass K { m(n: Narrow): number { return n.y; } }`,
      body: "return new K().m(mk());",
      expected: 2,
    },
    {
      title: "constructor argument, kept in a field",
      above: `${WIDE_NARROW}\nclass K { n: Narrow; constructor(n: Narrow) { this.n = n; } get(): number { return this.n.y; } }`,
      body: "return new K(mk()).get();",
      expected: 2,
    },
    {
      title: "argument of a function value typed over the wider type",
      above: `${WIDE_NARROW}\nconst g = (n: Narrow): number => n.y;`,
      body: "const h: (w: Wide) => number = g; return h(mk());",
      expected: 2,
    },
    {
      title: "return value",
      above: `${WIDE_NARROW}\nfunction g(): Narrow { return mk(); }`,
      body: "return g().y;",
      expected: 2,
    },
    { title: "variable", above: WIDE_NARROW, body: "const w = mk(); const n: Narrow = w; return n.y;", expected: 2 },
    {
      title: "module-level let",
      above: `${WIDE_NARROW}\nlet kept: Narrow = { y: 0 };`,
      body: "kept = mk(); return kept.y;",
      expected: 2,
    },
    {
      title: "list assigned to a list of the narrower type",
      above: WIDE_NARROW,
      body: "const ws: Wide[] = [mk()]; const ns: Narrow[] = ws; return ns[0].y;",
      expected: 2,
    },
    {
      title: "element of a list literal",
      above: WIDE_NARROW,
      body: "const w = mk(); const ns: Narrow[] = [w]; return ns[0].y;",
      expected: 2,
    },
    {
      title: "element assignment",
      above: WIDE_NARROW,
      body: "const w = mk(); const ns: Narrow[] = [{ y: 0 }]; ns[0] = w; return ns[0].y;",
      expected: 2,
    },
    {
      title: "pushed element",
      above: WIDE_NARROW,
      body: "const ns: Narrow[] = []; ns.push(mk()); return ns[0].y;",
      expected: 2,
    },
    {
      title: "loop variable",
      above: WIDE_NARROW,
      body: "const ns: Narrow[] = [mk(), { y: 5 }]; let t = 0; for (const n of ns) t += n.y; return t;",
      expected: 7,
    },
    {
      title: "field of an object literal",
      above: `${WIDE_NARROW}\ninterface H { n: Narrow }`,
      body: "const w = mk(); const h: H = { n: w }; return h.n.y;",
      expected: 2,
    },
    {
      title: "field assignment",
      above: `${WIDE_NARROW}\ninterface H { n: Narrow }`,
      body: "const h: H = { n: { y: 0 } }; h.n = mk(); return h.n.y;",
      expected: 2,
    },
    {
      title: "map value",
      above: WIDE_NARROW,
      body: "const m = new Map<string, Narrow>(); m.set('k', mk()); return m.get('k')!.y;",
      expected: 2,
    },
    {
      title: "callback parameter narrower than the element",
      above: WIDE_NARROW,
      body: "const ws: Wide[] = [mk()]; return ws.map((n: Narrow) => n.y)[0];",
      expected: 2,
    },
    {
      title: "generic constraint",
      above: `${WIDE_NARROW}\nfunction f<T extends Narrow>(t: T): number { return t.y; }`,
      body: "return f(mk());",
      expected: 2,
    },
    { title: "as", above: WIDE_NARROW, body: "const w = mk(); return (w as Narrow).y;", expected: 2 },
    {
      title: "either side of a conditional expression",
      above: WIDE_NARROW,
      body: "const w = mk(); const n: Narrow = { y: 7 }; const a = ctx.time >= 0 ? w : n; const b = ctx.time < 0 ? w : n; return a.y * 10 + b.y;",
      expected: 27,
    },
    {
      title: "right side of ??",
      above: `${WIDE_NARROW}\nfunction none(): Narrow | undefined { return undefined; }`,
      body: "const w = mk(); const n: Narrow = none() ?? w; return n.y;",
      expected: 2,
    },
    {
      title: "value captured by a closure",
      above: WIDE_NARROW,
      body: "const n: Narrow = mk(); const f = (): number => n.y; return f();",
      expected: 2,
    },
    {
      title: "through any and back to a narrower type",
      above: WIDE_NARROW,
      body: "const a: any = mk(); const n: Narrow = a; return n.y;",
      expected: 2,
    },
  ]);
});

describe("a struct value used through another struct type: the kinds of the two types", () => {
  runCases([
    {
      title: "class through an interface",
      above: `class P { x = 1; y = 2; sum(): number { return this.x + this.y; } }\n${READ}`,
      body: "return read(new P());",
      expected: 2,
    },
    {
      title: "class through an anonymous object type",
      above: "class P { x = 1; y = 2; }\nfunction read(n: { y: number }): number { return n.y; }",
      body: "return read(new P());",
      expected: 2,
    },
    {
      title: "class through another class of the same fields in the same order",
      above: "class A { v = 1; }\nclass B { v = 2; }\nfunction read(a: A): number { return a.v; }",
      body: "return read(new B());",
      expected: 2,
    },
    {
      title: "class through another class of fewer fields",
      above: "class A { y = 1; }\nclass B { x = 3; y = 2; }\nfunction read(a: A): number { return a.y; }",
      body: "return read(new B());",
      expected: 2,
    },
    {
      title: "interface through a class",
      above: `${WIDE_NARROW}\nclass C { y = 9; }\nfunction read(c: C): number { return c.y; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "interface through its base interface",
      above:
        "interface Base { y: number }\ninterface Der extends Base { x: number }\nfunction read(b: Base): number { return b.y; }",
      body: "const d: Der = { x: 1, y: 2 }; return read(d);",
      expected: 2,
    },
    {
      title: "interface through the second of two bases",
      above:
        "interface X { x: number }\ninterface B { y: number }\ninterface A extends X, B { z: number }\nfunction read(b: B): number { return b.y; }",
      body: "const a: A = { x: 1, y: 2, z: 3 }; return read(a);",
      expected: 2,
    },
    {
      title: "type alias through a type alias",
      above:
        "type Wide = { x: number; y: number };\ntype Narrow = { y: number };\nfunction read(n: Narrow): number { return n.y; }",
      body: "const w: Wide = { x: 1, y: 2 }; return read(w);",
      expected: 2,
    },
    {
      title: "intersection through one of its parts, and through the other",
      above:
        "interface X { x: number }\ninterface Y { y: number }\nfunction rx(v: X): number { return v.x; }\nfunction ry(v: Y): number { return v.y; }",
      body: "const b: X & Y = { x: 1, y: 2 }; return rx(b) * 10 + ry(b);",
      expected: 12,
    },
    {
      title: "interface through an intersection whose parts are in another order",
      above: `${WIDE_NARROW}\ninterface OnlyX { x: number }\nfunction read(v: Narrow & OnlyX): number { return v.y * 10 + v.x; }`,
      body: "return read(mk());",
      expected: 21,
    },
    {
      title: "unannotated literal through an interface",
      above: READ,
      body: "const w = { x: 1, y: 2 }; return read(w);",
      expected: 2,
    },
    {
      title: "StructType value through an interface",
      above: `export const Wide = StructType({ name: "wide", fields: { x: "number", y: "number" } });\nexport type Wide = StructOf<typeof Wide>;\ninterface Narrow { y: number }\nfunction read(n: Narrow): number { return n.y; }`,
      body: "return read(Wide({ x: 1, y: 2 }));",
      expected: 2,
    },
    {
      title: "interface through a StructType",
      above: `${WIDE_NARROW}\nexport const Decl = StructType({ name: "decl", fields: { y: "number" } });\nexport type Decl = StructOf<typeof Decl>;\nfunction read(n: Decl): number { return n.y; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "generic instance through an interface",
      above: `interface Box<T> { tag: number; value: T }\ninterface HasValue { value: number }\nfunction read(h: HasValue): number { return h.value; }`,
      body: "const b: Box<number> = { tag: 1, value: 2 }; return read(b);",
      expected: 2,
    },
    {
      title: "interface through a generic instance",
      above: `interface Box<T> { value: T }\ninterface Tagged { tag: number; value: number }\nfunction read(b: Box<number>): number { return b.value; }`,
      body: "const t: Tagged = { tag: 1, value: 2 }; return read(t);",
      expected: 2,
    },
    {
      title: "same leading fields in the same order",
      above:
        "interface A { y: number; x: number }\ninterface B { y: number }\nfunction read(b: B): number { return b.y; }",
      body: "const a: A = { y: 2, x: 1 }; return read(a);",
      expected: 2,
    },
    {
      title: "a field of another type standing in the slot the narrower type gives the field",
      above:
        "interface A { name: string; n: number }\ninterface B { n: number }\nfunction read(b: B): number { return b.n + 1; }",
      body: "const a: A = { name: 'cat', n: 2 }; return read(a);",
      expected: 3,
    },
    {
      title: "union of two structs, their shared field",
      above:
        "interface A { x: number; k: number }\ninterface B { k: number }\nfunction read(v: A | B): number { return v.k; }",
      body: "const a: A = { x: 1, k: 2 }; const b: B = { k: 3 }; return read(a) * 10 + read(b);",
      expected: 23,
    },
    {
      title: "nullable spelling of the narrower type",
      above: `${WIDE_NARROW}\nfunction read(n: Narrow | undefined): number { return n === undefined ? -1 : n.y; }`,
      body: "return read(mk()) * 10 + read(undefined);",
      expected: 19,
    },
    {
      title: "optional parameter of the narrower type",
      above: `${WIDE_NARROW}\nfunction read(n?: Narrow): number { return n ? n.y : -1; }`,
      body: "return read(mk());",
      expected: 2,
    },
  ]);
});

describe("a struct value used through another struct type: the form of the access", () => {
  runCases([
    {
      title: "store",
      above: `${WIDE_NARROW}\nfunction set(n: Narrow): void { n.y = 9; }`,
      body: `const w = mk(); set(w); return \`\${w.x},\${w.y}\`;`,
      expected: "1,9",
    },
    {
      title: "compound store",
      above: `${WIDE_NARROW}\nfunction set(n: Narrow): void { n.y += 9; }`,
      body: `const w = mk(); set(w); return \`\${w.x},\${w.y}\`;`,
      expected: "1,11",
    },
    {
      title: "a store and a compound store evaluate to the stored value",
      above: WIDE_NARROW,
      body: "const n: Narrow = mk(); const a = (n.y = 4); const b = (n.y += 3); return a * 10 + b;",
      expected: 47,
    },
    {
      title: "store through a union evaluates to the stored value",
      above: "interface A { x: number; k: number }\ninterface B { k: number }",
      body: `const a: A = { x: 1, k: 2 }; const f = (v: A | B): number => { const r = (v.k = 5); return r + (v.k += 1); }; return \`\${f(a)},\${a.x},\${a.k}\`;`,
      expected: "11,1,6",
    },
    {
      title: "optional chain read",
      above: `${WIDE_NARROW}\nfunction read(n: Narrow | undefined): number { return n?.y ?? -1; }`,
      body: "return read(mk()) * 10 + read(undefined);",
      expected: 19,
    },
    {
      title: "nested read, narrower at both links",
      above: `${NESTED}\nfunction read(o: OuterNarrow): number { return o.b.y; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "nested optional chain read, narrower at both links",
      above: `${NESTED}\nfunction read(o?: OuterNarrow): number { return o?.b.y ?? -1; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "nested store, narrower at both links",
      above: `${NESTED}\nfunction set(o: OuterNarrow): number { return (o.b.y = 9); }`,
      body: `const o = mk(); const r = set(o); return \`\${r},\${o.p},\${o.b.x},\${o.b.y}\`;`,
      expected: "9,7,1,9",
    },
    {
      title: "nested compound store, narrower at both links",
      above: `${NESTED}\nfunction set(o: OuterNarrow): number { return (o.b.y += 9); }`,
      body: `const o = mk(); const r = set(o); return \`\${r},\${o.p},\${o.b.x},\${o.b.y}\`;`,
      expected: "11,7,1,11",
    },
    {
      title: "nested store through anonymous types",
      above: `${NESTED}\nfunction set(o: { b: { y: number } }): number { return (o.b.y = 9); }`,
      body: `const o = mk(); const r = set(o); return \`\${r},\${o.p},\${o.b.x},\${o.b.y}\`;`,
      expected: "9,7,1,9",
    },
    {
      title: "nested store through a method's result and through a list element",
      above: `${WIDE_NARROW}\ninterface H { n: Narrow }\nclass K { h: H = { n: mk() }; get(): H { return this.h; } }`,
      body: "const k = new K(); k.get().n.y = 8; const hs: H[] = [{ n: mk() }]; hs[0].n.y += 7; return k.h.n.y * 10 + hs[0].n.y;",
      expected: 89,
    },
    {
      title: "nested store through this",
      above: `${WIDE_NARROW}\ninterface H { n: Narrow }\nclass K { h: H = { n: mk() }; set(): void { this.h.n.y = 8; this.h.n.y += 1; } }`,
      body: "const k = new K(); k.set(); return k.h.n.y;",
      expected: 9,
    },
    {
      title: "call of a function held in a field",
      above:
        "interface A { p: number; f: (n: number) => number }\ninterface B { f: (n: number) => number }\nfunction g(b: B): number { return b.f(3); }",
      body: "const a: A = { p: 1, f: (n) => n * 2 }; return g(a);",
      expected: 6,
    },
    {
      title: "a member that changes a list held in a field",
      above:
        "interface A { p: number; xs: number[] }\ninterface B { xs: number[] }\nfunction g(b: B): number { b.xs.push(4); return b.xs.length; }",
      body: "const a: A = { p: 1, xs: [1] }; return g(a) * 10 + a.xs.length;",
      expected: 22,
    },
    {
      title: "literal string key",
      above: `${WIDE_NARROW}\nfunction read(n: Narrow): number { return n["y"]; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "destructuring",
      above: `${WIDE_NARROW}\nfunction read(n: Narrow): number { const { y } = n; return y; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "destructuring by a computed key",
      above: WIDE_NARROW,
      body: "const n: Narrow = mk(); const k = 'y'; const { [k]: v } = n; return v;",
      expected: 2,
    },
    {
      title: "destructured parameter",
      above: `${WIDE_NARROW}\nfunction read({ y }: Narrow): number { return y; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "nested destructuring, narrower at both levels",
      above: `${NESTED}\nfunction read(o: OuterNarrow): number { const { b: { y } } = o; return y; }`,
      body: "return read(mk());",
      expected: 2,
    },
    {
      title: "destructuring with rest",
      above:
        "interface W { x: number; y: number; z: number }\ninterface N { z: number; y: number }\nfunction read(n: N): number { const { z, ...rest } = n; return z * 10 + rest.y; }",
      body: "const w: W = { x: 1, y: 2, z: 3 }; return read(w);",
      expected: 32,
    },
    {
      title: "spread into a literal of the narrower type",
      above: WIDE_NARROW,
      body: "const w = mk(); const n: Narrow = { ...w }; return n.y;",
      expected: 2,
    },
    {
      title: "spread of a value typed narrower than it is",
      above: `${WIDE_NARROW}\ninterface T { t: number; y: number }`,
      body: "const n: Narrow = mk(); const t: T = { t: 5, ...n }; return t.t * 10 + t.y;",
      expected: 52,
    },
    {
      title: "spread into a record",
      above: WIDE_NARROW,
      body: "const n: Narrow = mk(); const m: Record<string, number> = { ...n }; return m['y'];",
      expected: 2,
    },
    {
      title: "discriminated union of two structs whose tag stands in different slots",
      above:
        "interface C { kind: 'c'; r: number }\ninterface S { s: number; kind: 's' }\nfunction area(v: C | S): number { if (v.kind === 'c') return v.r; return v.s; }",
      body: "const c: C = { kind: 'c', r: 3 }; const s: S = { s: 4, kind: 's' }; return area(c) * 10 + area(s);",
      expected: 34,
    },
    {
      title: "a method reads and stores this.x, and a getter and a setter do",
      above: `class P {
  x = 1;
  y = 2;
  bump(): number { this.y += 1; this.x = 5; return this.y; }
  get twice(): number { return this.y * 2; }
  set both(v: number) { this.x = v; this.y = v + 1; }
}`,
      body: `const p = new P(); const a = p.bump(); const b = p.twice; p.both = 8; return \`\${a},\${b},\${p.x},\${p.y}\`;`,
      expected: "3,6,8,9",
    },
  ]);

  test("++ on a field of a struct value is refused", () => {
    const result = compileUserSource(
      entry(`${WIDE_NARROW}\nfunction inc(n: Narrow): void { n.y++; }`, "number", "const w = mk(); inc(w); return w.y;")
    );
    const compiled = result.results.get("entry.ts");
    assert.ok(compiled);
    expectDiagnostic(compiled.diagnostics, LoweringDiagCode.IncrDecrTargetNotVariable);
  });
});

const REPLACED = `interface Inner { x: number; y: number }
interface Outer { p: number; b: Inner }
interface Other { b: Inner; q: number }
function mk(): Outer { return { p: 7, b: { x: 1, y: 2 } }; }`;

/** `go` stores through `o.b` a value whose computation puts another struct in `o.b`; `o` has the type `type`. */
function replacedLink(type: string, link: string, operator: "=" | "+="): string {
  return `${REPLACED}
function swap(o: ${type}): number { o.b = { x: 0, y: 100 }; return 9; }
function go(o: ${type}): string { const old = o.b; ${link}.y ${operator} swap(o); return \`\${o.b.y},\${old.y}\`; }`;
}

/**
 * The object a store writes into is evaluated before the right side, so the
 * store lands in the struct the link held then, and the struct the right side
 * put in the field stays there.
 */
describe("a nested store whose right side replaces a link of its chain", () => {
  runCases([
    ...(
      [
        ["a union", "Outer | Other", "o.b", "=", "100,9"],
        ["an anonymous object type", "{ b: Inner }", "o.b", "=", "100,9"],
        ["a named type", "Outer", "o.b", "=", "100,9"],
        ["a named type, compound store", "Outer", "o.b", "+=", "100,11"],
        ["a named type, the link written with a literal key", "Outer", 'o["b"]', "=", "100,9"],
      ] as const
    ).map(([title, type, link, operator, expected]) => ({
      title: `the object typed by ${title}`,
      above: replacedLink(type, link, operator),
      body: "return go(mk());",
      expected,
    })),
    {
      title: "three links, the outermost replaced",
      above: `${REPLACED}
interface Top { o: Outer }
interface Root { t: Top }
function swap(r: Root): number { r.t = { o: { p: 8, b: { x: 0, y: 100 } } }; return 9; }
function go(r: Root): string { const old = r.t; r.t.o.b.y = swap(r); return \`\${r.t.o.b.y},\${old.o.b.y}\`; }`,
      body: "return go({ t: { o: mk() } });",
      expected: "100,9",
    },
    {
      title: "three links, the innermost replaced",
      above: `${REPLACED}
interface Top { o: Outer }
interface Root { t: Top }
function swap(r: Root): number { r.t.o.b = { x: 0, y: 100 }; return 9; }
function go(r: Root): string { const old = r.t.o.b; r.t.o.b.y = swap(r); return \`\${r.t.o.b.y},\${old.y}\`; }`,
      body: "return go({ t: { o: mk() } });",
      expected: "100,9",
    },
    {
      title: "a chain from this in a class",
      above: `${REPLACED}
class K {
  o: Outer = mk();
  swap(): number { this.o.b = { x: 0, y: 100 }; return 9; }
  go(): string { const old = this.o.b; this.o.b.y = this.swap(); return \`\${this.o.b.y},\${old.y}\`; }
}`,
      body: "return new K().go();",
      expected: "100,9",
    },
  ]);
});

/**
 * A field read whose object, or any object down its chain of reads, is nothing
 * gives nothing, and no later read in the chain runs ("Where nothing comes
 * from" in docs/specs/absent-values.md). TypeScript throws on each of these
 * reads; that is a stated departure.
 */
describe("a field read on a value that is nothing gives nothing", () => {
  runCases([
    {
      title: "a list element past the end",
      above: WIDE_NARROW,
      body: "const ns: Narrow[] = [mk()]; return ns[3].y ?? -7;",
      expected: -7,
    },
    {
      title: "a function result asserted to be present",
      above: `${WIDE_NARROW}\nfunction none(): Narrow | undefined { return undefined; }`,
      body: "return none()!.y ?? -7;",
      expected: -7,
    },
    {
      title: "a chain of two links whose first link is nothing",
      above: NESTED,
      body: "const os: OuterNarrow[] = []; return os[0].b.y ?? -7;",
      expected: -7,
    },
  ]);
});

describe("a property of a value that is never a struct is refused", () => {
  const COUNTED = "function f(): number { return 1; }\nf.count = 1;";
  const CALLABLE = "{ (): number; count: number; o: { y: number } }";
  for (const [title, above, body] of [
    ["a store on a function", COUNTED, "f.count = 2; return f();"],
    ["a compound store on a function", COUNTED, "f.count += 2; return f();"],
    ["a read on a function", COUNTED, "return f.count;"],
    ["an optional read on a function", COUNTED, "return f?.count;"],
    ["destructuring a function", COUNTED, "const { count } = f; return count;"],
    ["a store on a callable object type", `function g(c: ${CALLABLE}): void { c.count = 3; }`, "return 1;"],
    ["a read on a callable object type", `function g(c: ${CALLABLE}): number { return c.count; }`, "return 1;"],
    ["a nested store through one", `function g(c: ${CALLABLE}): void { c.o.y = 3; }`, "return 1;"],
    ["a store on a type parameter", `function g<T extends ${CALLABLE}>(c: T): void { c.count = 3; }`, "return 1;"],
    [
      "a store on a union of callable types",
      `function g(c: ${CALLABLE} | { (n: number): string; count: number }): void { c.count = 3; }`,
      "return 1;",
    ],
    ["a store on a list", "", "const xs = [1]; xs.push = (...n: number[]): number => 1; return xs.length;"],
    ["a store on a branded string", "function g(b: string & { tag: number }): void { b.tag = 3; }", "return 1;"],
  ]) {
    test(title, () => {
      const compiled = compileUserSource(entry(above, "number", body)).results.get("entry.ts");
      assert.ok(compiled);
      expectDiagnostic(compiled.diagnostics, LoweringDiagCode.PropertyOfNonStructNotSupported);
    });
  }
});

/**
 * What a member access reads decides what a store through it may do. A store
 * and a compound store go into a field of a struct or through a setter, and a
 * store also under the name of a method of a class or of a System; any other
 * member is refused as a target. A member that reads a field, other than a method of
 * a System, is a link of a nested store, and one that gives a struct some other way is
 * the object the store starts from; a member whose value is never a struct is
 * refused there too. Each row is one member read, stored into, compound-stored
 * into and used as a link, the last also behind `( )`, `!` and `as`. A cell is
 * the value TypeScript's emitted code gives, or the code of the refusal. Where
 * TypeScript itself rejects a form, the row leaves the cell out or reaches the
 * member through a cast.
 */
describe("a member access is read, stored into and stored through by what the member is", () => {
  const {
    AssignmentTargetNotVariable: NOT_VARIABLE,
    BuiltinMemberReadNotSupported: NO_READ,
    CompoundAssignRequiresGetterAndSetter: NO_GETTER,
    ListLengthAssignment: LIST_LENGTH,
    PropertyNotOnStruct: NO_FIELD,
    PropertyOfNonStructNotSupported: NO_STRUCT,
    UnsupportedPropertyAccess: NO_ACCESS,
  } = LoweringDiagCode;

  const DECLARED = `import { System } from "wendoo";
interface Q { x: number }
interface Pair { x: number; q: Q }
interface Other { q: Q; z: number }
enum Dir { Up = 1, Down = 2 }
class K {
  static n = 1;
  static q: Q = { x: 1 };
  static m(): number { return 5; }
  static get sg(): Q { return K.q; }
  static set sg(v: Q) { K.q = v; }
  static get st(): number { return K.n; }
  static set st(v: number) { K.n = v; }
  static set sw(v: number) { K.n = v; }
  n = 1;
  q: Q = { x: 1 };
  get g(): Q { return this.q; }
  set g(v: Q) { this.q = v; }
  get t(): number { return this.n; }
  set t(v: number) { this.n = v; }
  set w(v: number) { this.n = v; }
  m(): number { return 5; }
}
const Sys = System({ name: "member kinds", state: { c: 1 }, m(): number { return this.c + 4; }, n(): number { return 5; } });
function pair(): Pair { return { x: 1, q: { x: 1 } }; }`;

  /** Each entry makes a store of 7 into `x` of a member, which the cast `asQ` writes makes a `Q` to TypeScript. */
  const LINKS: readonly [string, (member: string, asQ: (e: string) => string) => string][] = [
    ["a cast", (e, asQ) => `(${asQ(e)}).x = 7;`],
    ["( ), ! and a cast", (e, asQ) => `(${asQ(`((${e}))!`)}).x = 7;`],
    ["a compound store", (e, asQ) => `(${asQ(e)}).x += 6;`],
  ];

  interface MemberCase {
    kind: string;
    /** Parameters of the function the cells run in, and the arguments it is called with. */
    params?: string;
    args?: string;
    member: string;
    /** The type of `member`, where it is not `Q`. */
    type?: string;
    read?: number | LoweringDiagCode;
    /** Statements and what they end in. */
    stores?: readonly (readonly [string, number | LoweringDiagCode])[];
    /** 7 when the store lands, read back through the member. */
    link?: number | LoweringDiagCode;
  }

  const cases: readonly MemberCase[] = [
    {
      kind: "a field of a struct",
      params: "p: Pair",
      args: "pair()",
      member: "p.q",
      stores: [
        ["p.q = { x: 4 }; return p.q.x;", 4],
        ["p.x += 4; return p.x;", 5],
      ],
      link: 7,
    },
    {
      kind: "a field shared by the members of a union",
      params: "p: Pair | Other",
      args: "pair()",
      member: "p.q",
      stores: [
        ["p.q = { x: 4 }; return p.q.x;", 4],
        ["p.q.x += 4; return p.q.x;", 5],
      ],
      link: 7,
    },
    {
      kind: "a getter and setter of a class",
      params: "k: K",
      args: "new K()",
      member: "k.g",
      stores: [
        ["k.g = { x: 4 }; return k.q.x;", 4],
        ["k.t += 4; return k.n;", 5],
      ],
      link: 7,
    },
    {
      kind: "a setter of a class that has no getter",
      params: "k: K",
      args: "new K()",
      member: "k.w",
      type: "number",
      read: NO_FIELD,
      stores: [
        ["k.w = 4; return k.n;", 4],
        ["k.w += 4; return k.n;", NO_GETTER],
      ],
      link: NO_FIELD,
    },
    {
      kind: "a method of a class",
      params: "k: K",
      args: "new K()",
      member: "k.m",
      type: "(() => number)",
      stores: [
        ["const f = k.m; return f();", 5],
        ["k.m = () => 6; return k.m();", 6],
      ],
      link: NO_STRUCT,
    },
    {
      kind: "a static field",
      member: "K.q",
      stores: [
        ["K.q = { x: 4 }; return K.q.x;", 4],
        ["K.n += 4; return K.n;", 5],
      ],
      link: 7,
    },
    {
      kind: "a static getter and setter",
      member: "K.sg",
      stores: [
        ["K.sg = { x: 4 }; return K.q.x;", 4],
        ["K.st += 4; return K.n;", 5],
      ],
      link: 7,
    },
    {
      kind: "a static setter that has no getter",
      member: "K.sw",
      type: "number",
      read: LoweringDiagCode.NoSuchStaticMember,
      stores: [
        ["K.sw = 4; return K.n;", 4],
        ["K.sw += 4; return K.n;", NO_GETTER],
      ],
      link: LoweringDiagCode.NoSuchStaticMember,
    },
    {
      kind: "a static method",
      member: "K.m",
      type: "(() => number)",
      stores: [["K.m = () => 6; return 1;", NOT_VARIABLE]],
      link: NO_STRUCT,
    },
    {
      kind: "a System method",
      member: "Sys.m",
      type: "(() => number)",
      stores: [
        ["return Sys.m();", 5],
        ["const f = Sys.n; return f();", 5],
        ["Sys.m = () => 6; return Sys.m();", 6],
      ],
      link: NO_STRUCT,
    },
    {
      kind: "a System method, the System behind ( ), ! and a cast",
      member: "((Sys)! as { m(): number }).m",
      type: "(() => number)",
      stores: [
        ["return ((Sys)! as { m(): number }).m();", 5],
        ["const f = ((Sys)! as { n(): number }).n; return f();", 5],
        ["((Sys)! as { m(): number }).m = () => 6; return Sys.m();", 6],
      ],
      link: NO_STRUCT,
    },
    { kind: "a constant of Math", member: "Math.PI", type: "number", link: NO_STRUCT },
    {
      kind: "a function of Math",
      member: "Math.sin",
      type: "typeof Math.sin",
      read: NO_ACCESS,
      stores: [["Math.sin = (n: number) => n; return 1;", NOT_VARIABLE]],
      link: NO_ACCESS,
    },
    { kind: "a member of an enum", member: "Dir.Up", type: "Dir", link: NO_STRUCT },
    {
      kind: "the length of a string",
      params: "s: string",
      args: '"abc"',
      member: "s.length",
      type: "number",
      link: NO_STRUCT,
    },
    {
      kind: "the length of a list",
      params: "s: number[]",
      args: "[1, 2]",
      member: "s.length",
      type: "number",
      stores: [
        ["s.length = 1; return 1;", LIST_LENGTH],
        ["s.length += 1; return 1;", LIST_LENGTH],
      ],
      link: NO_STRUCT,
    },
    {
      kind: "the size of a map",
      params: "s: Map<string, number>",
      args: "new Map<string, number>()",
      member: "s.size",
      type: "number",
      link: NO_STRUCT,
    },
    {
      kind: "a method of a list",
      params: "s: number[]",
      args: "[1, 2]",
      member: "s.pop",
      type: "typeof s.pop",
      read: NO_READ,
      stores: [["s.pop = () => 1; return 1;", NO_STRUCT]],
      link: NO_READ,
    },
    {
      kind: "a property of a callable object",
      params: "c: { (): number; q: Q; n: number } | undefined",
      args: "undefined",
      member: "c!.q",
      read: NO_STRUCT,
      stores: [
        ["c!.q = { x: 1 }; return 1;", NO_STRUCT],
        ["c!.n += 1; return 1;", NO_STRUCT],
      ],
      link: NO_STRUCT,
    },
    {
      kind: "an entry of a record written with a dot",
      params: "r: Record<string, Q>",
      args: "{ a: { x: 1 } }",
      member: "r.a",
      stores: [["r.a = { x: 4 }; return r.a.x;", 4]],
      link: 7,
    },
    {
      kind: "a field of a struct written with a key",
      params: "p: Pair",
      args: "pair()",
      member: 'p["q"]',
      link: 7,
    },
    {
      kind: "an entry of a record",
      params: "r: Record<string, Q>",
      args: "{ a: { x: 1 } }",
      member: 'r["a"]',
      stores: [['r["a"] = { x: 4 }; return r["a"].x;', 4]],
      link: 7,
    },
    { kind: "an element of a list", params: "xs: Q[]", args: "[{ x: 1 }]", member: "xs[0]", link: 7 },
    {
      kind: "a System method written with a key",
      member: 'Sys["m"]',
      type: "(() => number)",
      stores: [
        ['const f = Sys["n"]; return f();', 5],
        ['Sys["m"] = () => 6; return Sys["m"]();', 6],
      ],
      link: NO_STRUCT,
    },
    {
      kind: "an element of a string",
      params: "s: string",
      args: '"abc"',
      member: "s[0]",
      type: "string",
      link: NO_STRUCT,
    },
  ];

  for (const { kind, params = "", args = "", member, type, read, stores = [], link } of cases) {
    const asQ = (e: string): string => (type === undefined ? `${e} as Q` : `(${e} as ${type} | Q) as Q`);
    const cells: (readonly [string, string, number | LoweringDiagCode])[] = [
      ...(read === undefined ? [] : [["read", `const v = ${member}; return 1;`, read] as const]),
      ...stores.map(([statements, ends]) => [`store: ${statements}`, statements, ends] as const),
      ...(link === undefined
        ? []
        : LINKS.map(
            ([title, through]) =>
              [
                `link behind ${title}`,
                `${through(member, asQ)} return ${link === 7 ? `${member}.x` : 1};`,
                link,
              ] as const
          )),
    ];
    test(kind, () => {
      for (const [title, statements, ends] of cells) {
        const outcome = runUserSource(
          entry(`${DECLARED}\nfunction go(${params}): number { ${statements} }`, "number", `return go(${args});`)
        );
        if (ends in LoweringDiagCode) {
          assert.equal(outcome.kind, "diagnostics", `${title}: ${JSON.stringify(outcome)}`);
          expectDiagnostic((outcome as { diagnostics: CompileDiagnostic[] }).diagnostics, ends);
        } else {
          assert.equal(outcome.kind, "value", `${title}: ${JSON.stringify(outcome)}`);
          assertGives(outcome, ends);
        }
      }
    });
  }

  test("reads of the members that give a value", () => {
    const body =
      'const p = pair(); const k = new K(); const m = new Map<string, number>(); m.set("a", 1); return [p.q.x, k.g.x, K.q.x, K.sg.x, K.m(), Math.floor(Math.PI), Dir.Down.valueOf(), "abc".length, [1, 2].length, m.size].join();';
    assertGives(runUserSource(entry(DECLARED, "string", body)), "1,1,1,1,5,3,2,3,2,1");
  });

  test("a store to a System's own method inside the System, and one through it, end as those from outside do", () => {
    const above = (statement: string): string => `import { System } from "wendoo";
interface Q { x: number }
const Sys = System({ name: "own method", state: { c: 1 }, m(): number { return 5; }, put() { ${statement} } });`;
    for (const statement of ["this.m = () => 6;", "(this).m = () => 6;"]) {
      assertGives(runUserSource(entry(above(statement), "number", "Sys.put(); return Sys.m();")), 6);
    }
    const through = entry(above("((this.m as (() => number) | Q) as Q).x = 3;"), "number", "Sys.put(); return 1;");
    const compiled = compileUserSource(through).results.get("entry.ts");
    assert.ok(compiled);
    expectDiagnostic(compiled.diagnostics, NO_STRUCT);
  });
});

/**
 * A member whose name is known when the program is compiled is one member
 * however it is written: `o.k`, `o["k"]`, `o[("k")]`, or `o[key]` with `key` a
 * `const` initialized with the literal. Each row runs every statement in each of
 * the spellings, `@` standing for the member, and each spelling ends in the one
 * value or refusal the row states.
 */
describe("a member written with a key is the member written with a dot", () => {
  const DECLARED = `import { System } from "wendoo";
interface Q { x: number }
interface Pair { x: number; q: Q }
interface Other { q: Q; z: number }
enum Dir { Up = 1, Down = 2 }
class K {
  static n = 1;
  static sq: Q = { x: 1 };
  static sm(): number { return 5; }
  static get sg(): Q { return K.sq; }
  static set sg(v: Q) { K.sq = v; }
  n = 1;
  q: Q = { x: 1 };
  get g(): Q { return this.q; }
  set g(v: Q) { this.q = v; }
  get t(): number { return this.n; }
  set t(v: number) { this.n = v; }
  set w(v: number) { this.n = v; }
  m(): number { return 5; }
}
interface Held { l: number[]; m: Map<string, number>; k: K; s: string }
const Sys = System({ name: "keyed members", state: { c: 1 }, m(): number { return 5; }, own(): number { return this.c + 6; } });
function pair(): Pair { return { x: 1, q: { x: 1 } }; }
function sized(): Map<string, number> { const m = new Map<string, number>(); m.set("a", 1); return m; }`;
  const D = LoweringDiagCode;

  interface KeyedCase {
    kind: string;
    params?: string;
    args?: string;
    object: string;
    name: string;
    /** Each statement and the value or the refusal it ends in. */
    ends: readonly (readonly [string, number | LoweringDiagCode])[];
  }

  const LINK = "(@ as Q).x = 7;";
  /** `LINK` for a member of type `type`, which has no `x`. */
  const linkOf = (type: string): string => `((@ as ${type} | Q) as Q).x = 7;`;

  const cases: readonly KeyedCase[] = [
    {
      kind: "a field of a struct",
      params: "p: Pair",
      args: "pair()",
      object: "p",
      name: "q",
      ends: [
        ["return @.x;", 1],
        ["@ = { x: 4 }; return p.q.x;", 4],
        ["@.x += 4; return p.q.x;", 5],
        [`${LINK} return p.q.x;`, 7],
      ],
    },
    {
      kind: "a number field of a struct, compound store",
      params: "p: Pair",
      args: "pair()",
      object: "p",
      name: "x",
      ends: [["@ += 4; return p.x + (@ = 1);", 6]],
    },
    {
      kind: "a field shared by the members of a union",
      params: "p: Pair | Other",
      args: "pair()",
      object: "p",
      name: "q",
      ends: [
        ["return @.x;", 1],
        ["@ = { x: 4 }; return p.q.x;", 4],
        [`${LINK} return p.q.x;`, 7],
      ],
    },
    {
      kind: "a getter and setter of a class",
      params: "k: K",
      args: "new K()",
      object: "k",
      name: "g",
      ends: [
        ["return @.x;", 1],
        ["@ = { x: 4 }; return k.q.x;", 4],
        [`${LINK} return k.q.x;`, 7],
      ],
    },
    {
      kind: "a getter and setter of a class, compound store",
      params: "k: K",
      args: "new K()",
      object: "k",
      name: "t",
      ends: [["@ += 4; return k.n;", 5]],
    },
    {
      kind: "a setter of a class that has no getter",
      params: "k: K",
      args: "new K()",
      object: "k",
      name: "w",
      ends: [
        ["const v = @; return 1;", D.PropertyNotOnStruct],
        ["@ = 4; return k.n;", 4],
        ["@ += 4; return k.n;", D.CompoundAssignRequiresGetterAndSetter],
      ],
    },
    {
      kind: "a method of a class",
      params: "k: K",
      args: "new K()",
      object: "k",
      name: "m",
      ends: [
        ["const f = @; return f();", 5],
        ["@ = () => 6; return @();", 6],
        [`${linkOf("(() => number)")} return 1;`, D.PropertyOfNonStructNotSupported],
        ["((@ as (() => number) | Q) as Q).x += 7; return 1;", D.PropertyOfNonStructNotSupported],
        ["((@ as (() => number) | { p: Pair }) as { p: Pair }).p.x = 7; return 1;", D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "a static field",
      object: "K",
      name: "sq",
      ends: [
        ["return @.x;", 1],
        ["@ = { x: 4 }; return K.sq.x;", 4],
        [`${LINK} return K.sq.x;`, 7],
      ],
    },
    { kind: "a static field, compound store", object: "K", name: "n", ends: [["@ += 4; return K.n;", 5]] },
    {
      kind: "a static getter and setter",
      object: "K",
      name: "sg",
      ends: [
        ["return @.x;", 1],
        ["@ = { x: 4 }; return K.sq.x;", 4],
        [`${LINK} return K.sq.x;`, 7],
      ],
    },
    {
      kind: "a static method",
      object: "K",
      name: "sm",
      ends: [
        ["const f = @; return f();", 5],
        ["@ = () => 6; return 1;", D.AssignmentTargetNotVariable],
        [`${linkOf("(() => number)")} return 1;`, D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "a System method",
      object: "Sys",
      name: "m",
      ends: [
        ["const f = @; return f();", 5],
        ["return @();", 5],
        ["@ = () => 6; return @();", 6],
        [`${linkOf("(() => number)")} return 1;`, D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "a System method that reads this, called",
      object: "Sys",
      name: "own",
      ends: [
        ["return @();", 7],
        ["return @?.() ?? -1;", 7],
      ],
    },
    {
      kind: "a constant of Math",
      object: "Math",
      name: "PI",
      ends: [
        ["return Math.floor(@);", 3],
        [`${linkOf("number")} return 1;`, D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "a function of Math",
      object: "Math",
      name: "sin",
      ends: [
        ["const f = @; return 1;", D.UnsupportedPropertyAccess],
        ["@ = (n: number) => n; return 1;", D.AssignmentTargetNotVariable],
      ],
    },
    {
      kind: "a member of an enum",
      object: "Dir",
      name: "Down",
      ends: [
        ["const d: Dir = @; return d === Dir.Down ? 2 : 0;", 2],
        [`${linkOf("Dir")} return 1;`, D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "the length of a string",
      params: "s: string",
      args: '"abc"',
      object: "s",
      name: "length",
      ends: [
        ["return @;", 3],
        [`${linkOf("number")} return 1;`, D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "the length of a list",
      params: "s: number[]",
      args: "[1, 2]",
      object: "s",
      name: "length",
      ends: [
        ["return @;", 2],
        ["@ = 1; return 1;", D.ListLengthAssignment],
        ["@ -= 1; return 1;", D.ListLengthAssignment],
        [`${linkOf("number")} return 1;`, D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "the length of a list behind a type parameter",
      params: 'v: Held["l"]',
      args: "[1, 2]",
      object: "v",
      name: "length",
      ends: [
        ["return @;", 2],
        ["@ = 1; return 1;", D.ListLengthAssignment],
      ],
    },
    {
      kind: "the size of a map",
      params: "s: Map<string, number>",
      args: "sized()",
      object: "s",
      name: "size",
      ends: [
        ["return @;", 1],
        [`${linkOf("number")} return 1;`, D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "a method of a list",
      params: "s: number[]",
      args: "[1, 2]",
      object: "s",
      name: "pop",
      ends: [
        ["const f = @; return 1;", D.BuiltinMemberReadNotSupported],
        ["@ = () => 1; return 1;", D.PropertyOfNonStructNotSupported],
        [`${linkOf("(() => number | undefined)")} return 1;`, D.BuiltinMemberReadNotSupported],
      ],
    },
    {
      kind: "a method of a string",
      params: "s: string",
      args: '"abc"',
      object: "s",
      name: "trim",
      ends: [["const f = @; return 1;", D.BuiltinMemberReadNotSupported]],
    },
    {
      kind: "a property of a callable object",
      params: "c: { (): number; q: Q } | undefined",
      args: "undefined",
      object: "c!",
      name: "q",
      ends: [
        ["const v = @; return 1;", D.PropertyOfNonStructNotSupported],
        ["@ = { x: 1 }; return 1;", D.PropertyOfNonStructNotSupported],
      ],
    },
    {
      kind: "an entry of a record",
      params: "r: Record<string, Q>",
      args: "{ a: { x: 1 } }",
      object: "r",
      name: "a",
      ends: [
        ["return @.x;", 1],
        ["@ = { x: 4 }; return r.a.x;", 4],
        ["@.x += 4; return r.a.x;", 5],
        [`${LINK} return r.a.x;`, 7],
      ],
    },
    {
      kind: "an entry of a record named as a member of a map or a list is",
      params: "r: Record<string, number>",
      args: "{ size: 7, length: 8, get: 9 }",
      object: "r",
      name: "size",
      ends: [
        ["return @ * 100 + r.length * 10 + r.get;", 789],
        ["@ = 4; return r.size;", 4],
        ["@ += 4; return r.size;", 11],
      ],
    },
  ];

  const SPELLINGS: readonly [string, (object: string, name: string) => string][] = [
    ["a dot", (o, n) => `${o}.${n}`],
    ["a literal key", (o, n) => `${o}["${n}"]`],
    ["a literal key in ( )", (o, n) => `${o}[("${n}")]`],
    ["a const key", (o) => `${o}[key]`],
  ];

  for (const { kind, params = "", args = "", object, name, ends } of cases) {
    test(kind, () => {
      for (const [statement, end] of ends) {
        for (const [spelling, member] of SPELLINGS) {
          const body = `const key = "${name}"; ${statement.replaceAll("@", member(object, name))}`;
          const outcome = runUserSource(
            entry(`${DECLARED}\nfunction go(${params}): number { ${body} }`, "number", `return go(${args});`)
          );
          const where = `${spelling}: ${body}: ${JSON.stringify(outcome)}`;
          if (end in LoweringDiagCode) {
            assert.equal(outcome.kind, "diagnostics", where);
            expectDiagnostic((outcome as { diagnostics: CompileDiagnostic[] }).diagnostics, end);
          } else {
            assert.equal(outcome.kind, "value", where);
            assertGives(outcome, end);
          }
        }
      }
    });
  }

  runCases([
    {
      title: "behind a type parameter and an indexed access: size, a getter, a setter and a store through the getter",
      above: `${DECLARED}
function size<T extends Map<string, number>>(v: T): number { return v["size"]; }
function held<T extends Held>(m: T["m"], v: T["k"]): number { v["g"] = { x: 3 }; v["g"].x += 1; return m["size"] * 10 + v["g"].x; }`,
      body: "const k = new K(); return size(sized()) * 1000 + held<Held>(sized(), k) * 10 + k.q.x;",
      expected: 1144,
    },
    {
      title: "a method behind an indexed access type is a function value",
      above: `${DECLARED}\nfunction f<T extends Held>(v: T["k"]): number { const m = v["m"]; return m(); }`,
      body: "return f<Held>(new K());",
      expected: 5,
    },
    {
      title: "a key that is a call is run once, for a field, a getter, a setter, a length and an entry",
      above: `${DECLARED}
interface Runs { n: number }
function name<X extends string>(runs: Runs, x: X): X { runs.n += 1; return x; }`,
      body: `const runs: Runs = { n: 0 }; const k = new K(); const p = pair(); const r: Record<string, number> = { a: 1 };
k[name<"g">(runs, "g")] = { x: 3 }; p[name<"x">(runs, "x")] = 4; p[name<"x">(runs, "x")] += 1; r[name<"a">(runs, "a")] += 1;
const sum = k[name<"g">(runs, "g")].x + p[name<"x">(runs, "x")] + r[name<"a">(runs, "a")] + "abc"[name<"length">(runs, "length")];
return sum * 100 + runs.n;`,
      expected: 1308,
    },
    {
      title: "a key that names no declared member is an index or an entry",
      above: "",
      body: 'const m: Record<string, number> = { a: 1 }; const k = "b"; m[k] = 5; m["c"] = 6; const xs = [7, 8]; return m[k] * 100 + m["c"] * 10 + xs["1"];',
      expected: 568,
    },
  ]);

  for (const [title, params, body, code] of [
    ["a method of a string", 'v: T["s"]', 'const m = v["trim"]; m(); return 1;', D.BuiltinMemberReadNotSupported],
    ["a method of a map", 'v: T["m"]', 'const m = v["has"]; return 1;', D.BuiltinMemberReadNotSupported],
    ["the length of a list, stored", 'v: T["l"]', 'v[("length")] = 1; return 1;', D.ListLengthAssignment],
  ] as const) {
    test(`${title} written with a key behind an indexed access type is refused`, () => {
      const above = `${DECLARED}\nfunction f<T extends Held>(${params}): number { ${body} }`;
      const compiled = compileUserSource(entry(above, "number", "return 1;")).results.get("entry.ts");
      assert.ok(compiled);
      expectDiagnostic(compiled.diagnostics, code);
    });
  }
});

/**
 * Destructuring a name reads that member of the source, so it gives what
 * `source.name` gives or is refused as that read is.
 */
describe("a destructured name is the member read of its source", () => {
  const DECLARED = `import { System } from "wendoo";
interface Q { x: number }
class K { n = 1; q: Q = { x: 2 }; get g(): number { return this.n + 2; } get h(): Q { return this.q; } set w(v: number) { this.n = v; } m(): number { return 5; } }
interface Held { k: K; r: Record<string, number> }
const Sys = System({ name: "destructured", state: { c: 1 }, m(): number { return 5; }, own(): number { const { m } = this; return m(); } });`;
  runCases([
    {
      title:
        "a getter: declared, renamed, nested, a parameter of a function and of a callback, with a rest and with a default",
      above: `${DECLARED}
function f({ g }: K): number { return g; }`,
      body: "const k = new K(); const { g, n } = k; const { g: z, ...rest } = k; const { h: { x } } = k; const { g: d = 9 } = k; const sum = [k, k].map(({ g: e }) => e * 2)[1]; return [g, n, z, rest.n, x, d, f(k), sum].join();",
      expected: "3,1,3,1,2,3,3,6",
    },
    {
      title: "an entry of a record, one named as a member of a map is, and an absent one with a default",
      above: DECLARED,
      body: "const r: Record<string, number> = { a: 4, size: 7 }; const { a, size, b = 9 } = r; return a * 100 + size * 10 + b;",
      expected: 479,
    },
    {
      title: "behind an indexed access type",
      above: `${DECLARED}
function f<T extends Held>(k: T["k"], r: T["r"]): number { const { g } = k; const { a } = r; return g * 10 + a; }`,
      body: "const r: Record<string, number> = { a: 4 }; return f<Held>(new K(), r);",
      expected: 34,
    },
    {
      title: "a method of a class",
      above: DECLARED,
      body: "const { m } = new K(); return m();",
      expected: 5,
    },
    {
      title: "a method of a System, of the System's name and of this",
      above: DECLARED,
      body: "const { m } = Sys; return m() * 10 + Sys.own();",
      expected: 55,
    },
    {
      title: "a field that holds a function",
      above: "interface H { f: () => number }",
      body: "const h: H = { f: () => 6 }; const { f } = h; return f();",
      expected: 6,
    },
  ]);

  /** Each entry binds `z` to member `name` of `source`; a key whose name is known at compile time is that name. */
  const KEYS: readonly [string, (name: string, source: string) => string][] = [
    ["a written name", (n, o) => `const { ${n}: z } = ${o};`],
    ["a quoted name", (n, o) => `const { "${n}": z } = ${o};`],
    ["a literal key", (n, o) => `const { ["${n}"]: z } = ${o};`],
    ["a literal key in ( )", (n, o) => `const { [("${n}")]: z } = ${o};`],
    ["a const key", (n, o) => `const key = "${n}"; const { [key]: z } = ${o};`],
  ];
  for (const [title, key] of KEYS) {
    runCases([
      {
        title: `${title}: a getter, a field, an entry of a record and one named size`,
        above: DECLARED,
        body: `const k = new K(); const r: Record<string, number> = { a: 4, size: 7 }; const out: number[] = []; { ${key("g", "k")} out.push(z); } { ${key("n", "k")} out.push(z); } { ${key("a", "r")} out.push(z); } { ${key("size", "r")} out.push(z); } return out.join();`,
        expected: "3,1,4,7",
      },
      {
        title: `${title}: a method of a class is a function value`,
        above: DECLARED,
        body: `${key("m", "new K()")} return z();`,
        expected: 5,
      },
      {
        title: `${title}: a method of a System is a function value`,
        above: DECLARED,
        body: `${key("m", "Sys")} return z();`,
        expected: 5,
      },
    ]);
  }
  runCases([
    {
      title: "a keyed name in a parameter, nested, with a default, and beside a rest that leaves it out",
      above: `${DECLARED}
interface Three { a: number; b: number; c: number }
function f({ ["g"]: z }: K): number { return z; }
function left(t: Three): string { const { "a": x, ...r } = t; const { ["b"]: y, ...q } = t; return [x, r.b, r.c, y, q.a, q.c].join(); }`,
      body: 'const k = new K(); const { ["h"]: { ["x"]: x } } = k; const r: Record<string, number> = { a: 4 }; const { ["b"]: d = 9 } = r; const { ["g"]: z, ...rest } = k; return [f(k), x, d, z, rest.n, left({ a: 1, b: 2, c: 3 })].join();',
      expected: "3,2,9,3,1,1,2,3,2,1,3",
    },
    {
      title: "a key that is a call is run once, in the order of the pattern, beside a rest too",
      above: `${DECLARED}
interface Log { n: number }
function note<X extends string>(log: Log, digit: number, x: X): X { log.n = log.n * 10 + digit; return x; }`,
      body: 'const log: Log = { n: 0 }; const k = new K(); const { [note<"g">(log, 1, "g")]: a, [note<"n">(log, 2, "n")]: b } = k; const { [note<"g">(log, 3, "g")]: c, ...rest } = k; return [a, b, c, rest.n, log.n].join();',
      expected: "3,1,3,1,123",
    },
  ]);

  const NO_ONE_NAME = `${DECLARED}
type Digits = { 0: number; b: number };
type Rec = Record<string, number>;
interface P { x: number; y: number }
const Keyed = System({ name: "keys of no one name", state: { c: 1 }, tick(): number { return this.c + 6; }, m(): number { return 5; } });
function text(t: string): string { return t; }
function rec(): Rec { return { a: 4, b: 5 }; }
function digits(): Digits { return { "0": 7, b: 8 }; }
function several(): "a" | "b" { return "a"; }
function axis(): "x" | "y" { return "y"; }
function own(): "tick" | "c" { return "tick"; }
function method(): "m" | "c" { return "m"; }`;
  /** What a key that has no name known at compile time reads: title, statements before, source, key, value. */
  const KEYED_READS: readonly [string, string, string, string, number][] = [
    ["an entry of a record under a key of several names", "const o = rec();", "o", "several()", 4],
    ["an entry of a record under a string", "const o = rec();", "o", 'text("b")', 5],
    ["an entry of a record stored under a number", "const o: Rec = {}; o[0] = 6;", "o", "0", 6],
    ["a field of a struct under a key of several names", "const o: P = { x: 1, y: 2 };", "o", "axis()", 2],
    ["a field of a struct under a number", "const o = digits();", "o", "0", 7],
  ];
  runCases(
    KEYED_READS.flatMap(([title, pre, source, key, expected]) => [
      {
        title: `${title}, destructured`,
        above: NO_ONE_NAME,
        body: `${pre} const { [${key}]: z } = ${source}; return z;`,
        expected,
      },
      {
        title: `${title}, read as an element`,
        above: NO_ONE_NAME,
        body: `${pre} return ${source}[${key}];`,
        expected,
      },
    ])
  );
  runCases([
    {
      title: "a numeric literal key, of a struct and of a record",
      above: NO_ONE_NAME,
      body: "const { 0: a } = digits(); const r: Rec = {}; r[0] = 6; const { 0: b } = r; return a * 10 + b;",
      expected: 76,
    },
    {
      title: "a key of no one name with a default, nested, and in a parameter",
      above: `${NO_ONE_NAME}
function f({ [text("b")]: z }: Rec): number { return z; }`,
      body: 'const { [several()]: a = 9, [text("q")]: d = 9 } = rec(); const rr: Record<string, P> = { p: { x: 1, y: 2 } }; const { [text("p")]: { [axis()]: y } } = rr; return [a, d, y, f(rec())].join();',
      expected: "4,9,2,5",
    },
    {
      title: "a key of no one name beside a rest is run once, in the order of the pattern, and left out of the rest",
      above: `${NO_ONE_NAME}
interface Log { n: number }
function note(log: Log, digit: number, x: "x" | "y"): "x" | "y" { log.n = log.n * 10 + digit; return x; }`,
      body: 'const log: Log = { n: 0 }; const p: P = { x: 1, y: 2 }; const { [note(log, 1, "x")]: a, [note(log, 2, "y")]: b } = p; const { [note(log, 3, "y")]: c, ...rest } = p; const left = rest as P; return [a, b, c, left.x, left.y === undefined, log.n].join();',
      expected: "1,2,2,1,true,123",
    },
    {
      title: "a number as the key beside a rest leaves the field out of the rest",
      above: NO_ONE_NAME,
      body: "const { 0: a, ...r } = digits(); const { [0]: b, ...q } = digits(); return [a, r.b, (r as Digits)[0] === undefined, b, q.b, (q as Digits)[0] === undefined].join();",
      expected: "7,8,true,7,8,true",
    },
  ]);
  /** A System's method is a field of the value, so a read under a key finds it as it finds a state field. */
  const BESIDE = `${NO_ONE_NAME}
class Beside { m(): number { return 1; } }
const Inner = System({ name: "inner", state: { c: 2 }, look(): number { return (this[own()] as () => number)(); }, tick(): number { return this.c + 6; } });`;
  runCases(
    (
      [
        ["called behind a cast", "return (Keyed[own()] as () => number)();", 7],
        ["called with ?.()", "return (Keyed[own()] as () => number)?.() ?? -1;", 7],
        [
          "of a variable that holds the System",
          "const s = Keyed; const z = s[method()] as () => number; return z();",
          5,
        ],
        [
          "holding the name of a state field",
          'const key = "c" as "tick" | "c"; const z = Keyed[key]; return z as number;',
          1,
        ],
        ["from this", "return Inner.look();", 8],
        [
          "in a program with a class that has a method of the name",
          "const z = Keyed[method()] as () => number; return z() * 10 + new Beside().m();",
          51,
        ],
        ["read as an element and called bare", "const z = Keyed[method()]; return (z as () => number)();", 5],
      ] as const
    ).map(([form, body, expected]) => ({
      title: `a key that may name a System method, ${form}`,
      above: BESIDE,
      body,
      expected,
    }))
  );
  test("a store through what a key that may name a System method gives is refused", () => {
    const body = "((Keyed[own()] as (() => number) | { q: number }) as { q: number }).q = 1; return 1;";
    const compiled = compileUserSource(entry(BESIDE, "number", body)).results.get("entry.ts");
    assert.ok(compiled);
    expectDiagnostic(compiled.diagnostics, LoweringDiagCode.ElementAccessOnNonListType);
  });

  /** The interfaces are the static type, which does not say that the value holds the method: a host value stands behind one too. */
  for (const [form, use] of [
    ["read", "const z = o[key]; return 1;"],
    ["called", "return o[key](3);"],
    ["called with ?.()", "return o[key]?.(3) ?? -1;"],
  ]) {
    test(`a key that may name a method, on a union of two interfaces that holds a System, ${form}, is refused`, () => {
      const above = `import { System } from "wendoo";
const Held = System({ name: "held", state: { a: 4 }, own(n: number): number { return n + this.a; }, two(n: number): number { return n; } });
interface One { a: number; own(n: number): number; two(n: number): number }
interface Two { a: number; own(n: number): number; two(n: number): number; q?: number }`;
      const body = `const xs: (One | Two)[] = [Held]; const o = xs[0]; const key = "own" as "own" | "two"; ${use}`;
      const compiled = compileUserSource(entry(above, "number", body)).results.get("entry.ts");
      assert.ok(compiled);
      expectDiagnostic(compiled.diagnostics, LoweringDiagCode.ElementAccessOnNonListType);
    });
  }

  test("a setter with no getter is refused", () => {
    const body = "const { w } = new K(); return 1;";
    const compiled = compileUserSource(entry(DECLARED, "number", body)).results.get("entry.ts");
    assert.ok(compiled);
    expectDiagnostic(compiled.diagnostics, LoweringDiagCode.PropertyNotOnStruct);
  });
});

/**
 * A key that has no name known at compile time names a field of the value on
 * every object whose static type admits struct values alone: a struct type, a
 * union or an intersection of them, an object type written in place, and a
 * type parameter over one. The two values of the union keep the fields the key
 * names in different slots.
 */
describe("a key of no one name on a value of struct types", () => {
  const TYPES = `interface A { x: number; y: number; w: number; v: Vec }
interface B { v: Vec; w: number; y: number; z: number }
interface Vec { p: number; q: number }
class K { n = 1; o = 2; get g(): number { return 3; } set g(v: number) { this.n = v; } m(): number { return 5; } step(k: "n" | "o"): number { this[k] = 7; this[k] += 1; return this[k]; } }
interface Log { n: number }
function a(): A { return { x: 1, y: 2, w: 3, v: { p: 4, q: 5 } }; }
function b(): B { return { v: { p: 6, q: 7 }, w: 8, y: 9, z: 10 }; }
function either(first: boolean): A | B { return first ? a() : b(); }
function both(): A & { tag?: number } { return a(); }
function inPlace(): { x: number; w: number; v: Vec } { return a(); }
function yw(): "y" | "w" { return "w"; }
function xw(): "x" | "w" { return "w"; }
function pq(): "p" | "q" { return "q"; }
function note<X extends string>(log: Log, digit: number, x: X): X { log.n = log.n * 10 + digit; return x; }`;
  /** Each source: how it is written, and the `w` and `v.q` its value holds. */
  const SOURCES: readonly [string, string, string, number, number][] = [
    ["a union of struct types, the first value", "either(true)", "yw()", 3, 5],
    ["a union of struct types, the second value", "either(false)", "yw()", 8, 7],
    ["an intersection", "both()", "yw()", 3, 5],
    ["an object type written in place", "inPlace()", "xw()", 3, 5],
    ["one struct type", "a()", "yw()", 3, 5],
  ];
  runCases(
    SOURCES.flatMap(([title, source, key, w, q]) => [
      {
        title: `${title}: read, and destructured`,
        above: TYPES,
        body: `const o = ${source}; const { [${key}]: z } = o; return [o[${key}], z].join();`,
        expected: `${w},${w}`,
      },
      {
        title: `${title}: a store and a compound store, each giving the stored value`,
        above: TYPES,
        body: `const o = ${source}; const one = (o[${key}] = 20); const two = (o[${key}] += 1); return [one, two, o.w].join();`,
        expected: "20,21,21",
      },
      {
        title: `${title}: a link of the chain of a store, and a store at the end of one`,
        above: TYPES,
        body: `const o = ${source}; const was = o.v[pq()]; o.v[pq()] = 30; o.v[pq()] += 1; return [was, o.v.q].join();`,
        expected: `${q},31`,
      },
    ])
  );
  runCases([
    {
      title: "a link of a store's chain on a union, an intersection and an object type written in place",
      above: `interface V { n: number }
interface C { a: V; b: V; c: number }
interface D { d: number; b: V; a: V }
function c(): C { return { a: { n: 1 }, b: { n: 2 }, c: 3 }; }
function d(): D { return { d: 4, b: { n: 5 }, a: { n: 6 } }; }
function cd(first: boolean): C | D { return first ? c() : d(); }
function inPlace(o: { a: V; b: V }, k: "a" | "b"): number { o[k].n = 7; o[k].n += 1; return o.b.n; }
function meet(o: C & { e?: number }, k: "a" | "b"): number { o[k].n = 7; o[k].n += 2; return o.b.n; }
function union(o: C | D, k: "a" | "b"): number { o[k].n = 7; o[k].n += 3; return o.b.n; }`,
      body: 'return [union(cd(true), "b"), union(cd(false), "b"), meet(c(), "b"), inPlace(d(), "b")].join();',
      expected: "10,10,9,8",
    },
    {
      title: "the object, the key and the right side are evaluated once each, in source order",
      above: TYPES,
      body: 'const log: Log = { n: 0 }; const o = either(false); const at = (d: number): A | B => { log.n = log.n * 10 + d; return o; }; at(1)[note<"y" | "w">(log, 2, "w")] = note<string>(log, 3, "abc").length; at(4)[note<"y" | "w">(log, 5, "w")] += note<string>(log, 6, "ab").length; return [o.w, log.n].join();',
      expected: "5,123456",
    },
    {
      title: "behind a type parameter over a union, with a key that is one too",
      above: `${TYPES}
function f<T extends A | B, X extends "y" | "w">(o: T, k: X): number { const { [k]: z } = o; const n: number = o[k]; const m: number = z; return n + m; }`,
      body: 'return f<B, "w">(b(), "w");',
      expected: 16,
    },
    {
      title: "on this in a class",
      above: TYPES,
      body: 'const k = new K(); return [k.step("o"), k.n, k.o].join();',
      expected: "8,1,8",
    },
    {
      title: "a union of classes, and an intersection holding a class with a method",
      above: `${TYPES}
class L { o = 4; n = 5; }
function kl(first: boolean): K | L { return first ? new K() : new L(); }
function kt(): K & { tag?: number } { return new K(); }
function no(): "n" | "o" { return "o"; }`,
      body: "const l = kl(false); l[no()] = 6; const t = kt(); t[no()] += 6; const { [no()]: z } = kl(true); return [l[no()], t.o, z].join();",
      expected: "6,8,2",
    },
    {
      title: "on a record of named keys, and on a partial and a picked type",
      above: `${TYPES}
interface N { p: number; q: number; r: number }
function put(o: Partial<N>, k: "p" | "q"): void { o[k] = 4; }
function add(o: Pick<N, "p" | "q">, k: "p" | "q"): void { o[k] += 3; }`,
      body: 'const r: Record<"p" | "q", number> = { p: 1, q: 2 }; r[pq()] = 5; r[pq()] += 1; const s: Partial<N> = { p: 1, q: 2 }; put(s, pq()); const t: Pick<N, "p" | "q"> = { p: 1, q: 2 }; add(t, pq()); return [r.q, s.q, t.q].join();',
      expected: "6,4,5",
    },
    {
      title: "a key that may also name an accessor or a method, destructured, and read of one class",
      above: `${TYPES}
class L { o = 4; n = 5; get g(): number { return 6; } m(): number { return 7; } }
function kl(first: boolean): K | L { return first ? new K() : new L(); }
function kt(): K & { tag?: number } { return new K(); }
function gn(): "g" | "n" { return "n"; }
function mo(): "m" | "o" { return "o"; }`,
      body: "const { [gn()]: p, [mo()]: q } = kl(false); const { [gn()]: r, [mo()]: s } = kt(); const k = new K(); return [p, q, r, s, k[gn()], k[mo()]].join();",
      expected: "5,4,1,2,1,2",
    },
    {
      title: "a struct destructured from a union of a struct and a record, with a default and beside a rest",
      above: `${TYPES}
function mixed(first: boolean): A | Record<string, number> { const r: Record<string, number> = { w: 1 }; return first ? a() : r; }`,
      body: "const { [yw()]: z = 9 } = mixed(true); const { [yw()]: y, ...rest } = mixed(true); return [z, y, (rest as A).x].join();",
      expected: "3,3,1",
    },
    {
      title: "destructured under a key that is a string or a number, beside a rest too",
      above: `${TYPES}
interface Mix { a: number; 0: number }
function mix(): Mix { return { a: 1, "0": 2 }; }
function either0(): "a" | 0 { return "a"; }
`,
      body: "const { [either0()]: z } = mix(); const { [either0()]: y, ...rest } = mix(); return [z, y, (rest as Mix)[0]].join();",
      expected: "1,1,2",
    },
    {
      title: "destructured from an any",
      above: TYPES,
      body: "const o: any = b(); const { [yw()]: z } = o; return z;",
      expected: 8,
    },
  ]);
  /** `g` is an accessor of `M` and a field of `L`, `h` a getter of `M` and a field of `L`, and `m` a method of both. */
  const CLASSES = `class M { n = 1; o = 2; v: Vec = { p: 1, q: 2 }; get g(): number { return 3; } set g(v: number) { this.n = v; } get h(): Vec { return this.v; } m(): number { return 5; } }
class L { n = 5; o = 4; g = 6; v: Vec = { p: 1, q: 2 }; h: Vec = { p: 3, q: 4 }; m(): number { return 7; } }
function kl(first: boolean): M | L { return first ? new M() : new L(); }
function kt(): M & { tag?: number } { return new M(); }
function gn(): "g" | "n" { return "n"; }
function mv(): "m" | "o" { return "o"; }
function mm(): "m" | "o" { return "m"; }
function hv(): "h" | "v" { return "v"; }
function gg(): "g" | "n" { return "g"; }`;
  runCases([
    {
      title: "a store and a compound store under a key that may name an accessor",
      above: `${TYPES}\n${CLASSES}`,
      body: 'const k = new M(); k[note<"g" | "n">({ n: 0 }, 1, "n")] = 4; const was = k.n; k[note<"g" | "n">({ n: 0 }, 1, "n")] += 4; const next = k.n; k[gg()] = 6; k[gg()] += 2; return [was, next, k.n].join();',
      expected: "4,8,5",
    },
    ...(
      [
        ["a union of classes, holding the one with the accessor", "kl(true)", "1,3,3,8,9,9,8", "9,7", "2,5,5"],
        ["a union of classes, holding the one with the field", "kl(false)", "5,6,6,8,8,8,8", "9,9", "4,7,7"],
        ["an intersection holding a class with a method", "kt()", "1,3,3,8,9,9,8", "9,7", "2,5,5"],
      ] as const
    ).flatMap(([title, object, named, linked, method]) => [
      {
        title: `${title}: a read and a store under a key that may name an accessor, and under the name of one`,
        above: `${TYPES}\n${CLASSES}`,
        body: `const o = ${object}; const reads = [o[gn()], o[gg()], o["g"]]; o[gn()] = 8; const one = o.n; o["g"] = 9; const two = o.n; o[gg()] = o.g + 6; const three = o.n; o[mv() as "o" | "g"] = 8; return [...reads, one, two, three, o.o].join();`,
        expected: named,
      },
      {
        title: `${title}: a store through a link that may be a getter, and through one written as the name of a getter`,
        above: `${TYPES}\n${CLASSES}`,
        body: `const o = ${object}; o[hv()].p = 9; const was = o.v.p; o["h"].p = 7; return [was, o.v.p].join();`,
        expected: linked,
      },
      {
        title: `${title}: a read under a key that may name a method, holding a field's name and a method's, and under the name of one`,
        above: `${TYPES}\n${CLASSES}`,
        body: `const o = ${object}; const f = o[mm()] as () => number; const g = o["m"]; return [o[mv()], f(), g()].join();`,
        expected: method,
      },
    ]),
  ]);
  for (const [title, body, code] of [
    [
      "a read of a union of a struct and a record",
      "return mixed(true)[yw()];",
      LoweringDiagCode.ElementAccessOnNonListType,
    ],
    [
      "a store into such a union",
      "mixed(true)[yw()] = 1; return 1;",
      LoweringDiagCode.ElementAccessAssignOnNonListType,
    ],
    ...(
      [
        ["a union of classes", "kl(true)"],
        ["an intersection holding a class with a method", "kt()"],
      ] as const
    ).flatMap(([title, object]): [string, string, LoweringDiagCode][] => [
      [
        `a store through ${title} under the name of a method`,
        `((${object}["m"] as (() => number) | Vec) as Vec).p = 1; return 1;`,
        LoweringDiagCode.ElementAccessOnNonListType,
      ],
      [
        `a store through ${title} under a key that may name a method`,
        `((${object}[mm()] as (() => number) | number | Vec) as Vec).p = 1; return 1;`,
        LoweringDiagCode.ElementAccessOnNonListType,
      ],
      [
        `a store into ${title} under the name of a method`,
        `${object}["m"] = 1 as never; return 1;`,
        LoweringDiagCode.ElementAccessAssignOnNonListType,
      ],
    ]),
    [
      "a read under a literal key of a union of a struct and a record",
      'return mixed(false)["w"];',
      LoweringDiagCode.ElementAccessOnNonListType,
    ],
    [
      "a store under a literal key of a union of a struct and a record",
      'mixed(false)["w"] = 1; return 1;',
      LoweringDiagCode.ElementAccessAssignOnNonListType,
    ],
    [
      "a store through a link under a literal key of a union of a struct and a record of structs",
      'const u = (first: boolean): A | Record<string, Vec> => { const r: Record<string, Vec> = {}; return first ? a() : r; }; (u(true) as { v: Vec } | Record<string, Vec>)["v"].p = 1; return 1;',
      LoweringDiagCode.ElementAccessOnNonListType,
    ],
    [
      "a read under the name of a getter of a union of a class and a record",
      'const kr = (first: boolean): M | Record<string, number> => { const r: Record<string, number> = {}; return first ? new M() : r; }; const z = kr(true)["g"]; return 1;',
      LoweringDiagCode.ElementAccessOnNonListType,
    ],
    [
      "a read of an enum object",
      'const k = note<"One" | "Two">({ n: 0 }, 1, "One"); const e = E[k]; return 1;',
      LoweringDiagCode.ElementAccessOnNonListType,
    ],
  ] as const) {
    test(`${title} is refused`, () => {
      const above = `${TYPES}
enum E { One, Two }
${CLASSES}
function mixed(first: boolean): A | Record<string, number> { const r: Record<string, number> = { w: 1 }; return first ? a() : r; }`;
      const compiled = compileUserSource(entry(above, "number", body)).results.get("entry.ts");
      assert.ok(compiled);
      expectDiagnostic(compiled.diagnostics, code);
    });
  }
});

/** The rest of a record is a new record of every entry but the ones the pattern names. */
describe("an object rest of a record", () => {
  const RECORDS = `type Rec = Record<string, number>;
function rec(): Rec { return { a: 1, b: 2, c: 3 }; }
function text(t: string): string { return t; }
function show(r: Rec): string { const out: string[] = []; for (const k in r) { out.push([k, r[k]].join("")); } return out.join(""); }`;
  runCases([
    {
      title: "leaves out an entry named as written, quoted, by a literal key and by a key known when the program runs",
      above: RECORDS,
      body: 'const { a, ...p } = rec(); const { "a": b, ...q } = rec(); const { ["b"]: c, ...r } = rec(); const { [text("c")]: d, ...s } = rec(); return [a, show(p), b, show(q), c, show(r), d, show(s)].join();',
      expected: "1,b2c3,1,b2c3,2,a1c3,3,a1b2",
    },
    {
      title: "leaves out every entry the pattern names, the names being of different spellings",
      above: RECORDS,
      body: 'const { a, [text("b")]: b, ...z } = rec(); const { a: d, "b": e, ["c"]: f, ...none } = rec(); return [a, b, show(z), d, e, f, show(none)].join();',
      expected: "1,2,c3,1,2,3,",
    },
    {
      title: "leaves out an entry stored under a number",
      above: RECORDS,
      body: "const r: Rec = { b: 2 }; r[0] = 6; const { 0: a, ...p } = r; const { [0]: b, ...q } = r; return [a, show(p), b, show(q)].join();",
      expected: "6,b2,6,b2",
    },
    {
      title: "holds every entry when nothing is named, or when the named one is absent",
      above: RECORDS,
      body: "const { ...z } = rec(); const { q = 9, ...y } = rec(); const { ...none } = {} as Rec; return [show(z), q, show(y), show(none)].join();",
      expected: "a1b2c3,9,a1b2c3,",
    },
    {
      title: "is another record: the source keeps its entries, and a store into one leaves the other",
      above: RECORDS,
      body: "const r = rec(); const { a, ...z } = r; z.b = 7; r.c = 8; return [show(r), show(z)].join();",
      expected: "a1b2c8,b7c3",
    },
    {
      title: "nested, in a parameter, and of a type parameter over a record",
      above: `${RECORDS}
interface Held { r: Rec; n: number }
function f({ a, ...z }: Rec): string { return show(z); }
function g<T extends Rec>(t: T): number { const { a, ...z } = t; let sum = 0; for (const k in z as Rec) { sum += (z as Rec)[k]; } return sum; }`,
      body: "const h: Held = { r: rec(), n: 4 }; const { r: { a, ...z }, ...rest } = h; return [a, show(z), rest.n, f(rec()), g(rec())].join();",
      expected: "1,b2c3,4,b2c3,5",
    },
    {
      title: "holds the entries themselves, not copies of them",
      above: "interface P { x: number }",
      body: "const r: Record<string, P> = { a: { x: 1 }, b: { x: 2 } }; const { a, ...z } = r; z.b.x = 5; return r.b.x;",
      expected: 5,
    },
    {
      title: "of a union of record types",
      above: `${RECORDS}
function either(flag: boolean): Rec | Record<string, string> { const s: Record<string, string> = { a: "s", b: "t" }; return flag ? rec() : s; }`,
      body: "const { a, ...z } = either(true); const { b, ...y } = either(false); return [show(z as Rec), (y as Record<string, string>).a].join();",
      expected: "b2c3,s",
    },
  ]);
});

/** A value of a union keeps its own struct type in the rest, with the named fields holding nothing. */
describe("an object rest of a union of struct types", () => {
  runCases([
    {
      title: "holds the other fields of the value",
      above: `interface A { y: number; x: number }
interface B { z: number; y: number }
function either(flag: boolean): A | B { const a: A = { y: 2, x: 1 }; const b: B = { z: 4, y: 3 }; return flag ? a : b; }`,
      body: "const { y, ...r } = either(true); const { y: v, ...s } = either(false); return [y, (r as A).x, (r as A).y === undefined, v, (s as B).z].join();",
      expected: "2,1,true,3,4",
    },
  ]);
});

/** `Promise` is declared by the ambient declaration, and no struct value stands for one. */
describe("a member of an ambient object type that is no struct is refused", () => {
  for (const [title, params, body, code] of [
    ["a read", "p: Promise<number>", "const t = p.then; return 1;", LoweringDiagCode.BuiltinMemberReadNotSupported],
    [
      "a keyed read",
      "p: Promise<number>",
      'const t = p["then"]; return 1;',
      LoweringDiagCode.BuiltinMemberReadNotSupported,
    ],
    [
      "destructuring",
      "p: Promise<number>",
      "const { then } = p; return 1;",
      LoweringDiagCode.BuiltinMemberReadNotSupported,
    ],
    ["a store", "p: Promise<number>", "p.catch = p.catch; return 1;", LoweringDiagCode.PropertyOfNonStructNotSupported],
    ["a call", "p: Promise<number>", "p.then(() => 1); return 1;", LoweringDiagCode.UnsupportedAsyncResultMethod],
  ] as const) {
    test(title, () => {
      const compiled = compileUserSource(
        entry(`function f(${params}): number { ${body} }`, "number", "return 1;")
      ).results.get("entry.ts");
      assert.ok(compiled);
      expectDiagnostic(compiled.diagnostics, code);
    });
  }
});

/**
 * A generic type is read by its constraint, whatever its form: a type
 * parameter `T`, an indexed access `T["s"]`, or `O[X]` over a key parameter.
 */
describe("a value whose static type is generic is read by the constraint", () => {
  const HELD = `interface Q { x: number }
class K { n = 1; q: Q = { x: 1 }; get g(): Q { return this.q; } set g(v: Q) { this.q = v; } }
interface S { s: string; l: number[]; m: Map<string, number>; q: Q; k: K }`;
  const over = (type: string, body: string) => `${HELD}\nfunction f<T extends S>(v: ${type}): number { ${body} }`;
  runCases([
    {
      title: "length of a string",
      above: over('T["s"]', "return v.length;"),
      body: 'return f<S>("abc");',
      expected: 3,
    },
    { title: "length of a list", above: over('T["l"]', "return v.length;"), body: "return f<S>([1, 2]);", expected: 2 },
    {
      title: "size of a map",
      above: over('T["m"]', "return v.size;"),
      body: 'const m = new Map<string, number>(); m.set("a", 1); return f<S>(m);',
      expected: 1,
    },
    {
      title: "length behind a key parameter",
      above: `${HELD}\ninterface Z { s: string }\nfunction f<X extends "s">(o: Z, k: X): number { return o[k].length; }`,
      body: 'return f({ s: "abc" }, "s");',
      expected: 3,
    },
    {
      title: "length behind an optional chain",
      above: over('T["s"] | undefined', "return v?.length ?? -1;"),
      body: 'return f<S>("abc") * 10 + f<S>(undefined);',
      expected: 29,
    },
    {
      title: "length and size of a type parameter constrained to a built-in",
      above:
        "function s<T extends string>(v: T): number { return v.length; }\nfunction l<T extends number[]>(v: T): number { return v.length; }\nfunction m<T extends Map<string, number>>(v: T): number { return v.size; }",
      body: 'return s("abc") * 100 + l([1, 2]) * 10 + m(new Map<string, number>());',
      expected: 320,
    },
    {
      title: "a field: read, store, compound store, literal key and destructuring",
      above: over('T["q"]', 'v.x = 4; v.x += 1; const { x } = v; return v.x * 100 + v["x"] * 10 + x;'),
      body: "return f<S>({ x: 1 });",
      expected: 555,
    },
    {
      title: "a getter and a setter of a class, and a store through the getter",
      above: over('T["k"]', "v.g = { x: 3 }; v.g.x += 1; return v.g.x;"),
      body: "const k = new K(); return f<S>(k) * 10 + k.q.x;",
      expected: 44,
    },
    {
      title: "an element of a list: read, store and compound store",
      above: over('T["l"]', "v[0] = 4; v[0] += 1; return v[0];"),
      body: "return f<S>([1, 2]);",
      expected: 5,
    },
    {
      title: "a list spread into another",
      above: over('T["l"]', "const a = [0, ...v]; return a.length;"),
      body: "return f<S>([1, 2]);",
      expected: 3,
    },
  ]);

  for (const [title, type, body, code] of [
    [
      "a string destructured",
      'T["s"]',
      "const { length } = v; return length;",
      LoweringDiagCode.BuiltinMemberReadNotSupported,
    ],
    ["the length of a list stored", 'T["l"]', "v.length = 1; return 1;", LoweringDiagCode.ListLengthAssignment],
    ["a list method called", 'T["l"]', "return v.push(3);", LoweringDiagCode.BuiltinMethodCallNotSupported],
  ] as const) {
    test(`${title} is refused`, () => {
      const compiled = compileUserSource(entry(over(type, body), "number", "return 1;")).results.get("entry.ts");
      assert.ok(compiled);
      expectDiagnostic(compiled.diagnostics, code);
    });
  }
});

describe("a stored struct is the same struct, not a copy", () => {
  runCases([
    {
      title: "a second variable",
      above: "class P { x = 1; }",
      body: "const a = new P(); const b = a; b.x = 5; return a.x;",
      expected: 5,
    },
    {
      title: "an argument",
      above: "class P { x = 1; }\nfunction f(p: P): void { p.x = 5; }",
      body: "const a = new P(); f(a); return a.x;",
      expected: 5,
    },
    {
      title: "a field of an interface",
      above: "interface In { v: number }\ninterface Out { i: In }",
      body: "const i: In = { v: 1 }; const o: Out = { i: { v: 0 } }; o.i = i; i.v = 5; return o.i.v;",
      expected: 5,
    },
    {
      title: "a field of an anonymous object type",
      above: "interface In { v: number }\nfunction set(o: { i: In }, i: In): void { o.i = i; }",
      body: "const i: In = { v: 1 }; const o = { i: { v: 0 } as In }; set(o, i); i.v = 5; return o.i.v;",
      expected: 5,
    },
    {
      title: "a field of a narrower type",
      above:
        "interface In { v: number }\ninterface Out { p: number; i: In }\ninterface N { i: In }\nfunction set(o: N, i: In): void { o.i = i; }",
      body: "const i: In = { v: 1 }; const o: Out = { p: 7, i: { v: 0 } }; set(o, i); i.v = 5; return o.p * 10 + o.i.v;",
      expected: 75,
    },
    {
      title: "a field of this",
      above: "interface In { v: number }\nclass K { i: In = { v: 0 }; set(i: In): void { this.i = i; } }",
      body: "const i: In = { v: 1 }; const k = new K(); k.set(i); i.v = 5; return k.i.v;",
      expected: 5,
    },
  ]);
});

describe("a struct value used through another struct type: where the types are declared", () => {
  test("below the use", () => {
    const source = `import { Sensor, type Context } from "wendoo";
export default Sensor({
  name: "probe",
  onExecute(ctx: Context): number { return read(mk()); },
});
function read(n: Narrow): number { return n.y; }
function mk(): Wide { return { x: 1, y: 2 }; }
interface Narrow { y: number }
interface Wide { x: number; y: number }
`;
    assertGives(runUserSource(source), 2);
  });

  test("the narrower type and its reader in an imported module", () => {
    const outcome = runUserSources({
      "lib.ts":
        "export interface Narrow { y: number }\nexport function read(n: Narrow): number { return n.y; }\nexport function set(n: Narrow): void { n.y = 9; }\n",
      "entry.ts": `import { read, set } from "./lib";\n${entry("interface Wide { x: number; y: number }", "string", `const w: Wide = { x: 1, y: 2 }; const a = read(w); set(w); return \`\${a},\${w.x},\${w.y}\`;`)}`,
    });
    assertGives(outcome, "2,1,9");
  });

  test("the wider type and its maker in an imported module", () => {
    const outcome = runUserSources({
      "lib.ts":
        "export class Wide { x = 1; y = 2; }\nexport interface Rec { x: number; y: number }\nexport function mk(): Rec { return { x: 3, y: 4 }; }\n",
      "entry.ts": `import { Wide, mk } from "./lib";\n${entry("interface Narrow { y: number }\nfunction read(n: Narrow): number { return n.y; }", "number", "return read(new Wide()) * 10 + read(mk());")}`,
    });
    assertGives(outcome, 24);
  });
});

describe("the opcode of a field access", () => {
  function opsOf(above: string, body: string): Op[] {
    const compiled = compileUserSource(entry(above, "number", body)).results.get("entry.ts");
    assert.deepEqual(compiled?.diagnostics, []);
    const ops: Op[] = [];
    compiled?.program?.functions.forEach((fn) => {
      fn.code.forEach((instr) => {
        ops.push(instr.op);
      });
    });
    return ops;
  }

  test("a read and a store through a struct type are by name", () => {
    const ops = opsOf("interface N { y: number }\nfunction f(n: N): number { n.y = 3; return n.y; }", "return 1;");
    assert.equal(ops.filter((op) => op === Op.GET_FIELD).length, 1);
    assert.equal(ops.filter((op) => op === Op.SET_FIELD).length, 1);
    assert.equal(ops.filter((op) => op === Op.STRUCT_SET_FIELD).length, 0);
  });

  test("a store into the struct a literal builds is by id", () => {
    const ops = opsOf("interface N { x: number; y: number }\nfunction f(): N { return { x: 1, y: 2 }; }", "return 1;");
    assert.equal(ops.filter((op) => op === Op.STRUCT_SET_FIELD).length, 2);
    assert.equal(ops.filter((op) => op === Op.SET_FIELD).length, 0);
  });
});

/**
 * The host types of this block: `HostVec` is a plain struct, and `HostFrame` a
 * plain struct whose one field `inner` is a `HostVec`; `HostMover` has field
 * hooks over a host object, its `pos` and `frame` read as fresh snapshots and
 * stored through the setter, its `facing` read-only, and its `twin` a
 * `HostTwin`, a struct type with field hooks whose fields are that `pos`, a
 * read-only `facing` and an `aim`; `HostPin` is a plain struct registered
 * `nominal`, which TypeScript, reading the ambient declaration, takes for an
 * ordinary interface; `HostGap` and `HostShuffled` are plain structs whose
 * field ids are not the positions of their fields.
 */
describe("a host struct used through a user type, and a user struct through a host type", () => {
  const num = mkTypeId(NativeType.Number, "number");
  const vecId = mkTypeId(NativeType.Struct, "HostVec");
  const frameId = mkTypeId(NativeType.Struct, "HostFrame");
  const moverId = mkTypeId(NativeType.Struct, "HostMover");
  const twinId = mkTypeId(NativeType.Struct, "HostTwin");
  const owner = { id: 0, x: 0, y: 0 };
  const frame = { x: 0, y: 0, writes: 0 };
  let posWrites = 0;
  let writeOrder: string[] = [];
  let services: BrainServices;
  let ambient: string;

  before(() => {
    services = __test__createBrainServices();
    const types = services.runtime.types;
    const vecFields = () =>
      List.from([
        { name: "x", typeId: num, fieldIndex: 0 },
        { name: "y", typeId: num, fieldIndex: 1 },
      ]);
    types.addStructType("HostVec", { atomId: 1024, fields: vecFields() });
    types.addStructType("HostPin", { atomId: 1025, nominal: true, fields: vecFields() });
    types.addStructType("HostFrame", {
      atomId: 1027,
      fields: List.from([{ name: "inner", typeId: vecId, fieldIndex: 0 }]),
    });
    types.addStructType("HostGap", {
      atomId: 1028,
      fields: List.from([
        { name: "a", typeId: num, fieldIndex: 0 },
        { name: "b", typeId: num, fieldIndex: 2 },
      ]),
    });
    types.addStructType("HostShuffled", {
      atomId: 1029,
      fields: List.from([
        { name: "a", typeId: num, fieldIndex: 0 },
        { name: "b", typeId: num, fieldIndex: 2 },
        { name: "c", typeId: num, fieldIndex: 1 },
      ]),
    });
    const hooks: Pick<StructTypeDef, "fieldGetter" | "fieldSetter"> = {
      fieldGetter: (_source, fieldId) => {
        if (fieldId === 0) return mkNumberValue(owner.id);
        const vec = (x: number, y: number): Value =>
          mkClosedStructValue(vecId, List.from<Value>([mkNumberValue(x), mkNumberValue(y)]));
        if (fieldId === 4) return mkNativeStructValue(twinId, owner);
        if (fieldId === 3) return mkClosedStructValue(frameId, List.from<Value>([vec(frame.x, frame.y)]));
        return fieldId === 1 ? vec(owner.x, owner.y) : vec(1, 0);
      },
      fieldSetter: (_source, fieldId, value) => {
        if (fieldId === 0) {
          owner.id = (value as NumberValue).v;
          return true;
        }
        if (!isStructValue(value)) return false;
        if (fieldId === 3) {
          const inner = value.v!.get(0) as StructValue;
          frame.x = (inner.v!.get(0) as NumberValue).v;
          frame.y = (inner.v!.get(1) as NumberValue).v;
          frame.writes++;
          return true;
        }
        if (fieldId === 4) {
          writeOrder.push("twin");
          return true;
        }
        if (fieldId !== 1) return false;
        owner.x = (value.v!.get(0) as NumberValue).v;
        owner.y = (value.v!.get(1) as NumberValue).v;
        posWrites++;
        writeOrder.push("pos");
        return true;
      },
    };
    types.addStructType("HostTwin", {
      atomId: 1030,
      fields: List.from([
        { name: "pos", typeId: vecId, fieldIndex: 1 },
        { name: "facing", typeId: vecId, readOnly: true, fieldIndex: 2 },
        { name: "aim", typeId: vecId, fieldIndex: 5 },
      ]),
      ...hooks,
    });
    types.addStructType("HostMover", {
      atomId: 1026,
      fields: List.from([
        { name: "id", typeId: num, fieldIndex: 0 },
        { name: "pos", typeId: vecId, fieldIndex: 1 },
        { name: "facing", typeId: vecId, readOnly: true, fieldIndex: 2 },
        { name: "frame", typeId: frameId, fieldIndex: 3 },
        { name: "twin", typeId: twinId, fieldIndex: 4 },
      ]),
      ...hooks,
    });
    ambient = buildAmbientDeclarations(types);
  });

  beforeEach(() => {
    owner.id = 7;
    owner.x = 1;
    owner.y = 2;
    posWrites = 0;
    writeOrder = [];
    Object.assign(frame, { x: 3, y: 4, writes: 0 });
  });

  function compile(above: string, body: string) {
    return compileUserTile(
      `import { Sensor, param, type Context, type HostGap, type HostMover, type HostPin, type HostShuffled, type HostTwin, type HostVec } from "wendoo";
${above}
export default Sensor({
  name: "host",
  args: [param("m", { type: "HostMover" })],
  onExecute(ctx: Context, args: { m: HostMover | undefined }): number { ${body} },
});
`,
      { projectNamespace: TEST_PROJECT_NAMESPACE, ambientFiles: [{ path: "ambient.d.ts", content: ambient }], services }
    );
  }

  function runFiber(above: string, body: string): VmRunResult {
    const { program, diagnostics } = compile(above, body);
    assert.deepEqual(diagnostics, []);
    assert.ok(program);
    const platform = __test__createPlatformServices({
      runtime: { functions: services.runtime.functions, types: services.runtime.types },
    });
    const vm = new runtime.VM(program, platform.runtime, { handles: new HandleTable(10) });
    const fiber = vm.spawnFiber(1, program.entryFuncId, List.from<Value>([mkNativeStructValue(moverId, owner)]), {
      services: platform,
      getVariableBySlot: () => NIL_VALUE,
      setVariableBySlot: () => {},
      getSystemVarBySlot: () => NIL_VALUE,
      setSystemVarBySlot: () => {},
      time: 0,
      dt: 0,
      currentTick: 0,
    });
    fiber.instrBudget = 2000;
    return vm.runFiber(fiber, {
      onHandleCompleted: () => {},
      enqueueRunnable: () => {},
      getFiber: () => undefined,
    });
  }

  function run(above: string, body: string): number | undefined {
    const result = runFiber(above, body);
    assert.equal(result.status, VmStatus.DONE, JSON.stringify(result));
    return result.status === VmStatus.DONE ? (result.result as NumberValue | undefined)?.v : undefined;
  }

  test("a hooked field is read through the getter under a user interface", () => {
    const above =
      "interface Y { y: number }\ninterface HasPos { pos: Y }\nfunction read(h: HasPos): number { return h.pos.y; }";
    assert.equal(run(above, "return read(args.m!);"), 2);
  });

  test("a hooked field is stored through the setter under a user interface", () => {
    const above = "interface HasPos { pos: HostVec }\nfunction set(h: HasPos, v: HostVec): void { h.pos = v; }";
    assert.equal(run(above, "set(args.m!, { x: 5, y: 6 }); return args.m!.pos.y;"), 6);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 5, y: 6, posWrites: 1 });
  });

  /**
   * `pos` hands out a copy. The value the link was read from has the field hooks,
   * whatever type it is held under, so the copy is stored back through the setter.
   */
  for (const [title, declared, type] of [
    ["a user interface over the host type", "interface HasPos { pos: HostVec }", "HasPos"],
    ["user interfaces at both links", "interface Y { y: number }\ninterface HasPos { pos: Y }", "HasPos"],
    ["an anonymous object type at both links", "", "{ pos: { y: number } }"],
  ]) {
    test(`a nested store under ${title} reaches the host through the setter and yields the stored value`, () => {
      const above = `${declared}\nfunction set(h: ${type}): number { return (h.pos.y = 9); }\nfunction add(h: ${type}): number { return (h.pos.y += 4); }`;
      assert.equal(run(above, "return set(args.m!);"), 9);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
      assert.equal(run(above, "return add(args.m!);"), 13);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 13, posWrites: 2 });
    });
  }

  /** The user type does not show that `facing` is read-only, so the store compiles, and the host's setter rejects the copy. */
  test("a nested store under a user type through a field the host declares read-only faults", () => {
    const above = "function set(h: { facing: { x: number } }): void { h.facing.x = 3; }";
    const result = runFiber(above, "set(args.m!); return args.m!.facing.x;");
    assert.equal(result.status, VmStatus.FAULT, JSON.stringify(result));
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 2, posWrites: 0 });
  });

  /** `C` has an accessor `pos` and an accessor `id`, the names of two hooked fields, over a struct of its own. */
  describe("beside a class with accessors of the names of hooked fields", () => {
    const CLASS = `class C {
  sets = 0;
  p: HostVec = { x: 1, y: 2 };
  get pos(): HostVec { return this.p; }
  set pos(v: HostVec) { this.sets += 1; this.p = v; }
  get id(): number { return this.sets + 40; }
}
interface HasPos { pos: HostVec }`;

    test("a hooked field is read, stored and written back as it is without the class", () => {
      assert.equal(run(CLASS, "args.m!.pos.y = 9; args.m!.pos.x += 5; return args.m!.id;"), 7);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 6, y: 9, posWrites: 2 });
      assert.equal(run(CLASS, 'let k: "id" = "id"; args.m![k] += 1; const { [k]: z } = args.m!; return z;'), 8);
      assert.equal(run(CLASS, 'const k0: string = "pos"; args.m![k0 as "pos"].y = 3; return args.m!.pos.y;'), 3);
      assert.deepEqual({ ...owner, posWrites }, { id: 8, x: 6, y: 3, posWrites: 3 });
    });

    test("a link read from an instance of the class under the host type is not written back", () => {
      for (const link of ["o.pos", 'o["pos"]', 'o[k0 as "pos"]']) {
        const body = `const k0: string = "pos"; const c = new C(); const o = (c as C | HostMover) as HostMover; ${link}.x = 5; return c.p.x * 10 + c.sets;`;
        assert.equal(run(CLASS, body), 50, link);
      }
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 2, posWrites: 0 });
    });

    test("one function reads and stores through a host struct and through an instance of the class", () => {
      const above = `${CLASS} function move(h: HasPos): number { h.pos = { x: 8, y: 9 }; return h.pos.x; }`;
      assert.equal(run(above, "const c = new C(); return move(args.m!) * 100 + move(c) + c.sets;"), 809);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 8, y: 9, posWrites: 1 });
    });
  });

  test("a hooked link is written back when a plain link follows it", () => {
    assert.equal(run("", "args.m!.frame.inner.y = 9; return (args.m!.frame.inner.x += 5);"), 8);
    assert.deepEqual(frame, { x: 8, y: 9, writes: 2 });
  });

  test("a hooked link written with a literal key is written back once and yields the stored value", () => {
    assert.equal(run("", 'return (args.m!["pos"].y = 9);'), 9);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
    assert.equal(run("", 'return (args.m!["pos"].y += 4);'), 13);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 13, posWrites: 2 });
    assert.equal(run("", 'args.m!["frame"]["inner"].y = 6; return 0;'), 0);
    assert.deepEqual(frame, { x: 3, y: 6, writes: 1 });
  });

  describe("a hooked link written with a computed key", () => {
    test("is written back once under the name the key gave, and yields the stored value", () => {
      assert.equal(run("", 'const k = "pos"; return (args.m![k].y = 9);'), 9);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
      assert.equal(run("", 'const k = "pos"; return (args.m![k].y += 4);'), 13);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 13, posWrites: 2 });
    });

    test("is written back when the key is chosen while the program runs", () => {
      const above = 'function set(m: HostMover, k: "pos" | "facing"): void { m[k].x = 5; }';
      assert.equal(run(above, 'set(args.m!, "pos"); return 0;'), 0);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 5, y: 2, posWrites: 1 });
    });

    /** The host's setter rejects a store to a read-only field, and a rejected store is a fault. */
    test("faults at the write-back when the key names a read-only field", () => {
      const above = 'function set(m: HostMover, k: "pos" | "facing"): void { m[k].x = 5; }';
      const result = runFiber(above, 'set(args.m!, "facing"); return 0;');
      assert.equal(result.status, VmStatus.FAULT);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 2, posWrites: 0 });
    });

    test("is written back beside another hooked link, innermost first, whichever of the two is computed", () => {
      for (const [chain, y] of [
        ["args.m![t].pos", 11],
        ["args.m!.twin[p]", 12],
        ["args.m![t][p]", 13],
      ] as const) {
        writeOrder = [];
        assert.equal(run("", `const t = "twin"; const p = "pos"; return (${chain}.y = ${y});`), y);
        assert.deepEqual({ y: owner.y, writeOrder }, { y, writeOrder: ["pos", "twin"] }, chain);
      }
    });

    test("is written back when a plain link follows it, and when the plain link after it is the computed one", () => {
      assert.equal(run("", 'const k = "frame"; args.m![k].inner.y = 9; return 0;'), 0);
      assert.deepEqual(frame, { x: 3, y: 9, writes: 1 });
      assert.equal(run("", 'const k = "inner"; args.m!.frame[k].y = 10; return 0;'), 0);
      assert.deepEqual(frame, { x: 3, y: 10, writes: 2 });
    });

    test("is written back under the name the key holds, not the one of its type", () => {
      const above = 'function set(m: HostMover, k: "aim"): void { m.twin[k].x = 5; }';
      assert.equal(run(above, 'set(args.m!, "pos" as "aim"); return 0;'), 0);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 5, y: 2, posWrites: 1 });
    });

    test("is refused under a key typed as the one name of a read-only field, as a store to that field is", () => {
      for (const [above, statement] of [
        ["", "args.m![k].x = 5;"],
        ["", "args.m![k].x += 5;"],
        ["", "args.m!.twin[k].x = 5;"],
        [
          'function set(h: HostMover & { facing: HostVec }, k: "facing", v: HostVec): void { h[k] = v; }',
          "set(args.m!, k, args.m!.pos);",
        ],
      ] as const) {
        const { diagnostics } = compile(above, `let k: "facing" = "facing"; ${statement} return 0;`);
        expectDiagnostic(diagnostics, LoweringDiagCode.ReadOnlyFieldAssignment);
      }
    });

    test("evaluates the receiver, each key and the right side once, in source order", () => {
      const above = `interface Log { n: number }
function note<T>(log: Log, digit: number, value: T): T { log.n = log.n * 10 + digit; return value; }`;
      const twin = 'note<"twin">(log, 2, "twin")';
      const pos = 'note<"pos">(log, 3, "pos")';
      for (const operator of ["=", "+="]) {
        const body = `const log: Log = { n: 0 }; note<HostMover>(log, 1, args.m!)[${twin}][${pos}].y ${operator} note<number>(log, 4, 5); return log.n;`;
        assert.equal(run(above, body), 1234, operator);
      }
      assert.deepEqual({ y: owner.y, writeOrder }, { y: 10, writeOrder: ["pos", "twin", "pos", "twin"] });
    });
  });

  /**
   * The key's type names a field that can be stored, so the store compiles; the
   * key holds `facing`, and the host's setter rejects the store.
   */
  for (const [title, name, store] of [
    ["plain", "pos", "args.m![k] = args.m!.pos;"],
    ["compound", "id", "args.m![k] += 1;"],
  ]) {
    test(`a ${title} store to a field faults when its key holds the name of a read-only one`, () => {
      const result = runFiber("", `let k: "${name}" = "facing" as string as "${name}"; ${store} return 0;`);
      assert.equal(result.status, VmStatus.FAULT, JSON.stringify(result));
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 2, posWrites: 0 });
    });
  }

  /** Only a store is refused for a read-only field, and a pattern reads. */
  test("a pattern whose key is typed as a read-only field reads the field the key holds", () => {
    const above = 'function pick(): "facing" { return "pos" as "facing"; }';
    assert.equal(run(above, "const { [pick()]: z } = args.m!; return z.y;"), 2);
  });

  test("a key typed as one field whose value is an enum member with its text names that field in a store, a pattern and a link", () => {
    const above = 'enum Name { Id = "id", Pos = "pos" }';
    const id = 'let k: "id" = Name.Id as string as "id";';
    assert.equal(run(above, `${id} args.m![k] = 9; return args.m!.id;`), 9);
    assert.equal(run(above, `${id} args.m![k] += 1; return args.m!.id;`), 10);
    assert.equal(run(above, `${id} const { [k]: z } = args.m!; return z;`), 10);
    const link = 'let k: "pos" = Name.Pos as string as "pos"; args.m![k].x = 5; return args.m!.pos.x;';
    assert.equal(run(above, link), 5);
    assert.deepEqual({ ...owner, posWrites }, { id: 10, x: 5, y: 2, posWrites: 1 });
  });

  test("a computed key naming a field of a plain struct stores into the struct the field holds", () => {
    const above = "interface In { y: number }\ninterface Out { a: In; b: In }";
    const body =
      'const o: Out = { a: { y: 1 }, b: { y: 2 } }; const old = o.b; const k = "b"; const swap = (): number => { o.b = { y: 7 }; return 9; }; o[k].y = swap(); return o.a.y * 100 + old.y * 10 + o.b.y;';
    assert.equal(run(above, body), 197);
  });

  test("an intersection holding a hooked host struct writes back, and refuses a read-only link", () => {
    assert.equal(
      run("function set(h: HostMover & { tag?: number }): number { return (h.pos.y = 9); }", "return set(args.m!);"),
      9
    );
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
    const readOnly = "function set(h: HostMover & { tag?: number }): void { h.facing.x = 3; }";
    expectDiagnostic(compile(readOnly, "return 1;").diagnostics, LoweringDiagCode.ReadOnlyFieldAssignment);
  });

  /** TypeScript lets the intersection's writable `facing` through; every value of the type is still the host's. */
  test("a direct store to a field a host member of an intersection declares read-only is refused", () => {
    for (const above of [
      "function set(h: HostMover & { facing: HostVec }, v: HostVec): void { h.facing = v; }",
      "function set<T extends HostMover & { facing: HostVec }>(h: T, v: HostVec): void { h.facing = v; }",
    ]) {
      const { diagnostics } = compile(above, "set(args.m!, args.m!.pos); return 1;");
      expectDiagnostic(diagnostics, LoweringDiagCode.ReadOnlyFieldAssignment);
    }
  });

  test("a hooked link behind an indexed access type is written back, and a read-only one refused", () => {
    const held = "interface H { m: HostMover }";
    const body = 'const h: H = { m: args.m! }; set(h, args.m!, "m"); return 1;';
    for (const [store, y] of [
      ["v.pos.y = 9", 9],
      ["v.pos.y += 4", 6],
      ['v["pos"].y = 9', 9],
      ["h[k].pos.y = 9", 9],
    ] as const) {
      Object.assign(owner, { x: 1, y: 2 });
      posWrites = 0;
      const above = `${held}\nfunction set<T extends H, X extends "m">(h: H, v: T["m"], k: X): void { ${store}; }`;
      assert.equal(run(above, body), 1);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y, posWrites: 1 }, store);
    }
    const readOnly = `${held}\nfunction set<T extends H>(v: T["m"]): void { v.facing.x = 9; }`;
    expectDiagnostic(compile(readOnly, "return 1;").diagnostics, LoweringDiagCode.ReadOnlyFieldAssignment);
  });

  test("a link written with a key on a union or an intersection is the link written with a dot", () => {
    for (const key of ['"pos"', "k"]) {
      const above = (type: string) => `function set(h: ${type}): number { const k = "pos"; return (h[${key}].y = 9); }`;
      Object.assign(owner, { x: 1, y: 2 });
      posWrites = 0;
      assert.equal(run(above("HostMover & { tag?: number }"), "return set(args.m!);"), 9);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
      Object.assign(owner, { x: 1, y: 2 });
      assert.equal(run(above("HostMover | { pos: HostVec; own: number }"), "return set(args.m!);"), 9);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 2 });
    }
  });

  test("a link whose key is one of several names is written back on an intersection holding a hooked type and on a union of hooked types", () => {
    for (const type of ["HostMover & { tag?: number }", "HostMover | HostTwin"]) {
      Object.assign(owner, { x: 1, y: 2 });
      posWrites = 0;
      const above = `function set(h: ${type}, k: "pos" | "facing"): number { return (h[k].y = 9); }`;
      assert.equal(run(above, 'return set(args.m!, "pos");'), 9);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
    }
  });

  test("a link whose key is one of several names is written back to a host value under a union that also holds a plain type", () => {
    const above = `interface Two { pos: HostVec; facing: HostVec }
function set(h: HostMover | Two, k: "pos" | "facing"): number { return (h[k].y = 9); }`;
    assert.equal(run(above, 'return set(args.m!, "pos");'), 9);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
    const plain =
      'const t: Two = { pos: { x: 1, y: 2 }, facing: { x: 3, y: 4 } }; set(t, "facing"); return t.facing.y;';
    assert.equal(run(above, plain), 9);
  });

  test("a hooked field is stored through the setter under a key of several names", () => {
    const above = 'function set(h: HostTwin, v: HostVec, k: "pos" | "aim"): void { h[k] = v; }';
    assert.equal(run(above, 'set(args.m!.twin, { x: 5, y: 6 }, "pos"); return args.m!.pos.y;'), 6);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 5, y: 6, posWrites: 1 });
  });

  test("a nested store under an intersection of two user types reaches the host through the setter", () => {
    const above =
      "interface HasPos { pos: HostVec }\ninterface HasId { id: number }\nfunction set(h: HasPos & HasId): number { return (h.pos.y = 9); }";
    assert.equal(run(above, "return set(args.m!);"), 9);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
  });

  test("a store through a read-only hooked link, or to a read-only field, written with a key is refused", () => {
    for (const body of [
      'args.m!["facing"].x = 3; return 1;',
      'const k = "facing"; args.m![k].x = 3; return 1;',
      'const h: HostMover & { facing: HostVec } = args.m!; h["facing"] = args.m!.pos; return 1;',
    ]) {
      expectDiagnostic(compile("", body).diagnostics, LoweringDiagCode.ReadOnlyFieldAssignment);
    }
  });

  test("an argument of the action written with a key is the argument", () => {
    assert.equal(run("", 'args["m"]!.pos.y = 9; const k = "m"; return args[k]!.pos.y * 10 + args["m"]!["id"];'), 97);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
    const { diagnostics } = compile("", 'args["m"] = args.m!; return 1;');
    expectDiagnostic(diagnostics, LoweringDiagCode.UnsupportedPropertyAccess);
  });

  test("a hooked field written with a key is stored through the setter", () => {
    const body =
      'const k = "pos"; const v: HostVec = { x: 5, y: 6 }; args.m![k] = v; args.m!["id"] += 3; return args.m!["id"];';
    assert.equal(run("", body), 10);
    assert.deepEqual({ ...owner, posWrites }, { id: 10, x: 5, y: 6, posWrites: 1 });
  });

  /**
   * A value of a union that also holds a plain struct type can be the host's, and
   * the value decides: its link is stored back through the setter. Such a type
   * refuses no link as read-only, so the store through `facing` compiles and the
   * host's setter rejects it.
   */
  test("a nested store through a union of a hooked host struct and a user struct reaches the host through the setter", () => {
    const own = "interface Own { pos: HostVec; facing: HostVec; tag: number }";
    for (const signature of [
      "set(h: HostMover | Own)",
      "set(h: ({ tag?: number } & HostMover) | Own)",
      "set<T extends HostMover | Own>(h: T)",
    ]) {
      const above = (store: string) => `${own}\nfunction ${signature}: number { return (${store}); }`;
      Object.assign(owner, { x: 1, y: 2 });
      posWrites = 0;
      assert.equal(run(above("h.pos.y = 9"), "return set(args.m!);"), 9, signature);
      assert.equal(run(above("h.pos.y += 4"), "return set(args.m!);"), 13, signature);
      assert.equal(runFiber(above("h.facing.x = 3"), "return set(args.m!);").status, VmStatus.FAULT, signature);
      assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 13, posWrites: 2 }, signature);
    }
  });

  test("the struct the right side puts in a link of such a union's plain member stays there", () => {
    for (const [operator, old] of [
      ["=", 9],
      ["+=", 11],
    ] as const) {
      const above = `interface Own { pos: HostVec; tag: number }
function swap(o: Own): number { o.pos = { x: 50, y: 60 }; return 9; }
function set(h: HostMover | Own, o: Own): void { h.pos.y ${operator} swap(o); }`;
      const body = `const pos: HostVec = { x: 1, y: 2 }; const o: Own = { pos, tag: 1 }; set(o, o); return o.pos.x * 10000 + o.pos.y * 100 + pos.y;`;
      assert.equal(run(above, body), 506000 + old);
    }
  });

  test("a nested store through a union of two hooked host structs is written back", () => {
    const above = (type: string) => `function set(h: ${type}): number { return (h.pos.y = 9); }`;
    assert.equal(run(above("HostMover | HostTwin"), "return set(args.m!);"), 9);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 1 });
    assert.equal(run(above("HostMover | HostTwin | undefined").replace("h.pos", "h!.pos"), "return set(args.m!);"), 9);
    assert.deepEqual({ ...owner, posWrites }, { id: 7, x: 1, y: 9, posWrites: 2 });
  });

  test("a store through a read-only hooked link is refused under the host type and under a type parameter over it", () => {
    for (const [above, body] of [
      ["", "args.m!.facing.x = 3; return 1;"],
      ["function set<T extends HostMover>(h: T): void { h.facing.x = 3; }", "return 1;"],
    ]) {
      expectDiagnostic(compile(above, body).diagnostics, LoweringDiagCode.ReadOnlyFieldAssignment);
    }
  });

  /**
   * A `?.` chain stops at an object that is nothing, so no key after it runs,
   * and `( )!` around the chain changes nothing about that. TypeScript throws
   * at the store on nothing, and here the store faults. The key counts its runs
   * in the host's `id`.
   */
  describe("a computed key behind ?. in the chain of a nested store", () => {
    const above = `interface F { y: number }
interface G { a: F }
interface O { a: F; g: G }
function plain(present: boolean): O | undefined { return present ? { a: { y: 1 }, g: { a: { y: 2 } } } : undefined; }
function host(m: HostMover, present: boolean): HostMover | undefined { return present ? m : undefined; }
function key<X>(m: HostMover, name: X): X { m.id += 1; return name; }`;

    test("does not run when the object is nothing", () => {
      for (const store of [
        '(plain(false)?.[key<"a">(args.m!, "a")])!.y = 9',
        '(plain(false)?.g[key<"a">(args.m!, "a")])!.y = 9',
        '(plain(false)?.[key<"a">(args.m!, "a")])!.y += 9',
        '(host(args.m!, false)?.[key<"pos">(args.m!, "pos")])!.y = 9',
        '(host(args.m!, false)?.frame[key<"inner">(args.m!, "inner")])!.y = 9',
      ]) {
        const result = runFiber(above, `${store}; return 1;`);
        assert.equal(result.status, VmStatus.FAULT, store);
        assert.equal(owner.id, 7, store);
      }
    });

    test("runs once when the object is present, and the store lands", () => {
      const body =
        'const o = plain(true); (o?.[key<"a">(args.m!, "a")])!.y = 9; (o?.g[key<"a">(args.m!, "a")])!.y += 5; (o?.g)!.a.y += 1; return o!.a.y * 10 + o!.g.a.y;';
      assert.equal(run(above, body), 98);
      assert.equal(owner.id, 9);
      assert.equal(run(above, '(host(args.m!, true)?.[key<"pos">(args.m!, "pos")])!.y = 9; return 1;'), 1);
      assert.deepEqual({ ...owner, posWrites }, { id: 10, x: 1, y: 9, posWrites: 1 });
    });
  });

  test("a user struct stands for a host struct type, nominal or not", () => {
    const above = (type: string) =>
      `interface Flipped { y: number; x: number }\nfunction mk(): Flipped { return { y: 2, x: 1 }; }\nfunction read(v: ${type}): number { return v.y; }`;
    assert.equal(run(above("HostVec"), "return read(mk());"), 2);
    assert.equal(run(above("HostPin"), "const ps: HostPin[] = []; ps.push(mk()); return read(ps[0]);"), 2);
    assert.equal(run(above("HostPin"), "return (mk() as HostPin).y;"), 2);
  });

  /** The digits of the results are the fields `a`, `b` and, in `HostShuffled`, `c`, in that order. */
  describe("a host struct whose field ids are not the positions of its fields", () => {
    test("a gap in the ids: literal, read, store, compound store, rest and spread", () => {
      const above = "function mk(): HostGap { return { a: 1, b: 2 }; }";
      assert.equal(run(above, "const g = mk(); return g.a * 10 + g.b;"), 12);
      assert.equal(run(above, "const g = mk(); g.b = 5; g.b += 1; return g.a * 10 + g.b;"), 16);
      assert.equal(run(above, "const { a, ...rest } = mk(); return a * 10 + rest.b;"), 12);
      assert.equal(run(above, "const h: HostGap = { ...mk(), a: 4 }; return h.a * 10 + h.b;"), 42);
    });

    test("ids in another order than the fields: literal, read and store", () => {
      const above = "function mk(): HostShuffled { return { a: 1, b: 2, c: 3 }; }";
      const digits = "return g.a * 100 + g.b * 10 + g.c;";
      assert.equal(run(above, `const g = mk(); ${digits}`), 123);
      assert.equal(run(above, `const g = mk(); g.b = 5; g.c += 1; ${digits}`), 154);
    });

    /** The digits are `a`, the field the key holds, the one the pattern binds, and `c` of the rest. */
    test("a key typed as one field and holding the name of another: store, compound store, read and rest", () => {
      const above = 'function pick(): "a" { return "b" as "a"; }';
      const body =
        "const g: HostShuffled = { a: 1, b: 2, c: 3 }; g[pick()] = 4; g[pick()] += 1; const { [pick()]: z, ...r } = g; return g.a * 1000 + g[pick()] * 100 + z * 10 + r.c;";
      assert.equal(run(above, body), 1553);
    });

    test("a value of another struct type is accepted where the host struct is expected", () => {
      const above =
        "interface Three { c: number; b: number; a: number }\nfunction mk(): Three { return { c: 3, b: 2, a: 1 }; }\nfunction read(g: HostGap): number { return g.a * 10 + g.b; }";
      assert.equal(run(above, "return read(mk());"), 12);
    });

    test("a value of the host struct is accepted where a user type is expected", () => {
      const above =
        "interface OnlyB { b: number }\nfunction mk(): HostGap { return { a: 1, b: 2 }; }\nfunction read(v: OnlyB): number { return v.b; }";
      assert.equal(run(above, "return read(mk());"), 2);
    });
  });
});
