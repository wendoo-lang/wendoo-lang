/**
 * A method read as a value, and the object a call written on one passes as `this`:
 * a method kept in another object, each spelling of a call, a call that is written
 * on no object, a member reached through `this`, a call under a key, a function
 * stored under a method's name, a rest parameter, and `?.` chains.
 *
 * The item `family` names a group of uses and `use` the use. A use with `$T` in its
 * body has a row for each type the object is held by, named by the item `type`.
 * `$T2` is the type of an instance of `C2`: the class, or the interface.
 *
 * A use that needs another construct the compiler refuses is left out: a record of
 * functions, the comma operator, and a function under a string index signature.
 */
import type { Row } from "../row.js";

const TYPES = `type Fn = (n: number) => number; type FnO = (n?: number) => number;
interface I { a: number; m(n: number): number; n(n: number): number }
class C { a = 5; m(n: number): number { return n + this.a; } n(n: number): number { return n * this.a; } }
class C2 { a = 50; m(n: number): number { return n + this.a * 2; } n(n: number): number { return n - this.a; } }
interface PF { k: number; a: number; fn: Fn }
interface G { a: number; m(n: number): number }
class Tests { a = 5; m(n: number): number { return this ? n + 1 : -1; } }
class Bare { a = 5; m(n: number): number { return n + 40; } }
let calls = 0;
function count<X>(x: X): X { calls++; return x; }`;

/** The body of a row, and more module-level text of its own. */
type Use = string | readonly [body: string, above: string];

/** The rows of `uses`; `own` is the class `$T` stands for in some of them, and `held` the interface in the others. */
function family(name: string, uses: Readonly<Record<string, Use>>, above = "", own = "C", held = "I"): Row[] {
  return Object.entries(uses).flatMap(([use, written]) => {
    const [body, more] = typeof written === "string" ? [written, ""] : written;
    const row = (items: Record<string, string>, text: string): Row => ({
      title: Object.values(items).join(" "),
      items,
      above: `${TYPES}\n${above}\n${more}`,
      body: text,
    });
    if (!body.includes("$T")) return [row({ family: name, use }, body)];
    return [
      row({ family: name, use, type: "own" }, body.replaceAll("$T2", "C2").replaceAll("$T", own)),
      row({ family: name, use, type: "interface" }, body.replaceAll("$T2", held).replaceAll("$T", held)),
    ];
  });
}

const O = "const o: $T = new C();";
const P = `${O} const p: PF = { k: 9, a: 9, fn: o.m };`;

// A method kept in another object, or under another name, and called there.
const kept = family("kept", {
  otherInstance: `${O} const o2: $T2 = new C2(); o2.m = o.m; return o2.m(3);`,
  optionalField: [
    "const o: HF & I = new CH(); o.h = o.m; return o.h(3);",
    "interface HF { a: number; h?: Fn } class CH { a = 5; h?: Fn; m(n: number): number { return n + this.a; } n(n: number): number { return n; } }",
  ],
  literal: `${P} return p.fn(3);`,
  spreadCopy: `${P} const q: PF = { ...p, a: 20 }; return q.fn(3);`,
  constructorArgument: [
    `${O} return new H(o.m).fn(3);`,
    "class H { a = 1; fn: Fn; constructor(f: Fn) { this.fn = f; } }",
  ],
  ownConstructor: [
    "const c = new K3(); return c.fn(3);",
    "class K3 { a = 5; fn: Fn; constructor() { this.fn = this.m; } m(n: number): number { return n + this.a; } }",
  ],
  functionArgument: [
    `${O} return keep(o.m);`,
    "function keep(f: Fn): number { const p: PF = { k: 0, a: 70, fn: f }; return p.fn(3); }",
  ],
  ownName: [
    "const c: G = new K4(); return c.m(3);",
    "class K4 { a = 5; constructor() { this.m = this.m; } m(n: number): number { return n + this.a; } }",
  ],
  fromListToList: "const p: $T[] = [new C(), new C()]; p[0].a = 9; p[0].m = p[1].m; return p[0].m(3);",
  storedBack: "const p: $T[] = [new C()]; const old = p[0].m; p[0].m = old; return p[0].m(3);",
  storedBackFromKey: `${O} const k = "m" as "m" | "a"; const v = o[k]; const p: I[] = [o]; p[0].m = v as Fn; return p[0].m(3);`,
  storesToTheObject: [
    "const p: PF = { k: 9, a: 9, fn: new S6().m }; return p.fn(3) * 1000 + p.a;",
    "class S6 { a = 5; m(n: number): number { this.a = this.a + 1; return n + this.a; } }",
  ],
  getter: [
    "const o: IGG = new GG(); return o.g(3);",
    "interface IGG { a: number; readonly g: Fn } class GG { a = 5; get g(): Fn { return this.m; } m(n: number): number { return n + this.a; } }",
  ],
  ownGetter: [
    'const o = new GG(); return o.g(3) * 100 + (o["g"])(3);',
    "class GG { a = 5; get g(): Fn { return this.m; } m(n: number): number { return n + this.a; } }",
  ],
});

