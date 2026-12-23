/**
 * What a constructor stores and in what order it runs: the defaults of its
 * parameters, its parameter properties (`constructor(public v: number)`), the
 * field initializers, its body. Three groups of rows, each with lists of its
 * own: a property by its modifier, what the body does with it and how it is
 * read; a property by its type and what holds the instance; and single rows, for
 * the order the parts run in and for a property beside other constructs (static
 * members, accessors, generics, modules, copies, patterns).
 */
import type { Row } from "../row.js";

const MODIFIERS: Record<string, string> = {
  public: "public",
  private: "private",
  protected: "protected",
  readonly: "readonly",
  publicReadonly: "public readonly",
  privateReadonly: "private readonly",
};

/** What the constructor's body does; `w` is a declared field that starts at 0. */
const BODIES: Record<string, string> = {
  empty: "",
  assignsOther: "this.w = 1;",
  assignsItself: "this.v = this.v;",
  assignsFromParam: "this.v = v;",
  assignsAnother: "this.v = 9;",
  assignsParam: "v = 9; this.w = v;",
  readsIt: "this.w = this.v + 1;",
  leavesEarly: "if (v > 0) { return; } this.v = 9;",
};

const USES: Record<string, string> = {
  readOutside: "return new C(7).v;",
  readInMethod: "const c = new C(7); return c.get() * 10 + c.w;",
  readInGetter: "return new C(7).twice;",
  forIn:
    'let names = ""; for (const k in new C(7)) { if (k === "v" || k === "w") { names = names + k; } } return names === "vw" ? 1 : 0;',
  onlyConstructed: "new C(7); return 1;",
  neverConstructed: "return 1;",
};

/** TypeScript refuses a read of a private or protected property from outside the class. */
const READABLE_OUTSIDE = ["public", "readonly", "publicReadonly"];

const byModifier: Row[] = Object.entries(MODIFIERS).flatMap(([modifier, written]) =>
  Object.entries(BODIES).flatMap(([body, statements]) =>
    Object.entries(USES)
      .filter(([use]) => use !== "readOutside" || READABLE_OUTSIDE.includes(modifier))
      .map(([use, read]) => ({
        title: `${modifier} ${body} ${use}`,
        items: { modifier, body, use },
        above: `class C {
  w = 0;
  constructor(${written} v: number) { ${statements} }
  get(): number { return this.v; }
  get twice(): number { return this.v * 2; }
}`,
        body: read,
      }))
  )
);

/** The type of a property `v`, the argument that gives it, if any, and an expression that reads `c.v`. */
interface PropertyType {
  parameter: string;
  argument: string;
  read: string;
}

const TYPES: Record<string, PropertyType> = {
  number: { parameter: "public v: number", argument: "7", read: "c.v" },
  text: { parameter: "public v: string", argument: '"abc"', read: "c.v.length" },
  boolean: { parameter: "public v: boolean", argument: "true", read: "(c.v ? 4 : 5)" },
  enum: { parameter: "public v: E", argument: "E.B", read: "(c.v === E.B ? 4 : 5)" },
  literals: { parameter: 'public v: "a" | "b"', argument: '"b"', read: '(c.v === "b" ? 4 : 5)' },
  struct: { parameter: "public v: P", argument: "{ x: 3 }", read: "c.v.x" },
  list: { parameter: "public v: number[]", argument: "[1, 2]", read: "(c.v.length * 10 + c.v[1])" },
  record: { parameter: "public v: Record<string, number>", argument: "{ k: 6 }", read: 'c.v["k"]' },
  otherClass: { parameter: "public v: D", argument: "new D(6)", read: "(c.v.d + c.v.next())" },
  function: { parameter: "public v: (n: number) => number", argument: "(n: number): number => n + 1", read: "c.v(3)" },
  optionalGiven: { parameter: "public v?: number", argument: "5", read: "(c.v ?? 2)" },
  optionalLeftOut: { parameter: "public v?: number", argument: "", read: "(c.v ?? 2)" },
  defaultGiven: { parameter: "public v: number = 4", argument: "5", read: "c.v" },
  defaultLeftOut: { parameter: "public v: number = 4", argument: "", read: "c.v" },
  defaultWithoutType: { parameter: "public v = 4", argument: "", read: "c.v" },
};

