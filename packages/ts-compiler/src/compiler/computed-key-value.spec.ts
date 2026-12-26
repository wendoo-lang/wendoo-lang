/**
 * The member a computed key names, in an access `o[key]` and in a pattern
 * `{ [key]: z }`. A static type is what the checker assumes of a variable, and
 * the variable can hold another value: TypeScript narrows a variable on
 * assignment and keeps the narrowing across a call that changes it, an `as` cast
 * asserts a type, and a function can return a value its return type leaves out.
 *
 * - A string literal names its own text.
 * - A key whose type is not one string literal has the name it holds when the
 *   program runs, a `const` of a wide type included.
 * - A key whose type is one string literal is certain when it is a `const`
 *   initialized with that text, and names it. Any other such key names the field,
 *   the accessor or the entry it holds, where no name its declaration allows can
 *   give another kind of access; elsewhere it names the member of its type, though
 *   a read of a field and a read or a call of a method find the member by the name
 *   the key holds.
 *
 * The matrix cases are generated from fixed lists: keys (`UNCERTAIN_KEYS`,
 * `CERTAIN_KEYS`, `TRUTHFUL_KEYS`), objects (`OBJECTS`, `WITH_METHOD`, `RECORD`,
 * `LINKED`) and operations (`OPERATIONS`, `RECORD_REST`, `LINK_OPERATIONS`). In
 * those lists an object holds 1 under `a` and 2 under `b` (`LINKED` holds them as
 * `x` of each), and a key holds `"b"`. A case that ends in a value asserts the one
 * TypeScript's own emitted code gives, unless its `describe` says otherwise; any
 * other asserts the diagnostic that refuses it or the fault it ends in.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { expectDiagnostic } from "../testsupport/diag-coverage.js";
import { runUserSources, type UserSourceOutcome } from "../testsupport/run-user-source.js";
import { LoweringDiagCode } from "./diag-codes.js";

/** Runs a sensor whose `onExecute` body is `body`; `above` precedes it and `modules` are the files it imports. */
function run(above: string, body: string, modules: Readonly<Record<string, string>> = {}): UserSourceOutcome {
  return runUserSources({
    ...modules,
    "entry.ts": `import { Sensor, StructType, System, type Context } from "wendoo";
${above}
export default Sensor({
  name: "computed key",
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

interface Key {
  readonly title: string;
  /** Module-level declarations. */
  readonly above?: string;
  /** Statements that run just before the use. Not used with `within`, which writes its own. */
  readonly before?: string;
  /** The key as it is written at the use. */
  readonly key: string;
  /** Module-level text and body that run `statements`, when it is not `onExecute` that runs them. */
  readonly within?: (statements: string) => readonly [above: string, body: string];
  readonly modules?: Readonly<Record<string, string>>;
}

const NARROWED_LET: Key = {
  title: "a module-level let narrowed, then changed by a call",
  above: 'let mk: "a" | "b" = "a"; function flip(): void { mk = "b"; }',
  before: 'mk = "a"; flip();',
  key: "mk",
};
/** Its declaration does not say which names it can hold, as that of `NARROWED_LET` does. */
const CAST: Key = {
  title: "a cast at the key",
  before: 'let k0: string = "b";',
  key: 'k0 as "a"',
};

/** The module that declares the variable changes it, and the one that uses it narrows it. */
const IMPORTED_LET: Key = {
  title: "an imported let narrowed, then changed by a call",
  above: 'import { flip, mk, reset } from "./keys";',
  before: 'reset(); if (mk !== "a") return -1; flip();',
  key: "mk",
  modules: {
    "keys.ts":
      'export let mk: "a" | "b" = "a"; export function flip(): void { mk = "b"; } export function reset(): void { mk = "a"; }',
  },
};

/** Keys typed `"a"` that hold `"b"` and are not certain. */
const UNCERTAIN_KEYS: readonly Key[] = [
  NARROWED_LET,
  IMPORTED_LET,
  CAST,
  { title: "a cast at the key of a const typed string", before: 'const k0: string = "b";', key: 'k0 as "a"' },
  { title: "a const holding a literal cast to another name", before: 'const k = "b" as "a";', key: "k" },
  { title: "a const holding a cast", before: 'const k0: string = "b"; const k = k0 as "a";', key: "k" },
  { title: "a call", above: 'function pick(): "a" { return "b" as "a"; }', key: "pick()" },
  {
    title: "a const holding what a call gives",
    above: 'function pick(): "a" { return "b" as "a"; }',
    before: "const k = pick();",
    key: "k",
  },
  {
    title: "a const bound by destructuring",
    above: 'interface Held { k: "a" }',
    before: 'const h: Held = { k: "b" as "a" }; const { k } = h;',
    key: "k",
  },
  {
    title: "a parameter that shadows a const",
    above: 'const k = "a";',
    key: "k",
    within: (statements) => [`function go(k: "a"): number { ${statements} }`, 'return go("b" as "a");'],
  },
  {
    title: "a field of a class instance",
    key: "this.k",
    within: (statements) => [
      `class Keeper { k: "a" | "b" = "a"; flip(): void { this.k = "b"; } go(): number { this.k = "a"; this.flip(); ${statements} } }`,
      "return new Keeper().go();",
    ],
  },
];

/** String literals, and names of a `const` initialized with the text of its type. */
const CERTAIN_KEYS: readonly Key[] = [
  { title: "a literal", key: '"b"' },
  { title: "a literal in ( )", key: '("b")' },
  { title: "a const", before: 'const k = "b";', key: "k" },
  { title: "a const declared `as const`", before: 'const k = "b" as const;', key: "k" },
  { title: "a const typed as several names", before: 'const k: "a" | "b" = "b";', key: "k" },
  { title: "a literal cast to another name", key: '"b" as "a"' },
  { title: "a module-level const", above: 'const k = "b";', key: "k" },
  {
    title: "an outer const read in a nested function",
    key: "k",
    within: (statements) => ["", `const k = "b"; const go = (): number => { ${statements} }; return go();`],
  },
  {
    title: "an imported const",
    above: 'import { k } from "./keys";',
    key: "k",
    modules: { "keys.ts": 'export const k = "b";' },
  },
  {
    title: "a const imported under another name through a re-export",
    above: 'import { name as k } from "./index";',
    key: "k",
    modules: { "keys.ts": 'export const k = "b";', "index.ts": 'export { k as name } from "./keys";' },
  },
];

/** Keys that are not certain and hold the name of their type. */
const TRUTHFUL_KEYS: readonly Key[] = [
  { title: "a let", before: 'let k: "b" = "b";', key: "k" },
  { title: "a call", above: 'function pick(): "b" { return "b"; }', key: "pick()" },
];

/** What makes the object `o`; `a` and `b` are read as `o.a` and `o.b`. */
interface Source {
  readonly title: string;
  readonly above?: string;
  readonly make: string;
}

const INTERFACE: Source = {
  title: "an interface",
  above: "interface P { a: number; b: number }",
  make: "const o: P = { a: 1, b: 2 };",
};

const OBJECTS: readonly Source[] = [
  INTERFACE,
  { title: "a type alias", above: "type P = { a: number; b: number };", make: "const o: P = { a: 1, b: 2 };" },
  { title: "an object literal", make: "const o = { a: 1, b: 2 };" },
  { title: "a class with fields", above: "class P { a = 1; b = 2; }", make: "const o = new P();" },
  {
    title: "a StructType value",
    above: 'const S = StructType({ name: "KeyedPair", fields: { a: "number", b: "number" } });',
    make: "const o = S({ a: 1, b: 2 });",
  },
  {
    title: "a record of named entries",
    make: 'const o: Record<"a" | "b", number> = { a: 1, b: 2 };',
  },
  {
    title: "a union of two struct types",
    above: `interface P { a: number; b: number; c: number } interface R { d: number; b: number; a: number }
function p(): P { return { a: 1, b: 2, c: 3 }; } function r(): R { return { d: 4, b: 2, a: 1 }; }
function pr(first: boolean): P | R { return first ? p() : r(); }`,
    make: "const o = pr(false);",
  },
  {
    title: "an optional type",
    above: "interface P { a: number; b: number } function make(): P | undefined { return { a: 1, b: 2 }; }",
    make: "const o = make()!;",
  },
  {
    title: "a nullable type",
    above: "interface P { a: number; b: number } function make(): P | null { return { a: 1, b: 2 }; }",
    make: "const o = make(); if (o === null) return -1;",
  },
];

/** An object with an accessor and a method, neither of which the keys here name. */
const WITH_METHOD: Source = {
  title: "a class with fields, a getter and a method",
  above: "class P { a = 1; b = 2; get g(): number { return 3; } m(): number { return 4; } }",
  make: "const o = new P();",
};

/** Each operation on `o[key]`, and what it gives under a key that holds `"b"`. */
const OPERATIONS: Readonly<Record<string, readonly [(key: string) => string, number]>> = {
  read: [(k) => `return o[${k}];`, 2],
  store: [(k) => `o[${k}] = 9; return o.a * 10 + o.b;`, 19],
  "compound store": [(k) => `o[${k}] += 5; return o.a * 10 + o.b;`, 17],
  destructured: [(k) => `const { [${k}]: z } = o; return z;`, 2],
  "destructured with a default": [(k) => `const { [${k}]: z = 7 } = o; return z;`, 2],
  "destructured beside a rest": [
    (k) =>
      `const { [${k}]: z, ...r } = o; const s = r as { a?: number; b?: number }; return z * 100 + (s.a ?? 7) * 10 + (s.b ?? 7);`,
    217,
  ],
  "read with ?.": [(k) => `const q = ctx.time < 0 ? undefined : o; return q?.[${k}] ?? -1;`, 2],
  "read twice": [(k) => `return o[${k}] * 10 + o[${k}];`, 22],
};

const RECORD: Source = { title: "a record", make: "const o: Record<string, number> = { a: 1, b: 2 };" };

/** The rest of a record is a record, so it is read as one and not through a cast to an object type. */
const RECORD_REST: Readonly<Record<string, readonly [(key: string) => string, number]>> = {
  "destructured beside a rest": [
    (k) => `const { [${k}]: z, ...r } = o; return z * 100 + (r["a"] ?? 7) * 10 + (r["b"] ?? 7);`,
    217,
  ],
};

const LINKED: Source = {
  title: "a struct of structs",
  above: "interface I { x: number } interface P { a: I; b: I }",
  make: "const o: P = { a: { x: 1 }, b: { x: 2 } };",
};

const LINK_OPERATIONS: Readonly<Record<string, readonly [(key: string) => string, number]>> = {
  "read through": [(k) => `return o[${k}].x;`, 2],
  "stored through": [(k) => `o[${k}].x = 9; return o.a.x * 10 + o.b.x;`, 19],
  "stored through, compound": [(k) => `o[${k}].x += 5; return o.a.x * 10 + o.b.x;`, 17],
};

function assertOperation(key: Key, object: Source, [write, expected]: readonly [(key: string) => string, number]) {
  const statements = `${key.within ? "" : (key.before ?? "")} ${object.make} ${write(key.key)}`;
  const [above, body] = key.within ? key.within(statements) : ["", statements];
  assertGives(run(`${key.above ?? ""}\n${object.above ?? ""}\n${above}`, body, key.modules), expected);
}

describe("a computed key names the field or the entry it holds, not the one of its type", () => {
  for (const key of UNCERTAIN_KEYS) {
    for (const operation of ["read", "store", "destructured"]) {
      test(`${key.title}: ${operation}`, () => assertOperation(key, INTERFACE, OPERATIONS[operation]));
    }
  }
  for (const key of [NARROWED_LET, CAST]) {
    for (const object of [...OBJECTS, WITH_METHOD]) {
      for (const [operation, how] of Object.entries(OPERATIONS)) {
        test(`${key.title}, on ${object.title}: ${operation}`, () => assertOperation(key, object, how));
      }
    }
    for (const [operation, how] of Object.entries({ ...OPERATIONS, ...RECORD_REST })) {
      test(`${key.title}, on ${RECORD.title}: ${operation}`, () => assertOperation(key, RECORD, how));
    }
    for (const [operation, how] of Object.entries(LINK_OPERATIONS)) {
      test(`${key.title}, on ${LINKED.title}: ${operation}`, () => assertOperation(key, LINKED, how));
    }
  }

  test("on this of a class", () => {
    const above = `class P {
  a = 1;
  b = 2;
  k: "a" | "b" = "a";
  flip(): void { this.k = "b"; }
  go(): number {
    this.k = "a";
    this.flip();
    const { [this.k]: z } = this;
    const was = this[this.k];
    this[this.k] = 8;
    this[this.k] += 1;
    return z * 1000 + was * 100 + this.a * 10 + this.b;
  }
}`;
    assertGives(run(above, "return new P().go();"), 2219);
  });

  test("on a generic class, and under a key typed by a type parameter", () => {
    const above = `class P<T> {
  a: T;
  b: T;
  constructor(a: T, b: T) { this.a = a; this.b = b; }
}
function putAny<T>(o: P<T>, k: "a", v: T): void { o[k] = v; }
function put<X extends "a">(o: { a: number; b: number }, k: X): void { o[k] = 4; }`;
    const body =
      'const o = new P<number>(1, 2); putAny<number>(o, "b" as "a", 9); const was = o.b; put(o, "b" as "a"); return o.a * 100 + was * 10 + o.b;';
    assertGives(run(above, body), 194);
  });

  test("destructured from an any", () => {
    const above = "interface P { a: number; b: number }";
    const body =
      'const p: P = { a: 1, b: 2 }; const o: any = p; let k0: string = "b"; const { [k0 as "a"]: z } = o; return z;';
    assertGives(run(above, body), 2);
  });

  test("a closure's assignment to a local of the function around it is refused", () => {
    const outcome = run(
      "",
      'let k: "a" | "b" = "a"; const f = (): void => { k = "b"; }; f(); return { a: 1, b: 2 }[k];'
    );
    assert.equal(outcome.kind, "diagnostics", JSON.stringify(outcome));
    if (outcome.kind === "diagnostics") expectDiagnostic(outcome.diagnostics, LoweringDiagCode.UndefinedVariable);
  });

  test("each use evaluates the key once", () => {
    const above = `interface Runs { n: number } interface P { a: number; b: number }
function pick(runs: Runs): "a" { runs.n += 1; return "b" as "a"; }`;
    const body = `const runs: Runs = { n: 0 }; const o: P = { a: 1, b: 2 };
o[pick(runs)] = 3; o[pick(runs)] += 1; const { [pick(runs)]: z, ...r } = o;
const last = o[pick(runs)];
return runs.n * 100 + (last + z) * 10 + ((r as { a?: number }).a ?? 7);`;
    assertGives(run(above, body), 481);
  });

  for (const key of [
    { ...NARROWED_LET, title: "a narrowed let behind ( )", key: "(mk)" },
    { ...NARROWED_LET, title: "a narrowed let behind !", key: "mk!" },
    IMPORTED_LET,
  ]) {
    for (const operation of ["read", "store", "compound store", "destructured"]) {
      test(`${key.title}, on ${WITH_METHOD.title}: ${operation}`, () =>
        assertOperation(key, WITH_METHOD, OPERATIONS[operation]));
    }
  }

  /** `note` appends its digit to `log.n`: 1 for the object, 2 for the key, 3 for the right side. */
  for (const [title, use, expected] of [
    [
      "a plain store",
      'note<P>(log, 1, o)[note<"a">(log, 2, held)] = note<number>(log, 3, 9); return log.n * 100 + o.a * 10 + o.b;',
      12319,
    ],
    [
      "a compound store",
      'note<P>(log, 1, o)[note<"a">(log, 2, held)] += note<number>(log, 3, 5); return log.n * 100 + o.a * 10 + o.b;',
      12317,
    ],
    [
      "a pattern beside a rest",
      'const { [note<"a">(log, 2, held)]: z, ...r } = note<P>(log, 1, o); return log.n * 100 + z * 10 + ((r as { a?: number }).a ?? 7);',
      1221,
    ],
  ] as const) {
    test(`the object, the key and the right side are evaluated in source order: ${title}`, () => {
      const above = `interface P { a: number; b: number } interface Log { n: number }
function note<T>(log: Log, digit: number, value: T): T { log.n = log.n * 10 + digit; return value; }`;
      const before = 'const log: Log = { n: 0 }; const o: P = { a: 1, b: 2 }; const held = "b" as "a";';
      assertGives(run(above, `${before} ${use}`), expected);
    });
  }

  test("a parameter pattern keyed by an earlier parameter", () => {
    const above = `interface P { a: number; b: number }
function take(k: "a", { [k]: z }: P): number { return z; }`;
    assertGives(run(above, 'return take("b" as "a", { a: 1, b: 2 });'), 2);
  });

  test("a nested pattern", () => {
    const above = "interface P { a: number; b: number } interface H { p: P }";
    const body =
      'const h: H = { p: { a: 1, b: 2 } }; let k0: string = "b"; const { p: { [k0 as "a"]: z } } = h; return z;';
    assertGives(run(above, body), 2);
  });

  test("a const holding a name no member has, cast to one a member has, gives nothing, in an access and in a pattern", () => {
    for (const read of ["return o[k] ?? -1;", "const { [k]: z = -1 } = o; return z;"]) {
      const body = `const k = "zz" as "a"; ${INTERFACE.make} ${read}`;
      assertGives(run(INTERFACE.above ?? "", body), -1);
    }
  });

  test("a key declared below its use, in a function called after it", () => {
    const above = `interface P { a: number; b: number }
function put(o: P): void { o[late] = 9; o[sure] += 5; }
let late: "a" | "b" = "a"; const sure = "a"; function flip(): void { late = "b"; }`;
    assertGives(run(above, "const o: P = { a: 1, b: 2 }; flip(); put(o); return o.a * 10 + o.b;"), 69);
  });
});

describe("a certain key, and one that holds the name of its type, name that member", () => {
  for (const key of [...CERTAIN_KEYS, ...TRUTHFUL_KEYS]) {
    for (const operation of ["read", "store", "destructured", "destructured beside a rest"]) {
      test(`${key.title}: ${operation}`, () => assertOperation(key, INTERFACE, OPERATIONS[operation]));
    }
    test(`${key.title}: on a record`, () =>
      assertOperation(key, RECORD, [(k) => `o[${k}] += 5; return o["a"] * 10 + o[${k}];`, 17]));
  }

  test("a const read in the module that declares it, in one that imports it, and in the entry", () => {
    const modules = {
      "pair.ts": `export interface P { a: number; b: number }
export const second = "b";
export function put(o: P): void { o[second] = 9; }`,
      "far.ts": `import { put, type P, second } from "./pair";
export function both(o: P): number { put(o); return o[second]; }`,
    };
    const above = 'import { both } from "./far"; import { type P, second } from "./pair";';
    assertGives(
      run(above, "const o: P = { a: 1, b: 2 }; const was = o[second]; return was * 10 + both(o);", modules),
      29
    );
  });
});

/**
 * A key that is not certain and has one string literal type is classified by the
 * name it holds only where that is the access its type's name gives. On each
 * object here the two are different accesses, or a store under the key is
 * refused, so the key is classified by its type's name.
 */
describe("a key of one literal type is classified by its type's name where the name it holds would be another access", () => {
  const ABOVE = `interface P { a: number; b: number }
type X = P & Record<string, number>;
class C { a = 1; b = 2; }
interface M { a: number; b(): number }
function p(): P { return { a: 1, b: 2 }; }
function pick(): "b" { return "b"; }`;
  const objects: readonly Source[] = [
    { title: "an intersection of a struct type and a record", make: "const o = p() as X;" },
    { title: "such an intersection given an object literal", make: "const o: X = { a: 1, b: 2 };" },
    { title: "an intersection of a class and a record", make: "const o = new C() as C & Record<string, number>;" },
  ];
  const keys: readonly Key[] = [
    { title: "a let", before: 'let k: "b" = "b";', key: "k" },
    { title: "a call", key: "pick()" },
  ];
  for (const key of keys) {
    for (const object of objects) {
      for (const operation of ["read", "store", "compound store", "destructured", "read with ?."]) {
        test(`${object.title}, under ${key.title}: ${operation}`, () =>
          assertOperation({ ...key, above: ABOVE }, object, OPERATIONS[operation]));
      }
    }
    test(`such an intersection behind a type parameter, under ${key.title}`, () => {
      const above = `${ABOVE}
function f<T extends X>(o: T): number { ${key.before ?? ""} const was = o[${key.key}]; o[${key.key}] = 9 as T["b"]; const { [${key.key}]: z } = o; return was * 100 + o.a * 10 + z; }`;
      assertGives(run(above, "return f(p() as X);"), 219);
    });
    test(`a store to a member an interface declares as a method, under ${key.title}`, () => {
      const body = `${key.before ?? ""} const o: M = { a: 1, b: () => 2 }; o[${key.key}] = () => 5; return o.b();`;
      assertGives(run(ABOVE, body), 5);
    });
  }
});

/** The key is typed `"a"` and holds `"g"`, the name of an accessor of the value's class, which reads and stores `a`. */
describe("a key of one literal type that holds the name of an accessor reaches the accessor", () => {
  const ABOVE = `interface P { a: number; b: number }
class K { a = 1; b = 2; get g(): number { return this.a + 10; } set g(v: number) { this.a = v; } }
let mk: "a" | "b" | "g" = "a";
function flip(): void { mk = "g"; }`;
  for (const [title, use, expected] of [
    ["read", "return o[mk];", 11],
    ["store", "o[mk] = 5; return o.a * 10 + o.b;", 52],
    ["compound store", "o[mk] += 5; return o.a * 10 + o.b;", 162],
    ["destructured", "const { [mk]: z } = o; return z;", 11],
    ["destructured with a default", "const { [mk]: z = 7 } = o; return z;", 11],
  ] as const) {
    test(`under the class: ${title}`, () =>
      assertGives(run(ABOVE, `const o = new K(); mk = "a"; flip(); ${use}`), expected));
    test(`under an interface that leaves the accessor out: ${title}`, () =>
      assertGives(run(ABOVE, `const q = new K(); const o: P = q; mk = "a"; flip(); ${use}`), expected));
  }
});

/**
 * The key is typed `"a"` and its declaration allows the name of a method. A read
 * finds the member by the name the key holds, here the method. A limit: a store and
 * a pattern take the member of the key's type, where TypeScript's own code replaces
 * and binds the method.
 */
describe("a key of one literal type is classified by its type's name where its declaration allows the name of a method", () => {
  const ABOVE = `class K { a = 1; b = 2; m(): number { return 4; } }
let mk: "a" | "b" | "m" = "a";
function flip(): void { mk = "m"; }`;
  for (const [title, use, expected] of [
    ["read", "const f = (o[mk] as number | (() => number)) as () => number; return f();", 4],
    ["store", "o[mk] = 5; return o.a;", 5],
    ["compound store", "o[mk] += 5; return o.a;", 6],
    ["destructured", "const { [mk]: z } = o; return z;", 1],
  ] as const) {
    test(title, () => assertGives(run(ABOVE, `const o = new K(); mk = "a"; flip(); ${use}`), expected));
  }

  /** `Z` has an accessor of the name of the key's type. The key holds the name of a field, and TypeScript's own code gives these values. */
  describe("beside an unrelated class with an accessor of the name of the key's type", () => {
    const BESIDE = `interface I { x: number }
class K { a: I = { x: 1 }; b: I = { x: 2 }; n = 3; m(): number { return 4; } }
class Z { get a(): I { return { x: 9 }; } }
let mk: "a" | "b" | "m" = "a";
function flip(): void { mk = "b"; }`;
    for (const [title, use, expected] of [
      ["read", "return (o[mk] as I).x;", 2],
      ["read with ?.", "const q = ctx.time < 0 ? undefined : o; return (q?.[mk] as I).x;", 2],
      ["read through", "return o[mk].x;", 2],
      ["stored through", "o[mk].x = 7; return o.a.x * 10 + o.b.x;", 17],
      ["stored through, compound", "o[mk].x += 5; return o.a.x * 10 + o.b.x;", 17],
    ] as const) {
      test(title, () => assertGives(run(BESIDE, `const o = new K(); mk = "a"; flip(); ${use}`), expected));
    }
  });
});

/**
 * Each key here holds a string and each object is a plain struct, so the plain
 * store, the compound store, the read and the pattern all reach the one field the
 * key holds. Each object also has a field of another type, and the key's type names
 * the number field `a` or `n`.
 */
describe("a compound store under a key of one literal type reaches the field the key holds", () => {
  const CAST_KEY = {
    above: "interface P { a: number; b: number; s: string }",
    before: 'const o: P = { a: 1, b: 2, s: "x" }; let k0: string = "b";',
  };
  const NARROWED_KEY = {
    above: `${CAST_KEY.above} let mk: "a" | "b" = "a"; function flip(): void { mk = "b"; }`,
    before: 'const o: P = { a: 1, b: 2, s: "x" }; mk = "a"; flip();',
  };
  /** The key holds the name of the text field. */
  const TEXT_HELD = {
    above: 'interface P { n: number; s?: string } let mk: "n" | "s" = "n"; function flip(): void { mk = "s"; }',
    before: 'const o: P = { n: 1, s: "x" }; mk = "n"; flip();',
  };
  for (const [title, { above, before }, use, expected] of [
    ["after a plain store, it gives the sum", CAST_KEY, 'o[k0 as "a"] = 3; return (o[k0 as "a"] += 5);', 8],
    [
      "after a plain store, a pattern reads the sum",
      CAST_KEY,
      'o[k0 as "a"] = 3; o[k0 as "a"] += 5; const { [k0 as "a"]: z } = o; return z;',
      8,
    ],
    [
      "a pattern reads the sum of what the field held",
      CAST_KEY,
      'o.b = 1; o[k0 as "a"] += 5; const { [k0 as "a"]: z } = o; return z;',
      6,
    ],
    [
      "under a narrowed variable that holds a field of another type, after a plain store",
      TEXT_HELD,
      "o[mk] = 3; return (o[mk] += 5);",
      8,
    ],
    ["under a cast key", CAST_KEY, 'o[k0 as "a"] += 5; return o.a * 10 + o.b;', 17],
    ["under a cast key, written out", CAST_KEY, 'o[k0 as "a"] = o[k0 as "a"] + 5; return o.a * 10 + o.b;', 17],
    ["under a narrowed variable", NARROWED_KEY, "o[mk] += 5; return o.a * 10 + o.b;", 17],
  ] as const) {
    test(title, () => assertGives(run(above, `${before} ${use}`), expected));
  }

  /**
   * A limit. The operator is chosen from the type of `n`, the field the key's type
   * names, and the key holds `s`, whose value is text: adding numbers gives
   * nothing for text, and that is stored in `s`. TypeScript's own code picks the
   * operator from the values and leaves `"x5"` in `s`.
   */
  for (const [title, store] of [
    ["compound", "o[mk] += 5;"],
    ["written out", "o[mk] = o[mk] + 5;"],
  ]) {
    test(`a number added where the key holds the name of a text field leaves nothing there: ${title}`, () => {
      const read = "return o.n * 10 + (o.s === undefined ? 1 : 0);";
      assertGives(run(TEXT_HELD.above, `${TEXT_HELD.before} ${store} ${read}`), 11);
    });
  }
});

/**
 * The static type of each key is not one string literal, so the key has no name
 * before the program runs, though its `const` is initialized with one. On an
 * object that stands for a struct and a record the entry is found in a record.
 */
describe("a const of a wide type is classified as any key of its type", () => {
  const TYPES = "interface P { hp: number } type X = P & Record<string, number>;";
  const RECORD_VALUE = "const r: Record<string, number> = { hp: 3, mp: 4 }; const o = r as X;";
  const wide: readonly (readonly [title: string, declare: (name: string) => string, isImported?: boolean])[] = [
    ["typed string", (name) => `const KEY: string = "${name}";`],
    ["typed any", (name) => `const KEY: any = "${name}";`],
    ["a literal cast to string", (name) => `const KEY = "${name}" as string;`],
    ["typed as several names, read in a function", (name) => `const KEY: "hp" | "mp" = "${name}";`],
    ["imported, typed string", (name) => `const KEY: string = "${name}";`, true],
    ["imported, typed as several names", (name) => `const KEY: "hp" | "mp" = "${name}";`, true],
  ];
  const uses: readonly (readonly [string, string, string, number])[] = [
    ["read", "hp", "return o[KEY];", 3],
    ["destructured", "hp", "const { [KEY]: z } = o; return z;", 3],
    ["destructured with a default", "hp", "const { [KEY]: z = 9 } = o; return z;", 3],
    ["store", "hp", "o[KEY] = 7; return o[KEY];", 7],
    ["compound store", "hp", "o[KEY] += 7; return o[KEY];", 10],
    ["an entry the struct type does not declare, destructured", "mp", "const { [KEY]: z } = o; return z;", 4],
  ];
  for (const [title, declare, isImported] of wide) {
    for (const [use, name, statements, expected] of uses) {
      test(`${title}: ${use}`, () => {
        const declaration = declare(name);
        const above = `${isImported ? 'import { KEY } from "./keys";' : declaration} ${TYPES}
function go(o: X): number { ${statements} }`;
        const modules: Record<string, string> = isImported ? { "keys.ts": `export ${declaration}` } : {};
        assertGives(run(above, `${RECORD_VALUE} return go(o);`, modules), expected);
      });
    }
  }
});

/**
 * A cast converts nothing, so a key typed as a string literal can hold an enum
 * member, a number or nothing. An enum member names the text of its value at every
 * site. At the target of a store to a field, unless the key is typed as an index,
 * and in a pattern a number or nothing stands for the name of the key's type. A
 * read, a link and a store under a key typed as an index take the key's value, and
 * a number or nothing is no name there: the program faults.
 */
describe("a key typed as one name whose value is no string", () => {
  const ABOVE = `enum Dir { A = "a", B = "b" }
interface P { a: number; b: number }
interface I { x: number }
interface Q { a: I; b: I }
class C { a = 1; b = 2; }
class D { a = 1; b = 2; get g(): number { return 3; } m(): number { return 4; } }`;
  const LINKED_Q = "const o: Q = { a: { x: 1 }, b: { x: 2 } };";
  const keys: readonly Key[] = [
    { title: "an enum member cast to string first", before: 'let k: "b" = Dir.B as string as "b";', key: "k" },
    { title: "an enum member through any", before: 'const k: "b" = Dir.B as any;', key: "k" },
    { title: "a cast at the key", key: 'Dir.B as string as "b"' },
    { title: "an enum variable cast at the key", before: "const e: Dir = Dir.B;", key: '(e as Dir | "b") as "b"' },
  ];
  const objects: readonly Source[] = [
    { title: "a struct", make: "const o: P = { a: 1, b: 2 };" },
    { title: "a class", make: "const o = new C();" },
    { title: "a class with a getter and a method", make: "const o = new D();" },
  ];
  for (const key of keys) {
    const held = { ...key, above: ABOVE };
    for (const object of objects) {
      for (const operation of [
        "store",
        "compound store",
        "destructured",
        "destructured with a default",
        "destructured beside a rest",
      ]) {
        test(`${key.title}, on ${object.title}: ${operation}`, () =>
          assertOperation(held, object, OPERATIONS[operation]));
      }
    }
    for (const operation of ["destructured", "destructured with a default"]) {
      test(`${key.title}, on a record: ${operation}`, () => assertOperation(held, RECORD, OPERATIONS[operation]));
    }
    test(`${key.title}, on a record: destructured beside a rest`, () =>
      assertOperation(held, RECORD, RECORD_REST["destructured beside a rest"]));
  }

  test("a read and a link take the text of an enum member held by a variable that the key casts", () => {
    for (const object of objects) {
      const body = `const e: Dir = Dir.B; ${object.make} return o[(e as Dir | "b") as "b"];`;
      assertGives(run(ABOVE, body), 2);
    }
    const linked = `const e: Dir = Dir.B; ${LINKED_Q} o[(e as Dir | "b") as "b"].x += 5; return o[(e as Dir | "b") as "b"].x;`;
    assertGives(run(ABOVE, linked), 7);
  });

  const readsAndLinks = [
    ["read", "const o: P = { a: 1, b: 2 }; return o[k];", 2],
    ["read of a class", "const o = new C(); return o[k];", 2],
    ["read through", `${LINKED_Q} return o[k].x;`, 2],
    ["stored through", `${LINKED_Q} o[k].x = 9; return o.b.x;`, 9],
    ["stored through, compound", `${LINKED_Q} o[k].x += 9; return o.b.x;`, 11],
  ] as const;
  for (const [use, body, expected] of readsAndLinks) {
    test(`an enum member: ${use} takes the text of the member`, () =>
      assertGives(run(ABOVE, `let k: "b" = Dir.B as string as "b"; ${body}`), expected));
  }
  for (const [title, key] of [
    ["a number", '(5 as number | "b") as "b"'],
    ["nothing", '(undefined as undefined | "b") as "b"'],
  ] as const) {
    for (const [use, body] of readsAndLinks) {
      test(`${title}: ${use} faults`, () => {
        const outcome = run(ABOVE, `let k: "b" = ${key}; ${body}`);
        assert.equal(outcome.kind, "fault", JSON.stringify(outcome));
      });
    }
  }

  test("a store under a key typed as an index takes the key's value, and faults when it is no string", () => {
    const body = 'const o: N = { "0": 6, "1": 7 }; let k: "1" = (0 as number | "1") as "1"; o[k] = 9; return o["1"];';
    const outcome = run('interface N { "0": number; "1": number }', body);
    assert.equal(outcome.kind, "fault", JSON.stringify(outcome));
  });

  test("a number under the text of an index, destructured from a record and from a struct", () => {
    const above = 'interface N { "0": number; "1": number }';
    const body = `const r: Record<string, number> = { "0": 4, "1": 5 }; const o: N = { "0": 6, "1": 7 };
const { [(1 as number | "1") as "1"]: x } = r; const { [(1 as number | "1") as "1"]: y } = o; return x * 10 + y;`;
    assertGives(run(above, body), 57);
  });

  test("the key is evaluated once", () => {
    const above = `${ABOVE}
interface Runs { n: number }
function pick(runs: Runs): "b" { runs.n += 1; return Dir.B as string as "b"; }`;
    const body = `const runs: Runs = { n: 0 }; const o: P = { a: 1, b: 2 };
o[pick(runs)] = 3; o[pick(runs)] += 1; const { [pick(runs)]: z } = o;
return runs.n * 100 + z * 10 + o.b;`;
    assertGives(run(above, body), 344);
  });
});

/**
 * A key that casts an expression typed as an enum to one name. Its value is a
 * member of the enum, whose text is the name, or a string, which is the name as it
 * is. Every case gives the value TypeScript's own emitted code gives.
 */
describe("a key that casts an expression typed as an enum names the text of its value", () => {
  const ABOVE = `enum Dir { A = "a", B = "b", M = "m", H = "h" }
interface P { a: number; b: number }
class M { a = 1; b = 2; m(): number { return 4; } }
class G { a = 1; b = 2; get g(): number { return 3; } set g(v: number) { this.a = v; } }
interface I { x: number }
interface LP { a: I; b: I }
class LM { a: I = { x: 1 }; b: I = { x: 2 }; m(): number { return 4; } }
class LG { a: I = { x: 1 }; b: I = { x: 2 }; get g(): number { return 3; } }
interface Calls { m(n: number): number; h(n: number): number }
class C { m(n: number): number { return n; } h(n: number): number { return n + 1; } }`;
  const keys: readonly Key[] = [
    { title: "a member, cast to its text", before: "const e: Dir = Dir.B;", key: '(e as Dir | "b") as "b"' },
    { title: "a member, cast to another name", before: "const e: Dir = Dir.B;", key: '(e as Dir | "a") as "a"' },
    {
      title: "a string, cast to its text",
      before: 'const text: string = "b"; const e = text as Dir;',
      key: '(e as Dir | "b") as "b"',
    },
    {
      title: "a string, cast to another name",
      before: 'const text: string = "b"; const e = text as Dir;',
      key: '(e as Dir | "a") as "a"',
    },
  ];
  const plain: readonly Source[] = [
    { title: "a plain struct", make: "const o: P = { a: 1, b: 2 };" },
    { title: "a class with a method", make: "const o = new M();" },
    { title: "a class with an accessor", make: "const o = new G();" },
  ];
  const linked: readonly Source[] = [
    { title: "a plain struct", make: "const o: LP = { a: { x: 1 }, b: { x: 2 } };" },
    { title: "a class with a method", make: "const o = new LM();" },
    { title: "a class with an accessor", make: "const o = new LG();" },
  ];
  for (const key of keys) {
    const held = { ...key, above: ABOVE };
    for (const [objects, operations] of [
      [plain, OPERATIONS],
      [linked, LINK_OPERATIONS],
    ] as const) {
      for (const object of objects) {
        for (const [operation, how] of Object.entries(operations)) {
          test(`${key.title}, on ${object.title}: ${operation}`, () => assertOperation(held, object, how));
        }
      }
    }
    test(`${key.title}, destructured from a record`, () => assertOperation(held, RECORD, OPERATIONS.destructured));
  }

  for (const [title, above, before, key, type] of [
    [
      "an optional variable",
      "function pick(): Dir | undefined { return Dir.B; }",
      "const e = pick();",
      "e",
      "Dir | undefined",
    ],
    ["a variable typed as one member", "", "const e = Dir.B as Dir.B;", "e", "Dir.B"],
    [
      "a variable typed as the enum or a string",
      'function pick(): Dir | "z" { return Dir.B; }',
      "const e = pick();",
      "e",
      'Dir | "z"',
    ],
    ["a property", "interface Held { e: Dir }", "const held: Held = { e: Dir.B };", "held.e", "Dir"],
    ["a call", "function pick(): Dir { return Dir.B; }", "", "pick()", "Dir"],
    ["a member written in place", "", "", "Dir.B", "Dir"],
  ]) {
    for (const object of plain) {
      for (const operation of ["read", "store", "compound store", "destructured"]) {
        test(`${title}, on ${object.title}: ${operation}`, () => {
          const cast: Key = { title, above: `${ABOVE}\n${above}`, before, key: `(${key} as ${type} | "b") as "b"` };
          assertOperation(cast, object, OPERATIONS[operation]);
        });
      }
    }
  }

  for (const [title, declare] of [
    ["a member", "const e: Dir = Dir.H;"],
    ["a string", 'const text: string = "h"; const e = text as Dir;'],
  ]) {
    for (const [object, make] of [
      ["an instance", "const o = new C();"],
      ["an instance under an interface", "const o = new C() as Calls;"],
      ["a plain object", "const o: Calls = { m: (n: number): number => n, h: (n: number): number => n + 1 };"],
    ]) {
      for (const name of ["h", "m"]) {
        test(`${title} cast to "${name}", in a call on ${object}`, () => {
          for (const call of [
            `o[(e as Dir | "${name}") as "${name}"](3)`,
            `(o[(e as Dir | "${name}") as "${name}"]?.(3) ?? -1)`,
          ]) {
            assertGives(run(ABOVE, `${declare} ${make} return ${call};`), 4);
          }
        });
      }
    }
  }
});

/**
 * A limit. The key's value is no string and no enum member. A read faults, and a
 * store and a pattern take the name of the key's type, an accessor of that name
 * included. TypeScript's own code finds no member of the value's text.
 */
describe("a cast key whose value is neither a string nor an enum member, on a class with an accessor", () => {
  const ABOVE = "class G { v = 1; b = 2; get a(): number { return this.v; } set a(x: number) { this.v = x; } }";
  for (const [title, type, value] of [
    ["a number", "number", "1"],
    ["a boolean", "boolean", "true"],
    ["nothing", "undefined", "undefined"],
  ]) {
    const declare = `const e: ${type} = ${value};`;
    const key = `(e as ${type} | "a") as "a"`;
    test(`${title}: a read faults`, () => {
      const outcome = run(ABOVE, `${declare} const o = new G(); return o[${key}];`);
      assert.equal(outcome.kind, "fault", JSON.stringify(outcome));
    });
    test(`${title}: a store and a pattern take the name of the key's type`, () => {
      const store = `${declare} const o = new G(); o[${key}] = 7; return o.v * 10 + o.b;`;
      assertGives(run(ABOVE, store), 72);
      assertGives(run(ABOVE, `${declare} const o = new G(); const { [${key}]: z } = o; return z;`), 1);
    });
  }
});