// The spellings of a call on an object.
const Q = "const q: $T | undefined = new C() as $T | undefined;";
const spelling = family("spelling", {
  method: `${O} return o.m(3);`,
  methodInParentheses: `${O} return (o.m)(3);`,
  methodOptionalCall: `${O} return o.m?.(3);`,
  methodOptionalObject: `${Q} return q?.m(3) ?? -1;`,
  methodOptionalBoth: `${Q} return q?.m?.(3) ?? -1;`,
  methodLiteralKey: `${O} return o["m"](3);`,
  methodAsserted: `${O} return o.m!(3);`,
  methodCast: `${O} return (o.m as Fn)(3);`,
  fieldInParentheses: `${P} return (p.fn)(3);`,
  fieldOptionalCall: `${P} return p.fn?.(3);`,
  fieldOptionalObject: `${P} return p?.fn(3);`,
  fieldOptionalBoth: `${P} return p?.fn?.(3);`,
  fieldLiteralKey: `${P} return p["fn"](3);`,
  fieldAsserted: `${P} return p.fn!(3);`,
  fieldCast: `${P} return (p.fn as Fn)(3);`,
  fieldOptionalInParentheses: `${P} return (p?.fn)(3);`,
  objectOnce: `${P} const v = count(p).fn(3); return calls * 100 + v;`,
  objectOnceOptionalCall: `${P} const v = count(p).fn?.(3); return calls * 100 + v;`,
  argumentsAfterMember: `${P} function sw(): number { p.fn = (n: number): number => -n; return 3; } return p.fn(sw());`,
  listElement: `${O} return [o.m][0](3);`,
  listElementOfIndex: `${O} const fs: Fn[] = [o.m, o.n]; const i = 1; return fs[i](3);`,
  listElementTestsThis: "const o: G = new Tests(); return [o.m][0](3) * 10 + [o.m, o.m][1](4);",
});

// A call that is written on no object.
const bare = family("bare", {
  variable: `${O} const f = o.m; return f(3);`,
  pattern: `${O} const { m } = o; return m(3);`,
  listCallback: `${O} return [3].map(o.m)[0];`,
  listElementInVariable: `${O} const fs: Fn[] = [o.m]; const f = fs[0]; return f(3);`,
  mapResult: `${O} const mp = new Map<string, Fn>(); mp.set("k", o.m); return mp.get("k")!(3);`,
  key: `${O} const key = "m" as "m" | "n"; const f = o[key]; return f(3);`,
  testsThis: "const o: G = new Tests(); const f = o.m; return f(3);",
  readsNoThis: "const o: G = new Bare(); const f = o.m; return f(3) + [5].map(o.m)[0];",
});