/** What holds the instance: `body` ends with the read of a `c`. */
const HOLDERS: Record<string, (type: PropertyType) => { above?: string; body: string }> = {
  variable: ({ argument, read }) => ({ body: `const c = new C(${argument}); return ${read};` }),
  interface: ({ parameter, argument, read }) => ({
    above: `interface HasV { ${fieldOf(parameter)} }`,
    body: `const c: HasV = new C(${argument}); return ${read};`,
  }),
  union: ({ parameter, argument, read }) => ({
    above: `class Other { constructor(${parameter}, readonly other = 1) {} }
function pick(c: C | Other): C | Other { return c; }`,
    body: `const c = pick(new C(${argument})); return ${read};`,
  }),
  field: ({ argument, read }) => ({
    above: "class Holder { constructor(readonly held: C) {} }",
    body: `const h = new Holder(new C(${argument})); const c = h.held; return ${read};`,
  }),
  list: ({ argument, read }) => ({
    body: `const cs: C[] = [new C(${argument})]; let sum = 0; for (const c of cs) { sum = sum + ${read}; } return sum;`,
  }),
  functionResult: ({ argument, read }) => ({
    above: `function make(): C { return new C(${argument}); }`,
    body: `const c = make(); return ${read};`,
  }),
  staticFactory: ({ argument, read }) => ({
    above: `class Maker { static make(): C { return new C(${argument}); } }`,
    body: `const c = Maker.make(); return ${read};`,
  }),
  pattern: ({ argument, read }) => ({
    body: `const { v } = new C(${argument}); return ${read.replaceAll("c.v", "v")};`,
  }),
  storedAgain: ({ argument, read }) => ({
    body: `const from = new C(${argument}); const c = new C(${argument}); c.v = from.v; return ${read};`,
  }),
};

/** The field of an interface that `parameter` fits: its name and type, without the modifier and the default. */
function fieldOf(parameter: string): string {
  const field = parameter.replace("public ", "").replace(" = 4", "");
  return field === "v" ? "v: number" : field;
}

const byType: Row[] = Object.entries(TYPES).flatMap(([type, property]) =>
  Object.entries(HOLDERS).map(([holder, write]) => {
    const { above, body } = write(property);
    return {
      title: `${type} ${holder}`,
      items: { type, holder },
      above: `enum E { A = "a", B = "b" }
interface P { x: number }
class D { constructor(public d: number) {} next(): number { return this.d + 1; } }
class C { constructor(${property.parameter}) {} }
${above ?? ""}`,
      body,
    };
  })
);

/** `mark(d)` writes the digit `d` at the end of `log` and gives it. */
const MARK = "let log = 0;\nfunction mark(d: number): number { log = log * 10 + d; return d; }";