/**
 * The key holds `Dir.B`, or `Dir.H` in a call, and its static type names another
 * member and shows no enum. The value decides: it names the text of the member at
 * every site, as in TypeScript's own code, and the accessor `a` of the name of the
 * key's type is not called.
 */
describe("a key whose static type hides an enum member names the text of the member, on a class with an accessor", () => {
  const ABOVE = `enum Dir { A = "a", B = "b", H = "h" }
interface I { x: number }
class G { v = 1; b = 2; get a(): number { return this.v; } set a(x: number) { this.v = x; } }
class L { v: I = { x: 1 }; b: I = { x: 2 }; get a(): I { return this.v; } set a(i: I) { this.v = i; } }
class C { m(n: number): number { return n; } h(n: number): number { return n + 1; } }`;
  /** The parameter that holds `Dir.MEMBER`, and the key written with it; `NAME` is the name it is cast to. */
  const forms: readonly (readonly [title: string, parameter: string, key: string])[] = [
    ["any", "(e: any)", 'e as "NAME"'],
    ["unknown", "(e: unknown)", 'e as "NAME"'],
    ["a string", "(e: string)", 'e as "NAME"'],
    ["a type parameter over one member", "<T extends Dir.MEMBER>(e: T)", '(e as Dir | "NAME") as "NAME"'],
    ["a type parameter over the enum or a string", "<T extends Dir | string>(e: T)", 'e as "NAME"'],
    ["an intersection", "(e: Dir & { z?: number })", '(e as Dir | "NAME") as "NAME"'],
    ["the enum in the middle of a cast", "(e: string)", '((e as Dir) as Dir | "NAME") as "NAME"'],
    ["one branch of a conditional", "(e: Dir)", '(e === Dir.A ? "NAME" : ((e as Dir | "NAME") as "NAME"))'],
    [
      "the left side of ??",
      "(e: Dir | undefined)",
      '(((e as Dir | "NAME" | undefined) as "NAME" | undefined) ?? "NAME")',
    ],
  ];
  /** The casts of the argument of a `string` parameter keep the member: with no cast its text is passed. */
  const go = (parameter: string, statements: string, member: string): UserSourceOutcome => {
    const argument = parameter === "(e: string)" ? `(Dir.${member} as Dir | string) as string` : `Dir.${member}`;
    return run(
      `${ABOVE}\nfunction go${parameter.replace("MEMBER", member)}: number { ${statements} }`,
      `return go(${argument});`
    );
  };

  for (const [title, parameter, text] of forms) {
    const key = text.replaceAll("NAME", "a");
    test(`${title}: a read, a link and a call`, () => {
      assertGives(go(parameter, `const o = new G(); return o[${key}];`, "B"), 2);
      assertGives(go(parameter, `const o = new L(); o[${key}].x = 7; return o.v.x * 10 + o.b.x;`, "B"), 17);
      assertGives(go(parameter, `const o = new C(); return o[${text.replaceAll("NAME", "m")}](3);`, "H"), 4);
    });
    test(`${title}: a store and a pattern`, () => {
      assertGives(go(parameter, `const o = new G(); o[${key}] = 7; return o.v * 10 + o.b;`, "B"), 17);
      assertGives(go(parameter, `const o = new G(); const { [${key}]: z } = o; return z;`, "B"), 2);
    });
  }

  test("a cast to several names: a read, a store and a pattern", () => {
    for (const [statements, expected] of [
      ['return o[e as "a" | "b"];', 2],
      ['o[e as "a" | "b"] = 7; return o.v * 10 + o.b;', 17],
      ['const { [e as "a" | "b"]: z } = o; return z;', 2],
    ] as const) {
      assertGives(go("(e: string)", `const o = new G(); ${statements}`, "B"), expected);
    }
  });
});