// Functions that take no receiver, kept in a field.
const noReceiver = family("noReceiver", {
  arrow: "const p: PF = { k: 9, a: 9, fn: (n: number): number => n + 1 }; return p.fn(3);",
  closure: "const z = 8; const p: PF = { k: 9, a: 9, fn: (n: number): number => n + z }; return p.fn(3);",
  staticMethod: [
    "const p: PF = { k: 9, a: 9, fn: SM.sm }; return p.fn(3);",
    "class SM { static sm(n: number): number { return n + 1; } }",
  ],
  declaration: [
    "const p: PF = { k: 9, a: 9, fn: hf }; return p.fn(3);",
    "function hf(n: number): number { return n + 1; }",
  ],
  fewerParameters: "const p: PF = { k: 9, a: 9, fn: (): number => 6 }; return p.fn(3);",
});

// Parameters with a default, and rest parameters.
const parameters = family(
  "parameters",
  {
    default: "const o: $T = new R(); const f = o.m; return f();",
    defaultInField: "const o: $T = new R(); const p: Defaulted = { fn: o.m }; return p.fn();",
    restNone: "const o: $T = new R(); const f = o.r; return f();",
    restTwo: "const o: $T = new R(); const f = o.r; return f(1, 2);",
    laterRestNone: "const o: $T = new R(); const f = o.q; return f(3);",
    laterRestTwo: "const o: $T = new R(); const f = o.q; return f(3, 4, 5);",
    restOnObject: "const o: $T = new R(); return o.r() * 100 + o.r(1, 2) * 10 + o.q(3) + o.q(3, 4);",
    restBehindCast: "const o: $T = new R(); const f = (o.q as typeof o.q | Fn) as Fn; return f(3);",
    restBehindCastInField:
      "const o: $T = new R(); const p: PF = { k: 1, a: 1, fn: (o.q as typeof o.q | Fn) as Fn }; return p.fn(3);",
  },
  `interface Defaulted { fn: FnO }
interface IR { a: number; m(n?: number): number; r(...x: number[]): number; q(n: number, ...x: number[]): number }
class R { a = 5; m(n: number = 4): number { return n + 10; } r(...x: number[]): number { return x.length; } q(n: number, ...x: number[]): number { return n * 10 + x.length; } }`,
  "R",
  "IR"
);

// A class whose method has a rest parameter, under an interface whose member has none.
const surplusRest = family(
  "surplusRest",
  {
    listCallback: "const o: NoRest = new Rest(); return [5, 6].map(o.m)[1];",
    widerFunctionType: "const o: NoRest = new Rest(); const f: (a: number, b: number) => number = o.m; return f(5, 6);",
  },
  `interface NoRest { m(n: number): number }
class Rest { m(n: number, ...rest: number[]): number { return n + rest.length; } }`
);

// A call under a key of several names, or with no name known when the program is compiled.
const M = 'const key = "m" as "m" | "n";';
const S = 'const key: string = "n";';
const LITERAL = "const o: I = { a: 1, m: (n: number): number => n + 5, n: (n: number): number => n };";
const key = family("key", {
  call: `${O} ${M} return o[key](3);`,
  callOtherName: `${O} const key = "n" as "m" | "n"; return o[key](3);`,
  optionalCall: `${O} ${M} return o[key]?.(3);`,
  callInParentheses: `${O} ${M} return (o[key])(3);`,
  callCast: `${O} ${M} return (o[key] as Fn)(3);`,
  callHeldName: `${O} const key = "n" as string as "m"; return o[key](3);`,
  callStringKey: `${O} ${S} return (o[key as "m" | "n"])(3);`,
  optionalCallStringKey: `${O} ${S} return o[key as "m" | "n"]?.(3);`,
  loop: `${O} let t = 0; for (const k of ["m", "n"] as ("m" | "n")[]) { t = t * 100 + o[k](3); } return t;`,
  keyOnce: `${O} const v = o[count("m" as "m" | "n")](3); return calls * 100 + v;`,
  methodValuesOnLiteral: `${O} const q: I = { a: 30, m: o.m, n: o.n }; ${M} return q[key](3);`,
  unionFirst: `const o = new C() as C | C2; ${M} return o[key](3);`,
  unionSecond: `const o = new C2() as C | C2; ${M} return o[key](3);`,
  literal: `${LITERAL} ${M} return o[key](3);`,
  unionFirstOptionalCall: `const o = new C() as C | C2; ${M} return o[key]?.(3);`,
  unionSecondOptionalCall: `const o = new C2() as C | C2; ${M} return o[key]?.(3);`,
  literalOptionalCall: `${LITERAL} ${M} return o[key]?.(3);`,
});