const ORDER: Record<string, Omit<Row, "title" | "items">> = {
  defaultThenInitializer: {
    above: `${MARK}\nclass C { w = mark(2); constructor(v: number = mark(1)) {} }`,
    body: "new C(); return log;",
  },
  defaultNotUsed: {
    above: `${MARK}\nclass C { w = mark(2); constructor(v: number = mark(1)) {} }`,
    body: "new C(5); return log;",
  },
  defaultInitializerBody: {
    above: `${MARK}\nclass C { w = mark(2); constructor(public v: number = mark(1)) { mark(3); } }`,
    body: "new C(); return log;",
  },
  defaultsInParameterOrder: {
    above: `${MARK}\nclass C { w = mark(4); constructor(public a = mark(1), b = mark(2), readonly c = mark(3)) {} }`,
    body: "const c = new C(); return log * 100 + c.a * 10 + c.c;",
  },
  initializerReadsProperty: {
    above: "class C { w = this.v + 1; constructor(public v: number) {} }",
    body: "return new C(7).w;",
  },
  initializerReadsDefaultedProperty: {
    above: "class C { w = this.v * 4; constructor(public v: number = 4) {} }",
    body: "return new C().w;",
  },
  initializerCallsMethod: {
    above: "class C { w = this.next(); constructor(private v: number) {} next(): number { return this.v + 1; } }",
    body: "return new C(7).w;",
  },
  initializerAboveAndBelow: {
    above:
      "class C { a = this.v + 1; constructor(public v: number) { this.a = this.a * 10 + this.b; } b = this.a + this.v; }",
    body: "return new C(3).a;",
  },
  initializersAndBody: {
    above: "class C { a = 1; b = this.a + 1; constructor(n: number) { this.b = this.b + n; } }",
    body: "return new C(7).b;",
  },
  defaultReadsParameter: {
    above:
      "class C { constructor(public v: number = 4, private k: number = v + 1) {} sum(): number { return this.v * 10 + this.k; } }",
    body: "return new C().sum() * 10000 + new C(1).sum() * 100 + new C(1, 1).sum();",
  },
  defaultIsAnArrowOverAParameter: {
    above: "class C { constructor(public v: number, public get: () => number = () => v + 1) {} }",
    body: "return new C(7).get();",
  },
  defaultReadsPropertyOfThis: {
    above: "class C { constructor(public v: number, public k: number | undefined = this.v) {} }",
    body: "return new C(7).k ?? 3;",
  },
  destructuredParameter: {
    above:
      "interface P { a: number; b: number }\nclass C { w = this.v * 2; t = 0; constructor(public v: number, { a, b }: P) { this.t = a + b + this.w; } }",
    body: "return new C(5, { a: 1, b: 2 }).t;",
  },
  restParameter: {
    above:
      "class C { w = this.v; t = 0; constructor(public v: number, ...xs: number[]) { this.t = xs.length * 10 + this.w + xs[0]; } }",
    body: "return new C(3, 4, 5).t;",
  },
  besidePlainParameters: {
    above:
      "class C { t = 0; constructor(n: number, public a: number, m: number, readonly b: number) { this.t = n * 10 + m; } }",
    body: "const c = new C(1, 2, 3, 4); return c.t * 100 + c.a * 10 + c.b;",
  },
  propertiesAssignedInOtherOrder: {
    above: "class C { constructor(public a: number, public b: number) { this.b = b + 1; this.a = a + 1; } }",
    body: "const c = new C(1, 2); return c.a * 10 + c.b;",
  },
  structIsShared: {
    above: "interface P { x: number }\nclass C { constructor(public p: P) {} }",
    body: "const p: P = { x: 3 }; const c = new C(p); c.p.x = 5; return p.x * 10 + c.p.x;",
  },
  behindAccessors: {
    above:
      "class C { constructor(private n: number) {} get twice(): number { return this.n * 2; } set twice(x: number) { this.n = x / 2; } }",
    body: "const c = new C(3); const before = c.twice; c.twice = 10; return before * 100 + c.twice;",
  },
  bodyStoresThroughSetter: {
    above:
      "class C { constructor(private n: number) { this.g = n + 1; } set g(x: number) { this.n = x * 2; } get g(): number { return this.n; } }",
    body: "return new C(3).g;",
  },
  staticOfTheName: {
    above: "class C { static v = 5; constructor(public v: number) {} static m(): number { return C.v; } }",
    body: "return new C(1).v * 100 + C.v * 10 + C.m();",
  },
  staticMethodOfTheName: {
    above: "class C { static v(): number { return 5; } constructor(public v: number) {} }",
    body: "return new C(1).v * 10 + C.v();",
  },
  genericClass: {
    above: "class Box<T> { constructor(public v: T) {} get(): T { return this.v; } }",
    body: 'return new Box<number>(4).v * 10 + new Box("abc").get().length;',
  },
  recursiveClass: {
    above: "class Node { constructor(public v: number, public next?: Node) {} }",
    body: "const n = new Node(1, new Node(2)); return n.v * 10 + (n.next?.v ?? 9) + (n.next?.next?.v ?? 100);",
  },
  constructedInConstructor: {
    above:
      "class A { constructor(readonly n: number) {} }\nclass B { a = new A(this.n + 1); constructor(readonly n: number) {} }",
    body: "const b = new B(3); return b.n * 10 + b.a.n;",
  },
  importedClass: {
    above: 'import { C } from "./c";',
    body: "const c = new C(7); return c.v * 100 + c.w * 10 + c.get();",
    files: {
      "c.ts": "export class C { w = this.v + 1; constructor(public v: number) {} get(): number { return this.v; } }",
    },
  },
  oneNameInTwoModules: {
    above: 'import { C as D } from "./c";\nclass C { constructor(public v: number) {} }',
    body: "return new C(1).v * 10 + new D(2, 3).v;",
    files: { "c.ts": "export class C { constructor(private k: number, public v: number) {} }" },
  },
  readUnderAKey: {
    above: "class C { constructor(public a: number, public b: number) {} }",
    body: 'const c = new C(1, 2); const key: "a" | "b" = c.a > 0 ? "b" : "a"; return c[key] * 10 + c["a"];',
  },
  spreadCopy: {
    above: "class C { w = 2; constructor(public v: number) {} }",
    body: "const c = { ...new C(7) }; return c.v * 10 + c.w;",
  },
  literalUnderTheClass: {
    above: "class C { w = 2; constructor(public v: number) {} }",
    body: "const c: C = { v: 7, w: 3 }; return c.v * 10 + c.w;",
  },
  restOfPattern: {
    above: "class C { w = 2; constructor(public v: number, readonly k: number) {} }",
    body: "const { w, ...others } = new C(7, 8); return others.v * 100 + others.k * 10 + w;",
  },
  capturedByABodyArrow: {
    above:
      "class C { f: () => number; constructor(public v: number) { const self = this; this.f = () => v * 10 + self.v; this.v = 9; } }",
    body: "return new C(7).f();",
  },
};

const order: Row[] = Object.entries(ORDER).map(([name, row]) => ({
  title: `order ${name}`,
  items: { order: name },
  ...row,
}));

export const rows: Row[] = [...byModifier, ...byType, ...order];