/**
 * A static member, a length and the like are not found by name in a value when the
 * program runs, so a key that is not certain reaches one through its one string
 * literal type. An accessor, and a method that is called, are reached through the
 * name the key holds, here the one of its type.
 */
describe("a key of one literal type that names a member other than a field reaches that member", () => {
  const ABOVE = `class K {
  static s = 5;
  static get t(): number { return 6; }
  n = 1;
  get g(): number { return this.n; }
  set g(v: number) { this.n = v; }
  m(): number { return 7; }
}
const Sys = System({ name: "stepper", state: { c: 1 }, step(): number { return 8; } });
enum Dir { Up = 1, Down = 2 }`;
  const D = LoweringDiagCode;
  const cases: readonly (readonly [string, string, string, number | LoweringDiagCode])[] = [
    ["a getter, read", "g", "return new K()[@];", 1],
    ["a getter, destructured", "g", "const { [@]: z } = new K(); return z;", 1],
    ["a setter", "g", "const o = new K(); o[@] = 4; return o.n;", 4],
    ["a getter and a setter, compound store", "g", "const o = new K(); o[@] += 4; return o.n;", 5],
    ["a method, called", "m", "return new K()[@]();", 7],
    ["a static field, read", "s", "return K[@];", 5],
    ["a static field, stored", "s", "K[@] = 4; return K.s;", 4],
    [
      "a static field, destructured, is refused",
      "s",
      "const { [@]: z } = K; return z;",
      D.ClassObjectUsageNotSupported,
    ],
    ["a static getter", "t", "return K[@];", 6],
    ["the length of a list", "length", "const xs = [1, 2, 3]; return xs[@];", 3],
    [
      "the length of a list, destructured, is refused",
      "length",
      "const xs = [1, 2, 3]; const { [@]: z } = xs; return z;",
      D.BuiltinMemberReadNotSupported,
    ],
    ["the length of a string", "length", 'return "abcd"[@];', 4],
    ["the size of a map", "size", "return new Map<string, number>()[@];", 0],
    ["a constant of Math", "PI", "return Math.floor(Math[@]);", 3],
    ["a method of a System, read", "step", "const f = Sys[@]; return f();", 8],
  ];
  for (const [title, name, body, end] of cases) {
    for (const [how, above, before, key] of [
      ["a let", "", `let k: "${name}" = "${name}";`, "k"],
      ["a call", `function pick(): "${name}" { return "${name}"; }`, "", "pick()"],
    ]) {
      test(`${title}, under ${how}`, () => {
        const outcome = run(`${ABOVE}\n${above}`, `${before} ${body.replaceAll("@", key)}`);
        if (end in LoweringDiagCode && outcome.kind === "diagnostics") {
          expectDiagnostic(outcome.diagnostics, end);
        } else {
          assertGives(outcome, end);
        }
      });
    }
  }
});