// A function stored under the name of a method of the object's class.
const ARROW = "(n: number): number => n + 1";
const storing = (constructorBody: string, goBody = ""): string =>
  `class S5 { a = 5; constructor() { ${constructorBody} } m(n: number): number { return n + this.a; } go(): void { ${goBody} } }`;
const MADE = "const c: $T = new S5();";
const GONE = "const s = new S5(); s.go(); const c: $T = s;";
const store = family(
  "store",
  {
    keyInConstructor: [`${MADE} return c.m(3);`, storing(`this["m"] = ${ARROW};`)],
    inConstructor: [`${MADE} return c.m(3);`, storing(`this.m = ${ARROW};`)],
    inMethod: [`${GONE} return c.m(3);`, storing("", `this.m = ${ARROW};`)],
    keyInMethod: [`${GONE} return c.m(3);`, storing("", `this["m"] = ${ARROW};`)],
    throughSelf: [`${MADE} return c.m(3);`, storing(`const self = this; self.m = ${ARROW};`)],
    outside: [`${MADE} c.m = ${ARROW}; return c.m(3);`, storing("")],
    keyOutside: [`${MADE} c["m"] = ${ARROW}; return c.m(3);`, storing("")],
    thenRead: [`${MADE} c.m = ${ARROW}; const f = c.m; return f(3);`, storing("")],
    itsValue: [`${MADE} const f = (c.m = ${ARROW}); return f(3) * 100 + c.m(4);`, storing("")],
    methodOfAnotherClass: [`${MADE} c.m = new C2().m; return c.m(3);`, storing("")],
    oneOfTwo: [`${MADE} const d: $T = new S5(); c.m = ${ARROW}; return c.m(3) * 100 + d.m(3);`, storing("")],
  },
  "",
  "S5",
  "G"
);

// A method (`other`, by `go`) and an accessor (`g`, by `ge`) reached through `this`, by the object the call passes.
const T = "const o: $T = new TH();";
const ITS_OWN = "k: 1, a: 1, other: (n: number): number => n + 500, g: 7";
const throughThis = family(
  "throughThis",
  {
    methodOnOwn: `${T} return o.go(3);`,
    accessorOnOwn: `${T} return o.ge(3);`,
    methodBare: `${T} const f = o.go; return f(3);`,
    accessorBare: `${T} const f = o.ge; return f(3);`,
    methodOnObjectWithout: `${T} const p: PF = { k: 1, a: 1, fn: o.go }; return p.fn(3);`,
    accessorOnObjectWithout: `${T} const p: PF = { k: 1, a: 1, fn: o.ge }; return p.fn(3);`,
    methodOnObjectWith: `${T} const p: PO = { ${ITS_OWN}, fn: o.go }; return p.fn(3);`,
    accessorOnObjectWith: `${T} const p: PO = { ${ITS_OWN}, fn: o.ge }; return p.fn(3);`,
    methodOnOtherInstance: `${T} const t = new T2(); t.go = o.go; return t.go(3);`,
    accessorOnOtherInstance: `${T} const t = new T2(); t.go = o.ge; return t.go(3);`,
  },
  `interface IT { a: number; go(n: number): number; ge(n: number): number }
class TH { a = 5; get g(): number { return 40; } other(n: number): number { return n + 1; } go(n: number): number { return this.other(n); } ge(n: number): number { return this.g + n; } }
class T2 { a = 6; get g(): number { return 80; } other(n: number): number { return n + 800; } go(n: number): number { return n; } }
interface PO { k: number; a: number; other: Fn; g: number; fn: Fn }`,
  "TH",
  "IT"
);

// A function held in a static field, called on its class.
const staticField = family(
  "staticField",
  {
    readsNoThis: 'return K["f"](3) * 10000 + (K.f)(3) * 100 + K.f?.(3);',
    key: 'return K["t"](3);',
    parentheses: "return (K.t)(3);",
    optionalCall: "return K.t?.(3);",
  },
  "class K { static f: Fn = new Bare().m; static t: Fn = new Tests().m; }"
);

// A `?.` chain through an optional call.
const chain = family(
  "chain",
  {
    field: "const o = mkH(); return o.f?.(3).g(4) ?? -1;",
    fieldObjectOnce: "const v = mkH().f?.(3).g(4) ?? -1; return calls * 100 + v;",
    fieldAbsent: "const o: H = { a: 1 }; return o.f?.(3).g(4) ?? -1;",
    fieldGivesNothing: "const o: H = { a: 1, f: none }; return o.f?.(3).g(4) ?? -1;",
    variable: "const f = lit as ((n: number) => L) | undefined; return f?.(3).g(4) ?? -1;",
    variableGivesNothing: "const f = none as ((n: number) => L) | undefined; return f?.(3).g(4) ?? -1;",
    methodValueInField: "const v = mkR().h?.().g(4) ?? -1; return calls * 100 + v;",
    method: "const o = new CM(); return o.me?.().m(3) ?? -1;",
    methodObjectOnce: "const v = mk().me?.().m(3) ?? -1; return calls * 100 + v;",
    interfaceMethodObjectOnce: "const v = mkI().me?.().m(3) ?? -1; return calls * 100 + v;",
    methodGivesNothing: "return mk().no?.().m(3);",
    propertyAfter: "const v = mk().me?.().a ?? -1; return calls * 100 + v;",
    twoOptionalCalls: "const v = mk().me?.().me?.().m(3) ?? -1; return calls * 100 + v;",
    optionalObjectAndCall: "const o = mk() as CM | undefined; const v = o?.me?.().m(3) ?? -1; return calls * 100 + v;",
    functionGivesInstance: "const f = (() => new CM()) as (() => CM) | undefined; return f?.().m(3) ?? -1;",
    optionalObjectAsserted: "const o = { a: 1, f: lit } as H; const q = o as H | undefined; return q?.f!(3).a ?? -1;",
    optionalObject: "const o: L | undefined = lit(3) as L | undefined; return o?.g(4) ?? -1;",
    optionalObjectIsNothing: "const o: L | undefined = none(3) as L | undefined; return o?.g(4) ?? -1;",
    optionalObjectDeeper: "const o = { p: lit(3) } as Deep | undefined; return o?.p.g(4) ?? -1;",
    optionalObjectKey: "const o: L | undefined = lit(3) as L | undefined; return o?.['g'](4) ?? -1;",
  },
  `interface Me { a: number; m(n: number): number; me(): Me }
class CM { a = 5; m(n: number): number { return n + this.a; } me(): Me { return this; } no(): Me { return (undefined as Me | undefined) as Me; } }
interface L { a: number; g: Fn }
interface H { a: number; f?: (n: number) => L }
interface Deep { p: L }
function mk(): CM { calls++; return new CM(); }
function mkI(): Me { calls++; return new CM(); }
function lit(n: number): L { return { a: n, g: (k: number): number => k + n }; }
function none(n: number): L { return (undefined as L | undefined) as L; }
function mkH(): H { calls++; return { a: 1, f: lit }; }
class K7 { a = 2; h(): L { return lit(this.a); } }
class R7 { a = 7; h: () => L; constructor(k: K7) { this.h = k.h; } }
interface OH { a: number; h?: () => L }
function mkR(): OH { calls++; return new R7(new K7()) as OH; }`
);

/** The rows of every family. */
export const rows: Row[] = [
  ...kept,
  ...spelling,
  ...bare,
  ...noReceiver,
  ...parameters,
  ...surplusRest,
  ...key,
  ...store,
  ...throughThis,
  ...staticField,
  ...chain,
];
